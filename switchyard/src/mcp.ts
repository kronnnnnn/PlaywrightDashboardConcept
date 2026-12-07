/**
 * The MCP side: people and agents ask the yard for runs and propose trains.
 *
 *   list_trains     trains open to requests, with params and environments
 *   describe_train  the design doc (Mermaid flow, handoffs, callbacks, cars)
 *   list_cars       the car catalogue (requestable cars are the building blocks)
 *   dispatch        run a train: policy-checked, returns a run id at once
 *   run_status      live status of a run, car by car
 *   get_manifest    the full manifest of a run
 *   list_runs       recent runs, filterable
 *   propose_train   submit a NEW train built from requestable cars; it is
 *                   validated and parked in trains/_proposed/ for a human to
 *                   review — never run until someone moves it into trains/
 *
 * Policy (enforced here, not by the client): a train must say
 * `requests.allowed: true`, the environment must be in `requests.environments`,
 * params are checked against the train's declared params, and at most
 * `mcp.max_concurrent_runs` requested runs are in flight.
 */
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import YAML from "yaml";
import { z } from "zod";
import { loadYard, type Catalog } from "./catalog.js";
import { designDoc } from "./diagram.js";
import { checkParams, newRunId, runTrain } from "./engine.js";
import { TrainSpec } from "./schema.js";
import { getManifest, listManifests, runsDir } from "./store.js";
import { validateTrain } from "./validate.js";

const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const fail = (msg: string) => ({ ...text(msg), isError: true });

