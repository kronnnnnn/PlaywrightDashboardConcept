import * as G from "../dist/graphics.js";
import { writeFileSync } from "node:fs";
const out = process.argv[2];
const sts = ["design","passed","running","broken","failed","error","skipped"];
function sec(P, bg){
  let h = `<div style="background:${bg};padding:16px;color:${P.ink};font:12px system-ui">`;
  for (const [sys,slot] of [["web",1],["mailsac",4],["slack",5],["aws",2],["salesforce",3],["jira",6],["confluence",4],["stripe",5],["okta",6],["datadog",1],["other",0]]) h += `<div>${sts.map(s=>`<span style="display:inline-block;text-align:center;margin:4px">${G.carSvg(sys,s,P,140,slot)}<br>${sys} ${s}</span>`).join("")}</div>`;
  h += `<div>${["schedule","ci","cli","mcp"].map(t=>`<span style="display:inline-block;margin:4px">${G.locomotiveSvg(t,"design",P,140)}<br>${t}</span>`).join("")}</div>`;
  h += `<div>${["design","passed","running","broken","failed","error","skipped"].map(t=>`<span style="display:inline-block;margin:4px">${G.cabooseSvg(t,P,140)}<br>${t}</span>`).join("")}</div>`;
  h += `<div>${["design","held","waiting","broken","skipped"].map(t=>`<span style="display:inline-block;margin:4px">${G.couplerSvg(t,P,110)}<br>${t}</span>`).join("")}${["design","passed","broken","skipped"].map(t=>`<span style="display:inline-block;margin:4px">${G.pointsSvg(P,t,140)}<br>points ${t}</span>`).join("")}</div>`;
  h += `<div style="display:flex;gap:20px;align-items:center">${G.logoSvg(P,64)}${G.lockupSvg(P)}${G.lockupSvg(P,"stacked")}${G.faviconSvg(P)}<span style="color:${P.ink}">${G.logoSvg(P,48,true)}</span></div>`;
  h += `<div>${G.trainSvg({trigger:"ci",cars:[{system:"web",status:"passed"},{system:"aws",status:"passed"},{system:"salesforce",status:"broken"}],couplers:["held","broken"],result:"broken"},P,800)}</div>`;
  return h+"</div>";
}
writeFileSync(out, `<!doctype html><body style="margin:0">${sec(G.LIGHT,"#fff")}${sec(G.DARK,"#191919")}</body>`);
