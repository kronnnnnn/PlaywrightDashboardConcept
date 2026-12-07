import { writeFileSync } from "node:fs";
const P = "#6d3fd8", PD = "#4a1fb0", PL = "#a98bf5", B = "#2f86ea", O = "#f47230", G = "#00b894", INK = "#1b1530";
// Each mark: (fg) => svg inner in a 64 box. fg is the "ink" for neutral parts (dark on light, white on dark).
const pill = (cx, cy, w, h, rot, fill, stroke = "none", sw = 0) => `<rect x="${cx - w / 2}" y="${cy - h / 2}" width="${w}" height="${h}" rx="${h / 2.6}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" transform="rotate(${rot} ${cx} ${cy})"/>`;

const M = {
  // 1 · Zipper merge, top down: blue cars on one track, orange on the other, alternating once they meet.
  zipper: (ink) => {
    const g = [];
    g.push(`<path d="M4 14 C22 14 26 32 40 32 H62 M4 50 C22 50 26 32 40 32" fill="none" stroke="${ink}" stroke-opacity=".18" stroke-width="10" stroke-linecap="round"/>`);
    g.push(pill(9, 14, 10, 7, 0, B), pill(21, 18.5, 10, 7, 32, B));
    g.push(pill(9, 50, 10, 7, 0, O), pill(21, 45.5, 10, 7, -32, O));
    g.push(pill(36, 32, 9, 7, 0, B), pill(46.5, 32, 9, 7, 0, O), pill(57, 32, 9, 7, 0, P));
    return g.join("");
  },
  // 2 · The handshake: two coupler knuckles locking, one blue one orange, purple where they hold.
  knuckle: (ink) => `<path d="M9 15 H34 V26 H18 V49 H9 Z" fill="${B}" stroke="${B}" stroke-width="3" stroke-linejoin="round"/>
<path d="M55 49 H30 V38 H46 V15 H55 Z" fill="${O}" stroke="${O}" stroke-width="3" stroke-linejoin="round"/>
<rect x="22" y="29.5" width="20" height="5" rx="2.5" fill="${P}"/><circle cx="13.5" cy="20.5" r="2.4" fill="#fff"/><circle cx="50.5" cy="43.5" r="2.4" fill="#fff"/>`,
  // 4 · Isometric: three cars in the system colours rolling together on one track, in 3D.
  iso: (ink) => {
    const box = (x, y, top, side, front) => `<path d="M${x} ${y} l10 -5.8 l10 5.8 l-10 5.8 z" fill="${top}"/><path d="M${x} ${y} v8 l10 5.8 v-8 z" fill="${front}"/><path d="M${x + 10} ${y + 5.8} v8 l10 -5.8 v-8 z" fill="${side}"/>`;
    return `<path d="M4 46 L32 62 L60 46" fill="none" stroke="${ink}" stroke-opacity=".2" stroke-width="3"/><path d="M8 40 L36 56" stroke="${ink}" stroke-opacity=".35" stroke-width="2"/>` +
      box(4, 28, "#7db7f5", "#1d64b8", B) + box(18, 36.2, "#ffad80", "#b94e17", O) + box(32, 44.4, "#5fe0c3", "#007d63", G) +
      `<path d="M14 21 L28 13 L42 21 L28 29 Z" fill="none" stroke="${P}" stroke-width="2.4" stroke-linejoin="round" stroke-dasharray="3 3"/>`;
  },
  // 5 · Merge line: one continuous stroke; three lines meet and become a car. Outline style, one colour.
  merge: (ink) => `<path d="M6 14 C20 14 22 32 34 32 M6 32 H34 M6 50 C20 50 22 32 34 32" fill="none" stroke="${P}" stroke-width="5" stroke-linecap="round"/>
<rect x="34" y="23" width="24" height="16" rx="5" fill="none" stroke="${P}" stroke-width="5"/><circle cx="40" cy="44" r="3" fill="${P}"/><circle cx="52" cy="44" r="3" fill="${P}"/>`,
  // 6 · S of two cars: the top car runs left, the bottom right, the coupler between them makes the S.
  scars: (ink) => `<rect x="10" y="9" width="40" height="18" rx="6" fill="${B}"/><rect x="14" y="37" width="40" height="18" rx="6" fill="${O}"/>
<path d="M14 27 Q14 32 22 32 H42 Q50 32 50 37" fill="none" stroke="${P}" stroke-width="6" stroke-linecap="round"/>
<rect x="17" y="14" width="8" height="7" rx="1.5" fill="#fff" opacity=".9"/><rect x="28" y="14" width="8" height="7" rx="1.5" fill="#fff" opacity=".9"/><rect x="39" y="14" width="6" height="7" rx="1.5" fill="#fff" opacity=".9"/>
<rect x="19" y="42" width="6" height="7" rx="1.5" fill="#fff" opacity=".9"/><rect x="28" y="42" width="8" height="7" rx="1.5" fill="#fff" opacity=".9"/><rect x="39" y="42" width="8" height="7" rx="1.5" fill="#fff" opacity=".9"/>`,
  // 7 · Fan: a yard seen from above, tracks fanning in from the left to one point; a car on each.
  fan: (ink) => {
    const tr = [[-30, B], [-10, O], [10, G], [30, P]];
    let g = `<circle cx="54" cy="32" r="4.5" fill="${ink}"/>`;
    for (const [a, c] of tr) {
      const r = (a * Math.PI) / 180, x2 = 54 - 50 * Math.cos(r), y2 = 32 - 50 * Math.sin(r);
      g += `<path d="M54 32 L${x2.toFixed(1)} ${y2.toFixed(1)}" stroke="${ink}" stroke-opacity=".3" stroke-width="3" stroke-linecap="round"/>`;
      const cx = 54 - 30 * Math.cos(r), cy = 32 - 30 * Math.sin(r);
      g += pill(cx, cy, 13, 7.5, a, c);
    }
    return g;
  },
};
const NOTES = {
  zipper: ["1 · Zipper merge", "From above: blue cars on one track, orange on the other. Where the tracks meet they fall in line, alternating. The merge is the whole idea."],
  knuckle: ["2 · The handshake", "Two coupler knuckles locked together, one per system, the hold between them in the brand purple. The coupling itself as the mark, and it reads as an S."],
  iso: ["3 · Isometric", "Three cars in the system colours rolling together, in 3D, with the next car's slot dashed in purple."],
  merge: ["4 · Merge line", "Line art in one colour: three lines meet and become a car. Minimal; prints anywhere."],
  scars: ["5 · S of two cars", "Two cars, one above the other, joined by the coupler: together they make the S."],
  fan: ["6 · Fan", "A yard from above: four tracks fan in to one point, a car on each, all heading for the same place."],
};
const svg = (inner, s) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${s}" height="${s}">${inner}</svg>`;
let h = `<!doctype html><body style="margin:0;font:14px system-ui;background:#f4f4f5;color:#191919"><div style="padding:24px;display:grid;grid-template-columns:repeat(2,1fr);gap:16px">`;
for (const [k, fn] of Object.entries(M)) {
  h += `<div style="background:#fff;border:1px solid #e5e5e5;border-radius:12px;padding:18px"><b style="font-size:17px">${NOTES[k][0]}</b><p style="color:#666;margin:4px 0 14px;min-height:40px">${NOTES[k][1]}</p>
<div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">
<div style="background:#fff;border:1px solid #eee;border-radius:14px;padding:8px">${svg(fn(INK), 120)}</div>
<div style="background:#14101f;border-radius:14px;padding:8px">${svg(fn("#ffffff"), 120)}</div>
<div style="display:flex;flex-direction:column;gap:10px;align-items:center">${svg(fn(INK), 32)}${svg(fn(INK), 16)}</div>
</div><div style="display:flex;gap:10px;align-items:center;margin-top:14px">${svg(fn(INK), 40)}<span style="font-weight:750;font-size:28px;letter-spacing:-.6px;color:${INK}">Switchyard</span></div></div>`;
}
writeFileSync("round-3.html", h + "</div></body>");
