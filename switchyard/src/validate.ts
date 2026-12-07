/**
 * Static checks: everything that can be known about a train without running it.
 * A train that passes here can only fail on what the systems actually do.
 */
import { getAdapter } from "./adapters/index.js";
import { CONNECTORS } from "./connectors/index.js";
import { systemName } from "./systems.js";
import type { Catalog, Problem } from "./catalog.js";
import { refs } from "./expr.js";
import type { CarSpec, CarStep, TrainCar, TrainSpec } from "./schema.js";

export function aliasOf(tc: TrainCar): string {
  return tc.as ?? tc.use.split(".").pop()!.replace(/-/g, "_");
}

/** The car's declared steps, or its adapter's defaults. */
export function stepsOf(car: CarSpec): CarStep[] {
  if (car.steps.length) return car.steps;
  return getAdapter(car.adapter)?.defaultSteps ?? [{ id: "run", name: "Run", kind: "action", emits: [], optional: false }];
}

function rootOf(ref: string): string {
  return ref.split(".")[0];
}

export function validateCar(car: CarSpec, file: string): Problem[] {
  const out: Problem[] = [];
  const err = (path: string, message: string) => out.push({ level: "error", file, path, message });
  const warn = (path: string, message: string) => out.push({ level: "warning", file, path, message });

  const adapter = getAdapter(car.adapter);
  if (!adapter) {
    err("adapter", `unknown adapter "${car.adapter}" (register it with registerAdapter before running)`);
  } else {
    for (const k of adapter.config.required) if (!(k in car.config)) err(`config.${k}`, `required by ${adapter.name}`);
    const known = new Set([...adapter.config.required, ...adapter.config.optional]);
    for (const k of Object.keys(car.config)) if (!known.has(k)) warn(`config.${k}`, `not read by ${adapter.name}`);
    const c = adapter.connector;
    if (c) {
      if (car.system !== c.system) warn("system", `${adapter.name} reads ${systemName(c.system)}; this car says system "${car.system}", so the dashboard will draw and colour it as that`);
      if (c.side_effects !== "none" && car.side_effects === "none") err("side_effects", `${adapter.name} ${c.side_effects} data in ${systemName(c.system)}: declare side_effects: ${c.side_effects} (read-only environments then refuse it)`);
      const conn = CONNECTORS.find((k) => k.id === c.id);
      for (const k of conn?.auth.keys ?? []) {
        const v = car.config[k];
        if (typeof v === "string" && v && !/\{\{\s*(secrets|env)\./.test(v)) warn(`config.${k}`, "a credential written into the car: read it from {{ secrets.<name> }}");
      }
    }
  }
  for (const r of refs(car.config)) {
    const root = rootOf(r);
    if (!["inputs", "env", "secrets", "run"].includes(root)) {
      err("config", `{{ ${r} }}: car config may read inputs, env, secrets, run`);
    } else if (root === "inputs" && !(r.split(".")[1] in car.inputs)) {
      err("config", `{{ ${r} }}: no input "${r.split(".")[1]}" declared`);
    }
  }
  const ids = new Set<string>();
  car.steps.forEach((s, i) => {
    if (ids.has(s.id)) err(`steps.${i}.id`, `duplicate step id "${s.id}"`);
    ids.add(s.id);
    for (const sig of s.emits) if (!(sig in car.signals)) err(`steps.${i}.emits`, `signal "${sig}" is not declared in signals`);
  });
  for (const sig of Object.keys(car.signals)) {
    if (car.steps.length && !car.steps.some((s) => s.emits.includes(sig))) {
      warn(`signals.${sig}`, "no step emits it: the diagram will hang it off the last step");
    }
  }
  return out;
}

export function validateTrain(train: TrainSpec, file: string, catalog: Catalog): Problem[] {
  const out: Problem[] = [];
  const err = (path: string, message: string) => out.push({ level: "error", file, path, message });
  const warn = (path: string, message: string) => out.push({ level: "warning", file, path, message });

  for (const e of train.environments) if (!(e in catalog.yard.environments)) err("environments", `"${e}" is not in yard.yaml`);
  for (const e of train.requests.environments) {
    if (!train.environments.includes(e)) err("requests.environments", `"${e}" is not one of the train's environments`);
    if (catalog.yard.environments[e]?.read_only === false && /prod/i.test(e)) {
      warn("requests.environments", `"${e}" looks like production and is open to MCP requests`);
    }
  }

  const seen = new Map<string, { index: number; car: CarSpec | undefined }>();
  const MAIN = train.cars.length;
  const all = [...train.cars, ...train.finally];
  const groupOf = (alias: string) => all.find((o) => aliasOf(o) === alias)?.group;
  const optionalAliases = new Set(all.filter((o) => o.optional).map(aliasOf));
  // Group members must stand together: a group is one fan-out, then one join.
  const closed = new Set<string>();
  train.cars.forEach((tc, i) => {
    const prev = train.cars[i - 1]?.group;
    if (prev && prev !== tc.group) closed.add(prev);
    if (tc.group && closed.has(tc.group)) err(`cars.${i}.group`, `group "${tc.group}" is split: its cars must be next to each other`);
  });
  const sizes = new Map<string, number>();
  for (const c of train.cars) if (c.group) sizes.set(c.group, (sizes.get(c.group) ?? 0) + 1);
  for (const [g, n] of sizes) if (n < 2) warn("cars", `group "${g}" has one car: a group runs cars side by side`);
  all.forEach((tc, i) => {
    const cleanup = i >= MAIN;
    const at = cleanup ? `finally.${i - MAIN}` : `cars.${i}`;
    const alias = aliasOf(tc);
    const car = catalog.cars.get(tc.use)?.spec;
    if (!car) err(`${at}.use`, `no car "${tc.use}" in cars/`);
    if (seen.has(alias)) err(`${at}.as`, `alias "${alias}" is used twice: give one an "as"`);

    const firstLeg = !cleanup && (i === 0 || (!!tc.group && train.cars.slice(0, i).every((o) => o.group === tc.group)));
    if (firstLeg && tc.couple) err(`${at}.couple`, "the first car has nothing to couple to");
    if (!cleanup && !firstLeg && !tc.couple && !tc.group) warn(at, "no coupling: this car takes nothing from the cars before it");
    if (cleanup && tc.group) err(`${at}.group`, "cleanup cars run one after another: no groups in finally");
    if (cleanup && tc.optional) warn(`${at}.optional`, "a cleanup car never fails the run anyway");
    if (tc.group && tc.callbacks.length) err(`${at}.callbacks`, "a car in a parallel group cannot send the train back");
    if (cleanup && tc.callbacks.length) err(`${at}.callbacks`, "a cleanup car cannot send the train back");
    if (tc.when) {
      const [root, second] = tc.when.path.split(".");
      if (!["params", "env", "cars"].includes(root)) err(`${at}.when.path`, `"${tc.when.path}": a condition reads params., env. or cars.<alias>.`);
      else if (root === "params" && !(second in train.params)) err(`${at}.when.path`, `no train param "${second}"`);
      else if (root === "cars") {
        const src = seen.get(second);
        if (!src) err(`${at}.when.path`, `"${second}" is not an earlier car`);
        else if (tc.group && groupOf(second) === tc.group) err(`${at}.when.path`, `"${second}" runs alongside this car in group "${tc.group}"`);
      }
    }

    if (car) {
      if (train.requests.allowed && !car.requestable) {
        err(`${at}.use`, `train is open to MCP requests but car ${car.car} is not requestable`);
      }
      for (const e of train.environments) {
        if (catalog.yard.environments[e]?.read_only && car.side_effects !== "none") {
          warn(`${at}.use`, `${car.car} ${car.side_effects} data and "${e}" is read_only: the run will refuse it there`);
        }
      }
      const withKeys = Object.keys(tc.with);
      const carryKeys = Object.keys(tc.couple?.carry ?? {});
      for (const k of [...withKeys, ...carryKeys]) if (!(k in car.inputs)) err(at, `"${k}" is not an input of ${car.car}`);
      for (const k of withKeys) if (carryKeys.includes(k)) err(at, `"${k}" is set in both with and couple.carry`);
      for (const [name, f] of Object.entries(car.inputs)) {
        if (f.required && f.default === undefined && !withKeys.includes(name) && !carryKeys.includes(name)) {
          // A callback-only input is fine if every callback into this car provides it.
          const fromCallbacks = train.cars.some((o) => o.callbacks.some((cb) => cb.return_to === alias && name in cb.carry));
          err(at, `required input "${name}" of ${car.car} is not provided${fromCallbacks ? " on the first visit" : ""}`);
        }
      }
      for (const r of refs(tc.with)) {
        const root = rootOf(r);
        if (root === "cars") err(`${at}.with`, `{{ ${r} }}: a value from another car is a handoff: put it in couple.carry`);
        else if (!["params", "env", "run"].includes(root)) err(`${at}.with`, `{{ ${r} }}: with may read params, env, run`);
        else if (root === "params" && !(r.split(".")[1] in train.params)) err(`${at}.with`, `{{ ${r} }}: no train param "${r.split(".")[1]}"`);
      }
      for (const [k, v] of Object.entries(tc.couple?.carry ?? {})) {
        const rs = refs(v);
        if (!rs.length) err(`${at}.couple.carry.${k}`, "carry must reference an earlier car: {{ cars.<alias>.<output> }}");
        for (const r of rs) {
          checkCarRef(r, `${at}.couple.carry.${k}`, seen, catalog, err);
          const src = r.split(".")[1];
          if (tc.group && groupOf(src) === tc.group && seen.has(src)) err(`${at}.couple.carry.${k}`, `{{ ${r} }}: "${src}" runs alongside this car in group "${tc.group}": it cannot hand anything over yet`);
          if (!cleanup && !tc.optional && optionalAliases.has(src)) warn(`${at}.couple.carry.${k}`, `{{ ${r} }}: "${src}" is optional: when it goes down this car is skipped`);
        }
      }
      for (const [j, ex] of (tc.couple?.expect ?? []).entries()) {
        const head = ex.path.split(".")[0];
        if (!(head in car.outputs)) warn(`${at}.couple.expect.${j}`, `"${head}" is not a declared output of ${car.car}`);
      }
      for (const [j, cb] of tc.callbacks.entries()) {
        const p = `${at}.callbacks.${j}`;
        const sig = car.signals[cb.on];
        if (!sig) err(`${p}.on`, `${car.car} does not declare signal "${cb.on}"`);
        const target = seen.get(cb.return_to);
        if (target && train.cars[target.index]?.group) err(`${p}.return_to`, `"${cb.return_to}" is in a parallel group: a callback cannot return into one`);
        if (!target) {
          err(`${p}.return_to`, cb.return_to === alias ? "a car cannot call back to itself" : `"${cb.return_to}" is not an earlier car in this train`);
          continue;
        }
        for (const [k, v] of Object.entries(cb.carry)) {
          if (target.car && !(k in target.car.inputs)) err(`${p}.carry.${k}`, `"${k}" is not an input of ${target.car.car}`);
          for (const r of refs(v)) {
            const root = rootOf(r);
            if (root === "signal") {
              if (sig && !(r.split(".")[1] in sig.payload)) err(`${p}.carry.${k}`, `{{ ${r} }}: signal "${cb.on}" has no payload field "${r.split(".")[1]}"`);
            } else if (root === "cars") {
              checkCarRef(r, `${p}.carry.${k}`, new Map([...seen, [alias, { index: i, car }]]), catalog, err);
            } else if (!["params", "env", "run"].includes(root)) {
              err(`${p}.carry.${k}`, `{{ ${r} }}: callback carry may read signal, cars, params, env, run`);
            }
          }
        }
      }
    }
    seen.set(alias, { index: i, car });
  });
  return out;
}

function checkCarRef(
  r: string,
  path: string,
  earlier: Map<string, { index: number; car: CarSpec | undefined }>,
  _catalog: Catalog,
  err: (p: string, m: string) => void,
): void {
  const [root, alias, output] = r.split(".");
  if (root !== "cars" || !alias || !output) {
    err(path, `{{ ${r} }}: expected {{ cars.<alias>.<output> }}`);
    return;
  }
  const src = earlier.get(alias);
  if (!src) {
    err(path, `{{ ${r} }}: "${alias}" is not an earlier car`);
    return;
  }
  if (src.car && !(output in src.car.outputs)) err(path, `{{ ${r} }}: ${src.car.car} has no output "${output}"`);
}

/** Every problem in a yard: load, cars, trains, proposed trains, timetable. */
export function validateYard(catalog: Catalog): Problem[] {
  const out = [...catalog.problems];
  for (const { spec, file } of catalog.cars.values()) out.push(...validateCar(spec, file));
  for (const { spec, file } of catalog.trains.values()) out.push(...validateTrain(spec, file, catalog));
  for (const { spec, file } of catalog.proposed.values()) out.push(...validateTrain(spec, file, catalog));
  if (catalog.timetable) {
    catalog.timetable.spec.entries.forEach((e, i) => {
      const t = catalog.trains.get(e.train)?.spec;
      if (!t) out.push({ level: "error", file: catalog.timetable!.file, path: `entries.${i}.train`, message: `no train "${e.train}"` });
      else if (!t.environments.includes(e.env)) {
        out.push({ level: "error", file: catalog.timetable!.file, path: `entries.${i}.env`, message: `${e.train} does not run in "${e.env}"` });
      }
      if (e.cron.trim().split(/\s+/).length !== 5) {
        out.push({ level: "error", file: catalog.timetable!.file, path: `entries.${i}.cron`, message: "cron needs 5 fields" });
      }
    });
  }
  return out;
}
