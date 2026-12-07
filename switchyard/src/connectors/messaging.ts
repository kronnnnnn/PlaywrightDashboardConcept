/**
 * Messaging: a Slack channel and Twilio text messages. (Teams is in microsoft.ts.)
 */
import type { Connector } from "./core.js";
import { awaitStatus, basic, bearer, enc, found, s, step } from "./core.js";
import { extract } from "./email.js";

// ── Slack ─────────────────────────────────────────────────────────────────

/** Slack answers HTTP 200 with { ok: false, error } on most failures. */
function slackOk(body: any, what: string): void {
  if (body && body.ok === false) {
    const hint = { not_in_channel: " (invite the bot to the channel)", channel_not_found: " (check the channel id, and that the bot can see it)", invalid_auth: " (check the token)", missing_scope: ` (the token needs ${body.needed ?? "another scope"})`, ratelimited: " (rate limited)" }[String(body.error)] ?? "";
    throw new Error(`Slack ${what}: ${body.error}${hint}`);
  }
}

export const slack: Connector = {
  id: "slack",
  system: "slack",
  name: "Slack",
  docs: "https://api.slack.com/methods",
  base: () => "https://slack.com/api",
  auth: bearer("bot_token"),
  connection: { required: [], optional: [] },
  sample: { bot_token: "{{ secrets.slack_bot_token }}" },
  ops: [
    {
      id: "find_message",
      title: "Find a message in a Slack channel",
      kind: "check",
      side_effects: "none",
      description: "Reads the channel's history since the run started (conversations.history, oldest = run start), matches a message. NotArrived until it is posted. Needs channels:history (groups:history for a private channel) and the bot in the channel.",
      config: { required: ["channel"], optional: ["extract"] },
      outputs: ["match", "count", "id", "text", "permalink_ts", "<extract names>"],
      steps: [step("request", "Read the channel"), step("match", "Find the message", "check"), step("extract", "Extract values", "check", true)],
      sample: { channel: "{{ env.slack_alerts_channel }}", where: { text: { contains: "{{ inputs.reference }}" } } },
      async run(x, cfg) {
        const oldest = cfg.since === "any" ? undefined : ((Date.parse(x.ctx.runStartedAt) - 5000) / 1000).toFixed(6);
        const res = await x.call({ step: "request", path: "/conversations.history", query: { channel: s(cfg, "channel"), oldest, limit: 100 } }, cfg);
        slackOk(res.body, "conversations.history");
        const hit = await x.match((res.body?.messages as any[]) ?? [], cfg, { what: "Slack message", time: (m: any) => Number(m.ts) });
        const m: any = hit[0];
        return { ...found(hit, (m: any) => m.ts, (m: any) => ({ text: m.text, permalink_ts: String(m.ts).replace(".", "") })), ...(m ? await extract(x, String(m.text ?? ""), cfg) : {}) };
      },
    },
    {
      id: "post_message",
      title: "Post a message to a Slack channel",
      kind: "action",
      side_effects: "creates",
      description: "Posts a message (chat.postMessage): a run's own notice, or the trigger for a Slack-driven workflow under test.",
      config: { required: ["channel", "text"], optional: [] },
      outputs: ["ts", "channel"],
      steps: [step("request", "Post the message")],
      sample: { channel: "{{ env.slack_test_channel }}", text: "Run {{ run.id }}: order {{ inputs.reference }} submitted" },
      async run(x, cfg) {
        const res = await x.call({ step: "request", method: "POST", path: "/chat.postMessage", json: { channel: s(cfg, "channel"), text: s(cfg, "text") } }, cfg);
        slackOk(res.body, "chat.postMessage");
        return { ts: res.body.ts, channel: res.body.channel };
      },
    },
  ],
};

// ── Twilio ────────────────────────────────────────────────────────────────

export const twilio: Connector = {
  id: "twilio",
  system: "twilio",
  name: "Twilio",
  docs: "https://www.twilio.com/docs/messaging/api/message-resource",
  base: () => "https://api.twilio.com/2010-04-01",
  auth: basic("account_sid", "auth_token", "HTTP Basic: <account_sid>:<auth_token> (or an API key sid:secret with account_sid set)"),
  connection: { required: [], optional: [] },
  sample: { account_sid: "{{ env.twilio_sid }}", auth_token: "{{ secrets.twilio_token }}" },
  ops: [
    {
      id: "find_message",
      title: "Find a text message in Twilio",
      kind: "check",
      side_effects: "none",
      description: "Lists the account's messages to (or from) a number sent today, matches one created since the run started, extracts values (a one-time code). Optional `status: delivered` waits for delivery and fails on failed / undelivered. NotArrived until it is listed. To read codes sent TO a test number, use direction inbound: `to` is your Twilio number.",
      config: { required: ["to"], optional: ["from", "extract", "status", "fail_status"] },
      outputs: ["match", "count", "id", "body", "status", "<extract names>"],
      steps: [step("request", "List messages"), step("match", "Find the text", "check"), step("extract", "Extract values", "check", true)],
      sample: { to: "{{ env.twilio_test_number }}", where: { body: { contains: "code" } }, extract: { code: "\\b(\\d{6})\\b" } },
      async run(x, cfg) {
        const day = new Date(Date.parse(x.ctx.runStartedAt) - 5000).toISOString().slice(0, 10);
        const res = await x.call(
          { step: "request", path: `/Accounts/${enc(s(cfg, "account_sid"))}/Messages.json`, query: { To: s(cfg, "to"), From: cfg.from, "DateSent>": cfg.since === "any" ? undefined : day, PageSize: 50 } },
          cfg,
        );
        const hit = await x.match((res.body?.messages as any[]) ?? [], cfg, { what: "text message", time: (m: any) => m.date_created });
        const m: any = hit[0];
        if (cfg.status) await x.ctx.step("match", () => awaitStatus(m.status, { fail_status: "failed,undelivered", ...cfg }, "the text"), "status");
        return { ...found(hit, (m: any) => m.sid, (m: any) => ({ body: m.body, status: m.status })), ...(await extract(x, String(m.body ?? ""), cfg)) };
      },
    },
  ],
};

export const MESSAGING = [slack, twilio];
