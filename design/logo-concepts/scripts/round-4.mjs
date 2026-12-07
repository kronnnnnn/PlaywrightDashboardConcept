import { writeFileSync } from "node:fs";
const P = "#6d3fd8", B = "#2f86ea", O = "#f47230", INK = "#1b1530";
const R = (d, fill, r = 3) => `<path d="${d}" fill="${fill}" stroke="${fill}" stroke-width="${r}" stroke-linejoin="round"/>`;
// Each mark: ({ink, b, o, p, small, mono}) => inner of a 64 box.
const M = {
  // 2A · S-lock: two L-shaped knuckles; where they overlap is the hold, in purple. One clean S.
  "2A": ({ b, o, p }) => R("M12 8 H52 V21 H25 V27 H44 V37 H12 Z", b) + R("M52 56 H12 V43 H39 V37 H20 V27 H52 Z", o) + R("M20 27 H44 V37 H20 Z", p, 3),
  // 2B · Hooked: the knuckles have jaws; each hooks round the other's pin. Closer to the real coupler.
  "2B": ({ b, o, p }) => R("M13 9 H51 V17 H25 V28 H43 V36 H13 Z", b, 7) + R("M51 55 H13 V47 H39 V36 H21 V28 H51 Z", o, 7) + R("M21 28 H43 V36 H21 Z", p, 7),
  // 2C · Slanted lock: 2A leaned forward 12°, a train in motion.
  "2C": (c) => `<g transform="skewX(-12) translate(7 0)">${M["2A"](c)}</g>`,
  // 5A · Two cars, refined: equal windows, wheels, the coupler a proper knuckle-ended bar.
  "5A": ({ b, o, p, small }) => `<rect x="8" y="6" width="44" height="19" rx="6" fill="${b}"/><rect x="12" y="39" width="44" height="19" rx="6" fill="${o}"/>` +
    `<path d="M13 25 V28 Q13 32 18 32 H46 Q51 32 51 36 V39" fill="none" stroke="${p}" stroke-width="5.5" stroke-linecap="round"/>` +
    (small ? "" : [13, 24, 35].map((x) => `<rect x="${x}" y="11" width="8" height="7" rx="1.8" fill="#fff" fill-opacity=".92"/>`).join("") + [21, 32, 43].map((x) => `<rect x="${x}" y="46" width="8" height="7" rx="1.8" fill="#fff" fill-opacity=".92"/>`).join("")),
  // 5B · Two cars, nose to tail: rounded noses, a purple knuckle at each end of the coupler.
  "5B": ({ b, o, p, small }) => `<path d="M14 6 H46 Q56 6 56 15.5 Q56 25 46 25 H8 V12 Q8 6 14 6 Z" fill="${b}"/><path d="M50 58 H18 Q8 58 8 48.5 Q8 39 18 39 H56 V52 Q56 58 50 58 Z" fill="${o}"/>` +
    `<path d="M14 25 Q14 32 22 32 H42 Q50 32 50 39" fill="none" stroke="${p}" stroke-width="4" stroke-linecap="round"/><circle cx="14" cy="26" r="3.6" fill="${p}"/><circle cx="50" cy="38" r="3.6" fill="${p}"/>` +
    (small ? "" : `<rect x="16" y="11" width="22" height="7" rx="3.5" fill="#fff" fill-opacity=".92"/><rect x="26" y="46" width="22" height="7" rx="3.5" fill="#fff" fill-opacity=".92"/>`),
  // 5C · Two cars, in motion: 5A slanted with speed lines.
  "5C": (c) => `<g transform="skewX(-10) translate(6 0)">${M["5A"](c)}</g><path d="M2 15 H6 M0 20 H5 M58 47 H63 M60 52 H64" stroke="${c.ink}" stroke-opacity=".35" stroke-width="2" stroke-linecap="round"/>`,
};
const NOTES = {
  "2A": ["2A · S-lock", "Two L-shaped knuckles laid over each other: where they hold, the overlap turns purple. Blue and orange are web and AWS; the S is Switchyard."],
  "2B": ["2B · S-lock, rounded", "2A with soft corners: friendlier, more like an app icon, the same lock."],
  "2C": ["2C · S-lock, leaning", "2A leaned forward 12°: the same lock, moving."],
  "5A": ["5A · Two cars", "The original, tightened: equal windows and corners, a thicker coupler that reads at 16 px."],
  "5B": ["5B · Nose to tail", "Rounded noses, one strip of glass each, a purple knuckle where the coupler meets each car."],
  "5C": ["5C · Two cars, moving", "5A leaned forward with speed lines."],
};
const svg = (inner, s, extra = "") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${s}" height="${s}"${extra}>${inner}</svg>`;
const colour = { ink: INK, b: B, o: O, p: P };
const dark = { ink: "#fff", b: "#3d95f5", o: "#ff8248", p: "#a98bf5" };
const appIcon = (fn, s) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${s}" height="${s}"><defs><linearGradient id="t${s}${Math.random().toString(36).slice(2,6)}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#eef0f5"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="#fff" stroke="#e3e3ea"/><g transform="translate(9 9) scale(.72)">${fn(colour)}</g></svg>`;
const appIconDark = (fn, s) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${s}" height="${s}"><rect width="64" height="64" rx="14" fill="#14101f"/><g transform="translate(9 9) scale(.72)">${fn(dark)}</g></svg>`;
let h = `<!doctype html><body style="margin:0;font:14px system-ui;background:#f4f4f5;color:#191919"><div style="padding:24px;display:grid;grid-template-columns:repeat(2,1fr);gap:16px">`;
for (const [k, fn] of Object.entries(M)) {
  const mono = { ink: INK, b: INK, o: "#8a85a0", p: "#4b4463" };
  h += `<div style="background:#fff;border:1px solid #e5e5e5;border-radius:12px;padding:18px"><b style="font-size:17px">${NOTES[k][0]}</b><p style="color:#666;margin:4px 0 14px;min-height:40px">${NOTES[k][1]}</p>
<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">
${appIcon(fn, 112)}${appIconDark(fn, 112)}
<div style="display:grid;grid-template-columns:auto auto;gap:10px 12px;align-items:center;font-size:11px;color:#888">
${svg(fn(colour), 48)}<span>mark</span>${svg(fn(mono), 32)}<span>one colour (tints)</span>${svg(fn({ ...colour, small: true }), 16)}<span>16 px</span></div></div>
<div style="display:flex;gap:22px;align-items:center;margin-top:16px;flex-wrap:wrap">
<span style="display:inline-flex;gap:10px;align-items:center">${svg(fn(colour), 40)}<span style="font-weight:750;font-size:28px;letter-spacing:-.6px;color:${INK}">Switchyard</span></span>
<span style="display:inline-flex;gap:10px;align-items:center;background:#14101f;border-radius:10px;padding:8px 14px">${svg(fn(dark), 32)}<span style="font-weight:750;font-size:22px;letter-spacing:-.4px;color:#fff">Switchyard</span></span></div></div>`;
}
writeFileSync("round-4.html", h + "</div></body>");
