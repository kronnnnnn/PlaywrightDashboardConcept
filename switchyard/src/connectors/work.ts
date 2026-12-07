/**
 * Work tracking and documents: Jira, ServiceNow, Zendesk, GitHub, Azure DevOps,
 * Confluence and DocuSign.
 *
 * The usual check is "the ticket exists, and is in the right state": `status`
 * names the state(s) to wait for (NotArrived until then) and `fail_status` the
 * ones that end it. Search indexes (Jira, Zendesk, GitHub) lag the write by
 * seconds to a minute; give the coupling a wait window that covers it.
 */
import type { Cfg, Connector } from "./core.js";
import { awaitStatus, basic, basicAs, bearer, enc, found, n, s, step } from "./core.js";

const SEARCH = [step("request", "Search"), step("match", "Find the record", "check")];
const LOOKUP = [step("request", "Look it up"), step("match", "Check its state", "check")];
const CREATE = [step("request", "Create it")];
const STATUS_KEYS = ["status", "fail_status"];

/** "https://acme.atlassian.net", "acme.atlassian.net" or "acme" -> https URL. */
const siteUrl = (c: Cfg, key: string, suffix: string) => {
  const v = s(c, key);
  return /^https?:\/\//.test(v) ? v.replace(/\/$/, "") : `https://${v.includes(".") ? v : v + suffix}`;
};

/** Plain text -> an Atlassian Document Format paragraph. */
const adf = (text: string) => ({ type: "doc", version: 1, content: text.split(/\n{2,}/).map((p) => ({ type: "paragraph", content: [{ type: "text", text: p }] })) });

// ── Jira ──────────────────────────────────────────────────────────────────

const atlassianAuth = basic("email", "api_token", "HTTP Basic: <email>:<api_token> (an Atlassian API token)");

export const jira: Connector = {
  id: "jira",
  system: "jira",
  name: "Jira",
  docs: "https://developer.atlassian.com/cloud/jira/platform/rest/v3/",
  base: (c) => siteUrl(c, "site", ".atlassian.net"),
  auth: atlassianAuth,
  connection: { required: ["site"], optional: [] },
  sample: { site: "acme", email: "{{ env.jira_user }}", api_token: "{{ secrets.jira_token }}" },
  ops: [
    {
      id: "find_issue",
      title: "Find a Jira issue by JQL",
      kind: "check",
      side_effects: "none",
      description: "Runs a JQL search, keeps issues created since the run started, optionally waits for a status. NotArrived until one is found (search lags creation by a few seconds).",
      config: { required: ["jql"], optional: STATUS_KEYS },
      outputs: ["match", "count", "id", "key", "summary", "status", "url"],
      steps: SEARCH,
      sample: { jql: 'project = SUP AND summary ~ "{{ inputs.reference }}"', status: "To Do,Open" },
      async run(x, cfg) {
        const res = await x.call({ step: "request", path: "/rest/api/3/search/jql", query: { jql: `${s(cfg, "jql")} ORDER BY created DESC`, fields: "summary,status,created,labels,assignee,priority", maxResults: 20 } }, cfg);
        const items = ((res.body?.issues as any[]) ?? []).map((i) => ({ ...i, summary: i.fields?.summary, status: i.fields?.status?.name, created: i.fields?.created, labels: i.fields?.labels ?? [] }));
        const hit = await x.match(items, cfg, { what: "issue", time: (i: any) => i.created });
        await x.ctx.step("match", () => awaitStatus(hit[0] && (hit[0] as any).status, cfg, `issue ${(hit[0] as any).key}`), "status");
        const site = String(cfg.base_url ?? jira.base(cfg));
        return found(hit, (i: any) => i.id, (i: any) => ({ key: i.key, summary: i.summary, status: i.status, url: `${site}/browse/${i.key}` }));
      },
    },
    {
      id: "get_issue",
      title: "Check a Jira issue's state",
      kind: "check",
      side_effects: "none",
      description: "Reads one issue by key. NotArrived on 404 or while it is not in `status` yet.",
      config: { required: ["key"], optional: STATUS_KEYS },
      outputs: ["key", "summary", "status", "assignee", "fields"],
      steps: LOOKUP,
      sample: { key: "{{ inputs.key }}", status: "Done", fail_status: "Won't Do" },
      async run(x, cfg) {
        const res = await x.call({ step: "request", path: `/rest/api/3/issue/${enc(s(cfg, "key"))}`, notFound: true }, cfg);
        const f = res.body?.fields ?? {};
        await x.ctx.step("match", () => awaitStatus(f.status?.name, cfg, `issue ${res.body.key}`), "status");
        await x.save("issue", res.body);
        return { key: res.body.key, summary: f.summary, status: f.status?.name, assignee: f.assignee?.displayName ?? "", fields: f };
      },
    },
    {
      id: "create_issue",
      title: "Create a Jira issue",
      kind: "action",
      side_effects: "creates",
      description: "Creates an issue (a test's own fixture, or the input to a workflow under test).",
      config: { required: ["project", "summary"], optional: ["issue_type", "description", "labels"] },
      outputs: ["key", "id", "url"],
      steps: CREATE,
      sample: { project: "SUP", summary: "Switchyard {{ run.id }}", issue_type: "Task", labels: ["switchyard"] },
      async run(x, cfg) {
        const fields: Record<string, unknown> = { project: { key: s(cfg, "project") }, summary: s(cfg, "summary"), issuetype: { name: s(cfg, "issue_type", "Task") } };
        if (cfg.description) fields.description = adf(String(cfg.description));
        if (cfg.labels) fields.labels = cfg.labels;
        const res = await x.call({ step: "request", method: "POST", path: "/rest/api/3/issue", json: { fields } }, cfg);
        return { key: res.body.key, id: res.body.id, url: `${String(cfg.base_url ?? jira.base(cfg))}/browse/${res.body.key}` };
      },
    },
  ],
};

