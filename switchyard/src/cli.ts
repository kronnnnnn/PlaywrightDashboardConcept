#!/usr/bin/env node
/**
 * switchyard <command> [--yard DIR]
 *
 *   validate                     check every car, train and the timetable
 *   list                         trains and cars in the yard
 *   run <train> --env E          run a train (--param k=v ..., --by, --reason); exit 1 unless passed
 *   manifest <run_id>            print a run's manifest
 *   diagram [--out DIR]          Markdown design docs with Mermaid flows, one per train
 *   report [--out FILE]          the dashboard as one HTML file (data embedded)
 *   serve [--port N]             the dashboard, live, on 127.0.0.1
 *   timetable                    the timetable as crontab lines
 *   schema [--out DIR]           JSON Schemas for car, train, timetable, yard, manifest
 *   mcp                          MCP server on stdio
 *   connectors [id]              the bundled third-party connectors (--docs FILE, --cars DIR)
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { z } from "zod";
import { loadYard } from "./catalog.js";
import { designDoc } from "./diagram.js";
import { runTrain } from "./engine.js";
import { startMcp } from "./mcp.js";
import { buildData, renderDashboard } from "./report.js";
import { PUBLISHED_SCHEMAS } from "./schema.js";
import { serve } from "./serve.js";
import { getManifest, listManifests, runsDir } from "./store.js";
import { validateYard } from "./validate.js";

interface Args {
  cmd: string;
  pos: string[];
  flags: Record<string, string>;
  params: Record<string, string>;
}

function parse(argv: string[]): Args {
  const a: Args = { cmd: argv[0] ?? "help", pos: [], flags: {}, params: {} };
  for (let i = 1; i < argv.length; i++) {
    const t = argv[i];
    if (t === "--param" || t === "-p") {
      const [k, ...v] = (argv[++i] ?? "").split("=");
      a.params[k] = v.join("=");
    } else if (t.startsWith("--")) {
      const [k, v] = t.slice(2).split("=");
      a.flags[k] = v ?? (argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "true");
    } else a.pos.push(t);
  }
  return a;
}

const HELP = `switchyard <command> [--yard DIR]

  validate                   check every car, train and the timetable
  list                       trains and cars in the yard
  run <train> --env E        run a train  [--param k=v]... [--by NAME] [--reason TEXT]
  manifest <run_id>          print a run's manifest
  diagram [--out DIR]        design docs (Markdown + Mermaid), one per train
  report [--out FILE]        dashboard as one HTML file  [--inline-artifacts] embeds screenshots, to send it on
  serve [--port 4477]        live dashboard on 127.0.0.1
  timetable                  the timetable as crontab lines
  schema [--out DIR]         JSON Schemas (for the crawler that writes cars)
  mcp                        MCP server on stdio
  connectors [ID]            third-party connectors and their operations; with an id, a sample car per operation
                             [--docs FILE] writes the reference, [--cars DIR] writes the sample cars

The yard is --yard, else $SWITCHYARD_YARD, else the current folder.`;

async function main(): Promise<number> {
  const a = parse(process.argv.slice(2));
  const yardRoot = resolve(a.flags.yard ?? process.env.SWITCHYARD_YARD ?? ".");

  switch (a.cmd) {
    case "validate": {
      const c = await loadYard(yardRoot);
      const problems = validateYard(c);
      for (const p of problems) console.log(`${p.level === "error" ? "ERROR" : "warn "} ${p.file}${p.path ? ` ${p.path}` : ""}: ${p.message}`);
      const errors = problems.filter((p) => p.level === "error").length;
      console.log(`${c.cars.size} cars, ${c.trains.size} trains${c.proposed.size ? `, ${c.proposed.size} proposed` : ""}: ${errors} error(s), ${problems.length - errors} warning(s)`);
      return errors ? 1 : 0;
    }
    case "list": {
      const c = await loadYard(yardRoot);
      console.log("Trains");
      for (const { spec: t } of c.trains.values()) console.log(`  ${t.train.padEnd(28)} ${t.cars.map((x) => x.use).join(" → ")}${t.requests.allowed ? "  [requestable]" : ""}`);
      console.log("Cars");
      for (const { spec: s } of c.cars.values()) console.log(`  ${s.car.padEnd(34)} ${s.system.padEnd(11)} ${s.adapter}${s.requestable ? "  [requestable]" : ""}`);
      return 0;
    }
    case "run": {
      const train = a.pos[0];
      if (!train || !a.flags.env) {
        console.error("usage: switchyard run <train> --env <env> [--param k=v]...");
        return 2;
      }
      const c = await loadYard(yardRoot);
      const m = await runTrain({
        catalog: c,
        train,
        env: a.flags.env,
        params: a.params,
        trigger: { kind: process.env.CI ? "ci" : "cli", by: a.flags.by ?? process.env.USER ?? "cli", reason: a.flags.reason },
        log: (l) => console.log(l),
      });
      console.log(`manifest: ${relative(process.cwd(), join(runsDir(c), `${m.run_id}.json`))}`);
      return m.status === "passed" ? 0 : 1;
    }
    case "manifest": {
      const c = await loadYard(yardRoot);
      const m = await getManifest(runsDir(c), a.pos[0] ?? "");
      if (!m) {
        console.error(`no run "${a.pos[0]}"`);
        return 1;
      }
      console.log(JSON.stringify(m, null, 2));
      return 0;
    }
    case "diagram": {
      const c = await loadYard(yardRoot);
      const out = resolve(a.flags.out ?? join(yardRoot, "docs", "diagrams"));
      await mkdir(out, { recursive: true });
      const index = ["# Trains", "", "| train | cars | doc |", "|---|---|---|"];
      for (const { spec: t } of c.trains.values()) {
        await writeFile(join(out, `${t.train}.md`), designDoc(t, c));
        index.push(`| ${t.train} | ${t.cars.map((x) => x.use).join(" → ")} | [${t.train}.md](${t.train}.md) |`);
      }
      await writeFile(join(out, "README.md"), index.join("\n") + "\n");
      console.log(`wrote ${c.trains.size} design doc(s) to ${relative(process.cwd(), out) || "."}`);
      return 0;
    }
    case "report": {
      const c = await loadYard(yardRoot);
      const file = resolve(a.flags.out ?? join(yardRoot, ".switchyard", "report", "index.html"));
      const base = relative(dirname(file), c.root).split("\\").join("/");
      const data = buildData(c, await listManifests(runsDir(c), { limit: Number(a.flags.limit ?? 500) }), { live: false, artifactBase: base ? `${base}/` : "", inlineImages: a.flags["inline-artifacts"] === "true" });
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, renderDashboard(data));
      console.log(`dashboard: ${relative(process.cwd(), file)} (${data.runs.length} runs)`);
      return 0;
    }
    case "serve":
      await serve(yardRoot, Number(a.flags.port ?? 4477), a.flags.host ?? "127.0.0.1");
      return -1; // keep running
    case "timetable": {
      const c = await loadYard(yardRoot);
      if (!c.timetable) {
        console.error("no timetable.yaml in the yard");
        return 1;
      }
      console.log(`# ${c.timetable.spec.timetable} — paste into crontab, or translate to your scheduler (GitHub Actions, EventBridge)`);
      for (const e of c.timetable.spec.entries) {
        const params = Object.entries(e.params).map(([k, v]) => ` --param ${k}=${JSON.stringify(String(v))}`).join("");
        console.log(`${e.tz ? `CRON_TZ=${e.tz}\n` : ""}${e.cron}  cd ${yardRoot} && npx switchyard run ${e.train} --env ${e.env}${params} --by timetable`);
      }
      return 0;
    }
    case "schema": {
      const out = resolve(a.flags.out ?? "schema");
      await mkdir(out, { recursive: true });
      for (const [name, s] of Object.entries(PUBLISHED_SCHEMAS)) {
        await writeFile(join(out, `${name}.schema.json`), JSON.stringify(z.toJSONSchema(s, { io: "input", unrepresentable: "any" }), null, 2));
      }
      console.log(`wrote ${Object.keys(PUBLISHED_SCHEMAS).length} schemas to ${relative(process.cwd(), out)}`);
      return 0;
    }
    case "connectors": {
      const { CONNECTORS } = await import("./connectors/index.js");
      const { connectorList, connectorsMarkdown, sampleCar } = await import("./connectors/docs.js");
      const YAML = (await import("yaml")).default;
      if (a.flags.docs) {
        const file = resolve(a.flags.docs);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, connectorsMarkdown());
        console.log(`wrote ${relative(process.cwd(), file)}`);
        return 0;
      }
      const pick = a.pos[0] ? CONNECTORS.filter((c) => c.id === a.pos[0]) : CONNECTORS;
      if (a.pos[0] && !pick.length) {
        console.error(`no connector "${a.pos[0]}". Known: ${CONNECTORS.map((c) => c.id).join(", ")}`);
        return 1;
      }
      if (a.flags.cars) {
        let count = 0;
        for (const c of pick)
          for (const op of c.ops) {
            const car = sampleCar(c, op);
            const dir = resolve(a.flags.cars, String(car.system));
            await mkdir(dir, { recursive: true });
            await writeFile(join(dir, `${op.id}.yaml`), `# Sample car for ${c.name} (${c.id}.${op.id}). Edit the config, keep the secrets in secrets.\n` + YAML.stringify(car, { lineWidth: 0 }));
            count++;
          }
        console.log(`wrote ${count} sample car(s) to ${relative(process.cwd(), resolve(a.flags.cars))}`);
        return 0;
      }
      if (!a.pos[0]) {
        console.log(connectorList());
        console.log(`\n${CONNECTORS.length} connectors. \`switchyard connectors <id>\` shows sample cars; --docs FILE writes the reference.`);
        return 0;
      }
      for (const op of pick[0].ops) console.log(`# ${pick[0].id}.${op.id}: ${op.description}\n---\n${YAML.stringify(sampleCar(pick[0], op), { lineWidth: 0 })}`);
      return 0;
    }
    case "mcp":
      await startMcp(yardRoot);
      return -1;
    default:
      console.log(HELP);
      return a.cmd === "help" || a.cmd === "--help" ? 0 : 2;
  }
}

main().then(
  (code) => {
    if (code >= 0) process.exit(code);
  },
  (e) => {
    console.error(e instanceof Error ? e.stack : e);
    process.exit(1);
  },
);
