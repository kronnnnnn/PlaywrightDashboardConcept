/**
 * Business systems: HubSpot (CRM), Stripe (payments) and Okta (identity).
 * (Salesforce is the built-in salesforce.soql / salesforce.rest adapters.)
 */
import type { Connector } from "./core.js";
import { awaitStatus, bearer, enc, found, header, s, step } from "./core.js";

const SEARCH = [step("request", "Search"), step("match", "Find the record", "check")];

// ── HubSpot ───────────────────────────────────────────────────────────────

export const hubspot: Connector = {
  id: "hubspot",
  system: "hubspot",
  name: "HubSpot",
  docs: "https://developers.hubspot.com/docs/api/crm/search",
  base: () => "https://api.hubapi.com",
  auth: bearer("access_token"),
  connection: { required: [], optional: [] },
  sample: { access_token: "{{ secrets.hubspot_token }}" },
  ops: [
    {
      id: "find_record",
      title: "Find a HubSpot CRM record",
      kind: "check",
      side_effects: "none",
      description: "Searches a CRM object (contacts, companies, deals, tickets) with equality filters, keeps records created since the run started. NotArrived until one is found; the search index lags a write by a few seconds.",
      config: { required: ["filters"], optional: ["object", "properties"] },
      outputs: ["match", "count", "id", "properties"],
      steps: SEARCH,
      sample: { object: "contacts", filters: { email: "{{ inputs.email }}" }, properties: ["email", "lifecyclestage", "hs_lead_status"], where: { "properties.lifecyclestage": "lead" } },
      async run(x, cfg) {
        const object = s(cfg, "object", "contacts");
        const filters = Object.entries((cfg.filters as Record<string, unknown>) ?? {}).map(([propertyName, value]) => ({ propertyName, operator: "EQ", value: String(value) }));
        const properties = (cfg.properties as string[]) ?? [];
        const res = await x.call(
          { step: "request", method: "POST", path: `/crm/v3/objects/${enc(object)}/search`, json: { filterGroups: [{ filters }], properties: [...new Set([...properties, "createdate", "hs_createdate"])], sorts: [{ propertyName: "createdate", direction: "DESCENDING" }], limit: 20 } },
          cfg,
        );
        const hit = await x.match((res.body?.results as any[]) ?? [], cfg, { what: object.replace(/s$/, ""), time: (r: any) => r.createdAt ?? r.properties?.createdate });
        return found(hit, (r: any) => r.id, (r: any) => ({ properties: r.properties }));
      },
    },
  ],
};

// ── Stripe ────────────────────────────────────────────────────────────────

export const stripe: Connector = {
  id: "stripe",
  system: "stripe",
  name: "Stripe",
  docs: "https://docs.stripe.com/search",
  base: () => "https://api.stripe.com",
  auth: bearer("secret_key"),
  connection: { required: [], optional: [] },
  sample: { secret_key: "{{ secrets.stripe_test_key }}" },
  ops: [
    {
      id: "find_payment",
      title: "Find a Stripe payment",
      kind: "check",
      side_effects: "none",
      description: "Searches a resource (payment_intents, charges, customers, subscriptions, invoices) with Stripe's search query language, keeps objects created since the run started, waits for `status` (default succeeded for payments). NotArrived until found; search lags writes by up to a minute. Use a test-mode key (sk_test_) or a restricted read key.",
      config: { required: ["query"], optional: ["resource", ...["status", "fail_status"]] },
      outputs: ["match", "count", "id", "status", "amount", "currency"],
      steps: SEARCH,
      sample: { resource: "payment_intents", query: "metadata['order_ref']:'{{ inputs.reference }}'", status: "succeeded", fail_status: "canceled" },
      async run(x, cfg) {
        const resource = s(cfg, "resource", "payment_intents");
        const res = await x.call({ step: "request", path: `/v1/${enc(resource)}/search`, query: { query: s(cfg, "query"), limit: 20 } }, cfg);
        const hit = await x.match((res.body?.data as any[]) ?? [], cfg, { what: resource.replace(/_/g, " ").replace(/s$/, ""), time: (o: any) => o.created });
        const o: any = hit[0];
        const payment = /payment_intents|charges/.test(resource);
        await x.ctx.step("match", () => awaitStatus(o.status, { ...(payment ? { status: "succeeded" } : {}), ...cfg }, `${o.id}`), "status");
        return found(hit, (o: any) => o.id, (o: any) => ({ status: o.status ?? "", amount: o.amount ?? o.amount_due ?? null, currency: o.currency ?? "" }));
      },
    },
  ],
};

// ── Okta ──────────────────────────────────────────────────────────────────

export const okta: Connector = {
  id: "okta",
  system: "okta",
  name: "Okta",
  docs: "https://developer.okta.com/docs/api/openapi/okta-management/management/tag/User/",
  base: (c) => `https://${s(c, "domain").replace(/^https?:\/\//, "").replace(/\/$/, "")}`,
  auth: header("Authorization", "api_token", "SSWS "),
  connection: { required: ["domain"], optional: [] },
  sample: { domain: "acme.okta.com", api_token: "{{ secrets.okta_token }}" },
  ops: [
    {
      id: "get_user",
      title: "Check an Okta user",
      kind: "check",
      side_effects: "none",
      description: "Reads a user by login or id. NotArrived on 404 (not provisioned yet) or while not in `status` (STAGED, PROVISIONED, ACTIVE...); `fail_status` ends it (SUSPENDED, DEPROVISIONED).",
      config: { required: ["login"], optional: ["status", "fail_status"] },
      outputs: ["id", "status", "login", "profile", "created"],
      steps: [step("request", "Look up the user"), step("match", "Check the account state", "check")],
      sample: { login: "{{ inputs.email }}", status: "PROVISIONED,ACTIVE", fail_status: "SUSPENDED,DEPROVISIONED" },
      async run(x, cfg) {
        const res = await x.call({ step: "request", path: `/api/v1/users/${enc(s(cfg, "login"))}`, notFound: true }, cfg);
        const u = res.body ?? {};
        await x.ctx.step("match", () => awaitStatus(u.status, cfg, `user ${u.profile?.login ?? ""}`), "status");
        const [hit] = await x.match([u], { since: "any", ...cfg }, { what: "user" });
        return { id: hit.id, status: hit.status, login: hit.profile?.login, profile: hit.profile, created: hit.created };
      },
    },
  ],
};

export const BUSINESS = [hubspot, stripe, okta];
