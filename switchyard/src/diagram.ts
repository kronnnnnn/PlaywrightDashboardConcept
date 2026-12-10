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
import type { CarSpec, CarStep, Manifest, TrainCar, TrainSpec } from "./schema.js";
import { describeWhen } from "./engine.js";
import { aliasOf, stepsOf } from "./validate.js";
import { CSS_PALETTE, cabooseGroup, carGroup, locomotiveGroup } from "./graphics.js";
import { carLook } from "./icons.js";
import { COLOUR_SLOTS, FIXED_SLOTS, systemSlots } from "./systems.js";

interface Placed {
  alias: string;
  index: number;
  car: CarSpec | undefined;
  use: string;
  steps: CarStep[];
  tc: TrainCar;
  /** Column on the rail: a parallel group shares one; cleanup cars come after the main line. */
  col: number;
  /** Position inside the column (0 for a lone car). */
  row: number;
  cleanup: boolean;
}

/** Every car of the train, main line then cleanup, with its column and row. */
export function place(train: TrainSpec, catalog: Catalog): Placed[] {
  const all = [...train.cars, ...train.finally];
  const out: Placed[] = [];
  let col = -1;
  all.forEach((tc, index) => {
    const cleanup = index >= train.cars.length;
    const prev = all[index - 1];
    const sameGroup = !cleanup && index > 0 && !!tc.group && prev.group === tc.group && index < train.cars.length;
    if (!sameGroup) col++;
    const row = sameGroup ? out[index - 1].row + 1 : 0;
    const car = catalog.cars.get(tc.use)?.spec;
    out.push({ alias: aliasOf(tc), index, car, use: tc.use, tc, col, row, cleanup, steps: car ? stepsOf(car) : [{ id: "missing", name: `missing car ${tc.use}`, kind: "action", emits: [], optional: false }] });
  });
  return out;
}

/** Which earlier cars a car's coupling reads from, and the input names carried. A car with nothing carried follows the column before it. */
function handoffs(train: TrainSpec, cars: Placed[]): { from: string; to: string; keys: string[] }[] {
  const out: { from: string; to: string; keys: string[] }[] = [];
  for (const c of cars) {
    if (c.col === 0) continue;
    const bySource = new Map<string, string[]>();
    for (const [k, v] of Object.entries(c.tc.couple?.carry ?? {})) {
      for (const r of refs(v)) {
        const [, a] = r.split(".");
        bySource.set(a, [...(bySource.get(a) ?? []), k]);
      }
    }
    if (!bySource.size) for (const p of cars.filter((o) => o.col === c.col - 1)) out.push({ from: p.alias, to: c.alias, keys: [] });
    for (const [from, keys] of bySource) out.push({ from, to: c.alias, keys });
  }
  return out;
}

