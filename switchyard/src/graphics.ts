/**
 * The Switchyard rolling stock: one flat side view per thing in a train, in a
 * modern metro style (flush rounded bodies, tinted glazing, skirted bogies), drawn from code so the dashboard, the docs and the exported files are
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
 *                      (high-speed nose), ci (with a pantograph), cli (shunter), mcp (long nose)
 *   caboose(status)    the result, at the tail: a tail cab with a plate and a light bar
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
import { ICONS } from "./icons.js";

export type Status = "passed" | "failed" | "broken" | "error" | "skipped" | "running" | "design" | "unreported" | "pending" | "queued";
export type TriggerKind = "schedule" | "ci" | "cli" | "mcp";
export type CouplerState = "held" | "waiting" | "broken" | "skipped" | "design";

export interface Palette {
  body: string;
  shade: string;
  line: string;
  dark: string;
  glass: string;
  /** Tinted glazing: window bands and windscreens. */
  window: string;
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
  window: "#2b2f38",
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
  window: "#14161b",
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
  window: "var(--g-window)",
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

export function glyph(kind: string, cx: number, cy: number, c: string): string {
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
    case "aws-s3": // a bucket with its band
      return `<ellipse cx="${cx}" cy="${cy - 5.5}" rx="8.5" ry="2.6" ${so(c, 1.6)}/><path d="M${cx - 8.5} ${cy - 5.5} L${cx - 6.5} ${cy + 6} Q${cx} ${cy + 8.5} ${cx + 6.5} ${cy + 6} L${cx + 8.5} ${cy - 5.5}" ${so(c, 1.6)}/><path d="M${cx - 7.6} ${cy} Q${cx} ${cy + 2.6} ${cx + 7.6} ${cy}" ${so(c, 1.3)}/>`;
    case "aws-dynamodb": // a table cylinder with a bolt
      return `<ellipse cx="${cx - 2.5}" cy="${cy - 5.5}" rx="6.5" ry="2.2" ${so(c, 1.6)}/><path d="M${cx - 9} ${cy - 5.5} V${cy + 5.5} Q${cx - 2.5} ${cy + 8.5} ${cx + 4} ${cy + 5.5} V${cy - 5.5} M${cx - 9} ${cy} Q${cx - 2.5} ${cy + 3} ${cx + 4} ${cy}" ${so(c, 1.5)}/><path d="M${cx + 9} ${cy - 8} L${cx + 6} ${cy - 1} H${cx + 9.5} L${cx + 6.5} ${cy + 6}" ${so(c, 1.5)}/>`;
    case "aws-rds": // a database: three stacked discs
      return `<ellipse cx="${cx}" cy="${cy - 6}" rx="8" ry="2.4" ${so(c, 1.6)}/><path d="M${cx - 8} ${cy - 6} V${cy + 5.5} Q${cx} ${cy + 9} ${cx + 8} ${cy + 5.5} V${cy - 6} M${cx - 8} ${cy - 2} Q${cx} ${cy + 1.4} ${cx + 8} ${cy - 2} M${cx - 8} ${cy + 2} Q${cx} ${cy + 5.4} ${cx + 8} ${cy + 2}" ${so(c, 1.5)}/>`;
    case "aws-lambda": // λ
      return `<path d="M${cx - 6} ${cy - 8} H${cx - 2.5} L${cx + 5} ${cy + 6.5} H${cx + 8} M${cx - 0.5} ${cy - 3.5} L${cx - 7.5} ${cy + 7.5}" ${so(c, 1.9)}/>`;
    case "aws-sqs": // a queue: three messages between brackets, an arrow through
      return `<path d="M${cx - 10} ${cy - 6} V${cy + 6} M${cx + 10} ${cy - 6} V${cy + 6}" ${so(c, 1.6)}/><rect x="${cx - 7}" y="${cy - 3}" width="4" height="6" rx="1" ${so(c, 1.3)}/><rect x="${cx - 2}" y="${cy - 3}" width="4" height="6" rx="1" ${so(c, 1.3)}/><rect x="${cx + 3}" y="${cy - 3}" width="4" height="6" rx="1" ${so(c, 1.3)}/>`;
    case "aws-sns": // one source fanning out
      return `<circle cx="${cx - 6}" cy="${cy}" r="2.6" ${so(c, 1.6)}/><path d="M${cx - 3.4} ${cy} H${cx + 7} M${cx - 3.8} ${cy - 1.5} L${cx + 6} ${cy - 7} M${cx - 3.8} ${cy + 1.5} L${cx + 6} ${cy + 7}" ${so(c, 1.5)}/><path d="M${cx + 4.5} ${cy - 2.5} L${cx + 7.5} ${cy} L${cx + 4.5} ${cy + 2.5}" ${so(c, 1.4)}/>`;
    case "aws-eventbridge": // a bus with events on and off it
      return `<path d="M${cx - 10} ${cy} H${cx + 10}" ${so(c, 1.8)}/><circle cx="${cx - 5}" cy="${cy - 6}" r="2.2" ${so(c, 1.4)}/><circle cx="${cx + 5}" cy="${cy + 6}" r="2.2" ${so(c, 1.4)}/><path d="M${cx - 5} ${cy - 3.8} V${cy} M${cx + 5} ${cy} V${cy + 3.8} M${cx + 5} ${cy - 6} H${cx + 9} M${cx - 9} ${cy + 6} H${cx - 5}" ${so(c, 1.4)}/>`;
    case "aws-step-functions": // a state machine: a step that branches to two
      return `<rect x="${cx - 4}" y="${cy - 8.5}" width="8" height="5" rx="1.2" ${so(c, 1.4)}/><rect x="${cx - 10}" y="${cy + 3.5}" width="8" height="5" rx="1.2" ${so(c, 1.4)}/><rect x="${cx + 2}" y="${cy + 3.5}" width="8" height="5" rx="1.2" ${so(c, 1.4)}/><path d="M${cx} ${cy - 3.5} V${cy} M${cx - 6} ${cy + 3.5} V${cy} H${cx + 6} V${cy + 3.5}" ${so(c, 1.4)}/>`;
    case "aws-api-gateway": // a gate: brackets with traffic through
      return `<path d="M${cx - 6} ${cy - 8} H${cx - 9} V${cy + 8} H${cx - 6} M${cx + 6} ${cy - 8} H${cx + 9} V${cy + 8} H${cx + 6}" ${so(c, 1.6)}/><path d="M${cx - 4.5} ${cy - 3} H${cx + 4.5} M${cx - 4.5} ${cy + 3} H${cx + 4.5}" ${so(c, 1.5)}/><path d="M${cx + 2} ${cy - 5} L${cx + 4.5} ${cy - 3} L${cx + 2} ${cy - 1} M${cx - 2} ${cy + 1} L${cx - 4.5} ${cy + 3} L${cx - 2} ${cy + 5}" ${so(c, 1.3)}/>`;
    case "aws-cloudwatch": // a gauge
      return `<path d="M${cx - 9} ${cy + 4} A9 9 0 0 1 ${cx + 9} ${cy + 4}" ${so(c, 1.7)}/><path d="M${cx} ${cy + 4} L${cx + 4.5} ${cy - 3}" ${so(c, 1.8)}/><circle cx="${cx}" cy="${cy + 4}" r="1.6" fill="${c}"/><path d="M${cx - 9} ${cy + 7.5} H${cx + 9}" ${so(c, 1.4)}/>`;
    case "aws-cognito": // a person
      return `<circle cx="${cx}" cy="${cy - 4}" r="3.6" ${so(c, 1.6)}/><path d="M${cx - 7.5} ${cy + 8} Q${cx - 7.5} ${cy + 1} ${cx} ${cy + 1} Q${cx + 7.5} ${cy + 1} ${cx + 7.5} ${cy + 8}" ${so(c, 1.6)}/>`;
    case "aws-ses": // an envelope going out
      return `<rect x="${cx - 10}" y="${cy - 6}" width="15" height="11" rx="1.4" ${so(c, 1.5)}/><path d="M${cx - 9.5} ${cy - 5.2} L${cx - 2.5} ${cy} L${cx + 4.5} ${cy - 5.2}" ${so(c, 1.4)}/><path d="M${cx + 3} ${cy + 5.5} H${cx + 10} M${cx + 7.5} ${cy + 3} L${cx + 10} ${cy + 5.5} L${cx + 7.5} ${cy + 8}" ${so(c, 1.4)}/>`;
    case "aws-kinesis": // a stream
      return `<path d="M${cx - 10} ${cy - 5} Q${cx - 5} ${cy - 9} ${cx} ${cy - 5} T${cx + 10} ${cy - 5} M${cx - 10} ${cy} Q${cx - 5} ${cy - 4} ${cx} ${cy} T${cx + 10} ${cy} M${cx - 10} ${cy + 5} Q${cx - 5} ${cy + 1} ${cx} ${cy + 5} T${cx + 10} ${cy + 5}" ${so(c, 1.5)}/>`;
    case "aws-secrets-manager": // a padlock
      return `<rect x="${cx - 7}" y="${cy - 2}" width="14" height="10" rx="2" ${so(c, 1.6)}/><path d="M${cx - 4} ${cy - 2} V${cy - 5} A4 4 0 0 1 ${cx + 4} ${cy - 5} V${cy - 2}" ${so(c, 1.6)}/><circle cx="${cx}" cy="${cy + 3}" r="1.3" fill="${c}"/>`;
    case "aws-office-building":
      return `<rect x="${cx - 8}" y="${cy - 8}" width="16" height="16" rx="1.2" ${so(c, 1.6)}/><path d="M${cx - 4.5} ${cy - 4.5} h2 M${cx + 2.5} ${cy - 4.5} h2 M${cx - 4.5} ${cy - 0.5} h2 M${cx + 2.5} ${cy - 0.5} h2" ${so(c, 1.6)}/><path d="M${cx - 2} ${cy + 8} V${cy + 3.5} H${cx + 2} V${cy + 8}" ${so(c, 1.4)}/>`;
    case "aws-users":
      return `<circle cx="${cx - 3.5}" cy="${cy - 3.5}" r="3.2" ${so(c, 1.5)}/><path d="M${cx - 10} ${cy + 7.5} Q${cx - 10} ${cy + 1} ${cx - 3.5} ${cy + 1} Q${cx + 3} ${cy + 1} ${cx + 3} ${cy + 7.5}" ${so(c, 1.5)}/><circle cx="${cx + 5}" cy="${cy - 5}" r="2.6" ${so(c, 1.3)}/><path d="M${cx + 5.5} ${cy - 0.5} Q${cx + 10} ${cy} ${cx + 10} ${cy + 5}" ${so(c, 1.3)}/>`;
    case "aws-client":
      return `<rect x="${cx - 10}" y="${cy - 8}" width="20" height="13" rx="1.6" ${so(c, 1.6)}/><path d="M${cx - 3} ${cy + 8.5} H${cx + 3} M${cx} ${cy + 5} V${cy + 8.5}" ${so(c, 1.6)}/>`;
    case "aws-mobile":
      return `<rect x="${cx - 5.5}" y="${cy - 9}" width="11" height="18" rx="2" ${so(c, 1.6)}/><path d="M${cx - 1.5} ${cy + 6} H${cx + 1.5}" ${so(c, 1.6)}/>`;
    case "aws-documents":
      return `<path d="M${cx - 4} ${cy - 9} H${cx + 6} L${cx + 9} ${cy - 6} V${cy + 5}" ${so(c, 1.3)}/><path d="M${cx - 8} ${cy - 6} H${cx + 2} L${cx + 5.5} ${cy - 2.5} V${cy + 9} H${cx - 8} Z" ${so(c, 1.6)}/><path d="M${cx - 5} ${cy + 1} H${cx + 2.5} M${cx - 5} ${cy + 4.5} H${cx + 2.5}" ${so(c, 1.3)}/>`;
    case "aws-folder":
      return `<path d="M${cx - 10} ${cy - 6} Q${cx - 10} ${cy - 7.5} ${cx - 8.5} ${cy - 7.5} H${cx - 3.5} L${cx - 1.5} ${cy - 5} H${cx + 8.5} Q${cx + 10} ${cy - 5} ${cx + 10} ${cy - 3.5} V${cy + 6.5} Q${cx + 10} ${cy + 8} ${cx + 8.5} ${cy + 8} H${cx - 8.5} Q${cx - 10} ${cy + 8} ${cx - 10} ${cy + 6.5} Z M${cx - 10} ${cy - 1.5} H${cx + 10}" ${so(c, 1.6)}/>`;
    case "aws-workmail": // a mail tray with a letter in it
      return `<path d="M${cx - 10} ${cy + 1} L${cx - 7} ${cy - 3} H${cx + 7} L${cx + 10} ${cy + 1} V${cy + 8} H${cx - 10} Z M${cx - 10} ${cy + 1} H${cx - 4} Q${cx - 3} ${cy + 4} ${cx} ${cy + 4} Q${cx + 3} ${cy + 4} ${cx + 4} ${cy + 1} H${cx + 10}" ${so(c, 1.5)}/><path d="M${cx - 5} ${cy - 3} V${cy - 9} H${cx + 5} V${cy - 3} M${cx - 5} ${cy - 9} L${cx} ${cy - 5.5} L${cx + 5} ${cy - 9}" ${so(c, 1.3)}/>`;
    case "aws-workdocs": // a page with a pen
      return `<path d="M${cx - 9} ${cy - 8.5} H${cx + 2} L${cx + 5} ${cy - 5.5} V${cy + 8.5} H${cx - 9} Z" ${so(c, 1.6)}/><path d="M${cx - 6} ${cy - 3} H${cx + 1} M${cx - 6} ${cy + 0.5} H${cx + 1} M${cx - 6} ${cy + 4} H${cx - 2}" ${so(c, 1.3)}/><path d="M${cx + 9.5} ${cy - 4} L${cx + 3} ${cy + 6} L${cx + 2.5} ${cy + 8.5} L${cx + 4.8} ${cy + 7.2} L${cx + 11.3} ${cy - 2.8} Z" ${so(c, 1.3)}/>`;
    case "aws-workspaces": // a desktop on a desk
      return `<rect x="${cx - 8.5}" y="${cy - 9}" width="17" height="11" rx="1.4" ${so(c, 1.5)}/><path d="M${cx - 5} ${cy - 5} H${cx - 1} M${cx - 5} ${cy - 2} H${cx + 3}" ${so(c, 1.2)}/><path d="M${cx} ${cy + 2} V${cy + 5} M${cx - 11} ${cy + 5.5} H${cx + 11} M${cx - 8} ${cy + 5.5} V${cy + 9} M${cx + 8} ${cy + 5.5} V${cy + 9}" ${so(c, 1.5)}/>`;
    case "aws-chime": // a video call
      return `<rect x="${cx - 10}" y="${cy - 6}" width="13" height="12" rx="2.2" ${so(c, 1.6)}/><path d="M${cx + 3} ${cy - 2} L${cx + 10} ${cy - 6} V${cy + 6} L${cx + 3} ${cy + 2}" ${so(c, 1.6)}/><circle cx="${cx - 3.5}" cy="${cy - 1}" r="1.8" ${so(c, 1.2)}/><path d="M${cx - 7} ${cy + 4} Q${cx - 3.5} ${cy + 1} ${cx} ${cy + 4}" ${so(c, 1.2)}/>`;
    case "aws-connect": // a headset
      return `<path d="M${cx - 8} ${cy + 2} V${cy - 1} A8 8 0 0 1 ${cx + 8} ${cy - 1} V${cy + 2}" ${so(c, 1.6)}/><rect x="${cx - 10}" y="${cy}" width="4" height="7" rx="1.5" ${so(c, 1.5)}/><rect x="${cx + 6}" y="${cy}" width="4" height="7" rx="1.5" ${so(c, 1.5)}/><path d="M${cx + 8} ${cy + 7} Q${cx + 8} ${cy + 9.5} ${cx + 4} ${cy + 9.5} H${cx + 1}" ${so(c, 1.4)}/>`;
    case "aws-quicksight": // a dashboard chart
      return `<path d="M${cx - 10} ${cy - 9} V${cy + 8} H${cx + 10}" ${so(c, 1.6)}/><path d="M${cx - 6} ${cy + 8} V${cy + 1} M${cx - 1} ${cy + 8} V${cy - 3} M${cx + 4} ${cy + 8} V${cy - 6}" ${so(c, 2.4)}/><path d="M${cx - 7} ${cy - 3} L${cx - 2} ${cy - 7} L${cx + 2} ${cy - 5} L${cx + 9} ${cy - 10}" ${so(c, 1.2)}/>`;
    default: // crate
      return `<path d="M${cx - 9} ${cy - 7} L${cx + 9} ${cy + 7} M${cx + 9} ${cy - 7} L${cx - 9} ${cy + 7}" ${so(c, 1.5)}/>`;
  }
}

