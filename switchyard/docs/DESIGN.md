# Switchyard — design for review

> **Status:** working prototype (v0.1.0). Engine, schema, validator, adapters, diagrams,
> dashboard, MCP server, CLI and tests are built and pass. This document is written for a
> reviewer: what it is, how it is shaped, why, and the decisions still open.
> Section 11 lists the questions a review should answer. The dashboard's layout and styling
> are specified in `DASHBOARD.md`, with screenshots in `docs/screenshots/`.

## 1. What it is

Switchyard is a regression engine for flows that cross systems. A test applicant submits a
form on the web; the upload must land in AWS; Salesforce must create and process a document.
Each of those is checked by its own small unit, and the units are **coupled** so that what one
produces (a reference, an object key, a case id) is carried into the next. The engine proves
every handoff happened, waits for the ones that are asynchronous, follows **callbacks** when a
later system sends work back to an earlier one, and records everything in a **manifest**.

It runs on a schedule (regression), from CI, from the CLI, or on request through **MCP**, so
people and agents can ask for runs and propose new flows without writing code.

### The name

A switchyard is where rail cars are coupled into trains and dispatched onto tracks. The
metaphor carries the whole design:

| Term | Meaning in Switchyard |
|---|---|
| **Car** | One reusable step in one system: submit a form (web), confirm an object (AWS), query a case (Salesforce). Defined once, used by many trains. |
| **Step** | A sub-process inside a car (open form, fill applicant, submit, read reference). The car's own flow diagram, and its timeline at run time. |
| **Coupling** | How a car attaches to the cars before it: what it **carries** (values from earlier cars), how long it **waits** for an async handoff, what it **expects**. |
| **Handoff** | A coupling at run time: held (the value arrived and was right) or broken. |
| **Signal** | Something a car reports besides "done", e.g. `needs_more_info`. |
| **Callback** | A train routes a signal **back** to an earlier car, with a payload; the train re-runs forward from there. |
| **Train** | Cars coupled in order: one end-to-end flow. |
| **Timetable** | When trains run (the regression schedule). |
| **Inbound / outbound track** | Where runs come from (schedule, CI, CLI, MCP) and go (manifest, dashboard, Slack/Teams). |
| **Manifest** | The record of one run: every car visit, step, coupling, callback and artifact. |
| **Yard** | The folder holding cars, trains, timetable and environment config. |

## 2. Architecture

```mermaid
flowchart LR
  crawler["Existing project:<br/>Playwright crawler + page objects"] -- "writes cars/*.yaml<br/>(validated by schema/car.schema.json)" --> yard
  subgraph yard["Yard (a folder in git)"]
    cars["cars/**.yaml + modules"]
    trains["trains/*.yaml"]
    tt["timetable.yaml"]
    cfg["yard.yaml: environments, secret refs"]
  end
  inbound(["Inbound: timetable / CI / CLI / MCP"]) --> engine
  yard --> engine["Engine<br/>couple · wait · expect · callback"]
  engine <--> adapters["Adapters<br/>playwright · aws.s3-object · aws.dynamodb-item<br/>salesforce.soql · salesforce.rest · http · module<br/>+ 23 connectors (src/connectors)"]
  adapters <--> systems[("Web app · AWS · Salesforce<br/>email · Microsoft 365 · Slack · Jira · Confluence<br/>storage · payments · identity · logs")]
  engine --> manifests[("Manifests<br/>.switchyard/runs/*.json")]
  manifests --> dash["Dashboard<br/>report (file) / serve (live)"]
  manifests --> mcp["MCP server<br/>dispatch · status · propose"]
  mcp --> engine
  engine --> outbound(["Outbound: Slack / Teams / webhook"])
```

| Module | File | Notes |
|---|---|---|
| Schema (single source of truth) | `src/schema.ts` | zod; `switchyard schema` exports JSON Schema for the crawler |
| Loader | `src/catalog.ts` | reads the yard; every problem is collected, nothing throws |
| Validator | `src/validate.ts` | static checks of every handoff and callback (section 5) |
| Templates | `src/expr.ts` | `{{ root.path }}` lookups only: no code, statically checkable |
| Engine | `src/engine.ts` | runs one train, writes the manifest after every change |
| Adapters | `src/adapters/*` | one per system type; `registerAdapter` for your own |
| Connectors | `src/connectors/*` | third-party services; each operation registers as an adapter `<connector>.<op>` ([CONNECTORS.md](CONNECTORS.md)) |
| Systems | `src/systems.ts` | every known system's name, category (car shape and glyph) and colour slot |
| Diagrams | `src/diagram.ts` | Mermaid (docs) and SVG rail view (dashboard), from the same definitions |
| Dashboard | `src/report.ts`, `src/serve.ts`, `assets/` | single-page app, static or live |
| MCP | `src/mcp.ts` | stdio server, policy-checked |
| CLI | `src/cli.ts` | `validate`, `run`, `diagram`, `report`, `serve`, `mcp`, … |