export async function startMcp(yardRoot: string): Promise<void> {
  const who = process.env.SWITCHYARD_USER ?? "mcp-client";
  const active = new Set<string>();
  const fresh = async (): Promise<Catalog> => loadYard(yardRoot); // re-read: trains change under a running server

  const server = new McpServer({ name: "switchyard", version: "0.1.0" });

  server.registerTool(
    "list_trains",
    { description: "List trains that can be requested, with their params and the environments a request may target." },
    async () => {
      const c = await fresh();
      return text(
        [...c.trains.values()].map(({ spec: t }) => ({
          train: t.train,
          description: t.description,
          requestable: t.requests.allowed,
          request_environments: t.requests.environments,
          params: t.params,
          cars: t.cars.map((x) => x.use),
        })),
      );
    },
  );

  server.registerTool(
    "describe_train",
    { description: "The design of one train: flow diagram (Mermaid), handoffs, callbacks, and each car's steps, inputs and outputs.", inputSchema: { train: z.string() } },
    async ({ train }) => {
      const c = await fresh();
      const t = c.trains.get(train) ?? c.proposed.get(train);
      return t ? text(designDoc(t.spec, c)) : fail(`no train "${train}"`);
    },
  );

  server.registerTool(
    "list_cars",
    {
      description: "The car catalogue. Requestable cars may be used in a proposed train.",
      inputSchema: { system: z.string().optional(), requestable_only: z.boolean().optional() },
    },
    async ({ system, requestable_only }) => {
      const c = await fresh();
      return text(
        [...c.cars.values()]
          .map(({ spec }) => spec)
          .filter((s) => (!system || s.system === system) && (!requestable_only || s.requestable))
          .map((s) => ({ car: s.car, system: s.system, description: s.description, requestable: s.requestable, side_effects: s.side_effects, inputs: s.inputs, outputs: s.outputs, signals: Object.keys(s.signals), steps: s.steps.map((x) => x.name) })),
      );
    },
  );

  server.registerTool(
    "dispatch",
    {
      description: "Run a train. Returns a run id immediately; poll run_status. Refused unless the train allows requests in that environment.",
      inputSchema: {
        train: z.string(),
        env: z.string(),
        params: z.record(z.string(), z.unknown()).optional(),
        reason: z.string().max(500).describe("Why this run is wanted; recorded in the manifest."),
      },
    },
    async ({ train, env, params, reason }) => {
      const c = await fresh();
      const t = c.trains.get(train)?.spec;
      if (!t) return fail(`no train "${train}"`);
      if (!t.requests.allowed) return fail(`${train} is not open to requests (requests.allowed is false)`);
      if (!t.requests.environments.includes(env)) return fail(`${train} may be requested in: ${t.requests.environments.join(", ") || "no environment"}`);
      const { errors } = checkParams(t, params ?? {});
      if (errors.length) return fail(errors.join("; "));
      if (active.size >= c.yard.mcp.max_concurrent_runs) return fail(`${active.size} requested runs are already in flight (max ${c.yard.mcp.max_concurrent_runs}); try again shortly`);
      const runId = newRunId(train);
      active.add(runId);
      runTrain({ catalog: c, train, env, params: params ?? {}, runId, trigger: { kind: "mcp", by: who, reason } })
        .catch(() => {})
        .finally(() => active.delete(runId));
      return text({ run_id: runId, status: "running", next: "call run_status with this run_id" });
    },
  );

  server.registerTool(
    "run_status",
    { description: "Live status of a run: overall verdict and each car visit.", inputSchema: { run_id: z.string() } },
    async ({ run_id }) => {
      const c = await fresh();
      const m = await getManifest(runsDir(c), run_id);
      if (!m) return fail(`no run "${run_id}"`);
      return text({
        run_id: m.run_id,
        train: m.train,
        env: m.env,
        status: m.status,
        summary: m.summary,
        cars: m.cars.map((x) => ({ car: x.alias, visit: x.visit, status: x.status, attempts: x.attempts, error: x.error, signal: x.signal?.name })),
        callbacks: m.callbacks.map((x) => `${x.from} -${x.signal}-> ${x.return_to}`),
      });
    },
  );

  server.registerTool(
    "get_manifest",
    { description: "The full manifest of a run (inputs, outputs, steps, couplings, callbacks, artifacts). Secrets are redacted.", inputSchema: { run_id: z.string() } },
    async ({ run_id }) => {
      const c = await fresh();
      const m = await getManifest(runsDir(c), run_id);
      return m ? text(m) : fail(`no run "${run_id}"`);
    },
  );

  server.registerTool(
    "list_runs",
    {
      description: "Recent runs, newest first.",
      inputSchema: { train: z.string().optional(), status: z.string().optional(), limit: z.number().int().min(1).max(100).optional() },
    },
    async ({ train, status, limit }) => {
      const c = await fresh();
      const runs = (await listManifests(runsDir(c), { train })).filter((m) => !status || m.status === status).slice(0, limit ?? 20);
      return text(runs.map((m) => ({ run_id: m.run_id, train: m.train, env: m.env, status: m.status, started_at: m.started_at, summary: m.summary, by: m.trigger.by })));
    },
  );

  server.registerTool(
    "propose_train",
    {
      description:
        "Submit a new train as YAML, built only from requestable cars. It is validated and saved to trains/_proposed/ for human review; it cannot be dispatched until a maintainer moves it into trains/. Returns the validation result.",
      inputSchema: { yaml: z.string().max(20000), replace: z.boolean().optional() },
    },
    async ({ yaml, replace }) => {
      const c = await fresh();
      let raw: unknown;
      try {
        raw = YAML.parse(yaml);
      } catch (e) {
        return fail(`YAML: ${(e as Error).message}`);
      }
      const parsed = TrainSpec.safeParse(raw);
      if (!parsed.success) return fail(parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n"));
      const t = parsed.data;
      if (c.trains.has(t.train)) return fail(`a train named "${t.train}" already exists; pick another name`);
      const notRequestable = t.cars.filter((x) => !c.cars.get(x.use)?.spec.requestable).map((x) => x.use);
      if (notRequestable.length) return fail(`not requestable (or unknown): ${notRequestable.join(", ")}`);
      const file = join(yardRoot, "trains", "_proposed", `${t.train}.yaml`);
      const problems = validateTrain(t, `trains/_proposed/${t.train}.yaml`, c);
      if (problems.some((p) => p.level === "error")) return fail(problems.map((p) => `${p.level}: ${p.path ?? ""} ${p.message}`).join("\n"));
      const exists = await stat(file).then(() => true, () => false);
      if (exists && !replace) return fail(`a proposal "${t.train}" is already waiting; pass replace: true to overwrite it`);
      await mkdir(join(yardRoot, "trains", "_proposed"), { recursive: true });
      await writeFile(file, `# Proposed by ${who} on ${new Date().toISOString()} through MCP. Review, then move to trains/.\n${YAML.stringify(raw)}`);
      return text({ saved: `trains/_proposed/${t.train}.yaml`, warnings: problems.map((p) => `${p.path ?? ""} ${p.message}`) });
    },
  );

  await server.connect(new StdioServerTransport());
}
