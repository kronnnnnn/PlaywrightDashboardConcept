# Playwright Dashboard Concept: Switchyard

A concept for a cross-system regression engine and its dashboard. Web (Playwright), AWS and
Salesforce checks are **cars**. Cars are coupled into **trains**, and each **handoff** between
two systems is checked at run time, not just whether each check passed on its own. Every run
writes a manifest, and the dashboard reads the manifests.

The concept is working code: a TypeScript engine, CLI, MCP server and a single-file dashboard,
plus a runnable demo yard that drives real headless Chromium against a simulated AWS and
Salesforce. 23 third-party connectors (email test inboxes, Microsoft 365, Gmail, Slack, Teams,
Twilio, Jira, ServiceNow, Zendesk, GitHub, Azure DevOps, Confluence, DocuSign, Azure and Google
storage, HubSpot, Stripe, Okta, Datadog) plug into the same model.

## What to open first

| Path | What it is |
|---|---|
| `demo/dashboard.html` | The dashboard, prebuilt from the demo yard (self-contained, no server). Download it and open it in a browser; GitHub shows HTML as source. |
| `docs-site/index.html` | The design doc and the dashboard spec as one page, with every screenshot. Open the same way. |
| `switchyard/docs/DESIGN.md` | The design: concepts, schema, run semantics, validation, MCP, the demo, open questions. |
| `switchyard/docs/CONNECTORS.md` | Every third-party connector and operation: config, outputs, the request it makes, a sample car. |
| `switchyard/docs/DASHBOARD.md` | The dashboard spec: every screen and state, interactions, derived numbers, graphics. |
| `switchyard/docs/screenshots/` | Every screen at 1440px, dark mode, and on a phone. |
| `design/gallery.html` | Every graphic in one page: the logo, the cars in every status, locomotives, cabooses, couplers, trains. Light and dark, Copy SVG. |
| `design/logo-concepts/` | The five rounds of logo concepts and how 2.1 was chosen (`design/README.md`). |
| `switchyard/assets/graphics/` | The shipping SVGs (logo and rolling stock), light and dark. |

## The dashboard, in one list

Home · Runs · Run (the train drawn as rail cars, the diagnosis, steps, artifacts) · Failures
(clusters by root cause, flaky cars) · **Advisor** (every recommended change, ranked, with the
evidence and a snippet) · Analytics · Trains (runs, cars, failures, handoffs, design) ·
**Page objects** (which crawler-generated page objects are stale, and what depends on them).
It works with a keyboard and a screen reader, in light and dark, and down to a 390px phone.

## What the demo shows

- `intake-demo`: web submit → AWS receipt → Salesforce processing, with a callback back to the
  web car when Salesforce asks for another document, and a cleanup car (`finally`) that purges
  the test application afterwards. Passing, with flaky history.
- `upload-receipt`: web submit → AWS receipt → web status check, then a cleanup car that purges
  the smoke-test upload. Its status page was
  redesigned after its page object was generated, so the latest runs fail at a locator timeout.
  The dashboard marks `pages/StatusPage.mjs` **Stale**, and the Advisor's first card says to
  regenerate it.
- `support-request`: web support form → Mailsac (the acknowledgement email, with its
  verification code extracted) → Jira (the issue, in To Do) → Slack (the channel post). Three
  real connectors against local mock services, with a slow email, a lost ticket (broken) and a
  revoked Slack token (failed) in its history. Two cleanup cars close the issue and withdraw the
  request afterwards.
- `intake-review`: callbacks and a parallel group together. The upload's receipt and its
  malware scan are checked side by side; Salesforce asks for another document, the train goes
  back to the web car, and the whole group runs again on the supplement (each check waits for a
  record newer than the upload, so the first upload's records don't count) before Salesforce is
  asked again. A cleanup car in `finally` then deletes the test application's uploads, scan
  record and case, whatever happened.
- `support-escalation`: the same services as a **shaped** train. The email and the Jira issue
  are checked side by side (a parallel group), the Slack post is optional (a revoked token is
  noted, not a failure), an escalation car runs only for high-priority requests (`when`), and two
  cleanup cars always run afterwards (`finally`), even when the run breaks: the Jira issue is
  closed (skipped when no issue was ever found), then the test request is withdrawn.
- `order-checkout`: a shop order, with **two parallel groups in a row**. The order settles at
  the first station (Stripe payment, warehouse stock and the Okta account side by side; the Okta
  check is optional), the groups meet at a junction, then it dispatches at the second (the
  SendGrid confirmation and the Jira pick task side by side; the pick task takes the shelf from
  the stock car). An invoice order also needs signed DocuSign terms: that car runs only when the
  payment car **says** the method was `invoice` (a condition on a car's output, not a param).
  The test order is always voided afterwards.

The 56 runs marked `seed-history` are earlier real runs copied back across 14 days, so the
trend views have something to draw. The dashboard shows a banner saying so.

## Run it

```bash
cd switchyard
npm install
npm test                                            # builds, then 21 tests (real headless Chromium)
node dist/cli.js validate --yard examples/demo
node dist/cli.js report   --yard examples/demo      # writes examples/demo/.switchyard/report/index.html
node dist/cli.js serve    --yard examples/demo      # live dashboard on http://127.0.0.1:4477/
node dist/cli.js run upload-receipt --yard examples/demo --env local
node dist/cli.js run support-request --yard examples/demo --env local --param scenario=no_ticket
node dist/cli.js run support-escalation --yard examples/demo --env local --param priority=high
node dist/cli.js run intake-review --yard examples/demo --env local      # callback round a parallel group
node dist/cli.js connectors                         # the third-party connectors
```

Node 20+. Playwright's Chromium is needed for the web cars (`npx playwright install chromium`).
More in `switchyard/README.md`.

## Layout

```
demo/           prebuilt dashboard for the demo yard
docs-site/      the docs as one HTML page, with screenshots and graphics
design/         graphics gallery, coupler drawings, contact sheet, logo concept rounds
switchyard/
  src/          engine, adapters (playwright, aws, salesforce, http, module), connectors/ (23), CLI, MCP, report
  assets/       dashboard.js / dashboard.css (no framework), graphics/
  schema/       JSON Schemas for cars, trains, yards and manifests
  examples/     demo (runnable), intake (a realistic layout), connectors (every connector, validate only)
  docs/         DESIGN.md, DASHBOARD.md, CONNECTORS.md, screenshots
  test/         node --test suite
  tools/        graphics export, gallery, seed-history
```
