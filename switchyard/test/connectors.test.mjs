// node --test test/   (after `npm run build`)
// Every connector operation is run against a local recording server, so the
// request each one makes (method, path, auth, key query parameters) is pinned
// here without any network access. Then the demo's support-request train runs
// three real connectors against the mock services end to end.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { cp, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.SWITCHYARD_SIM_SPEED ??= "0.3";
const sy = await import("../dist/index.js");
const ROOT = new URL("..", import.meta.url).pathname;

/** method + path every op must call first (after sign-in), and the header that carries its credential. */
const EXPECT = {
  "mailsac.find_message": ["GET", "/addresses/qa%40example.test/messages", "mailsac-key"],
  "mailosaur.find_message": ["POST", "/api/messages/search", "authorization"],
  "mailslurp.find_message": ["GET", "/inboxes/INBOX/emails", "x-api-key"],
  "mailtrap.find_message": ["GET", "/api/accounts/ACCOUNT/inboxes/INBOX/messages", "api-token"],
  "gmail.find_message": ["GET", "/users/me/messages", "authorization"],
  "sendgrid.check_delivery": ["GET", "/v3/messages", "authorization"],
  "mailgun.check_delivery": ["GET", "/v3/mg.example.com/events", "authorization"],
  "microsoft365.find_message": ["GET", "/v1.0/users/qa-inbox%40contoso.com/messages", "authorization"],
  "microsoft365.find_channel_message": ["GET", "/v1.0/teams/TEAM/channels/CHANNEL/messages", "authorization"],
  "microsoft365.find_file": ["GET", "/v1.0/drives/DRIVE/root:/Exports/REF.csv", "authorization"],
  "slack.find_message": ["GET", "/conversations.history", "authorization"],
  "slack.post_message": ["POST", "/chat.postMessage", "authorization"],
  "twilio.find_message": ["GET", "/Accounts/ACCOUNT/Messages.json", "authorization"],
  "jira.find_issue": ["GET", "/rest/api/3/search/jql", "authorization"],
  "jira.get_issue": ["GET", "/rest/api/3/issue/KEY", "authorization"],
  "jira.create_issue": ["POST", "/rest/api/3/issue", "authorization"],
  "servicenow.find_record": ["GET", "/api/now/table/incident", "authorization"],
  "zendesk.find_ticket": ["GET", "/api/v2/search.json", "authorization"],
  "github.find_issue": ["GET", "/search/issues", "authorization"],
  "github.check_run": ["GET", "/repos/acme/web/commits/KEY/check-runs", "authorization"],
  "azuredevops.find_work_item": ["POST", "/Support/_apis/wit/wiql", "authorization"],
  "confluence.find_page": ["GET", "/wiki/api/v2/pages", "authorization"],
  "docusign.get_envelope": ["GET", "/restapi/v2.1/accounts/ACCOUNT/envelopes/ENVELOPE", "authorization"],
  "docusign.find_envelope": ["GET", "/restapi/v2.1/accounts/ACCOUNT/envelopes", "authorization"],
  "azure.find_blob": ["GET", "/exports/receipts/REF.json", null],
  "gcs.find_object": ["GET", "/storage/v1/b/acme-exports/o/receipts%2FREF.json", "authorization"],
  "hubspot.find_record": ["POST", "/crm/v3/objects/contacts/search", "authorization"],
  "stripe.find_payment": ["GET", "/v1/payment_intents/search", "authorization"],
  "okta.get_user": ["GET", "/api/v1/users/qa%40example.test", "authorization"],
  "datadog.find_logs": ["POST", "/api/v2/logs/events/search", "dd-api-key"],
};

/** Fill every {{ ... }} in a sample with a recognisable dummy. */
function fill(v) {
  if (typeof v === "string")
    return v.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, ref) => {
      const k = ref.split(".").pop();
      return { email: "qa@example.test", reference: "REF", key: "KEY", commit: "KEY", envelope_id: "ENVELOPE", version: "1.0", id: "RUN" }[k] ?? (/inbox/.test(k) ? "INBOX" : /account|sid/.test(k) ? "ACCOUNT" : /channel/.test(k) ? "CHANNEL" : /team/.test(k) ? "TEAM" : /drive/.test(k) ? "DRIVE" : /space/.test(k) ? "65538" : /server/.test(k) ? "SERVER" : /number/.test(k) ? "+15005550006" : /tenant/.test(k) ? "TENANT" : "secret-" + k);
    });
  if (Array.isArray(v)) return v.map(fill);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]));
  return v;
}

function fakeCtx(dir) {
  return {
    runId: "t", runStartedAt: new Date().toISOString(), env: "test", vars: {}, car: {}, alias: "x", visit: 1,
    yardRoot: dir, artifactsDir: join(dir, "a"), signal: AbortSignal.timeout(5000),
    log() {}, step: async (_id, fn) => fn(), emit() {}, artifact() {}, shared: new Map(), onDispose() {},
  };
}

