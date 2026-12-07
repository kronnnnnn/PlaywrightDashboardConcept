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
 * Train shapes:
 *   group     consecutive cars with the same group run at once (fan-out); the
 *             next car waits for all of them (join)
 *   optional  a car that may fail or break without failing the run
 *   when      a condition on params / env / earlier outputs; false = skipped,
 *             and the run is unaffected. A car that carries from a car skipped
 *             this way (or from an optional car that went down) is skipped too.
 *   finally   cleanup cars, run after the main line whatever happened to it;
 *             their failures are reported but never change the status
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
  // Parallel cars save at the same time: one write at a time, in order.
  let saving: Promise<void> = Promise.resolve();
  const save = () =>
    (saving = saving.catch(() => {}).then(async () => {
      await saveManifest(dir, m);
      opts.onUpdate?.(m);
    }));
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
  const specs = [...train.cars, ...train.finally].map((tc) => catalog.cars.get(tc.use)!.spec);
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
  const all = [...train.cars, ...train.finally];
  const MAIN = train.cars.length;
  const aliases = all.map(aliasOf);
  /** Cars that did not produce outputs but must not hurt the run: a false `when`, an optional car down, a skip that follows from those. */
  const benignDown = new Map<string, string>();
  const optionalDown: string[] = [];
  const cleanupFailed: string[] = [];
  let verdict: { status: RunStatus; summary: string } | undefined;
  await save();

  type Outcome = { result: "passed" | "failed" | "broken" | "skipped"; benign: boolean; reason: string; rec: CarRecord; emitted?: { name: string; payload: Record<string, unknown> } };

  /** Runs car `i` of `all` once (attempts and waits included). Never decides the verdict. */
  const runCar = async (i: number): Promise<Outcome> => {
    const tc = all[i];
    const car = specs[i];
    const alias = aliases[i];
    const cleanup = i >= MAIN;
    const visit = (visits[alias] = (visits[alias] ?? 0) + 1);
    const adapter = getAdapter(car.adapter)!;
    const rec: CarRecord = { alias, visit, car: car.car, system: car.system, status: "running", attempts: 0, inputs: {}, outputs: {}, steps: [], artifacts: [] };
    if (tc.group) rec.group = tc.group;
    if (tc.optional) rec.optional = true;
    if (cleanup) rec.cleanup = true;
    if (tc.when) rec.when = describeWhen(tc.when);
    m.cars.push(rec);
    const skip = async (reason: string, benign: boolean): Promise<Outcome> => {
      rec.status = "skipped";
      if (benign) rec.skip_reason = reason;
      else rec.error = reason;
      await save();
      return { result: "skipped", benign, reason, rec };
    };

    const baseScope: Scope = { params, env: environment.vars, run };
    if (tc.when) {
      const why = checkExpectation({ params, env: environment.vars, cars: outputs } as Record<string, unknown>, tc.when);
      if (why) {
        log(`skip ${alias}: condition (${why})`);
        return skip(`condition not met: ${why}`, true);
      }
    }
    const from = [...new Set(Object.values(tc.couple?.carry ?? {}).flatMap((v) => [...v.matchAll(/cars\.([a-z0-9_]+)\./g)].map((x) => x[1])))];
    const downFrom = from.find((a) => benignDown.has(a) || (cleanup && !outputs[a]));
    if (downFrom) {
      const why = cleanup ? `nothing to clean up: ${downFrom} produced nothing` : `${downFrom} ${benignDown.get(downFrom)}`;
      log(`skip ${alias}: ${why}`);
      return skip(why, true);
    }

    // Inputs: defaults, with, carry, callback.
    const inputs: Record<string, unknown> = {};
    for (const [k, f] of Object.entries(car.inputs)) if (f.default !== undefined) inputs[k] = f.default;
    let coupling: CouplingRecord | undefined;
    try {
      Object.assign(inputs, resolve(tc.with, baseScope) as Record<string, unknown>);
      if (tc.couple) {
        const carried = resolve(tc.couple.carry, { ...baseScope, cars: outputs }) as Record<string, unknown>;
        Object.assign(inputs, carried);
        coupling = { from, to: alias, visit, carried: redact(carried, car.inputs), held: null, attempts: 0, waited_ms: 0 };
        m.couplings.push(coupling);
      }
    } catch (e) {
      // A missing upstream value: the handoff it depends on never happened.
      return skip(plain((e as Error).message), false);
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
        const sigName = (emitted as { name: string } | undefined)?.name;
        const routed = sigName !== undefined && tc.callbacks.some((c) => c.on === sigName);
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
    rec.status = result === "passed" ? "passed" : "failed";
    if (result !== "passed") rec.error = reason;
    if (result === "passed") log(`ok ${alias}${visit > 1 ? ` (visit ${visit})` : ""} ${rec.duration_ms} ms`);
    await save();
    return { result, benign: false, reason, rec, emitted };
  };

  /** What one finished car means for the main line: carry on, jump back (callback) or stop. */
  const judge = async (i: number, o: Outcome): Promise<"next" | "stop" | number> => {
    const tc = all[i];
    const alias = aliases[i];
    if (o.result === "skipped") {
      if (o.benign) {
        benignDown.set(alias, "was skipped");
        return "next";
      }
      verdict ??= { status: "broken", summary: `${alias} could not couple: ${o.reason}` };
      return "next";
    }
    if (o.result !== "passed" && tc.optional) {
      optionalDown.push(alias);
      benignDown.set(alias, `is optional and ${o.result === "broken" ? "broke" : "failed"}`);
      log(`  ${alias}: optional, ${o.result} (${o.reason}); the run goes on`);
      return "next";
    }
    if (o.result === "passed") {
      const sig = o.emitted;
      if (!sig) return "next";
      o.rec.signal = { name: sig.name, payload: redact(sig.payload, specs[i].signals[sig.name].payload) };
      const cb = tc.callbacks.find((c) => c.on === sig.name);
      if (!cb) {
        log(`  ${alias}: signal ${sig.name} (no callback routes it)`);
        await save();
        return "next";
      }
      const key = `${alias}:${cb.on}`;
      const n = (returns[key] = (returns[key] ?? 0) + 1);
      const cbRec: CallbackRecord = { from: alias, signal: cb.on, return_to: cb.return_to, n, carried: {}, at: now(), honoured: n <= cb.max_returns };
      m.callbacks.push(cbRec);
      if (!cbRec.honoured) {
        verdict = { status: "broken", summary: `callback limit: ${alias} signalled ${cb.on} ${n} times (max ${cb.max_returns})` };
        await save();
        return "stop";
      }
      const carried = resolve(cb.carry, { params, env: environment.vars, run, cars: outputs, signal: sig.payload }) as Record<string, unknown>;
      const target = aliases.indexOf(cb.return_to);
      cbRec.carried = redact(carried, specs[target].inputs);
      callbackInputs[cb.return_to] = carried;
      log(`callback ${alias} --${cb.on}--> ${cb.return_to} (${n}/${cb.max_returns})`);
      await save();
      return target;
    }
    if (o.result === "broken") {
      verdict ??= { status: "broken", summary: `coupling broke into ${alias} (${specs[i].car}): ${o.reason}` };
      return tc.couple?.on_break === "continue" ? "next" : "stop";
    }
    verdict ??= { status: "failed", summary: `${alias} (${specs[i].car}) failed: ${o.reason}` };
    return "stop";
  };

  try {
    let i = 0;
    while (i < MAIN) {
      // A group: this car and the consecutive ones with the same group leave together.
      let last = i;
      const g = all[i].group;
      if (g) while (last + 1 < MAIN && all[last + 1].group === g) last++;
      const idx = Array.from({ length: last - i + 1 }, (_, k) => i + k);
      if (idx.length > 1) log(`fan out ${g}: ${idx.map((k) => aliases[k]).join(", ")}`);
      const settled = await Promise.allSettled(idx.map((k) => runCar(k)));
      const thrown = settled.find((s) => s.status === "rejected") as PromiseRejectedResult | undefined;
      if (thrown) throw thrown.reason;
      let stop = false;
      let jump: number | undefined;
      for (const [n, s] of settled.entries()) {
        const next = await judge(idx[n], (s as PromiseFulfilledResult<Outcome>).value);
        if (next === "stop") stop = true;
        else if (typeof next === "number") jump = next;
      }
      if (idx.length > 1) log(`join ${g}`);
      if (stop) break;
      i = jump ?? last + 1;
    }
  } catch (e) {
    const msg = plain((e as Error).message);
    for (const c of m.cars) if (c.status === "running") Object.assign(c, { status: "failed", error: msg });
    verdict = { status: "error", summary: e instanceof TemplateError || e instanceof ConfigError ? msg : `engine: ${msg}` };
  }
  // Anything on the main line never reached is skipped, so the dashboard shows the whole train.
  for (let j = 0; j < MAIN; j++) {
    const a = aliases[j];
    if (!m.cars.some((c) => c.alias === a)) {
      const r: CarRecord = { alias: a, visit: 1, car: specs[j].car, system: specs[j].system, status: "skipped", attempts: 0, inputs: {}, outputs: {}, steps: [], artifacts: [] };
      if (all[j].group) r.group = all[j].group;
      if (all[j].optional) r.optional = true;
      if (all[j].when) r.when = describeWhen(all[j].when!);
      m.cars.push(r);
    }
  }

  // Cleanup: always, in order, before the disposers close browsers and connections.
  try {
    for (let i = MAIN; i < all.length; i++) {
      try {
        const o = await runCar(i);
        if (o.result === "skipped" && !o.benign) {
          o.rec.skip_reason = `nothing to clean up: ${o.reason}`;
          delete o.rec.error;
        } else if (o.result === "failed" || o.result === "broken") {
          cleanupFailed.push(aliases[i]);
        }
      } catch (e) {
        const msg = plain((e as Error).message);
        for (const c of m.cars) if (c.status === "running") Object.assign(c, { status: "failed", error: msg });
        cleanupFailed.push(aliases[i]);
      }
    }
  } finally {
    for (const d of disposers.reverse()) await Promise.resolve(d()).catch(() => {});
  }

  const notes = [
    ...optionalDown.map((a) => `optional ${a} did not pass`),
    ...(cleanupFailed.length ? [`cleanup ${cleanupFailed.join(", ")} failed`] : []),
  ];
  const tail = notes.length ? `; ${notes.join("; ")}` : "";
  if (verdict) return finish(verdict.status, verdict.summary + tail);
  const held = m.couplings.filter((c) => c.held).length;
  const cbs = m.callbacks.length ? `, ${m.callbacks.length} callback${m.callbacks.length > 1 ? "s" : ""}` : "";
  const skipped = m.cars.filter((c) => c.skip_reason && !c.cleanup).length;
  return finish("passed", `${held}/${m.couplings.length} couplings held${cbs}${skipped ? `, ${skipped} skipped by condition` : ""}${tail}`);
}

/** A condition as one line of text. */
export function describeWhen(e: Expectation): string {
  if (e.exists !== undefined) return `${e.path} ${e.exists ? "exists" : "does not exist"}`;
  if (e.equals !== undefined) return `${e.path} is ${JSON.stringify(e.equals)}`;
  if (e.not_equals !== undefined) return `${e.path} is not ${JSON.stringify(e.not_equals)}`;
  if (e.one_of) return `${e.path} is one of ${e.one_of.map((v) => JSON.stringify(v)).join(", ")}`;
  if (e.matches) return `${e.path} matches /${e.matches}/`;
  return e.path;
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
