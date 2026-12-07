#!/usr/bin/env node
// PREVIEW ONLY. Copies the yard's real run manifests back across the last N
// days so the dashboard's trend views have something to draw before a real
// history exists. Every copy is marked trigger.by = "seed-history", and the
// dashboard shows a "simulated history" banner while any are present.
// Remove them with: node tools/seed-history.mjs --yard <dir> --clear
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const flag = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i < 0 ? d : args[i + 1] ?? true;
};
const yard = resolve(flag("yard", "."));
const days = Number(flag("days", 14));
const perDay = Number(flag("per-day", 4));
const dir = join(yard, ".switchyard", "runs");

const names = (await readdir(dir)).filter((n) => n.endsWith(".json"));
if (args.includes("--clear")) {
  let n = 0;
  for (const name of names) {
    const m = JSON.parse(await readFile(join(dir, name), "utf8"));
    if (m.trigger?.by === "seed-history") {
      await rm(join(dir, name));
      n++;
    }
  }
  console.log(`removed ${n} seeded manifests`);
  process.exit(0);
}

const real = [];
for (const name of names) {
  const m = JSON.parse(await readFile(join(dir, name), "utf8"));
  if (m.trigger?.by !== "seed-history" && m.status !== "error" && m.finished_at) real.push(m);
}
if (!real.length) {
  console.error("no real finished runs to copy; run some trains first");
  process.exit(1);
}

// Deterministic pseudo-random so a re-seed draws the same picture.
let s = 7;
const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
const now = Date.now();
let made = 0;
for (let d = days; d >= 1; d--) {
  const count = Math.max(1, Math.round(perDay * (0.6 + rnd() * 0.8)));
  for (let k = 0; k < count; k++) {
    // Mostly passing runs, more breaks in the middle of the window (a "bad deploy").
    const pool = d > 5 && d < 9 ? real : real.filter((r) => r.status === "passed" || rnd() < 0.35);
    const src = (pool.length ? pool : real)[Math.floor(rnd() * (pool.length ? pool : real).length)];
    const shift = now - d * 864e5 + Math.floor(rnd() * 20 * 36e5) - Date.parse(src.started_at);
    const move = (iso) => (iso ? new Date(Date.parse(iso) + shift).toISOString() : iso);
    const m = JSON.parse(JSON.stringify(src));
    const id = `${m.train}-seed${String(d).padStart(2, "0")}${k}-${Math.floor(rnd() * 1e6).toString(16)}`;
    m.run_id = id;
    m.started_at = move(m.started_at);
    m.finished_at = move(m.finished_at);
    m.trigger = { kind: rnd() < 0.7 ? "schedule" : rnd() < 0.5 ? "ci" : "mcp", by: "seed-history", reason: "simulated history for dashboard preview" };
    for (const c of m.cars) {
      c.started_at = move(c.started_at);
      c.artifacts = []; // the copied artifacts belong to the source run
      for (const st of c.steps) st.started_at = move(st.started_at);
    }
    for (const cb of m.callbacks) cb.at = move(cb.at);
    await writeFile(join(dir, `${id}.json`), JSON.stringify(m, null, 2));
    made++;
  }
}
console.log(`seeded ${made} simulated manifests over ${days} days from ${real.length} real runs (trigger.by = seed-history)`);
