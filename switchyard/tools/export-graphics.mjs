// Writes every drawing as a standalone SVG, light and dark, to assets/graphics/.
//   node tools/export-graphics.mjs   (after npm run build)
import * as G from "../dist/graphics.js";
import { mkdirSync, writeFileSync } from "node:fs";
const root = new URL("../assets/graphics/", import.meta.url).pathname;
const STATUSES = ["design", "passed", "running", "broken", "failed", "error", "skipped"];
let n = 0;
for (const [mode, P] of [["light", G.LIGHT], ["dark", G.DARK]]) {
  const put = (name, svg) => { mkdirSync(`${root}${mode}`, { recursive: true }); writeFileSync(`${root}${mode}/${name}.svg`, svg); n++; };
  for (const sys of ["web", "aws", "salesforce", "other"]) for (const st of STATUSES) put(`car-${sys}-${st}`, G.carSvg(sys, st, P));
  // One design car per connector system, in slot 4 (the first free slot).
  for (const id of Object.keys((await import("../dist/icons.js")).ICONS).filter((i) => i.startsWith("aws-"))) put(`car-${id}-design`, G.carSvg("aws", "design", P, 128, 2, { icon: id }));
  for (const sys of Object.keys((await import("../dist/systems.js")).SYSTEMS)) if (!["web", "aws", "salesforce"].includes(sys)) put(`car-${sys}-design`, G.carSvg(sys, "design", P, 128, 4));
  for (const t of ["schedule", "ci", "cli", "mcp"]) put(`locomotive-${t}`, G.locomotiveSvg(t, "design", P));
  for (const st of STATUSES) put(`caboose-${st}`, G.cabooseSvg(st, P));
  for (const st of ["design", "held", "waiting", "broken", "skipped"]) put(`coupler-${st}`, G.couplerSvg(st, P));
  for (const st of ["design", "passed", "broken", "skipped"]) put(`points-${st}`, G.pointsSvg(P, st));
  put("track", G.svg(G.trackGroup(P, 256), 256, 18));
  put("logo-mark", G.logoSvg(P, 256));
  put("logo-mono", G.logoSvg(P, 256, true).replace("<svg ", `<svg style="color:${P.ink}" `));
  put("logo-horizontal", G.lockupSvg(P, "horizontal"));
  put("logo-stacked", G.lockupSvg(P, "stacked"));
  put("app-icon", G.appIconSvg(P, 256));
  put("favicon", G.faviconSvg(P));
}
// The menu and tab icons draw in currentColor, so one set serves light and dark.
mkdirSync(`${root}menu`, { recursive: true });
for (const id of Object.keys(G.MENU_ICONS)) { writeFileSync(`${root}menu/${id}.svg`, G.menuIcon(id, 20).replace(' class="nico"', "").replace(' aria-hidden="true" focusable="false"', ` role="img" aria-label="${G.MENU_ICONS[id].name}"`)); n++; }
console.log(`${n} SVGs in ${root}`);
