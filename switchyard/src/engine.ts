/**
 * Runs one train.
 *
 *   for each car, in order:
 *     inputs  = car defaults + `with` (params/env/run) + `couple.carry` (earlier cars)
 *               + whatever a callback carried back to it
 *     config  = car config with {{ inputs / env / secrets / run }} resolved
 *     attempt the car; with `couple.wait`, retry NotArrived and unmet expectations
 *       with backoff until the window closes
 *     -> passed:  store outputs; if the car emitted a signal with a callback,
 *                 jump back to the callback's car (counted against max_returns)
 *     -> failed:  the car's own action broke (any error but NotArrived)
 *     -> broken:  the handoff never arrived, or arrived wrong
 *
 * The manifest is saved after every change so `run_status` is live.
 */
import { randomBytes } from "node:crypto";
import { join, resolve as resolvePath } from "node:path";
import { getAdapter, NotArrived, type CarContext } from "./adapters/index.js";
import type { Catalog } from "./catalog.js";
import { resolve, TemplateError, type Scope } from "./expr.js";
import { notifyOutbound } from "./outbound.js";
import type {
  CallbackRecord,
  CarRecord,
  CarSpec,
  CouplingRecord,
  Expectation,
  Manifest,
  RunStatus,
  StepRecord,
  TrainSpec,
  Trigger,
} from "./schema.js";
import { runsDir, saveManifest } from "./store.js";
import { aliasOf, stepsOf, validateTrain } from "./validate.js";

export interface RunOptions {
  catalog: Catalog;
  train: string;
  env: string;
  params?: Record<string, unknown>;
  trigger: Trigger;
  runId?: string;
  log?: (line: string) => void;
  /** Called after each manifest save (live progress for the CLI or MCP). */
  onUpdate?: (m: Manifest) => void;
  /** Skip outbound notifications (tests, dry runs). */
  quiet?: boolean;
}

export class ConfigError extends Error {}

export function newRunId(train: string): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "");
  return `${train}-${stamp}-${randomBytes(3).toString("hex")}`;
}

/** Apply defaults, check required, enum and type. Returns errors instead of throwing. */
export function checkParams(train: TrainSpec, given: Record<string, unknown>): { params: Record<string, unknown>; errors: string[] } {
  const params: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const k of Object.keys(given)) if (!(k in train.params)) errors.push(`unknown param "${k}"`);
  for (const [name, f] of Object.entries(train.params)) {
    let v = given[name] ?? f.default;
    if (v === undefined) {
      if (f.required) errors.push(`param "${name}" is required`);
      continue;
    }
    if (f.type === "number" && typeof v === "string" && v.trim() !== "" && !isNaN(Number(v))) v = Number(v);
    if (f.type === "boolean" && (v === "true" || v === "false")) v = v === "true";
    const t = Array.isArray(v) ? "array" : typeof v;
    if (f.type !== "any" && t !== f.type) errors.push(`param "${name}" should be ${f.type}, got ${t}`);
    if (f.enum && !f.enum.includes(v as never)) errors.push(`param "${name}" must be one of ${f.enum.join(", ")}`);
    params[name] = v;
  }
  return { params, errors };
}

