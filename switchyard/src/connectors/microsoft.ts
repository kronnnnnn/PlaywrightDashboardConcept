/**
 * Microsoft 365 through Microsoft Graph: an Outlook mailbox, a Teams channel and
 * a SharePoint / OneDrive file. One app registration signs in for all three
 * (client credentials), and the token is shared by every car of the run.
 *
 * Each operation belongs to its own system (outlook, teams, sharepoint), so the
 * dashboard draws a mail car, a chat car and a tank car, not three "Microsoft"
 * cars.
 *
 * Permissions (application, admin-consented): Mail.Read for find_message,
 * ChannelMessage.Read.All for find_channel_message (a protected API Microsoft
 * must enable for the app), Files.Read.All or Sites.Read.All for find_file.
 * Restrict Mail.Read to the test mailbox with an application access policy.
 */
import type { Connector } from "./core.js";
import { clientCredentials, enc, found, s, step } from "./core.js";
import { INBOX_STEPS, extract, stripHtml } from "./email.js";

const login = (c: Record<string, unknown>) => String(c.login_url ?? "https://login.microsoftonline.com").replace(/\/$/, "") + `/${enc(s(c, "tenant_id"))}/oauth2/v2.0/token`;
const graphScope = (c: Record<string, unknown>) => String(c.scope ?? "https://graph.microsoft.com/.default");
const AUTH_STEPS = [step("authenticate", "Sign in to Microsoft")];

export const microsoft365: Connector = {
  id: "microsoft365",
  system: "outlook",
  name: "Microsoft 365",
  docs: "https://learn.microsoft.com/en-us/graph/api/overview",
  base: () => "https://graph.microsoft.com",
  auth: clientCredentials(login, graphScope, "OAuth 2.0 client credentials against login.microsoftonline.com/<tenant_id>, scope https://graph.microsoft.com/.default"),
  connection: { required: ["tenant_id"], optional: ["login_url", "scope"] },
  sample: { tenant_id: "{{ env.m365_tenant }}", client_id: "{{ env.m365_client_id }}", client_secret: "{{ secrets.m365_secret }}" },
  ops: [
    {
      id: "find_message",
      system: "outlook",
      title: "Find an email in an Outlook mailbox",
      kind: "check",
      side_effects: "none",
      description: "Lists the mailbox's messages received since the run started (Graph $filter on receivedDateTime, newest first), matches one, extracts values from its body. NotArrived until it lands.",
      config: { required: ["mailbox"], optional: ["folder", "extract", "link_contains", "body"] },
      outputs: ["match", "count", "id", "subject", "from", "text", "links", "first_link", "<extract names>"],
      steps: [...AUTH_STEPS, ...INBOX_STEPS.filter((x) => x.id !== "read")],
      sample: { mailbox: "qa-inbox@contoso.com", where: { subject: { contains: "{{ inputs.reference }}" } }, extract: { link: "(https://\\S+/verify\\S*)" } },
      async run(x, cfg) {
        const since = new Date(Date.parse(x.ctx.runStartedAt) - 5000).toISOString();
        const folder = cfg.folder ? `/mailFolders/${enc(String(cfg.folder))}` : "";
        const res = await x.call(
          {
            step: "request",
            path: `/v1.0/users/${enc(s(cfg, "mailbox"))}${folder}/messages`,
            query: {
              ...(cfg.since === "any" ? {} : { $filter: `receivedDateTime ge ${since}` }),
              $orderby: "receivedDateTime desc",
              $top: 25,
              $select: "id,subject,from,toRecipients,receivedDateTime,bodyPreview,body,webLink",
            },
          },
          cfg,
        );
        const items = ((res.body?.value as any[]) ?? []).map((m) => ({ ...m, from_address: m.from?.emailAddress?.address ?? "", to: (m.toRecipients ?? []).map((r: any) => r.emailAddress?.address) }));
        const hit = await x.match(items, cfg, { what: "email", time: (m: any) => m.receivedDateTime });
        const m: any = hit[0];
        const out = found(hit.map(({ body, ...rest }: any) => rest), (m: any) => m.id, (m: any) => ({ subject: m.subject, from: m.from_address, web_link: m.webLink }));
        if (!m || cfg.body === false) return out;
        const html = m.body?.contentType === "html" ? String(m.body.content ?? "") : "";
        const text = html ? stripHtml(html) : String(m.body?.content ?? "");
        const links = [...new Set(html.match(/https?:\/\/[^\s"'<>]+/g) ?? text.match(/https?:\/\/[^\s"'<>)]+/g) ?? [])].filter((l) => !cfg.link_contains || l.includes(String(cfg.link_contains)));
        return { ...out, text, links, first_link: links[0] ?? "", ...(await extract(x, text, cfg)) };
      },
    },
    {
      id: "find_channel_message",
      system: "teams",
      title: "Find a post in a Teams channel",
      kind: "check",
      side_effects: "none",
      description: "Reads the channel's recent top-level messages, matches one posted since the run started (match on `text`, the body without HTML). NotArrived until it is posted.",
      config: { required: ["team_id", "channel_id"], optional: [] },
      outputs: ["match", "count", "id", "text", "from", "web_url"],
      steps: [...AUTH_STEPS, step("request", "Read the channel"), step("match", "Find the post", "check")],
      sample: { team_id: "{{ env.teams_team }}", channel_id: "{{ env.teams_channel }}", where: { text: { contains: "{{ inputs.reference }}" } } },
      async run(x, cfg) {
        const res = await x.call({ step: "request", path: `/v1.0/teams/${enc(s(cfg, "team_id"))}/channels/${enc(s(cfg, "channel_id"))}/messages`, query: { $top: 50 } }, cfg);
        const items = ((res.body?.value as any[]) ?? []).map((m) => ({ ...m, text: m.body?.contentType === "html" ? stripHtml(String(m.body.content ?? "")) : String(m.body?.content ?? ""), from_name: m.from?.user?.displayName ?? m.from?.application?.displayName ?? "" }));
        const hit = await x.match(items, cfg, { what: "channel post", time: (m: any) => m.createdDateTime });
        return found(hit, (m: any) => m.id, (m: any) => ({ text: m.text, from: m.from_name, web_url: m.webUrl ?? "" }));
      },
    },
    {
      id: "find_file",
      system: "sharepoint",
      title: "Find a file in SharePoint or OneDrive",
      kind: "check",
      side_effects: "none",
      description: "Looks the file up by path in a drive (a document library or a user's OneDrive). NotArrived on 404, or while it was last modified before the run started.",
      config: { required: ["drive_id", "path"], optional: [] },
      outputs: ["id", "name", "size", "modified", "web_url", "download_url"],
      steps: [...AUTH_STEPS, step("request", "Look up the file"), step("match", "Check it is this run's", "check")],
      sample: { drive_id: "{{ env.sharepoint_drive }}", path: "Exports/{{ inputs.reference }}.csv" },
      async run(x, cfg) {
        const path = s(cfg, "path").replace(/^\/+/, "").split("/").map(enc).join("/");
        const res = await x.call({ step: "request", path: `/v1.0/drives/${enc(s(cfg, "drive_id"))}/root:/${path}`, notFound: true }, cfg);
        const f = res.body ?? {};
        const [hit] = await x.match([f], cfg, { what: "file", time: (it: any) => it.lastModifiedDateTime });
        return { id: hit.id, name: hit.name, size: hit.size, modified: hit.lastModifiedDateTime, web_url: hit.webUrl, download_url: hit["@microsoft.graph.downloadUrl"] ?? "" };
      },
    },
  ],
};

export const MICROSOFT = [microsoft365];
