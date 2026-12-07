import type { Adapter, CarContext } from "./types.js";
import { NotArrived, optionalImport, str } from "./types.js";

/**
 * Salesforce, through jsforce. Connection settings come from car config, which
 * reads them from the yard environment:
 *
 *   instance_url: "{{ env.sf_instance_url }}"
 *   access_token: "{{ secrets.sf_token }}"          # or:
 *   login_url / username / password: "{{ secrets.sf_password }}"
 *
 * One connection per run and identity (ctx.shared).
 */

async function connection(ctx: CarContext, config: Record<string, unknown>): Promise<any> {
  const jsforce = await optionalImport<any>("jsforce", "Install jsforce in the project that runs the yard, or set SWITCHYARD_NODE_PATH.");
  const Connection = jsforce.Connection ?? jsforce.default?.Connection;
  const instanceUrl = config.instance_url ? String(config.instance_url) : undefined;
  const user = config.username ? String(config.username) : undefined;
  const key = `sf:${instanceUrl ?? config.login_url}:${user ?? "token"}`;
  let conn = ctx.shared.get(key);
  if (conn) return conn;
  if (config.access_token) {
    conn = new Connection({ instanceUrl, accessToken: String(config.access_token), version: config.api_version ?? "61.0" });
  } else if (user) {
    conn = new Connection({ loginUrl: String(config.login_url ?? "https://test.salesforce.com"), version: config.api_version ?? "61.0" });
    await (conn as any).login(user, str(config, "password"));
  } else {
    throw new Error("Salesforce car needs access_token, or username and password, in config");
  }
  ctx.shared.set(key, conn);
  return conn;
}

/** SOQL literal for a bound value: strings quoted and escaped, never spliced raw. */
export function soqlLiteral(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  if (Array.isArray(v)) return `(${v.map(soqlLiteral).join(", ")})`;
  return `'${String(v).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

/** Replace `:name` binds in a query. An unknown bind is an error, not left in place. */
export function bindSoql(query: string, binds: Record<string, unknown>): string {
  return query.replace(/(?<![:\w]):([a-z_][a-z0-9_]*)/gi, (_m, name: string) => {
    if (!(name in binds)) throw new Error(`SOQL bind :${name} has no value in config.binds`);
    return soqlLiteral(binds[name]);
  });
}

const CONN_KEYS = ["instance_url", "access_token", "login_url", "username", "password", "api_version"];

export const soqlAdapter: Adapter = {
  name: "salesforce.soql",
  description: "Runs a SOQL query with :binds; NotArrived when no rows. Outputs record, records, id, count.",
  config: { required: ["query"], optional: ["binds", "expect", ...CONN_KEYS] },
  defaultSteps: [
    { id: "connect", name: "Connect", kind: "action", emits: [], optional: false },
    { id: "query", name: "SOQL query", kind: "check", emits: [], optional: false },
  ],
  async run(ctx, config) {
    const conn = await ctx.step("connect", () => connection(ctx, config));
    const q = bindSoql(str(config, "query"), (config.binds as Record<string, unknown>) ?? {});
    const res = await ctx.step("query", () => conn.query(q), q.length > 160 ? q.slice(0, 157) + "..." : q);
    const records = (res.records ?? []).map(({ attributes, ...rest }: any) => rest);
    const expect = String(config.expect ?? "some");
    if (expect !== "none" && records.length === 0) throw new NotArrived("query returned no rows");
    if (expect === "one" && records.length > 1) throw new Error(`expected one row, got ${records.length}`);
    return { records, record: records[0] ?? null, id: records[0]?.Id ?? "", count: records.length };
  },
};

export const sfRestAdapter: Adapter = {
  name: "salesforce.rest",
  description: "Calls a Salesforce REST path (Apex REST, a flow, a composite request). 404 is NotArrived.",
  config: { required: ["path"], optional: ["method", "body", ...CONN_KEYS] },
  defaultSteps: [
    { id: "connect", name: "Connect", kind: "action", emits: [], optional: false },
    { id: "request", name: "REST request", kind: "action", emits: [], optional: false },
  ],
  async run(ctx, config) {
    const conn = await ctx.step("connect", () => connection(ctx, config));
    const method = String(config.method ?? "GET").toUpperCase();
    const url = str(config, "path");
    const response = await ctx.step(
      "request",
      async () => {
        try {
          return await conn.request({
            method,
            url,
            body: config.body === undefined ? undefined : JSON.stringify(config.body),
            headers: { "content-type": "application/json" },
          });
        } catch (e: any) {
          if (e?.errorCode === "NOT_FOUND" || e?.statusCode === 404) throw new NotArrived(`${method} ${url}: not found`);
          throw e;
        }
      },
      `${method} ${url}`,
    );
    return { response };
  },
};
