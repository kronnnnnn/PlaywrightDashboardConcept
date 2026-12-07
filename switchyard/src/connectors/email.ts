/**
 * Email: test inboxes (Mailsac, Mailosaur, MailSlurp, Mailtrap), a real mailbox
 * (Gmail; Outlook is in microsoft.ts) and the sending providers' own delivery
 * records (SendGrid, Mailgun).
 *
 * The inbox connectors share one shape: find the newest message since the run
 * started that matches `where`, read its body, and pull values out of it with
 * `extract` (a one-time code, a confirmation link). A message that arrives
 * without the value asked for is a failure, not a wait: the email came, and it
 * was wrong.
 */
import type { Connector, Cfg, Exec } from "./core.js";
import { NotArrived, awaitStatus, basicAs, bearer, enc, found, header, n, s, step } from "./core.js";

export const INBOX_STEPS = [step("request", "List the inbox"), step("match", "Find the message", "check"), step("read", "Read the body", "action", true), step("extract", "Extract values", "check", true)];
export const DELIVERY_STEPS = [step("request", "Ask the provider"), step("match", "Find the delivery", "check")];

const LINK_RE = /https?:\/\/[^\s"'<>)\]]+/g;

export function stripHtml(html: string): string {
  return html.replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/[ \t]+/g, " ").trim();
}

/** `extract: { code: "\\b(\\d{6})\\b" }` -> { code: "123456" }. The first group if there is one, else the whole match. */
export async function extract(x: Exec, text: string, cfg: Cfg): Promise<Record<string, string>> {
  const rules = cfg.extract as Record<string, string> | undefined;
  if (!rules || !Object.keys(rules).length) return {};
  return x.ctx.step("extract", () => {
    const out: Record<string, string> = {};
    for (const [name, pattern] of Object.entries(rules)) {
      const m = new RegExp(pattern, "i").exec(text);
      if (!m) throw new Error(`extract.${name}: /${pattern}/ found nothing in the message (${text.length} characters)`);
      out[name] = m[1] ?? m[0];
    }
    return out;
  }, Object.keys(rules).join(", "));
}

/** The body outputs every inbox op returns. */
async function bodyOutputs(x: Exec, cfg: Cfg, text: string, html: string, links?: string[]): Promise<Record<string, unknown>> {
  const plain = text || stripHtml(html);
  const all = links ?? [...new Set([...(html.match(LINK_RE) ?? []), ...(plain.match(LINK_RE) ?? [])])];
  const keep = cfg.link_contains ? all.filter((l) => l.includes(String(cfg.link_contains))) : all;
  return { text: plain, links: keep, first_link: keep[0] ?? "", ...(await extract(x, plain, cfg)) };
}

const INBOX_OPTIONAL = ["extract", "link_contains", "body"];
const INBOX_OUTPUTS = ["match", "count", "id", "subject", "from", "text", "links", "first_link", "<extract names>"];

// ── Mailsac ───────────────────────────────────────────────────────────────

export const mailsac: Connector = {
  id: "mailsac",
  system: "mailsac",
  name: "Mailsac",
  docs: "https://docs.mailsac.com/en/latest/",
  base: () => "https://mailsac.com/api",
  auth: header("Mailsac-Key", "api_key"),
  connection: { required: [], optional: [] },
  sample: { api_key: "{{ secrets.mailsac_key }}" },
  ops: [
    {
      id: "find_message",
      title: "Find an email in a Mailsac inbox",
      kind: "check",
      side_effects: "none",
      description: "Lists the inbox's messages (newest first), matches one received since the run started, reads its text. NotArrived until it lands.",
      config: { required: ["inbox"], optional: INBOX_OPTIONAL },
      outputs: INBOX_OUTPUTS,
      steps: INBOX_STEPS,
      sample: { inbox: "{{ inputs.email }}", where: { subject: { contains: "{{ inputs.reference }}" } }, extract: { code: "\\b(\\d{6})\\b" } },
      async run(x, cfg) {
        const inbox = s(cfg, "inbox");
        const res = await x.call({ step: "request", path: `/addresses/${enc(inbox)}/messages` }, cfg);
        const list = (res.body as any[]) ?? [];
        const hit = await x.match(list, cfg, { what: "email", time: (m: any) => m.received });
        const m: any = hit[0];
        const out = found(hit, (m: any) => m._id, (m: any) => ({ subject: m.subject, from: m.from?.[0]?.address ?? "" }));
        if (!m || cfg.body === false) return out;
        const text = await x.call({ step: "read", path: `/text/${enc(inbox)}/${enc(m._id)}`, headers: { accept: "text/plain" } }, cfg);
        return { ...out, ...(await bodyOutputs(x, cfg, text.text, "", m.links)) };
      },
    },
  ],
};

