/**
 * The Switchyard rolling stock: one flat, two-tone side view per thing in a
 * train, drawn from code so the dashboard, the docs and the exported files are
 * always the same drawing.
 *
 *   car(system)        the car a step runs in. The system's CATEGORY (systems.ts)
 *                      picks the shape and the glyph; the system's colour slot
 *                      in the yard picks the panel colour:
 *                        web          boxcar       (browser glyph)
 *                        email        mail car     (envelope)
 *                        messaging    coach        (speech bubble)
 *                        storage      tank car     (bucket)
 *                        crm          hopper       (cloud)
 *                        work         gondola      (ticket)
 *                        docs         reefer       (page)
 *                        payments     armoured car (card)
 *                        identity     well car     (key)
 *                        logs, other  flatcar      (pulse, crate)
 *   locomotive(kind)   the trigger, at the head, each its own engine: schedule
 *                      (road diesel), ci (electric), cli (switcher), mcp (streamliner)
 *   caboose(status)    the result, at the tail: a plaque and a marker lamp
 *   coupler(state)     a handoff: held, waiting, broken, skipped, design
 *   points()           the switch a callback throws back down the line
 *   logo*()            the mark, the lockups, the favicon
 *
 * Rules the drawings keep:
 * - Bodies are steel grey. The system colour is only ever a door, band or
 *   panel, so a car can never be read as a status (AWS orange next to "broken"
 *   orange was the risk).
 * - Status is a badge in the corner with an icon in it, never colour alone.
 *   Skipped cars fade and dash their outline.
 * - Every drawing has a 128 x 72 box, rail at y 66, couplers at both ends, so
 *   any two drawn side by side couple up.
 * - A palette decides every colour. `CSS_PALETTE` gives var() references for
 *   the dashboard (which then follows light / dark); `LIGHT` and `DARK` give
 *   hex for exported files.
 */

import { CATEGORIES, FIXED_SLOTS, categoryOf, systemName } from "./systems.js";

export type Status = "passed" | "failed" | "broken" | "error" | "skipped" | "running" | "design" | "unreported" | "pending" | "queued";
export type TriggerKind = "schedule" | "ci" | "cli" | "mcp";
export type CouplerState = "held" | "waiting" | "broken" | "skipped" | "design";

export interface Palette {
  body: string;
  shade: string;
  line: string;
  dark: string;
  glass: string;
  wheel: string;
  rail: string;
  surface: string;
  ink: string;
  lamp: string;
  accent: string;
  onAccent: string;
  system: Record<string, string>;
  /** Colour slots: [neutral, 1..6], the dataviz categorical order without green and red. */
  series: string[];
  status: Record<string, string>;
}

export const LIGHT: Palette = {
  body: "#e6e9ef",
  shade: "#c9ced8",
  line: "#4a5160",
  dark: "#2b2f38",
  glass: "#bcd7f5",
  wheel: "#3a3f4a",
  rail: "#9aa1ad",
  surface: "#ffffff",
  ink: "#191919",
  lamp: "#ffd76a",
  accent: "#6d3fd8",
  onAccent: "#ffffff",
  system: { web: "#257de0", aws: "#f47230", salesforce: "#00b894", other: "#6a4ce2" },
  series: ["#6f7787", "#257de0", "#f47230", "#00b894", "#6a4ce2", "#f2a600", "#ee7fac"],
  status: { passed: "#0aac23", broken: "#f18a59", failed: "#dc3c3d", error: "#8a1f20", skipped: "#9c9c9c", running: "#257de0", design: "#6d3fd8" },
};

export const DARK: Palette = {
  body: "#3a3f4a",
  shade: "#2a2e37",
  line: "#9aa3b2",
  dark: "#5d6470",
  glass: "#5e7fa8",
  wheel: "#4a505b",
  rail: "#5a606b",
  surface: "#191919",
  ink: "#efefef",
  lamp: "#ffd76a",
  accent: "#a98bf5",
  onAccent: "#14101f",
  system: { web: "#338ced", aws: "#e76624", salesforce: "#00a888", other: "#9887ef" },
  series: ["#7d8492", "#338ced", "#e76624", "#00a888", "#9887ef", "#d28e05", "#e24d8b"],
  status: { passed: "#0aac23", broken: "#f18a59", failed: "#dc3c3d", error: "#b8393a", skipped: "#6b6b6b", running: "#338ced", design: "#a98bf5" },
};

/** The dashboard's palette: CSS variables, defined for light and dark in dashboard.css. */
export const CSS_PALETTE: Palette = {
  body: "var(--g-body)",
  shade: "var(--g-shade)",
  line: "var(--g-line)",
  dark: "var(--g-dark)",
  glass: "var(--g-glass)",
  wheel: "var(--g-wheel)",
  rail: "var(--g-rail)",
  surface: "var(--surface-1)",
  ink: "var(--text-primary)",
  lamp: "#ffd76a",
  accent: "var(--accent)",
  onAccent: "var(--g-on-accent)",
  system: { web: "var(--series-1)", aws: "var(--series-2)", salesforce: "var(--series-3)", other: "var(--series-4)" },
  series: [0, 1, 2, 3, 4, 5, 6].map((i) => `var(--series-${i})`),
  status: { passed: "var(--good)", broken: "var(--serious)", failed: "var(--critical)", error: "var(--g-error)", skipped: "var(--neutral)", running: "var(--series-1)", design: "var(--accent)" },
};

/** @deprecated read CATEGORIES in systems.ts; kept for older callers. */
export const SYSTEM_CAR: Record<string, { car: string; name: string; glyph: string }> = {
  web: { car: "Boxcar", name: "Web", glyph: "browser window" },
  aws: { car: "Tank car", name: "AWS", glyph: "bucket" },
  salesforce: { car: "Hopper", name: "Salesforce", glyph: "cloud" },
  other: { car: "Flatcar", name: "Other (http, module)", glyph: "crate" },
};

// ── primitives ─────────────────────────────────────────────────────────────

const f = (c: string) => `fill:${c}`;
const s = (c: string, w = 1.5) => `stroke:${c};stroke-width:${w}`;
const fs = (fill: string, stroke: string, w = 1.5) => `style="${f(fill)};${s(stroke, w)};stroke-linejoin:round"`;
const fo = (fill: string) => `style="${f(fill)}"`;
const so = (stroke: string, w = 1.5, extra = "") => `style="fill:none;${s(stroke, w)};stroke-linecap:round;stroke-linejoin:round${extra ? ";" + extra : ""}"`;

function statusOf(p: Palette, st: string): string {
  const k = st === "unreported" || st === "pending" || st === "queued" ? "skipped" : st;
  return p.status[k] ?? p.status.skipped;
}

/** The panel colour: the system's slot in this yard (FIXED_SLOTS, then order of appearance), 0 = neutral. */
function sysColour(p: Palette, system: string, slot?: number): string {
  const k = slot ?? FIXED_SLOTS[system] ?? 4;
  return p.series?.[k] ?? p.system[system] ?? p.system.other;
}