// ── the metro style: shared pieces ────────────────────────────────────────

/** The rail, two skirted bogies of two wheels each, and the couplers (at y 44-49). */
function chassis(p: Palette, opts: { bogies?: number[]; couplers?: "both" | "left" | "right" } = {}): string {
  const c = opts.couplers ?? "both";
  const out: string[] = [`<rect x="0" y="65" width="128" height="2.5" rx="1" ${fo(p.rail)}/>`];
  for (const x of opts.bogies ?? [14, 90]) {
    out.push(`<rect x="${x}" y="52" width="24" height="7" rx="3" ${fo(p.dark)}/>`);
    for (const w of [x + 6, x + 18]) out.push(`<g class="g-wheel"><circle cx="${w}" cy="60" r="4.6" ${fo(p.wheel)}/><path d="M${w} 56.3 V63.7" ${so(p.shade, 0.9, "opacity:.7")}/><circle cx="${w}" cy="60" r="1.6" ${fo(p.shade)}/></g>`);
  }
  if (c !== "right") out.push(`<rect x="0.5" y="44" width="7" height="5" rx="2" ${fo(p.dark)}/>`);
  if (c !== "left") out.push(`<rect x="120.5" y="44" width="7" height="5" rx="2" ${fo(p.dark)}/>`);
  return out.join("");
}