Stack: TypeScript on Node ≥ 20, zod 4, the MCP TypeScript SDK. Playwright, the AWS SDK v3 and
jsforce are **optional peer dependencies**, loaded only when a car uses them, from the project
that hosts the yard.

## 3. Schema

The full JSON Schemas are in `schema/` (generated). The shapes, by example:

### 3.1 Car

```yaml
car: salesforce.document_processed      # dotted id, unique in the yard
version: 1
system: salesforce                      # web | aws | salesforce | <your own>
adapter: module                         # which adapter runs it
description: Finds the case for the reference and checks Salesforce finished processing it.
icon: cloud                             # optional: the door icon (default: the adapter's, else the system's)
shape: hopper                           # optional: the car body (default: the system category's)
requestable: true                       # usable in trains proposed over MCP
side_effects: none                      # none | creates | modifies | deletes (read_only envs refuse the others)
timeout_s: 10                           # per attempt
retries: 0                              # transient-error retries (NOT handoff waiting)
inputs:
  reference: { type: string }
  object_key: { type: string, required: false }
outputs:
  case_id: { type: string }
  status: { type: string }
  document_id: { type: string, required: false }
signals:
  needs_more_info:
    description: Salesforce needs another document from the applicant
    payload:
      missing: { type: string }
      reference: { type: string }
steps:                                  # the sub-process, in order
  - { id: query_case, name: Query the case by reference, kind: check }
  - { id: check_status, name: Check processing status, kind: decision, emits: [needs_more_info] }
  - { id: read_document, name: Read the linked document, kind: check }
config:                                 # adapter-specific; may read {{ inputs.* }} {{ env.* }} {{ secrets.* }}
  module: cars/salesforce/document_processed.mjs
source:                                 # provenance, written by a generator
  generator: playwright-crawler@2.3.0
  generated_at: "2026-12-01T14:02:11Z"
  page_object: pages/IntakeFormPage.ts#submit
```

Field rules: a `Field` is `{ type, required (default true), description, secret, enum, default, example }`.
A `secret` field is written as `***` in manifests, logs and MCP replies. A step is
`{ id, name, kind: action|check|wait|transform|decision, description, optional, emits }`.
`optional: true` means "only sometimes runs" (e.g. only on a callback visit): not running it is
*skipped*, not *unreported*.

**Icons and bodies mix and match.** `icon` is any id from `src/icons.ts`: the general set
(`browser`, `bucket`, `cloud`, `envelope`, `chat`, `ticket`, `page`, `card`, `key`, `pulse`,
`crate`, `clock`, `branch`, `terminal`, `agent`) and the AWS services (`aws-s3`, `aws-dynamodb`,
`aws-rds`, `aws-lambda`, `aws-sqs`, `aws-sns`, `aws-eventbridge`, `aws-step-functions`,
`aws-api-gateway`, `aws-cloudwatch`, `aws-cognito`, `aws-ses`, `aws-kinesis`,
`aws-secrets-manager`), and the AWS office and business set (`aws-office-building`, `aws-users`,
`aws-client`, `aws-mobile`, `aws-documents`, `aws-folder`, `aws-workmail`, `aws-workdocs`,
`aws-workspaces`, `aws-chime`, `aws-connect`, `aws-quicksight`). Every icon is optional: a car
wears one only by asking, and the office set is never picked by an adapter. `shape` is any body: `boxcar`, `mailcar`, `coach`, `tankcar`, `hopper`,
`gondola`, `reefer`, `armoured`, `wellcar`, `flatcar`. A train can override both on one car
(`icon:` / `shape:` on its entry) without touching the car. First match wins: the train's
entry, the car, the adapter (`aws.s3-object` wears `aws-s3`, `aws.dynamodb-item` wears
`aws-dynamodb`), then the system's category. The colour never changes with them: it follows the
system. An unknown id is a validation error that lists the valid ones.

### 3.2 Train, coupling, callback