/** Two trucks of two wheels, the frame, couplers at both ends and the rail. */
function chassis(p: Palette, opts: { wheels?: number[]; frameY?: number; couplers?: "both" | "left" | "right" } = {}): string {
  const wheels = opts.wheels ?? [17, 31, 97, 111];
  const y = opts.frameY ?? 50;
  const c = opts.couplers ?? "both";
  const out: string[] = [];
  out.push(`<rect x="2" y="65" width="124" height="2.5" rx="1" ${fo(p.rail)}/>`);
  for (const pair of [wheels.slice(0, 2), wheels.slice(2)]) {
    if (!pair.length) continue;
    const mid = (pair[0] + pair[pair.length - 1]) / 2;
    out.push(`<rect x="${pair[0] - 4}" y="${y + 5}" width="${pair[pair.length - 1] - pair[0] + 8}" height="4" rx="1.5" ${fo(p.dark)}/>`);
    out.push(`<rect x="${mid - 3}" y="${y + 3}" width="6" height="4" ${fo(p.dark)}/>`);
  }
  for (const w of wheels) {
    out.push(`<circle cx="${w}" cy="59" r="6" ${fs(p.wheel, p.surface, 1)}/>`);
    out.push(`<circle cx="${w}" cy="59" r="1.8" ${fo(p.shade)}/>`);
  }
  out.push(`<rect x="6" y="${y}" width="116" height="5" rx="1" ${fo(p.dark)}/>`);
  if (c !== "right") out.push(`<path d="M6 ${y + 1.5} H1.5 V${y + 4.5} H6" ${fo(p.dark)}/><rect x="0.5" y="${y}" width="2.5" height="6" rx="1" ${fo(p.dark)}/>`);
  if (c !== "left") out.push(`<path d="M122 ${y + 1.5} H126.5 V${y + 4.5} H122" ${fo(p.dark)}/><rect x="125" y="${y}" width="2.5" height="6" rx="1" ${fo(p.dark)}/>`);
  return out.join("");
}

/** The status badge: a ringed circle with an icon. Nothing for "design". */
export function badge(p: Palette, st: string, cx = 115, cy = 11, r = 9): string {
  if (st === "design") return "";
  const col = statusOf(p, st);
  const k = r / 9;
  const t = (x: number, y: number) => `${(cx + x * k).toFixed(2)} ${(cy + y * k).toFixed(2)}`;
  let icon = "";
  switch (st) {
    case "passed":
      icon = `<path d="M${t(-4, 0)} L${t(-1.2, 3)} L${t(4.2, -3.2)}" ${so("#fff", 2.2 * k)}/>`;
      break;
    case "broken":
      icon = `<path d="M${t(0, -4.6)} L${t(0, 1)}" ${so("#fff", 2.4 * k)}/><circle cx="${cx}" cy="${cy + 4.2 * k}" r="${1.4 * k}" fill="#fff"/>`;
      break;
    case "failed":
    case "error":
      icon = `<path d="M${t(-3.4, -3.4)} L${t(3.4, 3.4)} M${t(3.4, -3.4)} L${t(-3.4, 3.4)}" ${so("#fff", 2.2 * k)}/>`;
      break;
    case "running":
      icon = `<circle cx="${cx}" cy="${cy}" r="${3 * k}" fill="#fff"/>`;
      break;
    default:
      icon = `<path d="M${t(-3.6, 0)} L${t(3.6, 0)}" ${so("#fff", 2.2 * k)}/>`;
  }
  const ring = `<circle cx="${cx}" cy="${cy}" r="${r + 2 * k}" ${fo(p.surface)}/>`;
  const disc = st === "error" ? `<rect x="${cx - r}" y="${cy - r}" width="${2 * r}" height="${2 * r}" rx="${3 * k}" transform="rotate(45 ${cx} ${cy})" ${fo(col)}/>` : `<circle cx="${cx}" cy="${cy}" r="${r}" ${fo(col)}/>`;
  return `<g class="g-badge">${ring}${disc}${icon}</g>`;
}

function faded(st: string, inner: string, p: Palette): string {
  if (st !== "skipped" && st !== "unreported" && st !== "pending" && st !== "queued") return inner;
  return `<g opacity=".5">${inner}</g>`;
}

// ── glyphs (white on a coloured panel) ────────────────────────────────────