/** The train-shape flags of a car as short labels: parallel, optional, the condition, cleanup. */
export function shapeTags(tc: TrainCar, cleanup = false): string[] {
  const t: string[] = [];
  if (tc.group) t.push(`⇉ ${tc.group}`);
  if (tc.optional) t.push("optional");
  if (tc.when) t.push(`if ${describeWhen(tc.when)}`);
  if (cleanup) t.push("cleanup");
  return t;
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
  const sub = (c: Placed, pad: string) => {
    const tags = shapeTags(c.tc).filter((x) => !x.startsWith("⇉"));
    const title = `${c.alias} · ${c.use}${c.car ? ` (${c.car.system})` : ""}${tags.length ? ` · ${tags.join(" · ")}` : ""}`;
    L.push(`${pad}subgraph ${c.alias}["${mq(title)}"]`, `${pad}  direction TB`);
    c.steps.forEach((s) => L.push(`${pad}  ${mNode(nid(c.alias, s.id), s)}`));
    for (let j = 1; j < c.steps.length; j++) L.push(`${pad}  ${nid(c.alias, c.steps[j - 1].id)} --> ${nid(c.alias, c.steps[j].id)}`);
    L.push(`${pad}end`);
  };
  const cols = Math.max(...cars.map((c) => c.col)) + 1;
  for (let k = 0; k < cols; k++) {
    const members = cars.filter((c) => c.col === k);
    if (members.length > 1) {
      L.push(`  subgraph grp_${members[0].tc.group}["${mq(`parallel: ${members[0].tc.group}`)}"]`, "    direction TB");
      members.forEach((c) => sub(c, "    "));
      L.push("  end");
    } else if (members[0].cleanup && members[0].index === train.cars.length) {
      L.push(`  subgraph finally_["finally: always runs"]`, "    direction LR");
      cars.filter((c) => c.cleanup).forEach((c) => sub(c, "    "));
      L.push("  end");
    } else if (!members[0].cleanup) sub(members[0], "  ");
  }
  const first = (a: string) => nid(a, cars.find((c) => c.alias === a)!.steps[0].id);
  const last = (a: string) => {
    const c = cars.find((x) => x.alias === a)!;
    return nid(a, c.steps[c.steps.length - 1].id);
  };
  for (const c of cars.filter((x) => x.col === 0)) L.push(`  entry --> ${first(c.alias)}`);
  for (const h of handoffs(train, cars)) {
    const label = h.keys.length ? `handoff: ${h.keys.join(", ")}` : "then";
    const to = cars.find((c) => c.alias === h.to)!;
    const wait = to.tc.couple?.wait;
    const fromC = cars.find((c) => c.alias === h.from)!;
    // Cleanup reads from the main line but runs after it: a dotted line, not a handoff on the rail.
    if (to.cleanup && !fromC.cleanup && h.keys.length) L.push(`  ${last(h.from)} -.->|"${mq(`cleanup reads: ${h.keys.join(", ")}`)}"| ${first(h.to)}`);
    else if (!(to.cleanup && !fromC.cleanup)) L.push(`  ${last(h.from)} ==>|"${mq(label + (wait ? ` · wait ≤ ${wait.timeout_s}s` : ""))}"| ${first(h.to)}`);
  }
  // Order: a main-line car with no handoff from the column before it still runs after it.
  const hs = handoffs(train, cars);
  // A group straight after a group: one junction joins the first and forks into the second.
  const inCol = (k: number) => cars.filter((o) => o.col === k && !o.cleanup);
  const junction = (k: number) => k > 0 && inCol(k).length > 1 && inCol(k - 1).length > 1;
  for (let k = 1; k < cols; k++) {
    if (!junction(k)) continue;
    L.push(`  jn_${k}(("then"))`);
    for (const pc of inCol(k - 1)) L.push(`  ${last(pc.alias)} -.- jn_${k}`);
    for (const c of inCol(k)) L.push(`  jn_${k} -.-> ${first(c.alias)}`);
  }
  for (const c of cars) {
    if (c.col === 0 || c.cleanup || junction(c.col)) continue;
    const fed = hs.some((h) => h.to === c.alias && cars.find((o) => o.alias === h.from)!.col === c.col - 1);
    if (!fed) for (const pc of cars.filter((o) => o.col === c.col - 1)) L.push(`  ${last(pc.alias)} -. "then" .-> ${first(c.alias)}`);
  }
  for (const c of cars) {
    for (const cb of c.tc.callbacks) {
      const step = c.steps.find((s) => s.emits.includes(cb.on)) ?? c.steps[c.steps.length - 1];
      const keys = Object.keys(cb.carry);
      L.push(`  ${nid(c.alias, step.id)} -.->|"${mq(`callback: ${cb.on} (max ${cb.max_returns})${keys.length ? ` · ${keys.join(", ")}` : ""}`)}"| ${first(cb.return_to)}`);
    }
  }
  const mainEnd = cars.filter((c) => !c.cleanup && c.col === Math.max(...cars.filter((x) => !x.cleanup).map((x) => x.col)));
  const cleanups = cars.filter((c) => c.cleanup);
  L.push(`  exit(["Outbound: manifest + notify"])`);
  if (cleanups.length) {
    for (const c of mainEnd) L.push(`  ${last(c.alias)} -. "always" .-> ${first(cleanups[0].alias)}`);
    for (let j = 1; j < cleanups.length; j++) L.push(`  ${last(cleanups[j - 1].alias)} --> ${first(cleanups[j].alias)}`);
    L.push(`  ${last(cleanups[cleanups.length - 1].alias)} --> exit`);
  } else for (const c of mainEnd) L.push(`  ${last(c.alias)} --> exit`);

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
/** Each system's colour slot in this yard: web, aws, salesforce fixed; the free slots go to the systems
 *  the most trains use (ties: first appearance in the trains, by name), so adding a train that brings
 *  new systems of its own never repaints the systems the other trains share. The rest are neutral. */
export function yardSlots(catalog: Catalog): Record<string, number> {
  let slots = slotCache.get(catalog);
  if (!slots) {
    const order: string[] = [];
    const trainsUsing = new Map<string, Set<string>>();
    for (const { spec: t } of [...catalog.trains.values()].sort((a, b) => a.spec.train.localeCompare(b.spec.train))) {
      for (const tc of [...t.cars, ...t.finally]) {
        const sys = catalog.cars.get(tc.use)?.spec.system ?? "other";
        order.push(sys);
        if (!trainsUsing.has(sys)) trainsUsing.set(sys, new Set());
        trainsUsing.get(sys)!.add(t.train);
      }
    }
    for (const { spec: c } of [...catalog.cars.values()].sort((a, b) => a.spec.car.localeCompare(b.spec.car))) order.push(c.system);
    const first = (sys: string) => order.indexOf(sys);
    // Which systems get a colour: the most used. Which colour: still first appearance, so a system keeps its slot.
    const free = COLOUR_SLOTS - Object.keys(FIXED_SLOTS).length;
    const coloured = new Set([...new Set(order)].filter((x) => !(x in FIXED_SLOTS)).sort((a, b) => (trainsUsing.get(b)?.size ?? 0) - (trainsUsing.get(a)?.size ?? 0) || first(a) - first(b)).slice(0, free));
    slots = systemSlots([...new Set(order)].sort((a, b) => Number(coloured.has(b)) - Number(coloured.has(a)) || first(a) - first(b)));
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

/** The train as rail cars. With a manifest, every car, step, coupling and callback shows its status.
 *  Shapes: a parallel group stacks its cars in one column (the line forks into it and joins after it);
 *  an optional car has a dashed outline; a condition is a tag on the car; cleanup cars stand after the
 *  main line behind a "finally" divider. */
export function svgTrain(train: TrainSpec, catalog: Catalog, manifest?: Manifest): string {
  const cars = place(train, catalog);
  const maxSteps = Math.max(...cars.map((c) => c.steps.length));
  const anyTags = cars.some((c) => shapeTags(c.tc, c.cleanup).length || c.tc.group);
  const TAG_H = anyTags ? 22 : 0;
  const carH = HEAD_H + maxSteps * STEP_H + 12 + TAG_H;
  const ROW_GAP = 30;
  const cbs = cars.flatMap((c) => c.tc.callbacks.map((cb) => ({ cb, from: c.index, to: cars.findIndex((o) => o.alias === cb.return_to) })));
  const top = 24 + cbs.length * 30 + (cars.some((c) => c.tc.group) ? 28 : 0) + (cars.some((c) => c.cleanup) ? 18 : 0);
  const nCols = Math.max(...cars.map((c) => c.col)) + 1;
  const rowsIn = (k: number) => cars.filter((c) => c.col === k).length;
  const stackH = (n: number) => n * carH + (n - 1) * ROW_GAP;
  const maxH = Math.max(...Array.from({ length: nCols }, (_, k) => stackH(rowsIn(k))));
  const firstCleanupCol = cars.find((c) => c.cleanup)?.col ?? nCols;
  const DIV = firstCleanupCol < nCols ? 40 : 0;
  // A group straight after a group meets at a junction: give that gap more room.
  const multi = (k: number) => rowsIn(k) > 1 && !cars.some((c) => c.col === k && c.cleanup);
  const jCols = Array.from({ length: nCols }, (_, k) => k).filter((k) => k > 0 && multi(k - 1) && multi(k));
  const J_EXTRA = 60;
  const colX = (k: number) => PAD_X + k * (CAR_W + GAP) + jCols.filter((j) => j <= k).length * J_EXTRA + (k >= firstCleanupCol ? DIV : 0);
  const width = colX(nCols - 1) + CAR_W + PAD_X;
  const midY = top + maxH / 2;
  const bottom = top + maxH;
  const hand = handoffs(train, cars);
  const longs = hand.filter((h) => {
    const f = cars.find((c) => c.alias === h.from)!, to = cars.find((c) => c.alias === h.to)!;
    return to.col !== f.col + 1;
  });
  const height = bottom + 52 + Math.max(0, longs.length - 1) * 18;
  const posOf = (c: Placed) => ({ X: colX(c.col), Y: midY - stackH(rowsIn(c.col)) / 2 + c.row * (carH + ROW_GAP) });
  const P: string[] = [];
  P.push(`<svg class="rail" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(`Train ${train.train}: ${cars.map((c) => c.alias).join(" to ")}`)}" xmlns="http://www.w3.org/2000/svg">`);

  // Track.
  P.push(`<line x1="16" y1="${bottom + 22}" x2="${width - 16}" y2="${bottom + 22}" class="track"/>`);

  // Entry and exit.
  P.push(engine(6, midY, manifest ? manifest.trigger.kind : "", manifest ? `${manifest.trigger.kind} · ${manifest.trigger.by}` : "schedule · CI · MCP"));
  P.push(caboose(width - PAD_X + 6, midY, manifest?.status ?? "design", manifest ? manifest.status : "manifest · notify"));
  const curve = (x1: number, y1: number, x2: number, y2: number) => (y1 === y2 ? `M${x1},${y1} H${x2}` : `M${x1},${y1} C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${y2} ${x2},${y2}`);
  // The engine couples to the first car(s) and the last car(s) to the tail cab: always drawn,
  // with a head, in the colour of what happened (the first car set off; the run's result).
  const ranSt = (alias: string) => { const v = manifest ? latestVisit(manifest, alias) : undefined; return !manifest ? "design" : !v || v.status === "skipped" ? "skipped" : "passed"; };
  for (const c of cars.filter((x) => x.col === 0)) {
    const { X, Y } = posOf(c);
    const d = curve(PAD_X - 6, midY, X - 6, Y + carH / 2);
    P.push(`<g class="link-g st-${ranSt(c.alias)}" style="--d:0s"><path d="${d}" class="link"/><path d="${d}" class="pulse" pathLength="100"/><path d="M${X - 8},${Y + carH / 2 - 5} L${X},${Y + carH / 2} L${X - 8},${Y + carH / 2 + 5}" class="link head"/></g>`);
  }
  const endSt = !manifest ? "design" : manifest.status === "passed" ? "passed" : manifest.status === "running" ? "running" : manifest.status === "broken" ? "broken" : manifest.status === "queued" ? "skipped" : "failed";
  for (const c of cars.filter((x) => x.col === nCols - 1)) {
    const { X, Y } = posOf(c);
    const x2 = width - PAD_X + 6, d = curve(X + CAR_W, Y + carH / 2, x2 - 6, midY);
    P.push(`<g class="link-g to-tail st-${endSt}" style="--d:${((X + CAR_W) / 900).toFixed(2)}s"><path d="${d}" class="link"/><path d="${d}" class="pulse" pathLength="100"/><path d="M${x2 - 8},${midY - 5} L${x2},${midY} L${x2 - 8},${midY + 5}" class="link head"/></g>`);
  }

  // Parallel groups: a bracket round the stack, "fork" and "join".
  for (let k = 0; k < nCols; k++) {
    const members = cars.filter((c) => c.col === k);
    if (members.length < 2) continue;
    const y0 = posOf(members[0]).Y - 10;
    const y1 = posOf(members[members.length - 1]).Y + carH + 10;
    const X = colX(k);
    P.push(`<g class="group"><title>${esc(`Parallel group "${members[0].tc.group}": ${members.map((m) => m.alias).join(", ")} run at the same time; the next car waits for all of them`)}</title>`);
    P.push(`<rect x="${X - 12}" y="${y0}" width="${CAR_W + 24}" height="${y1 - y0}" rx="10" class="group-box"/>`);
    P.push(`<text x="${X + CAR_W / 2}" y="${y0 - 6}" class="group-label">⇉ parallel · ${esc(members[0].tc.group ?? "")}</text></g>`);
  }

  // The finally divider.
  if (DIV) {
    const dx = colX(firstCleanupCol) - GAP / 2 - DIV / 2;
    P.push(`<g class="finally"><title>Cleanup cars: they run after the main line whatever happened to it, and never change the run's status</title>`);
    P.push(`<line x1="${dx}" y1="${top - 22}" x2="${dx}" y2="${bottom + 14}" class="finally-line"/>`);
    P.push(`<text x="${dx + 8}" y="${top - 12}" class="finally-label">finally · always runs</text></g>`);
  }

  // Couplings. Between neighbouring columns every link is a coupling with a knuckle: a handoff,
  // or (seq) just the running order, when a car takes nothing from the column before it.
  // Group after group: the first group's cars meet at one junction, which forks into the next
  // group (a real handoff between them keeps its own knuckle), instead of every-to-every links.
  type Link = { from: string; to: string; keys: string[]; seq?: boolean };
  const adj: Link[] = hand.filter((h) => !longs.includes(h));
  const junctions = new Map<number, { k: number; join: Link[]; fork: Link[] }>();
  for (let k = 1; k < nCols; k++) {
    const prev = cars.filter((o) => o.col === k - 1), next = cars.filter((o) => o.col === k);
    if (!jCols.includes(k)) continue;
    const J = `@junction${k}`;
    junctions.set(k, { k, join: prev.map((pc) => ({ from: pc.alias, to: J, keys: [], seq: true })), fork: next.map((c) => ({ from: J, to: c.alias, keys: [], seq: true })) });
  }
  for (const c of cars) {
    if (c.col === 0 || junctions.has(c.col)) continue;
    const fed = adj.some((h) => h.to === c.alias);
    if (!fed) for (const pc of cars.filter((o) => o.col === c.col - 1)) adj.push({ from: pc.alias, to: c.alias, keys: [], seq: true });
  }
  const jLinks = [...junctions.values()].flatMap((j) => [...j.join, ...j.fork]);
  // Fork and join: several links leave or reach one car; spread their ends so knuckles never sit on each other.
  // Lines leaving one car are ordered by where they go (and lines reaching one car by where they
  // come from), so a line heading lower leaves lower and they never cross at the car.
  const yOf = (alias: string) => (alias.startsWith("@") ? midY : posOf(cars.find((c) => c.alias === alias)!).Y + carH / 2);
  const ends = (k: "from" | "to") => {
    const all = [...adj, ...jLinks];
    const other = k === "from" ? "to" : "from";
    const m = new Map<Link, number>();
    for (const l of all) {
      const same = all.filter((o) => o[k] === l[k]).sort((a, b) => yOf(a[other]) - yOf(b[other]));
      m.set(l, (same.indexOf(l) - (same.length - 1) / 2) * 46);
    }
    return m;
  };
  const outOff = ends("from"), inOff = ends("to");
  longs.forEach((h, k) => drawCoupling(h, k));
  for (const h of adj) drawCoupling(h, -1);
  for (const j of junctions.values()) drawJunction(j);
  function drawJunction(j: { k: number; join: Link[]; fork: Link[] }) {
    const prev = cars.filter((o) => o.col === j.k - 1), next = cars.filter((o) => o.col === j.k);
    // Close to the group it joins, so the knuckle of a handoff into the next group (which sits by its target) stays clear.
    const jx = colX(j.k - 1) + CAR_W + 46, jy = midY;
    // Passed once the next group set off; skipped if it never did.
    const ran = manifest ? next.some((c) => { const v = latestVisit(manifest, c.alias); return v && v.status !== "skipped"; }) : false;
    const st = !manifest ? "design" : ran ? "passed" : "skipped";
    const tip = `Junction: ${next.map((c) => c.alias).join(", ")} set off together once ${prev.map((c) => c.alias).join(", ")} have all finished\norder only: nothing is carried${manifest ? `\n${STATUS_ICON[st]} ${st}` : ""}`;
    P.push(`<g class="coupling junction seq st-${st}" style="--d:${(jx / 900).toFixed(2)}s"><title>${esc(tip)}</title>`);
    const top = Math.min(...prev.map((c) => posOf(c).Y), ...next.map((c) => posOf(c).Y));
    const bot = Math.max(...prev.map((c) => posOf(c).Y), ...next.map((c) => posOf(c).Y)) + carH;
    P.push(`<rect x="${colX(j.k - 1) + CAR_W}" y="${top}" width="${colX(j.k) - colX(j.k - 1) - CAR_W}" height="${bot - top}" class="hit"/>`);
    for (const l of j.join) {
      const a = posOf(cars.find((c) => c.alias === l.from)!);
      const d = curve(a.X + CAR_W, a.Y + carH / 2 + (outOff.get(l) ?? 0), jx - 9, jy);
      P.push(`<path d="${d}" class="bar"/><path d="${d}" class="pulse" pathLength="100"/>`);
    }
    for (const l of j.fork) {
      const b = posOf(cars.find((c) => c.alias === l.to)!);
      const y2 = b.Y + carH / 2 + (inOff.get(l) ?? 0), x2 = b.X;
      const d = curve(jx + 9, jy, x2 - 6, y2);
      P.push(`<path d="${d}" class="bar"/><path d="${d}" class="pulse" pathLength="100"/>`);
      P.push(`<path d="M${x2 - 8},${y2 - 5} L${x2},${y2} L${x2 - 8},${y2 + 5}" class="bar head"/>`);
    }
    P.push(`<circle cx="${jx}" cy="${jy}" r="9" class="knuckle"/>`);
    P.push(`<text x="${jx}" y="${jy + 4}" class="knuckle-icon">${st === "design" ? "→" : STATUS_ICON[st]}</text>`);
    P.push(`<text x="${jx}" y="${jy - 16}" class="carry">then</text>`);
    P.push(`</g>`);
  }
  function drawCoupling(h: Link, longIdx: number) {
    const f = cars.find((c) => c.alias === h.from)!;
    const to = cars.find((c) => c.alias === h.to)!;
    const rec = manifest ? [...manifest.couplings].reverse().find((c) => c.to === h.to) : undefined;
    const tv = manifest ? latestVisit(manifest, h.to) : undefined;
    const st = !manifest ? "design" : h.seq ? (tv && tv.status !== "skipped" ? "passed" : "skipped") : tv?.skip_reason ? "skipped" : !rec ? (h.keys.length ? "skipped" : tv && tv.status !== "skipped" ? "passed" : "skipped") : rec.held === null ? "running" : rec.held ? "passed" : "broken";
    const wait = to.tc.couple?.wait;
    const tip = [
      h.seq ? `${h.to} runs after ${h.from}${to.cleanup ? " (cleanup: whatever happened)" : ""}` : `${to.cleanup && !f.cleanup ? "Cleanup reads" : "Handoff"} ${h.from} → ${h.to}`,
      h.seq ? "order only: nothing is carried" : h.keys.length ? `carries: ${h.keys.join(", ")}` : "carries nothing",
      wait ? `waits up to ${wait.timeout_s} s` : "no wait",
      rec ? `${STATUS_ICON[st]} ${st}${rec.attempts ? ` after ${rec.attempts} attempt(s), ${(rec.waited_ms / 1000).toFixed(1)} s` : ""}` : "",
      rec?.reason ?? tv?.skip_reason ?? "",
    ].filter(Boolean).join("\n");
    const a = posOf(f), b = posOf(to);
    if (longIdx < 0) {
      const x1 = a.X + CAR_W, y1 = a.Y + carH / 2 + (outOff.get(h) ?? 0);
      const x2 = b.X, y2 = b.Y + carH / 2 + (inOff.get(h) ?? 0);
      const straight = Math.abs(y1 - y2) < 1;
      // Straight: the knuckle mid-gap, labels above and below. Curved: the knuckle on the flat tail by the car it feeds.
      // Into a group, stay clear of its bracket (12 px outside the cars).
      const inset = cars.filter((o) => o.col === to.col).length > 1 ? 16 : 0;
      let kx = (x1 + x2) / 2, ky = y1;
      if (!straight) {
        // The point on the curve (the same cubic as curve()) whose x is just short of the car it feeds.
        const ex = x2 - 6, mx = (x1 + ex) / 2, want = x2 - 22 - inset;
        const at = (s: number) => [(1 - s) ** 3 * x1 + 3 * (1 - s) ** 2 * s * mx + 3 * (1 - s) * s * s * mx + s ** 3 * ex, (1 - s) ** 3 * y1 + 3 * (1 - s) ** 2 * s * y1 + 3 * (1 - s) * s * s * y2 + s ** 3 * y2];
        let lo = 0, hi = 1;
        for (let n = 0; n < 30; n++) { const m = (lo + hi) / 2; if (at(m)[0] < want) lo = m; else hi = m; }
        [kx, ky] = at(lo);
      }
      P.push(`<g class="coupling st-${st}${h.seq ? " seq" : ""}${to.cleanup && !f.cleanup ? " to-cleanup" : ""}" style="--d:${(x1 / 900).toFixed(2)}s"><title>${esc(tip)}</title>`);
      P.push(`<rect x="${x1}" y="${Math.min(y1, y2) - 22}" width="${x2 - x1}" height="${Math.abs(y2 - y1) + 44}" class="hit"/>`);
      P.push(`<path d="${curve(x1, y1, x2 - 6, y2)}" class="bar"/><path d="${curve(x1, y1, x2 - 6, y2)}" class="pulse" pathLength="100"/>`);
      P.push(`<path d="M${x2 - 8},${y2 - 5} L${x2},${y2} L${x2 - 8},${y2 + 5}" class="bar head"/>`);
      P.push(`<circle cx="${kx}" cy="${ky}" r="9" class="knuckle"/>`);
      P.push(`<text x="${kx}" y="${ky + 4}" class="knuckle-icon">${st === "design" ? (h.seq ? "→" : "⇢") : STATUS_ICON[st]}</text>`);
      const label = h.keys.length ? `${truncate(h.keys[0], straight ? 13 : 10)}${h.keys.length > 1 ? ` +${h.keys.length - 1}` : ""}` : h.seq && straight ? "then" : "";
      if (straight) {
        if (label) P.push(`<text x="${kx}" y="${ky - 16}" class="carry">${esc(label)}</text>`);
        if (wait) P.push(`<text x="${kx}" y="${ky + 28}" class="carry">≤ ${wait.timeout_s}s</text>`);
      } else {
        if (label) P.push(`<text x="${x2 - 4 - inset}" y="${ky - 13}" class="carry end">${esc(label)}</text>`);
        if (wait) P.push(`<text x="${x2 - 4 - inset}" y="${ky + 21}" class="carry end">≤ ${wait.timeout_s}s</text>`);
      }
      P.push(`</g>`);
    } else {
      // A long handoff (skips a column): drawn under the train.
      const y = bottom + 40 + longIdx * 18;
      const fx = a.X + CAR_W / 2 + (longIdx % 3) * 14 - 14;
      const tx = b.X + CAR_W / 2 - 20 + (longIdx % 3) * 14;
      // A car inside a stack reaches the track from the bottom of its group's bracket, never through the car below it.
      const foot = (c: Placed) => (rowsIn(c.col) > 1 ? midY + stackH(rowsIn(c.col)) / 2 + 10 : posOf(c).Y + carH);
      P.push(`<g class="coupling st-${st}${to.cleanup && !f.cleanup ? " to-cleanup" : ""}"><title>${esc(tip)}</title><path d="M${fx},${foot(f)} V${y} H${tx} V${foot(to) + 6}" class="bar long"/>`);
      P.push(`<text x="${(fx + tx) / 2}" y="${y - 4}" class="carry">${esc(`${h.from} → ${h.to}: ${h.keys.join(", ") || "then"}`)}</text></g>`);
    }
  }

  // Callbacks: dashed arcs over the train, newest on top.
  const cbTop = top - (cars.some((c) => c.tc.group) ? 28 : 0) - (DIV ? 18 : 0);
  cbs.forEach(({ cb, from, to }, k) => {
    const y = cbTop - 12 - k * 30;
    const fp = posOf(cars[from]), tp = posOf(cars[to]);
    const x1 = fp.X + CAR_W / 2 + 24;
    const x2 = tp.X + CAR_W / 2 - 24;
    const used = manifest?.callbacks.filter((c) => c.from === cars[from].alias && c.signal === cb.on) ?? [];
    const st = !manifest ? "design" : used.some((u) => !u.honoured) ? "broken" : used.length ? "passed" : "skipped";
    const tip = `Callback ${cars[from].alias} → ${cb.return_to} on "${cb.on}" (max ${cb.max_returns})${Object.keys(cb.carry).length ? `\ncarries: ${Object.keys(cb.carry).join(", ")}` : ""}${manifest ? `\nused ${used.length} time(s)` : ""}`;
    P.push(`<g class="callback st-${st}"><title>${esc(tip)}</title>`);
    P.push(`<path d="M${x1},${fp.Y} V${y} H${x2} V${tp.Y - 6}" class="hit-line"/>`);
    P.push(`<path d="M${x1},${fp.Y} V${y} H${x2} V${tp.Y - 6}" class="cb"/>`);
    P.push(`<path d="M${x2 - 5},${tp.Y - 12} L${x2},${tp.Y - 4} L${x2 + 5},${tp.Y - 12}" class="cb head"/>`);
    P.push(`<text x="${(x1 + x2) / 2}" y="${y - 5}" class="cb-label">↩ ${esc(cb.on)}${manifest && used.length ? ` ×${used.length}` : ""}</text>`);
    P.push(`</g>`);
  });

  // Cars.
  cars.forEach((c) => {
    const visits = manifest?.cars.filter((v) => v.alias === c.alias) ?? [];
    const v = visits[visits.length - 1];
    const st = !manifest ? "design" : !v ? "skipped" : v.status === "failed" && brokenInto(manifest, c.alias) ? "broken" : v.status;
    const { X, Y } = posOf(c);
    const tags = shapeTags(c.tc, c.cleanup).filter((x) => !x.startsWith("⇉"));
    const tip = [
      `${c.alias} · ${c.use}`,
      c.car?.description ?? "",
      c.car ? `system: ${c.car.system} · adapter: ${c.car.adapter}` : "missing from cars/",
      c.tc.group ? `runs in parallel group "${c.tc.group}"` : "",
      c.tc.optional ? "optional: a failure here does not fail the run" : "",
      c.tc.when ? `runs only if ${describeWhen(c.tc.when)}` : "",
      c.cleanup ? "cleanup: runs after the main line, whatever happened" : "",
      v ? `${STATUS_ICON[st]} ${st}${visits.length > 1 ? ` (visit ${visits.length})` : ""}${v.duration_ms !== undefined ? ` · ${(v.duration_ms / 1000).toFixed(1)} s` : ""}` : "",
      v?.skip_reason ?? "",
      v?.error ?? "",
    ].filter(Boolean).join("\n");
    const cls = `car st-${st}${c.tc.optional ? " optional" : ""}${c.cleanup ? " cleanup" : ""}${v?.skip_reason ? " benign" : ""}`;
    P.push(`<g class="${cls}" data-alias="${esc(c.alias)}"><title>${esc(tip)}</title>`);
    P.push(`<rect x="${X}" y="${Y}" width="${CAR_W}" height="${carH}" rx="6" class="body"/>`);
    P.push(`<rect x="${X}" y="${Y}" width="${CAR_W}" height="5" rx="2" style="fill:${systemVar(c.car?.system ?? "", catalog)}"/>`);
    P.push(`<g class="car-icon" transform="translate(${X + 6} ${Y + 9}) scale(0.4375)">${carGroup(c.car?.system ?? "other", manifest ? st : "design", CSS_PALETTE, yardSlots(catalog)[c.car?.system ?? ""] ?? 0, carLook(c.car, c.tc))}</g>`);
    P.push(`<text x="${X + 68}" y="${Y + 22}" class="car-title">${esc(truncate(c.alias, 14))}</text>`);
    P.push(`<text x="${X + CAR_W - 12}" y="${Y + 22}" class="car-status">${manifest ? `${STATUS_ICON[st]} ${st}${visits.length > 1 ? ` ×${visits.length}` : ""}` : ""}</text>`);
    P.push(`<text x="${X + 68}" y="${Y + 37}" class="car-sub">${esc(truncate(`${c.car?.system ?? "?"} · ${c.use}`, 24))}</text>`);
    c.steps.forEach((s, j) => {
      const sr = v?.steps.find((r) => r.id === s.id);
      const sst = !manifest ? "design" : sr?.status ?? (v ? (v.status === "skipped" ? "skipped" : "unreported") : "skipped");
      const y = Y + HEAD_H + j * STEP_H + 14;
      const tipS = `${s.name} (${s.kind})${s.description ? `\n${s.description}` : ""}${sr?.duration_ms !== undefined ? `\n${sr.duration_ms} ms` : ""}${sr?.note ? `\n${sr.note}` : ""}${s.emits.length ? `\nmay signal: ${s.emits.join(", ")}` : ""}`;
      P.push(`<g class="step st-${sst}"><title>${esc(tipS)}</title>`);
      P.push(`<rect x="${X + 6}" y="${y - 14}" width="${CAR_W - 12}" height="${STEP_H - 2}" rx="3" class="step-bg"/>`);
      P.push(`<text x="${X + 14}" y="${y}" class="step-icon">${manifest ? STATUS_ICON[sst] ?? "·" : KIND_ICON[s.kind]}</text>`);
      const room = sr?.duration_ms !== undefined ? 24 : 30;
      P.push(`<text x="${X + 30}" y="${y}" class="step-name">${esc(truncate(s.name, s.emits.length ? room - 2 : room))}${s.emits.length ? " ↩" : ""}</text>`);
      if (sr?.duration_ms !== undefined) P.push(`<text x="${X + CAR_W - 12}" y="${y}" class="step-ms">${fmtMs(sr.duration_ms)}</text>`);
      P.push(`</g>`);
    });
    // Shape tags along the bottom: optional, the condition, cleanup; or why it was skipped.
    const chips = v?.skip_reason ? [`– ${v.skip_reason}`] : tags;
    let cx = X + 8;
    for (const ch of chips) {
      const label = truncate(ch, Math.max(8, Math.floor((X + CAR_W - 8 - cx) / 6.2) - 2));
      const w = Math.min(label.length * 6.2 + 12, X + CAR_W - 8 - cx);
      if (w < 30) break;
      const kind = ch.startsWith("if ") ? "when" : ch === "optional" ? "optional" : ch === "cleanup" ? "cleanup" : "skip";
      P.push(`<g class="tag tag-${kind}"><rect x="${cx}" y="${Y + carH - TAG_H - 2}" width="${w}" height="18" rx="9"/><text x="${cx + w / 2}" y="${Y + carH - TAG_H + 11}">${esc(label)}</text></g>`);
      cx += w + 6;
    }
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
  const placed = place(train, catalog);
  const shaped = placed.filter((c) => shapeTags(c.tc, c.cleanup).length);
  if (shaped.length) {
    L.push("## Shape", "", "| car | runs |", "|---|---|");
    for (const c of shaped) {
      const how = [
        c.tc.group ? `in parallel with ${placed.filter((o) => o.tc.group === c.tc.group && o.alias !== c.alias && !o.cleanup).map((o) => o.alias).join(", ")} (group \`${c.tc.group}\`)` : "",
        c.tc.optional ? "optional: its failure does not fail the run" : "",
        c.tc.when ? `only if \`${describeWhen(c.tc.when)}\`` : "",
        c.cleanup ? "after the main line, always (cleanup)" : "",
      ].filter(Boolean).join("; ");
      L.push(`| ${c.alias} | ${how} |`);
    }
    L.push("");
  }
  L.push("## Handoffs", "", "| from | to | carries | wait | expectations | on break |", "|---|---|---|---|---|---|");
  for (const tc of placed.filter((c) => c.col > 0).map((c) => c.tc)) {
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
  for (const tc of [...train.cars, ...train.finally]) {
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
