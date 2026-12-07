// node --test test/   (after `npm run build`)
// Train shapes: parallel groups (fan-out / join), optional cars, `when`
// conditions and `finally` cleanup cars, on a throwaway yard of module cars so
// nothing here needs a browser or a network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import YAML from "yaml";

const sy = await import("../dist/index.js");

const CAR = `
export default async function step(inputs, ctx) {
  const t0 = Date.now();
  await ctx.step("work", async () => {
    await new Promise((r) => setTimeout(r, inputs.ms ?? 0));
    if (inputs.mode === "fail") throw new Error("it failed on purpose");
    if (inputs.mode === "missing") { const e = new Error("never arrived"); e.name = "NotArrived"; throw e; }
  });
  return { value: (inputs.value ?? "") + "+" + ctx.alias, t0, t1: Date.now() };
}`;

async function yard(trains) {
  const dir = await mkdtemp(join(tmpdir(), "switchyard-shapes-"));
  await mkdir(join(dir, "cars/x"), { recursive: true });
  await mkdir(join(dir, "trains"), { recursive: true });
  await writeFile(join(dir, "yard.yaml"), "yard: shapes\nenvironments:\n  local: { vars: {}, secrets: {} }\n");
  await writeFile(join(dir, "cars/x/step.mjs"), CAR);
  for (const [sys, file] of [["x", "step"], ["slack", "notify"], ["aws", "store"]]) {
    await mkdir(join(dir, "cars", sys), { recursive: true });
    await writeFile(join(dir, `cars/${sys}/${file}.yaml`), `car: ${sys}.${file}
system: ${sys}
adapter: module
timeout_s: 5
inputs:
  value: { type: string, required: false }
  mode: { type: string, required: false }
  ms: { type: number, required: false }
outputs:
  value: { type: string }
  t0: { type: number }
  t1: { type: number }
steps:
  - { id: work, name: Work, kind: action }
config:
  module: cars/x/step.mjs
`);
  }
  for (const [name, body] of Object.entries(trains)) await writeFile(join(dir, `trains/${name}.yaml`), body);
  return sy.loadYard(dir);
}
const run = (c, train, params = {}) => sy.runTrain({ catalog: c, train, env: "local", params, trigger: { kind: "cli", by: "test" }, quiet: true });
const car = (m, a) => m.cars.find((c) => c.alias === a);

const SHAPES = `
train: shapes
environments: [local]
params:
  notify: { type: boolean, default: false }
cars:
  - use: x.step
    as: start
    with: { value: "s" }
  - use: slack.notify
    as: left
    group: fan
    with: { ms: 250 }
    couple: { carry: { value: "{{ cars.start.value }}" } }
  - use: aws.store
    as: right
    group: fan
    with: { ms: 250 }
    couple: { carry: { value: "{{ cars.start.value }}" } }
  - use: x.step
    as: extra
    optional: true
    with: { mode: fail }
    couple: { carry: { value: "{{ cars.start.value }}" } }
  - use: x.step
    as: after_extra
    couple: { carry: { value: "{{ cars.extra.value }}" } }
  - use: slack.notify
    as: ping
    when: { path: params.notify, equals: true }
    couple: { carry: { value: "{{ cars.left.value }}" } }
  - use: x.step
    as: join
    couple: { carry: { value: "{{ cars.right.value }}" } }
finally:
  - use: x.step
    as: tidy
    couple: { carry: { value: "{{ cars.start.value }}" } }
  - use: x.step
    as: tidy_ping
    couple: { carry: { value: "{{ cars.ping.value }}" } }
`;