function glyph(kind: string, cx: number, cy: number, c: string): string {
  switch (kind) {
    case "browser window":
    case "web": // browser window
      return `<rect x="${cx - 10}" y="${cy - 7.5}" width="20" height="15" rx="2" ${so(c, 1.6)}/><path d="M${cx - 10} ${cy - 3} H${cx + 10}" ${so(c, 1.6)}/><circle cx="${cx - 7}" cy="${cy - 5.3}" r=".9" fill="${c}"/><circle cx="${cx - 4.4}" cy="${cy - 5.3}" r=".9" fill="${c}"/><path d="M${cx - 6} ${cy + 1} H${cx + 2} M${cx - 6} ${cy + 4} H${cx + 5}" ${so(c, 1.4)}/>`;
    case "bucket":
    case "aws": // bucket / cylinder
      return `<ellipse cx="${cx}" cy="${cy - 5}" rx="8" ry="2.6" ${so(c, 1.6)}/><path d="M${cx - 8} ${cy - 5} L${cx - 6} ${cy + 6} Q${cx} ${cy + 8.5} ${cx + 6} ${cy + 6} L${cx + 8} ${cy - 5}" ${so(c, 1.6)}/>`;
    case "cloud":
    case "salesforce": // cloud
      return `<path d="M${cx - 7} ${cy + 5} H${cx + 7.5} A4.2 4.2 0 0 0 ${cx + 7} ${cy - 3.3} A5.4 5.4 0 0 0 ${cx - 2.6} ${cy - 4.2} A4 4 0 0 0 ${cx - 7.5} ${cy - 0.6} A3 3 0 0 0 ${cx - 7} ${cy + 5} Z" ${so(c, 1.6)}/>`;
    case "envelope":
      return `<rect x="${cx - 9.5}" y="${cy - 6.5}" width="19" height="13" rx="1.6" ${so(c, 1.6)}/><path d="M${cx - 9} ${cy - 5.6} L${cx} ${cy + 1} L${cx + 9} ${cy - 5.6}" ${so(c, 1.6)}/>`;
    case "speech bubble":
      return `<path d="M${cx - 9} ${cy - 7} H${cx + 9} Q${cx + 10} ${cy - 7} ${cx + 10} ${cy - 6} V${cy + 2} Q${cx + 10} ${cy + 3} ${cx + 9} ${cy + 3} H${cx - 1} L${cx - 6} ${cy + 7.5} V${cy + 3} H${cx - 9} Q${cx - 10} ${cy + 3} ${cx - 10} ${cy + 2} V${cy - 6} Q${cx - 10} ${cy - 7} ${cx - 9} ${cy - 7} Z" ${so(c, 1.6)}/><circle cx="${cx - 4.5}" cy="${cy - 2}" r="1.1" fill="${c}"/><circle cx="${cx}" cy="${cy - 2}" r="1.1" fill="${c}"/><circle cx="${cx + 4.5}" cy="${cy - 2}" r="1.1" fill="${c}"/>`;
    case "ticket":
      return `<path d="M${cx - 10} ${cy - 6} H${cx + 10} V${cy - 2.2} A2.2 2.2 0 0 0 ${cx + 10} ${cy + 2.2} V${cy + 6} H${cx - 10} V${cy + 2.2} A2.2 2.2 0 0 0 ${cx - 10} ${cy - 2.2} Z" ${so(c, 1.6)}/><path d="M${cx + 3} ${cy - 6} V${cy + 6}" ${so(c, 1.3, "stroke-dasharray:1.6 1.8")}/><path d="M${cx - 6.5} ${cy - 1.5} H${cx} M${cx - 6.5} ${cy + 1.8} H${cx - 2}" ${so(c, 1.3)}/>`;
    case "page":
      return `<path d="M${cx - 6.5} ${cy - 8} H${cx + 2.5} L${cx + 6.5} ${cy - 4} V${cy + 8} H${cx - 6.5} Z M${cx + 2.5} ${cy - 8} V${cy - 4} H${cx + 6.5}" ${so(c, 1.6)}/><path d="M${cx - 3.5} ${cy - 0.5} H${cx + 3.5} M${cx - 3.5} ${cy + 3} H${cx + 3.5}" ${so(c, 1.3)}/>`;
    case "card":
      return `<rect x="${cx - 10}" y="${cy - 6.5}" width="20" height="13" rx="2" ${so(c, 1.6)}/><path d="M${cx - 10} ${cy - 2.5} H${cx + 10}" ${so(c, 2.4)}/><path d="M${cx - 6.5} ${cy + 3} H${cx - 2}" ${so(c, 1.4)}/>`;
    case "key":
      return `<circle cx="${cx - 4.5}" cy="${cy}" r="4.2" ${so(c, 1.6)}/><path d="M${cx - 0.3} ${cy} H${cx + 9} M${cx + 5.5} ${cy} V${cy + 3.5} M${cx + 8.5} ${cy} V${cy + 2.5}" ${so(c, 1.6)}/>`;
    case "pulse":
      return `<path d="M${cx - 10} ${cy + 1} H${cx - 5} L${cx - 2.5} ${cy - 6} L${cx + 1} ${cy + 6} L${cx + 3.5} ${cy - 2} L${cx + 5} ${cy + 1} H${cx + 10}" ${so(c, 1.7)}/>`;
    case "schedule":
      return `<circle cx="${cx}" cy="${cy}" r="7" ${so(c, 1.7)}/><path d="M${cx} ${cy - 4} V${cy} L${cx + 3} ${cy + 2}" ${so(c, 1.7)}/>`;
    case "ci": // branch
      return `<circle cx="${cx - 4}" cy="${cy - 5.5}" r="2" ${so(c, 1.6)}/><circle cx="${cx - 4}" cy="${cy + 5.5}" r="2" ${so(c, 1.6)}/><circle cx="${cx + 5}" cy="${cy - 2.5}" r="2" ${so(c, 1.6)}/><path d="M${cx - 4} ${cy - 3.5} V${cy + 3.5} M${cx + 5} ${cy - 0.5} Q${cx + 5} ${cy + 3} ${cx - 3} ${cy + 4}" ${so(c, 1.6)}/>`;
    case "cli": // terminal
      return `<path d="M${cx - 8} ${cy - 4.5} L${cx - 3} ${cy} L${cx - 8} ${cy + 4.5} M${cx - 1} ${cy + 5} H${cx + 8}" ${so(c, 1.9)}/>`;
    case "mcp": // chat bubble with a spark
      return `<path d="M${cx - 9} ${cy - 6} H${cx + 9} V${cy + 4} H${cx - 2} L${cx - 6} ${cy + 8} V${cy + 4} H${cx - 9} Z" ${so(c, 1.6)}/><path d="M${cx - 4} ${cy - 1} H${cx + 4}" ${so(c, 1.6)}/>`;
    default: // crate
      return `<path d="M${cx - 9} ${cy - 7} L${cx + 9} ${cy + 7} M${cx + 9} ${cy - 7} L${cx - 9} ${cy + 7}" ${so(c, 1.5)}/>`;
  }
}

// ── cars ───────────────────────────────────────────────────────────────────

function boxcar(p: Palette, sys: string, slot?: number, g = "web"): string {
  const c = sysColour(p, sys, slot);
  const ribs = [14, 22, 30, 38, 90, 98, 106, 114].map((x) => `<path d="M${x} 16 V48" ${so(p.shade, 1.2)}/>`).join("");
  return [
    `<rect x="8" y="14" width="112" height="36" rx="2" ${fs(p.body, p.line)}/>`,
    ribs,
    `<rect x="5" y="10.5" width="118" height="4.5" rx="1.5" ${fs(p.shade, p.line, 1.2)}/>`,
    `<path d="M42 17 H86" ${so(p.line, 1.4)}/>`,
    `<rect x="44" y="18" width="40" height="30" rx="1.5" ${fs(c, p.line, 1.2)}/>`,
    `<path d="M64 18 V48" ${so("#ffffff", 0.9, "opacity:.35")}/>`,
    glyph(g, 64, 33, "#fff"),
  ].join("");
}

function tankcar(p: Palette, sys: string, slot?: number, g = "aws"): string {
  const c = sysColour(p, sys, slot);
  return [
    `<path d="M24 50 L28 42 H40 L44 50 M84 50 L88 42 H100 L104 50" ${fs(p.shade, p.line, 1.2)}/>`,
    `<rect x="58" y="11" width="12" height="9" rx="2" ${fs(p.shade, p.line, 1.2)}/>`,
    `<rect x="55" y="9" width="18" height="3" rx="1" ${fo(p.line)}/>`,
    `<rect x="9" y="18" width="110" height="28" rx="14" ${fs(p.body, p.line)}/>`,
    `<path d="M22 22 H106" ${so("#ffffff", 1.4, "opacity:.55")}/>`,
    `<rect x="46" y="18" width="36" height="28" ${fs(c, p.line, 1.2)}/>`,
    `<path d="M30 18 V46 M98 18 V46" ${so(p.shade, 1.2)}/>`,
    glyph(g, 64, 32, "#fff"),
  ].join("");
}

function hopper(p: Palette, sys: string, slot?: number, g = "salesforce"): string {
  const c = sysColour(p, sys, slot);
  return [
    `<path d="M8 15 H120 V38 L106 50 H88 L80 40 H48 L40 50 H22 L8 38 Z" ${fs(p.body, p.line)}/>`,
    `<path d="M8 15 H120" ${so(p.line, 2.4)}/>`,
    `<path d="M20 17 V38 M32 17 V38 M96 17 V38 M108 17 V38" ${so(p.shade, 1.2)}/>`,
    `<path d="M24 48 L30 42 H36 M92 42 H98 L104 48" ${so(p.line, 1.2)}/>`,
    `<rect x="44" y="18" width="40" height="22" rx="1.5" ${fs(c, p.line, 1.2)}/>`,
    glyph(g, 64, 29, "#fff"),
  ].join("");
}

