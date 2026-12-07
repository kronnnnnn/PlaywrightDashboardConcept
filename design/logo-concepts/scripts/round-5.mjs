import { writeFileSync } from "node:fs";
const INK = "#1b1530";
const R = (d, fill, r = 3) => `<path d="${d}" fill="${fill}" stroke="${fill}" stroke-width="${r}" stroke-linejoin="round"/>`;
// The original 2: blue L (stem left, arm along the top), orange L (stem right, arm along the bottom), apart, a purple bar between, a pin in each.
// One geometry for every variant: visible edges as given, the path inset by half the corner stroke so
// rounding never closes a gap. Blue: stem [x0,x1] full height, arm along the top to xa. Orange: mirrored.
function pieces(c, { r = 3, x0 = 8, x1 = 20, xa = 38, y0 = 12, ya = 24, gap = 6 } = {}) {
  const h = r / 2, X0 = 64 - x0, X1 = 64 - x1, XA = 64 - xa, Y0 = 64 - y0, YA = 64 - ya;
  const blue = `M${x0 + h} ${y0 + h} H${xa - h} V${ya - h} H${x1 - h} V${Y0 - h} H${x0 + h} Z`;
  const orange = `M${X0 - h} ${Y0 - h} H${XA + h} V${YA + h} H${X1 + h} V${y0 + h} H${X0 - h} Z`;
  return R(blue, c.b, r) + R(orange, c.o, r);
}
const pins = (c, r = 2.6, a = [14, 18], b2 = [50, 46]) => `<circle cx="${a[0]}" cy="${a[1]}" r="${r}" fill="${c.w ?? "#fff"}"/><circle cx="${b2[0]}" cy="${b2[1]}" r="${r}" fill="${c.w ?? "#fff"}"/>`;
const M = {
  "2·0": ({ b, o, p, w = "#fff" }) => R("M9 15 H34 V26 H18 V49 H9 Z", b) + R("M55 49 H30 V38 H46 V15 H55 Z", o) +
    `<rect x="22" y="29.5" width="20" height="5" rx="2.5" fill="${p}"/><circle cx="13.5" cy="20.5" r="2.4" fill="${w}"/><circle cx="50.5" cy="43.5" r="2.4" fill="${w}"/>`,
  // 1 · Balanced: square-on, 6 px gaps between every arm and the other stem, the bar centred in the channel.
  "2·1": (c) => pieces(c) + `<rect x="24" y="29" width="16" height="6" rx="3" fill="${c.p}"/>` + pins(c),
  // 2 · Soft: the same geometry, generous corners, the bar a pill.
  "2·2": (c) => pieces(c, { r: 9 }) + `<rect x="23" y="28.5" width="18" height="7" rx="3.5" fill="${c.p}"/>` + pins(c),
  // 3 · The link: the bar becomes a diagonal coupling link, a pin at each end in each arm.
  "2·3": (c) => pieces(c) + `<path d="M27 18 L37 46" stroke="${c.p}" stroke-width="6.5" stroke-linecap="round"/>` + pins(c, 2.3, [27, 18], [37, 46]),
  // 4 · Jaws: each arm ends in a lip turned toward the other, a purple pin held in the channel between them.
  "2·4": (c) => {
    const r = 3, h = 1.5;
    const blue = `M${8 + h} ${12 + h} H${40 - h} V${31 - h} H${34 + h} V${24 - h} H${20 - h} V${52 - h} H${8 + h} Z`;
    const orange = `M${56 - h} ${52 - h} H${24 + h} V${33 + h} H${30 - h} V${40 + h} H${44 + h} V${12 + h} H${56 - h} Z`;
    return R(blue, c.b, r) + R(orange, c.o, r) + `<circle cx="32" cy="32" r="3.2" fill="${c.p}"/>` + pins(c);
  },
  // 5 · Heavy: thicker stems and arms, the same 6 px gaps, no pins: for 16 px, one colour and embroidery.
  "2·5": (c) => pieces(c, { r: 4, x0: 6, x1: 23, xa: 37, y0: 8, ya: 25 }) + `<rect x="26" y="29" width="12" height="6" rx="3" fill="${c.p}"/>`,
  // 6 · In a tile: 2.1 on the brand purple, the bar and pins in white.
  "2·6": ({ b, o, tile = "#6d3fd8" }) => `<rect width="64" height="64" rx="15" fill="${tile}"/><g transform="translate(8 8) scale(.75)">` + pieces({ b, o }) +
    `<rect x="24" y="29" width="16" height="6" rx="3" fill="#fff"/>` + pins({}) + `</g>`,
};
const NOTES = {
  "2·0": ["2 · As before", "For reference: the version you liked."],
  "2·1": ["2.1 · Balanced", "Square proportions, the same 6 px gap between every arm and the other piece, the bar centred in the channel, the pins centred in the outer corners."],
  "2·2": ["2.2 · Soft", "2.1 with every corner rounded and the bar a pill. Friendlier, more like an app icon."],
  "2·3": ["2.3 · The link", "The bar turns into a coupling link on the diagonal, a pin at each end biting into each arm. More mechanical, more motion."],
  "2·4": ["2.4 · Jaws", "Each arm ends in a lip turned toward the other piece, the way a knuckle closes, with a purple pin held between them."],
  "2·5": ["2.5 · Heavy", "Thicker pieces, a short bar, no pins: built to survive 16 px, one colour and embroidery."],
  "2·6": ["2.6 · In a tile", "2.1 on the brand purple with the bar in white: the app icon and avatar version."],
};
const svg = (inner, s) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${s}" height="${s}">${inner}</svg>`;
const colour = { b: "#2f86ea", o: "#f47230", p: "#6d3fd8" };
const dark = { b: "#3d95f5", o: "#ff8248", p: "#a98bf5", w: "#14101f" };
const mono = { b: INK, o: INK, p: INK };
const tile = (fn, s, bg, c) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${s}" height="${s}"><rect width="64" height="64" rx="14" fill="${bg}" ${bg === "#fff" ? 'stroke="#e3e3ea"' : ""}/><g transform="translate(9 9) scale(.72)">${fn(c)}</g></svg>`;
let h = `<!doctype html><body style="margin:0;font:14px system-ui;background:#f4f4f5;color:#191919"><div style="padding:24px;display:grid;grid-template-columns:repeat(2,1fr);gap:16px">`;
for (const [k, fn] of Object.entries(M)) {
  const ref = k === "2·0";
  h += `<div style="background:${ref ? "#fbfaff" : "#fff"};border:1px ${ref ? "dashed #b9a6ee" : "solid #e5e5e5"};border-radius:12px;padding:18px"><b style="font-size:17px">${NOTES[k][0]}</b><p style="color:#666;margin:4px 0 14px;min-height:40px">${NOTES[k][1]}</p>
<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">${k === "2·6" ? svg(fn(colour), 112) + svg(fn({ ...dark, tile: "#2a1f4d" }), 112) : tile(fn, 112, "#fff", colour) + tile(fn, 112, "#14101f", dark)}
<div style="display:grid;grid-template-columns:auto auto;gap:10px 12px;align-items:center;font-size:11px;color:#888">${svg(fn(colour), 48)}<span>mark</span>${k === "2·6" ? "" : svg(fn(mono), 32) + "<span>one colour</span>"}${svg(fn(colour), 16)}<span>16 px</span></div></div>
<div style="display:flex;gap:22px;align-items:center;margin-top:16px;flex-wrap:wrap"><span style="display:inline-flex;gap:10px;align-items:center">${svg(fn(colour), 40)}<span style="font-weight:750;font-size:28px;letter-spacing:-.6px;color:${INK}">Switchyard</span></span>
<span style="display:inline-flex;gap:10px;align-items:center;background:#14101f;border-radius:10px;padding:8px 14px">${svg(fn(k === "2·6" ? colour : dark), 32)}<span style="font-weight:750;font-size:22px;letter-spacing:-.4px;color:#fff">Switchyard</span></span></div></div>`;
}
writeFileSync("round-5.html", h + "</div></body>");
