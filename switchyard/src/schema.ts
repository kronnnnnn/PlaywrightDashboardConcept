/**
 * Switchyard schema — the single source of truth for every file the yard reads
 * and every record it writes. The JSON Schemas in `schema/` are generated from
 * this file (`switchyard schema`), so an external generator (the crawler) can
 * validate its output without importing TypeScript.
 *
 *   Car       one reusable step in one system (submit a form, find an S3 object,
 *             query Salesforce). Lives in cars/*.yaml; usually generated.
 *   Step      a sub-process inside a car (fill the form, click submit, read the
 *             confirmation). Documented in the car, reported at run time.
 *   Signal    something a car can say besides "done" (needs_more_info). A train
 *             can route a signal back to an earlier car: a CALLBACK.
 *   Coupling  how a car attaches to the cars before it: which values it carries
 *             across, how long to wait for them to arrive, what must be true.
 *   Train     an ordered list of coupled cars: one end-to-end flow.
 *   Timetable when trains run (the regression schedule).
 *   Yard      environments, secrets (by reference only) and engine settings.
 *   Request   a run asked for by a person or an agent (CLI, CI, MCP).
 *   Manifest  the record of one run: every car, every coupling, every artifact.
 */
import { z } from "zod";
import { CAR_SHAPES, ICON_IDS } from "./icons.js";

// ── Shared pieces ──────────────────────────────────────────────────────────

/** Dotted lowercase id: `web.submit_intake_form`, `claims-intake`. */
export const Ident = z
  .string()
  .regex(/^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)*$/, "lowercase dotted id, e.g. web.submit_form");

/** A car alias inside one train: `submit`, `receipt`. Used in `{{ cars.<alias>.<output> }}`. */
export const Alias = z.string().regex(/^[a-z][a-z0-9_]*$/, "lowercase alias, e.g. receipt");

export const ValueType = z.enum(["string", "number", "boolean", "object", "array", "any"]);

/** A named value a car takes or produces, or a parameter a train takes. */
export const Field = z.object({
  type: ValueType.default("string"),
  required: z.boolean().default(true),
  description: z.string().optional(),
  /** Never written to a manifest, a log or an MCP reply in clear. */
  secret: z.boolean().default(false),
  /** Fixed choices; an MCP request is refused outside them. */
  enum: z.array(z.union([z.string(), z.number(), z.boolean()])).optional(),
  default: z.unknown().optional(),
  example: z.unknown().optional(),
});
export type Field = z.output<typeof Field>;

const FieldMap = z.record(z.string().regex(/^[a-z][a-z0-9_]*$/), Field).default({});

/**
 * A template value: a literal, or a string containing `{{ expr }}`.
 * expr is one of: params.<name> | env.<name> | cars.<alias>.<output> |
 * inputs.<name> (car config only) | secrets.<name> (car config only) |
 * run.id | run.stamp | signal.<field> (callback carry only)
 */
export const Template = z.unknown();

// ── Car ────────────────────────────────────────────────────────────────────

/**
 * A sub-process inside a car. Steps are the car's own flow diagram and the
 * rows of its timeline in a manifest: the adapter reports each one as it runs
 * (`ctx.step(id, fn)`). A step the adapter never reports shows as "unreported".
 */
export const StepKind = z.enum(["action", "check", "wait", "transform", "decision"]);
export const CarStep = z.object({
  id: z.string().regex(/^[a-z][a-z0-9_]*$/),
  name: z.string().min(1),
  kind: StepKind.default("action"),
  description: z.string().optional(),
  /** Runs only sometimes (e.g. only on a callback visit): not running it is "skipped", not "unreported". */
  optional: z.boolean().default(false),
  /** A decision step that can emit a signal names it here (draws the branch in the diagram). */
  emits: z.array(z.string()).default([]),
});
export type CarStep = z.output<typeof CarStep>;

/** Something a car can report besides plain success, with an optional payload. */
export const Signal = z.object({
  description: z.string().default(""),
  payload: z.record(z.string().regex(/^[a-z][a-z0-9_]*$/), z.lazy(() => Field)).default({}),
});

export const SideEffects = z.enum(["none", "creates", "modifies", "deletes"]);