function flatcar(p: Palette, sys: string, slot?: number, g = "crate"): string {
  const c = sysColour(p, sys, slot);
  const face =
    g === "crate"
      ? `<path d="M40 26 H88 M40 38 H88" ${so("#ffffff", 1, "opacity:.45")}/><path d="M44 22 L84 42 M84 22 L44 42" ${so("#ffffff", 1.5, "opacity:.9")}/>`
      : `<path d="M40 26 H88" ${so("#ffffff", 1, "opacity:.35")}/>${glyph(g, 64, 33, "#fff")}`;
  return [
    `<rect x="6" y="44" width="116" height="6" rx="1" ${fs(p.body, p.line)}/>`,
    `<path d="M12 44 V32 M116 44 V32" ${so(p.line, 2)}/>`,
    `<rect x="40" y="20" width="48" height="24" rx="1.5" ${fs(c, p.line, 1.2)}/>`,
    face,
    `<path d="M34 44 L40 20 M94 44 L88 20" ${so(p.line, 1, "stroke-dasharray:2 2")}/>`,
  ].join("");
}

/** The mail car (email, messaging): a round-roofed railway post office car with a catcher arm. */
function mailcar(p: Palette, sys: string, slot?: number, g = "envelope"): string {
  const c = sysColour(p, sys, slot);
  return [
    `<path d="M8 48 V20 Q8 14 16 13 Q64 8 112 13 Q120 14 120 20 V48 Z" ${fs(p.body, p.line)}/>`,
    `<path d="M14 16.5 Q64 12 114 16.5" ${so("#ffffff", 1.3, "opacity:.5")}/>`,
    `<rect x="14" y="22" width="9" height="8" rx="1.5" ${fs(p.glass, p.line, 1.1)}/><rect x="27" y="22" width="9" height="8" rx="1.5" ${fs(p.glass, p.line, 1.1)}/>`,
    `<rect x="92" y="22" width="9" height="8" rx="1.5" ${fs(p.glass, p.line, 1.1)}/><rect x="105" y="22" width="9" height="8" rx="1.5" ${fs(p.glass, p.line, 1.1)}/>`,
    `<path d="M14 36 H36 M92 36 H114" ${so(p.shade, 1.2)}/>`,
    `<rect x="44" y="19" width="40" height="27" rx="1.5" ${fs(c, p.line, 1.2)}/>`,
    `<path d="M41 22 V44" ${so(p.line, 1.6)}/><path d="M41 26 L36 22 M41 40 L36 44" ${so(p.line, 1.4)}/>`,
    glyph(g, 64, 32.5, "#fff"),
  ].join("");
}

/** The coach (messaging): a passenger car, a row of windows either side of the panel, a clerestory roof. */
function coach(p: Palette, sys: string, slot?: number, g = "speech bubble"): string {
  const c = sysColour(p, sys, slot);
  const win = (x: number) => `<rect x="${x}" y="21" width="7" height="10" rx="1.5" ${fs(p.glass, p.line, 1)}/>`;
  return [
    `<rect x="7" y="16" width="114" height="33" rx="4" ${fs(p.body, p.line)}/>`,
    `<path d="M9 16 Q64 9 119 16" ${fs(p.shade, p.line, 1.2)}/>`,
    `<rect x="40" y="9.5" width="48" height="4" rx="1.5" ${fs(p.shade, p.line, 1.1)}/>`,
    [12, 21, 30, 91, 100, 109].map(win).join(""),
    `<path d="M10 36 H38 M90 36 H118" ${so(p.shade, 2)}/>`,
    `<rect x="44" y="19" width="40" height="27" rx="1.5" ${fs(c, p.line, 1.2)}/>`,
    glyph(g, 64, 32.5, "#fff"),
  ].join("");
}

/** The gondola (work tracking): an open car, low ribbed walls, the load showing over the top. */
function gondola(p: Palette, sys: string, slot?: number, g = "ticket"): string {
  const c = sysColour(p, sys, slot);
  const ribs = [14, 22, 30, 38, 90, 98, 106, 114].map((x) => `<path d="M${x} 27 V48" ${so(p.shade, 1.2)}/>`).join("");
  return [
    `<path d="M16 26 L22 18 H34 L38 26 M90 26 L96 20 H106 L112 26" ${fs(p.shade, p.line, 1.1)}/>`,
    `<rect x="8" y="25" width="112" height="25" rx="1.5" ${fs(p.body, p.line)}/>`,
    `<path d="M8 25.5 H120" ${so(p.line, 2.4)}/>`,
    ribs,
    `<rect x="44" y="21" width="40" height="26" rx="1.5" ${fs(c, p.line, 1.2)}/>`,
    glyph(g, 64, 34, "#fff"),
  ].join("");
}

/** The reefer (docs and e-signature): an insulated car, roof ice hatches, a plug door on heavy hinges. */
function reefer(p: Palette, sys: string, slot?: number, g = "page"): string {
  const c = sysColour(p, sys, slot);
  return [
    `<rect x="8" y="14" width="112" height="36" rx="5" ${fs(p.body, p.line)}/>`,
    `<rect x="14" y="9.5" width="12" height="5" rx="1.2" ${fs(p.shade, p.line, 1.1)}/><rect x="102" y="9.5" width="12" height="5" rx="1.2" ${fs(p.shade, p.line, 1.1)}/>`,
    `<path d="M10 19 H120 M10 45 H120" ${so(p.shade, 1.4)}/>`,
    `<rect x="14" y="24" width="18" height="14" rx="1.5" ${fs(p.shade, p.line, 1.1)}/>`,
    `<path d="M17 28 H29 M17 31 H29 M17 34 H29" ${so(p.line, 1)}/>`,
    `<rect x="44" y="18" width="40" height="30" rx="3" ${fs(c, p.line, 1.4)}/>`,
    `<rect x="41" y="22" width="4" height="5" rx="1" ${fo(p.line)}/><rect x="41" y="39" width="4" height="5" rx="1" ${fo(p.line)}/>`,
    `<rect x="83" y="22" width="4" height="5" rx="1" ${fo(p.line)}/><rect x="83" y="39" width="4" height="5" rx="1" ${fo(p.line)}/>`,
    `<path d="M96 24 V42 M104 24 V42" ${so(p.line, 1.3)}/>`,
    glyph(g, 64, 33, "#fff"),
  ].join("");
}

/** The armoured car (payments): riveted plate, barred slot windows, a vault door with a wheel lock. */
function armoured(p: Palette, sys: string, slot?: number, g = "card"): string {
  const c = sysColour(p, sys, slot);
  const rivets = [12, 20, 28, 36, 92, 100, 108, 116].flatMap((x) => [`<circle cx="${x}" cy="17.5" r=".9" ${fo(p.line)}/>`, `<circle cx="${x}" cy="46.5" r=".9" ${fo(p.line)}/>`]).join("");
  const slotWin = (x: number) => `<rect x="${x}" y="24" width="12" height="5" rx="1" ${fs(p.dark, p.line, 1)}/><path d="M${x + 4} 24 V29 M${x + 8} 24 V29" ${so(p.shade, 0.9)}/>`;
  return [
    `<path d="M8 50 V18 L14 12 H114 L120 18 V50 Z" ${fs(p.body, p.line)}/>`,
    `<path d="M14 12 H114" ${so(p.line, 2.2)}/>`,
    rivets,
    slotWin(16), slotWin(98),
    `<path d="M12 36 H38 M90 36 H116" ${so(p.shade, 1.6)}/>`,
    `<rect x="44" y="17" width="40" height="31" rx="1.5" ${fs(c, p.line, 1.6)}/>`,
    `<rect x="47" y="20" width="34" height="25" rx="1" ${so("#ffffff", 0.9, "opacity:.4")}/>`,
    `<circle cx="90" cy="41" r="3" ${so(p.line, 1.3)}/><path d="M87 41 H93 M90 38 V44" ${so(p.line, 1)}/>`,
    glyph(g, 64, 32.5, "#fff"),
  ].join("");
}

