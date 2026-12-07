// SIMULATED third-party services for the demo's support-request train: the
// parts of the Mailsac, Jira Cloud and Slack Web APIs the connectors call,
// answered from memory on 127.0.0.1. In a real yard this file does not exist;
// the connector cars talk to the real services and `base_url` is not set.
//
//   /mailsac/addresses/{email}/messages   /mailsac/text/{email}/{id}
//   /jira/rest/api/3/search/jql           /jira/rest/api/3/issue/{key}
//   /slack/conversations.history
//
// The web car calls supportRequested() when the form confirms, standing in for
// the app's backend: it sends the acknowledgement email, opens the issue and
// posts to the channel, on a timetable the `scenario` param picks.
// Timings scale with SWITCHYARD_SIM_SPEED (default 1; tests use 0.3).
import { createServer } from "node:http";

const speed = Number(process.env.SWITCHYARD_SIM_SPEED ?? 1);
const later = (ms, fn) => setTimeout(fn, ms * speed).unref?.();
const KEY = Symbol.for("switchyard.demo.mockServices");

function state() {
  return (globalThis[KEY] ??= { mail: [], issues: [], slack: [], slackDown: false, server: null, port: 0 });
}

/** Start the mock services once per process. Resolves to the base URL. */
export async function startMockServices(port = Number(process.env.SWITCHYARD_MOCK_PORT ?? 4791)) {
  const s = state();
  if (s.server) return `http://127.0.0.1:${s.port}`;
  const server = createServer((req, res) => handle(req, res).catch((e) => send(res, 500, { error: String(e) })));
  await new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(port, "127.0.0.1", ok);
  });
  server.unref();
  s.server = server;
  s.port = server.address().port;
  return `http://127.0.0.1:${s.port}`;
}

export function stopMockServices() {
  const s = state();
  s.server?.close();
  s.server = null;
}

function send(res, status, body, type = "application/json") {
  res.writeHead(status, { "content-type": type });
  res.end(type === "application/json" ? JSON.stringify(body) : body);
}

async function handle(req, res) {
  const s = state();
  const url = new URL(req.url, "http://mock");
  const p = url.pathname;
  const auth = req.headers.authorization ?? "";

  if (p.startsWith("/mailsac/")) {
    if (!req.headers["mailsac-key"]) return send(res, 401, { message: "Mailsac-Key header required" });
    let m = /^\/mailsac\/addresses\/([^/]+)\/messages$/.exec(p);
    if (m) {
      const to = decodeURIComponent(m[1]).toLowerCase();
      return send(res, 200, s.mail.filter((x) => x.to[0].address === to).map(({ text, ...rest }) => rest).reverse());
    }
    m = /^\/mailsac\/text\/([^/]+)\/([^/]+)$/.exec(p);
    if (m) {
      const msg = s.mail.find((x) => x._id === decodeURIComponent(m[2]));
      return msg ? send(res, 200, msg.text, "text/plain") : send(res, 404, { message: "no such message" });
    }
  }

  if (p.startsWith("/jira/")) {
    if (!auth.startsWith("Basic ")) return send(res, 401, { errorMessages: ["Basic auth required"] });
    if (p === "/jira/rest/api/3/search/jql") {
      const jql = url.searchParams.get("jql") ?? "";
      const quoted = [...jql.matchAll(/"([^"]+)"/g)].map((x) => x[1].toLowerCase());
      const issues = s.issues.filter((i) => quoted.every((q) => i.fields.summary.toLowerCase().includes(q))).reverse();
      return send(res, 200, { issues, isLast: true });
    }
    const m = /^\/jira\/rest\/api\/3\/issue\/([^/]+)$/.exec(p);
    if (m) {
      const issue = s.issues.find((i) => i.key === decodeURIComponent(m[1]));
      return issue ? send(res, 200, issue) : send(res, 404, { errorMessages: ["Issue does not exist or you do not have permission to see it."] });
    }
  }

  if (p.startsWith("/slack/")) {
    if (!auth.startsWith("Bearer ")) return send(res, 200, { ok: false, error: "not_authed" });
    if (s.slackDown) return send(res, 200, { ok: false, error: "invalid_auth" });
    if (p === "/slack/conversations.history") {
      const oldest = Number(url.searchParams.get("oldest") ?? 0);
      return send(res, 200, { ok: true, messages: s.slack.filter((x) => Number(x.ts) >= oldest).slice().reverse(), has_more: false });
    }
  }
  send(res, 404, { error: `mock: no route for ${req.method} ${p}` });
}

let seq = 0;
const now = () => new Date().toISOString();

/** Called by the web car once the form confirms. scenario: happy | slow_email | no_ticket | slack_token_revoked */
export function supportRequested({ reference, email, name, scenario = "happy" }) {
  const s = state();
  s.slackDown = scenario === "slack_token_revoked";
  const code = String(100000 + Math.floor(Math.random() * 900000));
  later(scenario === "slow_email" ? 3500 : 600, () =>
    s.mail.push({
      _id: `msg-${++seq}`,
      to: [{ address: email.toLowerCase() }],
      from: [{ address: "support@acme.example", name: "Acme Support" }],
      subject: `We received your request ${reference}`,
      received: now(),
      links: [`https://support.acme.example/requests/${reference}?code=${code}`],
      text: `Hi ${name},\n\nThanks for getting in touch. Your request ${reference} is with our team.\nTrack it here: https://support.acme.example/requests/${reference}?code=${code}\nVerification code: ${code}\n`,
    }),
  );
  if (scenario !== "no_ticket")
    later(1200, () => {
      const n = 100 + s.issues.length + 1;
      s.issues.push({ id: String(10000 + n), key: `SUP-${n}`, fields: { summary: `Support request ${reference} from ${name}`, status: { name: "To Do" }, created: now(), labels: ["web-form"] } });
      later(700, () => s.slack.push({ type: "message", ts: (Date.now() / 1000).toFixed(6), text: `:inbox_tray: New support request ${reference} filed as SUP-${n}`, bot_id: "B0MOCK" }));
    });
}

/** The cleanup car's stand-in for "withdraw the test request": the site drops the email and the channel post filed under the reference. The Jira issue is closed by its own cleanup car. */
export function withdrawRequest(reference) {
  const s = state();
  const has = (t) => String(t ?? "").includes(reference);
  const before = { mail: s.mail.length, slack: s.slack.length };
  s.mail = s.mail.filter((x) => !has(x.subject));
  s.slack = s.slack.filter((x) => !has(x.text));
  return { mail: before.mail - s.mail.length, slack: before.slack - s.slack.length };
}

/** The close_issue cleanup car's stand-in for a Jira "Done" transition. Returns the status before and after, or null for an unknown key. */
export function closeIssue(key) {
  const issue = state().issues.find((i) => i.key === key);
  if (!issue) return null;
  const was = issue.fields.status.name;
  issue.fields.status = { name: "Done" };
  issue.fields.resolution = { name: "Won't Do" };
  if (!issue.fields.labels.includes("switchyard-cleanup")) issue.fields.labels.push("switchyard-cleanup");
  return { was, now: issue.fields.status.name };
}
