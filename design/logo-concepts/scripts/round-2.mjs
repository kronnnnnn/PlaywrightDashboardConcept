import { writeFileSync } from "node:fs";
const MID = "#5a2fc9", BLUE = "#3b8ff0", ORANGE = "#ff8a4c", GREEN = "#16c79f", LAMP = "#ffd76a";
const track = (d, w = 1, sleepers = true) => (sleepers ? `<path d="${d}" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="${12*w}" stroke-dasharray="${2*w} ${3.2*w}"/>` : "") + `<path d="${d}" fill="none" stroke="#fff" stroke-width="${8*w}" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="${MID}" stroke-width="${4.4*w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const line = (d, w = 5) => `<path d="${d}" fill="none" stroke="#fff" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const base = (id) => `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7c52f2"/><stop offset="1" stop-color="#4a1fb0"/></linearGradient><linearGradient id="${id}h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient><clipPath id="${id}c"><rect width="64" height="64" rx="15"/></clipPath></defs><rect width="64" height="64" rx="15" fill="url(#${id})"/><rect width="64" height="64" rx="15" fill="url(#${id}h)"/>`;
const clip = (id, inner) => `<g clip-path="url(#${id}c)">${inner}</g>`;
// a car: body in col (white by default), windows in MID, wheels white
const car = (x, y, w, h, col = "#fff", win = 2) => {
  let s = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(2.4, h / 3)}" fill="${col}" stroke="${MID}" stroke-width="1"/>`;
  const ww = (w - 3 * (win + 1)) / win;
  if (win) for (let i = 0; i < win; i++) s += `<rect x="${x + 3 + i * (ww + 3)}" y="${y + h * 0.28}" width="${ww}" height="${h * 0.38}" rx=".7" fill="${col === "#fff" ? MID : "rgba(255,255,255,.85)"}"/>`;
  s += `<circle cx="${x + 3.2}" cy="${y + h + 1.7}" r="1.7" fill="#fff"/><circle cx="${x + w - 3.2}" cy="${y + h + 1.7}" r="1.7" fill="#fff"/>`;
  return s;
};
const knuckle = (x, y) => `<path d="M${x-2.5} ${y-2} h3 v2 h2 v2 h-3 v-2 h-2 z" fill="#fff"/>`;
const chip = (x, y, col, w = 9, h = 6) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.8" fill="${col}" stroke="#fff" stroke-width="1.3"/>`;