/** The well car (identity): a shipping container riding low between two raised end platforms. */
function wellcar(p: Palette, sys: string, slot?: number, g = "key"): string {
  const c = sysColour(p, sys, slot);
  const corr = [30, 36, 92, 98].map((x) => `<path d="M${x} 17 V47" ${so(p.shade, 1.1)}/>`).join("");
  return [
    `<rect x="24" y="13" width="80" height="37" rx="1.5" ${fs(p.body, p.line)}/>`,
    corr,
    `<path d="M24 16 H104 M24 47 H104" ${so(p.line, 1)}/>`,
    `<rect x="44" y="19" width="40" height="26" rx="1.5" ${fs(c, p.line, 1.2)}/>`,
    glyph(g, 64, 32, "#fff"),
    `<path d="M6 36 H22 V50 H6 Z M106 36 H122 V50 H106 Z" ${fs(p.shade, p.line, 1.2)}/>`,
    `<path d="M10 40 L18 46 M18 40 L10 46 M110 40 L118 46 M118 40 L110 46" ${so(p.line, 1)}/>`,
  ].join("");
}

/** @deprecated use categoryOf (systems.ts). */
export function carKind(system: string): "web" | "aws" | "salesforce" | "other" {
  return system === "web" || system === "aws" || system === "salesforce" ? system : "other";
}

/** System glyphs that differ from their category's (AWS keeps the bucket, Salesforce the cloud). */
function glyphOf(system: string): string {
  const cat = CATEGORIES[categoryOf(system)];
  return system === "salesforce" ? "cloud" : cat.glyph;
}

/** The car for a system, in a status, as an SVG group in a 128 x 72 box. `slot` is the system's colour slot in the yard. */
export function carGroup(system: string, status: Status | string = "design", p: Palette = LIGHT, slot?: number): string {
  const shape = CATEGORIES[categoryOf(system)].car;
  const g = glyphOf(system);
  const draw: Record<string, (p: Palette, sys: string, slot?: number, g?: string) => string> = { boxcar, mailcar, tankcar, hopper, flatcar, coach, gondola, reefer, armoured, wellcar };
  const body = (draw[shape] ?? flatcar)(p, system, slot, g);
  const dashed = status === "skipped" ? `<rect x="3" y="5" width="122" height="57" rx="6" ${so(p.line, 1.2, "stroke-dasharray:4 3;opacity:.7")}/>` : "";
  return faded(status, chassis(p) + body, p) + dashed + badge(p, status);
}

// ── locomotive (trigger) ───────────────────────────────────────────────────

export const TRIGGERS: Record<TriggerKind, string> = {
  schedule: "Schedule: the yard's clock started it",
  ci: "CI: a pipeline started it",
  cli: "CLI: someone ran it by hand",
  mcp: "MCP: an AI agent requested it",
};

/**
 * The locomotive, nose to the left, with the trigger's glyph on its side panel.
 * Each trigger has its own engine, so the head of a train says how it started:
 *   schedule  a road diesel: long hood, cab at the rear
 *   ci        an electric box-cab with a pantograph on the wire
 *   cli       a yard switcher: low hood, tall cab, by hand
 *   mcp       a streamliner with a raked nose
 */
export const LOCOMOTIVES: Record<TriggerKind, string> = {
  schedule: "Road diesel",
  ci: "Electric (pantograph)",
  cli: "Yard switcher",
  mcp: "Streamliner",
};

export function locomotiveGroup(trigger: TriggerKind | string = "schedule", status: Status | string = "design", p: Palette = LIGHT): string {
  const g = glyph(trigger, 50, 36, p.onAccent);
  const lamp = (x: number, y: number) => `<circle cx="${x}" cy="${y}" r="3.6" ${fs(p.lamp, p.line, 1.2)}/><path d="M${x - 5} ${y} H${x - 11}" ${so(p.lamp, 2, "opacity:.6")}/>`;
  let body: string[];
  switch (trigger) {
    case "ci":
      body = [
        chassis(p, { wheels: [18, 32, 96, 110], couplers: "right" }),
        `<path d="M44 12 L56 2 L68 12 M50 7 H62" ${so(p.line, 1.4)}/><path d="M48 2 H64" ${so(p.dark, 2)}/>`,
        `<rect x="42" y="12" width="28" height="3" rx="1" ${fs(p.shade, p.line, 1.1)}/>`,
        `<path d="M8 50 V22 Q8 15 15 15 H113 Q120 15 120 22 V50 Z" ${fs(p.body, p.line)}/>`,
        `<rect x="12" y="20" width="14" height="10" rx="1.5" ${fs(p.glass, p.line, 1.1)}/><rect x="102" y="20" width="14" height="10" rx="1.5" ${fs(p.glass, p.line, 1.1)}/>`,
        `<path d="M78 20 V46 M84 20 V46 M90 20 V46" ${so(p.shade, 1.2)}/>`,
        `<rect x="26" y="26" width="48" height="20" rx="2" ${fs(p.accent, p.line, 1.2)}/>`,
        glyph(trigger, 50, 36, p.onAccent),
        lamp(10, 38),
      ];
      break;
    case "cli":
      body = [
        chassis(p, { wheels: [24, 40, 88, 104], couplers: "right" }),
        `<path d="M2 50 L8 44 H14 V50 Z" ${fs(p.dark, p.dark, 1)}/>`,
        `<rect x="10" y="28" width="70" height="22" rx="3" ${fs(p.body, p.line)}/>`,
        `<rect x="22" y="22" width="6" height="7" rx="1" ${fs(p.shade, p.line, 1.1)}/>`,
        `<path d="M12 33 H78" ${so(p.shade, 1.2)}/>`,
        `<rect x="80" y="10" width="40" height="40" rx="2" ${fs(p.body, p.line)}/>`,
        `<rect x="78" y="7" width="44" height="4.5" rx="1.5" ${fs(p.shade, p.line, 1.2)}/>`,
        `<rect x="85" y="15" width="12" height="13" rx="1.5" ${fs(p.glass, p.line, 1.1)}/><rect x="101" y="15" width="12" height="13" rx="1.5" ${fs(p.glass, p.line, 1.1)}/>`,
        `<path d="M3 48 L9 40 M3 44 L7 39" ${so(p.lamp, 1.4)}/>`,
        `<rect x="28" y="34" width="44" height="14" rx="2" ${fs(p.accent, p.line, 1.2)}/>`,
        glyph(trigger, 50, 41, p.onAccent),
        lamp(12, 40),
      ];
      break;
    case "mcp":
      body = [
        chassis(p, { wheels: [26, 40, 96, 110], couplers: "right" }),
        `<path d="M4 50 Q4 30 22 20 Q34 13 52 13 H116 Q120 13 120 17 V50 Z" ${fs(p.body, p.line)}/>`,
        `<path d="M14 32 Q24 20 40 18 H48 V26 H22 Z" ${fs(p.glass, p.line, 1.1)}/>`,
        `<path d="M6 44 H120 M10 40 H120" ${so(p.accent, 1.6)}/>`,
        `<path d="M58 17 H114" ${so("#ffffff", 1.3, "opacity:.5")}/>`,
        `<path d="M90 20 V36 M95 20 V36" ${so(p.shade, 1.2)}/>`,
        `<rect x="56" y="22" width="30" height="16" rx="2" ${fs(p.accent, p.line, 1.2)}/>`,
        glyph(trigger, 71, 30, p.onAccent),
        lamp(9, 36),
      ];
      break;
    default:
      body = [
        chassis(p, { wheels: [20, 34, 96, 110], couplers: "right" }),
        `<path d="M2 50 L8 42 H14 V50 Z" ${fs(p.dark, p.dark, 1)}/>`,
        `<path d="M5 46 H11 M4 48.5 H12" ${so(p.shade, 0.9)}/>`,
        `<rect x="10" y="22" width="76" height="28" rx="3" ${fs(p.body, p.line)}/>`,
        `<rect x="36" y="16" width="7" height="7" rx="1" ${fs(p.shade, p.line, 1.2)}/>`,
        `<rect x="84" y="8" width="36" height="42" rx="2" ${fs(p.body, p.line)}/>`,
        `<rect x="82" y="5.5" width="40" height="4.5" rx="1.5" ${fs(p.shade, p.line, 1.2)}/>`,
        `<rect x="90" y="14" width="24" height="13" rx="1.5" ${fs(p.glass, p.line, 1.2)}/>`,
        `<path d="M93 25 L101 16" ${so("#ffffff", 1.2, "opacity:.6")}/>`,
        `<path d="M120 30 V48 M116 30 V48" ${so(p.shade, 1.2)}/>`,
        `<rect x="22" y="26" width="56" height="20" rx="2" ${fs(p.accent, p.line, 1.2)}/>`,
        g,
        lamp(10, 30),
      ];
  }
  return body.join("") + badge(p, status);
}

