/**
 * Loads a yard directory:
 *
 *   <yard>/yard.yaml            YardConfig
 *   <yard>/cars/**\/*.yaml       CarSpec, one per file (the crawler writes these)
 *   <yard>/trains/*.yaml        TrainSpec, one per file
 *   <yard>/trains/_proposed/    trains submitted through MCP, not runnable until moved up
 *   <yard>/timetable.yaml       Timetable (optional)
 *
 * Nothing throws on a bad file: every parse or schema problem becomes a
 * Problem with its file and path, so `switchyard validate` can list them all.
 */
import { readFile, readdir, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import YAML from "yaml";
import type { ZodType } from "zod";
import { CarSpec, Timetable, TrainSpec, YardConfig } from "./schema.js";

export interface Problem {
  level: "error" | "warning";
  file: string;
  path?: string;
  message: string;
}

export interface Loaded<T> {
  spec: T;
  file: string;
}

export interface Catalog {
  root: string;
  yard: YardConfig;
  cars: Map<string, Loaded<CarSpec>>;
  trains: Map<string, Loaded<TrainSpec>>;
  proposed: Map<string, Loaded<TrainSpec>>;
  timetable?: Loaded<Timetable>;
  problems: Problem[];
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function yamlFiles(dir: string, recurse: boolean, skip: string[] = []): Promise<string[]> {
  if (!(await exists(dir))) return [];
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (recurse && !skip.includes(entry.name)) out.push(...(await yamlFiles(full, true, skip)));
    } else if (/\.ya?ml$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out.sort();
}

async function parseFile<S extends ZodType>(
  root: string,
  file: string,
  schema: S,
  problems: Problem[],
): Promise<ReturnType<S["parse"]> | undefined> {
  const rel = relative(root, file);
  let raw: unknown;
  try {
    raw = YAML.parse(await readFile(file, "utf8"));
  } catch (e) {
    problems.push({ level: "error", file: rel, message: `YAML: ${(e as Error).message}` });
    return undefined;
  }
  const res = schema.safeParse(raw);
  if (!res.success) {
    for (const issue of res.error.issues) {
      problems.push({ level: "error", file: rel, path: issue.path.join("."), message: issue.message });
    }
    return undefined;
  }
  return res.data as ReturnType<S["parse"]>;
}

export async function loadYard(root: string): Promise<Catalog> {
  const problems: Problem[] = [];
  const yardFile = join(root, "yard.yaml");
  const yard = (await exists(yardFile))
    ? await parseFile(root, yardFile, YardConfig, problems)
    : (problems.push({ level: "error", file: "yard.yaml", message: "missing" }), undefined);

  const cars = new Map<string, Loaded<CarSpec>>();
  for (const file of await yamlFiles(join(root, "cars"), true)) {
    const spec = await parseFile(root, file, CarSpec, problems);
    if (!spec) continue;
    const rel = relative(root, file);
    if (cars.has(spec.car)) {
      problems.push({ level: "error", file: rel, message: `car ${spec.car} is also defined in ${cars.get(spec.car)!.file}` });
      continue;
    }
    cars.set(spec.car, { spec, file: rel });
  }

  const trains = new Map<string, Loaded<TrainSpec>>();
  const proposed = new Map<string, Loaded<TrainSpec>>();
  for (const [dir, into, recurse] of [
    [join(root, "trains"), trains, false],
    [join(root, "trains", "_proposed"), proposed, false],
  ] as const) {
    for (const file of await yamlFiles(dir, recurse)) {
      const spec = await parseFile(root, file, TrainSpec, problems);
      if (!spec) continue;
      const rel = relative(root, file);
      if (into.has(spec.train)) {
        problems.push({ level: "error", file: rel, message: `train ${spec.train} is also defined in ${into.get(spec.train)!.file}` });
        continue;
      }
      into.set(spec.train, { spec, file: rel });
    }
  }

  let timetable: Loaded<Timetable> | undefined;
  const ttFile = join(root, "timetable.yaml");
  if (await exists(ttFile)) {
    const spec = await parseFile(root, ttFile, Timetable, problems);
    if (spec) timetable = { spec, file: "timetable.yaml" };
  }

  return {
    root,
    yard: yard ?? YardConfig.parse({ yard: "invalid", environments: {} }),
    cars,
    trains,
    proposed,
    timetable,
    problems,
  };
}