/** A flush car body with rounded corners and a darker skirt along the bottom. */
function shell(p: Palette, top = 12, rx = 8): string {
  return `<rect x="5" y="${top}" width="118" height="${54 - top}" rx="${rx}" ${fo(p.body)}/><path d="M${5 + rx} ${top + 1.6} H${123 - rx}" class="g-sheen" ${so("#ffffff", 1.4, "opacity:.45")}/><path d="M5 46 H123 Q123 54 115 54 H13 Q5 54 5 46 Z" ${fo(p.shade)}/>`;
}
/** The livery stripe, full length, in the system colour. */
const stripe = (c: string, y: number, x0 = 5, x1 = 123, h = 4) => `<rect x="${x0}" y="${y}" width="${x1 - x0}" height="${h}" ${fo(c)}/>`;
/** The door: a rounded tile in the system colour with the glyph on it. */
const tile = (c: string, g: string, x: number, y: number, w: number, h: number) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" ${fo(c)}/>${glyph(g, x + w / 2, y + h / 2, "#fff")}`;
/** Tinted glazing with two glints. */
const windows = (p: Palette, x: number, y: number, w: number, h: number) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(4, h / 2)}" ${fo(p.window)}/><path d="M${x + 5} ${y + h - 2} L${x + 5 + h - 4} ${y + 2} M${x + w * 0.66} ${y + h - 2} L${x + w * 0.66 + h - 4} ${y + 2}" ${so("#fff", 1.2, "opacity:.22")}/>`;

