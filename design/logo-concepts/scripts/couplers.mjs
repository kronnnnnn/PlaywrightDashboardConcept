import * as G from "../../../switchyard/dist/graphics.js"; import { writeFileSync } from "node:fs";
const S=["held","waiting","broken","skipped","design"];
const row=(P,bg)=>`<div style="background:${bg};color:${P.ink};padding:20px;display:grid;grid-template-columns:repeat(5,1fr);gap:16px">${S.map(s=>`<div>${G.couplerSvg(s,P,300)}<div style="font:600 15px system-ui;margin-top:6px">${s[0].toUpperCase()+s.slice(1)}</div><div style="font:13px system-ui;opacity:.7">${G.COUPLER_STATES[s].split(": ")[1]}</div></div>`).join("")}</div>`;
writeFileSync("couplers.html",`<body style="margin:0">${row(G.LIGHT,"#fff")}${row(G.DARK,"#191919")}</body>`);
