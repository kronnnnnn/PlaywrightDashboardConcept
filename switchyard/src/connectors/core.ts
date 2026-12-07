/**
 * The connector core: what every third-party connector shares.
 *
 * A CONNECTOR is one service (Mailsac, Jira, Slack...): how to reach it (base
 * URL), how to sign in (auth) and the connection settings it needs. Each of its
 * OPERATIONS is registered as an adapter named "<connector>.<operation>", so a
 * car uses one exactly like a built-in adapter:
 *
 *   adapter: mailsac.find_message
 *   config:
 *     api_key: "{{ secrets.mailsac_key }}"
 *     inbox: "{{ inputs.email }}"
 *     where: { subject: { contains: "{{ inputs.reference }}" } }
 *
 * The rules every connector follows, so a run reads the same whatever it touched:
 * - Not there yet is NotArrived: a 404 for a lookup by id, or a search with no
 *   match. Inside the coupling's wait window the engine asks again; past it the
 *   handoff is broken. Anything else (401, 403, 429, 5xx) is the car failing.
 * - A search only matches what appeared after the run started (`since: run`,
 *   the default where the service reports a time), so a message left by an
 *   earlier run never passes a later one.
 * - `where` filters the results on any field: `{ "subject": { contains: "INT-1" } }`.
 *   A path through a list matches if any element does (`to.address`).
 * - `expect: none` turns a search around: the car passes only if nothing matches
 *   (no error was logged, no duplicate ticket was opened).
 * - The matched item is saved as a JSON artifact, linked from the dashboard.
 * - `base_url` overrides the service address in every connector: a region, a
 *   self-hosted instance, or a local mock in tests.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import type { CarStep } from "../schema.js";
import type { Adapter, CarContext } from "../adapters/types.js";
import { NotArrived } from "../adapters/types.js";
export { NotArrived };
import { SYSTEMS } from "../systems.js";

export type Cfg = Record<string, unknown>;

export interface Req {
  /** Step id this request is reported under. */
  step: string;
  method?: string;
  /** Path appended to the connector's base URL, or a full URL. */
  path: string;
  query?: Record<string, unknown>;
  json?: unknown;
  form?: Record<string, string>;
  headers?: Record<string, string>;
  /** 404 means "not there yet" (NotArrived) instead of a failure. */
  notFound?: boolean;
  /** Short note for the step (defaults to "METHOD path"). */
  note?: string;
}

export interface Res {
  status: number;
  body: any;
  text: string;
  headers: Record<string, string>;
}

export interface Auth {
  /** One line for the docs: how this service signs a request. */
  doc: string;
  /** The keys it reads from config. */
  keys: string[];
  headers(cfg: Cfg, x: Exec): Promise<Record<string, string>> | Record<string, string>;
}

export interface Op {
  id: string;
  /** The system this operation's cars belong to, when it differs from the connector's (Microsoft 365: mail, Teams, SharePoint). */
  system?: string;
  title: string;
  kind: "check" | "action";
  side_effects: "none" | "creates" | "updates";
  /** What it does, and when it reports NotArrived. */
  description: string;
  config: { required: string[]; optional: string[] };
  outputs: string[];
  /** Reported steps. Default: request, then match. */
  steps?: CarStep[];
  /** Example op config, shown in the docs and the examples yard. */
  sample: Cfg;
  run(x: Exec, cfg: Cfg): Promise<Record<string, unknown>>;
}

export interface Connector {
  id: string;
  system: string;
  name: string;
  /** The vendor's API reference. */
  docs: string;
  base: (cfg: Cfg) => string;
  auth: Auth;
  /** Connection settings besides the auth keys (a site, an account id). */
  connection: { required: string[]; optional: string[] };
  /** Example connection config, with env and secrets references. */
  sample: Cfg;
  ops: Op[];
}

export interface Exec {
  ctx: CarContext;
  connector: Connector;
  call(req: Req, cfg: Cfg): Promise<Res>;
  /** Filter by time (since) and `where`, apply `expect`. Throws NotArrived when nothing matches. */
  match<T>(items: T[], cfg: Cfg, opts: { what: string; time?: (item: T) => unknown; step?: string }): Promise<T[]>;
  /** Save JSON evidence as an artifact of this car. */
  save(name: string, data: unknown): Promise<void>;
}