test("shapes validate clean, and the validator catches misuse", async () => {
  const c = await yard({ shapes: SHAPES });
  const errs = sy.validateYard(c).filter((p) => p.level === "error");
  assert.deepEqual(errs, []);
  const warns = sy.validateYard(c).filter((p) => p.level === "warning").map((p) => p.message);
  assert.ok(warns.some((w) => /"extra" is optional/.test(w)), warns.join("\n"));

  const bad = sy.TrainSpec.parse(YAML.parse(`
train: bad
environments: [local]
cars:
  - use: x.step
    as: a
  - use: x.step
    as: b
    group: g
    couple: { carry: { value: "{{ cars.a.value }}" } }
  - use: x.step
    as: c
    group: g
    couple: { carry: { value: "{{ cars.b.value }}" } }
  - use: x.step
    as: d
    when: { path: inputs.nope, equals: 1 }
    couple: { carry: { value: "{{ cars.a.value }}" } }
  - use: x.step
    as: e
    group: g
    couple: { carry: { value: "{{ cars.a.value }}" } }
finally:
  - use: x.step
    as: f
    group: h
`));
  const msgs = sy.validateTrain(bad, "bad.yaml", c).filter((p) => p.level === "error").map((p) => p.message).join("\n");
  assert.match(msgs, /runs alongside this car in group "g"/);
  assert.match(msgs, /a condition reads params/);
  assert.match(msgs, /group "g" is split/);
  assert.match(msgs, /no groups in finally/);
});

test("a group runs side by side; optional, when and finally do not hurt the run", async () => {
  const c = await yard({ shapes: SHAPES });
  const m = await run(c, "shapes");
  assert.equal(m.status, "passed", m.summary);
  const l = car(m, "left"), r = car(m, "right");
  assert.equal(l.group, "fan");
  // Both legs started before either finished: they ran at the same time.
  assert.ok(l.outputs.t0 < r.outputs.t1 && r.outputs.t0 < l.outputs.t1, "the group did not run in parallel");
  // join waited for both.
  assert.ok(car(m, "join").outputs.t0 >= Math.max(l.outputs.t1, r.outputs.t1));
  assert.equal(car(m, "extra").status, "failed");
  assert.equal(car(m, "extra").optional, true);
  assert.equal(car(m, "after_extra").status, "skipped");
  assert.match(car(m, "after_extra").skip_reason, /extra is optional and failed/);
  assert.equal(car(m, "ping").status, "skipped");
  assert.match(car(m, "ping").skip_reason, /condition not met/);
  assert.equal(car(m, "ping").when, "params.notify is true");
  assert.equal(car(m, "tidy").status, "passed");
  assert.equal(car(m, "tidy").cleanup, true);
  assert.match(car(m, "tidy_ping").skip_reason, /nothing to clean up/);
  assert.match(m.summary, /optional extra did not pass/);

  const n = await run(c, "shapes", { notify: true });
  assert.equal(car(n, "ping").status, "passed");
  assert.equal(car(n, "tidy_ping").status, "passed");
});

test("cleanup runs after a failed main line, and its own failure never changes the status", async () => {
  const c = await yard({
    shapes: SHAPES,
    fails: `
train: fails
environments: [local]
cars:
  - use: x.step
    as: start
  - use: x.step
    as: boom
    with: { mode: fail }
    couple: { carry: { value: "{{ cars.start.value }}" } }
  - use: x.step
    as: never
    couple: { carry: { value: "{{ cars.boom.value }}" } }
finally:
  - use: x.step
    as: tidy
    couple: { carry: { value: "{{ cars.start.value }}" } }
  - use: x.step
    as: tidy_broken
    with: { mode: fail }
`,
  });
  const m = await run(c, "fails");
  assert.equal(m.status, "failed");
  assert.equal(car(m, "never").status, "skipped");
  assert.equal(car(m, "tidy").status, "passed");
  assert.equal(car(m, "tidy_broken").status, "failed");
  assert.match(m.summary, /boom .* failed.*; cleanup tidy_broken failed/);
  // Cleanup records come after every main-line record.
  assert.deepEqual(m.cars.map((x) => x.alias), ["start", "boom", "never", "tidy", "tidy_broken"]);
});
