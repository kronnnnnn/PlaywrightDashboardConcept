import { writeFileSync } from "node:fs";
// Track trick: sleepers (wide dashed stroke), then rails (white wide stroke with a tile-coloured centre).
const track = (d, bg, w = 1) => `<path d="${d}" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="${12*w}" stroke-dasharray="${2*w} ${3.2*w}"/><path d="${d}" fill="none" stroke="#fff" stroke-width="${8*w}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${bg}" stroke-width="${4.4*w}" stroke-linecap="round"/>`;
const defs = (id, a, b) => `<defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient><linearGradient id="${id}h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`;
const tile = (id) => `<rect width="64" height="64" rx="15" fill="url(#${id})"/><rect width="64" height="64" rx="15" fill="url(#${id}h)"/>`;
const car = (x, y, col, w = 14, h = 8) => `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="${col}" stroke="#fff" stroke-width="1.4"/><circle cx="${x+3.5}" cy="${y+h+1.6}" r="1.6" fill="#fff"/><circle cx="${x+w-3.5}" cy="${y+h+1.6}" r="1.6" fill="#fff"/></g>`;
const MID = "#5a2fc9";

// A. Yard ladder: three systems' tracks merge into one train line.
function A(id = "ga") {
  return defs(id, "#7c52f2", "#4a1fb0") + tile(id) + `<clipPath id="${id}c"><rect width="64" height="64" rx="15"/></clipPath><g clip-path="url(#${id}c)">` +
    track("M-4 47 H68", MID) + track("M-4 34 C12 34 18 47 32 47", MID) + track("M-4 21 C14 21 22 47 40 47", MID) + `</g>` +
    car(8, 13, "#3b8ff0", 10, 6) + car(5, 26, "#ff8a4c", 10, 6) + car(5, 39, "#16c79f", 10, 6) +
    `<g><rect x="41" y="36" width="18" height="9" rx="2.2" fill="#fff" stroke="${MID}" stroke-width="1"/><rect x="43.5" y="38.5" width="4" height="3.5" rx=".8" fill="${MID}"/><rect x="49.5" y="38.5" width="4" height="3.5" rx=".8" fill="${MID}"/><circle cx="45" cy="47.2" r="1.8" fill="#fff"/><circle cx="55" cy="47.2" r="1.8" fill="#fff"/></g>`;
}
// B. S monogram drawn as track, a car leaving the top of the S, a lamp at the foot.
function B(id = "gb") {
  return defs(id, "#7c52f2", "#4a1fb0") + tile(id) + track("M42 15 C24 10 12 20 22 29 C30 36 46 32 44 44 C42 54 24 56 16 50", MID, 1.05) +
    `<g transform="rotate(10 47 15)"><rect x="40" y="9.5" width="15" height="9" rx="2.2" fill="#fff" stroke="${MID}" stroke-width="1.6"/><rect x="43" y="12" width="3.6" height="3.4" rx=".7" fill="${MID}"/><rect x="48.4" y="12" width="3.6" height="3.4" rx=".7" fill="${MID}"/></g><circle cx="16" cy="50" r="3.4" fill="#ffd76a" stroke="#fff" stroke-width="1.4"/>`;
}
// C. Locomotive front: a badge you could put on a cap.
function C(id = "gc") {
  return defs(id, "#7c52f2", "#4a1fb0") + tile(id) +
    `<path d="M8 51 H56" stroke="rgba(255,255,255,.35)" stroke-width="2"/><path d="M12 57 L19 51 M52 57 L45 51 M24 59 L26 51 M40 59 L38 51" stroke="rgba(255,255,255,.35)" stroke-width="1.6"/>
<path d="M18 46 V22 Q18 12 32 12 Q46 12 46 22 V46 Z" fill="#fff"/>
<rect x="22" y="17" width="20" height="10" rx="3" fill="${MID}"/><path d="M25 25 L31 19" stroke="#fff" stroke-opacity=".5" stroke-width="1.4"/>
<circle cx="32" cy="34" r="4.4" fill="#ffd76a" stroke="${MID}" stroke-width="1.6"/>
<rect x="22" y="40" width="20" height="3" rx="1" fill="${MID}"/>
<path d="M16 46 H48 L44 52 H20 Z" fill="#fff"/><path d="M22 47.5 V51 M27 47.5 V51.5 M32 47.5 V51.5 M37 47.5 V51.5 M42 47.5 V51" stroke="${MID}" stroke-width="1.3"/>
<circle cx="22" cy="31" r="1.8" fill="#ff8a4c"/><circle cx="42" cy="31" r="1.8" fill="#ff8a4c"/>`;
}
// D. Refined points: a coupled pair on the main line, the branch joining ahead of it, the lever thrown.
function D(id = "gd") {
  const pair = `<g><rect x="6" y="36" width="13" height="9" rx="2.2" fill="#fff" stroke="${MID}" stroke-width="1"/><rect x="21" y="36" width="13" height="9" rx="2.2" fill="#fff" stroke="${MID}" stroke-width="1"/><path d="M19 41 H21" stroke="#fff" stroke-width="2"/>
<rect x="8.5" y="38.5" width="3.5" height="3.4" rx=".7" fill="${MID}"/><rect x="13.5" y="38.5" width="3.5" height="3.4" rx=".7" fill="${MID}"/><rect x="23.5" y="38.5" width="3.5" height="3.4" rx=".7" fill="${MID}"/><rect x="28.5" y="38.5" width="3.5" height="3.4" rx=".7" fill="${MID}"/>
<circle cx="9.5" cy="47.2" r="1.7" fill="#fff"/><circle cx="16" cy="47.2" r="1.7" fill="#fff"/><circle cx="24.5" cy="47.2" r="1.7" fill="#fff"/><circle cx="31" cy="47.2" r="1.7" fill="#fff"/></g>`;
  return defs(id, "#7c52f2", "#4a1fb0") + tile(id) + `<clipPath id="${id}c"><rect width="64" height="64" rx="15"/></clipPath><g clip-path="url(#${id}c)">` +
    track("M-4 47 H68", MID) + track("M14 22 C30 22 36 47 56 47", MID) + `</g>` + pair +
    `<rect x="46" y="27" width="8" height="5" rx="1.2" fill="#fff"/><path d="M50 28 L55 17" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><circle cx="55.5" cy="15.5" r="3" fill="#ffd76a"/>`;
}
const svg = (inner, s) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${s}" height="${s}">${inner}</svg>`;
const concepts = [["A · Yard ladder", "Three systems' tracks (web, AWS, Salesforce) merge into one line; the train leaves coupled. Tells the whole story.", A], ["B · Track S", "The S of Switchyard laid as track, a car taking the bend and a lamp at the end. Reads as a monogram.", B], ["C · Engine front", "A locomotive head-on: headlight, cab glass, pilot. An emblem rather than a diagram.", C], ["D · Points, refined", "Today's mark grown up: real rails and sleepers, a coupled pair of cars, a switch lever.", D]];
let h = `<!doctype html><body style="margin:0;font:14px system-ui;background:#f9f9f9;color:#191919"><div style="padding:24px;display:grid;grid-template-columns:repeat(2,1fr);gap:16px">`;
concepts.forEach(([n, d, fn], i) => {
  const g = (k) => fn("g" + i + k);
  h += `<div style="background:#fff;border:1px solid #e5e5e5;border-radius:12px;padding:18px"><b style="font-size:17px">${n}</b><p style="color:#666;margin:4px 0 14px">${d}</p>
<div style="display:flex;gap:18px;align-items:end">${svg(g("a"), 128)}${svg(g("b"), 48)}${svg(g("c"), 32)}${svg(g("d"), 16)}
<div style="background:#191919;border-radius:10px;padding:10px;display:flex;gap:12px;align-items:center">${svg(g("e"), 48)}<span style="color:#efefef;font-weight:700;font-size:22px;letter-spacing:-.4px">Switchyard</span></div></div>
<div style="display:flex;gap:10px;align-items:center;margin-top:14px">${svg(g("f"), 40)}<span style="font-weight:700;font-size:26px;letter-spacing:-.5px">Switchyard</span></div></div>`;
});
writeFileSync("round-1.html", h + "</div></body>");