// ── ServiceNow ────────────────────────────────────────────────────────────

/** "2026-12-07 10:00:00" (UTC, no zone) -> ISO. */
const snTime = (t: unknown) => (t ? String(t).replace(" ", "T") + "Z" : undefined);

export const servicenow: Connector = {
  id: "servicenow",
  system: "servicenow",
  name: "ServiceNow",
  docs: "https://developer.servicenow.com/dev.do#!/reference/api/latest/rest/c_TableAPI",
  base: (c) => siteUrl(c, "instance", ".service-now.com"),
  auth: basic("username", "password"),
  connection: { required: ["instance"], optional: [] },
  sample: { instance: "acme", username: "{{ env.snow_user }}", password: "{{ secrets.snow_password }}" },
  ops: [
    {
      id: "find_record",
      title: "Find a ServiceNow record",
      kind: "check",
      side_effects: "none",
      description: "Queries a table (incident, sc_request, change_request...) with an encoded query, keeps records created since the run started, optionally waits for a state. NotArrived until one is found.",
      config: { required: ["query"], optional: ["table", "fields", ...STATUS_KEYS] },
      outputs: ["match", "count", "id", "number", "state", "short_description"],
      steps: SEARCH,
      sample: { table: "incident", query: "short_descriptionLIKE{{ inputs.reference }}", status: "1,2" },
      async run(x, cfg) {
        const table = s(cfg, "table", "incident");
        const res = await x.call(
          { step: "request", path: `/api/now/table/${enc(table)}`, query: { sysparm_query: `${s(cfg, "query")}^ORDERBYDESCsys_created_on`, sysparm_limit: n(cfg, "limit", 20), sysparm_fields: cfg.fields ?? "sys_id,number,state,short_description,sys_created_on,assigned_to", sysparm_exclude_reference_link: "true" } },
          cfg,
        );
        const hit = await x.match((res.body?.result as any[]) ?? [], cfg, { what: `${table} record`, time: (r: any) => snTime(r.sys_created_on) });
        await x.ctx.step("match", () => awaitStatus((hit[0] as any).state, cfg, `${(hit[0] as any).number}`), "state");
        return found(hit, (r: any) => r.sys_id, (r: any) => ({ number: r.number, state: r.state, short_description: r.short_description }));
      },
    },
  ],
};

// ── Zendesk ───────────────────────────────────────────────────────────────