// ── caboose (result) ───────────────────────────────────────────────────────

export const RESULTS: Record<string, string> = {
  passed: "Every car ran and every handoff held",
  broken: "A handoff did not hold: the data never arrived, or arrived wrong",
  failed: "A car's own action failed",
  error: "The yard could not run the train (config, adapter, secret)",
  running: "Still on the line",
};

/** The caboose: cupola, platforms, a plaque and a marker lamp in the result's colour. */
export function cabooseGroup(status: Status | string = "design", p: Palette = LIGHT): string {
  const col = status === "design" ? p.accent : statusOf(p, status);
  return [
    chassis(p, { wheels: [26, 40, 88, 102], couplers: "left" }),
    `<path d="M6 46 V30 M10 46 V30 M118 46 V30 M122 46 V30 M6 32 H14 M114 32 H122" ${so(p.line, 1.3)}/>`,
    `<rect x="14" y="20" width="100" height="30" rx="2" ${fs(p.body, p.line)}/>`,
    `<rect x="11" y="17" width="106" height="4" rx="1.5" ${fs(p.shade, p.line, 1.2)}/>`,
    `<rect x="44" y="6" width="40" height="12" rx="1.5" ${fs(p.body, p.line)}/>`,
    `<rect x="41" y="3.5" width="46" height="3.5" rx="1.2" ${fs(p.shade, p.line, 1)}/>`,
    `<rect x="48" y="9" width="12" height="6" rx="1" ${fs(p.glass, p.line, 1)}/><rect x="68" y="9" width="12" height="6" rx="1" ${fs(p.glass, p.line, 1)}/>`,
    `<rect x="20" y="25" width="12" height="10" rx="1" ${fs(p.glass, p.line, 1)}/><rect x="96" y="25" width="12" height="10" rx="1" ${fs(p.glass, p.line, 1)}/>`,
    `<rect x="44" y="24" width="40" height="20" rx="2" ${fs(col, p.line, 1.2)}/>`,
    status === "design" ? `<path d="M58 41 V27 L71 31 L58 35" ${so("#fff", 1.7)}/>` : plaqueIcon(status, 64, 34),
    `<rect x="116" y="21" width="6" height="9" rx="1.5" ${fs(p.dark, p.line, 1)}/><circle cx="119" cy="25.5" r="2.4" ${fo(status === "design" ? p.lamp : col)}/>`,
    status === "design" ? "" : `<circle cx="119" cy="25.5" r="5.5" ${fo(col)} opacity=".25"/>`,
    status === "skipped" ? `<rect x="3" y="2" width="122" height="60" rx="6" ${so(p.line, 1.2, "stroke-dasharray:4 3;opacity:.7")}/>` : "",
  ].join("");
}

function plaqueIcon(st: string, cx: number, cy: number): string {
  switch (st) {
    case "passed":
      return `<path d="M${cx - 6} ${cy} L${cx - 2} ${cy + 4.5} L${cx + 6.5} ${cy - 5}" ${so("#fff", 2.6)}/>`;
    case "broken":
      return `<path d="M${cx} ${cy - 6} V${cy + 1.5}" ${so("#fff", 2.8)}/><circle cx="${cx}" cy="${cy + 5.6}" r="1.7" fill="#fff"/>`;
    case "failed":
    case "error":
      return `<path d="M${cx - 5} ${cy - 5} L${cx + 5} ${cy + 5} M${cx + 5} ${cy - 5} L${cx - 5} ${cy + 5}" ${so("#fff", 2.6)}/>`;
    case "running":
      return `<circle cx="${cx - 7}" cy="${cy}" r="2" fill="#fff"/><circle cx="${cx}" cy="${cy}" r="2" fill="#fff"/><circle cx="${cx + 7}" cy="${cy}" r="2" fill="#fff" opacity=".5"/>`;
    default:
      return `<path d="M${cx - 6} ${cy} H${cx + 6}" ${so("#fff", 2.6)}/>`;
  }
}

// ── coupler (handoff) ──────────────────────────────────────────────────────

export const COUPLER_STATES: Record<CouplerState, string> = {
  held: "Held: the next car got what it was owed, and it matched",
  waiting: "Waiting: polling until the data arrives or the wait runs out",
  broken: "Broken: never arrived, or arrived wrong",
  skipped: "Skipped: the train stopped before this handoff",
  design: "Designed: what this handoff will carry",
};

/**
 * A handoff as a pair of knuckle couplers between two car ends, in a 160 x 64 box.
 * Each side: the car's end and wheel, the draft-gear box, the shank and the knuckle
 * head. The heads are L-shaped and face each other mirrored, so when held the top
 * jaw of one sits in the notch of the other.
 */
