# Switchyard

A regression engine for flows that cross systems. **Cars** (one step in one system: a web
form, an S3 object, a Salesforce case) are **coupled** into **trains**; every handoff between
them is carried, waited for and checked; a later car can send the train **back** to an earlier
one with a **callback**; every run leaves a **manifest**, drawn on a dashboard. Runs come from a
timetable, CI, the CLI, or people and agents over **MCP**.

The design, the schema and the open questions are in **[docs/DESIGN.md](docs/DESIGN.md)**.

## Try it

```bash
npm install
npm run build
npm test

# A real headless browser + a simulated AWS/Salesforce pipeline:
node dist/cli.js run intake-demo --yard examples/demo --env local --param scenario=needs_info
#   scenarios: happy, needs_info (callback), slow_receipt, lost_in_transit (broken), portal_down (failed)
# upload-receipt fails on purpose: its status page was redesigned after pages/StatusPage.mjs was
# generated, so the dashboard shows a stale page object (see docs/DESIGN.md, the demo section)

node dist/cli.js report --yard examples/demo      # dashboard file: examples/demo/.switchyard/report/index.html
node dist/cli.js serve  --yard examples/demo      # live dashboard: http://127.0.0.1:4477/
node dist/cli.js diagram --yard examples/demo     # Mermaid design docs: examples/demo/docs/diagrams/
```

Playwright, the AWS SDK v3 and jsforce are optional peers, loaded from the project that hosts
the yard. If Playwright lives elsewhere, point `SWITCHYARD_NODE_PATH` at its `node_modules`.

## Layout

```
src/schema.ts       the schema (zod) — JSON Schemas in schema/ are generated from it
src/engine.ts       runs a train: couple, wait, expect, callback, record
src/validate.ts     static checks of every handoff and callback
src/adapters/       playwright, module, http, aws.s3-object, aws.dynamodb-item, salesforce.soql, salesforce.rest
src/diagram.ts      Mermaid + SVG rail diagrams, design docs
src/report.ts       dashboard data;  assets/dashboard.{js,css} the app;  src/serve.ts live server
src/mcp.ts          MCP server
examples/demo       runnable yard (simulated AWS + Salesforce)
examples/intake     real-shaped yard (built-in AWS + Salesforce adapters; validate only)
tools/seed-history.mjs   PREVIEW ONLY: back-dates copies of real runs so trend charts have data (flagged in the UI)
```