const V = {
  // A1: the ladder, simplified: three tracks merge, three system cars wait, a coupled train of their colours leaves.
  A1: (id) => base(id) + clip(id, track("M-4 46 H68") + track("M-4 33 C12 33 18 46 30 46") + track("M-4 20 C14 20 20 46 38 46")) +
    chip(7, 13.5, BLUE) + chip(5, 26.5, ORANGE) + chip(5, 39.5, GREEN) +
    `<g>${chip(40, 38.5, BLUE, 6, 6)}${chip(46.5, 38.5, ORANGE, 6, 6)}${chip(53, 38.5, GREEN, 6, 6)}</g>`,
  // A2: bold geometric ladder, no sleepers: reads at 16 px. Three colour chips on the branches.
  A2: (id) => base(id) + line("M10 18 H18 L30 42 M10 30 H20 L26 42 M10 42 H54", 4.6) +
    `<circle cx="10" cy="18" r="4" fill="${BLUE}" stroke="#fff" stroke-width="1.6"/><circle cx="10" cy="30" r="4" fill="${ORANGE}" stroke="#fff" stroke-width="1.6"/><circle cx="10" cy="42" r="4" fill="${GREEN}" stroke="#fff" stroke-width="1.6"/>` +
    `<path d="M44 34 h11 a2 2 0 0 1 2 2 v4 h-15 v-4 a2 2 0 0 1 2 -2 z" fill="#fff"/><circle cx="54" cy="42" r="3.2" fill="${LAMP}" stroke="#fff" stroke-width="1.4"/>`,
  // A3: the yard throat in perspective: three tracks converge to one toward the horizon, a signal lamp.
  A3: (id) => base(id) + clip(id, `<path d="M0 0 H64 V30 H0 Z" fill="rgba(255,255,255,.06)"/>` +
    line("M-6 70 L28 30 M14 70 L31 30 M40 70 L34 30", 3.2) + line("M24 70 L32 30", 1.6).replace('stroke="#fff"', 'stroke="rgba(255,255,255,.5)"') + line("M31 30 V24", 3.2)) +
    `<path d="M2 47 h66 M6 40 h56 M12 34 h40" stroke="rgba(255,255,255,.3)" stroke-width="1.6"/>` +
    chip(4, 51, BLUE, 10, 7) + chip(25, 51, ORANGE, 10, 7) + chip(45, 51, GREEN, 10, 7) +
    `<rect x="44" y="10" width="7" height="12" rx="3" fill="#fff"/><circle cx="47.5" cy="13.5" r="1.8" fill="${GREEN}"/><circle cx="47.5" cy="18.5" r="1.8" fill="${MID}"/><path d="M47.5 22 V30" stroke="#fff" stroke-width="1.6"/>`,
  // D1: refined points: the pair on the main line joined by a knuckle, the branch joining ahead, lever thrown.
  D1: (id) => base(id) + clip(id, track("M-4 46 H68") + track("M28 16 C42 16 44 46 62 46")) +
    car(4, 35, 12, 9) + car(19, 35, 12, 9) + knuckle(17.5, 39.5) +
    `<rect x="7" y="25" width="8" height="5" rx="1.2" fill="#fff"/><path d="M11 26 L16 15" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><circle cx="16.5" cy="13.5" r="3" fill="${LAMP}"/>`,
  D2: (id) => base(id) + clip(id, track("M32 70 V36 C32 24 22 18 14 -4", 1.05) + track("M32 36 C32 24 42 18 50 -4", 1.05)) +
    `<rect x="27" y="41" width="10" height="9" rx="2" fill="${BLUE}" stroke="#fff" stroke-width="1.4"/><rect x="27" y="51.5" width="10" height="9" rx="2" fill="${ORANGE}" stroke="#fff" stroke-width="1.4"/>` +
    `<path d="M33.5 28 L44 32" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><circle cx="45" cy="32.5" r="3" fill="${LAMP}"/>`,
  // D3: the pair in system colours, coupled by a visible knuckle (ties to the coupler drawings), branch above.
  D3: (id) => base(id) + clip(id, track("M-4 46 H68") + track("M30 14 C44 14 46 46 64 46")) +
    car(3, 33, 15, 11, BLUE) + car(21, 33, 15, 11, ORANGE) +
    `<path d="M17.5 36 h3 v3 h-2 v3 h-1 z M21.5 42 h-3 v-3 h2 v-3 h1 z" fill="#fff"/>` +
    `<rect x="7" y="24" width="8" height="5" rx="1.2" fill="#fff"/><path d="M11 25 L16 14" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><circle cx="16.5" cy="12.5" r="3" fill="${LAMP}"/>`,
  AD: (id) => base(id) + clip(id, track("M-4 46 H68") + track("M-4 31 C10 31 16 46 28 46") + track("M-4 16 C12 16 18 46 34 46")) +
    chip(6, 9.5, BLUE, 8, 5.5) + chip(4, 24.5, ORANGE, 8, 5.5) + chip(4, 39.5, GREEN, 8, 5.5) +
    car(36, 35, 11, 9, "#fff", 1) + car(49, 35, 11, 9, "#fff", 1) + knuckle(48, 39.5) +
    `<path d="M50 24 L55 14" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="55.5" cy="12.5" r="2.7" fill="${LAMP}"/><rect x="46" y="23" width="7" height="4" rx="1" fill="#fff"/>`,
};
const NOTES = {
  A1: ["A1 · Ladder, simplified", "Three system cars wait on their tracks; the coupled train leaves in their colours. Fewer parts than before."],
  A2: ["A2 · Ladder, geometric", "No sleepers, bold strokes, round colour stops. The one that survives 16 px and a one-colour print."],
  A3: ["A3 · Yard throat", "Three tracks running away to one point on the horizon, a green signal. More atmosphere, still the same idea."],
  D1: ["D1 · Points, refined", "The coupled pair on the main line with a real knuckle between them, the branch joining ahead, the lever thrown."],
  D2: ["D2 · Switch from above", "Plan view: a Y of track and a coupled train on the stem, lever set. Simple silhouette, reads as a switch."],
  D3: ["D3 · Coupled in colour", "The pair in web blue and AWS orange, joined by the knuckle from the coupler drawings."],
  AD: ["A + D", "Three systems' tracks merge and a coupled pair leaves past the thrown lever: the ladder's story with D's cars."],
};
const svg = (inner, s) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${s}" height="${s}">${inner}</svg>`;
let h = `<!doctype html><body style="margin:0;font:14px system-ui;background:#f9f9f9;color:#191919"><div style="padding:24px;display:grid;grid-template-columns:repeat(2,1fr);gap:16px">`;
Object.entries(V).forEach(([k, fn]) => {
  const g = (x) => fn(k + x);
  h += `<div style="background:#fff;border:1px solid #e5e5e5;border-radius:12px;padding:18px"><b style="font-size:17px">${NOTES[k][0]}</b><p style="color:#666;margin:4px 0 14px">${NOTES[k][1]}</p>
<div style="display:flex;gap:18px;align-items:end">${svg(g("a"), 128)}${svg(g("b"), 48)}${svg(g("c"), 32)}${svg(g("d"), 16)}
<div style="background:#191919;border-radius:10px;padding:10px;display:flex;gap:12px;align-items:center">${svg(g("e"), 44)}<span style="color:#efefef;font-weight:700;font-size:21px;letter-spacing:-.4px">Switchyard</span></div></div></div>`;
});
writeFileSync("round-2.html", h + "</div></body>");