export const zendesk: Connector = {
  id: "zendesk",
  system: "zendesk",
  name: "Zendesk",
  docs: "https://developer.zendesk.com/api-reference/ticketing/ticket-management/search/",
  base: (c) => siteUrl(c, "subdomain", ".zendesk.com"),
  auth: basicAs((c) => `${s(c, "email")}/token`, (c) => s(c, "api_token"), ["email", "api_token"], "HTTP Basic: <email>/token:<api_token>"),
  connection: { required: ["subdomain"], optional: [] },
  sample: { subdomain: "acme", email: "{{ env.zendesk_user }}", api_token: "{{ secrets.zendesk_token }}" },
  ops: [
    {
      id: "find_ticket",
      title: "Find a Zendesk ticket",
      kind: "check",
      side_effects: "none",
      description: "Searches tickets (Zendesk search syntax), keeps those created since the run started, optionally waits for a status (new, open, pending, solved). NotArrived until one is indexed, which can take a minute or two.",
      config: { required: ["query"], optional: STATUS_KEYS },
      outputs: ["match", "count", "id", "subject", "status", "url"],
      steps: SEARCH,
      sample: { query: 'requester:{{ inputs.email }} subject:"{{ inputs.reference }}"', status: "new,open" },
      async run(x, cfg) {
        const res = await x.call({ step: "request", path: "/api/v2/search.json", query: { query: `type:ticket ${s(cfg, "query")}`, sort_by: "created_at", sort_order: "desc" } }, cfg);
        const hit = await x.match((res.body?.results as any[]) ?? [], cfg, { what: "ticket", time: (t: any) => t.created_at });
        await x.ctx.step("match", () => awaitStatus((hit[0] as any).status, cfg, `ticket ${(hit[0] as any).id}`), "status");
        const site = String(cfg.base_url ?? zendesk.base(cfg));
        return found(hit, (t: any) => t.id, (t: any) => ({ subject: t.subject, status: t.status, url: `${site}/agent/tickets/${t.id}` }));
      },
    },
  ],
};

// ── GitHub ────────────────────────────────────────────────────────────────