export function couplerGroup(state: CouplerState | string = "design", p: Palette = LIGHT): string {
  const col = state === "held" ? p.status.passed : state === "waiting" ? p.status.running : state === "broken" ? p.status.broken : state === "skipped" ? p.status.skipped : p.accent;
  const cy = 40;
  const gap = state === "held" || state === "design" ? 0 : state === "waiting" ? 14 : state === "broken" ? 22 : 18;
  // Left head occupies [hx, hx+16]; the right head's tip reaches 6 px into it when held.
  const hxL = 70 - gap / 2;
  const hxR = hxL + 10 + gap;
  const end = (x: number, flip: boolean) => {
    const t = flip ? `transform="translate(160 0) scale(-1 1)"` : "";
    return `<g ${t}><rect x="-8" y="10" width="34" height="34" rx="2" ${fs(p.body, p.line)}/><path d="M4 12 V42 M14 12 V42" ${so(p.shade, 1.2)}/><rect x="-8" y="44" width="40" height="5" rx="1" ${fo(p.dark)}/><circle cx="12" cy="56" r="6.5" ${fs(p.wheel, p.surface, 1)}/><circle cx="12" cy="56" r="2" ${fo(p.shade)}/><rect x="26" y="${cy - 7}" width="12" height="14" rx="1.5" ${fs(p.shade, p.line, 1.2)}/><path d="M29 ${cy - 4} V${cy + 4} M33 ${cy - 4} V${cy + 4}" ${so(p.line, 1)}/></g>`;
  };
  const head = (hx: number, flip: boolean, tilt = 0) => {
    // Left-facing-right head: shank from the gear box to hx, then the L-shaped knuckle.
    const shank = flip ? `<rect x="${hx + 16}" y="${cy - 3}" width="${122 - (hx + 16)}" height="6" ${fs(p.dark, p.dark, 0.5)}/>` : `<rect x="38" y="${cy - 3}" width="${hx - 38}" height="6" ${fs(p.dark, p.dark, 0.5)}/>`;
    const k = flip
      ? `M${hx + 16} ${cy + 8} H${hx + 6} Q${hx} ${cy + 8} ${hx} ${cy + 3} V${cy - 1} H${hx + 6} V${cy - 8} H${hx + 16} Z`
      : `M${hx} ${cy - 8} H${hx + 10} Q${hx + 16} ${cy - 8} ${hx + 16} ${cy - 3} V${cy + 1} H${hx + 10} V${cy + 8} H${hx} Z`;
    const pin = flip ? hx + 11 : hx + 5;
    const rot = tilt ? ` transform="rotate(${tilt} ${flip ? hx + 30 : hx - 20} ${cy})"` : "";
    return `<g${rot}>${shank}<path d="${k}" ${fs(p.line, p.dark, 1.2)}/><circle cx="${pin}" cy="${cy}" r="1.8" ${fo(p.shade)}/></g>`;
  };
  const out: string[] = [`<rect x="0" y="61" width="160" height="2.5" rx="1" ${fo(p.rail)}/>`];
  const pair = end(0, false) + end(0, true) + head(hxL, false) + head(hxR, true, state === "broken" ? -10 : 0);
  out.push(state === "skipped" ? `<g opacity=".45">${pair}</g>` : pair);
  const mid = (hxL + 16 + hxR) / 2;
  if (state === "waiting") {
    out.push(`<path d="M${hxL + 17} ${cy} H${hxR - 1}" ${so(col, 2, "stroke-dasharray:2 3")}/>`);
    out.push(`<path d="M${mid - 9} ${cy - 15} A10 10 0 0 1 ${mid + 9} ${cy - 15}" ${so(col, 1.6)}/><path d="M${mid - 13} ${cy - 10} A15 15 0 0 1 ${mid + 13} ${cy - 10}" ${so(col, 1.2, "opacity:.5")}/>`);
  }
  if (state === "broken") out.push(`<path d="M${mid - 2} ${cy - 13} L${mid + 4} ${cy - 3} L${mid - 3} ${cy + 1} L${mid + 3} ${cy + 12}" ${so(col, 2.6)}/><path d="M${mid - 9} ${cy - 6} l-4 -3 M${mid + 10} ${cy + 5} l4 3 M${mid + 9} ${cy - 8} l3 -4" ${so(col, 1.6)}/>`);
  if (state === "skipped") out.push(`<path d="M${hxL + 17} ${cy} H${hxR - 1}" ${so(col, 1.6, "stroke-dasharray:1.5 3.5")}/>`);
  if (state === "design") out.push(`<rect x="${hxL - 3}" y="${cy - 11}" width="32" height="22" rx="5" ${so(col, 1.6, "stroke-dasharray:4 3")}/>`);
  const ic = state === "held" ? "passed" : state === "waiting" ? "running" : state === "broken" ? "broken" : state === "skipped" ? "skipped" : "";
  if (ic) out.push(badge(p, ic, 80, 12, 8));
  return out.join("");
}

// ── points (callback) ──────────────────────────────────────────────────────

/** A set of points: the main line, a diverging line, the lever, and the callback arrow returning. */
export function pointsGroup(p: Palette = LIGHT, status: "design" | "passed" | "broken" | "skipped" = "design"): string {
  const cb = status === "broken" ? p.status.broken : p.system.other;
  const op = status === "skipped" ? ' opacity=".45"' : "";
  const sleepers = [10, 22, 34, 46, 58, 70, 82, 94, 106, 118].map((x) => `<rect x="${x - 2}" y="52" width="4" height="14" rx="1" ${fo(p.shade)}/>`).join("");
  return [
    sleepers,
    `<path d="M2 55 H126 M2 63 H126" ${so(p.rail, 2.5)}/>`,
    `<path d="M40 55 C70 55 86 34 126 30 M48 63 C76 62 92 42 126 38" ${so(p.rail, 2.5)}/>`,
    `<path d="M40 55 L58 54" ${so(p.line, 2.5)}/>`,
    `<rect x="28" y="40" width="10" height="7" rx="1.5" ${fs(p.dark, p.line, 1)}/>`,
    `<path d="M33 41 L39 31" ${so(p.line, 2)}/><circle cx="39.5" cy="30" r="2.6" ${fo(p.status.broken === cb ? cb : p.lamp)}/>`,
    `<g${op}><path d="M118 22 C96 8 64 6 42 16" ${so(cb, 2.4, "stroke-dasharray:6 4")}/><path d="M48 9 L40 17 L50 21" ${so(cb, 2.4)}/></g>`,
    status === "design" ? "" : badge(p, status, 116, 11),
  ].join("");
}

// ── track ──────────────────────────────────────────────────────────────────

export function trackGroup(p: Palette = LIGHT, width = 128): string {
  const n = Math.floor(width / 12);
  const sl = Array.from({ length: n }, (_, i) => `<rect x="${i * 12 + 4}" y="4" width="4" height="10" rx="1" ${fo(p.shade)}/>`).join("");
  return `${sl}<path d="M0 6 H${width} M0 12 H${width}" ${so(p.rail, 2.2)}/>`;
}

// ── logo ───────────────────────────────────────────────────────────────────

/**
 * The mark (2.1, locked 2026-12-07): two coupler knuckles held apart, a blue L
 * (stem left, arm along the top) and an orange L (stem right, arm along the
 * bottom), the purple bar between them, a pin in each outer corner. Blue and
 * orange are the first two system colours; the bar is the accent.
 *
 * Construction, in a 64 box: stems 12 wide, arms 12 deep, a 6 gap between each
 * arm and the other piece, corners from a 3 px round stroke (the path is inset
 * by 1.5 so rounding never closes a gap), the bar 16 x 6 centred, pins r 2.6.
 * Clear space: a quarter of the width. Smallest: 16 px.
 */
