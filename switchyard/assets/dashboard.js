/* Switchyard dashboard: a hash-routed single-page app over one data bundle.
 * Layout after Piwi (github.com/PiwiTests/piwi): a sidebar, a health table up
 * front, failures grouped by root cause, and every failure explained before
 * its evidence. Our own code; only the shape of the screens is borrowed.
 *
 *   #/home              summary bar, train health (last 20 runs, tendency), recent activity, open clusters
 *   #/runs              the runs feed: filters, KPIs, a row per run
 *   #/run/<id>          one run: failure headline (most likely / next / cluster / history),
 *                       rail diagram, car visits, step waterfall, handoff, signal, artifacts
 *   #/failures[/flaky]  failure clusters (same car, same step, same normalised error) and flaky cars
 *   #/trains            every train
 *   #/train/<id>[/tab]  header + run trend, then Runs / Cars / Failures / Handoffs / Design
 *   #/analytics         trends and leaderboards over the filtered window
 *
 * In `switchyard serve` the bundle is re-fetched every few seconds (ETag), so
 * running trains update in place. Status is always icon + word.
 */
(function () {
  "use strict";

  var D = JSON.parse(document.getElementById("sy-data").textContent);
  var ICON = { passed: "✓", failed: "✕", broken: "⚠", skipped: "–", unreported: "·", running: "●", pending: "○", error: "✕", queued: "○" };
  var KIND = { action: "▸", check: "◇", wait: "◷", transform: "⇄", decision: "◆" };
  // Systems come from the report (systems.ts): display name, category, car, colour slot in this yard (0 = neutral).
  var SYSTEMS = D.systems || {};
  var SYS_FIXED = { web: 1, aws: 2, salesforce: 3 };
  function sysName(s) { return (SYSTEMS[s] && SYSTEMS[s].name) || s || "the system"; }
  function sysSlot(s) { return SYSTEMS[s] ? SYSTEMS[s].slot : (SYS_FIXED[s] || 0); }
  var RESULTS = ["passed", "broken", "failed"]; // "error" (the yard could not run the train) is counted with failed in charts
  var state = { range: "30d", train: "", env: "", status: "", trigger: "", q: "", shown: 50, open: {} };
  var picked = {}; // run id -> selected visit index
  var app = document.getElementById("app");
  var tip = document.getElementById("tip");
  var etag = null;
  var liveOk = false;
  var cache = null; // derived data, rebuilt when D changes

  // ── helpers ────────────────────────────────────────────────────────────
  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function sysVar(s) { return "var(--series-" + sysSlot(s) + ")"; }
  function sysDot(s) { var m = SYSTEMS[s]; return '<i style="background:' + sysVar(s) + '" title="' + esc(m ? m.name + " · " + m.category_name : s || "") + '"></i>'; }
  function badge(st, big) {
    return '<span class="badge st-' + esc(st) + (big ? " big" : "") + '"><span aria-hidden="true">' + (ICON[st] || "·") + "</span> " + esc(st) + "</span>";
  }
  function fmtMs(ms) {
    if (ms == null || isNaN(ms)) return "—";
    if (ms < 1000) return Math.round(ms) + " ms";
    if (ms < 60000) return (ms / 1000).toFixed(1) + " s";
    if (ms < 3600000) return Math.floor(ms / 60000) + "m " + Math.round((ms % 60000) / 1000) + "s";
    return Math.floor(ms / 3600000) + "h " + Math.round((ms % 3600000) / 60000) + "m";
  }
  function now() { return D.live ? Date.now() : Date.parse(D.generated_at); }
  function ago(iso) {
    var s = Math.max(0, Math.round((now() - Date.parse(iso)) / 1000));
    if (s < 60) return s + "s ago";
    if (s < 3600) return Math.round(s / 60) + "m ago";
    if (s < 86400) return Math.round(s / 3600) + "h ago";
    return Math.round(s / 86400) + "d ago";
  }
  function when(iso) {
    var d = new Date(iso);
    return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }
  function pct(n, d) { return d ? Math.round((n / d) * 100) + "%" : "—"; }
  function plural(n, w) { return n + " " + w + (n === 1 ? "" : "s"); }
  function quantile(xs, q) {
    xs = xs.filter(function (x) { return x != null && !isNaN(x); });
    if (!xs.length) return undefined;
    var s = xs.slice().sort(function (a, b) { return a - b; });
    var i = (s.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
    return s[lo] + (s[hi] - s[lo]) * (i - lo);
  }
  function json(v) { return typeof v === "string" ? v : JSON.stringify(v); }
  function trainOf(name) { for (var i = 0; i < D.trains.length; i++) if (D.trains[i].train === name) return D.trains[i]; }
  function runOf(id) { for (var i = 0; i < D.runs.length; i++) if (D.runs[i].run_id === id) return D.runs[i]; }
  function runsOf(train) { return D.runs.filter(function (r) { return r.train === train; }); }
  function couplingFor(run, v) {
    for (var i = run.couplings.length - 1; i >= 0; i--) { var c = run.couplings[i]; if (c.to === v.alias && c.visit === v.visit) return c; }
  }
  /** A failed car whose incoming coupling broke is a broken handoff, not a car failure. */
  function eff(run, v) {
    if (v.status !== "failed") return v.status;
    var c = couplingFor(run, v);
    return c && c.held === false ? "broken" : "failed";
  }
  function lastVisits(run) {
    var by = {}, order = [];
    run.cars.forEach(function (v) { if (!(v.alias in by)) order.push(v.alias); by[v.alias] = v; });
    return order.map(function (a) { return by[a]; });
  }
  function lastVisitOf(run, alias) {
    for (var i = run.cars.length - 1; i >= 0; i--) if (run.cars[i].alias === alias) return run.cars[i];
  }
  function artUrl(p) { return (D.inline && D.inline[p]) || D.artifact_base + p.split("/").map(encodeURIComponent).join("/"); }
  function runLink(r, text) { return '<a href="#/run/' + encodeURIComponent(r.run_id) + '">' + (text || "run #" + runNo(r)) + "</a>"; }
  function runNo(r) { return derived().no[r.run_id] || "?"; }

  // ── derived data: run numbers, tendencies, failure clusters ────────────
  function derived() {
    if (cache && cache.D === D) return cache;
    var no = {}, byTrain = {};
    D.runs.slice().reverse().forEach(function (r) { byTrain[r.train] = (byTrain[r.train] || 0) + 1; no[r.run_id] = byTrain[r.train]; });
    cache = { D: D, no: no };
    cache.clusters = buildClusters(D.runs);
    cache.byRun = {};
    cache.clusters.forEach(function (c) { c.runs.forEach(function (r) { cache.byRun[r.run_id] = c; }); });
    return cache;
  }
  /** Strip what differs between occurrences of one cause: ids, numbers, quoted values. */
  function norm(s) {
    return String(s || "").toLowerCase()
      .replace(/"[^"]*"|'[^']*'/g, '"…"')
      .replace(/\b[a-z]*\d[\w.-]*\b/g, "#")
      .replace(/\s+/g, " ").trim().slice(0, 200);
  }
  /** The first thing that went wrong in a run: what the run's verdict is about. */
  function problemOf(r) {
    if (r.status === "passed" || r.status === "running" || r.status === "queued") return null;
    if (r.status === "error") return { kind: "error", alias: "preflight", car: "", system: "", step: "preflight", msg: r.summary || "the yard refused the run" };
    for (var i = 0; i < r.cars.length; i++) {
      var v = r.cars[i], s = eff(r, v);
      if (s !== "broken" && s !== "failed") continue;
      var c = couplingFor(r, v), st = (v.steps || []).filter(function (x) { return x.status === "failed"; })[0];
      return {
        kind: s, alias: v.alias, car: v.car, system: v.system, visit: v.visit,
        step: s === "broken" ? "handoff" : st ? st.id : "—",
        from: c ? c.from : [], msg: (s === "broken" && c && c.reason) || v.error || r.summary || "",
      };
    }
    return { kind: r.status, alias: "train", car: "", system: "", step: /callback limit/i.test(r.summary || "") ? "callback" : "—", msg: r.summary || "" };
  }
  function buildClusters(runs) {
    var by = {}, list = [];
    runs.slice().reverse().forEach(function (r) {
      var p = problemOf(r);
      if (!p) return;
      var key = [r.train, p.kind, p.alias, p.step, norm(p.msg)].join("|");
      var c = by[key];
      if (!c) { c = by[key] = { key: key, n: list.length + 1, train: r.train, runs: [] }; list.push(c); }
      for (var k in p) c[k] = p[k]; // the newest wording wins
      c.runs.unshift(r);
    });
    list.forEach(function (c) {
      c.last = c.runs[0];
      c.first = c.runs[c.runs.length - 1];
      var t = Date.parse(c.last.started_at);
      var after = D.runs.filter(function (x) { return x.train === c.train && x.status === "passed" && Date.parse(x.started_at) > t; });
      c.open = !after.length;
      c.fixedBy = after.length ? after[after.length - 1] : null;
    });
    return list;
  }
  function tendency(runs) {
    var d = runs.filter(function (r) { return r.finished_at; }).slice(0, 20);
    if (!d.length) return { k: "none", icon: "·", label: "No runs" };
    var ok = d.map(function (r) { return r.status === "passed"; }), flips = 0;
    for (var i = 1; i < Math.min(d.length, 10); i++) if (ok[i] !== ok[i - 1]) flips++;
    if (!ok[0] && d.length > 1 && !ok[1]) return { k: "failing", icon: "↘", label: "Failing" };
    if (!ok[0]) return { k: "failing", icon: "✱", label: "New failure" };
    if (flips >= 3) return { k: "flaky", icon: "⇄", label: "Flaky" };
    if (d.length > 1 && !ok[1]) return { k: "recovered", icon: "↗", label: "Recovered" };
    return { k: "stable", icon: "→", label: "Stable" };
  }
  function tendencyChip(t) { return '<span class="tend t-' + t.k + '"><span aria-hidden="true">' + t.icon + "</span> " + esc(t.label) + "</span>"; }

  // ── filters ────────────────────────────────────────────────────────────
  var RANGES = [["24h", 864e5], ["7d", 7 * 864e5], ["30d", 30 * 864e5], ["all", Infinity]];
  function rangeMs() { for (var i = 0; i < RANGES.length; i++) if (RANGES[i][0] === state.range) return RANGES[i][1]; return Infinity; }
  function inWindow(r) { return Date.parse(r.started_at) >= now() - rangeMs(); }
  function filtered() {
    var q = state.q.toLowerCase();
    return D.runs.filter(function (r) {
      if (!inWindow(r)) return false;
      if (state.train && r.train !== state.train) return false;
      if (state.env && r.env !== state.env) return false;
      if (state.status && r.status !== state.status) return false;
      if (state.trigger && r.trigger.kind !== state.trigger) return false;
      if (q && (r.run_id + " " + r.train + " " + (r.summary || "") + " " + r.trigger.by + " " + (r.trigger.reason || "")).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function uniq(f) { var s = {}; D.runs.forEach(function (r) { s[f(r)] = 1; }); return Object.keys(s).sort(); }
  function selectBox(key, label, values) {
    return '<select data-f="' + key + '" aria-label="' + label + '"><option value="">' + label + ": all</option>" +
      values.map(function (v) { return "<option" + (state[key] === v ? " selected" : "") + ">" + esc(v) + "</option>"; }).join("") + "</select>";
  }
  function filtersHtml(count, noun) {
    var h = '<div class="filters card"><span class="flabel">⚲ Filters</span><div class="seg" role="group" aria-label="Time range">';
    RANGES.forEach(function (r) { h += '<button data-f="range" data-v="' + r[0] + '" class="' + (state.range === r[0] ? "on" : "") + '">' + (r[0] === "all" ? "All time" : "Last " + r[0]) + "</button>"; });
    h += "</div>";
    h += selectBox("train", "Train", uniq(function (r) { return r.train; }));
    h += selectBox("env", "Env", uniq(function (r) { return r.env; }));
    h += selectBox("status", "Status", uniq(function (r) { return r.status; }));
    h += selectBox("trigger", "Trigger", uniq(function (r) { return r.trigger.kind; }));
    h += '<input data-f="q" type="search" placeholder="Search run, summary, who…" value="' + esc(state.q) + '">';
    if (count != null) h += '<span class="count">' + plural(count, noun || "run") + "</span>";
    if (state.train || state.env || state.status || state.trigger || state.q || state.range !== "30d") h += '<button class="btn ghost" data-act="reset">✕ Reset</button>';
    return h + "</div>";
  }

  // ── chrome: sidebar + top bar ──────────────────────────────────────────
  // The menu's icons, a piece of the railway per page, drawn in the text colour (20x20, line).
  var NAV_ICON = (function () {
    var ln = function (d, c) { return '<path d="' + d + '" class="ln' + (c ? " " + c : "") + '"/>'; };
    var bx = function (x, y, w, h, r, c) { return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + r + '" class="ln' + (c ? " " + c : "") + '"/>'; };
    var dot = function (x, y, r) { return '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" class="dot"/>'; };
    var raw = {
      home: ln("M2.5 9 10 3.5 17.5 9") + bx(4.5, 8.5, 11, 8.5, 1) + ln("M8.5 17v-4h3v4") + dot(10, 7.6, 1.1),
      runs: bx(3, 3, 14, 9, 2) + '<path d="M8.5 5.4v4.2l3.6-2.1z" class="dot"/>' + ln("M2.5 15h15M2.5 17.5h15M5 15v2.5M10 15v2.5M15 15v2.5", "thin"),
      failures: ln("M2.5 10H5") + bx(5, 7.5, 3.6, 5, 1.2) + bx(11.4, 7.5, 3.6, 5, 1.2) + ln("M15 10h2.5") + ln("M10 3.5v2M7.3 4.6l1 1.4M12.7 4.6l-1 1.4", "thin"),
      advisor: ln("M10 11.5v6M7 17.5h6") + bx(6.5, 2.5, 7, 9, 3.5) + dot(10, 5.3, 1.3) + '<circle cx="10" cy="8.8" r="1.3" class="ln thin"/>',
      analytics: ln("M2.5 17.5h15") + ln("M5.5 17.5V10M10 17.5V5.5M14.5 17.5V8", "wide"),
      trains: bx(4, 2.5, 12, 12.5, 3.5) + ln("M6.5 5.5h7v3.5h-7z", "thin") + dot(7.2, 12, 0.9) + dot(12.8, 12, 0.9) + ln("M7 15l-2 2.5M13 15l2 2.5"),
      pages: bx(5, 2.5, 12, 4, 1.2, "thin") + bx(3, 8, 14, 4, 1.2) + bx(3, 13.5, 14, 4, 1.2),
    };
    var out = {};
    Object.keys(raw).forEach(function (k) { out[k] = '<svg class="nico" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">' + raw[k] + "</svg>"; });
    return out;
  })();
  function sidebar(active) {
    var nav = [["home", NAV_ICON.home, "Home"], ["runs", NAV_ICON.runs, "Runs"], ["failures", NAV_ICON.failures, "Failures"], ["advisor", NAV_ICON.advisor, "Advisor"], ["analytics", NAV_ICON.analytics, "Analytics"], ["trains", NAV_ICON.trains, "Trains"], ["pages", NAV_ICON.pages, "Page objects"]];
    var dis = dismissed(), tnow = now(), advN = advice().filter(function (a) { return a.cat !== "design" && !(dis[a.id] > tnow); }).length;
    var open = derived().clusters.filter(function (c) { return c.open; }).length;
    var h = '<aside class="side"><div class="brand"><span class="logo" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="30" height="30" aria-hidden="true"><g transform="scale(1)"><path d="M9.5 13.5 H36.5 V22.5 H18.5 V50.5 H9.5 Z" style="fill:var(--series-1);stroke:var(--series-1);stroke-width:3;stroke-linejoin:round"/><path d="M54.5 50.5 H27.5 V41.5 H45.5 V13.5 H54.5 Z" style="fill:var(--series-2);stroke:var(--series-2);stroke-width:3;stroke-linejoin:round"/><rect x="24" y="29" width="16" height="6" rx="3" style="fill:var(--accent)"/><circle cx="14" cy="18" r="2.6" style="fill:var(--surface-1)"/><circle cx="50" cy="46" r="2.6" style="fill:var(--surface-1)"/></g></svg></span><span>Switchyard<small>' + esc(D.yard) + "</small></span>" +
      '<button class="btn menu-btn" data-act="menu" aria-expanded="' + (state.menu ? "true" : "false") + '" aria-controls="side-more" aria-label="Menu"><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button></div><div class="side-more' + (state.menu ? " open" : "") + '" id="side-more">';
    h += '<input class="side-search" data-f="q" data-go="runs" type="search" placeholder="Search runs…" value="' + esc(state.q) + '" aria-label="Search runs">';
    h += '<nav class="side-nav">';
    nav.forEach(function (n) {
      h += '<a href="#/' + n[0] + '" class="' + (active === n[0] ? "on" : "") + '"><span class="ni" aria-hidden="true">' + n[1] + "</span>" + n[2] +
        (n[0] === "failures" && open ? '<span class="pill-n" aria-label="' + open + ' open">' + open + "</span>" : "") + (n[0] === "advisor" && advN ? '<span class="pill-n soft" aria-label="' + advN + ' to do">' + advN + "</span>" : "") + "</a>";
    });
    h += '</nav><div class="side-h">Trains (' + D.trains.length + ")</div><nav class=\"side-trains\">";
    D.trains.forEach(function (t) {
      var last = runsOf(t.train).filter(function (r) { return r.finished_at || r.status === "running"; })[0];
      var st = last ? last.status : "pending";
      h += '<a href="#/train/' + encodeURIComponent(t.train) + '" class="' + (active === "train:" + t.train ? "on" : "") + '"><span class="ring" aria-hidden="true"></span>' + esc(t.train) +
        '<span class="mini st-' + st + '" title="latest run: ' + esc(st) + '"><span aria-hidden="true">' + (ICON[st] || "·") + '</span><span class="sr">' + esc(st) + "</span></span></a>";
    });
    h += '</nav><div class="side-foot">';
    h += D.live
      ? '<span class="live ' + (liveOk ? "on" : "") + '"><i></i>' + (liveOk ? "Live" : "Connecting…") + "</span>"
      : '<span class="live"><i></i>Snapshot · ' + esc(when(D.generated_at)) + "</span>";
    return h + '<button class="btn" data-act="theme" aria-label="Toggle light or dark theme"><svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10 3a7 7 0 0 1 0 14z" fill="currentColor"/></svg> Theme</button></div></div></aside>';
  }
  function crumbs(items) {
    return '<div class="topbar"><span class="crumbs">' + items.map(function (it, i) {
      return i < items.length - 1 && it[1] ? '<a href="' + it[1] + '">' + esc(it[0]) + "</a>" : "<b>" + esc(it[0]) + "</b>";
    }).join('<span class="sep">›</span>') + "</span></div>";
  }
  function kpi(label, value, note) {
    return '<div class="card kpi"><span class="label">' + esc(label) + '</span><span class="value num">' + esc(value) + '</span><span class="sub">' + esc(note || "") + "</span></div>";
  }
  function summaryKpis(runs) {
    var done = runs.filter(function (r) { return r.finished_at; });
    var passed = done.filter(function (r) { return r.status === "passed"; }).length;
    var broken = 0, failedCars = 0, callbacks = 0;
    runs.forEach(function (r) {
      r.couplings.forEach(function (c) { if (c.held === false) broken++; });
      r.cars.forEach(function (v) { if (eff(r, v) === "failed") failedCars++; });
      callbacks += r.callbacks.length;
    });
    return '<div class="kpis">' +
      kpi("Runs", runs.length, done.length + " finished") +
      kpi("Pass rate", pct(passed, done.length), passed + " of " + done.length + " passed") +
      kpi("Broken handoffs", broken, "couplings that did not hold") +
      kpi("Failed cars", failedCars, "a car's own action failed") +
      kpi("Callbacks", callbacks, "returns to an earlier car") +
      kpi("Median run", fmtMs(quantile(done.map(function (r) { return r.duration_ms; }), 0.5)), "start to manifest") + "</div>";
  }

  // ── home ───────────────────────────────────────────────────────────────
  function bars(runs, n) {
    var list = runs.filter(function (r) { return r.finished_at || r.status === "running"; }).slice(0, n).reverse();
    var h = '<span class="bars" role="list" aria-label="Last ' + n + ' runs, oldest first">';
    for (var i = list.length; i < n; i++) h += '<i class="none" aria-hidden="true"></i>';
    list.forEach(function (r) {
      h += '<a role="listitem" href="#/run/' + encodeURIComponent(r.run_id) + '" class="st-' + esc(r.status) + '" data-tip="' + esc("Run #" + runNo(r) + " · " + when(r.started_at) + "\n" + ICON[r.status] + " " + r.status + " · " + r.env + (r.duration_ms != null ? " · " + fmtMs(r.duration_ms) : "") + "\n" + (r.summary || "")) + '"><span class="sr">' + esc(r.status) + "</span></a>";
    });
    return h + "</span>";
  }
  function onboarding() {
    var steps = D.trains.length
      ? [["Run a train", "switchyard run " + D.trains[0].train + " --env " + (D.trains[0].environments[0] || "<env>"), "Its manifest lands in the yard and shows up here."], ["Put it on the timetable", "switchyard timetable", "Scheduled runs give every chart here its history."], ["Watch it live", "switchyard serve", "This page then updates as runs finish."]]
      : [["Describe a car", "cars/<system>/<name>.yaml", "One system's sub-process: its steps, inputs, outputs and signals."], ["Couple cars into a train", "trains/<name>.yaml", "Which car hands what to which, and how long a handoff may wait."], ["Check and run it", "switchyard validate && switchyard run <train> --env <env>", "Validation catches a broken handoff before anything runs."]];
    return '<div class="card onboard"><h2>' + (D.trains.length ? "No runs yet" : "An empty yard") + '</h2><p class="sub">' + (D.trains.length ? "The yard has " + plural(D.trains.length, "train") + " but none has run. Three steps to a first result:" : "Nothing is defined yet. Three steps to a first train:") + '</p><ol class="steps">' +
      steps.map(function (s) { return "<li><b>" + esc(s[0]) + '</b><code>' + esc(s[1]) + '</code><button class="btn ghost" type="button" data-act="copy" data-copy="' + esc(s[1]) + '" aria-label="Copy ' + esc(s[1]) + '">Copy</button><span class="sub">' + esc(s[2]) + "</span></li>"; }).join("") + "</ol></div>";
  }
  function viewHome() {
    if (!D.runs.length) return crumbs([["Home"]]) + onboarding();
    var d = derived();
    var t0 = new Date(now()); t0.setHours(0, 0, 0, 0);
    var today = D.runs.filter(function (r) { return Date.parse(r.started_at) >= t0.getTime(); }).length;
    var rows = D.trains.map(function (t) {
      var runs = runsOf(t.train), last20 = runs.filter(function (r) { return r.finished_at; }).slice(0, 20);
      var passed = last20.filter(function (r) { return r.status === "passed"; }).length;
      return { t: t, runs: runs, tend: tendency(runs), rate: last20.length ? passed / last20.length : null, last: runs[0], n: last20.length, passed: passed };
    });
    var order = { failing: 0, flaky: 1, recovered: 2, stable: 3, none: 4 };
    rows.sort(function (a, b) { return order[a.tend.k] - order[b.tend.k] || (a.rate || 0) - (b.rate || 0); });
    var failing = rows.filter(function (x) { return x.tend.k === "failing"; }).length;
    var flaky = rows.filter(function (x) { return x.tend.k === "flaky"; }).length;
    var rated = rows.filter(function (x) { return x.rate != null; });
    var avg = rated.length ? rated.reduce(function (a, x) { return a + x.rate; }, 0) / rated.length : null;
    var openC = d.clusters.filter(function (c) { return c.open; });

    var h = crumbs([["Home"]]);
    h += '<div class="pillbar card"><span><b class="num">' + D.trains.length + "</b> trains</span>" +
      '<span class="pb-fail"><i aria-hidden="true"></i><b class="num">' + failing + "</b> failing now</span>" +
      '<span class="pb-flaky"><i aria-hidden="true"></i><b class="num">' + flaky + "</b> flaky</span>" +
      '<span><b class="num">' + (avg == null ? "—" : Math.round(avg * 100) + "%") + "</b> avg pass rate</span>" +
      '<span><b class="num">' + openC.length + "</b> open failure clusters</span>" +
      '<span><b class="num">' + today + "</b> runs today</span></div>";

    h += '<div class="home-grid"><div class="card flush"><div class="card-h"><h2>Train health</h2><a class="btn ghost" href="#/trains">View all</a></div>';
    h += '<table class="data health"><thead><tr><th>Train</th><th>Last 20 runs</th><th>Tendency</th><th class="r">Pass rate</th><th>Latest run</th></tr></thead><tbody>';
    if (!rows.length) h += '<tr><td colspan="5" class="empty">No trains in this yard.</td></tr>';
    rows.forEach(function (x) {
      h += '<tr><td><a class="tname" href="#/train/' + encodeURIComponent(x.t.train) + '">' + esc(x.t.train) + '</a><div class="tags">' +
        x.t.environments.map(function (e) { return '<span class="tag">' + esc(e) + "</span>"; }).join("") +
        (x.t.requests && x.t.requests.allowed ? '<span class="tag tag-mcp">MCP</span>' : "") + "</div></td>" +
        "<td>" + bars(x.runs, 20) + "</td><td>" + tendencyChip(x.tend) + "</td>" +
        '<td class="r num rate ' + (x.rate == null ? "" : x.rate >= 0.9 ? "ok" : x.rate >= 0.6 ? "meh" : "bad") + '" title="' + x.passed + " of " + x.n + ' passed">' + (x.rate == null ? "—" : Math.round(x.rate * 100) + "%") + "</td>" +
        "<td>" + (x.last ? '<a href="#/run/' + encodeURIComponent(x.last.run_id) + '" class="latest">' + badge(x.last.status) + '<span class="sub">' + esc(ago(x.last.started_at)) + " · " + (x.last.status === "running" ? "…" : fmtMs(x.last.duration_ms)) + "</span></a>" : '<span class="sub">never run</span>') + "</td></tr>";
    });
    h += "</tbody></table></div>";

    h += '<div class="card flush"><div class="card-h"><h2>Recent activity</h2><a class="btn ghost" href="#/runs">All runs</a></div><div class="activity">';
    D.runs.slice(0, 10).forEach(function (r) {
      var done = lastVisits(r).filter(function (v) { return v.status !== "skipped"; });
      var ok = done.filter(function (v) { return eff(r, v) === "passed"; }).length;
      h += '<a class="act st-' + esc(r.status) + '" href="#/run/' + encodeURIComponent(r.run_id) + '">' + badge(r.status) +
        '<span class="what"><b>' + esc(r.train) + '</b><span class="sub">Run #' + runNo(r) + " · " + esc(r.trigger.kind) + " · " + esc(ago(r.started_at)) + "</span></span>" +
        '<span class="num r"><b>' + (done.length ? ok + "/" + r.cars.filter(function (v, i, a) { return a.findIndex(function (w) { return w.alias === v.alias; }) === i; }).length : "—") + '</b><span class="sub">' + (r.status === "running" ? "…" : fmtMs(r.duration_ms)) + "</span></span></a>";
    });
    if (!D.runs.length) h += '<p class="empty">No runs yet.</p>';
    h += "</div></div></div>";

    if (openC.length) {
      h += '<div class="card section flush"><div class="card-h"><h2>Open failure clusters</h2><a class="btn ghost" href="#/failures">All failures</a></div><div class="clist">';
      openC.slice().sort(function (a, b) { return b.runs.length - a.runs.length; }).slice(0, 4).forEach(function (c) { h += clusterRow(c, c.runs, true); });
      h += "</div></div>";
    }
    return h;
  }

  // ── runs feed ──────────────────────────────────────────────────────────
  function runRow(r, compact) {
    var counts = { passed: 0, broken: 0, failed: 0, skipped: 0 };
    lastVisits(r).forEach(function (v) { var s = eff(r, v); if (s in counts) counts[s]++; });
    var track = "";
    r.cars.forEach(function (v) {
      var s = eff(r, v);
      track += '<i class="st-' + s + '" data-tip="' + esc(v.alias + (v.visit > 1 ? " (visit " + v.visit + ")" : "") + "\n" + ICON[s] + " " + s + (v.duration_ms != null ? " · " + fmtMs(v.duration_ms) : "")) + '"></i>';
      if (v.signal && r.callbacks.some(function (c) { return c.from === v.alias; })) track += '<i class="cb" data-tip="callback: ' + esc(v.signal.name) + '">↩</i>';
    });
    var cl = derived().byRun[r.run_id];
    var c = '<div class="counts">' +
      '<span class="cnt-passed" title="cars passed"><b>✓</b>' + counts.passed + "</span>" +
      '<span class="cnt-broken" title="broken handoffs"><b>⚠</b>' + counts.broken + "</span>" +
      '<span class="cnt-failed" title="cars failed"><b>✕</b>' + counts.failed + "</span>" +
      '<span title="cars skipped"><b>–</b>' + counts.skipped + "</span>" +
      (r.callbacks.length ? '<span title="callbacks" class="cnt-cb"><b>↩</b>' + r.callbacks.length + "</span>" : "") + "</div>";
    return '<a class="row' + (compact ? " compact" : "") + '" href="#/run/' + encodeURIComponent(r.run_id) + '">' +
      '<span class="stripe st-' + esc(r.status) + '"></span>' +
      "<span>" + badge(r.status) + "</span>" +
      '<span><div class="title">' + esc(r.train) + '<span class="env">#' + runNo(r) + " · " + esc(r.env) + "</span>" + (cl ? '<span class="tag tag-cl">Cluster #' + cl.n + "</span>" : "") + '</div><div class="summary">' + esc(r.summary || "running…") + "</div></span>" +
      '<span class="hide-sm">' + c + '<div class="cars-track" style="margin-top:4px">' + track + "</div></span>" +
      '<span class="right-col hide-sm"><div>' + esc(r.trigger.kind) + " · " + esc(r.trigger.by) + '</div><div class="sub" title="' + esc(r.started_at) + '">' + esc(ago(r.started_at)) + "</div></span>" +
      '<span class="right-col num">' + (r.status === "running" ? "…" : fmtMs(r.duration_ms)) + "</span></a>";
  }
  function viewRuns() {
    var runs = filtered();
    var h = crumbs([["Runs"]]) + filtersHtml(runs.length) + summaryKpis(runs) + '<div class="feed">';
    if (!runs.length) h += '<div class="card empty">No runs match. Widen the time range, clear a filter, or run a train: <code>switchyard run &lt;train&gt; --env &lt;env&gt;</code></div>';
    runs.slice(0, state.shown).forEach(function (r) { h += runRow(r); });
    h += "</div>";
    if (runs.length > state.shown) h += '<p style="text-align:center"><button class="btn" data-act="more">Show ' + Math.min(50, runs.length - state.shown) + " more of " + (runs.length - state.shown) + "</button></p>";
    return h;
  }

  // ── failure diagnosis: most likely / next, from this run and the history ──
  function handoffHistory(r, p) {
    var key = p.from.join("+") + ">" + p.alias, held = [], broke = 0;
    runsOf(r.train).forEach(function (x) {
      if (x === r) return;
      x.couplings.forEach(function (c) {
        if (c.from.join("+") + ">" + c.to !== key || c.held === null) return;
        if (c.held) held.push(c.waited_ms); else broke++;
      });
    });
    return { held: held, broke: broke };
  }
  function couplingCfg(r, alias) {
    var t = trainOf(r.train);
    var c = t && t.cars.filter(function (x) { return x.alias === alias; })[0];
    return c || {};
  }
  var poLinkOf = {}; // run id -> page object the diagnosis points at
  function diagnose(r, p) {
    var clues = [], likely = "", next = "", fix = null;
    var cl = derived().byRun[r.run_id];
    var others = cl ? cl.runs.filter(function (x) { return x !== r; }) : [];
    if (p.kind === "error") {
      likely = "The yard refused the run before it left: nothing ran, so nothing in " + (r.train) + " was tested.";
      next = "Fix the request (a parameter, the environment or the train definition) and dispatch it again.";
      clues.push("status is error: preflight, not a car");
    } else if (p.kind === "broken" && /expected|expect/i.test(p.msg)) {
      likely = "The handoff arrived, but it was not what " + p.alias + " expects: " + p.msg + ".";
      next = "If " + sysName(p.system) + " changed on purpose, update couple.expect on " + p.alias + "; otherwise this is a real regression in " + sysName(p.system) + ".";
      clues.push("the value arrived (the wait was not the problem)");
    } else if (p.kind === "broken") {
      var hh = handoffHistory(r, p), c = couplingFor(r, lastVisitOf(r, p.alias)) || {};
      var cfg = couplingCfg(r, p.alias), win = (cfg.wait_s || 0) * 1000;
      var p95 = quantile(hh.held, 0.95), med = quantile(hh.held, 0.5);
      var src = (p.from || []).join(", ") || "the car before";
      var srcSys = (function () { var v = lastVisitOf(r, (p.from || [])[0]); return v ? sysName(v.system) : "the source"; })();
      clues.push("waited " + fmtMs(c.waited_ms) + " over " + plural(c.attempts || 0, "attempt") + (win ? " (window " + fmtMs(win) + ")" : ""));
      if (hh.held.length) clues.push("held " + hh.held.length + " of " + (hh.held.length + hh.broke) + " earlier times, median wait " + fmtMs(med) + ", p95 " + fmtMs(p95));
      if (win && p95 != null && p95 > win * 0.6) {
        likely = "The handoff is slow, not lost: when it holds, it takes up to " + fmtMs(p95) + " of the " + fmtMs(win) + " window, so a slower day runs out of time.";
        next = "Raise couple.wait.timeout_s on " + p.alias + " from " + cfg.wait_s + " to " + Math.ceil((p95 * 2) / 1000) + " (twice the p95 hold).";
        fix = "couple:\n  wait:\n    timeout_s: " + Math.ceil((p95 * 2) / 1000);
      } else {
        likely = src + " (" + srcSys + ") handed off " + Object.keys(c.carried || {}).join(", ") + ", but " + sysName(p.system) + " never saw it" +
          (med != null ? ", although it normally arrives in " + fmtMs(med) : "") + ": it was lost between the two systems, or delivered under another key.";
        var keys = Object.keys(c.carried || {}), k0 = keys[0];
        next = "Look up " + (k0 ? k0 + " = " + json(c.carried[k0]) : "the carried values") + " in " + sysName(p.system) + " directly. If it appears later, raise the wait; if it never does, the pipeline between " + srcSys + " and " + sysName(p.system) + " dropped it.";
        if (others.length) clues.push(plural(others.length, "other run") + " broke the same way");
      }
      if (lastVisitOf(r, (p.from || [])[0]) && eff(r, lastVisitOf(r, p.from[0])) === "passed") clues.push(src + " itself passed: the submission happened");
    } else if (/\b5\d\d\b|unavailable|bad gateway|gateway timeout|econnrefused|econnreset|enotfound/i.test(p.msg)) {
      likely = sysName(p.system).replace(/^the/, "The") + " answered with a server or network error: the environment (" + r.env + ") was down, not the test.";
      next = "Check " + r.env + "'s health and re-run. If it is a known blip, set retries: 1 on " + p.alias + " so a single bad response does not fail the train.";
      clues.push("the error is a server/network status");
      if (others.length) clues.push("seen in " + plural(others.length, "other run"));
    } else if (/timeout|timed out|waiting for|not found|locator|no element|detached/i.test(p.msg)) {
      var srcPo = couplingCfg(r, p.alias).source, poF = poFile(srcPo);
      var poG = poF ? pageObjects().list.filter(function (g) { return g.po === poF; })[0] : null;
      var passedBefore = runsOf(r.train).filter(function (x) { return Date.parse(x.started_at) < Date.parse(r.started_at); }).some(function (x) { var vv = lastVisitOf(x, p.alias); return vv && eff(x, vv) === "passed"; });
      clues.push("the error is a wait or locator timeout");
      if (poG) {
        likely = "The page changed under its page object: step " + p.step + " looks for an element that " + poF + " (generated " + ageText(poG) + ") still expects, and the page no longer has it.";
        next = "Open the trace at step " + p.step + " to see the page as it is now, then regenerate " + poF + " with the crawler and validate the yard. If the element is there but slow, raise timeout_s instead.";
        poLinkOf[r.run_id] = poF;
        if (poG.age != null && poG.age > 14) clues.push("the page object is " + plural(poG.age, "day") + " old");
        if (passedBefore) clues.push("the same car passed in earlier runs: the test did not change, the page did");
      } else {
        likely = "Step " + p.step + " could not find or use what it was looking for: the page changed, or it loaded slower than the timeout.";
        next = "Open the trace at step " + p.step + ". If the element moved, fix the locator in the car; if it is slow, raise timeout_s.";
      }
      if (others.length) clues.push("seen in " + plural(others.length, "other run"));
    } else if (p.step === "callback") {
      likely = "The train kept being sent back: a callback fired more often than its max_returns allows.";
      next = "Check why the later car keeps signalling; raise max_returns only if more round trips are legitimate.";
    } else {
      likely = p.alias + " failed in step " + p.step + ": " + p.msg;
      next = "Open " + p.alias + " below: its steps, inputs and artifacts show where it stopped.";
    }
    var v = lastVisitOf(r, p.alias);
    if (v && v.artifacts && v.artifacts.some(function (a) { return /\.(png|jpe?g)$/i.test(a); })) clues.push("a screenshot of the failure is attached");
    if (v && v.artifacts && v.artifacts.some(function (a) { return /trace\.zip$/.test(a); })) clues.push("a Playwright trace is attached");
    return { likely: likely, next: next, fix: fix, clues: clues, strength: clues.length >= 3 ? "Strong" : clues.length === 2 ? "Fair" : "Weak" };
  }
  function carHistory(train, alias, n) {
    return runsOf(train).filter(function (r) { return r.finished_at; }).slice(0, n).reverse().map(function (r) {
      var v = lastVisitOf(r, alias);
      return { r: r, s: v ? eff(r, v) : r.status === "error" ? "error" : "skipped" };
    });
  }
  function squares(hist, current) {
    return '<span class="squares">' + hist.map(function (x) {
      return '<a href="#/run/' + encodeURIComponent(x.r.run_id) + '" class="st-' + x.s + (x.r === current ? " cur" : "") + '" data-tip="' + esc("Run #" + runNo(x.r) + " · " + when(x.r.started_at) + "\n" + ICON[x.s] + " " + x.s) + '"><span class="sr">' + x.s + "</span></a>";
    }).join("") + "</span>";
  }
  function streakText(r) {
    var list = runsOf(r.train).filter(function (x) { return x.finished_at; });
    var i = list.indexOf(r), n = 0, lastPass = null;
    for (var j = i; j < list.length; j++) { if (list[j].status === "passed") { lastPass = list[j]; break; } n++; }
    var newer = list.slice(0, i).filter(function (x) { return x.status !== "passed"; }).length;
    var later = i > 0 ? " · " + (newer === i ? "still failing in the " + plural(i, "later run") : "passed again later") : "";
    if (!lastPass) return "Has not passed in any recorded run" + later;
    return (n === 1 ? "New failure: the run before passed (" : "Failing for " + n + " runs, last passed in ") + runLink(lastPass) + ", " + esc(ago(lastPass.started_at)) + (n === 1 ? ")" : "") + later;
  }
  function headline(r) {
    var p = problemOf(r);
    if (!p) return "";
    var dx = diagnose(r, p), cl = derived().byRun[r.run_id];
    var h = '<div class="headline card st-' + esc(r.status) + '"><div class="hl-top">' + badge(r.status) +
      '<span class="path mono">' + esc(r.train) + ' › <b>' + esc(p.alias) + "</b>" + (p.step && p.step !== "—" ? " › " + esc(p.step) : "") + "</span>" +
      (p.car ? '<span class="tag">' + esc(p.car) + "</span>" : "") + '<span class="tag">' + esc(r.env) + "</span></div>";
    h += '<div class="hl-msg">' + esc(p.msg) + "</div>";
    h += '<div class="sub hl-when">' + streakText(r) + "</div>";
    h += '<dl class="dx"><dt>Most likely</dt><dd>' + esc(dx.likely) + '<div class="sub">' + esc(dx.strength) + " · " + plural(dx.clues.length, "clue") + " agree" + (dx.clues.length === 1 ? "s" : "") +
      (dx.clues.length ? '<details class="clues"><summary>All clues</summary><ul>' + dx.clues.map(function (c) { return "<li>" + esc(c) + "</li>"; }).join("") + "</ul></details>" : "") + "</div></dd>";
    if (poLinkOf[r.run_id]) h += '<dt>Page object</dt><dd><a href="#/page/' + encodeURIComponent(poLinkOf[r.run_id]) + '" class="mono">' + esc(poLinkOf[r.run_id]) + "</a> · " + esc(pageObjects().list.filter(function (g) { return g.po === poLinkOf[r.run_id]; })[0].state.label) + "</dd>";
    h += "<dt>Next</dt><dd>" + esc(dx.next) + (dx.fix ? '<pre class="fix">' + esc("# " + p.alias + " in trains/" + r.train + ".yaml\n" + dx.fix) + "</pre>" : "") + "</dd>";
    if (cl) {
      var others = cl.runs.length - 1;
      h += "<dt>Cluster</dt><dd>" + (others ? "Same failure in " + plural(others, "other run") + ": " : "Only this run so far: ") +
        '<a href="#/failures" data-act="open-cluster" data-k="' + esc(cl.key) + '">cluster #' + cl.n + "</a>, " + (cl.open ? "open" : "resolved") +
        ", first seen " + esc(ago(cl.first.started_at)) + (cl.fixedBy ? ", passed again in " + runLink(cl.fixedBy) : "") + ".</dd>";
    }
    if (p.alias !== "preflight" && p.alias !== "train") h += "<dt>History</dt><dd>" + squares(carHistory(r.train, p.alias, 25), r) + '<span class="sub"> ' + esc(p.alias) + ", last 25 runs</span></dd>";
    h += "</dl>";
    var v = lastVisitOf(r, p.alias);
    h += '<div class="hl-foot sub"><span>' + esc(r.trigger.kind) + " by " + esc(r.trigger.by) + "</span><span>" + fmtMs(r.duration_ms) + "</span>" +
      (v && v.attempts > 1 ? "<span>" + plural(v.attempts, "attempt") + "</span>" : "") + "<span>" + esc(when(r.started_at)) + "</span></div>";
    return h + "</div>";
  }

  // ── run detail ─────────────────────────────────────────────────────────
  function kvTable(obj) {
    var keys = Object.keys(obj || {});
    if (!keys.length) return '<p class="sub">none</p>';
    return '<table class="kv">' + keys.map(function (k) { return "<tr><td>" + esc(k) + "</td><td><code>" + esc(json(obj[k])) + "</code></td></tr>"; }).join("") + "</table>";
  }
  function waterfall(v) {
    var steps = v.steps || [];
    if (!steps.length) return '<p class="sub">No steps recorded.</p>';
    var starts = steps.filter(function (s) { return s.started_at; }).map(function (s) { return Date.parse(s.started_at); });
    var base = starts.length ? Math.min.apply(null, starts) : 0;
    var end = base;
    steps.forEach(function (s) { if (s.started_at) end = Math.max(end, Date.parse(s.started_at) + (s.duration_ms || 0)); });
    var total = Math.max(1, end - base);
    var h = '<div class="wf">';
    steps.forEach(function (s) {
      var left = s.started_at ? ((Date.parse(s.started_at) - base) / total) * 100 : 0;
      var width = s.started_at ? Math.max(0.6, ((s.duration_ms || 0) / total) * 100) : 100;
      var tipText = s.id + "\n" + ICON[s.status] + " " + s.status + (s.duration_ms != null ? " · " + fmtMs(s.duration_ms) : "") + (s.note ? "\n" + s.note : "");
      h += '<span class="name"><span class="icon st-' + s.status + '" aria-hidden="true">' + (ICON[s.status] || "·") + "</span>" + esc(s.id) + "</span>";
      h += '<span class="lane" data-tip="' + esc(tipText) + '"><i class="st-' + s.status + '" style="left:' + left.toFixed(2) + "%;width:" + Math.min(100 - left, width).toFixed(2) + '%"></i></span>';
      h += '<span class="ms">' + (s.duration_ms != null ? fmtMs(s.duration_ms) : s.status) + "</span>";
    });
    return h + '</div><p class="sub" style="margin-top:6px">Last attempt, ' + fmtMs(total) + " end to end. Dashed: declared but not reported by the car. Skipped: an optional step that did not apply.</p>";
  }
  function artifacts(v) {
    if (!v.artifacts || !v.artifacts.length) return "";
    var h = '<div class="section"><h3>Artifacts</h3><div class="artifacts">';
    v.artifacts.forEach(function (a) {
      var name = a.split("/").pop();
      if (/\.(png|jpe?g|webp|gif)$/i.test(a)) h += '<a class="thumb" href="' + esc(artUrl(a)) + '" target="_blank" rel="noopener"><img alt="' + esc(name) + '" src="' + esc(artUrl(a)) + '"><span>' + esc(name) + "</span></a>";
      else h += '<a class="file" href="' + esc(artUrl(a)) + '" download>' + (/trace/.test(name) ? "🧭" : "📄") + " " + esc(name) + "</a>";
    });
    h += "</div>";
    if (v.artifacts.some(function (a) { return /trace\.zip$/.test(a); })) h += '<p class="sub">Open a trace with <code>npx playwright show-trace trace.zip</code>.</p>';
    return h + "</div>";
  }
  function visitDetail(run, v, t) {
    var s = eff(run, v);
    var meta = t ? t.cars.filter(function (c) { return c.alias === v.alias; })[0] : null;
    var h = '<div class="card detail"><h2><span class="sys">' + sysDot(v.system) + esc(v.alias) + "</span>" + badge(s) + (v.visit > 1 ? '<span class="sub">visit ' + v.visit + "</span>" : "") + shapeChips(v) + "</h2>";
    if (v.skip_reason) h += '<div class="section"><div class="note">– Skipped, and the run is unaffected: ' + esc(v.skip_reason) + "</div></div>";
    h += '<div class="sub">' + esc(v.car) + " · " + esc(v.system) + (meta ? " · " + esc(meta.adapter) : "") + "</div>";
    if (meta && meta.description) h += '<p class="sub">' + esc(meta.description) + "</p>";
    if (v.error) h += '<div class="section"><div class="error mono' + (s === "broken" ? " broken" : "") + '">' + esc(v.error) + "</div></div>";
    h += '<div class="section"><h3>Steps</h3>' + waterfall(v) + "</div>";
    var c = couplingFor(run, v);
    if (c) {
      h += '<div class="section"><h3>Handoff in</h3><p>' + esc((c.from.join(", ") || "?") + " → " + c.to) + " " + badge(c.held === null ? "running" : c.held ? "passed" : "broken") +
        ' <span class="sub">' + plural(c.attempts, "attempt") + " · " + fmtMs(c.waited_ms) + "</span></p>" +
        (c.reason ? '<p class="sub">' + esc(c.reason) + "</p>" : "") + kvTable(c.carried) + "</div>";
    }
    if (v.signal) {
      var cb = run.callbacks.filter(function (x) { return x.from === v.alias && x.signal === v.signal.name; });
      h += '<div class="section"><h3>Signal</h3><p><b class="cbtext">↩ ' + esc(v.signal.name) + "</b>" +
        (cb.length ? " → returned to <b>" + esc(cb[cb.length - 1].return_to) + "</b>" : ' <span class="sub">(no callback routes it)</span>') + "</p>" + kvTable(v.signal.payload) + "</div>";
    }
    h += '<div class="grid2 section"><div><h3>Inputs</h3>' + kvTable(v.inputs) + "</div><div><h3>Outputs</h3>" + kvTable(v.outputs) + "</div></div>";
    h += artifacts(v);
    return h + "</div>";
  }
  function viewRun(id) {
    var r = runOf(id);
    if (!r) return crumbs([["Runs", "#/runs"], [id]]) + '<div class="card empty">No run <code>' + esc(id) + '</code> in this report. <a href="#/runs">Back to runs</a></div>';
    var t = trainOf(r.train);
    if (picked[id] == null || picked[id] >= r.cars.length) {
      var idx = -1;
      r.cars.forEach(function (v, i) { if (idx < 0 && ["broken", "failed", "running"].indexOf(eff(r, v)) >= 0) idx = i; });
      picked[id] = idx >= 0 ? idx : Math.max(0, r.cars.length - 1);
    }
    var h = crumbs([["Trains", "#/trains"], [r.train, "#/train/" + encodeURIComponent(r.train)], ["Run #" + runNo(r)]]);
    h += '<div class="run-head">' + badge(r.status, true) + "<h1>" + esc(r.train) + ' <span class="muted">#' + runNo(r) + '</span></h1><span class="sub mono">' + esc(r.run_id) + "</span>" +
      '<span class="run-acts"><button class="btn ghost" type="button" data-act="copy" data-copy="' + esc(r.run_id) + '">Copy id</button><button class="btn ghost" type="button" data-act="copy" data-copy="' + esc(location.href.split("#")[0] + "#/run/" + encodeURIComponent(r.run_id)) + '">Copy link</button></span></div>';
    h += '<div class="facts"><span>Started <b>' + esc(when(r.started_at)) + "</b></span><span>Duration <b>" + (r.status === "running" ? "running" : fmtMs(r.duration_ms)) + "</b></span>" +
      "<span>Env <b>" + esc(r.env) + "</b></span><span>Trigger <b>" + esc(r.trigger.kind) + "</b> by <b>" + esc(r.trigger.by) + "</b></span>" +
      (r.trigger.reason ? "<span>Reason <b>" + esc(r.trigger.reason) + "</b></span>" : "") +
      (Object.keys(r.params).length ? "<span>Params <code>" + esc(JSON.stringify(r.params)) + "</code></span>" : "") + "</div>";
    h += headline(r) || '<div class="verdict st-' + esc(r.status) + '">' + badge(r.status) + " " + esc(r.summary || "Running…") + "</div>";
    h += '<div class="card"><div class="scroll">' + r.svg + '</div><p class="sub">Click a car to open it. Hover any step, coupling or callback for detail.</p></div>';
    h += '<div class="split"><div class="card visits" role="listbox" aria-label="Car visits">';
    r.cars.forEach(function (v, i) {
      var s = eff(r, v);
      h += '<div class="visit' + (i === picked[id] ? " on" : "") + '" role="option" tabindex="0" aria-selected="' + (i === picked[id]) + '" data-visit="' + i + '">' +
        '<span class="sys">' + sysDot(v.system) + "<b>" + esc(v.alias) + "</b>" + (v.visit > 1 ? ' <span class="sub">×' + v.visit + "</span>" : "") + "</span>" + badge(s) +
        '<span class="meta">' + esc(v.car) + " · " + (v.duration_ms != null ? fmtMs(v.duration_ms) : "—") + (v.attempts > 1 ? " · " + v.attempts + " attempts" : "") + (v.signal ? " · ↩ " + esc(v.signal.name) : "") + (v.optional ? " · optional" : "") + (v.cleanup ? " · cleanup" : "") + (v.skip_reason ? " · " + esc(v.skip_reason) : "") + "</span></div>";
    });
    h += "</div>" + (r.cars[picked[id]] ? visitDetail(r, r.cars[picked[id]], t) : '<div class="card empty">No cars ran.</div>') + "</div>";
    return h;
  }

  // ── failures: clusters and flaky cars ──────────────────────────────────
  function clusterRow(c, runs, compact) {
    var open = !!state.open[c.key];
    var h = '<div class="cluster' + (open ? " open" : "") + '" id="cl-' + c.n + '"><button class="cl-h" data-act="toggle-cluster" data-k="' + esc(c.key) + '" aria-expanded="' + open + '">' +
      '<span class="chev" aria-hidden="true">' + (open ? "▾" : "▸") + "</span><b>Cluster #" + c.n + "</b>" +
      '<span class="tag">' + plural(runs.length, "run") + "</span>" +
      (c.open ? '<span class="tag tag-open">Open</span>' : '<span class="tag tag-ok">Resolved</span>') +
      '<span class="cl-where">' + badge(c.kind) + ' <span class="mono">' + esc(c.train) + " › " + esc(c.alias) + (c.step && c.step !== "—" ? " › " + esc(c.step) : "") + "</span></span>" +
      '<span class="sub cl-when">last ' + esc(ago(c.last.started_at)) + " · first " + esc(ago(c.first.started_at)) + "</span></button>";
    h += '<div class="cl-msg mono">' + esc(c.msg) + "</div>";
    if (open || !compact) {
      if (open) {
        var dx = diagnose(c.last, c);
        h += '<dl class="dx small"><dt>Most likely</dt><dd>' + esc(dx.likely) + "</dd><dt>Next</dt><dd>" + esc(dx.next) + "</dd>" +
          (c.alias !== "preflight" && c.alias !== "train" ? "<dt>History</dt><dd>" + squares(carHistory(c.train, c.alias, 30), null) + "</dd>" : "") + "</dl>";
        h += '<table class="data"><thead><tr><th>Run</th><th>Env</th><th>Trigger</th><th>Started</th><th class="r">Duration</th></tr></thead><tbody>';
        runs.slice(0, 12).forEach(function (r) {
          h += '<tr class="link" data-href="#/run/' + encodeURIComponent(r.run_id) + '"><td>' + badge(r.status) + " #" + runNo(r) + "</td><td>" + esc(r.env) + "</td><td>" + esc(r.trigger.kind + " · " + r.trigger.by) + '</td><td class="sub">' + esc(ago(r.started_at)) + '</td><td class="r num">' + fmtMs(r.duration_ms) + "</td></tr>";
        });
        if (runs.length > 12) h += '<tr><td colspan="5" class="sub">…and ' + (runs.length - 12) + " more</td></tr>";
        h += "</tbody></table>";
        if (c.fixedBy) h += '<p class="sub">Passed again in ' + runLink(c.fixedBy) + ", " + esc(ago(c.fixedBy.started_at)) + ".</p>";
      }
    }
    return h + "</div>";
  }
  function flakyCars(runs) {
    return carStats(runs).filter(function (s) { return (s.passed && (s.failed + s.broken) && s.flips >= 2) || s.retriedPass; }).map(function (s) {
      var bad = s.failed + s.broken;
      s.score = Math.round(100 * Math.min(1, s.flips / Math.max(1, s.visits - 1) + s.retriedPass / Math.max(1, s.visits)));
      s.cause = s.broken > s.failed ? "Timing (handoff)" : s.failed ? "Action" : "Transient";
      s.failRate = bad / s.visits;
      return s;
    }).sort(function (a, b) { return b.wasted - a.wasted || b.score - a.score; });
  }
  function viewFailures(sub) {
    var runs = filtered(), ids = {};
    runs.forEach(function (r) { ids[r.run_id] = 1; });
    var cls = derived().clusters.map(function (c) { return { c: c, runs: c.runs.filter(function (r) { return ids[r.run_id]; }) }; })
      .filter(function (x) { return x.runs.length; })
      .sort(function (a, b) { return (b.c.open - a.c.open) || b.runs.length - a.runs.length; });
    var flaky = flakyCars(runs);
    var h = crumbs([["Failures"]]) + filtersHtml(runs.length);
    h += '<div class="tabs"><a href="#/failures" class="' + (sub !== "flaky" ? "on" : "") + '">◈ Clusters (' + cls.length + ')</a><a href="#/failures/flaky" class="' + (sub === "flaky" ? "on" : "") + '">⇄ Flaky (' + flaky.length + ")</a></div>";
    if (sub === "flaky") {
      h += '<div class="card flush"><div class="card-h"><p class="sub" style="margin:0">Cars that pass and fail on the same train without a change in between: result flips from one run to the next, and passes that needed a transient retry. Sorted by the time their failures cost.</p></div>';
      if (!flaky.length) return h + '<p class="empty">No flaky cars in this window.</p></div>';
      h += '<div class="flist">';
      flaky.forEach(function (s) {
        h += '<div class="frow link" role="link" tabindex="0" data-href="#/train/' + encodeURIComponent(s.train) + '/cars"><span class="fi" aria-hidden="true">⇄</span><span><b>' + esc(s.alias) + '</b> <span class="sub">' + esc(s.car) + " · " + esc(s.train) + '</span><div class="sub">' +
          esc(s.cause) + " · " + plural(s.flips, "flip") + " · " + s.retriedPass + " retried pass" + (s.retriedPass === 1 ? "" : "es") + (s.lastBad ? " · last flake " + esc(ago(s.lastBad)) : "") + "</div></span>" +
          squares(carHistory(s.train, s.alias, 20), null) +
          '<span class="r num"><b>' + Math.round(s.failRate * 100) + '%</b><span class="sub"> fail</span></span><span class="r num"><b>' + s.score + '</b><span class="sub"> score</span></span><span class="r num"><b>' + fmtMs(s.wasted) + '</b><span class="sub"> lost</span></span></div>';
      });
      return h + "</div></div>";
    }
    h += '<div class="card flush"><div class="card-h"><p class="sub" style="margin:0">Each failed or broken run, grouped by root cause: the same car, the same step and the same error once ids and numbers are taken out. Triage a cluster once, not every run in it.</p></div>';
    if (!cls.length) return h + '<p class="empty">No failures in this window. ✓</p></div>';
    h += '<div class="clist">';
    cls.forEach(function (x) { h += clusterRow(x.c, x.runs, false); });
    return h + "</div></div>";
  }

  // ── charts (hand-built SVG; tooltips via data-tip) ─────────────────────
  var CW = 480, CH = 220, M = { l: 44, r: 12, t: 10, b: 28 };
  function axisY(max, fmt, ticks, ch) {
    ch = ch || CH;
    var h = "";
    for (var i = 0; i <= ticks; i++) {
      var v = (max / ticks) * i, y = ch - M.b - ((ch - M.t - M.b) * i) / ticks;
      h += '<line class="' + (i === 0 ? "baseline" : "gridline") + '" x1="' + M.l + '" x2="' + (CW - M.r) + '" y1="' + y + '" y2="' + y + '"/>';
      h += '<text class="tick" x="' + (M.l - 6) + '" y="' + (y + 4) + '" text-anchor="end">' + esc(fmt(v)) + "</text>";
    }
    return h;
  }
  function xLabels(labels, x, ch) {
    ch = ch || CH;
    var h = "", every = Math.max(1, Math.ceil(labels.length / 8));
    labels.forEach(function (l, i) { if (i % every === 0 || (i === labels.length - 1 && i % every >= every / 2 + 0.5)) h += '<text class="tick" x="' + x(i) + '" y="' + (ch - 8) + '" text-anchor="middle">' + esc(l) + "</text>"; });
    return h;
  }
  function niceMax(v) {
    if (v <= 0) return 1;
    var p = Math.pow(10, Math.floor(Math.log10(v))), n = v / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
  }
  /** Stacked bars: one per item, segments in `keys` order from the baseline. */
  function stacked(items, keys, label, ch, tipOf, hrefOf) {
    ch = ch || CH;
    var top = Math.max.apply(null, items.map(function (d) { return keys.reduce(function (a, k) { return a + (d[k] || 0); }, 0); }).concat([1]));
    var max = top <= 6 ? top : niceMax(top), ticks = top <= 6 ? top : ch < 200 ? 2 : 4;
    var n = Math.max(1, items.length), slot = (CW - M.l - M.r) / n, bw = Math.max(3, Math.min(28, slot * 0.66));
    var x = function (i) { return M.l + slot * i + slot / 2; };
    var sy = function (v) { return ((ch - M.t - M.b) * v) / max; };
    var h = '<svg viewBox="0 0 ' + CW + " " + ch + '" role="img" aria-label="' + esc(label) + '">' + axisY(max, function (v) { return Math.round(v); }, ticks, ch);
    items.forEach(function (d, i) {
      var y = ch - M.b, segs = keys.filter(function (k) { return d[k] > 0; });
      segs.forEach(function (k, j) {
        var hgt = sy(d[k]), gap = j < segs.length - 1 ? 2 : 0;
        y -= hgt;
        h += '<rect class="fill-' + k + '" x="' + (x(i) - bw / 2) + '" y="' + y + '" width="' + bw + '" height="' + Math.max(1, hgt - gap) + '" rx="' + (j === segs.length - 1 ? 4 : 1) + '"/>';
      });
      var hit = '<rect class="hit" x="' + (x(i) - slot / 2) + '" y="' + M.t + '" width="' + slot + '" height="' + (ch - M.t - M.b) + '" data-tip="' + esc(tipOf(d)) + '"/>';
      h += hrefOf ? '<a href="' + hrefOf(d) + '">' + hit + "</a>" : hit;
    });
    return h + xLabels(items.map(function (d) { return d.label; }), x, ch) + "</svg>";
  }
  function lineChart(points, max, fmt, label) {
    var n = points.length, slot = (CW - M.l - M.r) / Math.max(1, n);
    var x = function (i) { return M.l + slot * i + slot / 2; };
    var y = function (v) { return CH - M.b - ((CH - M.t - M.b) * v) / max; };
    var h = '<svg viewBox="0 0 ' + CW + " " + CH + '" role="img" aria-label="' + esc(label) + '">' + axisY(max, fmt, 4);
    var path = "", started = false;
    points.forEach(function (p, i) {
      if (p.y == null) { started = false; return; }
      path += (started ? "L" : "M") + x(i).toFixed(1) + "," + y(p.y).toFixed(1);
      started = true;
    });
    h += '<path class="line" d="' + path + '"/>';
    points.forEach(function (p, i) {
      if (p.y == null) return;
      h += '<circle class="dot" cx="' + x(i) + '" cy="' + y(p.y) + '" r="4" style="fill:var(--series-1)"/>';
      h += '<g data-tip="' + esc(p.tip) + '"><rect class="hit" x="' + (x(i) - slot / 2) + '" y="' + M.t + '" width="' + slot + '" height="' + (CH - M.t - M.b) + '"/></g>';
    });
    return h + xLabels(points.map(function (p) { return p.label; }), x) + "</svg>";
  }
  function dotHistory(runs) {
    var pts = runs.filter(function (r) { return r.duration_ms != null; }).slice().reverse();
    if (!pts.length) return '<p class="sub">No finished runs yet.</p>';
    var max = niceMax(Math.max.apply(null, pts.map(function (r) { return r.duration_ms; })));
    var n = pts.length, slot = (CW - M.l - M.r) / n;
    var x = function (i) { return M.l + slot * i + slot / 2; };
    var y = function (v) { return CH - M.b - ((CH - M.t - M.b) * v) / max; };
    var h = '<svg viewBox="0 0 ' + CW + " " + CH + '" role="img" aria-label="Run duration history">' + axisY(max, fmtMs, 4);
    pts.forEach(function (r, i) {
      var k = RESULTS.indexOf(r.status) >= 0 ? r.status : "failed";
      h += '<a href="#/run/' + encodeURIComponent(r.run_id) + '"><g data-tip="' + esc("Run #" + runNo(r) + " · " + when(r.started_at) + "\n" + ICON[r.status] + " " + r.status + " · " + fmtMs(r.duration_ms) + "\n" + (r.summary || "")) + '">' +
        '<rect class="hit" x="' + (x(i) - slot / 2) + '" y="' + M.t + '" width="' + slot + '" height="' + (CH - M.t - M.b) + '"/>' +
        '<circle class="dot fill-' + k + '" cx="' + x(i) + '" cy="' + y(r.duration_ms) + '" r="5"/></g></a>';
    });
    var labels = pts.map(function (r) { var d = new Date(r.started_at); return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }); });
    return h + xLabels(labels, x) + "</svg>";
  }
  function legend(keys, names) {
    return '<div class="legend">' + keys.map(function (k) { return '<span><i class="bg-' + k + '"></i>' + (ICON[k] || "") + " " + ((names && names[k]) || (k === "failed" ? "failed / error" : k)) + "</span>"; }).join("") + "</div>";
  }

  // ── stats shared by train, failures and analytics views ────────────────
  function carStats(runs) {
    var by = {};
    runs.slice().reverse().forEach(function (r) {
      r.cars.forEach(function (v) {
        if (v.status === "skipped" || v.status === "running" || v.status === "pending") return;
        var k = r.train + "|" + v.alias;
        var s = by[k] || (by[k] = { train: r.train, alias: v.alias, car: v.car, system: v.system, visits: 0, passed: 0, failed: 0, broken: 0, durs: [], retriedPass: 0, flips: 0, last: null, wasted: 0, lastBad: null });
        var e = eff(r, v);
        s.visits++;
        s[e] = (s[e] || 0) + 1;
        if (v.duration_ms != null && e === "passed") s.durs.push(v.duration_ms);
        if (e !== "passed") { s.wasted += r.duration_ms || 0; s.lastBad = r.started_at; }
        var c = couplingFor(r, v);
        if (e === "passed" && v.attempts > 1 && !(c && c.waited_ms && c.attempts > 1)) s.retriedPass++;
        if (s.last && s.last !== e) s.flips++;
        s.last = e;
      });
    });
    return Object.keys(by).map(function (k) { return by[k]; });
  }
  function handoffStats(runs) {
    var by = {};
    runs.forEach(function (r) {
      r.couplings.forEach(function (c) {
        if (c.held === null) return;
        var k = r.train + "|" + c.from.join("+") + "|" + c.to;
        var g = by[k] || (by[k] = { train: r.train, label: (c.from.join(", ") || "?") + " → " + c.to, held: 0, total: 0, waits: [], lastBreak: null, lastRun: null });
        g.total++;
        if (c.held) { g.held++; g.waits.push(c.waited_ms); }
        else if (!g.lastBreak) { g.lastBreak = c.reason; g.lastRun = r.run_id; }
      });
    });
    return Object.keys(by).map(function (k) { return by[k]; });
  }
  function handoffTable(list, withTrain) {
    if (!list.length) return '<p class="sub">No handoffs recorded in this window.</p>';
    var h = '<table class="data"><thead><tr>' + (withTrain ? "<th>Train</th>" : "") + '<th>Handoff</th><th class="r">Held</th><th>Hold rate</th><th class="r">Median wait</th><th class="r">p95 wait</th><th>Last break</th></tr></thead><tbody>';
    list.forEach(function (g) {
      h += "<tr" + (g.lastRun ? ' class="link" data-href="#/run/' + encodeURIComponent(g.lastRun) + '"' : "") + ">" + (withTrain ? "<td>" + esc(g.train) + "</td>" : "") + "<td>" + esc(g.label) + '</td><td class="r num">' + g.held + "/" + g.total + "</td>" +
        '<td><span class="meter" role="img" aria-label="' + pct(g.held, g.total) + ' held"><i style="width:' + ((g.held / g.total) * 100).toFixed(1) + '%"></i></span><span class="num">' + pct(g.held, g.total) + "</span></td>" +
        '<td class="r num">' + fmtMs(quantile(g.waits, 0.5)) + '</td><td class="r num">' + fmtMs(quantile(g.waits, 0.95)) + "</td><td>" + (g.lastBreak ? badge("broken") + ' <span class="sub">' + esc(g.lastBreak) + "</span>" : "—") + "</td></tr>";
    });
    return h + "</tbody></table>";
  }

  // ── trains ─────────────────────────────────────────────────────────────
  function viewTrains() {
    var h = crumbs([["Trains"]]) + '<div class="stack">';
    if (!D.trains.length) h += onboarding();
    D.trains.forEach(function (t) {
      var runs = runsOf(t.train);
      var done = runs.filter(function (r) { return r.finished_at; });
      var passed = done.filter(function (r) { return r.status === "passed"; }).length;
      h += '<div class="card train-card"><div class="head"><div><h2><a href="#/train/' + encodeURIComponent(t.train) + '">' + esc(t.train) + "</a> " + tendencyChip(tendency(runs)) + '</h2>' + (t.strip ? t.strip.replace('class="train-strip"', 'class="train-strip sm"') : "") + '<div class="sub">' + esc(t.description) + "</div>" +
        '<div class="sub">' + t.cars.map(function (c) { return '<span class="sys">' + sysDot(c.system) + esc(c.alias) + "</span>"; }).join(" → ") + "</div></div>" +
        '<div class="stats"><div><b class="num">' + pct(passed, done.length) + "</b><span>pass rate</span></div><div><b class=\"num\">" + runs.length + "</b><span>runs</span></div><div><b class=\"num\">" +
        fmtMs(quantile(done.map(function (r) { return r.duration_ms; }), 0.5)) + "</b><span>median</span></div></div></div>" +
        bars(runs, 40) + '<div class="scroll">' + (runs[0] ? runs[0].svg : t.design_svg) + "</div>" +
        '<p class="sub">' + (runs[0] ? "Last run (" + esc(ago(runs[0].started_at)) + ") drawn on the design." : "Design. Not run yet.") + ' <a href="#/train/' + encodeURIComponent(t.train) + '">Open train →</a></p></div>';
    });
    return h + "</div>";
  }
  // Train shape: parallel group, optional, condition, cleanup; and why a car was skipped harmlessly.
  function shapeChips(x) {
    if (!x) return "";
    var h = "";
    if (x.group) h += '<span class="tag tag-shape" title="Runs at the same time as the other cars in this group">⇉ ' + esc(x.group) + "</span>";
    if (x.optional) h += '<span class="tag tag-shape tag-optional" title="Its failure does not fail the run">optional</span>';
    if (x.when) h += '<span class="tag tag-shape tag-when" title="Runs only when this holds">if ' + esc(x.when) + "</span>";
    if (x.cleanup) h += '<span class="tag tag-shape" title="Runs after the main line, whatever happened; never changes the status">cleanup</span>';
    return h;
  }
  function subprocess(t, c) {
    var h = '<div class="subproc"><div class="hd" style="border-top-color:' + sysVar(c.system) + '"><b>' + esc(c.alias) + '</b><span class="sub">' + esc(c.car) + " · " + esc(c.system) + " · " + esc(c.adapter) + "</span></div><ol>";
    var inLabel = c.carry.length
      ? "in: " + c.carry.map(function (x) { return x.input + " ← " + x.from.join(", "); }).join("; ") + (c.wait_s ? " (wait ≤ " + c.wait_s + " s)" : "")
      : "in: " + (c.inputs.join(", ") || "—");
    h += '<li class="io"><span class="k">⇢</span>' + esc(inLabel) + "</li>";
    c.steps.forEach(function (s) {
      h += '<li><span class="k" title="' + esc(s.kind) + '">' + (KIND[s.kind] || "▸") + "</span>" + esc(s.name) + (s.description ? '<span class="sub" style="display:block">' + esc(s.description) + "</span>" : "");
      (s.emits || []).forEach(function (sig) {
        var cb = c.callbacks.filter(function (x) { return x.on === sig; })[0];
        h += '<span class="sig">↩ ' + esc(sig) + (cb ? " → callback to " + esc(cb.return_to) + " (max " + cb.max + ")" : " (not routed)") + "</span>";
      });
      h += "</li>";
    });
    h += '<li class="io"><span class="k">⇢</span>handoff: ' + esc(c.outputs.join(", ") || "—") + "</li></ol>";
    h += '<div class="ft">' + esc(c.description || "") + (c.source ? "<br>Generated by " + esc(c.source.generator) + (c.source.page_object ? " from " + esc(c.source.page_object) : "") : "") + "</div></div>";
    return h;
  }
  function runTrend(t, runs) {
    var list = runs.filter(function (r) { return r.finished_at; }).slice(0, 30).reverse().map(function (r) {
      var d = { r: r, label: "#" + runNo(r), passed: 0, broken: 0, failed: 0, skipped: 0 };
      if (r.status === "error") d.failed = t.cars.length;
      else lastVisits(r).forEach(function (v) { var s = eff(r, v); if (s in d) d[s]++; });
      return d;
    });
    if (!list.length) return '<p class="sub">No finished runs yet.</p>';
    return legend(["passed", "broken", "failed", "skipped"], { failed: "failed", skipped: "didn't run" }) + '<div class="chart">' +
      stacked(list, ["passed", "broken", "failed", "skipped"], "Cars per run by result", 150,
        function (d) { return "Run #" + runNo(d.r) + " · " + when(d.r.started_at) + "\n" + ICON[d.r.status] + " " + d.r.status + ["passed", "broken", "failed", "skipped"].filter(function (k) { return d[k]; }).map(function (k) { return "\n" + ICON[k] + " " + k + ": " + d[k]; }).join(""); },
        function (d) { return "#/run/" + encodeURIComponent(d.r.run_id); }) + "</div>";
  }
  function viewTrain(name, tab) {
    var t = trainOf(name);
    if (!t) return crumbs([["Trains", "#/trains"], [name]]) + '<div class="card empty">No train <code>' + esc(name) + '</code>. <a href="#/trains">Back to trains</a></div>';
    tab = tab || "runs";
    var runs = runsOf(name);
    var done = runs.filter(function (r) { return r.finished_at; });
    var last20 = done.slice(0, 20), p20 = last20.filter(function (r) { return r.status === "passed"; }).length;
    var cls = derived().clusters.filter(function (c) { return c.train === name; });
    var openC = cls.filter(function (c) { return c.open; });
    var flaky = flakyCars(runs);
    var base = "#/train/" + encodeURIComponent(name);
    var h = crumbs([["Trains", "#/trains"], [name]]);
    h += '<div class="card thead"><div><div class="th-name"><h1>' + esc(name) + "</h1>" + t.environments.map(function (e) { return '<span class="tag">' + esc(e) + "</span>"; }).join("") + tendencyChip(tendency(runs)) + "</div>";
    h += (t.strip ? t.strip.replace('class="train-strip"', 'class="train-strip sm"') : "") + '<p class="sub">' + esc(t.description) + (t.owner ? " · owner " + esc(t.owner) : "") + "</p>";
    h += '<dl class="th-facts"><dt>Runs</dt><dd>' + (runs[0] ? badge(runs[0].status) + " Latest " + runLink(runs[0]) + ' <span class="sub">' + esc(ago(runs[0].started_at)) + "</span><br>" : "") +
      '<b class="rate ' + (p20 / Math.max(1, last20.length) >= 0.9 ? "ok" : p20 / Math.max(1, last20.length) >= 0.6 ? "meh" : "bad") + '">' + pct(p20, last20.length) + "</b> pass rate over the last " + plural(last20.length, "run") +
      " · median " + fmtMs(quantile(done.map(function (r) { return r.duration_ms; }), 0.5)) + "</dd>";
    h += '<dt>Failures</dt><dd><a href="' + base + '/failures">' + plural(openC.length, "open cluster") + '</a> · <a href="' + base + '/cars">' + plural(flaky.length, "flaky car") + "</a></dd>";
    h += "<dt>Requests</dt><dd>" + (t.requests.allowed ? "MCP requests allowed in " + esc(t.requests.environments.join(", ")) : "not open to MCP requests") + "</dd></dl></div>";
    h += '<div class="th-trend"><h2>Run trend</h2>' + runTrend(t, runs) + "</div></div>";

    var tabs = [["runs", "▷ Runs (" + runs.length + ")"], ["cars", "▦ Cars (" + t.cars.length + ")"], ["failures", "⚠ Failures (" + cls.length + ")"], ["handoffs", "⇢ Handoffs"], ["design", "◇ Design"]];
    h += '<div class="tabs">' + tabs.map(function (x) { return '<a href="' + base + "/" + x[0] + '" class="' + (tab === x[0] ? "on" : "") + '">' + x[1] + "</a>"; }).join("") + "</div>";

    if (tab === "runs") {
      h += '<div class="grid2"><div class="card"><h2>Duration history</h2>' + legend(RESULTS) + '<div class="chart">' + dotHistory(runs.slice(0, 80)) + '</div><p class="sub">Each dot is a run; click one to open it.</p></div>';
      h += '<div class="card"><h2>Recent runs</h2><div class="feed">' + runs.slice(0, 8).map(function (r) { return runRow(r, true); }).join("") + "</div></div></div>";
    } else if (tab === "cars") {
      var cs = carStats(runs);
      var order = t.cars.map(function (c) { return c.alias; });
      cs.sort(function (a, b) { return order.indexOf(a.alias) - order.indexOf(b.alias); });
      h += '<div class="card"><div class="scroll"><table class="data"><thead><tr><th>Car</th><th>Last 20</th><th class="r">Visits</th><th class="r">Passed</th><th class="r">Broken in</th><th class="r">Failed</th><th class="r">Median</th><th class="r">p95</th><th class="r">Retried passes</th><th class="r">Flips</th></tr></thead><tbody>';
      if (!cs.length) h += '<tr><td colspan="10" class="empty">No runs yet.</td></tr>';
      cs.forEach(function (s) {
        h += '<tr><td><span class="sys">' + sysDot(s.system) + esc(s.alias) + '</span><div class="sub">' + esc(s.car) + "</div></td><td>" + squares(carHistory(name, s.alias, 20), null) + '</td><td class="r num">' + s.visits + '</td><td class="r num">' + s.passed +
          '</td><td class="r num">' + s.broken + '</td><td class="r num">' + s.failed + '</td><td class="r num">' + fmtMs(quantile(s.durs, 0.5)) + '</td><td class="r num">' + fmtMs(quantile(s.durs, 0.95)) +
          '</td><td class="r num">' + s.retriedPass + '</td><td class="r num">' + s.flips + "</td></tr>";
      });
      h += '</tbody></table></div><p class="sub">Broken in: the handoff into the car did not hold. Failed: the car\'s own action failed. Flips: result changed from the run before.</p></div>';
      h += '<h3 class="section">Each car\'s sub-process</h3><div class="subprocs">' + t.cars.map(function (c) { return subprocess(t, c); }).join("") + "</div>";
    } else if (tab === "failures") {
      h += '<div class="card flush">';
      if (!cls.length) h += '<p class="empty">This train has never failed. ✓</p>';
      else h += '<div class="clist">' + cls.slice().sort(function (a, b) { return (b.open - a.open) || b.runs.length - a.runs.length; }).map(function (c) { return clusterRow(c, c.runs, false); }).join("") + "</div>";
      h += "</div>";
    } else if (tab === "handoffs") {
      h += '<div class="card">' + handoffTable(handoffStats(runs), false) + '<p class="sub">A handoff holds when the value arrives within its wait window and meets the coupling\'s expectations. Click a row to open its last break.</p></div>';
    } else {
      h += '<div class="card"><div class="scroll">' + t.design_svg + '</div><h3 class="section">Each car\'s sub-process</h3><div class="subprocs">' + t.cars.map(function (c) { return subprocess(t, c); }).join("") + "</div>";
      h += "<details><summary>Mermaid: train flow</summary><pre>" + esc(t.mermaid) + "</pre></details>";
      t.cars.forEach(function (c) { h += "<details><summary>Mermaid: " + esc(c.alias) + " sub-process</summary><pre>" + esc(c.mermaid) + "</pre></details>"; });
      h += "</div>";
    }
    return h;
  }

  // ── analytics ──────────────────────────────────────────────────────────
  function dayKey(iso) { var d = new Date(iso); return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
  function byDay(runs) {
    var done = runs.filter(function (r) { return r.finished_at; });
    if (!done.length) return [];
    var first = Math.min.apply(null, done.map(function (r) { return Date.parse(r.started_at); }));
    var last = Math.max.apply(null, done.map(function (r) { return Date.parse(r.started_at); }));
    var days = [], idx = {};
    for (var t = new Date(first); t.getTime() <= last + 864e5; t.setDate(t.getDate() + 1)) {
      var k = dayKey(t.toISOString());
      if (idx[k] != null) continue;
      idx[k] = days.length;
      days.push({ key: k, label: t.toLocaleDateString(undefined, { month: "short", day: "numeric" }), passed: 0, broken: 0, failed: 0, durs: [], wasted: 0 });
      if (dayKey(new Date(last).toISOString()) === k) break;
    }
    done.forEach(function (r) {
      var d = days[idx[dayKey(r.started_at)]];
      if (!d) return;
      d[RESULTS.indexOf(r.status) >= 0 ? r.status : "failed"]++;
      if (r.duration_ms != null) d.durs.push(r.duration_ms);
      if (r.status !== "passed") d.wasted += r.duration_ms || 0;
    });
    return days;
  }
  function viewAnalytics() {
    var runs = filtered();
    var h = crumbs([["Analytics"]]) + filtersHtml(runs.length);
    var days = byDay(runs);
    if (!days.length) return h + '<div class="card empty">No finished runs in this window.</div>';
    var done = runs.filter(function (r) { return r.finished_at; }), passed = done.filter(function (r) { return r.status === "passed"; }).length;
    var wasted = done.reduce(function (a, r) { return a + (r.status !== "passed" ? r.duration_ms || 0 : 0); }, 0);
    var ids = {}; runs.forEach(function (r) { ids[r.run_id] = 1; });
    var cls = derived().clusters.filter(function (c) { return c.runs.some(function (r) { return ids[r.run_id]; }); });
    h += '<div class="kpis">' + kpi("Runs", runs.length, done.length + " finished") + kpi("Pass rate", pct(passed, done.length), passed + " of " + done.length) +
      kpi("Failure clusters", cls.length, cls.filter(function (c) { return c.open; }).length + " still open") + kpi("Flaky cars", flakyCars(runs).length, "pass and fail without a change") +
      kpi("Time in failed runs", fmtMs(wasted), "runs that did not pass") + kpi("Median run", fmtMs(quantile(done.map(function (r) { return r.duration_ms; }), 0.5))) + "</div>";
    h += '<div class="grid3"><div class="card"><h2>Runs per day by result</h2>' + legend(RESULTS) + '<div class="chart">' +
      stacked(days, RESULTS, "Runs per day by result", CH, function (d) { var t = RESULTS.reduce(function (a, k) { return a + d[k]; }, 0); return d.label + " · " + plural(t, "run") + RESULTS.filter(function (k) { return d[k]; }).map(function (k) { return "\n" + ICON[k] + " " + k + ": " + d[k]; }).join(""); }) + "</div></div>";
    var pr = days.map(function (d) {
      var n = d.passed + d.broken + d.failed;
      return { label: d.label, y: n ? (d.passed / n) * 100 : null, tip: d.label + "\npass rate " + (n ? Math.round((d.passed / n) * 100) + "%" : "—") + " (" + d.passed + "/" + n + ")" };
    });
    h += '<div class="card"><h2>Pass rate per day</h2><div class="legend"><span><i style="background:var(--series-1)"></i>pass rate</span></div><div class="chart">' + lineChart(pr, 100, function (v) { return Math.round(v) + "%"; }, "Pass rate per day") + "</div></div>";
    var md = days.map(function (d) { var m = quantile(d.durs, 0.5); return { label: d.label, y: m == null ? null : m, tip: d.label + "\nmedian " + fmtMs(m) + " over " + plural(d.durs.length, "run") }; });
    var mdMax = niceMax(Math.max.apply(null, md.map(function (p) { return p.y || 0; }).concat([1])));
    h += '<div class="card"><h2>Median run duration per day</h2><div class="legend"><span><i style="background:var(--series-1)"></i>median duration</span></div><div class="chart">' + lineChart(md, mdMax, fmtMs, "Median run duration per day") + "</div></div>";
    var hs = handoffStats(runs).filter(function (g) { return g.held < g.total; }).sort(function (a, b) { return (b.total - b.held) - (a.total - a.held); }).slice(0, 8);
    h += '</div><div class="card section"><h2>Handoffs that break most</h2>' + handoffTable(hs, true) + "</div>";
    var cs = carStats(runs);
    var failing = cs.filter(function (s) { return s.failed; }).sort(function (a, b) { return b.failed / b.visits - a.failed / a.visits; }).slice(0, 8);
    var slow = cs.filter(function (s) { return s.durs.length; }).sort(function (a, b) { return quantile(b.durs, 0.95) - quantile(a.durs, 0.95); }).slice(0, 8);
    var costly = cs.filter(function (s) { return s.wasted; }).sort(function (a, b) { return b.wasted - a.wasted; }).slice(0, 8);
    function carTable(list, cols) {
      if (!list.length) return '<p class="sub">Nothing to show in this window.</p>';
      return '<table class="data"><thead><tr><th>Car</th><th>Train</th>' + cols.map(function (c) { return '<th class="r">' + c[0] + "</th>"; }).join("") + "</tr></thead><tbody>" +
        list.map(function (s) {
          return '<tr class="link" data-href="#/train/' + encodeURIComponent(s.train) + '/cars"><td><span class="sys">' + sysDot(s.system) + esc(s.alias) + '</span><div class="sub">' + esc(s.car) + "</div></td><td>" + esc(s.train) + "</td>" +
            cols.map(function (c) { return '<td class="r num">' + c[1](s) + "</td>"; }).join("") + "</tr>";
        }).join("") + "</tbody></table>";
    }
    h += '<div class="grid3 wide section">';
    h += '<div class="card"><h2>Cars that fail most</h2><p class="sub">The car\'s own action failed (not a late handoff).</p>' + carTable(failing, [["Failed", function (s) { return s.failed + "/" + s.visits; }], ["Rate", function (s) { return pct(s.failed, s.visits); }]]) + "</div>";
    h += '<div class="card"><h2>Slowest cars</h2><p class="sub">Passing visits, including time spent waiting for the handoff.</p>' + carTable(slow, [["Median", function (s) { return fmtMs(quantile(s.durs, 0.5)); }], ["p95", function (s) { return fmtMs(quantile(s.durs, 0.95)); }]]) + "</div>";
    h += '<div class="card"><h2>Costliest cars</h2><p class="sub">Run time spent in runs this car did not pass: what fixing it would save.</p>' + carTable(costly, [["Time lost", function (s) { return fmtMs(s.wasted); }], ["Not passed", function (s) { return (s.failed + s.broken) + "/" + s.visits; }]]) + "</div>";
    return h + "</div>";
  }

  // ── router and events ──────────────────────────────────────────────────
  // ── page objects ───────────────────────────────────────────────────────
  // Cars the crawler generated carry source.page_object ("pages/IntakeFormPage.ts#submit").
  // Grouped by file: which cars and trains depend on it, how old it is, and where it fails.
  var LOCATOR_RE = /timeout|timed out|waiting for|not found|locator|no element|detached|strict mode/i;
  function poFile(src) { return src && src.page_object ? src.page_object.split("#")[0] : ""; }
  function pageObjects() {
    var cc = derived(); if (cc.po) return cc.po;
    var by = {}, hand = [];
    D.trains.forEach(function (t) {
      t.cars.forEach(function (c) {
        var f = poFile(c.source);
        if (!f) { hand.push({ t: t, c: c }); return; }
        var g = by[f] || (by[f] = { po: f, uses: [], methods: {}, gen: c.source.generator, at: c.source.generated_at, url: c.source.crawl_url, hash: c.source.snapshot_hash });
        g.uses.push({ t: t, c: c });
        var m = c.source.page_object.split("#")[1];
        if (m) g.methods[m] = 1;
        if (c.source.generated_at && (!g.at || c.source.generated_at < g.at)) g.at = c.source.generated_at;
      });
    });
    var list = Object.keys(by).sort().map(function (k) {
      var g = by[k], visits = [], steps = {};
      g.uses.forEach(function (u) {
        runsOf(u.t.train).forEach(function (r) {
          r.cars.forEach(function (v) {
            if (v.alias !== u.c.alias || ["skipped", "running", "pending"].indexOf(v.status) >= 0) return;
            var e = eff(r, v);
            visits.push({ r: r, v: v, e: e, u: u });
            if (e !== "failed") return;
            var st = (v.steps || []).filter(function (s) { return s.status === "failed"; })[0];
            var key = st ? st.id : "(no step reported)";
            var sf = steps[key] || (steps[key] = { step: key, n: 0, locator: 0, last: "", run: null, train: u.t.train, alias: u.c.alias });
            sf.n++;
            if (LOCATOR_RE.test(v.error || "")) sf.locator++;
            if (!sf.run) { sf.last = v.error || ""; sf.run = r; }
          });
        });
      });
      visits.sort(function (a, b) { return Date.parse(b.r.started_at) - Date.parse(a.r.started_at); });
      var recent = visits.slice(0, 20), ok = recent.filter(function (x) { return x.e === "passed"; }).length;
      var locRecent = recent.filter(function (x) { return x.e === "failed" && LOCATOR_RE.test(x.v.error || ""); });
      var age = g.at ? Math.floor((now() - Date.parse(g.at)) / 864e5) : null;
      var pst = locRecent.length ? { k: "stale", label: "Stale", why: plural(locRecent.length, "locator failure") + " in the last " + plural(recent.length, "visit") + ": the page has likely changed since it was generated" }
        : age != null && age > 30 ? { k: "stale", label: "Stale", why: "generated " + age + " days ago (over 30)" }
        : age != null && age > 14 ? { k: "ageing", label: "Ageing", why: "generated " + age + " days ago (over 14)" }
        : { k: "fresh", label: "Fresh", why: age != null ? "generated " + plural(age, "day") + " ago, no locator failures since" : "no locator failures" };
      g.visits = visits; g.recent = recent; g.ok = ok; g.age = age; g.state = pst; g.locRecent = locRecent;
      g.steps = Object.keys(steps).map(function (s) { return steps[s]; }).sort(function (a, b) { return b.n - a.n; });
      g.trains = uniqList(g.uses.map(function (u) { return u.t.train; }));
      return g;
    });
    return (cc.po = { list: list, hand: hand });
  }
  function uniqList(a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); }
  function poChip(s) { return '<span class="tend t-' + (s.k === "stale" ? "failing" : s.k === "ageing" ? "flaky" : "stable") + '" title="' + esc(s.why) + '"><span aria-hidden="true">' + (s.k === "stale" ? "↻" : s.k === "ageing" ? "◷" : "✓") + "</span> " + s.label + "</span>"; }
  function ageText(g) { return g.age == null ? "—" : g.age === 0 ? "today" : plural(g.age, "day") + " ago"; }
  function viewPages() {
    var P = pageObjects(), h = crumbs([["Page objects"]]);
    var stale = P.list.filter(function (g) { return g.state.k === "stale"; }).length;
    var cars = P.list.reduce(function (n, g) { return n + g.uses.length; }, 0);
    h += '<div class="card pillbar"><span><b class="num">' + P.list.length + "</b> page objects</span><span><b class=\"num\">" + cars + "</b> generated cars</span>" +
      '<span><i style="background:var(--critical)"></i><b class="num">' + stale + "</b> stale</span><span><b class=\"num\">" + P.hand.length + "</b> hand-written cars</span></div>";
    h += '<div class="card flush"><div class="card-h"><h2>Page objects</h2><span class="sub">Cars the crawler generated, grouped by the page object they came from. A stale one is the first thing to regenerate when its cars fail at a locator.</span></div>';
    if (!P.list.length) h += '<p class="empty">No car in this yard was generated from a page object yet. The crawler writes <code>source.page_object</code> into each car it generates; hand-written cars are listed below.</p>';
    else {
      h += '<div class="scroll"><table class="data health"><thead><tr><th>Page object</th><th>State</th><th>Used by</th><th>Last 20 visits</th><th class="r">Pass rate</th><th>Generated</th><th>By</th></tr></thead><tbody>';
      P.list.forEach(function (g) {
        h += '<tr class="link" data-href="#/page/' + encodeURIComponent(g.po) + '"><td><a class="tname mono" href="#/page/' + encodeURIComponent(g.po) + '">' + esc(g.po) + "</a>" +
          (Object.keys(g.methods).length ? '<div class="sub mono">#' + Object.keys(g.methods).map(esc).join(", #") + "</div>" : "") + "</td><td>" + poChip(g.state) + "</td>" +
          "<td>" + g.uses.map(function (u) { return '<span class="sys">' + sysDot(u.c.system) + esc(u.t.train) + " › " + esc(u.c.alias) + "</span>"; }).join("<br>") + "</td>" +
          "<td>" + squares(g.recent.slice().reverse().map(function (x) { return { r: x.r, s: x.e }; }), null) + '</td><td class="r num">' + (g.recent.length ? pct(g.ok, g.recent.length) : "—") + "</td>" +
          "<td>" + esc(ageText(g)) + '</td><td class="sub">' + esc(g.gen || "") + "</td></tr>";
      });
      h += "</tbody></table></div>";
    }
    h += "</div>";
    h += '<div class="card section flush"><div class="card-h"><h2>Hand-written cars</h2><span class="sub">No page object behind them: fixed by editing the car, not by regenerating.</span></div>';
    if (!P.hand.length) h += '<p class="empty">Every car was generated.</p>';
    else h += '<ul class="plain">' + P.hand.map(function (x) { return '<li><span class="sys">' + sysDot(x.c.system) + '<a href="#/train/' + encodeURIComponent(x.t.train) + '/cars">' + esc(x.t.train) + " › " + esc(x.c.alias) + '</a></span> <span class="sub mono">' + esc(x.c.car) + " · " + esc(x.c.adapter) + "</span></li>"; }).join("") + "</ul>";
    return h + "</div>";
  }
  function viewPage(po) {
    var g = pageObjects().list.filter(function (x) { return x.po === po; })[0];
    if (!g) return crumbs([["Page objects", "#/pages"], [po]]) + '<div class="card empty">No page object <code>' + esc(po) + '</code> in this yard. <a href="#/pages">Back to page objects</a></div>';
    var h = crumbs([["Page objects", "#/pages"], [po]]);
    h += '<div class="card"><div class="th-name"><h1 class="mono">' + esc(g.po) + "</h1>" + poChip(g.state) + '</div><p class="sub">' + esc(g.state.why) + ".</p>";
    h += '<dl class="th-facts"><dt>Generator</dt><dd>' + esc(g.gen || "—") + "</dd><dt>Generated</dt><dd>" + (g.at ? esc(when(g.at)) + ' <span class="sub">(' + esc(ageText(g)) + ")</span>" : "—") + "</dd>" +
      "<dt>Crawled from</dt><dd>" + (g.url ? '<code>' + esc(g.url) + "</code>" : "—") + "</dd><dt>Snapshot</dt><dd>" + (g.hash ? '<code>' + esc(g.hash) + "</code>" : "—") + "</dd>" +
      "<dt>Methods</dt><dd>" + (Object.keys(g.methods).length ? Object.keys(g.methods).map(function (m) { return "<code>#" + esc(m) + "</code>"; }).join(" ") : "—") + "</dd></dl></div>";
    h += '<div class="grid2 section"><div class="card"><h2>Cars built from it</h2>';
    g.uses.forEach(function (u) {
      var hist = carHistory(u.t.train, u.c.alias, 20);
      var ok = hist.filter(function (x) { return x.s === "passed"; }).length, n = hist.filter(function (x) { return x.s !== "skipped"; }).length;
      h += '<div class="po-car"><div><span class="sys">' + sysDot(u.c.system) + '<a href="#/train/' + encodeURIComponent(u.t.train) + '/cars"><b>' + esc(u.t.train) + " › " + esc(u.c.alias) + '</b></a></span><div class="sub mono">' + esc(u.c.car) + " · " + plural(u.c.steps.length, "step") + "</div></div>" +
        squares(hist, null) + '<span class="num">' + (n ? pct(ok, n) : "—") + "</span></div>";
    });
    h += '</div><div class="card"><h2>Where it fails</h2>';
    if (!g.steps.length) h += '<p class="empty">No car built from it has failed. ✓</p>';
    else {
      h += '<div class="scroll"><table class="data"><thead><tr><th>Step</th><th class="r">Failures</th><th class="r">Locator</th><th>Last error</th></tr></thead><tbody>';
      g.steps.forEach(function (s) {
        h += '<tr class="link" data-href="#/run/' + encodeURIComponent(s.run.run_id) + '"><td class="mono">' + esc(s.alias) + " › " + esc(s.step) + '</td><td class="r num">' + s.n + '</td><td class="r num">' + s.locator + '</td><td class="sub">' + esc(s.last.slice(0, 120)) + "</td></tr>";
      });
      h += "</tbody></table></div>";
    }
    h += "</div></div>";
    h += '<div class="card section"><h2>Regenerate</h2><p class="sub">When its cars fail at a locator, the page changed. Re-run the generator against the page, check the diff of the car files, then validate the yard.</p>' +
      '<pre class="fix">' + esc("# 1. re-crawl " + (g.url || "the page") + " with " + (g.gen || "your crawler") + "\n#    (it rewrites " + uniqList(g.uses.map(function (u) { return "cars/" + u.c.system + "/" + u.c.car.split(".").pop() + ".yaml"; })).join(", ") + ")\n# 2. then:\nswitchyard validate") + "</pre></div>";
    return h;
  }

  // ── advisor ────────────────────────────────────────────────────────────
  // Every recommendation the dashboard can make, in one ranked list. Rules, not a model:
  // each card says what it saw (the evidence) and the one change it suggests.
  var ADV_CATS = [["fix", "Fix now", "✕", "critical"], ["stabilise", "Stabilise", "!", "serious"], ["maintain", "Maintain", "↻", "neutral"], ["design", "Design", "◇", "accent"]];
  function dismissed() { try { return JSON.parse(localStorage.getItem("sy-dismissed") || "{}"); } catch (_) { return {}; } }
  function advice() {
    var cc = derived(); if (cc.adv) return cc.adv;
    var out = [], d = derived(), month = D.runs.filter(function (r) { return Date.parse(r.started_at) >= now() - 30 * 864e5; });
    // 1. Open failure clusters, with the run page's diagnosis.
    d.clusters.filter(function (c) { return c.open; }).forEach(function (c) {
      var r = c.last, p = problemOf(r);
      if (!p) return;
      var dx = diagnose(r, p);
      out.push({ id: "cl:" + c.key, cat: "fix", train: c.train, title: (c.kind === "broken" ? "Handoff into " : c.kind === "error" ? "Preflight for " : "") + c.alias + (c.kind === "broken" ? " keeps breaking" : c.kind === "error" ? " is refused" : " keeps failing at " + c.step),
        likely: dx.likely, action: dx.next, snippet: dx.fix, evidence: [plural(c.runs.length, "run") + " since " + ago(c.first.started_at)].concat(dx.clues), strength: dx.strength,
        links: [["Cluster #" + c.n, "#/failures", c.key], ["Latest run #" + runNo(r), "#/run/" + encodeURIComponent(r.run_id)]].concat(poLinkOf[r.run_id] ? [["Page object", "#/page/" + encodeURIComponent(poLinkOf[r.run_id])]] : []), weight: 1000 + c.runs.length });
    });
    var brokenTo = {};
    d.clusters.forEach(function (c) { if (c.open && c.kind === "broken") brokenTo[c.train + "|" + c.alias] = 1; });
    // 2. Handoffs that hold, but only just: slow, not lost.
    var hs = {};
    month.forEach(function (r) {
      r.couplings.forEach(function (c) {
        if (!c.held) return;
        var k = r.train + "|" + c.to;
        (hs[k] = hs[k] || { train: r.train, to: c.to, from: c.from, waits: [] }).waits.push(c.waited_ms);
      });
    });
    Object.keys(hs).forEach(function (k) {
      var g = hs[k], t = trainOf(g.train), car = t && t.cars.filter(function (c) { return c.alias === g.to; })[0];
      if (!car || !car.wait_s || brokenTo[k] || g.waits.length < 3) return;
      var p95 = quantile(g.waits, 0.95), win = car.wait_s * 1000;
      if (p95 < win * 0.6) return;
      var next = Math.ceil((p95 * 2) / 1000);
      out.push({ id: "slow:" + k, cat: "stabilise", train: g.train, title: "Handoff " + g.from.join(", ") + " → " + g.to + " is close to its wait window",
        likely: "It holds, but its p95 wait is " + fmtMs(p95) + " of a " + fmtMs(win) + " window: a slower day will break it.", action: "Raise couple.wait.timeout_s on " + g.to + " from " + car.wait_s + " to " + next + " (twice the p95).",
        snippet: "# " + g.to + " in trains/" + g.train + ".yaml\ncouple:\n  wait:\n    timeout_s: " + next, evidence: [plural(g.waits.length, "hold") + " in 30 days", "median " + fmtMs(quantile(g.waits, 0.5)) + ", p95 " + fmtMs(p95)],
        links: [["Handoffs", "#/train/" + encodeURIComponent(g.train) + "/handoffs"]], weight: 600 + Math.round((p95 / win) * 100) });
    });
    // 3. Flaky cars.
    flakyCars(month).forEach(function (s) {
      var timing = s.cause.indexOf("Timing") === 0;
      out.push({ id: "flaky:" + s.train + "|" + s.alias, cat: "stabilise", train: s.train, title: s.alias + " is flaky (" + s.score + "/100)",
        likely: timing ? "It mostly breaks at the handoff in: the data arrives, just not always in time." : "Its own action passes and fails with no change in between.",
        action: timing ? "Look at the handoff's wait times and raise the wait if the p95 is near the window." : "Open its failures; if it is a known blip, set retries: 1, otherwise fix the step that flips.",
        snippet: timing ? null : "# " + s.alias + " in trains/" + s.train + ".yaml\nretries: 1",
        evidence: [plural(s.flips, "flip") + " in " + plural(s.visits, "visit"), s.retriedPass + " passed only on retry", "time lost " + fmtMs(s.wasted)],
        links: [["Flaky cars", "#/failures/flaky"], ["Cars", "#/train/" + encodeURIComponent(s.train) + "/cars"]], weight: 500 + s.score });
    });
    // 4. Page objects to regenerate.
    pageObjects().list.forEach(function (g) {
      if (g.state.k === "fresh") return;
      out.push({ id: "po:" + g.po, cat: "maintain", train: g.trains.join(", "), title: "Regenerate " + g.po, likely: g.state.why.charAt(0).toUpperCase() + g.state.why.slice(1) + ".",
        action: "Re-run " + (g.gen || "the crawler") + " against " + (g.url || "the page") + " and validate the yard.", snippet: null,
        evidence: [plural(g.uses.length, "car") + " built from it", g.recent.length ? pct(g.ok, g.recent.length) + " of the last " + plural(g.recent.length, "visit") + " passed" : "not run yet"],
        links: [["Page object", "#/page/" + encodeURIComponent(g.po)]], weight: g.state.k === "stale" ? 450 : 200 });
    });
    // 5. Trains nobody is running.
    D.trains.forEach(function (t) {
      var last = runsOf(t.train)[0], days = last ? Math.floor((now() - Date.parse(last.started_at)) / 864e5) : null;
      if (last && days < 7) return;
      out.push({ id: "idle:" + t.train, cat: "maintain", train: t.train, title: t.train + (last ? " has not run for " + plural(days, "day") : " has never run"),
        likely: "A train that does not run tests nothing: a break in its handoffs would go unseen.", action: "Add it to the timetable, or run it by hand to get a baseline.",
        snippet: "switchyard run " + t.train + " --env " + (t.environments[0] || "<env>"), evidence: [last ? "last run " + when(last.started_at) : "no runs in this report"],
        links: [["Train", "#/train/" + encodeURIComponent(t.train)]], weight: 150 });
    });
    // 6. Design checks on the trains themselves.
    D.trains.forEach(function (t) {
      t.cars.forEach(function (c, i) {
        var routed = {};
        c.callbacks.forEach(function (cb) { routed[cb.on] = 1; });
        (c.signals || []).forEach(function (sg) {
          var sig = sg.name;
          if (routed[sig]) return;
          out.push({ id: "sig:" + t.train + "|" + c.alias + "|" + sig, cat: "design", train: t.train, title: c.alias + " can signal \"" + sig + "\", but nothing listens",
            likely: "The car declares the signal" + (sg.description ? " (" + sg.description + ")" : "") + ", but this train has no callback for it, so a run carries on as if nothing happened.", action: "Add a callback on " + c.alias + " for " + sig + ", or ignore it on purpose.",
            snippet: "# " + c.alias + " in trains/" + t.train + ".yaml\ncallbacks:\n  - on: " + sig + "\n    return_to: <earlier car>\n    max_returns: 1", evidence: ["declared by car " + c.car], links: [["Design", "#/train/" + encodeURIComponent(t.train) + "/design"]], weight: 100 });
        });
        if (i === 0) return;
        var prev = t.cars[i - 1];
        if (!c.carry.length) out.push({ id: "carry:" + t.train + "|" + c.alias, cat: "design", train: t.train, title: "The handoff into " + c.alias + " carries nothing",
          likely: "With nothing carried, Switchyard cannot check that " + c.alias + " received what " + prev.alias + " produced: it only checks that both ran.", action: "Carry the key " + c.alias + " looks up (an id, a reference) from the car that produced it.",
          snippet: "# " + c.alias + " in trains/" + t.train + ".yaml\ncouple:\n  carry:\n    reference: ${cars." + prev.alias + ".outputs.reference}", evidence: ["coupling " + prev.alias + " → " + c.alias], links: [["Handoffs", "#/train/" + encodeURIComponent(t.train) + "/handoffs"]], weight: 90 });
        var fromCar = null;
        c.carry.forEach(function (x) { (x.from || []).forEach(function (f) { var a = f.split(".")[0]; t.cars.forEach(function (o) { if (o.alias === a && o.system !== c.system) fromCar = o; }); }); });
        if (fromCar) prev = fromCar;
        if (c.carry.length && !c.wait_s && fromCar) out.push({ id: "wait:" + t.train + "|" + c.alias, cat: "design", train: t.train, title: "Cross-system handoff into " + c.alias + " has no wait",
          likely: sysName(prev.system) + " to " + sysName(c.system) + " is usually asynchronous: without a wait the first lookup can run before the data lands.", action: "Give the coupling a wait window.",
          snippet: "# " + c.alias + " in trains/" + t.train + ".yaml\ncouple:\n  wait:\n    timeout_s: 30\n    interval_s: 2", evidence: [sysName(prev.system) + " → " + sysName(c.system)], links: [["Handoffs", "#/train/" + encodeURIComponent(t.train) + "/handoffs"]], weight: 80 });
      });
    });
    // 7. Steps the adapter declares but never reports.
    var unrep = {};
    month.forEach(function (r) {
      r.cars.forEach(function (v) {
        (v.steps || []).forEach(function (s) { if (s.status === "unreported") { var k = r.train + "|" + v.alias + "|" + s.id; unrep[k] = (unrep[k] || 0) + 1; } });
      });
    });
    Object.keys(unrep).forEach(function (k) {
      if (unrep[k] < 3) return;
      var a = k.split("|");
      out.push({ id: "unrep:" + k, cat: "maintain", train: a[0], title: a[1] + " never reports step " + a[2], likely: "The car declares the step, but its adapter does not report it, so the timeline has a hole where a failure could hide.",
        action: "Wrap that part of the adapter in ctx.step(\"" + a[2] + "\", …), or remove the step from the car.", snippet: null, evidence: ["unreported in " + plural(unrep[k], "visit") + " over 30 days"],
        links: [["Cars", "#/train/" + encodeURIComponent(a[0]) + "/cars"]], weight: 120 });
    });
    out.sort(function (a, b) { return b.weight - a.weight; });
    return (cc.adv = out);
  }
  function advCard(a, isDismissed) {
    var cat = ADV_CATS.filter(function (c) { return c[0] === a.cat; })[0];
    var h = '<article class="adv sev-' + cat[3] + (isDismissed ? " dim" : "") + '" id="adv-' + esc(a.id.replace(/[^\w-]/g, "_")) + '"><div class="adv-h"><span class="adv-cat"><span aria-hidden="true">' + cat[2] + "</span> " + cat[1] + "</span>" +
      '<h3>' + esc(a.title) + "</h3>" + (a.train ? '<span class="tag">' + esc(a.train) + "</span>" : "") + (a.strength ? '<span class="tag" title="How many clues agree">' + esc(a.strength) + "</span>" : "") + "</div>";
    h += '<dl class="dx"><dt>Why</dt><dd>' + esc(a.likely) + "</dd><dt>Do</dt><dd>" + esc(a.action) + "</dd></dl>";
    if (a.snippet) h += '<pre class="fix">' + esc(a.snippet) + "</pre>";
    if (a.evidence.length) h += '<ul class="adv-ev">' + a.evidence.map(function (e) { return "<li>" + esc(e) + "</li>"; }).join("") + "</ul>";
    h += '<div class="adv-f">' + a.links.map(function (l) { return l[2] ? '<a href="' + l[1] + '" data-act="open-cluster" data-k="' + esc(l[2]) + '">' + esc(l[0]) + " →</a>" : '<a href="' + l[1] + '">' + esc(l[0]) + " →</a>"; }).join("") +
      '<button class="btn ghost" data-act="dismiss" data-k="' + esc(a.id) + '">' + (isDismissed ? "Restore" : "Dismiss for 7 days") + "</button></div></article>";
    return h;
  }
  function viewAdvisor(cat) {
    var all = advice(), dis = dismissed(), t = now();
    var live = all.filter(function (a) { return !(dis[a.id] > t); }), hidden = all.length - live.length;
    var h = crumbs([["Advisor"]]);
    h += '<div class="card"><h1 style="margin:0 0 4px;font-size:20px">Advisor</h1><p class="sub" style="margin:0">Everything the yard can tell you to change, most urgent first. Each card shows what it saw and the one change it suggests; nothing here is a guess from a model.</p></div>';
    h += '<div class="tabs"><a href="#/advisor" class="' + (!cat ? "on" : "") + '">All (' + live.length + ")</a>" + ADV_CATS.map(function (c) {
      var n = live.filter(function (a) { return a.cat === c[0]; }).length;
      return '<a href="#/advisor/' + c[0] + '" class="' + (cat === c[0] ? "on" : "") + '"><span aria-hidden="true">' + c[2] + "</span> " + c[1] + " (" + n + ")</a>";
    }).join("") + (hidden ? '<a href="#/advisor/dismissed" class="' + (cat === "dismissed" ? "on" : "") + '">Dismissed (' + hidden + ")</a>" : "") + "</div>";
    var list = cat === "dismissed" ? all.filter(function (a) { return dis[a.id] > t; }) : live.filter(function (a) { return !cat || a.cat === cat; });
    if (!list.length) return h + '<div class="card empty">' + (cat === "dismissed" ? "Nothing dismissed." : "Nothing to change here. ✓") + "</div>";
    return h + '<div class="advs">' + list.map(function (a) { return advCard(a, cat === "dismissed"); }).join("") + "</div>";
  }

  function render() {
    app.classList.toggle("sy-still", still);
    var hash = location.hash || "#/home";
    var parts = hash.slice(2).split("/");
    var view = parts[0] || "home";
    if (view === "insights") view = "analytics";
    var arg = decodeURIComponent(parts[1] || ""), arg2 = parts[2] || "";
    var focusKey = document.activeElement && document.activeElement.getAttribute("data-f") === "q" ? (document.activeElement.classList.contains("side-search") ? "side" : "main") : null;
    var caret = focusKey ? document.activeElement.selectionStart : null;
    var active = view === "run" ? "runs" : view === "train" ? "train:" + arg : view === "page" ? "pages" : view;
    var body = view === "run" ? viewRun(arg) : view === "runs" ? viewRuns() : view === "trains" ? viewTrains() : view === "train" ? viewTrain(arg, arg2) :
      view === "analytics" ? viewAnalytics() : view === "failures" ? viewFailures(arg) : view === "advisor" ? viewAdvisor(arg) : view === "pages" ? viewPages() : view === "page" ? viewPage(arg) : viewHome();
    var label = { home: "Home", runs: "Runs", failures: "Failures", advisor: "Advisor", analytics: "Analytics", trains: "Trains", pages: "Page objects" }[view] ||
      (view === "run" ? "Run #" + (D.runs.filter(function (r) { return r.run_id === arg; })[0] ? runNo(D.runs.filter(function (r) { return r.run_id === arg; })[0]) : "?") : view === "train" ? arg : view === "page" ? arg.split("/").pop() : "Home");
    document.title = label + " · Switchyard · " + D.yard;
    var seeded = D.runs.filter(function (r) { return r.trigger.by === "seed-history"; }).length;
    var banner = seeded ? '<div class="banner" role="note">⚠ Includes ' + seeded + " simulated history run" + (seeded === 1 ? "" : "s") + " (seed-history) for preview. Remove with <code>node tools/seed-history.mjs --clear</code>.</div>" : "";
    app.innerHTML = '<a class="skip" href="#main" data-act="skip">Skip to content</a><div class="shell">' + sidebar(active) + '<div class="maincol">' + banner + '<main id="main" tabindex="-1">' + body + "</main></div></div>";
    // SVG <title>s become our tooltip (no doubled native tooltip), and cars in a run are clickable.
    app.querySelectorAll("svg.rail title").forEach(function (t) { t.parentNode.setAttribute("data-tip", t.textContent); t.remove(); });
    if (view === "run") app.querySelectorAll("svg.rail g.car[data-alias]").forEach(function (g) { g.classList.add("clickable"); });
    // A wide table scrolls inside its card instead of widening the page.
    app.querySelectorAll("main table.data").forEach(function (t) {
      if (t.parentNode.classList.contains("scroll")) return;
      var w = document.createElement("div"); w.className = "scroll";
      t.parentNode.insertBefore(w, t); w.appendChild(t);
    });
    // Keyboard and screen readers: the current page, named chart links, focusable diagram parts.
    app.querySelectorAll(".tabs a.on, .side-nav a.on, .side-trains a.on").forEach(function (a) { a.setAttribute("aria-current", "page"); });
    app.querySelectorAll("a").forEach(function (a) {
      if (a.textContent.trim() || a.getAttribute("aria-label")) return;
      var src = a.hasAttribute("data-tip") ? a : a.querySelector("[data-tip]");
      if (src) a.setAttribute("aria-label", src.getAttribute("data-tip").split("\n").join(" · "));
    });
    app.querySelectorAll("svg.rail [data-tip]").forEach(function (g) {
      g.setAttribute("tabindex", "0");
      g.setAttribute("aria-label", g.getAttribute("data-tip").split("\n").join(" · "));
      if (g.classList.contains("clickable")) g.setAttribute("role", "button");
    });
    app.querySelectorAll("pre.fix").forEach(function (pre) {
      var b = document.createElement("button");
      b.className = "btn ghost copy"; b.type = "button"; b.setAttribute("data-act", "copy"); b.textContent = "Copy";
      b.setAttribute("aria-label", "Copy snippet");
      pre.parentNode.insertBefore(b, pre); pre.classList.add("has-copy");
    });
    if (focusKey) {
      var q = app.querySelector(focusKey === "side" ? ".side-search" : 'main [data-f="q"]');
      if (q) { q.focus(); q.setSelectionRange(caret, caret); }
    }
  }

  app.addEventListener("click", function (e) {
    var el = e.target.closest("[data-f=range]");
    if (el) { state.range = el.getAttribute("data-v"); render(); return; }
    if (e.target.closest("[data-act=theme]")) {
      var r = document.documentElement;
      var dark = r.dataset.theme ? r.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
      r.dataset.theme = dark ? "light" : "dark";
      try { localStorage.setItem("sy-theme", r.dataset.theme); } catch (_) {}
      return;
    }
    if (e.target.closest("[data-act=menu]")) { state.menu = !state.menu; render(); return; }
    if (e.target.closest("[data-act=skip]")) { e.preventDefault(); var m = document.getElementById("main"); if (m) m.focus(); return; }
    var cp = e.target.closest("[data-act=copy]");
    if (cp) {
      var txt = cp.getAttribute("data-copy") || (cp.nextElementSibling && cp.nextElementSibling.textContent) || "";
      var done = function () { var o = cp.textContent; cp.textContent = "Copied ✓"; setTimeout(function () { cp.textContent = o; }, 1400); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, function () { fallbackCopy(txt); done(); });
      else { fallbackCopy(txt); done(); }
      return;
    }
    var dm = e.target.closest("[data-act=dismiss]");
    if (dm) {
      var dd = dismissed(), id = dm.getAttribute("data-k");
      if (dd[id] > now()) delete dd[id]; else dd[id] = now() + 7 * 864e5;
      try { localStorage.setItem("sy-dismissed", JSON.stringify(dd)); } catch (_) {}
      render(); return;
    }
    if (e.target.closest("[data-act=reset]")) { state.range = "30d"; state.train = state.env = state.status = state.trigger = state.q = ""; render(); return; }
    if (e.target.closest("[data-act=more]")) { state.shown += 50; render(); return; }
    var tg = e.target.closest("[data-act=toggle-cluster]");
    if (tg) { var k = tg.getAttribute("data-k"); state.open[k] = !state.open[k]; render(); return; }
    var oc = e.target.closest("[data-act=open-cluster]");
    if (oc) {
      e.preventDefault();
      var key = oc.getAttribute("data-k"), c = derived().byRun && derived().clusters.filter(function (x) { return x.key === key; })[0];
      state.open[key] = true;
      state.range = "all";
      location.hash = "#/failures";
      if (c) setTimeout(function () { var n = document.getElementById("cl-" + c.n); if (n) n.scrollIntoView({ block: "start" }); }, 0);
      return;
    }
    var v = e.target.closest("[data-visit]");
    if (v) { picked[decodeURIComponent(location.hash.split("/").slice(2).join("/"))] = +v.getAttribute("data-visit"); render(); return; }
    var car = e.target.closest("svg.rail g.car.clickable");
    if (car) {
      var id = decodeURIComponent(location.hash.split("/").slice(2).join("/")), run = runOf(id), alias = car.getAttribute("data-alias");
      if (run) { for (var i = run.cars.length - 1; i >= 0; i--) if (run.cars[i].alias === alias) { picked[id] = i; break; } render(); }
      return;
    }
    var link = e.target.closest("tr[data-href], .frow[data-href]");
    if (link && !e.target.closest("a")) location.hash = link.getAttribute("data-href");
  });
  app.addEventListener("keydown", function (e) {
    var v = e.target.closest && e.target.closest("[data-visit]");
    if (v && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); v.click(); }
    var fr = e.target.closest && e.target.closest(".frow[data-href]");
    if (fr && e.target === fr && e.key === "Enter") location.hash = fr.getAttribute("data-href");
    var rb = e.target.closest && e.target.closest("svg [role=button]");
    if (rb && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); rb.dispatchEvent(new MouseEvent("click", { bubbles: true })); }
    if (e.key === "Escape" && state.menu) { state.menu = false; render(); var mb = app.querySelector(".menu-btn"); if (mb) mb.focus(); }
    if (e.target.classList && e.target.classList.contains("side-search") && e.key === "Enter") { state.q = e.target.value; state.shown = 50; location.hash = "#/runs"; render(); }
  });
  app.addEventListener("change", function (e) {
    var k = e.target.getAttribute("data-f");
    if (k && k !== "q") { state[k] = e.target.value; state.shown = 50; render(); }
  });
  var qTimer;
  app.addEventListener("input", function (e) {
    if (e.target.getAttribute("data-f") !== "q") return;
    clearTimeout(qTimer);
    var v = e.target.value, side = e.target.classList.contains("side-search");
    qTimer = setTimeout(function () {
      state.q = v;
      if (side && !/^#\/(runs|failures|analytics)/.test(location.hash)) location.hash = "#/runs";
      else render();
    }, 200);
  });
  document.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); var s = app.querySelector(".side-search"); if (s) s.focus(); }
  });

  // Tooltip: one floating element for everything with data-tip.
  document.addEventListener("mouseover", function (e) {
    var el = e.target.closest && e.target.closest("[data-tip]");
    if (!el) { tip.hidden = true; return; }
    tip.textContent = el.getAttribute("data-tip");
    tip.hidden = false;
  });
  document.addEventListener("mousemove", function (e) {
    if (tip.hidden) return;
    var x = e.clientX + 14, y = e.clientY + 14, w = tip.offsetWidth, h = tip.offsetHeight;
    if (x + w > innerWidth - 8) x = e.clientX - w - 14;
    if (y + h > innerHeight - 8) y = e.clientY - h - 14;
    tip.style.left = x + "px";
    tip.style.top = y + "px";
  });
  document.addEventListener("scroll", function () { tip.hidden = true; }, true);
  // Keyboard users get the same tooltip, placed under the focused element.
  document.addEventListener("focusin", function (e) {
    var el = e.target.closest && e.target.closest("[data-tip]");
    if (!el || !e.target.matches(":focus-visible")) { tip.hidden = true; return; }
    tip.textContent = el.getAttribute("data-tip");
    tip.hidden = false;
    var b = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    var x = Math.min(Math.max(8, b.left), innerWidth - w - 8), y = b.bottom + 8 + h > innerHeight ? b.top - h - 8 : b.bottom + 8;
    tip.style.left = x + "px"; tip.style.top = y + "px";
  });
  document.addEventListener("focusout", function () { tip.hidden = true; });
  function fallbackCopy(txt) {
    var ta = document.createElement("textarea");
    ta.value = txt; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); } catch (_) {}
    ta.remove();
  }

  try { var saved = localStorage.getItem("sy-theme"); if (saved) document.documentElement.dataset.theme = saved; } catch (_) {}
  // Motion (motion.css) plays when a view opens; any redraw after that (a click, a live refresh) is still.
  var still = false;
  window.addEventListener("hashchange", function () { state.menu = false; still = false; render(); still = true; window.scrollTo(0, 0); });

  // Live: re-fetch the bundle; redraw only when it changed.
  if (D.live) {
    var poll = function () {
      fetch("api/data", { headers: etag ? { "If-None-Match": etag } : {} })
        .then(function (res) {
          var was = liveOk;
          liveOk = res.ok || res.status === 304;
          if (res.status === 200) {
            etag = res.headers.get("ETag");
            return res.json().then(function (d) { D = d; SYSTEMS = D.systems || {}; var y = window.scrollY; render(); window.scrollTo(0, y); });
          }
          if (was !== liveOk) render();
        })
        .catch(function () { if (liveOk) { liveOk = false; render(); } })
        .finally(function () {
          var running = D.runs.some(function (r) { return r.status === "running"; });
          setTimeout(poll, running ? 2000 : 6000);
        });
    };
    poll();
  }
  render();
  still = true;
})();