// ── Mailosaur ─────────────────────────────────────────────────────────────

export const mailosaur: Connector = {
  id: "mailosaur",
  system: "mailosaur",
  name: "Mailosaur",
  docs: "https://mailosaur.com/docs/api",
  base: () => "https://mailosaur.com",
  auth: basicAs((c) => s(c, "api_key"), () => "", ["api_key"], "HTTP Basic: <api_key> as the user, no password"),
  connection: { required: ["server"], optional: [] },
  sample: { api_key: "{{ secrets.mailosaur_key }}", server: "{{ env.mailosaur_server }}" },
  ops: [
    {
      id: "find_message",
      title: "Find an email on a Mailosaur server",
      kind: "check",
      side_effects: "none",
      description: "Searches the server for messages sent to an address since the run started (the search runs on Mailosaur's side), matches one, reads it. NotArrived until it lands.",
      config: { required: ["sent_to"], optional: ["subject", ...INBOX_OPTIONAL] },
      outputs: INBOX_OUTPUTS,
      steps: INBOX_STEPS,
      sample: { sent_to: "{{ inputs.email }}", subject: "Your receipt", extract: { link: "(https://\\S+/confirm\\S*)" } },
      async run(x, cfg) {
        const received = cfg.since === "any" ? undefined : new Date(Date.parse(x.ctx.runStartedAt) - 5000).toISOString();
        const res = await x.call(
          { step: "request", method: "POST", path: "/api/messages/search", query: { server: s(cfg, "server"), receivedAfter: received, page: 0, itemsPerPage: 50 }, json: { sentTo: s(cfg, "sent_to"), subject: cfg.subject } },
          cfg,
        );
        const hit = await x.match((res.body?.items as any[]) ?? [], cfg, { what: "email", time: (m: any) => m.received });
        const out = found(hit, (m: any) => m.id, (m: any) => ({ subject: m.subject, from: m.from?.[0]?.email ?? "" }));
        if (!hit[0] || cfg.body === false) return out;
        const full = await x.call({ step: "read", path: `/api/messages/${enc((hit[0] as any).id)}` }, cfg);
        const b = full.body ?? {};
        const links = [...(b.html?.links ?? []), ...(b.text?.links ?? [])].map((l: any) => l.href).filter(Boolean);
        return { ...out, ...(await bodyOutputs(x, cfg, b.text?.body ?? "", b.html?.body ?? "", links.length ? links : undefined)) };
      },
    },
  ],
};

// ── MailSlurp ─────────────────────────────────────────────────────────────

export const mailslurp: Connector = {
  id: "mailslurp",
  system: "mailslurp",
  name: "MailSlurp",
  docs: "https://docs.mailslurp.com/api/",
  base: () => "https://api.mailslurp.com",
  auth: header("x-api-key", "api_key"),
  connection: { required: [], optional: [] },
  sample: { api_key: "{{ secrets.mailslurp_key }}" },
  ops: [
    {
      id: "find_message",
      title: "Find an email in a MailSlurp inbox",
      kind: "check",
      side_effects: "none",
      description: "Lists the inbox's emails, matches one created since the run started, reads its body. NotArrived until it lands.",
      config: { required: ["inbox_id"], optional: INBOX_OPTIONAL },
      outputs: INBOX_OUTPUTS,
      steps: INBOX_STEPS,
      sample: { inbox_id: "{{ env.mailslurp_inbox }}", where: { subject: { contains: "Verify" } }, extract: { code: "code[: ]+(\\d{6})" } },
      async run(x, cfg) {
        const res = await x.call({ step: "request", path: `/inboxes/${enc(s(cfg, "inbox_id"))}/emails`, query: { sort: "DESC", limit: 50 } }, cfg);
        const hit = await x.match((res.body as any[]) ?? [], cfg, { what: "email", time: (m: any) => m.createdAt });
        const out = found(hit, (m: any) => m.id, (m: any) => ({ subject: m.subject, from: m.from ?? "" }));
        if (!hit[0] || cfg.body === false) return out;
        const full = await x.call({ step: "read", path: `/emails/${enc((hit[0] as any).id)}` }, cfg);
        const body = String(full.body?.body ?? "");
        return { ...out, ...(await bodyOutputs(x, cfg, full.body?.isHTML ? "" : body, full.body?.isHTML ? body : "")) };
      },
    },
  ],
};

// ── Mailtrap (Email Testing sandbox) ──────────────────────────────────────

