import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { Adapter, CarContext } from "./types.js";
import { str } from "./types.js";

/** Load `export` from a module path relative to the yard. Cached per path by Node. */
export async function loadExport(ctx: CarContext, config: Record<string, unknown>): Promise<Function> {
  const file = str(config, "module");
  const name = str(config, "export", "default");
  const full = isAbsolute(file) ? file : resolve(ctx.yardRoot, file);
  const mod = await import(pathToFileURL(full).href);
  const fn = mod[name];
  if (typeof fn !== "function") throw new Error(`${file} has no exported function "${name}"`);
  return fn;
}

/**
 * Your own code as a car: `export default async function (inputs, ctx) { ... return outputs }`.
 * Use ctx.step() for each sub-process, throw NotArrived when a handoff is not there yet,
 * ctx.emit() for a signal.
 */
export const moduleAdapter: Adapter = {
  name: "module",
  description: "Calls an exported function (inputs, ctx) => outputs from a JS/TS module in the yard.",
  config: { required: ["module"], optional: ["export"] },
  defaultSteps: [{ id: "run", name: "Run module", kind: "action", emits: [], optional: false }],
  async run(ctx, config, inputs) {
    const fn = await loadExport(ctx, config);
    const out = await fn(inputs, ctx);
    return (out ?? {}) as Record<string, unknown>;
  },
};