/** Where a generated car came from, so a stale one can be traced and regenerated. */
export const Provenance = z.object({
  generator: z.string(), // e.g. "playwright-crawler@2.3.0"
  generated_at: z.string(), // ISO time
  page_object: z.string().optional(), // e.g. "pages/IntakeFormPage.ts#submit"
  crawl_url: z.string().optional(),
  snapshot_hash: z.string().optional(), // aria snapshot hash the car was built from
});

/** An icon id from icons.ts (browser, envelope, aws-s3, aws-lambda, ...). */
export const Icon = z.enum(ICON_IDS);

export const CarSpec = z.object({
  car: Ident,
  version: z.number().int().positive().default(1),
  /** Which system this car touches: web | aws | salesforce | <your own>. Used for grouping and outage handling. */
  system: z.string().min(1),
  /** Which adapter runs it: playwright | module | aws.s3-object | aws.dynamodb-item | salesforce.soql | salesforce.rest | http */
  adapter: z.string().min(1),
  description: z.string().default(""),
  /** The icon on the car's door (icons.ts); default: the adapter's, else the system's category glyph. */
  icon: Icon.optional(),
  /** The car body to draw (icons.ts); default: the system's category body. */
  shape: z.enum(CAR_SHAPES).optional(),
  inputs: FieldMap,
  outputs: FieldMap,
  /** The car's sub-processes, in order. */
  steps: z.array(CarStep).default([]),
  /** Signals this car may emit (`ctx.emit(name, payload)`); a train may route them back as callbacks. */
  signals: z.record(z.string().regex(/^[a-z][a-z0-9_]*$/), Signal).default({}),
  /** Adapter settings. Strings may use {{ inputs.x }}, {{ env.x }}, {{ secrets.x }}. */
  config: z.record(z.string(), Template).default({}),
  timeout_s: z.number().positive().default(60),
  /** Retries for a transient error in this car itself (not for waiting on a handoff: that is the coupling's job). */
  retries: z.number().int().min(0).max(5).default(0),
  side_effects: SideEffects.default("none"),
  /** May a train composed through an MCP request use this car? */
  requestable: z.boolean().default(false),
  owner: z.string().optional(),
  tags: z.array(z.string()).default([]),
  source: Provenance.optional(),
});
export type CarSpec = z.output<typeof CarSpec>;

// ── Coupling ───────────────────────────────────────────────────────────────

/** A check on a car's outputs. `path` is dotted into the outputs object. */
export const Expectation = z
  .object({
    path: z.string().min(1),
    equals: z.unknown().optional(),
    not_equals: z.unknown().optional(),
    one_of: z.array(z.unknown()).optional(),
    matches: z.string().optional(), // regex source
    exists: z.boolean().optional(),
  })
  .refine(
    (e) => ["equals", "not_equals", "one_of", "matches", "exists"].some((k) => k in e),
    "an expectation needs one of equals, not_equals, one_of, matches, exists",
  );
export type Expectation = z.output<typeof Expectation>;

/**
 * Waiting for a handoff to land. Downstream systems are asynchronous: the S3
 * object or the Salesforce record appears some time after the car before it.
 * The car is re-run until it succeeds and its expectations hold, or the window
 * closes — then the coupling is BROKEN (the handoff did not happen), which is a
 * different verdict from a car FAILING (its own action went wrong).
 */
export const WaitPolicy = z.object({
  timeout_s: z.number().positive().default(120),
  interval_s: z.number().positive().default(5),
  backoff: z.number().min(1).default(1.5),
  max_interval_s: z.number().positive().default(30),
});

export const Coupling = z.object({
  /** Car input <- value from an EARLIER car: `{ document_key: "{{ cars.receipt.key }}" }`. */
  carry: z.record(z.string(), z.string()).default({}),
  wait: WaitPolicy.optional(),
  expect: z.array(Expectation).default([]),
  /** What a broken coupling does to the rest of the train. */
  on_break: z.enum(["stop", "continue"]).default("stop"),
});
export type Coupling = z.output<typeof Coupling>;

// ── Train ──────────────────────────────────────────────────────────────────

/**
 * A callback: when this car emits `on`, the train returns to an EARLIER car
 * (`return_to`), hands it `carry` (which may read {{ signal.<field> }}), and
 * runs forward from there again. `max_returns` stops a loop: past it the run is
 * BROKEN with the reason "callback limit".
 */