// ── helpers used by the connector files ───────────────────────────────────

export const step = (id: string, name: string, kind: CarStep["kind"] = "action", optional = false): CarStep => ({ id, name, kind, emits: [], optional });
export const REQUEST_MATCH = [step("request", "Request"), step("match", "Find the match", "check")];

export function s(cfg: Cfg, key: string, fallback?: string): string {
  const v = cfg[key];
  if (v === undefined || v === null || v === "") {
    if (fallback !== undefined) return fallback;
    throw new Error(`config.${key} is required`);
  }
  return String(v);
}

export function n(cfg: Cfg, key: string, fallback: number): number {
  const v = cfg[key];
  return v === undefined || v === null || v === "" ? fallback : Number(v);
}

export const enc = encodeURIComponent;

/** Read a dotted path. Through a list without an index, returns every element's value. */
export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown[] = [obj];
  let spread = false;
  for (const part of path.split(".")) {
    const next: unknown[] = [];
    for (const c of cur) {
      if (c === null || c === undefined) continue;
      if (Array.isArray(c) && !/^\d+$/.test(part)) {
        spread = true;
        for (const el of c) if (el && typeof el === "object") next.push((el as Record<string, unknown>)[part]);
      } else next.push((c as Record<string, unknown>)[part]);
    }
    cur = next;
  }
  return spread ? cur.flat() : cur[0];
}

type Cond = string | number | boolean | null | { equals?: unknown; contains?: string; matches?: string; in?: unknown[]; exists?: boolean };

function test1(v: unknown, cond: Cond): boolean {
  if (cond === null || typeof cond !== "object") return v === cond || (v !== null && v !== undefined && String(v) === String(cond));
  if (cond.exists !== undefined && (v !== undefined && v !== null && v !== "") !== cond.exists) return false;
  if (cond.equals !== undefined && String(v) !== String(cond.equals)) return false;
  if (cond.contains !== undefined && !String(v ?? "").toLowerCase().includes(String(cond.contains).toLowerCase())) return false;
  if (cond.matches !== undefined && !new RegExp(cond.matches, "i").test(String(v ?? ""))) return false;
  if (cond.in !== undefined && !cond.in.map(String).includes(String(v))) return false;
  return true;
}

/** Does one item meet every condition in `where`? A list value matches if any element does. */
export function matchesWhere(item: unknown, where: Record<string, Cond> | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([path, cond]) => {
    const v = getPath(item, path);
    if (Array.isArray(v)) return cond && typeof cond === "object" && (cond as { exists?: boolean }).exists === false ? v.length === 0 : v.some((x) => test1(x, cond));
    return test1(v, cond);
  });
}

function toMs(t: unknown): number | undefined {
  if (t === undefined || t === null || t === "") return undefined;
  if (typeof t === "number") return t < 1e11 ? t * 1000 : t; // seconds or ms
  if (/^\d+(\.\d+)?$/.test(String(t))) return toMs(Number(t));
  const ms = Date.parse(String(t));
  return Number.isNaN(ms) ? undefined : ms;
}

