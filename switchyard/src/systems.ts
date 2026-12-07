/**
 * Systems and their categories: one table read by the graphics, the report,
 * the dashboard and the connectors, so a system is named, drawn and coloured
 * the same way everywhere.
 *
 * A car's `system` is free text. A known system gets its display name and its
 * category here; an unknown one is drawn as category "other" under its own id.
 *
 * Category decides the car's SHAPE and GLYPH (what kind of thing it is: a mail
 * car, a tank of stored objects, a hopper of records). Colour follows the
 * system itself and is assigned per yard (systemColours), never per category,
 * so two record systems in one train still look different.
 */

export type Category = "web" | "email" | "messaging" | "storage" | "crm" | "work" | "docs" | "commerce" | "identity" | "logs" | "other";

/** Shape: which car body is drawn. Glyph: the icon on its panel. */
export type CarShape = "boxcar" | "mailcar" | "tankcar" | "hopper" | "flatcar" | "coach" | "gondola" | "reefer" | "armoured" | "wellcar";

export const CATEGORIES: Record<Category, { name: string; car: CarShape; carName: string; glyph: string; about: string }> = {
  web: { name: "Web UI", car: "boxcar", carName: "Boxcar", glyph: "browser window", about: "A browser drives a page: forms, buttons, what the user sees." },
  email: { name: "Email", car: "mailcar", carName: "Mail car", glyph: "envelope", about: "A message landed in an inbox, or a provider says it was delivered." },
  messaging: { name: "Messaging", car: "coach", carName: "Coach", glyph: "speech bubble", about: "A chat post or a text message arrived." },
  storage: { name: "Storage", car: "tankcar", carName: "Tank car", glyph: "bucket", about: "An object or a row was written to a store." },
  crm: { name: "CRM", car: "hopper", carName: "Hopper", glyph: "cloud", about: "A customer record was created or moved on." },
  work: { name: "Work tracking", car: "gondola", carName: "Gondola", glyph: "ticket", about: "A ticket, issue or work item exists, in the right state." },
  docs: { name: "Docs and e-signature", car: "reefer", carName: "Reefer", glyph: "page", about: "A page or a document was published, or an envelope was signed." },
  commerce: { name: "Payments", car: "armoured", carName: "Armoured car", glyph: "card", about: "A payment or a charge exists, in the right state." },
  identity: { name: "Identity", car: "wellcar", carName: "Well car", glyph: "key", about: "A user account exists, in the right state." },
  logs: { name: "Logs and monitoring", car: "flatcar", carName: "Flatcar", glyph: "pulse", about: "The backend logged the event." },
  other: { name: "Other", car: "flatcar", carName: "Flatcar", glyph: "crate", about: "Anything else: a plain HTTP check or your own module." },
};

/** Known systems. The connectors' systems are all here; add your own with registerSystem. */
export const SYSTEMS: Record<string, { name: string; category: Category }> = {
  web: { name: "the web app", category: "web" },
  aws: { name: "AWS", category: "storage" },
  salesforce: { name: "Salesforce", category: "crm" },
  // email
  mailsac: { name: "Mailsac", category: "email" },
  mailosaur: { name: "Mailosaur", category: "email" },
  mailslurp: { name: "MailSlurp", category: "email" },
  mailtrap: { name: "Mailtrap", category: "email" },
  outlook: { name: "Outlook (Microsoft 365)", category: "email" },
  gmail: { name: "Gmail", category: "email" },
  sendgrid: { name: "SendGrid", category: "email" },
  mailgun: { name: "Mailgun", category: "email" },
  // messaging
  slack: { name: "Slack", category: "messaging" },
  twilio: { name: "Twilio", category: "messaging" },
  teams: { name: "Microsoft Teams", category: "messaging" },
  // work tracking and docs
  jira: { name: "Jira", category: "work" },
  servicenow: { name: "ServiceNow", category: "work" },
  zendesk: { name: "Zendesk", category: "work" },
  github: { name: "GitHub", category: "work" },
  azuredevops: { name: "Azure DevOps", category: "work" },
  confluence: { name: "Confluence", category: "docs" },
  docusign: { name: "DocuSign", category: "docs" },
  // storage
  azure: { name: "Azure Storage", category: "storage" },
  gcs: { name: "Google Cloud Storage", category: "storage" },
  sharepoint: { name: "SharePoint / OneDrive", category: "storage" },
  // business
  hubspot: { name: "HubSpot", category: "crm" },
  stripe: { name: "Stripe", category: "commerce" },
  okta: { name: "Okta", category: "identity" },
  datadog: { name: "Datadog", category: "logs" },
};

export function registerSystem(id: string, name: string, category: Category): void {
  SYSTEMS[id] = { name, category };
}

export function categoryOf(system: string): Category {
  return SYSTEMS[system]?.category ?? "other";
}

export function systemName(system: string): string {
  return SYSTEMS[system]?.name ?? system;
}

/**
 * Colour slots, in the palette's fixed categorical order. Green and red are left
 * out on purpose: next to pass/fail badges they would read as a status.
 * Slots 1-3 belong to web, aws and salesforce wherever they appear; other systems
 * take slots 4-6 in the order they first appear in the yard's trains, and any
 * system past that is drawn in the neutral slot (its name and glyph still say
 * which it is).
 */
export const COLOUR_SLOTS = 6;
export const FIXED_SLOTS: Record<string, number> = { web: 1, aws: 2, salesforce: 3 };

/** System -> slot (1-6, or 0 for neutral) for one yard. Stable for the yard's definitions. */
export function systemSlots(systemsInOrder: string[]): Record<string, number> {
  const out: Record<string, number> = { ...FIXED_SLOTS };
  let next = 4;
  for (const s of systemsInOrder) {
    if (s in out) continue;
    out[s] = next <= COLOUR_SLOTS ? next++ : 0;
  }
  return out;
}