// ── cars ───────────────────────────────────────────────────────────────────

function boxcar(p: Palette, sys: string, slot?: number, g = "web"): string {
  const c = sysColour(p, sys, slot);
  return shell(p) + `<path d="M30 15 V45 M98 15 V45" ${so(p.shade, 1.2)}/>` + stripe(c, 38) + tile(c, g, 48, 16, 32, 28);
}

function coach(p: Palette, sys: string, slot?: number, g = "speech bubble"): string {
  const c = sysColour(p, sys, slot);
  return shell(p) + windows(p, 11, 18, 106, 12) + stripe(c, 36) + tile(c, g, 50, 16, 28, 30);
}

function mailcar(p: Palette, sys: string, slot?: number, g = "envelope"): string {
  const c = sysColour(p, sys, slot);
  return shell(p, 12, 12) + windows(p, 12, 19, 20, 8) + windows(p, 96, 19, 20, 8) + stripe(c, 38) + tile(c, g, 48, 16, 32, 28);
}

function tankcar(p: Palette, sys: string, slot?: number, g = "aws"): string {
  const c = sysColour(p, sys, slot);
  return [
    `<rect x="8" y="46" width="112" height="8" rx="3" ${fo(p.shade)}/>`,
    `<rect x="10" y="16" width="108" height="32" rx="16" ${fo(p.body)}/>`,
    `<path d="M26 17 V47 M102 17 V47" ${so(p.shade, 1.4)}/>`,
    stripe(c, 36, 10, 118),
    tile(c, g, 50, 20, 28, 24),
  ].join("");
}