const GH_HEADERS = { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" };

export const github: Connector = {
  id: "github",
  system: "github",
  name: "GitHub",
  docs: "https://docs.github.com/en/rest",
  base: () => "https://api.github.com",
  auth: bearer("token"),
  connection: { required: [], optional: [] },
  sample: { token: "{{ secrets.github_token }}" },
  ops: [
    {
      id: "find_issue",
      title: "Find a GitHub issue or pull request",
      kind: "check",
      side_effects: "none",
      description: "Searches issues and pull requests (GitHub search syntax; add repo:owner/name), keeps those created since the run started. NotArrived until one is indexed.",
      config: { required: ["q"], optional: STATUS_KEYS },
      outputs: ["match", "count", "id", "number", "title", "state", "url"],
      steps: SEARCH,
      sample: { q: 'repo:acme/support is:issue "{{ inputs.reference }}" in:title' },
      async run(x, cfg) {
        const res = await x.call({ step: "request", path: "/search/issues", query: { q: s(cfg, "q"), sort: "created", order: "desc", per_page: 20 }, headers: GH_HEADERS }, cfg);
        const hit = await x.match((res.body?.items as any[]) ?? [], cfg, { what: "issue", time: (i: any) => i.created_at });
        await x.ctx.step("match", () => awaitStatus((hit[0] as any).state, cfg, `#${(hit[0] as any).number}`), "state");
        return found(hit, (i: any) => i.id, (i: any) => ({ number: i.number, title: i.title, state: i.state, url: i.html_url }));
      },
    },
    {
      id: "check_run",
      title: "Wait for a GitHub check to pass",
      kind: "check",
      side_effects: "none",
      description: "Reads the check runs on a commit (a deploy pipeline, a workflow your app triggers). NotArrived while the named check is missing or still running; fails on any conclusion but success, neutral or skipped.",
      config: { required: ["repo", "ref"], optional: ["check_name"] },
      outputs: ["match", "count", "id", "name", "status", "conclusion", "url"],
      steps: [step("request", "Read the checks"), step("match", "Find the check", "check")],
      sample: { repo: "acme/web", ref: "{{ inputs.commit }}", check_name: "deploy-staging" },
      async run(x, cfg) {
        const res = await x.call({ step: "request", path: `/repos/${s(cfg, "repo")}/commits/${enc(s(cfg, "ref"))}/check-runs`, query: { check_name: cfg.check_name, per_page: 50 }, headers: GH_HEADERS, notFound: true }, cfg);
        const hit = await x.match((res.body?.check_runs as any[]) ?? [], { since: "any", ...cfg }, { what: "check run" });
        const c: any = hit[0];
        await x.ctx.step("match", () => {
          awaitStatus(c.status, { status: "completed" }, `check ${c.name}`);
          if (!["success", "neutral", "skipped"].includes(c.conclusion)) throw new Error(`check ${c.name} concluded ${c.conclusion}`);
        }, "conclusion");
        return found(hit, (r: any) => r.id, (r: any) => ({ name: r.name, status: r.status, conclusion: r.conclusion, url: r.html_url }));
      },
    },
  ],
};

// ── Azure DevOps ──────────────────────────────────────────────────────────

export const azuredevops: Connector = {
  id: "azuredevops",
  system: "azuredevops",
  name: "Azure DevOps",
  docs: "https://learn.microsoft.com/en-us/rest/api/azure/devops/wit/",
  base: (c) => `https://dev.azure.com/${enc(s(c, "organization"))}`,
  auth: basicAs(() => "", (c) => s(c, "pat"), ["pat"], "HTTP Basic: an empty user and a personal access token (Work Items: Read)"),
  connection: { required: ["organization", "project"], optional: [] },
  sample: { organization: "acme", project: "Support", pat: "{{ secrets.ado_pat }}" },
  ops: [
    {
      id: "find_work_item",
      title: "Find an Azure DevOps work item",
      kind: "check",
      side_effects: "none",
      description: "Runs a WIQL query (the condition after WHERE), reads the work items it returns, keeps those created since the run started, optionally waits for a state. NotArrived until one is found.",
      config: { required: ["where_wiql"], optional: STATUS_KEYS },
      outputs: ["match", "count", "id", "title", "state", "type", "url"],
      steps: SEARCH,
      sample: { where_wiql: "[System.Title] CONTAINS '{{ inputs.reference }}' AND [System.WorkItemType] = 'Bug'", status: "New,Active" },
      async run(x, cfg) {
        const project = enc(s(cfg, "project"));
        const wiql = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND (${s(cfg, "where_wiql")}) ORDER BY [System.CreatedDate] DESC`;
        const q = await x.call({ step: "request", method: "POST", path: `/${project}/_apis/wit/wiql`, query: { "api-version": "7.1", $top: 20 }, json: { query: wiql } }, cfg);
        const ids = ((q.body?.workItems as any[]) ?? []).map((w) => w.id).slice(0, 20);
        let items: any[] = [];
        if (ids.length) {
          const res = await x.call({ step: "request", path: `/${project}/_apis/wit/workitems`, query: { ids: ids.join(","), fields: "System.Id,System.Title,System.State,System.WorkItemType,System.CreatedDate,System.Tags", "api-version": "7.1" }, note: `GET ${ids.length} work items` }, cfg);
          items = ((res.body?.value as any[]) ?? []).map((w) => ({ id: w.id, title: w.fields?.["System.Title"], state: w.fields?.["System.State"], type: w.fields?.["System.WorkItemType"], created: w.fields?.["System.CreatedDate"], tags: w.fields?.["System.Tags"] ?? "", url: w._links?.html?.href ?? w.url }));
        }
        const hit = await x.match(items, cfg, { what: "work item", time: (w: any) => w.created });
        await x.ctx.step("match", () => awaitStatus((hit[0] as any).state, cfg, `work item ${(hit[0] as any).id}`), "state");
        return found(hit, (w: any) => w.id, (w: any) => ({ title: w.title, state: w.state, type: w.type, url: w.url }));
      },
    },
  ],
};

// ── Confluence ────────────────────────────────────────────────────────────

export const confluence: Connector = {
  id: "confluence",
  system: "confluence",
  name: "Confluence",
  docs: "https://developer.atlassian.com/cloud/confluence/rest/v2/",
  base: (c) => siteUrl(c, "site", ".atlassian.net"),
  auth: atlassianAuth,
  connection: { required: ["site"], optional: [] },
  sample: { site: "acme", email: "{{ env.jira_user }}", api_token: "{{ secrets.jira_token }}" },
  ops: [
    {
      id: "find_page",
      title: "Find a Confluence page",
      kind: "check",
      side_effects: "none",
      description: "Looks pages up by exact title (optionally in one space), keeps those last updated since the run started; `where: { text: { contains } }` checks the body. NotArrived until it is published.",
      config: { required: ["title"], optional: ["space_id"] },
      outputs: ["match", "count", "id", "title", "version", "url", "text"],
      steps: [step("request", "Look up the page"), step("match", "Check the page", "check")],
      sample: { title: "Release notes {{ inputs.version }}", space_id: "{{ env.confluence_space }}", where: { text: { contains: "{{ inputs.reference }}" } } },
      async run(x, cfg) {
        const res = await x.call({ step: "request", path: "/wiki/api/v2/pages", query: { title: s(cfg, "title"), "space-id": cfg.space_id, "body-format": "storage", status: "current", limit: 25 } }, cfg);
        const site = String(cfg.base_url ?? confluence.base(cfg));
        const items = ((res.body?.results as any[]) ?? []).map((p) => ({ id: p.id, title: p.title, status: p.status, space_id: p.spaceId, version: p.version?.number, updated: p.version?.createdAt ?? p.createdAt, text: String(p.body?.storage?.value ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), url: p._links?.webui ? `${site}/wiki${p._links.webui}` : "" }));
        const hit = await x.match(items, cfg, { what: "page", time: (p: any) => p.updated });
        return found(hit, (p: any) => p.id, (p: any) => ({ title: p.title, version: p.version, url: p.url, text: p.text }));
      },
    },
  ],
};

// ── DocuSign ──────────────────────────────────────────────────────────────

export const docusign: Connector = {
  id: "docusign",
  system: "docusign",
  name: "DocuSign",
  docs: "https://developers.docusign.com/docs/esign-rest-api/reference/envelopes/envelopes/",
  base: (c) => String(c.base_uri ?? "https://demo.docusign.net").replace(/\/$/, ""),
  auth: bearer("access_token"),
  connection: { required: ["account_id"], optional: ["base_uri"] },
  sample: { account_id: "{{ env.docusign_account }}", access_token: "{{ secrets.docusign_token }}", base_uri: "https://demo.docusign.net" },
  ops: [
    {
      id: "get_envelope",
      title: "Check a DocuSign envelope's status",
      kind: "check",
      side_effects: "none",
      description: "Reads one envelope. Waits for `status` (default completed): NotArrived while sent or delivered; fails when declined or voided.",
      config: { required: ["envelope_id"], optional: STATUS_KEYS },
      outputs: ["id", "status", "subject", "completed"],
      steps: LOOKUP,
      sample: { envelope_id: "{{ inputs.envelope_id }}", status: "completed" },
      async run(x, cfg) {
        const res = await x.call({ step: "request", path: `/restapi/v2.1/accounts/${enc(s(cfg, "account_id"))}/envelopes/${enc(s(cfg, "envelope_id"))}`, notFound: true }, cfg);
        const e = res.body ?? {};
        await x.ctx.step("match", () => awaitStatus(e.status, { status: "completed", fail_status: "declined,voided", ...cfg }, "the envelope"), "status");
        await x.save("envelope", e);
        return { id: e.envelopeId, status: e.status, subject: e.emailSubject, completed: e.completedDateTime ?? "" };
      },
    },
    {
      id: "find_envelope",
      title: "Find a DocuSign envelope",
      kind: "check",
      side_effects: "none",
      description: "Lists envelopes changed since the run started (search_text matches subject, recipient or sender), optionally waits for a status. NotArrived until one is listed.",
      config: { required: ["search_text"], optional: STATUS_KEYS },
      outputs: ["match", "count", "id", "status", "subject"],
      steps: SEARCH,
      sample: { search_text: "{{ inputs.email }}", status: "sent,delivered,completed" },
      async run(x, cfg) {
        const from = new Date(Date.parse(x.ctx.runStartedAt) - 60_000).toISOString();
        const res = await x.call({ step: "request", path: `/restapi/v2.1/accounts/${enc(s(cfg, "account_id"))}/envelopes`, query: { from_date: from, search_text: s(cfg, "search_text"), order: "desc", count: 25 } }, cfg);
        const hit = await x.match((res.body?.envelopes as any[]) ?? [], cfg, { what: "envelope", time: (e: any) => e.createdDateTime });
        await x.ctx.step("match", () => awaitStatus((hit[0] as any).status, { fail_status: "declined,voided", ...cfg }, "the envelope"), "status");
        return found(hit, (e: any) => e.envelopeId, (e: any) => ({ status: e.status, subject: e.emailSubject }));
      },
    },
  ],
};

export const WORK = [jira, servicenow, zendesk, github, azuredevops, confluence, docusign];