```yaml
train: intake-demo
description: Web submission → AWS receipt → Salesforce processing, with a supplement loop.
environments: [local]
params:
  scenario: { type: string, default: happy, enum: [happy, needs_info, slow_receipt, lost_in_transit, portal_down] }
requests: { allowed: true, environments: [local] }     # MCP policy
cars:
  - use: web.submit_intake_form
    as: submit                                         # alias used in {{ cars.<alias>.<output> }}
    with:                                              # inputs NOT from another car
      applicant_name: "{{ params.applicant_name }}"
      email: "qa+{{ run.stamp }}@example.test"

  - use: aws.confirm_receipt
    as: receipt
    couple:
      carry:                                           # inputs FROM earlier cars: the handoff
        reference: "{{ cars.submit.reference }}"
      wait: { timeout_s: 8, interval_s: 0.5, backoff: 1.5, max_interval_s: 2 }
      expect:
        - { path: content_type, equals: application/pdf }
      on_break: stop                                   # stop | continue

  - use: salesforce.document_processed
    as: document
    couple:
      carry:
        reference: "{{ cars.submit.reference }}"       # may skip cars: drawn under the train
        object_key: "{{ cars.receipt.key }}"
      wait: { timeout_s: 10, interval_s: 0.5 }
      expect: [{ path: status, equals: Processed }]
    callbacks:
      - on: needs_more_info                            # a signal this car declares
        return_to: submit                              # an EARLIER car
        carry:
          existing_reference: "{{ signal.reference }}"
          supplement: "{{ signal.missing }}"
        max_returns: 2                                 # loop guard
finally:                                               # cleanup cars: always run, after the main line
  - use: aws.purge_upload
    as: purge
    couple: { carry: { reference: "{{ cars.submit.reference }}" } }
outbound:
  on: failure                                          # failure | always | success
  notify: [{ kind: slack, target: "env:SLACK_WEBHOOK_URL" }]
```

`with` and `couple.carry` are deliberately separate: a value from another car **is** a handoff,
so it must be declared as one. The validator rejects `{{ cars.* }}` inside `with`.

Expectation operators: `equals`, `not_equals`, `one_of`, `matches` (regex), `exists`. `path`
is dotted into the car's outputs (`record.Status`, `item.status`).

#### Train shapes: parallel, optional, when, finally

A train need not be one straight line. Four keys change its shape (the demo's
`support-escalation` train uses all four):

```yaml
cars:
  - use: web.submit_support_request
    as: submit
  - use: mailsac.acknowledgement             # ┐ a parallel group: consecutive cars with the
    as: email                                # │ same `group` leave together; the next car
    group: confirm                           # │ waits for all of them (fan-out, then join)
    couple: { carry: { email: "{{ cars.submit.email }}", reference: "{{ cars.submit.reference }}" } }
  - use: jira.support_issue                  # │
    as: issue                                # │
    group: confirm                           # ┘
    couple: { carry: { reference: "{{ cars.submit.reference }}" } }
  - use: slack.support_notice
    as: notice
    optional: true                           # may fail or break; the run still passes and says so
    couple: { carry: { key: "{{ cars.issue.key }}", reference: "{{ cars.submit.reference }}" } }
  - use: jira.escalation
    as: escalate
    when: { path: params.priority, equals: high }   # runs only when this holds
    couple: { carry: { key: "{{ cars.issue.key }}" } }
finally:                                     # cleanup: always runs, in order, after the main line
  - use: jira.close_issue
    as: close                                # skipped ("nothing to clean up") when no issue was found
    couple: { carry: { key: "{{ cars.issue.key }}" } }
  - use: web.withdraw_request
    as: withdraw
    couple: { carry: { reference: "{{ cars.submit.reference }}" } }
```

| Key | Means | Rules |
|---|---|---|
| `group: <name>` | parallel branch | members stand together; they may not carry from each other, read each other in `when`, or take part in callbacks; a group at the head takes no coupling |
| `optional: true` | a car that may go down | a failure or break is noted in the summary ("optional notice did not pass") and does not change the status; a car carrying from it is skipped harmlessly (the validator warns) |
| `when: <expectation>` | a condition | same operators as `expect`; `path` reads `params.`, `env.` or `cars.<alias>.` (an earlier car); false = skipped with the reason, not a problem |
| `finally: [cars]` | cleanup | runs in order after the main line, whatever happened (passed, failed, broken or an engine error), before browsers close; may carry from any main car; a car whose source produced nothing is skipped ("nothing to clean up"); its failure is noted ("cleanup withdraw failed") and never changes the status; no groups or callbacks |

**Groups in a row, and a branch on data.** Two groups may stand next to each other: the
second sets off only when every car of the first has finished (the engine joins, then forks
again), and a car of the second may carry from a car of the first. A `when` may read an earlier
car's output, so a train can branch on what a system *said*, not only on how it was started.
The demo's `order-checkout` train does both:

```yaml
cars:
  - { use: web.place_order, as: order, with: { method: "{{ params.method }}" } }
  - { use: stripe.payment_captured, as: payment, group: settle, couple: { carry: { order_id: "{{ cars.order.order_id }}" } } }
  - { use: aws.stock_reserved,      as: stock,   group: settle, couple: { carry: { order_id: "{{ cars.order.order_id }}" } } }
  - { use: okta.customer_verified,  as: account, group: settle, optional: true, couple: { carry: { email: "{{ cars.order.email }}" } } }
  - { use: sendgrid.order_confirmation, as: receipt, group: dispatch, couple: { carry: { order_id: "{{ cars.order.order_id }}" } } }
  - { use: jira.pick_task, as: pick, group: dispatch,
      couple: { carry: { order_id: "{{ cars.order.order_id }}", location: "{{ cars.stock.location }}" } } }  # from the first group
  - use: docusign.credit_terms
    as: terms
    when: { path: cars.payment.method, equals: invoice }     # the branch: what Stripe reported
    couple: { carry: { order_id: "{{ cars.order.order_id }}" } }
finally:
  - { use: stripe.void_test_order, as: void, couple: { carry: { order_id: "{{ cars.order.order_id }}" } } }
```

The rail diagram draws the meeting point as one **junction**: the first group's cars run into a
single "then" knuckle, which forks into the second group, instead of a line from every car to
every car. A real handoff between the groups (stock → pick: `location`) keeps its own knuckle.

**Callbacks and groups together.** A callback may not start in a group or return into one, but
it may go *round* one: from a car after the group back to a car before it. The train then runs
forward from there again, so the whole group runs again as a new visit. The demo's
`intake-review` train does this: Salesforce asks for another document, the train returns to the
web car, and the receipt and malware-scan checks run in parallel again on the supplement. Each
takes the upload time (`after: "{{ cars.submit.submitted_at }}"`) and waits for a record newer
than it, because on a second visit the first upload's records are still there and would pass at
once. Its `finally` car (`aws.purge_upload`) deletes the uploads, the scan record and the case
afterwards, so a broken run leaves nothing behind either.

### 3.3 Yard and timetable

```yaml
# yard.yaml
yard: intake
environments:
  staging:
    vars: { base_url: https://intake.staging.example.com, region: us-east-1, intake_bucket: example-intake-staging }
    secrets: { sf_token: env:SF_STAGING_ACCESS_TOKEN }   # references only; values never in git
  prod:
    read_only: true                                       # cars with side effects are refused here
    vars: { ... }
runs_dir: .switchyard/runs
artifacts_dir: .switchyard/artifacts
mcp: { max_concurrent_runs: 2, default_env: staging }

# timetable.yaml
timetable: nightly
entries:
  - { train: intake-e2e, env: staging, cron: "17 2 * * *", tz: America/Chicago }
```

### 3.4 Manifest (written by the engine)

```text
Manifest  run_id, train, train_version, env, params (redacted), trigger {kind, by, reason},
          status, started_at, finished_at, summary,
          cars[]       one record per VISIT: alias, visit, car, system, status, attempts, duration_ms,
                       inputs, outputs (redacted), error, steps[] {id, status, started_at, duration_ms, note},
                       signal {name, payload}, artifacts[]
          couplings[]  from[], to, visit, carried, held (true|false|null), attempts, waited_ms, reason
          callbacks[]  from, signal, return_to, n, carried, at, honoured
```

## 4. Run semantics

1. **Preflight** (status `error` if any fails, nothing runs): train exists, environment exists
   and is allowed, train validates, params pass type/enum/required, `read_only` environments
   carry no car with side effects, every adapter is registered.
2. **Inputs** for each car, in order of precedence (later wins): field defaults → `with` →
   `couple.carry` → values carried by a callback into this car. A required input with no value
   stops the run as `error`.
3. **Config** is resolved with the car's inputs, the environment's vars and its secrets.
   Secrets resolve only here, and every resolved secret value is scrubbed from what is written.
4. **Attempts.** The adapter runs under `timeout_s`. Then required outputs must be present, then
   the coupling's expectations must hold.
   - A **`NotArrived`** error (no S3 object yet, no Salesforce row yet, a 404) or an unmet
     expectation, inside a `wait` window: retry with backoff. Outside the window, or with no
     wait: the coupling is **broken**.
   - Any other error: retried `retries` times, then the car **failed**. The handoff into it is
     still recorded as held: the values reached the car, and the car failed on its own (a
     locator, a 500). Only a value that never arrives breaks a coupling.
5. **Signals.** If a car that passed emitted a signal and a callback routes it, the train jumps
   back to `return_to`, carrying the callback's values, and runs forward from there (every later
   car runs again as a new visit). Past `max_returns` the run is **broken** ("callback limit").
   A routed signal skips the coupling's expectations on that visit: the car is handing the train
   back, not claiming the forward path is done.
6. **Shapes.** A parallel group's cars run at once and the train joins when all are done; each
   is judged as if it ran alone. A `when` that does not hold skips the car (`skip_reason`), as
   does a carry from a car skipped that way or from an optional car that went down; neither is
   a problem. An optional car's failure is noted in the summary only. Cleanup cars (`finally`)
   run after the main line in every case, including after an engine error, before the
   disposers close browsers and connections; their failures are appended to the summary.