export const MARK = { stem: [8, 20], arm: 38, top: 12, armBottom: 24, bar: { x: 24, y: 29, w: 16, h: 6 }, pins: [[14, 18], [50, 46]], round: 3 } as const;

export function logoMarkGroup(p: Palette = LIGHT, mono = false, size = 64): string {
  const k = size / 64;
  const b = mono ? "currentColor" : p.system.web;
  const o = mono ? "currentColor" : p.system.aws;
  const bar = mono ? "currentColor" : p.accent;
  const pin = p.surface;
  const h = MARK.round / 2;
  const piece = (d: string, c: string) => `<path d="${d}" style="fill:${c};stroke:${c};stroke-width:${MARK.round};stroke-linejoin:round"/>`;
  const blue = `M${8 + h} ${12 + h} H${38 - h} V${24 - h} H${20 - h} V${52 - h} H${8 + h} Z`;
  const orange = `M${56 - h} ${52 - h} H${26 + h} V${40 + h} H${44 + h} V${12 + h} H${56 - h} Z`;
  return `<g transform="scale(${k})">${piece(blue, b)}${piece(orange, o)}<rect x="24" y="29" width="16" height="6" rx="3" ${fo(bar)}/><circle cx="14" cy="18" r="2.6" ${fo(pin)}/><circle cx="50" cy="46" r="2.6" ${fo(pin)}/></g>`;
}

/** App icon / avatar: the mark on a tile (light: white with a hairline; dark: the dark surface). */
export function appIconGroup(p: Palette = LIGHT): string {
  const dark = p === DARK;
  return `<rect x=".5" y=".5" width="63" height="63" rx="14" style="fill:${dark ? "#14101f" : "#ffffff"};stroke:${dark ? "#2a2440" : "#e3e3ea"}"/><g transform="translate(9 9) scale(.72)">${logoMarkGroup(dark ? { ...p, surface: "#14101f" } : p)}</g>`;
}

/** Favicon: the mark itself, in a 32 box. The pins drop out below 24 px on their own. */
export function faviconGroup(p: Palette = LIGHT): string {
  return logoMarkGroup(p, false, 32);
}

// ── wrapping ───────────────────────────────────────────────────────────────

export function svg(inner: string, w: number, h: number, opts: { width?: number; height?: number; cls?: string; label?: string; pad?: number } = {}): string {
  const pad = opts.pad ?? 0;
  const vb = `${-pad} ${-pad} ${w + pad * 2} ${h + pad * 2}`;
  const width = opts.width ?? w + pad * 2;
  const height = opts.height ?? Math.round(((h + pad * 2) * width) / (w + pad * 2));
  const label = opts.label ? ` role="img" aria-label="${opts.label.replace(/"/g, "&quot;")}"` : ` aria-hidden="true"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${width}" height="${height}"${opts.cls ? ` class="${opts.cls}"` : ""}${label}>${inner}</svg>`;
}

export function carSvg(system: string, status: string = "design", p: Palette = LIGHT, width = 128, slot?: number): string {
  return svg(carGroup(system, status, p, slot), 128, 72, { width, label: `${CATEGORIES[categoryOf(system)].carName} (${systemName(system)}), ${status}`, pad: 2 });
}
export function locomotiveSvg(trigger: string, status: string = "design", p: Palette = LIGHT, width = 128): string {
  return svg(locomotiveGroup(trigger, status, p), 128, 72, { width, label: `Locomotive: ${trigger} trigger`, pad: 2 });
}
export function cabooseSvg(status: string = "design", p: Palette = LIGHT, width = 128): string {
  return svg(cabooseGroup(status, p), 128, 72, { width, label: `Caboose: ${status}`, pad: 2 });
}
export function couplerSvg(state: string, p: Palette = LIGHT, width = 160): string {
  return svg(couplerGroup(state, p), 160, 64, { width, label: `Coupler: ${state}`, pad: 2 });
}
export function pointsSvg(p: Palette = LIGHT, status: "design" | "passed" | "broken" | "skipped" = "design", width = 128): string {
  return svg(pointsGroup(p, status), 128, 72, { width, label: `Points: callback ${status}`, pad: 2 });
}
export function logoSvg(p: Palette = LIGHT, size = 64, mono = false): string {
  return svg(logoMarkGroup(p, mono), 64, 64, { width: size, label: "Switchyard" });
}
export function appIconSvg(p: Palette = LIGHT, size = 64): string {
  return svg(appIconGroup(p), 64, 64, { width: size, label: "Switchyard" });
}
export function faviconSvg(p: Palette = LIGHT): string {
  return svg(faviconGroup(p), 32, 32, { width: 32, label: "Switchyard" });
}

/** Mark + wordmark side by side (horizontal) or stacked. Text is live text in system-ui. */
export function lockupSvg(p: Palette = LIGHT, layout: "horizontal" | "stacked" = "horizontal", mono = false): string {
  const ink = mono ? "currentColor" : p.ink;
  if (layout === "horizontal")
    return svg(`${logoMarkGroup(p, mono, 64)}<text x="80" y="43" style="font:700 34px system-ui,-apple-system,'Segoe UI',sans-serif;letter-spacing:-.5px;${f(ink)}">Switchyard</text>`, 280, 64, { label: "Switchyard" });
  return svg(`<g transform="translate(58 0)">${logoMarkGroup(p, mono, 64)}</g><text x="90" y="100" text-anchor="middle" style="font:700 28px system-ui,-apple-system,'Segoe UI',sans-serif;letter-spacing:-.4px;${f(ink)}">Switchyard</text>`, 180, 108, { label: "Switchyard" });
}

/** A whole train: locomotive, cars, caboose, each joined by a coupler state. */
export function trainSvg(
  parts: { trigger: string; cars: { system: string; status: string; slot?: number }[]; couplers?: string[]; result: string },
  p: Palette = LIGHT,
  width?: number,
): string {
  const unit = 128;
  const items = [locomotiveGroup(parts.trigger, "design", p), ...parts.cars.map((c) => carGroup(c.system, c.status, p, c.slot)), cabooseGroup(parts.result, p)];
  const gap = 6;
  const W = items.length * unit + (items.length - 1) * gap;
  const inner = items
    .map((g, i) => {
      const x = i * (unit + gap);
      const join = i > 0 ? jointMark(p, parts.couplers?.[i - 1], x - gap / 2) : "";
      return `<g transform="translate(${x} 0)">${g}</g>${join}`;
    })
    .join("");
  return svg(`<rect x="0" y="65" width="${W}" height="2.5" ${fo(p.rail)}/>${inner}`, W, 72, { width: width ?? W, label: "Train", pad: 2 });
}

function jointMark(p: Palette, state: string | undefined, x: number): string {
  if (!state || state === "held" || state === "design") return `<rect x="${x - 4}" y="51.5" width="8" height="3" ${fo(p.dark)}/>`;
  const col = state === "broken" ? p.status.broken : state === "waiting" ? p.status.running : p.status.skipped;
  return `<path d="M${x - 2} 46 L${x + 2} 50 L${x - 2} 54 L${x + 2} 58" ${so(col, 2)}/>`;
}
