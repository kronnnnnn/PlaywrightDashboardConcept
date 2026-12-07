/**
 * Diagrams, from the same train and car definitions the engine runs, so a
 * diagram can never drift from what actually executes.
 *
 *   mermaidTrain  the train as subgraphs (one per car) of its steps, handoff
 *                 edges labelled with what they carry, callbacks dashed back
 *   mermaidCar    one car's sub-process: in -> steps -> out, signals branching off
 *   svgTrain      the same train drawn as rail cars for the dashboard, coloured
 *                 by a run's manifest when given one
 *   designDoc     a Markdown page per train: diagrams + car tables (docs/diagrams/)
 */
import type { Catalog } from "./catalog.js";
import { refs } from "./expr.js";
import type { CarSpec, CarStep, Manifest, TrainSpec } from "./schema.js";
import { aliasOf, stepsOf } from "./validate.js";
import { CSS_PALETTE, cabooseGroup, carGroup, locomotiveGroup } from "./graphics.js";
import { FIXED_SLOTS, systemSlots } from "./systems.js";

interface Placed {
  alias: string;
  index: number;
  car: CarSpec | undefined;
  use: string;
  steps: CarStep[];
}

function place(train: TrainSpec, catalog: Catalog): Placed[] {
  return train.cars.map((tc, index) => {
    const car = catalog.cars.get(tc.use)?.spec;
    return { alias: aliasOf(tc), index, car, use: tc.use, steps: car ? stepsOf(car) : [{ id: "missing", name: `missing car ${tc.use}`, kind: "action", emits: [], optional: false }] };
  });
}

/** Which earlier cars a car's coupling reads from, and the input names carried. */
function handoffs(train: TrainSpec): { from: string; to: string; keys: string[] }[] {
  const out: { from: string; to: string; keys: string[] }[] = [];
  train.cars.forEach((tc, i) => {
    if (i === 0) return;
    const to = aliasOf(tc);
    const bySource = new Map<string, string[]>();
    for (const [k, v] of Object.entries(tc.couple?.carry ?? {})) {
      for (const r of refs(v)) {
        const [, a] = r.split(".");
        bySource.set(a, [...(bySource.get(a) ?? []), k]);
      }
    }
    if (!bySource.size) out.push({ from: aliasOf(train.cars[i - 1]), to, keys: [] });
    for (const [from, keys] of bySource) out.push({ from, to, keys });
  });
  return out;
}

// ── Mermaid ────────────────────────────────────────────────────────────────