/** `since`: "run" (the default), an ISO time, a duration ("15m", "2h", "1d") back from now, or "any". */
export function sinceMs(cfg: Cfg, ctx: CarContext): number | undefined {
  const v = cfg.since ?? "run";
  if (v === "any" || v === false) return undefined;
  if (v === "run") return Date.parse(ctx.runStartedAt) - 5_000; // a little slack for clock skew
  const d = /^(\d+)\s*([smhd])$/.exec(String(v));
  if (d) return Date.now() - Number(d[1]) * { s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[d[2] as "s"]!;
  return toMs(v);
}

/** Wait for a state: NotArrived while it is not `status` yet, a failure once it is in `fail_status`. */
export function awaitStatus(actual: unknown, cfg: Cfg, what: string): void {
  const list = (v: unknown) => (Array.isArray(v) ? v : String(v).split(",")).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
  const a = String(actual ?? "").toLowerCase();
  if (cfg.fail_status !== undefined && list(cfg.fail_status).includes(a)) throw new Error(`${what} is ${actual}`);
  if (cfg.status !== undefined && !list(cfg.status).includes(a)) throw new NotArrived(`${what} is ${actual || "(none)"}, waiting for ${list(cfg.status).join(" or ")}`);
}

/** Keys every connector op accepts on top of its own. */
export const COMMON_KEYS = ["base_url", "where", "since", "expect"];

// ── auth builders ─────────────────────────────────────────────────────────

export const bearer = (key = "api_token"): Auth => ({ doc: `Authorization: Bearer <${key}>`, keys: [key], headers: (c) => ({ authorization: `Bearer ${s(c, key)}` }) });
export const basic = (user: string, pass: string, doc?: string): Auth => ({
  doc: doc ?? `HTTP Basic: <${user}>:<${pass}>`,
  keys: [user, pass],
  headers: (c) => ({ authorization: "Basic " + Buffer.from(`${s(c, user)}:${c[pass] === undefined ? "" : s(c, pass)}`).toString("base64") }),
});
/** HTTP Basic with a computed user and password (Zendesk's "email/token", Mailgun's "api", a PAT with no user). */
export const basicAs = (user: (c: Cfg) => string, pass: (c: Cfg) => string, keys: string[], doc: string): Auth => ({
  doc,
  keys,
  headers: (c) => ({ authorization: "Basic " + Buffer.from(`${user(c)}:${pass(c)}`).toString("base64") }),
});
export const header = (name: string, key: string, prefix = ""): Auth => ({ doc: `${name}: ${prefix}<${key}>`, keys: [key], headers: (c) => ({ [name.toLowerCase()]: prefix + s(c, key) }) });
export const none: Auth = { doc: "none (the URL carries the credential)", keys: [], headers: () => ({}) };

/** OAuth 2.0 client credentials, the token cached per run. Microsoft identity platform shape. */
export function clientCredentials(tokenUrl: (c: Cfg) => string, scope: (c: Cfg) => string, doc: string): Auth {
  return {
    doc,
    keys: ["client_id", "client_secret"],
    async headers(c, x) {
      const key = `oauth:${tokenUrl(c)}:${s(c, "client_id")}`;
      let token = x.ctx.shared.get(key) as string | undefined;
      if (!token) {
        token = await x.ctx.step("authenticate", async () => {
          const res = await fetch(tokenUrl(c), {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ grant_type: "client_credentials", client_id: s(c, "client_id"), client_secret: s(c, "client_secret"), scope: scope(c) }),
            signal: x.ctx.signal,
          });
          const body = (await res.json().catch(() => ({}))) as { access_token?: string; error_description?: string };
          if (!res.ok || !body.access_token) throw new Error(`sign-in refused (HTTP ${res.status}): ${body.error_description ?? "no access_token"}`);
          return body.access_token;
        }, "client credentials");
        x.ctx.shared.set(key, token);
      }
      return { authorization: `Bearer ${token}` };
    },
  };
}

// ── the HTTP call and the adapter wrapper ─────────────────────────────────