export const mailtrap: Connector = {
  id: "mailtrap",
  system: "mailtrap",
  name: "Mailtrap",
  docs: "https://api-docs.mailtrap.io/docs/mailtrap-api-docs/",
  base: () => "https://mailtrap.io",
  auth: header("Api-Token", "api_token"),
  connection: { required: ["account_id", "inbox_id"], optional: [] },
  sample: { api_token: "{{ secrets.mailtrap_token }}", account_id: "{{ env.mailtrap_account }}", inbox_id: "{{ env.mailtrap_inbox }}" },
  ops: [
    {
      id: "find_message",
      title: "Find an email in a Mailtrap sandbox inbox",
      kind: "check",
      side_effects: "none",
      description: "Searches the sandbox inbox (by recipient or subject text), matches one created since the run started, reads its text. NotArrived until it lands.",
      config: { required: [], optional: ["search", ...INBOX_OPTIONAL] },
      outputs: INBOX_OUTPUTS,
      steps: INBOX_STEPS,
      sample: { search: "{{ inputs.email }}", where: { subject: { contains: "receipt" } } },
      async run(x, cfg) {
        const at = `/api/accounts/${enc(s(cfg, "account_id"))}/inboxes/${enc(s(cfg, "inbox_id"))}/messages`;
        const res = await x.call({ step: "request", path: at, query: { search: cfg.search } }, cfg);
        const hit = await x.match((res.body as any[]) ?? [], cfg, { what: "email", time: (m: any) => m.created_at ?? m.sent_at });
        const out = found(hit, (m: any) => m.id, (m: any) => ({ subject: m.subject, from: m.from_email ?? "" }));
        if (!hit[0] || cfg.body === false) return out;
        const txt = await x.call({ step: "read", path: `${at}/${enc((hit[0] as any).id)}/body.txt`, headers: { accept: "text/plain" } }, cfg);
        return { ...out, ...(await bodyOutputs(x, cfg, txt.text, "")) };
      },
    },
  ],
};

// ── Gmail ─────────────────────────────────────────────────────────────────

