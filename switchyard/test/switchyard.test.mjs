// node --test test/   (after `npm run build`)
// The engine tests drive real headless Chromium against the demo yard, copied
// to a temp folder so runs never land in the repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import YAML from "yaml";

process.env.SWITCHYARD_SIM_SPEED ??= "0.3";

const sy = await import("../dist/index.js");
const { resolve: resolveTpl } = await import("../dist/expr.js");
const { bindSoql } = await import("../dist/adapters/salesforce.js");

const ROOT = new URL("..", import.meta.url).pathname;

async function demoCopy() {
  const dir = await mkdtemp(join(tmpdir(), "switchyard-"));
  await cp(join(ROOT, "examples/demo"), dir, { recursive: true, filter: (p) => !p.includes(".switchyard") });
  return sy.loadYard(dir);
}
const run = (catalog, train, params = {}) =>
  sy.runTrain({ catalog, train, env: "local", params, trigger: { kind: "cli", by: "test" }, quiet: true });

test("example yards validate with no errors", async () => {
  for (const y of ["examples/demo", "examples/intake"]) {
    const problems = sy.validateYard(await sy.loadYard(join(ROOT, y)));
    assert.deepEqual(problems.filter((p) => p.level === "error"), [], y);
  }
});

test("validator catches bad handoffs and callbacks", async () => {
  const c = await sy.loadYard(join(ROOT, "examples/demo"));
  const bad = sy.TrainSpec.parse(YAML.parse(`
train: bad
environments: [local]
cars:
  - use: web.submit_intake_form
    as: submit
    with: { applicant_name: x, email: "{{ cars.receipt.key }}" }
    callbacks: [{ on: needs_more_info, return_to: receipt }]
  - use: aws.confirm_receipt
    as: receipt
    couple: { carry: { reference: "{{ cars.document.case_id }}" } }
  - use: salesforce.document_processed
    as: document
    couple: { carry: { reference: "{{ cars.submit.nope }}" } }
    callbacks: [{ on: not_a_signal, return_to: submit, carry: { supplement: "{{ signal.missing }}" } }]
`));
  const msgs = sy.validateTrain(bad, "bad.yaml", c).filter((p) => p.level === "error").map((p) => p.message).join("\n");
  assert.match(msgs, /a value from another car is a handoff/);
  assert.match(msgs, /"document" is not an earlier car/);
  assert.match(msgs, /has no output "nope"/);
  assert.match(msgs, /does not declare signal "not_a_signal"/);
  assert.match(msgs, /"receipt" is not an earlier car in this train/);
});

test("templates keep types and interpolate strings", () => {
  const scope = { params: { n: 3 }, cars: { a: { ref: "INT-1" } }, run: { id: "r", stamp: "s" } };
  assert.equal(resolveTpl("{{ params.n }}", scope), 3);
  assert.equal(resolveTpl("ref={{ cars.a.ref }}", scope), "ref=INT-1");
  assert.throws(() => resolveTpl("{{ cars.b.ref }}", scope), /has no value/);
  assert.throws(() => resolveTpl("{{ secrets.x }}", scope), /only readable in car config/);
});

test("SOQL binds are quoted and escaped, never spliced", () => {
  assert.equal(bindSoql("WHERE Ref__c = :ref AND N = :n", { ref: "a' OR Id != '", n: 2 }), "WHERE Ref__c = 'a\\' OR Id != \\'' AND N = 2");
  assert.throws(() => bindSoql("WHERE X = :missing", {}), /has no value/);
});

test("happy path: every coupling holds", async () => {
  const m = await run(await demoCopy(), "intake-demo");
  assert.equal(m.status, "passed", m.summary);
  assert.equal(m.couplings.length, 3, "submit → receipt → document, then the cleanup car");
  assert.ok(m.couplings.every((c) => c.held));
  const submit = m.cars.find((c) => c.alias === "submit");
  assert.deepEqual(submit.steps.map((s) => s.status), ["passed", "passed", "passed", "skipped", "passed", "passed"]);
  const purge = m.cars.at(-1);
  assert.equal(purge.alias, "purge");
  assert.equal(purge.cleanup, true);
  assert.equal(purge.status, "passed");
  assert.match(purge.outputs.removed, /bucket/);
});