function hopper(p: Palette, sys: string, slot?: number, g = "salesforce"): string {
  const c = sysColour(p, sys, slot);
  return [
    `<path d="M5 20 Q5 12 13 12 H115 Q123 12 123 20 V38 L111 51 H17 L5 38 Z" ${fo(p.body)}/>`,
    `<path d="M26 51 L32 55 H50 L56 51 Z M72 51 L78 55 H96 L102 51 Z" ${fo(p.shade)}/>`,
    `<path d="M12 15.5 H116" ${so(p.shade, 1.4)}/>`,
    `<path d="M5 34 H123 V38 H5 Z" ${fo(c)}/>`,
    tile(c, g, 50, 17, 28, 26),
  ].join("");
}

function gondola(p: Palette, sys: string, slot?: number, g = "ticket"): string {
  const c = sysColour(p, sys, slot);
  return [
    `<rect x="14" y="18" width="30" height="12" rx="3" ${fo(p.shade)}/><rect x="48" y="15" width="26" height="15" rx="3" ${fo(p.shade)}/><rect x="78" y="20" width="34" height="10" rx="3" ${fo(p.shade)}/>`,
    shell(p, 26, 6),
    stripe(c, 40),
    tile(c, g, 50, 27, 28, 22),
  ].join("");
}

function reefer(p: Palette, sys: string, slot?: number, g = "page"): string {
  const c = sysColour(p, sys, slot);
  return [
    shell(p),
    `<rect x="10" y="17" width="18" height="24" rx="3" ${fo(p.shade)}/><path d="M14 21 H24 M14 25 H24 M14 29 H24 M14 33 H24 M14 37 H24" ${so(p.body, 1.4)}/>`,
    `<rect x="45" y="15" width="38" height="30" rx="5" ${so(p.shade, 1.4)}/>`,
    stripe(c, 40, 28, 45) + stripe(c, 40, 83, 123),
    tile(c, g, 49, 18, 30, 24),
  ].join("");
}

function armoured(p: Palette, sys: string, slot?: number, g = "card"): string {
  const c = sysColour(p, sys, slot);
  return [
    shell(p),
    `<path d="M5 20 Q5 12 13 12 H115 Q123 12 123 20 Z" ${fo(p.shade)}/>`,
    windows(p, 13, 23, 16, 5) + windows(p, 99, 23, 16, 5),
    stripe(c, 35, 5, 123, 2.5) + stripe(c, 40, 5, 123, 2.5),
    `<rect x="46" y="15" width="36" height="31" rx="7" ${fo(p.shade)}/>`,
    tile(c, g, 49, 18, 30, 25),
  ].join("");
}

function wellcar(p: Palette, sys: string, slot?: number, g = "key"): string {
  const c = sysColour(p, sys, slot);
  return [
    `<rect x="5" y="46" width="118" height="8" rx="3" ${fo(p.shade)}/>`,
    `<rect x="5" y="34" width="14" height="14" rx="3" ${fo(p.shade)}/><rect x="109" y="34" width="14" height="14" rx="3" ${fo(p.shade)}/>`,
    `<rect x="21" y="14" width="86" height="36" rx="4" ${fo(p.body)}/>`,
    `<path d="M36 17 V47 M92 17 V47" ${so(p.shade, 1.2)}/>`,
    stripe(c, 38, 21, 107),
    tile(c, g, 50, 18, 28, 26),
  ].join("");
}

function flatcar(p: Palette, sys: string, slot?: number, g = "crate"): string {
  const c = sysColour(p, sys, slot);
  return [
    `<rect x="16" y="22" width="96" height="24" rx="8" ${fo(p.body)}/>`,
    `<path d="M16 34 H112" ${so(p.shade, 1.2)}/>`,
    `<rect x="5" y="44" width="118" height="10" rx="4" ${fo(p.shade)}/>`,
    stripe(c, 44, 5, 123, 3),
    tile(c, g, 50, 22, 28, 22),
  ].join("");
}

export function carKind(system: string): "web" | "aws" | "salesforce" | "other" {
  return system === "web" || system === "aws" || system === "salesforce" ? system : "other";
}

/** System glyphs that differ from their category's (AWS keeps the bucket, Salesforce the cloud). */
function glyphOf(system: string): string {
  const cat = CATEGORIES[categoryOf(system)];
  return system === "salesforce" ? "cloud" : cat.glyph;
}

/** The drawing name of an icon id (icons.ts), or the name itself if it already is one. */
export function glyphName(icon: string): string {
  return ICONS[icon]?.glyph ?? icon;
}

/**
 * The car for a system, in a status, as an SVG group in a 128 x 72 box. `slot` is the system's
 * colour slot in the yard. `look` mixes and matches: another icon (icons.ts id) or another body.
 */
export function carGroup(system: string, status: Status | string = "design", p: Palette = LIGHT, slot?: number, look: { icon?: string; shape?: string } = {}): string {
  const shape = look.shape ?? CATEGORIES[categoryOf(system)].car;
  const g = look.icon ? glyphName(look.icon) : glyphOf(system);
  const draw: Record<string, (p: Palette, sys: string, slot?: number, g?: string) => string> = { boxcar, mailcar, tankcar, hopper, flatcar, coach, gondola, reefer, armoured, wellcar };
  const body = (draw[shape] ?? flatcar)(p, system, slot, g);
  const dashed = status === "skipped" ? `<rect x="2" y="8" width="124" height="52" rx="9" ${so(p.line, 1.2, "stroke-dasharray:4 3;opacity:.7")}/>` : "";
  return `<g class="g-car st-${status}">${faded(status, chassis(p) + `<g class="g-body">${body}${underglow(p, status)}</g>`, p)}${dashed}${badge(p, status)}</g>`;
}

