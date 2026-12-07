import type { Adapter } from "./types.js";
import { NotArrived, str } from "./types.js";

/**
 * Plain HTTP(S). For an internal status endpoint or an API Gateway route with
 * key auth. (IAM-signed API Gateway calls want a SigV4 adapter: see DESIGN.md.)
 */
export const httpAdapter: Adapter = {
  name: "http",
  description: "Makes an HTTP request; outputs status, body (parsed JSON when it is JSON), headers.",
  config: { required: ["url"], optional: ["method", "headers", "body", "ok_status", "not_arrived_status"] },
  defaultSteps: [{ id: "request", name: "HTTP request", kind: "action", emits: [], optional: false }],
  async run(ctx, config) {
    const method = String(config.method ?? "GET").toUpperCase();
    const url = str(config, "url");
    const ok = (config.ok_status as number[]) ?? [];
    const notArrived = (config.not_arrived_status as number[]) ?? [404];
    const res = await ctx.step(
      "request",
      () =>
        fetch(url, {
          method,
          headers: { "content-type": "application/json", ...((config.headers as Record<string, string>) ?? {}) },
          body: config.body === undefined ? undefined : typeof config.body === "string" ? config.body : JSON.stringify(config.body),
          signal: ctx.signal,
        }),
      `${method} ${url}`,
    );
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    if (notArrived.includes(res.status)) throw new NotArrived(`${method} ${url}: ${res.status}`);
    const good = ok.length ? ok.includes(res.status) : res.status >= 200 && res.status < 300;
    if (!good) throw new Error(`${method} ${url}: HTTP ${res.status} ${text.slice(0, 200)}`);
    return { status: res.status, body, headers: Object.fromEntries(res.headers.entries()) };
  },
};