test("intake-demo with the portal down: the cleanup car has nothing to clean up", async () => {
  const m = await run(await demoCopy(), "intake-demo", { scenario: "portal_down" });
  assert.equal(m.status, "failed");
  const purge = m.cars.find((c) => c.alias === "purge");
  assert.equal(purge.status, "skipped");
  assert.match(purge.skip_reason, /nothing to clean up: submit produced nothing/);
});

test("needs_info: the callback returns to the web car and the train completes", async () => {
  const m = await run(await demoCopy(), "intake-demo", { scenario: "needs_info" });
  assert.equal(m.status, "passed", m.summary);
  assert.equal(m.callbacks.length, 1);
  assert.equal(m.callbacks[0].return_to, "submit");
  assert.equal(m.callbacks[0].carried.supplement, "proof_of_address");
  assert.deepEqual(m.cars.map((c) => `${c.alias}:${c.visit}`), ["submit:1", "receipt:1", "document:1", "submit:2", "receipt:2", "document:2", "purge:1"]);
  assert.equal(m.cars[3].steps.find((s) => s.id === "attach_supplement").status, "passed");
});

test("lost_in_transit: the handoff never arrives, so the coupling is broken", async () => {
  const m = await run(await demoCopy(), "upload-receipt", { scenario: "lost_in_transit" });
  assert.equal(m.status, "broken");
  assert.equal(m.couplings[0].held, false);
  assert.match(m.couplings[0].reason, /no object/);
});

test("portal_down: the web car fails, with a screenshot", async () => {
  const c = await demoCopy();
  const m = await run(c, "upload-receipt", { scenario: "portal_down" });
  assert.equal(m.status, "failed");
  const submit = m.cars[0];
  assert.equal(submit.steps.at(-1).status, "failed");
  const shot = submit.artifacts.find((a) => a.endsWith("failure.png"));
  assert.ok(shot, "screenshot recorded");
  assert.ok((await stat(join(c.root, shot))).size > 1000);
  assert.equal(m.cars[1].status, "skipped");
  const purge = m.cars.find((v) => v.alias === "purge");
  assert.equal(purge.status, "skipped");
  assert.match(purge.skip_reason, /nothing to clean up: submit produced nothing/);
});