function get(obj: unknown, path: string): unknown {
  let cur = obj;
  for (const k of path.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

/** Returns why an expectation does not hold, or undefined if it does. */
export function checkExpectation(outputs: Record<string, unknown>, e: Expectation): string | undefined {
  const v = get(outputs, e.path);
  const show = JSON.stringify(v);
  if (e.exists !== undefined && (v !== undefined && v !== null) !== e.exists) return `${e.path} ${e.exists ? "is missing" : "should not exist"}`;
  if ("equals" in e && e.equals !== undefined && JSON.stringify(v) !== JSON.stringify(e.equals)) return `${e.path} is ${show}, want ${JSON.stringify(e.equals)}`;
  if ("not_equals" in e && e.not_equals !== undefined && JSON.stringify(v) === JSON.stringify(e.not_equals)) return `${e.path} is ${show}`;
  if (e.one_of && !e.one_of.some((o) => JSON.stringify(o) === JSON.stringify(v))) return `${e.path} is ${show}, want one of ${JSON.stringify(e.one_of)}`;
  if (e.matches && !new RegExp(e.matches).test(String(v ?? ""))) return `${e.path} is ${show}, want /${e.matches}/`;
  return undefined;
}

/** Replace secret values and secret-marked fields before anything is written. */
function redactor(secretValues: Set<string>) {
  const scrub = (v: unknown): unknown => {
    if (typeof v === "string") {
      let s = v;
      for (const sv of secretValues) if (sv.length >= 4) s = s.split(sv).join("***");
      return s;
    }
    if (Array.isArray(v)) return v.map(scrub);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(x)]));
    return v;
  };
  return (values: Record<string, unknown>, fields: Record<string, { secret: boolean }> = {}) =>
    Object.fromEntries(Object.entries(values).map(([k, v]) => [k, fields[k]?.secret ? "***" : scrub(v)])) as Record<string, unknown>;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((res) => {
    const t = setTimeout(res, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), res()));
  });