export const Callback = z.object({
  on: z.string(),
  return_to: Alias,
  carry: z.record(z.string(), z.string()).default({}),
  max_returns: z.number().int().min(1).max(10).default(1),
});
export type Callback = z.output<typeof Callback>;

export const TrainCar = z.object({
  /** Car id from the catalogue. */
  use: Ident,
  /** Name for this car inside the train. Defaults to the car id's last segment. */
  as: Alias.optional(),
  /** Inputs that do NOT come from another car: params, env, literals. */
  with: z.record(z.string(), Template).default({}),
  /** How this car attaches to the ones before it. Not allowed on the first car. */
  couple: Coupling.optional(),
  /** Where this car's signals send the train. */
  callbacks: z.array(Callback).default([]),
  /**
   * Parallel branch: consecutive cars with the same group leave together and the
   * next car waits for all of them (fan-out, then join). Members may not carry
   * from each other or take part in callbacks.
   */
  group: Ident.optional(),
  /** An optional car may fail or break without failing the run; the run says so in its summary. */
  optional: z.boolean().default(false),
  /**
   * Run this car only when the condition holds; otherwise it is skipped and the
   * run is unaffected. `path` is rooted at params., env. or cars.<alias>.
   */
  when: Expectation.optional(),
  /** Draw this car with another icon or body in this train only (mix and match; icons.ts). */
  icon: Icon.optional(),
  shape: z.enum(CAR_SHAPES).optional(),
});
export type TrainCar = z.output<typeof TrainCar>;

export const RequestPolicy = z.object({
  /** May this train be dispatched through MCP at all? */
  allowed: z.boolean().default(false),
  /** Environments an MCP request may target. Production should not be listed without a reason. */
  environments: z.array(z.string()).default([]),
  /** Optional: people who must approve a request before it runs (not enforced yet: see DESIGN.md). */
  approvers: z.array(z.string()).default([]),
});

export const Notify = z.object({
  kind: z.enum(["slack", "teams", "webhook", "email"]),
  target: z.string(),
});

export const TrainSpec = z.object({
  train: Ident,
  version: z.number().int().positive().default(1),
  description: z.string().default(""),
  owner: z.string().optional(),
  tags: z.array(z.string()).default([]),
  params: FieldMap,
  environments: z.array(z.string()).min(1),
  cars: z.array(TrainCar).min(1),
  /**
   * Cleanup cars: they run after the main line whatever happened to it (passed,
   * failed, broken or an engine error), in order. A cleanup car whose carry has
   * nothing to read is skipped ("nothing to clean up"). Their failures are
   * reported in the summary and never change the run's status.
   */
  finally: z.array(TrainCar).default([]),
  requests: RequestPolicy.default({ allowed: false, environments: [], approvers: [] }),
  outbound: z
    .object({
      on: z.enum(["failure", "always", "success"]).default("failure"),
      notify: z.array(Notify).default([]),
    })
    .default({ on: "failure", notify: [] }),
});
export type TrainSpec = z.output<typeof TrainSpec>;

// ── Timetable ──────────────────────────────────────────────────────────────

export const Timetable = z.object({
  timetable: Ident,
  entries: z
    .array(
      z.object({
        train: Ident,
        env: z.string(),
        cron: z.string(), // 5-field cron, UTC unless tz is given
        tz: z.string().optional(),
        params: z.record(z.string(), z.unknown()).default({}),
      }),
    )
    .default([]),
});
export type Timetable = z.output<typeof Timetable>;

// ── Yard ───────────────────────────────────────────────────────────────────

export const Environment = z.object({
  description: z.string().default(""),
  /** Plain values, readable as {{ env.<name> }}. */
  vars: z.record(z.string(), z.unknown()).default({}),
  /**
   * Secrets BY REFERENCE, readable only in car config as {{ secrets.<name> }}.
   * `env:NAME` reads process.env.NAME. Other schemes (aws-sm:, ssm:) are
   * reserved for a secrets adapter. A value is never stored here.
   */
  secrets: z.record(z.string(), z.string().regex(/^[a-z-]+:.+$/)).default({}),
  /** Production guard: refuse cars with side effects here. */
  read_only: z.boolean().default(false),
});