test("stale page object: the car fails at its locator, but the handoff into it held", async () => {
  // The demo's status page was redesigned after pages/StatusPage.mjs was generated.
  const m = await run(await demoCopy(), "upload-receipt");
  assert.equal(m.status, "failed", m.summary);
  const status = m.cars.find((c) => c.alias === "status");
  assert.equal(status.status, "failed");
  assert.equal(status.steps.find((s) => s.id === "check_status").status, "failed");
  assert.match(status.error, /getByRole\('button', \{ name: 'Check status' \}\)/);
  assert.ok(!/\u001b\[/.test(status.error), "no terminal colour codes in the stored error");
  const into = m.couplings.find((c) => c.to === "status");
  assert.equal(into.held, true, "the reference reached the car; the car failed on its own");
  assert.equal(into.reason, undefined);
  // The smoke upload is purged even though the train failed.
  const purge = m.cars.at(-1);
  assert.deepEqual([purge.alias, purge.cleanup, purge.status], ["purge", true, "passed"]);
  assert.match(purge.outputs.removed, /bucket/);
  assert.equal(m.status, "failed", "a cleanup car never changes the status");
});

test("bad params stop the train before it leaves", async () => {
  const m = await run(await demoCopy(), "intake-demo", { scenario: "nope" });
  assert.equal(m.status, "error");
  assert.match(m.summary, /must be one of/);
  assert.equal(m.cars.length, 0);
});

test("diagrams and dashboard render from the definitions and manifests", async () => {
  const c = await demoCopy();
  await run(c, "intake-demo", { scenario: "needs_info" });
  const t = c.trains.get("intake-demo").spec;
  const mm = sy.mermaidTrain(t, c);
  assert.match(mm, /subgraph submit/);
  assert.match(mm, /-\.->\|"callback: needs_more_info/);
  assert.match(sy.svgTrain(t, c), /class="callback/);
  const runs = await sy.listManifests(join(c.root, ".switchyard/runs"));
  const html = sy.renderDashboard(sy.buildData(c, runs, { live: false, artifactBase: "" }));
  assert.match(html, /id="sy-data"/);
  const icons = JSON.parse(html.split('id="sy-icons">')[1].split("</script>")[0]);
  for (const id of ["home", "runs", "failures", "advisor", "analytics", "trains", "pages", "cars", "handoffs", "design", "clusters", "flaky"]) assert.match(icons[id], /^<svg [^>]*viewBox="0 0 20 20"[^]*currentColor[^]*<\/svg>$/, id);
  assert.ok(!/<\/script>[^]*<\/script>[^]*<\/script>[^]*<\/script>/.test(html.split('id="sy-data"')[1].split("</script>")[0]), "data cannot close the script");
  const md = sy.designDoc(t, c);
  assert.match(md, /## Callbacks/);
  assert.match(md, /```mermaid/);
});

test("JSON Schema export covers every published schema", async () => {
  const { z } = await import("zod");
  for (const [name, s] of Object.entries(sy.PUBLISHED_SCHEMAS)) {
    const j = z.toJSONSchema(s, { io: "input", unrepresentable: "any" });
    assert.equal(j.type, "object", name);
  }
  // A crawler-written car parses against the schema.
  const car = YAML.parse(await readFile(join(ROOT, "examples/intake/cars/web/submit_intake_form.yaml"), "utf8"));
  assert.ok(sy.CarSpec.safeParse(car).success);
});

test("a callback round a parallel group re-runs the whole group on the supplement, then cleans up", async () => {
  const c = await demoCopy();
  const m = await run(c, "intake-review", { scenario: "needs_info" });
  assert.equal(m.status, "passed", m.summary);
  assert.equal(m.callbacks.length, 1);
  assert.deepEqual(m.cars.map((v) => `${v.alias}${v.visit}`), ["submit1", "receipt1", "scan1", "document1", "submit2", "receipt2", "scan2", "document2", "purge1"]);
  assert.equal(m.cars[8].cleanup, true);
  assert.match(m.cars[8].outputs.removed, /bucket/);
  for (const v of m.cars.filter((x) => x.alias === "receipt" || x.alias === "scan")) assert.equal(v.group, "checks");
  // Visit 2 waited for the supplement's own records: the first upload's do not count.
  const submit2 = Date.parse(m.cars[4].started_at);
  for (const v of m.cars.slice(5, 7)) assert.ok(Date.parse(v.started_at) >= submit2 && v.attempts > 1, `${v.alias} visit 2 passed on stale records`);

  // A callback may go round a group, never into or out of one.
  const into = sy.TrainSpec.parse({ ...YAML.parse(await readFile(join(c.root, "trains/intake-review.yaml"), "utf8")) });
  into.cars[3].callbacks[0].return_to = "receipt";
  assert.match(sy.validateTrain(into, "x.yaml", c).filter((p) => p.level === "error").map((p) => p.message).join("\n"), /in a parallel group/);

  // Broken main line: the cleanup still runs.
  const b = await run(c, "intake-review", { scenario: "lost_in_transit" });
  assert.equal(b.status, "broken");
  assert.equal(b.cars.find((v) => v.alias === "purge").status, "passed");
});

test("support-escalation cleans up with two cars: the issue is closed, then the request withdrawn", async () => {
  const c = await demoCopy();
  const m = await run(c, "support-escalation", { scenario: "happy" });
  assert.equal(m.status, "passed", m.summary);
  const tail = m.cars.slice(-2);
  assert.deepEqual(tail.map((v) => v.alias), ["close", "withdraw"]);
  for (const v of tail) assert.equal(v.cleanup, true);
  assert.equal(tail[0].status, "passed");
  assert.equal(tail[0].outputs.status, "Done");
  assert.equal(tail[0].outputs.was, "To Do");
  assert.equal(tail[1].status, "passed");

  // No issue was ever found: closing it is skipped, withdrawing still runs.
  const b = await run(c, "support-escalation", { scenario: "no_ticket" });
  assert.equal(b.status, "broken");
  const close = b.cars.find((v) => v.alias === "close");
  assert.equal(close.status, "skipped");
  assert.match(close.skip_reason, /nothing to clean up: issue produced nothing/);
  assert.equal(b.cars.find((v) => v.alias === "withdraw").status, "passed");
});

test("order-checkout: two parallel groups meet at a junction, and a branch reads a car's output", async () => {
  const c = await demoCopy();
  const card = await run(c, "order-checkout", { method: "card" });
  assert.equal(card.status, "passed", card.summary);
  assert.deepEqual(card.cars.map((v) => v.alias), ["order", "payment", "stock", "account", "receipt", "pick", "terms", "void"]);
  for (const a of ["payment", "stock", "account"]) assert.equal(card.cars.find((v) => v.alias === a).group, "settle");
  for (const a of ["receipt", "pick"]) assert.equal(card.cars.find((v) => v.alias === a).group, "dispatch");
  // The dispatch group sets off only once all of settle has finished.
  const settled = Math.max(...card.cars.filter((v) => v.group === "settle").map((v) => Date.parse(v.started_at) + v.duration_ms));
  for (const v of card.cars.filter((x) => x.group === "dispatch")) assert.ok(Date.parse(v.started_at) >= settled, `${v.alias} left before settle joined`);
  // The branch: a card payment needs no credit terms.
  const terms = card.cars.find((v) => v.alias === "terms");
  assert.equal(terms.status, "skipped");
  assert.match(terms.skip_reason, /condition not met/);
  assert.match(card.cars.at(-1).outputs.released, /refund/);

  const inv = await run(c, "order-checkout", { method: "invoice" });
  assert.equal(inv.status, "passed", inv.summary);
  assert.equal(inv.cars.find((v) => v.alias === "terms").outputs.status, "completed");

  // The optional account check may go down; out of stock breaks the run, and the order is still voided.
  const okta = await run(c, "order-checkout", { scenario: "okta_down" });
  assert.equal(okta.status, "passed");
  assert.match(okta.summary, /optional account did not pass/);
  const oos = await run(c, "order-checkout", { scenario: "out_of_stock" });
  assert.equal(oos.status, "broken");
  assert.equal(oos.cars.find((v) => v.alias === "void").status, "passed");

  const t = c.trains.get("order-checkout").spec;
  const svg = sy.svgTrain(t, c, inv);
  assert.equal((svg.match(/class="coupling junction/g) ?? []).length, 1, "one junction between settle and dispatch");
  assert.match(sy.mermaidTrain(t, c), /jn_2\(\("then"\)\)/);
});

test("icons and bodies mix and match: train entry, then car, then adapter, then category", async () => {
  const { carLook, ICON_IDS } = await import("../dist/icons.js");
  const { carGroup, LIGHT } = await import("../dist/graphics.js");
  const { CarSpec } = await import("../dist/schema.js");
  assert.deepEqual(carLook({ adapter: "aws.s3-object" }), { icon: "aws-s3", shape: undefined });
  assert.deepEqual(carLook({ adapter: "aws.s3-object", icon: "aws-lambda", shape: "flatcar" }, { icon: "aws-sqs" }), { icon: "aws-sqs", shape: "flatcar" });
  assert.deepEqual(carLook({ adapter: "module" }), { icon: undefined, shape: undefined });
  for (const id of ICON_IDS) assert.ok(carGroup("aws", "design", LIGHT, 2, { icon: id }).length > 500, id);
  // a different icon or body changes the drawing, never the system colour
  const plain = carGroup("aws", "design", LIGHT, 2), lambda = carGroup("aws", "design", LIGHT, 2, { icon: "aws-lambda", shape: "flatcar" });
  assert.notEqual(plain, lambda);
  assert.ok(lambda.includes(LIGHT.series[2]));
  assert.equal(CarSpec.safeParse({ car: "a.b", system: "aws", adapter: "module", icon: "aws-nope" }).success, false);
});