export async function runTrain(opts: RunOptions): Promise<Manifest> {
  const { catalog } = opts;
  const log = opts.log ?? (() => {});
  const runId = opts.runId ?? newRunId(opts.train);
  const dir = runsDir(catalog);
  const now = () => new Date().toISOString();
  const loaded = catalog.trains.get(opts.train);
  const train = loaded?.spec;

  const m: Manifest = {
    run_id: runId,
    train: opts.train,
    train_version: train?.version ?? 0,
    env: opts.env,
    params: {},
    trigger: opts.trigger,
    status: "running",
    started_at: now(),
    cars: [],
    couplings: [],
    callbacks: [],
  };
  const save = async () => {
    await saveManifest(dir, m);
    opts.onUpdate?.(m);
  };
  const finish = async (status: RunStatus, summary: string) => {
    m.status = status;
    m.summary = summary;
    m.finished_at = now();
    await save();
    log(`${status.toUpperCase()}: ${summary}`);
    if (!opts.quiet && train) await notifyOutbound(train, m, log).catch((e) => log(`outbound: ${(e as Error).message}`));
    return m;
  };

  // ── Preflight: everything that should stop the train before it leaves ──
  if (!train) return finish("error", `no train "${opts.train}"`);
  const environment = catalog.yard.environments[opts.env];
  if (!environment) return finish("error", `no environment "${opts.env}" in yard.yaml`);
  if (!train.environments.includes(opts.env)) return finish("error", `${train.train} does not run in "${opts.env}"`);
  const problems = validateTrain(train, loaded!.file, catalog).filter((p) => p.level === "error");
  if (problems.length) return finish("error", `train is invalid: ${problems.map((p) => `${p.path}: ${p.message}`).join("; ")}`);
  const { params, errors } = checkParams(train, opts.params ?? {});
  if (errors.length) return finish("error", errors.join("; "));
  const specs = train.cars.map((tc) => catalog.cars.get(tc.use)!.spec);
  if (environment.read_only) {
    const bad = specs.filter((c) => c.side_effects !== "none").map((c) => c.car);
    if (bad.length) return finish("error", `"${opts.env}" is read_only and ${bad.join(", ")} change data`);
  }
  for (const c of specs) if (!getAdapter(c.adapter)) return finish("error", `no adapter "${c.adapter}" for ${c.car}`);

  const secretValues = new Set<string>();
  const secret = (name: string): string => {
    const ref = environment.secrets[name];
    if (!ref) throw new TemplateError(`no secret "${name}" in environment ${opts.env}`);
    const [scheme, ...rest] = ref.split(":");
    // env:NAME, or env:NAME:-fallback (shell style; for mocks and demos, never a real credential).
    const [key, fallback] = rest.join(":").split(":-");
    if (scheme !== "env") throw new TemplateError(`secret scheme "${scheme}:" needs a secrets adapter (only env: is built in)`);
    const v = process.env[key] || fallback;
    if (v === undefined || v === "") throw new TemplateError(`secret "${name}": $${key} is not set`);
    secretValues.add(v);
    return v;
  };
  const redact = redactor(secretValues);
  const trainParamFields = train.params;
  m.params = redact(params, trainParamFields);
  const run = { id: runId, stamp: m.started_at.replace(/[-:.TZ]/g, "").slice(0, 14) };

  // ── The run ──
  const shared = new Map<string, unknown>();
  const disposers: (() => Promise<void> | void)[] = [];
  const outputs: Record<string, Record<string, unknown>> = {};
  const visits: Record<string, number> = {};
  const returns: Record<string, number> = {};
  const callbackInputs: Record<string, Record<string, unknown>> = {};
  const aliases = train.cars.map(aliasOf);
  let verdict: { status: RunStatus; summary: string } | undefined;
  await save();

  try {
    let i = 0;
    while (i < train.cars.length) {
      const tc = train.cars[i];
      const car = specs[i];
      const alias = aliases[i];
      const visit = (visits[alias] = (visits[alias] ?? 0) + 1);
      const adapter = getAdapter(car.adapter)!;
      const rec: CarRecord = { alias, visit, car: car.car, system: car.system, status: "running", attempts: 0, inputs: {}, outputs: {}, steps: [], artifacts: [] };
      m.cars.push(rec);

      // Inputs: defaults, with, carry, callback.
      const inputs: Record<string, unknown> = {};
      for (const [k, f] of Object.entries(car.inputs)) if (f.default !== undefined) inputs[k] = f.default;
      const baseScope: Scope = { params, env: environment.vars, run };
      let coupling: CouplingRecord | undefined;
      try {
        Object.assign(inputs, resolve(tc.with, baseScope) as Record<string, unknown>);
        if (tc.couple) {
          const carried = resolve(tc.couple.carry, { ...baseScope, cars: outputs }) as Record<string, unknown>;
          Object.assign(inputs, carried);
          const from = [...new Set(Object.values(tc.couple.carry).flatMap((v) => [...v.matchAll(/cars\.([a-z0-9_]+)\./g)].map((x) => x[1])))];
          coupling = { from, to: alias, visit, carried: redact(carried, car.inputs), held: null, attempts: 0, waited_ms: 0 };
          m.couplings.push(coupling);
        }
      } catch (e) {
        // A missing upstream value: the handoff it depends on never happened.
        rec.status = "skipped";
        rec.error = plain((e as Error).message);
        verdict ??= { status: "broken", summary: `${alias} could not couple: ${rec.error}` };
        await save();
        i++;
        continue;
      }
      if (callbackInputs[alias]) {
        Object.assign(inputs, callbackInputs[alias]);
        delete callbackInputs[alias];
      }
      for (const [k, f] of Object.entries(car.inputs)) {
        if (f.required && inputs[k] === undefined) throw new ConfigError(`${alias}: required input "${k}" has no value`);
      }
      rec.inputs = redact(inputs, car.inputs);
      const config = resolve(car.config, { inputs, env: environment.vars, secret, run }) as Record<string, unknown>;

      // Attempts.
      const wait = tc.couple?.wait;
      const started = Date.now();
      const deadline = wait ? started + wait.timeout_s * 1000 : 0;
      let interval = (wait?.interval_s ?? 0) * 1000;
      let transientLeft = car.retries;
      rec.started_at = now();
      let result: "passed" | "failed" | "broken" = "failed";
      let reason = "";
      let emitted: { name: string; payload: Record<string, unknown> } | undefined;
      await save();

      for (;;) {
        rec.attempts++;
        if (coupling) coupling.attempts = rec.attempts;
        const steps: StepRecord[] = [];
        const artifacts: string[] = [];
        emitted = undefined;
        const ac = new AbortController();
        const artifactsDir = resolvePath(catalog.root, catalog.yard.artifacts_dir, runId, `${alias}-${visit}-${rec.attempts}`);
        const ctx: CarContext = {
          runId,
          env: opts.env,
          runStartedAt: m.started_at,
          vars: environment.vars,
          car,
          alias,
          visit,
          yardRoot: catalog.root,
          artifactsDir,
          signal: ac.signal,
          log: (s) => log(`  ${alias}: ${s}`),
          async step(id, fn, note) {
            const s: StepRecord = { id, status: "passed", started_at: now(), note };
            steps.push(s);
            const t0 = Date.now();
            try {
              return await fn();
            } catch (e) {
              s.status = "failed";
              s.note = [note, plain((e as Error).message)].filter(Boolean).join(" — ").slice(0, 500);
              throw e;
            } finally {
              s.duration_ms = Date.now() - t0;
            }
          },
          emit(name, payload = {}) {
            if (!(name in car.signals)) throw new Error(`${car.car} emitted undeclared signal "${name}"`);
            emitted = { name, payload };
          },
          artifact: (p) => void artifacts.push(p),
          shared,
          onDispose: (fn) => void disposers.push(fn),
        };
        let timer: NodeJS.Timeout | undefined;
        try {
          const out = await Promise.race([
            adapter.run(ctx, config, inputs),
            new Promise<never>((_, rej) => {
              timer = setTimeout(() => {
                ac.abort();
                rej(new Error(`timed out after ${car.timeout_s} s`));
              }, car.timeout_s * 1000);
            }),
          ]);
          clearTimeout(timer);
          const missing = Object.entries(car.outputs).filter(([k, f]) => f.required && out[k] === undefined).map(([k]) => k);
          if (missing.length) throw new Error(`did not produce required output ${missing.join(", ")}`);
          // A routed signal hands the train back: expectations are about the forward path, so they wait for the next visit.
          const routed = (emitted as { name: string } | undefined) && tc.callbacks.some((c) => c.on === (emitted as unknown as { name: string }).name);
          const unmet = routed ? [] : ((tc.couple?.expect ?? []).map((e) => checkExpectation(out, e)).filter(Boolean) as string[]);
          if (unmet.length) throw new NotArrived(`expectation not met: ${unmet.join("; ")}`);
          outputs[alias] = out;
          rec.outputs = redact(out, car.outputs);
          result = "passed";
        } catch (e) {
          clearTimeout(timer);
          ac.abort();
          reason = plain((e as Error).message);
          // By class, or by name so a car module need not import the engine.
          if (e instanceof NotArrived || (e as Error)?.name === "NotArrived") {
            if (wait && Date.now() + interval < deadline) {
              log(`  ${alias}: not yet (${reason}); retry in ${(interval / 1000).toFixed(1)} s`);
              rec.steps = finishSteps(car, steps);
              rec.artifacts.push(...artifacts);
              await save();
              await sleep(interval);
              interval = Math.min(interval * wait.backoff, wait.max_interval_s * 1000);
              continue;
            }
            result = "broken";
            if (wait) reason = `${reason} (waited ${Math.round((Date.now() - started) / 1000)} s)`;
          } else if (transientLeft > 0) {
            transientLeft--;
            log(`  ${alias}: error (${reason}); retrying`);
            rec.steps = finishSteps(car, steps);
            rec.artifacts.push(...artifacts);
            continue;
          } else {
            result = "failed";
          }
        }
        rec.steps = finishSteps(car, steps);
        rec.artifacts.push(...artifacts);
        break;
      }

      rec.duration_ms = Date.now() - started;
      if (coupling) {
        coupling.waited_ms = rec.duration_ms;
        // The handoff broke only when the value never arrived. A car that failed on its own
        // (a locator, a 500) received what it was handed: that is the car's failure, not the coupling's.
        coupling.held = result !== "broken";
        if (result === "broken") coupling.reason = reason;
      }

      if (result === "passed") {
        rec.status = "passed";
        log(`ok ${alias}${visit > 1 ? ` (visit ${visit})` : ""} ${rec.duration_ms} ms`);
        // emitted is set inside ctx.emit (a closure), which TypeScript cannot see.
        const sig = emitted as { name: string; payload: Record<string, unknown> } | undefined;
        if (sig) {
          rec.signal = { name: sig.name, payload: redact(sig.payload, car.signals[sig.name].payload) };
          const cb = tc.callbacks.find((c) => c.on === sig.name);
          if (cb) {
            const key = `${alias}:${cb.on}`;
            const n = (returns[key] = (returns[key] ?? 0) + 1);
            const cbRec: CallbackRecord = { from: alias, signal: cb.on, return_to: cb.return_to, n, carried: {}, at: now(), honoured: n <= cb.max_returns };
            m.callbacks.push(cbRec);
            if (!cbRec.honoured) {
              verdict = { status: "broken", summary: `callback limit: ${alias} signalled ${cb.on} ${n} times (max ${cb.max_returns})` };
              await save();
              break;
            }
            const carried = resolve(cb.carry, { params, env: environment.vars, run, cars: outputs, signal: sig.payload }) as Record<string, unknown>;
            const target = aliases.indexOf(cb.return_to);
            cbRec.carried = redact(carried, specs[target].inputs);
            callbackInputs[cb.return_to] = carried;
            log(`callback ${alias} --${cb.on}--> ${cb.return_to} (${n}/${cb.max_returns})`);
            await save();
            i = target;
            continue;
          }
          log(`  ${alias}: signal ${sig.name} (no callback routes it)`);
        }
        await save();
        i++;
        continue;
      }

      rec.status = "failed";
      rec.error = reason;
      if (result === "broken") {
        verdict ??= { status: "broken", summary: `coupling broke into ${alias} (${car.car}): ${reason}` };
        await save();
        if (tc.couple?.on_break === "continue") {
          i++;
          continue;
        }
      } else {
        verdict ??= { status: "failed", summary: `${alias} (${car.car}) failed: ${reason}` };
        await save();
      }
      break;
    }
    // Anything never reached is skipped, so the dashboard shows the whole train.
    for (const [j, a] of aliases.entries()) {
      if (!m.cars.some((c) => c.alias === a)) {
        m.cars.push({ alias: a, visit: 1, car: specs[j].car, system: specs[j].system, status: "skipped", attempts: 0, inputs: {}, outputs: {}, steps: [], artifacts: [] });
      }
    }
  } catch (e) {
    const msg = plain((e as Error).message);
    for (const c of m.cars) if (c.status === "running") Object.assign(c, { status: "failed", error: msg });
    verdict = { status: "error", summary: e instanceof TemplateError || e instanceof ConfigError ? msg : `engine: ${msg}` };
  } finally {
    for (const d of disposers.reverse()) await Promise.resolve(d()).catch(() => {});
  }

  if (verdict) return finish(verdict.status, verdict.summary);
  const held = m.couplings.filter((c) => c.held).length;
  const cbs = m.callbacks.length ? `, ${m.callbacks.length} callback${m.callbacks.length > 1 ? "s" : ""}` : "";
  return finish("passed", `${held}/${m.couplings.length} couplings held${cbs}`);
}

/** Declared steps the adapter never reported show as "unreported", in declared order. */
function finishSteps(car: CarSpec, reported: StepRecord[]): StepRecord[] {
  const declared = stepsOf(car);
  const out: StepRecord[] = [];
  const failedAt = reported.findIndex((s) => s.status === "failed");
  for (const d of declared) {
    const r = reported.find((s) => s.id === d.id);
    if (r) out.push(r);
    else if (failedAt < 0) out.push({ id: d.id, status: d.optional ? "skipped" : "unreported" });
  }
  for (const r of reported) if (!declared.some((d) => d.id === r.id)) out.push({ ...r, note: [r.note, "(not declared)"].filter(Boolean).join(" ") });
  return out;
}

/** Error text as it is stored: terminal colour codes (Playwright adds them) removed. */
export function plain(s: string): string {
  // eslint-disable-next-line no-control-regex
  return String(s ?? "").replace(/\u001b\[[0-9;]*m/g, "");
}
