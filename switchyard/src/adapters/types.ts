import { createRequire } from "node:module";
import { join } from "node:path";
import type { CarSpec, CarStep } from "../schema.js";

/**
 * The handoff has not arrived (yet). Thrown by a check when the thing it looks
 * for is not there: no S3 object, no Salesforce row, a 404. Inside a coupling's
 * wait window the engine tries again; past it the coupling is BROKEN.
 * Any other error means the car itself FAILED.
 */
export class NotArrived extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotArrived";
  }
}

export interface CarContext {
  runId: string;
  /** When the run started (ISO). Connectors use it so a check never matches what an earlier run left behind. */
  runStartedAt: string;
  env: string;
  /** The environment's plain vars (never secrets). */
  vars: Record<string, unknown>;
  car: CarSpec;
  alias: string;
  /** 1 on the first run of this car, 2+ when a callback sent the train back to it. */
  visit: number;
  yardRoot: string;
  /** Per-visit folder for screenshots, traces, responses. */
  artifactsDir: string;
  /** Aborted when the car times out. Pass it to anything long-running. */
  signal: AbortSignal;
  log(message: string): void;
  /** Run one sub-process and record it: `await ctx.step("fill_form", () => page.fill(...))`. */
  step<T>(id: string, fn: () => Promise<T> | T, note?: string): Promise<T>;
  /** Report a signal (declared in the car's `signals`). The train may route it back as a callback. */
  emit(name: string, payload?: Record<string, unknown>): void;
  /** Register an artifact path (relative to the yard) so the manifest and dashboard link it. */
  artifact(path: string): void;
  /** Resources shared by every car of one run (a browser), closed at the end of the run. */
  shared: Map<string, unknown>;
  onDispose(fn: () => Promise<void> | void): void;
}

export interface Adapter {
  name: string;
  description: string;
  /** Config keys this adapter reads; the validator warns on others and errors on missing required ones. */
  config: { required: string[]; optional: string[] };
  /** Steps used for diagrams and reporting when a car declares none. */
  defaultSteps: CarStep[];
  /** Set for a third-party connector's operation (src/connectors). */
  connector?: { id: string; system: string; op: string; side_effects: "none" | "creates" | "updates" };
  run(ctx: CarContext, config: Record<string, unknown>, inputs: Record<string, unknown>): Promise<Record<string, unknown>>;
}

/**
 * Import a package that is an optional peer dependency (playwright, the AWS
 * SDK, jsforce). Tries a normal import, then the current project, then any
 * folder in SWITCHYARD_NODE_PATH (':'-separated). The yard runs inside an
 * existing test project, so its own node_modules is usually what answers.
 */
export async function optionalImport<T = any>(name: string, hint: string): Promise<T> {
  try {
    return (await import(name)) as T;
  } catch {
    /* fall through */
  }
  const bases = [process.cwd(), ...(process.env.SWITCHYARD_NODE_PATH ?? "").split(":").filter(Boolean)];
  for (const base of bases) {
    try {
      const req = createRequire(join(base, "noop.js"));
      return req(name) as T;
    } catch {
      /* next */
    }
  }
  throw new Error(`${name} is not installed. ${hint}`);
}

export function str(config: Record<string, unknown>, key: string, fallback?: string): string {
  const v = config[key];
  if (v === undefined || v === null || v === "") {
    if (fallback !== undefined) return fallback;
    throw new Error(`config.${key} is required`);
  }
  return String(v);
}