const mq = (s: string) => s.replace(/"/g, "#quot;").replace(/\n/g, " ");
const nid = (alias: string, step: string) => `${alias}__${step}`;

function mNode(id: string, s: CarStep): string {
  const l = mq(s.name);
  switch (s.kind) {
    case "check":
      return `${id}{{"${l}"}}`;
    case "decision":
      return `${id}{"${l}"}`;
    case "wait":
      return `${id}(["${l}"])`;
    case "transform":
      return `${id}[/"${l}"/]`;
    default:
      return `${id}["${l}"]`;
  }
}

export function mermaidTrain(train: TrainSpec, catalog: Catalog, manifest?: Manifest): string {
  const cars = place(train, catalog);
  const L: string[] = ["flowchart LR", `  entry(["Inbound: schedule / CI / MCP request"])`];
  for (const c of cars) {
    const title = `${c.alias} · ${c.use}${c.car ? ` (${c.car.system})` : ""}`;
    L.push(`  subgraph ${c.alias}["${mq(title)}"]`, "    direction TB");
    c.steps.forEach((s) => L.push(`    ${mNode(nid(c.alias, s.id), s)}`));
    for (let j = 1; j < c.steps.length; j++) L.push(`    ${nid(c.alias, c.steps[j - 1].id)} --> ${nid(c.alias, c.steps[j].id)}`);
    L.push("  end");
  }
  const first = (a: string) => nid(a, cars.find((c) => c.alias === a)!.steps[0].id);
  const last = (a: string) => {
    const c = cars.find((x) => x.alias === a)!;
    return nid(a, c.steps[c.steps.length - 1].id);
  };
  L.push(`  entry --> ${first(cars[0].alias)}`);
  for (const h of handoffs(train)) {
    const label = h.keys.length ? `handoff: ${h.keys.join(", ")}` : "then";
    const wait = train.cars.find((tc) => aliasOf(tc) === h.to)?.couple?.wait;
    L.push(`  ${last(h.from)} ==>|"${mq(label + (wait ? ` · wait ≤ ${wait.timeout_s}s` : ""))}"| ${first(h.to)}`);
  }
  train.cars.forEach((tc, i) => {
    const c = cars[i];
    for (const cb of tc.callbacks) {
      const step = c.steps.find((s) => s.emits.includes(cb.on)) ?? c.steps[c.steps.length - 1];
      const keys = Object.keys(cb.carry);
      L.push(`  ${nid(c.alias, step.id)} -.->|"${mq(`callback: ${cb.on} (max ${cb.max_returns})${keys.length ? ` · ${keys.join(", ")}` : ""}`)}"| ${first(cb.return_to)}`);
    }
  });
  L.push(`  exit(["Outbound: manifest + notify"])`, `  ${last(cars[cars.length - 1].alias)} --> exit`);

  if (manifest) {
    L.push(
      "  classDef passed fill:#e6f7e9,stroke:#0aac23,color:#191919",
      "  classDef failed fill:#fbe3e3,stroke:#dc3c3d,color:#191919",
      "  classDef broken fill:#fdeee6,stroke:#f18a59,color:#191919",
      "  classDef skipped fill:#efefef,stroke:#c2c2c2,color:#666666",
    );
    for (const c of cars) {
      const visit = latestVisit(manifest, c.alias);
      for (const s of c.steps) {
        const st = visit?.steps.find((x) => x.id === s.id)?.status;
        const cls = !visit || visit.status === "skipped" ? "skipped" : st === "failed" ? (visit.error && brokenInto(manifest, c.alias) ? "broken" : "failed") : st === "passed" ? "passed" : "skipped";
        L.push(`  class ${nid(c.alias, s.id)} ${cls}`);
      }
    }
  }
  return L.join("\n");
}

export function mermaidCar(car: CarSpec): string {
  const steps = stepsOf(car);
  const L = ["flowchart TD"];
  const ins = Object.keys(car.inputs);
  const outs = Object.keys(car.outputs);
  L.push(`  in(("${mq(`in${ins.length ? `: ${ins.join(", ")}` : ""}`)}"))`);
  steps.forEach((s) => L.push(`  ${mNode(nid("s", s.id), s)}`));
  L.push(`  out(("${mq(`handoff${outs.length ? `: ${outs.join(", ")}` : ""}`)}"))`);
  L.push(`  in --> ${nid("s", steps[0].id)}`);
  for (let j = 1; j < steps.length; j++) L.push(`  ${nid("s", steps[j - 1].id)} --> ${nid("s", steps[j].id)}`);
  L.push(`  ${nid("s", steps[steps.length - 1].id)} --> out`);
  for (const [name, sig] of Object.entries(car.signals)) {
    const from = steps.find((s) => s.emits.includes(name)) ?? steps[steps.length - 1];
    const p = Object.keys(sig.payload);
    L.push(`  sig_${name}[["${mq(`signal: ${name}${p.length ? ` (${p.join(", ")})` : ""}`)}"]]`);
    L.push(`  ${nid("s", from.id)} -.->|"${mq(sig.description || name)}"| sig_${name}`);
    L.push(`  sig_${name} -.->|"callback, if the train routes it"| back(["return to an earlier car"])`);
  }
  return L.join("\n");
}

function latestVisit(m: Manifest, alias: string) {
  const v = m.cars.filter((c) => c.alias === alias);
  return v[v.length - 1];
}
function brokenInto(m: Manifest, alias: string): boolean {
  const c = m.couplings.filter((x) => x.to === alias);
  return c.length > 0 && c[c.length - 1].held === false;
}

// ── SVG rail diagram ───────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const slotCache = new WeakMap<Catalog, Record<string, number>>();
/** Each system's colour slot in this yard: web, aws, salesforce fixed; the rest in order of first appearance in the trains. */
export function yardSlots(catalog: Catalog): Record<string, number> {
  let slots = slotCache.get(catalog);
  if (!slots) {
    const order: string[] = [];
    for (const { spec: t } of [...catalog.trains.values()].sort((a, b) => a.spec.train.localeCompare(b.spec.train))) for (const tc of t.cars) order.push(catalog.cars.get(tc.use)?.spec.system ?? "other");
    for (const { spec: c } of [...catalog.cars.values()].sort((a, b) => a.spec.car.localeCompare(b.spec.car))) order.push(c.system);
    slots = systemSlots(order);
    slotCache.set(catalog, slots);
  }
  return slots;
}
export function systemVar(system: string, catalog?: Catalog): string {
  const slot = catalog ? yardSlots(catalog)[system] ?? 0 : FIXED_SLOTS[system] ?? 4;
  return `var(--series-${slot})`;
}

export const STATUS_ICON: Record<string, string> = {
  passed: "✓",
  failed: "✕",
  broken: "⚠",
  skipped: "–",
  unreported: "·",
  running: "●",
  pending: "○",
  error: "✕",
  queued: "○",
};

const CAR_W = 236;
const GAP = 96;
const STEP_H = 22;
const HEAD_H = 46;
const PAD_X = 108;

/** The train as rail cars. With a manifest, every car, step, coupling and callback shows its status. */
export function svgTrain(train: TrainSpec, catalog: Catalog, manifest?: Manifest): string {
  const cars = place(train, catalog);
  const maxSteps = Math.max(...cars.map((c) => c.steps.length));
  const carH = HEAD_H + maxSteps * STEP_H + 12;
  const cbs = train.cars.flatMap((tc, i) => tc.callbacks.map((cb) => ({ cb, from: i, to: cars.findIndex((c) => c.alias === cb.return_to) })));
  const top = 24 + cbs.length * 30;
  const width = PAD_X * 2 + cars.length * CAR_W + (cars.length - 1) * GAP;
  const height = top + carH + 70;
  const x = (i: number) => PAD_X + i * (CAR_W + GAP);
  const midY = top + carH / 2;
  const P: string[] = [];
  P.push(`<svg class="rail" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(`Train ${train.train}: ${cars.map((c) => c.alias).join(" to ")}`)}" xmlns="http://www.w3.org/2000/svg">`);

  // Track.
  P.push(`<line x1="16" y1="${top + carH + 22}" x2="${width - 16}" y2="${top + carH + 22}" class="track"/>`);

  // Entry and exit.
  P.push(engine(6, midY, manifest ? manifest.trigger.kind : "", manifest ? `${manifest.trigger.kind} · ${manifest.trigger.by}` : "schedule · CI · MCP"));
  P.push(caboose(width - PAD_X + 6, midY, manifest?.status ?? "design", manifest ? manifest.status : "manifest · notify"));
  P.push(`<line x1="${PAD_X - 6}" y1="${midY}" x2="${x(0)}" y2="${midY}" class="link"/>`);
  P.push(`<line x1="${x(cars.length - 1) + CAR_W}" y1="${midY}" x2="${width - PAD_X + 6}" y2="${midY}" class="link"/>`);

  // Couplings.
  for (const h of handoffs(train)) {
    const fi = cars.findIndex((c) => c.alias === h.from);
    const ti = cars.findIndex((c) => c.alias === h.to);
    const rec = manifest ? [...manifest.couplings].reverse().find((c) => c.to === h.to) : undefined;
    const st = !manifest ? "design" : !rec ? "skipped" : rec.held === null ? "running" : rec.held ? "passed" : "broken";
    const tc = train.cars[ti];
    const wait = tc.couple?.wait;
    const tip = [
      `Handoff ${h.from} → ${h.to}`,
      h.keys.length ? `carries: ${h.keys.join(", ")}` : "carries nothing",
      wait ? `waits up to ${wait.timeout_s} s` : "no wait",
      rec ? `${STATUS_ICON[st]} ${st}${rec.attempts ? ` after ${rec.attempts} attempt(s), ${(rec.waited_ms / 1000).toFixed(1)} s` : ""}` : "",
      rec?.reason ?? "",
    ].filter(Boolean).join("\n");
    if (ti === fi + 1) {
      const x1 = x(fi) + CAR_W;
      const x2 = x(ti);
      P.push(`<g class="coupling st-${st}"><title>${esc(tip)}</title>`);
      P.push(`<rect x="${x1}" y="${midY - 22}" width="${GAP}" height="44" class="hit"/>`);
      P.push(`<line x1="${x1}" y1="${midY}" x2="${x2 - 6}" y2="${midY}" class="bar"/>`);
      P.push(`<path d="M${x2 - 8},${midY - 5} L${x2},${midY} L${x2 - 8},${midY + 5}" class="bar head"/>`);
      P.push(`<circle cx="${(x1 + x2) / 2}" cy="${midY}" r="9" class="knuckle"/>`);
      P.push(`<text x="${(x1 + x2) / 2}" y="${midY + 4}" class="knuckle-icon">${st === "design" ? "⇢" : STATUS_ICON[st]}</text>`);
      const label = h.keys.length ? `${truncate(h.keys[0], 13)}${h.keys.length > 1 ? ` +${h.keys.length - 1}` : ""}` : "";
      if (label) P.push(`<text x="${(x1 + x2) / 2}" y="${midY - 16}" class="carry">${esc(label)}</text>`);
      if (wait) P.push(`<text x="${(x1 + x2) / 2}" y="${midY + 28}" class="carry">≤ ${wait.timeout_s}s</text>`);
      P.push(`</g>`);
    } else {
      // A long handoff (skips a car): drawn under the train.
      const y = top + carH + 40;
      P.push(`<g class="coupling st-${st}"><title>${esc(tip)}</title><path d="M${x(fi) + CAR_W / 2},${top + carH} V${y} H${x(ti) + CAR_W / 2} V${top + carH + 6}" class="bar long"/>`);
      P.push(`<text x="${(x(fi) + x(ti) + CAR_W) / 2}" y="${y + 14}" class="carry">${esc(`${h.from} → ${h.to}: ${h.keys.join(", ")}`)}</text></g>`);
    }
  }

  // Callbacks: dashed arcs over the train, newest on top.
  cbs.forEach(({ cb, from, to }, k) => {
    const y = top - 12 - k * 30;
    const x1 = x(from) + CAR_W / 2 + 24;
    const x2 = x(to) + CAR_W / 2 - 24;
    const used = manifest?.callbacks.filter((c) => c.from === cars[from].alias && c.signal === cb.on) ?? [];
    const st = !manifest ? "design" : used.some((u) => !u.honoured) ? "broken" : used.length ? "passed" : "skipped";
    const tip = `Callback ${cars[from].alias} → ${cb.return_to} on "${cb.on}" (max ${cb.max_returns})${Object.keys(cb.carry).length ? `\ncarries: ${Object.keys(cb.carry).join(", ")}` : ""}${manifest ? `\nused ${used.length} time(s)` : ""}`;
    P.push(`<g class="callback st-${st}"><title>${esc(tip)}</title>`);
    P.push(`<path d="M${x1},${top} V${y} H${x2} V${top - 6}" class="hit-line"/>`);
    P.push(`<path d="M${x1},${top} V${y} H${x2} V${top - 6}" class="cb"/>`);
    P.push(`<path d="M${x2 - 5},${top - 12} L${x2},${top - 4} L${x2 + 5},${top - 12}" class="cb head"/>`);
    P.push(`<text x="${(x1 + x2) / 2}" y="${y - 5}" class="cb-label">↩ ${esc(cb.on)}${manifest && used.length ? ` ×${used.length}` : ""}</text>`);
    P.push(`</g>`);
  });

  // Cars.
  cars.forEach((c, i) => {
    const visits = manifest?.cars.filter((v) => v.alias === c.alias) ?? [];
    const v = visits[visits.length - 1];
    const st = !manifest ? "design" : !v ? "skipped" : v.status === "failed" && brokenInto(manifest, c.alias) ? "broken" : v.status;
    const X = x(i);
    const tip = [
      `${c.alias} · ${c.use}`,
      c.car?.description ?? "",
      c.car ? `system: ${c.car.system} · adapter: ${c.car.adapter}` : "missing from cars/",
      v ? `${STATUS_ICON[st]} ${st}${visits.length > 1 ? ` (visit ${visits.length})` : ""}${v.duration_ms !== undefined ? ` · ${(v.duration_ms / 1000).toFixed(1)} s` : ""}` : "",
      v?.error ?? "",
    ].filter(Boolean).join("\n");
    P.push(`<g class="car st-${st}" data-alias="${esc(c.alias)}"><title>${esc(tip)}</title>`);
    P.push(`<rect x="${X}" y="${top}" width="${CAR_W}" height="${carH}" rx="6" class="body"/>`);
    P.push(`<rect x="${X}" y="${top}" width="${CAR_W}" height="5" rx="2" style="fill:${systemVar(c.car?.system ?? "", catalog)}"/>`);
    P.push(`<g class="car-icon" transform="translate(${X + 6} ${top + 9}) scale(0.4375)">${carGroup(c.car?.system ?? "other", st === "skipped" ? "skipped" : "design", CSS_PALETTE, yardSlots(catalog)[c.car?.system ?? ""] ?? 0)}</g>`);
    P.push(`<text x="${X + 68}" y="${top + 22}" class="car-title">${esc(truncate(c.alias, 14))}</text>`);
    P.push(`<text x="${X + CAR_W - 12}" y="${top + 22}" class="car-status">${manifest ? `${STATUS_ICON[st]} ${st}${visits.length > 1 ? ` ×${visits.length}` : ""}` : ""}</text>`);
    P.push(`<text x="${X + 68}" y="${top + 37}" class="car-sub">${esc(truncate(`${c.car?.system ?? "?"} · ${c.use}`, 24))}</text>`);
    c.steps.forEach((s, j) => {
      const sr = v?.steps.find((r) => r.id === s.id);
      const sst = !manifest ? "design" : sr?.status ?? (v ? "unreported" : "skipped");
      const y = top + HEAD_H + j * STEP_H + 14;
      const tipS = `${s.name} (${s.kind})${s.description ? `\n${s.description}` : ""}${sr?.duration_ms !== undefined ? `\n${sr.duration_ms} ms` : ""}${sr?.note ? `\n${sr.note}` : ""}${s.emits.length ? `\nmay signal: ${s.emits.join(", ")}` : ""}`;
      P.push(`<g class="step st-${sst}"><title>${esc(tipS)}</title>`);
      P.push(`<rect x="${X + 6}" y="${y - 14}" width="${CAR_W - 12}" height="${STEP_H - 2}" rx="3" class="step-bg"/>`);
      P.push(`<text x="${X + 14}" y="${y}" class="step-icon">${manifest ? STATUS_ICON[sst] ?? "·" : KIND_ICON[s.kind]}</text>`);
      const room = sr?.duration_ms !== undefined ? 24 : 30;
      P.push(`<text x="${X + 30}" y="${y}" class="step-name">${esc(truncate(s.name, s.emits.length ? room - 2 : room))}${s.emits.length ? " ↩" : ""}</text>`);
      if (sr?.duration_ms !== undefined) P.push(`<text x="${X + CAR_W - 12}" y="${y}" class="step-ms">${fmtMs(sr.duration_ms)}</text>`);
      P.push(`</g>`);
    });
    P.push(`</g>`);
  });
  P.push(`</svg>`);
  return P.join("");
}

const KIND_ICON: Record<string, string> = { action: "▸", check: "◇", wait: "◷", transform: "⇄", decision: "◆" };

/** The locomotive (the trigger) and the caboose (the result), 96 px wide, centred on the line. */
function engine(x: number, cy: number, kind: string, sub: string): string {
  return `<g class="engine"><title>${esc(`Trigger: ${sub}`)}</title><g transform="translate(${x} ${cy - 40}) scale(0.75)">${locomotiveGroup(kind || "schedule", "design", CSS_PALETTE)}</g><text x="${x + 48}" y="${cy + 30}" class="pill-title">${esc(kind ? kind.toUpperCase() : "Trigger")}</text><text x="${x + 48}" y="${cy + 43}" class="pill-sub">${esc(truncate(sub, 16))}</text></g>`;
}
function caboose(x: number, cy: number, status: string, sub: string): string {
  return `<g class="engine st-${status}"><title>${esc(`Result: ${sub}`)}</title><g transform="translate(${x} ${cy - 40}) scale(0.75)">${cabooseGroup(status, CSS_PALETTE)}</g><text x="${x + 48}" y="${cy + 30}" class="pill-title">${status === "design" ? "Result" : esc(status)}</text><text x="${x + 48}" y="${cy + 43}" class="pill-sub">${status === "design" ? esc(sub) : "manifest"}</text></g>`;
}

function pill(x: number, cy: number, title: string, sub: string, status?: string): string {
  const cls = status ? ` st-${status}` : "";
  return `<g class="pill${cls}"><rect x="${x}" y="${cy - 24}" width="80" height="48" rx="24" class="pill-bg"/><text x="${x + 40}" y="${cy - 3}" class="pill-title">${esc(title)}</text><text x="${x + 40}" y="${cy + 13}" class="pill-sub">${esc(truncate(sub, 12))}</text></g>`;
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
export function fmtMs(ms: number): string {
  return ms < 1000 ? `${ms} ms` : ms < 60000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

// ── Design document ────────────────────────────────────────────────────────

function fieldTable(fields: CarSpec["inputs"]): string {
  const rows = Object.entries(fields);
  if (!rows.length) return "_none_\n";
  return ["| name | type | required | description |", "|---|---|---|---|", ...rows.map(([k, f]) => `| \`${k}\` | ${f.type}${f.secret ? " (secret)" : ""} | ${f.required ? "yes" : "no"} | ${f.description ?? ""} |`)].join("\n") + "\n";
}

/** One Markdown page per train: the train flow, then each car's sub-process and contract. */
export function designDoc(train: TrainSpec, catalog: Catalog): string {
  const L: string[] = [];
  L.push(`# Train \`${train.train}\``, "", train.description || "", "");
  L.push(`- **Environments:** ${train.environments.join(", ")}`);
  L.push(`- **MCP requests:** ${train.requests.allowed ? `allowed in ${train.requests.environments.join(", ") || "no environment"}` : "not allowed"}`);
  if (Object.keys(train.params).length) L.push(`- **Params:** ${Object.entries(train.params).map(([k, f]) => `\`${k}\` (${f.type}${f.enum ? `: ${f.enum.join(" / ")}` : ""})`).join(", ")}`);
  L.push("", "## Flow", "", "```mermaid", mermaidTrain(train, catalog), "```", "");
  L.push("## Handoffs", "", "| from | to | carries | wait | expectations | on break |", "|---|---|---|---|---|---|");
  for (const tc of train.cars.slice(1)) {
    const c = tc.couple;
    const from = [...new Set(Object.values(c?.carry ?? {}).flatMap((v) => refs(v).map((r) => r.split(".")[1])))];
    L.push(`| ${from.join(", ") || "(previous)"} | ${aliasOf(tc)} | ${Object.entries(c?.carry ?? {}).map(([k, v]) => `\`${k}\` ← \`${v}\``).join("<br>") || "—"} | ${c?.wait ? `≤ ${c.wait.timeout_s} s, every ${c.wait.interval_s} s ×${c.wait.backoff}` : "—"} | ${(c?.expect ?? []).map((e) => `\`${e.path}\` ${Object.entries(e).filter(([k]) => k !== "path").map(([k, v]) => `${k} ${JSON.stringify(v)}`).join(" ")}`).join("<br>") || "—"} | ${c?.on_break ?? "—"} |`);
  }
  const cbs = train.cars.flatMap((tc) => tc.callbacks.map((cb) => ({ from: aliasOf(tc), cb })));
  if (cbs.length) {
    L.push("", "## Callbacks", "", "| from | signal | returns to | carries | max returns |", "|---|---|---|---|---|");
    for (const { from, cb } of cbs) L.push(`| ${from} | \`${cb.on}\` | ${cb.return_to} | ${Object.entries(cb.carry).map(([k, v]) => `\`${k}\` ← \`${v}\``).join("<br>") || "—"} | ${cb.max_returns} |`);
  }
  L.push("", "## Cars", "");
  for (const tc of train.cars) {
    const car = catalog.cars.get(tc.use)?.spec;
    if (!car) {
      L.push(`### ${aliasOf(tc)}: missing car \`${tc.use}\``, "");
      continue;
    }
    L.push(`### ${aliasOf(tc)} · \`${car.car}\``, "", car.description, "");
    L.push(`- **System / adapter:** ${car.system} / \`${car.adapter}\` · timeout ${car.timeout_s} s · retries ${car.retries} · side effects: ${car.side_effects}${car.requestable ? " · requestable" : ""}`);
    if (car.source) L.push(`- **Generated by:** ${car.source.generator} on ${car.source.generated_at}${car.source.page_object ? ` from \`${car.source.page_object}\`` : ""}`);
    L.push("", "```mermaid", mermaidCar(car), "```", "", "**Steps**", "", "| # | step | kind | description |", "|---|---|---|---|");
    stepsOf(car).forEach((s, j) => L.push(`| ${j + 1} | ${s.name} | ${s.kind} | ${s.description ?? ""}${s.emits.length ? ` (may signal ${s.emits.map((e) => `\`${e}\``).join(", ")})` : ""} |`));
    L.push("", "**Inputs**", "", fieldTable(car.inputs), "**Outputs**", "", fieldTable(car.outputs));
    if (Object.keys(car.signals).length) {
      L.push("**Signals**", "");
      for (const [n, s] of Object.entries(car.signals)) L.push(`- \`${n}\`: ${s.description}${Object.keys(s.payload).length ? ` (payload: ${Object.keys(s.payload).join(", ")})` : ""}`);
      L.push("");
    }
  }
  return L.join("\n");
}