/** A thin light along the skirt in the status colour, so a row of cars reads at a glance. Not for design or skipped. */
function underglow(p: Palette, st: string): string {
  if (st === "design" || st === "skipped" || st === "unreported" || st === "pending" || st === "queued") return "";
  return `<rect x="16" y="50.6" width="96" height="1.8" rx=".9" class="g-underglow" ${fo(statusOf(p, st))}/>`;
}

// ── locomotive (trigger) ───────────────────────────────────────────────────

export const TRIGGERS: Record<TriggerKind, string> = {
  schedule: "Schedule: the yard's clock started it",
  ci: "CI: a pipeline started it",
  cli: "CLI: someone ran it by hand",
  mcp: "MCP: an AI agent requested it",
};

/**
 * The locomotive, nose to the left, accent livery sweeping back from the nose, the trigger's glyph on the door tile.
 * Each trigger has its own engine, so the head of a train says how it started:
 *   schedule  a high-speed nose
 *   ci        the same nose with a pantograph on the wire
 *   cli       a flat-fronted shunter, by hand
 *   mcp       a longer raked nose
 */
export const LOCOMOTIVES: Record<TriggerKind, string> = {
  schedule: "High-speed",
  ci: "Electric (pantograph)",
  cli: "Shunter",
  mcp: "Long nose",
};

export function locomotiveGroup(trigger: TriggerKind | string = "schedule", status: Status | string = "design", p: Palette = LIGHT): string {
  const a = p.accent;
  const out: string[] = [];
  if (trigger === "ci") out.push(`<path d="M74 12 L82 4 L92 9 M86 4 H96" ${so(p.line, 1.4)}/><rect x="70" y="10" width="20" height="3" rx="1.5" ${fo(p.dark)}/>`);
  const nose =
    trigger === "cli" ? "M6 54 V26 Q6 16 16 16 H115 Q123 16 123 24 V54 Z"
    : trigger === "mcp" ? "M2 54 Q2 40 18 26 Q34 12 60 12 H115 Q123 12 123 20 V54 Z"
    : "M3 54 Q3 36 22 24 Q34 14 54 14 H115 Q123 14 123 22 V54 Z";
  const screen = trigger === "cli" ? "M11 22 H32 V32 H9 Z" : trigger === "mcp" ? "M10 36 Q22 22 42 18 H52 V28 H18 Z" : "M10 34 Q20 24 34 21 H44 V31 H16 Z";
  out.push(`<path d="${nose}" ${fo(p.body)}/>`);
  out.push(`<path d="M${trigger === "cli" ? 6 : 3} 46 H123 V50 Q123 54 119 54 H${trigger === "cli" ? 10 : 6} Q${trigger === "cli" ? 6 : 3} 50 ${trigger === "cli" ? 6 : 3} 46 Z" ${fo(p.shade)}/>`);
  out.push(`<path d="${screen}" ${fo(p.window)}/>`, windows(p, 54, 20, 60, 10));
  out.push(trigger === "cli" ? `<path d="M6 38 H123 V42 H6 Z" ${fo(a)}/>` : `<path d="M4 44 Q30 34 70 36 H123 V40 H72 Q34 38 6 48 Z" ${fo(a)}/>`);
  out.push(`<rect x="80" y="31" width="26" height="18" rx="4" ${fo(a)}/>`, glyph(trigger, 93, 40, p.onAccent));
  const lx = trigger === "cli" ? 9 : 6, ly = trigger === "cli" ? 32 : 42;
  out.push(`<rect x="${lx - 2}" y="${ly - 2}" width="13" height="6.6" rx="3.3" class="g-lamp-glow" ${fo(p.lamp)} opacity=".3"/><rect x="${lx}" y="${ly}" width="9" height="2.6" rx="1.3" class="g-lamp" ${fo(p.lamp)}/>`);
  return `<g class="g-loco st-${status}">${chassis(p, { couplers: "right" })}<g class="g-body">${out.join("")}</g>${badge(p, status)}</g>`;
}

// ── tail cab (result) ──────────────────────────────────────────────────────

export const RESULTS: Record<string, string> = {
  passed: "Every car ran and every handoff held",
  broken: "A handoff did not hold: the data never arrived, or arrived wrong",
  failed: "A car's own action failed",
  error: "The yard could not run the train (config, adapter, secret)",
  running: "Still on the line",
};

