/**
 * Logs: Datadog. The check a pipeline test wants from its logs is usually one
 * of two: "the backend logged that it processed this reference", or, with
 * `expect: none`, "no error was logged for it".
 */
import type { Auth, Connector } from "./core.js";
import { found, s, step } from "./core.js";

const ddAuth: Auth = {
  doc: "DD-API-KEY: <api_key> and DD-APPLICATION-KEY: <app_key> (the app key needs logs_read_data)",
  keys: ["api_key", "app_key"],
  headers: (c) => ({ "dd-api-key": s(c, "api_key"), "dd-application-key": s(c, "app_key") }),
};

export const datadog: Connector = {
  id: "datadog",
  system: "datadog",
  name: "Datadog",
  docs: "https://docs.datadoghq.com/api/latest/logs/#search-logs",
  base: (c) => `https://api.${s(c, "site", "datadoghq.com")}`,
  auth: ddAuth,
  connection: { required: [], optional: ["site"] },
  sample: { api_key: "{{ secrets.dd_api_key }}", app_key: "{{ secrets.dd_app_key }}", site: "datadoghq.eu" },
  ops: [
    {
      id: "find_logs",
      title: "Find log events in Datadog",
      kind: "check",
      side_effects: "none",
      description: "Searches logs (Datadog query syntax) from the run's start to now. NotArrived until a matching event is indexed (seconds); with `expect: none`, fails if any is found.",
      config: { required: ["query"], optional: [] },
      outputs: ["match", "count", "id", "message", "service", "status"],
      steps: [step("request", "Search the logs"), step("match", "Find the event", "check")],
      sample: { query: 'service:receipts-worker "{{ inputs.reference }}" status:info', where: { message: { contains: "processed" } } },
      async run(x, cfg) {
        const from = cfg.since === "any" ? "now-1h" : new Date(Date.parse(x.ctx.runStartedAt) - 5000).toISOString();
        const res = await x.call({ step: "request", method: "POST", path: "/api/v2/logs/events/search", json: { filter: { query: s(cfg, "query"), from, to: "now" }, sort: "-timestamp", page: { limit: 50 } } }, cfg);
        const items = ((res.body?.data as any[]) ?? []).map((e) => ({ id: e.id, ...e.attributes }));
        const hit = await x.match(items, cfg, { what: "log event", time: (e: any) => e.timestamp });
        return found(hit, (e: any) => e.id, (e: any) => ({ message: e.message, service: e.service, status: e.status }));
      },
    },
  ],
};

export const OBSERVABILITY = [datadog];