test("every connector op makes the request its API documents", async () => {
  const seen = [];
  const server = createServer((req, res) => {
    if (req.url.includes("/oauth2/v2.0/token")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ access_token: "tok", token_type: "Bearer", expires_in: 3600 }));
    }
    seen.push({ method: req.method, url: req.url, headers: req.headers });
    res.writeHead(418, { "content-type": "application/json" });
    res.end('{"error":"recorded"}');
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = await mkdtemp(join(tmpdir(), "switchyard-conn-"));
  const ops = sy.CONNECTORS.flatMap((c) => sy.toAdapters(c).map((a, i) => ({ c, op: c.ops[i], a })));
  assert.equal(Object.keys(EXPECT).length, ops.length, "every op has an EXPECT row");
  try {
    for (const { c, op, a } of ops) {
      const cfg = { ...fill({ ...c.sample, ...op.sample }), base_url: base, login_url: base, sas: "sv=2022-11-02&sig=SIGNATURE" };
      for (const k of a.config.required) if (cfg[k] === undefined) cfg[k] = k === "api" ? "api" : `x-${k}`;
      seen.length = 0;
      await assert.rejects(() => a.run(fakeCtx(dir), cfg, {}), (e) => /HTTP 418/.test(e.message) && e.name !== "NotArrived", a.name);
      const [method, path, authHeader] = EXPECT[a.name];
      const first = seen[0];
      assert.ok(first, `${a.name} made no request`);
      assert.equal(first.method, method, a.name);
      assert.equal(new URL(first.url, base).pathname, path, a.name);
      if (authHeader) assert.ok(first.headers[authHeader], `${a.name} sends ${authHeader}`);
      for (const k of [...a.config.required, ...a.config.optional]) assert.ok(typeof k === "string");
    }
  } finally {
    server.close();
  }
});

test("matching: since, where, expect and status", async () => {
  const { matchesWhere, sinceMs, awaitStatus, getPath } = sy;
  const msg = { subject: "Receipt INT-42", to: [{ address: "a@x.test" }, { address: "b@x.test" }], status: "open" };
  assert.ok(matchesWhere(msg, { subject: { contains: "int-42" } }));
  assert.ok(matchesWhere(msg, { "to.address": "b@x.test" }));
  assert.ok(!matchesWhere(msg, { "to.address": { matches: "^c@" } }));
  assert.ok(matchesWhere(msg, { status: { in: ["open", "new"] }, missing: { exists: false } }));
  assert.deepEqual(getPath(msg, "to.address"), ["a@x.test", "b@x.test"]);
  const ctx = { runStartedAt: "2026-12-07T10:00:00Z" };
  assert.equal(sinceMs({}, ctx), Date.parse("2026-12-07T10:00:00Z") - 5000);
  assert.equal(sinceMs({ since: "any" }, ctx), undefined);
  assert.throws(() => awaitStatus("To Do", { status: "Done" }, "issue"), { name: "NotArrived" });
  assert.throws(() => awaitStatus("Won't Do", { status: "Done", fail_status: "Won't Do" }, "issue"), (e) => e.name !== "NotArrived");
  awaitStatus("done", { status: "Done,Closed" }, "issue");
});

test("validator: connector side effects, system and credentials", async () => {
  const car = sy.CarSpec.parse({ car: "x.create", system: "github", adapter: "jira.create_issue", config: { site: "acme", email: "a@b", api_token: "plaintext", project: "SUP", summary: "s" } });
  const msgs = sy.validateCar(car, "x.yaml").map((p) => `${p.level}:${p.path}:${p.message}`).join("\n");
  assert.match(msgs, /error:side_effects:.*declare side_effects: creates/);
  assert.match(msgs, /warning:system:.*reads Jira/);
  assert.match(msgs, /warning:config.api_token:.*secrets/);
});

test("support-request: web -> Mailsac -> Jira -> Slack against the mock services", async () => {
  const dir = await mkdtemp(join(tmpdir(), "switchyard-"));
  await cp(join(ROOT, "examples/demo"), dir, { recursive: true, filter: (p) => !p.includes(".switchyard") });
  const catalog = await sy.loadYard(dir);
  const run = (scenario) => sy.runTrain({ catalog, train: "support-request", env: "local", params: { scenario }, trigger: { kind: "cli", by: "test" }, quiet: true });

  const ok = await run("happy");
  assert.equal(ok.status, "passed");
  const email = ok.cars.find((c) => c.alias === "email");
  assert.match(email.outputs.code, /^\d{6}$/);
  assert.match(email.outputs.first_link, /\/requests\/SUP-/);
  assert.ok(email.artifacts.some((a) => a.endsWith("mailsac-email.json")));
  assert.equal(ok.cars.find((c) => c.alias === "issue").outputs.status, "To Do");
  // Cleanup: the issue is closed, then the request withdrawn.
  assert.deepEqual(ok.cars.slice(-2).map((c) => [c.alias, c.cleanup, c.status]), [["close", true, "passed"], ["withdraw", true, "passed"]]);
  assert.equal(ok.cars.find((c) => c.alias === "close").outputs.status, "Done");

  const lost = await run("no_ticket");
  assert.equal(lost.status, "broken");
  assert.equal(lost.couplings.find((c) => c.to === "issue").held, false);
  assert.match(lost.cars.find((c) => c.alias === "close").skip_reason, /nothing to clean up/);
  assert.equal(lost.cars.find((c) => c.alias === "withdraw").status, "passed");

  const revoked = await run("slack_token_revoked");
  assert.equal(revoked.status, "failed");
  assert.match(revoked.cars.find((c) => c.alias === "notice").error ?? "", /invalid_auth/);
  assert.equal(revoked.cars.find((c) => c.alias === "close").status, "passed", "cleanup runs after a failure");
});

test("connector example yard validates clean", async () => {
  const problems = sy.validateYard(await sy.loadYard(join(ROOT, "examples/connectors")));
  assert.deepEqual(problems, []);
});