function urlOf(connector: Connector, cfg: Cfg, req: Req): string {
  const base = String(cfg.base_url ?? connector.base(cfg)).replace(/\/$/, "");
  const u = new URL(/^https?:\/\//.test(req.path) ? req.path : base + (req.path.startsWith("/") ? "" : "/") + req.path);
  for (const [k, v] of Object.entries(req.query ?? {})) if (v !== undefined && v !== null && v !== "") u.searchParams.set(k, String(v));
  return u.toString();
}

function failureText(status: number, text: string): string {
  const hint = status === 401 ? " (sign-in refused: check the token)" : status === 403 ? " (forbidden: check the token's scopes or permissions)" : status === 429 ? " (rate limited)" : "";
  return `HTTP ${status}${hint}: ${text.replace(/\s+/g, " ").slice(0, 300)}`;
}

function makeExec(connector: Connector, ctx: CarContext): Exec {
  const x: Exec = {
    ctx,
    connector,
    async call(req, cfg) {
      const method = (req.method ?? "GET").toUpperCase();
      const url = urlOf(connector, cfg, req);
      const auth = await connector.auth.headers(cfg, x);
      const shown = new URL(url);
      for (const k of [...shown.searchParams.keys()]) if (/sig|token|key|secret|password/i.test(k)) shown.searchParams.set(k, "…");
      return ctx.step(req.step, async () => {
        const headers: Record<string, string> = { accept: "application/json", ...auth, ...(req.headers ?? {}) };
        let body: string | undefined;
        if (req.json !== undefined) {
          headers["content-type"] = "application/json";
          body = JSON.stringify(req.json);
        } else if (req.form) {
          headers["content-type"] = "application/x-www-form-urlencoded";
          body = new URLSearchParams(req.form).toString();
        }
        const res = await fetch(url, { method, headers, body, signal: ctx.signal });
        const text = method === "HEAD" ? "" : await res.text();
        let parsed: unknown = text;
        try {
          parsed = text ? JSON.parse(text) : null;
        } catch {
          /* not JSON */
        }
        if (res.status === 404 && req.notFound) throw new NotArrived(`${connector.name}: not found (${method} ${shown.pathname})`);
        if (!res.ok) throw new Error(`${connector.name} ${method} ${shown.pathname}: ${failureText(res.status, text)}`);
        return { status: res.status, body: parsed, text, headers: Object.fromEntries(res.headers.entries()) };
      }, req.note ?? `${method} ${shown.host}${shown.pathname}`);
    },
    async match(items, cfg, opts) {
      return ctx.step(opts.step ?? "match", async () => {
        const since = sinceMs(cfg, ctx);
        const fresh = since === undefined || !opts.time ? items : items.filter((it) => (toMs(opts.time!(it)) ?? Infinity) >= since);
        const found = fresh.filter((it) => matchesWhere(it, cfg.where as Record<string, Cond>));
        const expect = String(cfg.expect ?? "some");
        const scope = `${items.length} checked${since !== undefined && opts.time ? `, ${fresh.length} since ${new Date(since).toISOString().slice(11, 19)}` : ""}`;
        if (expect === "none") {
          if (found.length) throw new Error(`expected no ${opts.what}, found ${found.length} (${scope})`);
          return found;
        }
        if (!found.length) throw new NotArrived(`no ${opts.what} matched yet (${scope})`);
        if (expect === "one" && found.length > 1) throw new Error(`expected one ${opts.what}, found ${found.length}`);
        await x.save(opts.what.toLowerCase().replace(/\W+/g, "-"), found.length === 1 ? found[0] : found.slice(0, 20));
        return found;
      }, `${opts.what}${cfg.where ? " where " + Object.keys(cfg.where as object).join(", ") : ""}`);
    },
    async save(name, data) {
      try {
        await mkdir(ctx.artifactsDir, { recursive: true });
        const p = join(ctx.artifactsDir, `${connector.id}-${name}.json`);
        const text = JSON.stringify(data, null, 2);
        await writeFile(p, text.length > 262_144 ? text.slice(0, 262_144) + "\n… truncated" : text);
        ctx.artifact(relative(ctx.yardRoot, p));
      } catch {
        /* evidence is best effort */
      }
    },
  };
  return x;
}

/** The standard outputs of a search: the first match, all matches (up to 20), the count, its id. */
export function found<T>(list: T[], id: (t: T) => unknown, extra: (t: T) => Record<string, unknown> = () => ({})): Record<string, unknown> {
  const first = list[0];
  return { match: first ?? null, ...(list.length > 1 ? { matches: list.slice(0, 20) } : {}), count: list.length, id: first === undefined ? "" : String(id(first) ?? ""), ...(first === undefined ? {} : extra(first)) };
}

export function toAdapters(connector: Connector): Adapter[] {
  for (const sys of [connector.system, ...connector.ops.map((o) => o.system ?? connector.system)]) {
    if (!SYSTEMS[sys]) throw new Error(`connector ${connector.id}: system "${sys}" is not in systems.ts`);
  }
  return connector.ops.map((op) => ({
    name: `${connector.id}.${op.id}`,
    description: `${connector.name}: ${op.description}`,
    config: {
      required: [...new Set([...connector.auth.keys, ...connector.connection.required, ...op.config.required])],
      optional: [...new Set([...connector.connection.optional, ...op.config.optional, ...COMMON_KEYS])],
    },
    defaultSteps: op.steps ?? REQUEST_MATCH,
    connector: { id: connector.id, system: op.system ?? connector.system, op: op.id, side_effects: op.side_effects },
    run: (ctx, config) => op.run(makeExec(connector, ctx), config),
  }));
}
