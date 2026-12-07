/**
 * `{{ expr }}` templates. Deliberately tiny: a dotted lookup, no functions, no
 * arithmetic, so a template can never run code and every reference can be
 * checked statically by the validator.
 *
 * A string that is exactly one `{{ expr }}` resolves to the raw value (keeps its
 * type: a number stays a number). A string with text around it interpolates.
 */

const EXPR = /\{\{\s*([a-z_]+(?:\.[A-Za-z0-9_-]+)*)\s*\}\}/g;
const WHOLE = /^\{\{\s*([a-z_]+(?:\.[A-Za-z0-9_-]+)*)\s*\}\}$/;

export type Root = "params" | "env" | "cars" | "inputs" | "secrets" | "run" | "signal";

export interface Scope {
  params?: Record<string, unknown>;
  env?: Record<string, unknown>;
  cars?: Record<string, Record<string, unknown>>;
  inputs?: Record<string, unknown>;
  /** Resolves a secret by name; may throw. Absent means secrets are not allowed here. */
  secret?: (name: string) => string;
  run?: { id: string; stamp: string };
  /** The payload of the signal that triggered a callback (callback carry only). */
  signal?: Record<string, unknown>;
}

export class TemplateError extends Error {}

/** Every `{{ expr }}` path inside a value (deep). */
export function refs(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    for (const m of value.matchAll(EXPR)) out.push(m[1]);
  } else if (Array.isArray(value)) {
    for (const v of value) refs(v, out);
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) refs(v, out);
  }
  return out;
}

export function lookup(path: string, scope: Scope): unknown {
  const [root, ...rest] = path.split(".");
  let base: unknown;
  switch (root as Root) {
    case "secrets":
      if (!scope.secret) throw new TemplateError(`secrets are only readable in car config: {{ ${path} }}`);
      if (rest.length !== 1) throw new TemplateError(`use {{ secrets.<name> }}: {{ ${path} }}`);
      return scope.secret(rest[0]);
    case "params":
    case "env":
    case "cars":
    case "inputs":
    case "run":
    case "signal":
      base = scope[root as Exclude<Root, "secrets">];
      if (base === undefined) throw new TemplateError(`{{ ${root}.* }} is not available here: {{ ${path} }}`);
      break;
    default:
      throw new TemplateError(`unknown root "${root}" in {{ ${path} }}`);
  }
  let cur: unknown = base;
  for (const key of rest) {
    if (cur === null || typeof cur !== "object" || !(key in (cur as object))) {
      throw new TemplateError(`{{ ${path} }} has no value (stopped at "${key}")`);
    }
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

export function resolve<T = unknown>(value: T, scope: Scope): unknown {
  if (typeof value === "string") {
    const whole = value.match(WHOLE);
    if (whole) return lookup(whole[1], scope);
    return value.replace(EXPR, (_m, p: string) => {
      const v = lookup(p, scope);
      return typeof v === "object" && v !== null ? JSON.stringify(v) : String(v);
    });
  }
  if (Array.isArray(value)) return value.map((v) => resolve(v, scope));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = resolve(v, scope);
    return out;
  }
  return value;
}
