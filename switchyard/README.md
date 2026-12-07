# Switchyard

A regression engine for flows that cross systems. **Cars** (one step in one system: a web
form, an S3 object, a Salesforce case) are **coupled** into **trains**; every handoff between
them is carried, waited for and checked; a later car can send the train **back** to an earlier
one with a **callback**. A train can also branch: cars in a **group** run side by side and join,
an **optional** car may go down without failing the run, a **when** condition skips a car, and
**finally** cars clean up whatever happened. Every run leaves a **manifest**, drawn on a dashboard. Runs come from a
timetable, CI, the CLI, or people and agents over **MCP**.

The design, the schema and the open questions are in **[docs/DESIGN.md](docs/DESIGN.md)**.
The 23 bundled third-party connectors (email, Microsoft 365, Slack, Jira, Confluence, cloud
storage, Stripe, Okta, Datadog and more) are in **[docs/CONNECTORS.md](docs/CONNECTORS.md)**.

## Try it

```bash
npm install
npm run build
npm test

# A real headless browser + a simulated AWS/Salesforce pipeline:
node dist/cli.js run intake-demo --yard examples/demo --env local --param scenario=needs_info
#   scenarios: happy, needs_info (callback), slow_receipt, lost_in_transit (broken), portal_down (failed)
# Three real connectors (Mailsac, Jira, Slack) against local mock services:
node dist/cli.js run support-request --yard examples/demo --env local --param scenario=happy
#   scenarios: happy, slow_email, no_ticket (broken), slack_token_revoked (failed)
# The same services as a shaped train: a parallel group, an optional car, a condition, a cleanup car:
node dist/cli.js run support-escalation --yard examples/demo --env local --param priority=high
#   slack_token_revoked passes (the Slack car is optional); no_ticket breaks, and the cleanup still runs
# A callback round a parallel group: Salesforce asks for more, and the group runs again on the supplement:
node dist/cli.js run intake-review --yard examples/demo --env local --param scenario=needs_info
# upload-receipt fails on purpose: its status page was redesigned after pages/StatusPage.mjs was
# generated, so the dashboard shows a stale page object (see docs/DESIGN.md, the demo section)

node dist/cli.js report --yard examples/demo      # dashboard file: examples/demo/.switchyard/report/index.html
node dist/cli.js serve  --yard examples/demo      # live dashboard: http://127.0.0.1:4477/
node dist/cli.js diagram --yard examples/demo     # Mermaid design docs: examples/demo/docs/diagrams/

node dist/cli.js connectors                       # every connector and its operations
node dist/cli.js connectors jira                  # a sample car per Jira operation
node dist/cli.js connectors --cars cars           # sample cars for all of them, to edit
```

Playwright, the AWS SDK v3 and jsforce are optional peers, loaded from the project that hosts
the yard. If Playwright lives elsewhere, point `SWITCHYARD_NODE_PATH` at its `node_modules`.

## Layout

```
src/schema.ts       the schema (zod) — JSON Schemas in schema/ are generated from it
src/engine.ts       runs a train: couple, wait, expect, callback, record
src/validate.ts     static checks of every handoff and callback
src/adapters/       playwright, module, http, aws.s3-object, aws.dynamodb-item, salesforce.soql, salesforce.rest
src/connectors/     23 third-party connectors (core.ts: the shared HTTP, auth, match and evidence rules)
src/systems.ts      every known system: name, category (car shape and glyph), colour slots
src/diagram.ts      Mermaid + SVG rail diagrams, design docs
src/report.ts       dashboard data;  assets/dashboard.{js,css} the app;  src/serve.ts live server
src/mcp.ts          MCP server
examples/demo       runnable yard (simulated AWS + Salesforce)
examples/intake     real-shaped yard (built-in AWS + Salesforce adapters; validate only)
examples/connectors every connector as a car, in 7 realistic trains (validate only)
tools/seed-history.mjs   PREVIEW ONLY: back-dates copies of real runs so trend charts have data (flagged in the UI)
```