7. **Verdict** is the first problem met: `failed` (a car's own action) or `broken` (a handoff),
   else `passed`. Cars never reached are recorded as `skipped` so the dashboard shows the whole
   train.

Why `failed` and `broken` are different: "the form would not submit" and "the form submitted
but Salesforce never saw it" go to different teams. The dashboard, the outbound message and
the insights all keep them apart.

## 5. Validation (static, before anything runs)

`switchyard validate` (and the engine's preflight, and `propose_train`) check:

- every `use` names a car; aliases are unique (across `cars` and `finally`); the first car (or a
  group at the head) has no coupling
- shapes: a group's members are contiguous and do not carry from (or read in `when`) each
  other; no callback from, or into, a group or a cleanup car; no groups in `finally`; a `when`
  reads `params.` (declared), `env.` or an earlier car; a car carrying from an optional car
  without being optional itself is warned
- every `with` / `carry` key is an input of the car; no key is set both ways
- every required input is provided (or has a default)
- `with` reads only `params`, `env`, `run`; every `params.x` is declared
- every `carry` reads `{{ cars.<alias>.<output> }}` of an **earlier** car that **declares** that output
- callbacks: the signal is declared by the car; `return_to` is an earlier car; carried keys are
  inputs of the target; `{{ signal.x }}` is in the signal's payload
- car config reads only `inputs`, `env`, `secrets`, `run`; required adapter config keys present
- step ids unique; every `emits` names a declared signal
- requestable trains use only requestable cars; request environments are train environments;
  a production-looking environment open to requests is flagged
- timetable entries name real trains and environments; cron has five fields

## 6. Integration with the existing crawler project

The crawler already explores the app and builds page objects. Switchyard needs it to emit
**cars**. The contract:

1. For each page-object action worth testing, write `cars/web/<id>.yaml` that validates against
   `schema/car.schema.json`, with `adapter: playwright`, `source` provenance (generator, time,
   page object, crawl URL, snapshot hash), and one **step per page-object method** the car calls.
2. Write the car's module, which builds the page object and calls each method inside
   `ctx.step(id, fn)`. The demo's `examples/demo/cars/web/submit_intake_form.mjs` and
   `pages/IntakeFormPage.mjs` show the exact shape.
3. Declare `inputs` from the method parameters and `outputs` from what the flow yields (a
   reference, an id). The outputs are what other cars can couple to.
4. Regenerating a car keeps its id; bump `version` when inputs or outputs change, so trains
   that depend on it fail validation instead of failing at run time.
5. Run `switchyard validate` in the crawler's CI after generation.

AWS and Salesforce cars are usually hand-written YAML over the built-in adapters (no code):
see `examples/intake/cars/`.

A module car signals "not there yet" by throwing an error whose `name` is `NotArrived`
(import it from `switchyard`, or declare a three-line class), and emits a signal with
`ctx.emit(name, payload)`.

## 7. MCP

`switchyard mcp --yard <dir>` serves over stdio.

| Tool | Does |
|---|---|
| `list_trains` | trains, whether requestable, request environments, params |
| `describe_train` | the design doc (Mermaid flow, handoffs, callbacks, car sub-processes) |
| `list_cars` | the catalogue; requestable cars are the building blocks for proposals |
| `dispatch` | run a train; returns `run_id` at once; requires a `reason` |
| `run_status` / `get_manifest` / `list_runs` | live and historical results |
| `propose_train` | submit a new train as YAML; validated, saved to `trains/_proposed/`; **never runnable until a human moves it into `trains/`** |

Policy is enforced by the server: `requests.allowed`, `requests.environments`, param checks,
`max_concurrent_runs`. Identity is `SWITCHYARD_USER` (stdio has no caller identity; see 11).

## 8. Dashboard

Laid out after [Piwi](https://github.com/PiwiTests/piwi), the self-hosted Playwright results
dashboard: a sidebar, health first, failures grouped by root cause, and every failure explained
before its evidence. Our own code; only the shape of the screens is borrowed (Piwi is
FSL-1.1-MIT licensed, so no code was copied). One single-page app, two ways to serve it:

- `switchyard report [--inline-artifacts]`: one self-contained HTML file (data embedded; a CI
  artifact, an S3 page, or an email attachment with screenshots inlined)
- `switchyard serve`: live on 127.0.0.1, polls with an ETag, redraws while runs are in flight

| View | What it shows |
|---|---|
| **Sidebar** | search (Ctrl+K), Home / Runs / Failures (open-cluster count) / Analytics / Trains, every train with its latest result |
| **Home** | summary bar (trains, failing now, flaky, average pass rate, open clusters, runs today); **Train health** table: last 20 runs as bars, a tendency (Failing, New failure, Flaky, Recovered, Stable), pass rate, latest run; **Recent activity**; open failure clusters |
| **Runs** | filters (time range, train, env, status, trigger, search), KPI tiles, one row per run: status, train and run number, cluster tag, summary, per-car counts and a car track, trigger, duration |
| **Run** | a **failure headline** above the evidence: where (train › car › step), the error, the streak ("failing for 2 runs, last passed in run #33"), then **Most likely**, **Next**, **Cluster** and **History** (the car's last 25 results, this run outlined). Below: the rail diagram, car visits, step waterfall, handoff in, signal and callback, inputs/outputs, screenshot and trace |
| **Failures › Clusters** | each failed or broken run grouped by root cause: same train, car, step and error once ids, numbers and quoted values are stripped. Open until a later run of the train passes. Expand for diagnosis, history and the runs in it |
| **Failures › Flaky** | cars that pass and fail with no change between: flips, retried passes, cause class (timing of a handoff, the car's action, transient), fail rate, a score, and the run time their failures cost |
| **Trains** | one card per train: tendency, the cars in order, pass rate, the last 40 runs, the latest run on the rail diagram |
| **Train** | header (latest run, pass rate over the last 20, open clusters, flaky cars, MCP policy) beside a **run trend** (cars per run by result); tabs Runs / Cars / Failures / Handoffs / Design (rail diagram, each car's sub-process, Mermaid source) |
| **Analytics** | runs per day by result, pass rate, median duration, handoffs that break most (hold rate, median and p95 wait), cars that fail most, slowest cars, costliest cars |

**The diagnosis is rules, not a model.** It reads the run and the train's history. A broken
handoff whose p95 hold time is over 60% of its wait window reads "slow, not lost" and proposes a
new `timeout_s` (twice the p95). Otherwise it reads "lost between the two systems" and names the
value to look up. A 5xx or network error reads "the environment was down". A wait or locator
timeout reads "the page changed or was slow" and points at the trace and the car's page object. It
states how many clues agree. An LLM explanation (as Piwi offers) is a possible later step.

Status is always icon + word (✓ passed, ⚠ broken, ✕ failed, – skipped), never colour alone;
light and dark themes; systems are colour-keyed (web, AWS, Salesforce) and always labelled.

**Layout and visual spec:** [`DASHBOARD.md`](DASHBOARD.md) has the design tokens (every colour
in light and dark, type, shape), the page frame, each screen's layout and components, the rail
diagram's geometry, interactions, the rules behind every computed number, and open points.
Screenshots of every screen are in [`screenshots/`](screenshots/).

## 8a. Connectors: third-party systems

A **connector** is one service (Mailsac, Jira, Slack...): its address, how it signs in, the
connection settings it needs. Each of its **operations** registers as an adapter named
`<connector>.<operation>`, so a car uses one exactly like a built-in adapter, and the engine,
validator, MCP and dashboard need nothing new.

```yaml
car: mailsac.acknowledgement
system: mailsac
adapter: mailsac.find_message
config:
  api_key: "{{ secrets.mailsac_key }}"
  inbox: "{{ inputs.email }}"
  where: { subject: { contains: "{{ inputs.reference }}" } }
  extract: { code: "Verification code: (\\d{6})" }
```

The rules every connector keeps, so a run reads the same whatever it touched:

- **Not there yet is NotArrived**: a 404 on a lookup, a search with no match, a state not
  reached yet (`status`). Inside the coupling's wait the engine asks again; past it the handoff is
  *broken*. A 401, 403, 429, 5xx or a `fail_status` is the car *failing*. So "the email never
  came" and "our Mailsac key was revoked" land in different places on the dashboard.
- **Only this run counts**: searches keep what appeared after the run started (`since: run`), so
  a message or ticket left by an earlier run cannot pass a later one.
- **`where`** filters on any field of the result, **`expect: none`** inverts a search (no error
  logged, no duplicate ticket), **`extract`** pulls a code or link out of a message body for the
  next car, **`base_url`** points at a region, a self-hosted instance or a mock.
- **Evidence**: the matched item is saved as a JSON artifact and linked from the run.
- The validator errors when a car uses a connector operation that writes (`jira.create_issue`,
  `slack.post_message`) without declaring `side_effects`, so read-only environments refuse it;
  it warns when the car's `system` differs from the connector's, and when a credential is written
  into a car instead of read from `{{ secrets.* }}`.

| Category | Car | Connectors |
|---|---|---|
| Email | mail car, envelope | Mailsac, Mailosaur, MailSlurp, Mailtrap, Outlook (Microsoft 365), Gmail, SendGrid, Mailgun |
| Messaging | coach, speech bubble | Slack, Microsoft Teams, Twilio |
| Work tracking | gondola, ticket | Jira, ServiceNow, Zendesk, GitHub, Azure DevOps |
| Docs and e-signature | reefer, page | Confluence, DocuSign |
| Storage | tank car, bucket | Azure Blob, Google Cloud Storage, SharePoint / OneDrive (plus the built-in S3) |
| CRM | hopper, cloud | HubSpot (plus the built-in Salesforce) |
| Payments | armoured car, card | Stripe |
| Identity | well car, key | Okta |
| Logs | flatcar, pulse | Datadog |

Colour follows the system, not the category: web, AWS and Salesforce keep slots 1-3; other
systems take slots 4-6 in the order they first appear in the yard's trains; past six, a car is
neutral grey and its glyph and name say what it is. Every operation, its config, outputs and a
sample car are in [CONNECTORS.md](CONNECTORS.md), generated from the code
(`switchyard connectors --docs docs/CONNECTORS.md`). `examples/connectors` has a car for every
operation in seven realistic trains; the demo's `support-request` train runs Mailsac, Jira and
Slack end to end against local mock services, and `support-escalation` runs the same services
as a shaped train (a parallel group, an optional car, a condition and a cleanup car).

## 9. Example: the demo train

```mermaid
flowchart LR
  entry(["Inbound: schedule / CI / MCP request"])
  subgraph submit["submit · web.submit_intake_form (web)"]
    direction TB
    submit__open_form["Open the intake form"]
    submit__fill_applicant["Fill applicant details"]
    submit__attach_document["Attach the PDF"]
    submit__attach_supplement["Add to earlier submission"]
    submit__submit["Submit"]
    submit__read_confirmation{{"Read the reference"}}
    submit__open_form --> submit__fill_applicant
    submit__fill_applicant --> submit__attach_document
    submit__attach_document --> submit__attach_supplement
    submit__attach_supplement --> submit__submit
    submit__submit --> submit__read_confirmation
  end
  subgraph receipt["receipt · aws.confirm_receipt (aws)"]
    direction TB
    receipt__head_object{{"HeadObject on the intake key"}}
    receipt__verify_object{{"Verify size and content type"}}
    receipt__head_object --> receipt__verify_object
  end
  subgraph document["document · salesforce.document_processed (salesforce)"]
    direction TB
    document__query_case{{"Query the case by reference"}}
    document__check_status{"Check processing status"}
    document__read_document{{"Read the linked document"}}
    document__query_case --> document__check_status
    document__check_status --> document__read_document
  end
  entry --> submit__open_form
  submit__read_confirmation ==>|"handoff: reference, expected_size · wait ≤ 8s"| receipt__head_object
  submit__read_confirmation ==>|"handoff: reference · wait ≤ 10s"| document__query_case
  receipt__verify_object ==>|"handoff: object_key · wait ≤ 10s"| document__query_case
  document__check_status -.->|"callback: needs_more_info (max 2) · existing_reference, supplement"| submit__open_form
  exit(["Outbound: manifest + notify"])
  document__read_document --> exit
```

One car's sub-process (generated per car by `switchyard diagram`):

```mermaid
flowchart TD
  in(("in: reference, object_key"))
  s__query_case{{"Query the case by reference"}}
  s__check_status{"Check processing status"}
  s__read_document{{"Read the linked document"}}
  out(("handoff: case_id, status, document_id"))
  in --> s__query_case
  s__query_case --> s__check_status
  s__check_status --> s__read_document
  s__read_document --> out
  sig_needs_more_info[["signal: needs_more_info (missing, reference, case_id)"]]
  s__check_status -.->|"Salesforce needs another document from the applicant"| sig_needs_more_info
  sig_needs_more_info -.->|"callback, if the train routes it"| back(["return to an earlier car"])
```

Verified behaviour of this train (real headless Chromium; AWS and Salesforce simulated on disk):

| Scenario | Result | What the manifest shows |
|---|---|---|
| `happy` | passed | 2/2 couplings held |
| `needs_info` | passed | Salesforce signals → callback to `submit` (visit 2, supplement attached) → 4/4 held, 1 callback |
| `slow_receipt` | passed | receipt waited ~4 s with backoff |
| `lost_in_transit` | **broken** | coupling into `receipt`: no object after the wait window |
| `portal_down` | **failed** | `submit` step `read_confirmation` failed (503), screenshot + trace attached |
| bad param | **error** | refused before the train left |

The second train, `upload-receipt`, ends with `status` (`web.check_status`), a car the crawler
generated on 2026-10-30 from `pages/StatusPage.mjs`. The demo's status page has since been
redesigned (its button now reads "Track submission"), so that car fails at a locator timeout
while the handoff into it holds: the run is **failed**, the page object shows as **Stale** on
the dashboard's Page objects view, and the Advisor's first card says to regenerate it. The
demo history was recorded with the original page, then three runs after the redesign. To see
it pass again, change the button back to "Check status" in `examples/demo/site/status.html`.

## 10. What is built, and what is not

| Area | State |
|---|---|
| Schema, loader, validator, templates | built, tested |
| Engine: couplings, waits, expectations, callbacks, steps, timeouts, retries, redaction, read-only guard | built, tested |
| Train shapes: parallel groups, optional cars, `when` conditions, `finally` cleanup | built, tested (`test/shapes.test.mjs`); drawn in the rail diagram, Mermaid and design docs |
| Adapters: playwright, module, http | built; playwright tested in the demo |
| Adapters: aws.s3-object, aws.dynamodb-item, salesforce.soql (bound params), salesforce.rest | built, **not run against real services** (no credentials here); SOQL binding is tested |
| Diagrams: Mermaid train + per-car, SVG rail view, design docs | built; all Mermaid verified to render |
| Dashboard: report + live serve, failure clusters, flaky scoring, rule-based diagnosis | built; screenshotted in light and dark |
| MCP server, 8 tools, request policy, proposals | built; driven by a real MCP client in a smoke test |
| Connectors: 23 services, 30 operations (email, Microsoft 365, messaging, work tracking, docs, storage, CRM, payments, identity, logs) | built; every operation's request is pinned by a test against a recording server; Mailsac, Jira and Slack run end to end against local mocks in the demo; **none run against the real services** (no accounts here) |
| Outbound: Slack, Teams, webhook | built, not exercised; email not built |
| Timetable | schema + `switchyard timetable` prints crontab lines; no built-in scheduler |
| Secrets | `env:` only; `aws-sm:` / `ssm:` reserved |
| Storage | manifests as JSON files; one interface (`store.ts`) to swap for S3/DynamoDB |

## 11. Open questions for the reviewer

**Naming**

1. Do *car / coupling / train / callback / signal* read clearly to the team, or should any be
   plainer (e.g. *step* for car, *handoff* for coupling)? Today *step* means a car's
   sub-process, and *handoff* is a coupling at run time.
2. Is `broken` (handoff) vs `failed` (car) the right pair of words for the two failure kinds?
3. Package and CLI name: `switchyard` is unchecked against npm, internal registries and
   trademarks.

**Implementation**

4. **Callback semantics.** Today a callback re-runs every car from `return_to` forward. Should a
   callback be able to resume at a specific car instead (skip re-checking AWS on the second
   visit)? The schema has room for a `resume_at` field.
5. **Async callbacks from outside.** A real system may call *us* back (a webhook from
   Salesforce or an SNS message) rather than being polled. Proposed: an `aws.sqs-message` /
   `webhook-wait` adapter whose car waits for a message correlated by reference.
6. **Identity on MCP.** stdio has no caller identity; `SWITCHYARD_USER` is trusted. For a
   shared server, move to the MCP HTTP transport behind the company SSO and take identity from
   the token. `requests.approvers` exists in the schema but is not enforced.
7. **Proposals.** Proposed trains are files for a human to move. Should they become pull
   requests instead (reviewed in git, like any code)?
8. **Storage and retention.** JSON files scale to thousands of runs. For a team, write
   manifests to S3 (or DynamoDB) and point the dashboard at that. How long are runs kept?
9. **Test data.** Runs create real records (cases, uploads) in staging. Is there a cleanup
   contract (a `teardown` car per train, or a sweeper by `run.stamp`)?
10. **Parallelism.** A run executes cars in order; trains run in parallel only as separate
    processes. Is a train with parallel branches (fan-out: check S3 and DynamoDB at once) needed?
11. **IAM-signed APIs.** API Gateway behind IAM needs a SigV4 `http` variant.
12. **Diagnosis.** Keep the rule-based "most likely / next", or add an optional LLM pass (Piwi does both) over a cluster with the car's source and the manifest?
13. **Dashboard hosting.** `serve` has no auth and binds to localhost. Behind SSO, or publish the
    static `report` to an internal bucket?

## 12. Running it

```bash
npm install && npm run build
npm test                                            # 11 tests, real Chromium
node dist/cli.js validate --yard examples/demo
SWITCHYARD_NODE_PATH=<dir with playwright> \
  node dist/cli.js run intake-demo --yard examples/demo --env local --param scenario=needs_info
node dist/cli.js report --yard examples/demo        # .switchyard/report/index.html
node dist/cli.js serve  --yard examples/demo        # http://127.0.0.1:4477/
node dist/cli.js diagram --yard examples/demo       # docs/diagrams/*.md
node dist/cli.js mcp --yard examples/demo           # MCP over stdio
```