/** The tail cab: a cab car facing backwards, a result plate with the run's icon and a light bar in its colour. */
export function cabooseGroup(status: Status | string = "design", p: Palette = LIGHT): string {
  const col = status === "design" ? p.accent : statusOf(p, status);
  const inner = chassis(p, { couplers: "left" }) + '<g class="g-body">' + [
    `<path d="M5 54 V22 Q5 14 13 14 H74 Q94 14 106 24 Q125 36 125 54 Z" ${fo(p.body)}/>`,
    `<path d="M5 46 H124.6 Q125 50 125 54 H5 Z" ${fo(p.shade)}/>`,
    windows(p, 11, 20, 56, 10),
    `<path d="M84 21 H94 Q106 24 114 34 H84 Z" ${fo(p.window)}/>`,
    `<rect x="5" y="36" width="114" height="4" ${fo(p.shade)}/>`,
    status === "design" ? "" : `<rect x="108" y="40" width="19" height="9" rx="4.5" class="g-glow" ${fo(col)} opacity=".22"/>`,
    `<rect x="112" y="43" width="11" height="3" rx="1.5" class="g-lightbar" ${fo(status === "design" ? p.lamp : col)}/>`,
    `<g class="g-plate"><rect x="36" y="32" width="30" height="20" rx="4" ${fo(col)}/>${resultIcon(status, 51, 42)}</g>`,
  ].join("") + "</g>";
  const dashed = status === "skipped" ? `<rect x="3" y="8" width="124" height="52" rx="9" ${so(p.line, 1.2, "stroke-dasharray:4 3;opacity:.7")}/>` : "";
  return `<g class="g-tail st-${status}">${faded(status, inner, p)}${dashed}</g>`;
}