function gmailHeader(m: any, name: string): string {
  return (m.payload?.headers ?? []).find((h: any) => String(h.name).toLowerCase() === name.toLowerCase())?.value ?? "";
}
function gmailText(part: any): { text: string; html: string } {
  let text = "";
  let html = "";
  const walk = (p: any) => {
    if (!p) return;
    const data = p.body?.data ? Buffer.from(String(p.body.data).replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8") : "";
    if (p.mimeType === "text/plain" && !text) text = data;
    if (p.mimeType === "text/html" && !html) html = data;
    for (const c of p.parts ?? []) walk(c);
  };
  walk(part);
  return { text, html };
}

export const gmail: Connector = {
  id: "gmail",
  system: "gmail",
  name: "Gmail",
  docs: "https://developers.google.com/gmail/api/reference/rest",
  base: () => "https://gmail.googleapis.com/gmail/v1",
  auth: bearer("access_token"),
  connection: { required: [], optional: ["user"] },
  sample: { access_token: "{{ secrets.gmail_token }}", user: "me" },
  ops: [
    {
      id: "find_message",
      title: "Find an email in a Gmail mailbox",
      kind: "check",
      side_effects: "none",
      description: "Runs a Gmail search (`q`, the same syntax as the search box) limited to mail after the run started, reads the newest matches. NotArrived until one lands. The token needs gmail.readonly.",
      config: { required: ["q"], optional: INBOX_OPTIONAL },
      outputs: INBOX_OUTPUTS,
      steps: INBOX_STEPS,
      sample: { q: "to:{{ inputs.email }} subject:receipt", extract: { reference: "(INT-\\d+)" } },
      async run(x, cfg) {
        const user = enc(s(cfg, "user", "me"));
        const after = cfg.since === "any" ? "" : ` after:${Math.floor((Date.parse(x.ctx.runStartedAt) - 5000) / 1000)}`;
        const list = await x.call({ step: "request", path: `/users/${user}/messages`, query: { q: s(cfg, "q") + after, maxResults: 10 } }, cfg);
        const ids: any[] = list.body?.messages ?? [];
        const full: any[] = [];
        for (const m of ids.slice(0, 10)) {
          const one = await x.call({ step: "request", path: `/users/${user}/messages/${enc(m.id)}`, query: { format: "full" }, note: `GET message ${m.id}` }, cfg);
          const b = one.body;
          full.push({ id: b.id, threadId: b.threadId, internalDate: Number(b.internalDate), subject: gmailHeader(b, "Subject"), from: gmailHeader(b, "From"), to: gmailHeader(b, "To"), snippet: b.snippet, labelIds: b.labelIds, _payload: b.payload });
        }
        const hit = await x.match(full, cfg, { what: "email", time: (m: any) => m.internalDate });
        const out = found(hit.map(({ _payload, ...m }: any) => m), (m: any) => m.id, (m: any) => ({ subject: m.subject, from: m.from }));
        if (!hit[0] || cfg.body === false) return out;
        const body = await x.ctx.step("read", () => gmailText((hit[0] as any)._payload), "decode the MIME parts");
        return { ...out, ...(await bodyOutputs(x, cfg, body.text, body.html)) };
      },
    },
  ],
};

// ── SendGrid (Email Activity) ─────────────────────────────────────────────

export const sendgrid: Connector = {
  id: "sendgrid",
  system: "sendgrid",
  name: "SendGrid",
  docs: "https://www.twilio.com/docs/sendgrid/api-reference/email-activity",
  base: () => "https://api.sendgrid.com",
  auth: bearer("api_key"),
  connection: { required: [], optional: [] },
  sample: { api_key: "{{ secrets.sendgrid_key }}" },
  ops: [
    {
      id: "check_delivery",
      title: "Check SendGrid delivered an email",
      kind: "check",
      side_effects: "none",
      description: "Asks the Email Activity API for messages to an address since the run started. NotArrived while none is listed or it is still processing; fails if SendGrid reports it not delivered. Needs the Email Activity add-on and a key with read access to it.",
      config: { required: ["to_email"], optional: ["status", "fail_status"] },
      outputs: ["match", "count", "id", "status", "subject"],
      steps: DELIVERY_STEPS,
      sample: { to_email: "{{ inputs.email }}", where: { subject: { contains: "receipt" } } },
      async run(x, cfg) {
        const res = await x.call({ step: "request", path: "/v3/messages", query: { query: `to_email="${s(cfg, "to_email")}"`, limit: 50 } }, cfg);
        const hit = await x.match((res.body?.messages as any[]) ?? [], cfg, { what: "email", time: (m: any) => m.last_event_time });
        const m: any = hit[0];
        await x.ctx.step("match", () => awaitStatus(m.status, { status: "delivered", fail_status: "not_delivered", ...cfg }, "the email"), "status");
        return found(hit, (m: any) => m.msg_id, (m: any) => ({ status: m.status, subject: m.subject }));
      },
    },
  ],
};

// ── Mailgun (events) ──────────────────────────────────────────────────────

export const mailgun: Connector = {
  id: "mailgun",
  system: "mailgun",
  name: "Mailgun",
  docs: "https://documentation.mailgun.com/docs/mailgun/api-reference/openapi-final/tag/Events/",
  base: (c) => (String(c.region ?? "us").toLowerCase() === "eu" ? "https://api.eu.mailgun.net" : "https://api.mailgun.net"),
  auth: basicAs(() => "api", (c) => s(c, "api_key"), ["api_key"], "HTTP Basic: api:<api_key> (the user is the literal word api)"),
  connection: { required: ["domain"], optional: ["region"] },
  sample: { api_key: "{{ secrets.mailgun_key }}", domain: "mg.example.com", region: "us" },
  ops: [
    {
      id: "check_delivery",
      title: "Check Mailgun delivered an email",
      kind: "check",
      side_effects: "none",
      description: "Reads the domain's delivered and failed events for a recipient since the run started. NotArrived until one is logged; fails on a permanent failure.",
      config: { required: ["recipient"], optional: [] },
      outputs: ["match", "count", "id", "event", "subject"],
      steps: DELIVERY_STEPS,
      sample: { recipient: "{{ inputs.email }}", where: { "message.headers.subject": { contains: "receipt" } } },
      async run(x, cfg) {
        const begin = cfg.since === "any" ? undefined : Math.floor((Date.parse(x.ctx.runStartedAt) - 5000) / 1000);
        const res = await x.call(
          { step: "request", path: `/v3/${enc(s(cfg, "domain"))}/events`, query: { recipient: s(cfg, "recipient"), event: "delivered OR failed", begin, ascending: "no", limit: n(cfg, "limit", 50) } },
          cfg,
        );
        const hit = await x.match((res.body?.items as any[]) ?? [], cfg, { what: "delivery event", time: (e: any) => e.timestamp });
        const e: any = hit[0];
        if (e.event === "failed" && e.severity === "permanent") throw new Error(`Mailgun could not deliver to ${e.recipient}: ${e["delivery-status"]?.description || e.reason || "permanent failure"}`);
        if (e.event === "failed") throw new NotArrived(`temporary failure, Mailgun will retry: ${e["delivery-status"]?.message ?? e.reason ?? ""}`);
        return found(hit, (e: any) => e.message?.headers?.["message-id"] ?? e.id, (e: any) => ({ event: e.event, subject: e.message?.headers?.subject ?? "" }));
      },
    },
  ],
};

export const EMAIL = [mailsac, mailosaur, mailslurp, mailtrap, gmail, sendgrid, mailgun];