export const YardConfig = z.object({
  yard: Ident,
  environments: z.record(z.string(), Environment),
  runs_dir: z.string().default(".switchyard/runs"),
  artifacts_dir: z.string().default(".switchyard/artifacts"),
  mcp: z
    .object({
      max_concurrent_runs: z.number().int().positive().default(2),
      default_env: z.string().optional(),
    })
    .default({ max_concurrent_runs: 2 }),
});
export type YardConfig = z.output<typeof YardConfig>;

// ── Request and Manifest (written by the engine) ───────────────────────────

export const Trigger = z.object({
  kind: z.enum(["cli", "ci", "schedule", "mcp"]),
  by: z.string().default("unknown"),
  reason: z.string().optional(),
});
export type Trigger = z.output<typeof Trigger>;

/**
 * passed  every car ran and every coupling held
 * failed  a car's own action failed (the form would not submit, a 500 from an API)
 * broken  a coupling did not hold: the handoff never arrived, or arrived wrong
 * error   the yard itself could not run the train (bad config, missing adapter or secret)
 */
export const RunStatus = z.enum(["queued", "running", "passed", "failed", "broken", "error"]);
export type RunStatus = z.output<typeof RunStatus>;

export const StepRecord = z.object({
  id: z.string(),
  status: z.enum(["passed", "failed", "skipped", "unreported"]),
  started_at: z.string().optional(),
  duration_ms: z.number().optional(),
  note: z.string().optional(),
});
export type StepRecord = z.output<typeof StepRecord>;

/** One VISIT of a car. A callback makes a car run again: each run is its own record. */
export const CarRecord = z.object({
  alias: z.string(),
  visit: z.number().int().min(1),
  car: z.string(),
  system: z.string(),
  status: z.enum(["pending", "running", "passed", "failed", "skipped"]),
  attempts: z.number().int(),
  started_at: z.string().optional(),
  duration_ms: z.number().optional(),
  inputs: z.record(z.string(), z.unknown()).default({}),
  outputs: z.record(z.string(), z.unknown()).default({}),
  error: z.string().optional(),
  steps: z.array(StepRecord).default([]),
  signal: z.object({ name: z.string(), payload: z.record(z.string(), z.unknown()) }).optional(),
  artifacts: z.array(z.string()).default([]),
  /** Train shape, copied from the train so the record reads on its own. */
  group: z.string().optional(),
  optional: z.boolean().optional(),
  cleanup: z.boolean().optional(),
  /** The condition, as text ("params.notify equals true"). */
  when: z.string().optional(),
  /** Why a car was skipped without hurting the run: a false condition, an optional car upstream, nothing to clean up. */
  skip_reason: z.string().optional(),
});
export type CarRecord = z.output<typeof CarRecord>;

export const CouplingRecord = z.object({
  /** Aliases of the cars whose values were carried (sources), and the car they coupled into. */
  from: z.array(z.string()),
  to: z.string(),
  visit: z.number().int().min(1),
  carried: z.record(z.string(), z.unknown()).default({}),
  held: z.boolean().nullable(), // null until decided
  attempts: z.number().int(),
  waited_ms: z.number(),
  reason: z.string().optional(),
});
export type CouplingRecord = z.output<typeof CouplingRecord>;

export const CallbackRecord = z.object({
  from: z.string(),
  signal: z.string(),
  return_to: z.string(),
  n: z.number().int(), // 1 = first return
  carried: z.record(z.string(), z.unknown()).default({}),
  at: z.string(),
  honoured: z.boolean(), // false: over max_returns, the run broke
});
export type CallbackRecord = z.output<typeof CallbackRecord>;

export const Manifest = z.object({
  run_id: z.string(),
  train: z.string(),
  train_version: z.number(),
  env: z.string(),
  params: z.record(z.string(), z.unknown()),
  trigger: Trigger,
  status: RunStatus,
  started_at: z.string(),
  finished_at: z.string().optional(),
  summary: z.string().optional(),
  cars: z.array(CarRecord),
  couplings: z.array(CouplingRecord),
  callbacks: z.array(CallbackRecord).default([]),
});
export type Manifest = z.output<typeof Manifest>;

/** Every schema exported as JSON Schema by `switchyard schema`. */
export const PUBLISHED_SCHEMAS = {
  car: CarSpec,
  train: TrainSpec,
  timetable: Timetable,
  yard: YardConfig,
  manifest: Manifest,
} as const;