function resultIcon(st: string, cx: number, cy: number): string {
  switch (st) {
    case "passed":
      return `<path d="M${cx - 5} ${cy} L${cx - 1.6} ${cy + 3.8} L${cx + 5.4} ${cy - 4.2}" ${so("#fff", 2.4)}/>`;
    case "broken":
      return `<path d="M${cx} ${cy - 5} V${cy + 1}" ${so("#fff", 2.6)}/><circle cx="${cx}" cy="${cy + 4.6}" r="1.5" fill="#fff"/>`;
    case "failed":
    case "error":
      return `<path d="M${cx - 4} ${cy - 4} L${cx + 4} ${cy + 4} M${cx + 4} ${cy - 4} L${cx - 4} ${cy + 4}" ${so("#fff", 2.4)}/>`;
    case "running":
      return `<circle cx="${cx - 5}" cy="${cy}" r="1.7" fill="#fff"/><circle cx="${cx}" cy="${cy}" r="1.7" fill="#fff"/><circle cx="${cx + 5}" cy="${cy}" r="1.7" fill="#fff" opacity=".5"/>`;
    case "design":
      return `<path d="M${cx - 3} ${cy + 5} V${cy - 5} L${cx + 5} ${cy - 2} L${cx - 3} ${cy + 1}" ${so("#fff", 1.8)}/>`;
    default:
      return `<path d="M${cx - 5} ${cy} H${cx + 5}" ${so("#fff", 2.4)}/>`;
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
    return `<g ${t}><rect x="-14" y="8" width="40" height="40" rx="7" ${fo(p.body)}/><path d="M-14 38 H26 V41 Q26 48 19 48 H-14 Z" ${fo(p.shade)}/><rect x="-14" y="14" width="34" height="10" rx="3" ${fo(p.window)}/><rect x="-6" y="48" width="26" height="6" rx="3" ${fo(p.dark)}/><circle cx="12" cy="56" r="5" ${fo(p.wheel)}/><circle cx="12" cy="56" r="1.7" ${fo(p.shade)}/><rect x="26" y="${cy - 7}" width="12" height="14" rx="1.5" ${fs(p.shade, p.line, 1.2)}/><path d="M29 ${cy - 4} V${cy + 4} M33 ${cy - 4} V${cy + 4}" ${so(p.line, 1)}/></g>`;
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

export function carSvg(system: string, status: string = "design", p: Palette = LIGHT, width = 128, slot?: number, look: { icon?: string; shape?: string } = {}): string {
  return svg(carGroup(system, status, p, slot, look), 128, 72, { width, label: `${CATEGORIES[categoryOf(system)].carName} (${systemName(system)}), ${status}`, pad: 2 });
}
export function locomotiveSvg(trigger: string, status: string = "design", p: Palette = LIGHT, width = 128): string {
  return svg(locomotiveGroup(trigger, status, p), 128, 72, { width, label: `Locomotive: ${trigger} trigger`, pad: 2 });
}
export function cabooseSvg(status: string = "design", p: Palette = LIGHT, width = 128): string {
  return svg(cabooseGroup(status, p), 128, 72, { width, label: `Tail cab: ${status}`, pad: 2 });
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
  parts: { trigger: string; cars: { system: string; status: string; slot?: number; icon?: string; shape?: string }[]; couplers?: string[]; result: string },
  p: Palette = LIGHT,
  width?: number,
): string {
  const unit = 128;
  const items = [locomotiveGroup(parts.trigger, "design", p), ...parts.cars.map((c) => carGroup(c.system, c.status, p, c.slot, { icon: c.icon, shape: c.shape })), cabooseGroup(parts.result, p)];
  const gap = 6;
  const W = items.length * unit + (items.length - 1) * gap;
  // Past a broken joint the rest of the train has rolled apart a little: the gap is the break.
  const brokeAt = (parts.couplers ?? []).indexOf("broken");
  const drift = (i: number) => (brokeAt >= 0 && i > brokeAt + 0 ? 6 : 0);
  const inner = items
    .map((g, i) => {
      const x = i * (unit + gap) + drift(i);
      const join = i > 0 ? jointMark(p, parts.couplers?.[i - 1], x - gap / 2 - drift(i) / 2) : "";
      return `<g class="g-unit${drift(i) ? " g-adrift" : ""}" style="--i:${i}" transform="translate(${x} 0)">${g}</g>${join}`;
    })
    .join("");
  return svg(`<g class="g-train result-${parts.result}"><rect x="0" y="65" width="${W + (brokeAt >= 0 ? 6 : 0)}" height="2.5" ${fo(p.rail)}/>${inner}</g>`, W + (brokeAt >= 0 ? 6 : 0), 72, { width: width ?? W, label: "Train", pad: 2 });
}

function jointMark(p: Palette, state: string | undefined, x: number): string {
  if (!state || state === "held" || state === "design") return `<rect x="${x - 4}" y="45" width="8" height="3" class="g-joint held" ${fo(p.dark)}/>`;
  const col = state === "broken" ? p.status.broken : state === "waiting" ? p.status.running : p.status.skipped;
  return `<path d="M${x - 2} 38 L${x + 2} 42.5 L${x - 2} 47 L${x + 2} 51.5" class="g-joint ${state}" ${so(col, 2)}/>`;
}

// ── menu icons ─────────────────────────────────────────────────────────────

const mLine = (d: string, w = 1.6) => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const mBox = (x: number, y: number, wd: number, h: number, r: number, w = 1.6) => `<rect x="${x}" y="${y}" width="${wd}" height="${h}" rx="${r}" fill="none" stroke="currentColor" stroke-width="${w}"/>`;
const mDot = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor"/>`;

/**
 * The dashboard's menu and tab icons: a piece of the railway per page, 20x20 line drawings in currentColor,
 * so they take the text colour (and the accent when active) wherever they sit.
 */
export const MENU_ICONS: Record<string, { name: string; means: string; body: string }> = {
  home: { name: "Home", means: "the station", body: mLine("M2.5 9 10 3.5 17.5 9") + mBox(4.5, 8.5, 11, 8.5, 1) + mLine("M8.5 17v-4h3v4") + mDot(10, 7.6, 1.1) },
  runs: { name: "Runs", means: "the departures board over the track", body: mBox(3, 3, 14, 9, 2) + `<path d="M8.5 5.4v4.2l3.6-2.1z" fill="currentColor"/>` + mLine("M2.5 15h15M2.5 17.5h15M5 15v2.5M10 15v2.5M15 15v2.5", 1.25) },
  failures: { name: "Failures", means: "a broken coupling", body: mLine("M2.5 10H5") + mBox(5, 7.5, 3.6, 5, 1.2) + mBox(11.4, 7.5, 3.6, 5, 1.2) + mLine("M15 10h2.5") + mLine("M10 3.5v2M7.3 4.6l1 1.4M12.7 4.6l-1 1.4", 1.25) },
  advisor: { name: "Advisor", means: "a signal", body: mLine("M10 11.5v6M7 17.5h6") + mBox(6.5, 2.5, 7, 9, 3.5) + mDot(10, 5.3, 1.3) + `<circle cx="10" cy="8.8" r="1.3" fill="none" stroke="currentColor" stroke-width="1.25"/>` },
  analytics: { name: "Analytics", means: "the yard's tally", body: mLine("M2.5 17.5h15") + mLine("M5.5 17.5V10M10 17.5V5.5M14.5 17.5V8", 3) },
  trains: { name: "Trains", means: "a train front", body: mBox(4, 2.5, 12, 12.5, 3.5) + mLine("M6.5 5.5h7v3.5h-7z", 1.25) + mDot(7.2, 12, 0.9) + mDot(12.8, 12, 0.9) + mLine("M7 15l-2 2.5M13 15l2 2.5") },
  pages: { name: "Page objects", means: "stacked cars", body: mBox(5, 2.5, 12, 4, 1.2, 1.25) + mBox(3, 8, 14, 4, 1.2) + mBox(3, 13.5, 14, 4, 1.2) },
  cars: { name: "Cars", means: "one car on its wheels", body: mBox(2.5, 5, 15, 8.5, 2) + mLine("M2.5 10.5h15", 1.25) + `<circle cx="6" cy="15.5" r="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="14" cy="15.5" r="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/>` },
  handoffs: { name: "Handoffs", means: "a coupling that held", body: mLine("M2.5 10H5") + mBox(5, 7.5, 3.8, 5, 1.2) + mBox(11.2, 7.5, 3.8, 5, 1.2) + mLine("M15 10h2.5M8.8 10h2.4", 2) },
  design: { name: "Design", means: "the set square", body: mLine("M3.5 16.5V3.5l13 13z") + mLine("M7 13V11.5l1.5 1.5z", 1.25) + mLine("M3.5 7h1.8M3.5 10h1.8M3.5 13h1.2", 1.25) },
  clusters: { name: "Clusters", means: "cars shunted together", body: mBox(2.5, 11, 6.5, 6.5, 1.5) + mBox(11, 11, 6.5, 6.5, 1.5) + mBox(6.75, 2.5, 6.5, 6.5, 1.5) },
  flaky: { name: "Flaky", means: "the points, going one way or the other", body: mLine("M2.5 10h5.5c3 0 4-5 7-5h2.5M8 10c3 0 4 5 7 5h2.5") + mLine("M15.5 3l2 2-2 2M15.5 13l2 2-2 2", 1.25) },
};

/** One menu icon as a standalone SVG in currentColor. Unknown ids draw nothing. */
export function menuIcon(id: string, size = 18): string {
  const m = MENU_ICONS[id];
  return m ? `<svg xmlns="http://www.w3.org/2000/svg" class="nico" viewBox="0 0 20 20" width="${size}" height="${size}" aria-hidden="true" focusable="false">${m.body}</svg>` : "";
}
