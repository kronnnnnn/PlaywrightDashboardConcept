/**
 * The dashboard: a single-page app in one HTML file (no CDN, no build step).
 *
 *   switchyard report   writes .switchyard/report/index.html with the data embedded
 *                       (a CI artifact, an S3 page, or a file to open)
 *   switchyard serve    serves the same app live: it polls /api/data and redraws
 *                       while runs are in flight, and serves artifacts
 *
 * The server side only builds the data bundle and the SVG drawings (so the
 * diagrams come from the same code as the docs); the views, filters, charts
 * and routing live in assets/dashboard.js.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Catalog } from "./catalog.js";
import { describeWhen } from "./engine.js";
import { mermaidCar, mermaidTrain, svgTrain, yardSlots } from "./diagram.js";
import { CATEGORIES, categoryOf, systemName } from "./systems.js";
import { CSS_PALETTE, MENU_ICONS, menuIcon, trainSvg } from "./graphics.js";
import { carLook } from "./icons.js";
import { refs } from "./expr.js";
import type { Manifest, TrainSpec } from "./schema.js";
import { aliasOf, stepsOf } from "./validate.js";

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), "..", "assets");

export interface DashboardData {
  yard: string;
  generated_at: string;
  live: boolean;
  /** Prefix that turns a yard-relative artifact path into a link. */
  artifact_base: string;
  /** Images embedded as data URIs (report --inline-artifacts), keyed by artifact path. */
  inline: Record<string, string>;
  trains: unknown[];
  runs: unknown[];
  /** Every system in the yard: display name, category, car shape and colour slot (0 = neutral). */
  systems: Record<string, { name: string; category: string; category_name: string; car: string; slot: number }>;
}

function latestOf(manifests: Manifest[], train: string): Manifest | undefined {
  return manifests.filter((m) => m.train === train).sort((a, b) => b.started_at.localeCompare(a.started_at))[0];
}

/**
 * The train as a strip of rolling stock. With a run, every car, joint and the tail cab show what
 * happened in it (the dashboard animates them: motion.css); without one, the design.
 */
function stripFor(t: TrainSpec, catalog: Catalog, slots: Record<string, number>, m?: Manifest): string {
  const last = (alias: string) => { const v = m?.cars.filter((c) => c.alias === alias) ?? []; return v[v.length - 1]; };
  const into = (alias: string) => { const c = m?.couplings.filter((x) => x.to === alias) ?? []; return c[c.length - 1]; };
  const cars = t.cars.map((tc) => {
    const spec = catalog.cars.get(tc.use)?.spec;
    const system = spec?.system ?? "other";
    const alias = aliasOf(tc);
    const v = last(alias);
    const status = !m ? "design" : !v ? (m.status === "running" ? "pending" : "skipped") : v.status === "failed" && into(alias)?.held === false ? "broken" : v.status;
    return { system, status, slot: slots[system] ?? 0, ...carLook(spec, tc), alias };
  });
  const couplers = !m ? undefined : cars.slice(1).map((c) => {
    const k = into(c.alias);
    return k?.held === false ? "broken" : k && k.held === null ? "waiting" : c.status === "skipped" || c.status === "pending" ? "skipped" : "held";
  });
  return trainSvg({ trigger: m?.trigger.kind ?? "schedule", cars, couplers, result: m?.status ?? "design" }, CSS_PALETTE).replace("<svg ", '<svg class="train-strip" ');
}

export function buildData(catalog: Catalog, manifests: Manifest[], opts: { live: boolean; artifactBase: string; inlineImages?: boolean }): DashboardData {
  const slots = yardSlots(catalog);
  const systems: Record<string, { name: string; category: string; category_name: string; car: string; slot: number }> = {};
  for (const sys of new Set([...Object.keys(slots), ...[...catalog.cars.values()].map((c) => c.spec.system)])) {
    const cat = categoryOf(sys);
    systems[sys] = { name: systemName(sys), category: cat, category_name: CATEGORIES[cat].name, car: CATEGORIES[cat].carName, slot: slots[sys] ?? 0 };
  }
  const trains = [...catalog.trains.values()].map(({ spec: t }) => ({
    train: t.train,
    description: t.description,
    owner: t.owner,
    environments: t.environments,
    requests: t.requests,
    params: t.params,
    design_svg: svgTrain(t, catalog),
    strip: stripFor(t, catalog, slots, latestOf(manifests, t.train)),
    mermaid: mermaidTrain(t, catalog),
    cars: [...t.cars, ...t.finally].map((tc, i) => {
      const car = catalog.cars.get(tc.use)?.spec;
      return {
        group: tc.group,
        optional: tc.optional || undefined,
        when: tc.when ? describeWhen(tc.when) : undefined,
        cleanup: i >= t.cars.length || undefined,
        alias: aliasOf(tc),
        car: tc.use,
        system: car?.system ?? "?",
        adapter: car?.adapter ?? "?",
        description: car?.description ?? "",
        steps: car ? stepsOf(car) : [],
        inputs: car ? Object.keys(car.inputs) : [],
        outputs: car ? Object.keys(car.outputs) : [],
        signals: car ? Object.entries(car.signals).map(([name, s]) => ({ name, description: s.description })) : [],
        carry: Object.entries(tc.couple?.carry ?? {}).map(([k, v]) => ({ input: k, from: refs(v).map((r) => r.split(".").slice(1).join(".")) })),
        wait_s: tc.couple?.wait?.timeout_s,
        callbacks: tc.callbacks.map((cb) => ({ on: cb.on, return_to: cb.return_to, max: cb.max_returns, carry: Object.keys(cb.carry) })),
        mermaid: car ? mermaidCar(car) : "",
        source: car?.source,
      };
    }),
  }));
  const runs = manifests.map((m) => {
    const t = catalog.trains.get(m.train)?.spec;
    return {
      ...m,
      duration_ms: m.finished_at ? Date.parse(m.finished_at) - Date.parse(m.started_at) : undefined,
      svg: t ? svgTrain(t, catalog, m) : "",
    };
  });
  const inline: Record<string, string> = {};
  if (opts.inlineImages) {
    for (const m of manifests) {
      for (const c of m.cars) {
        for (const a of c.artifacts) {
          const type = /\.png$/i.test(a) ? "image/png" : /\.jpe?g$/i.test(a) ? "image/jpeg" : undefined;
          if (!type || inline[a]) continue;
          try {
            const buf = readFileSync(resolve(catalog.root, a));
            if (buf.length <= 600_000) inline[a] = `data:${type};base64,${buf.toString("base64")}`;
          } catch {
            /* missing file: stays a link */
          }
        }
      }
    }
  }
  return { yard: catalog.yard.yard, generated_at: new Date().toISOString(), live: opts.live, artifact_base: opts.artifactBase, inline, trains, runs, systems };
}

/** `</script>` inside embedded JSON would end the script element early. */
function safeJson(v: unknown): string {
  return JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export function renderDashboard(data: DashboardData): string {
  const css = readFileSync(join(ASSETS, "dashboard.css"), "utf8") + "\n" + readFileSync(join(ASSETS, "motion.css"), "utf8");
  const js = readFileSync(join(ASSETS, "dashboard.js"), "utf8");
  const title = `Switchyard · ${data.yard}`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2032%2032%22%20width%3D%2232%22%20height%3D%2232%22%20role%3D%22img%22%20aria-label%3D%22Switchyard%22%3E%3Cg%20transform%3D%22scale(0.5)%22%3E%3Cpath%20d%3D%22M9.5%2013.5%20H36.5%20V22.5%20H18.5%20V50.5%20H9.5%20Z%22%20style%3D%22fill%3A%23257de0%3Bstroke%3A%23257de0%3Bstroke-width%3A3%3Bstroke-linejoin%3Around%22%2F%3E%3Cpath%20d%3D%22M54.5%2050.5%20H27.5%20V41.5%20H45.5%20V13.5%20H54.5%20Z%22%20style%3D%22fill%3A%23f47230%3Bstroke%3A%23f47230%3Bstroke-width%3A3%3Bstroke-linejoin%3Around%22%2F%3E%3Crect%20x%3D%2224%22%20y%3D%2229%22%20width%3D%2216%22%20height%3D%226%22%20rx%3D%223%22%20style%3D%22fill%3A%236d3fd8%22%2F%3E%3Ccircle%20cx%3D%2214%22%20cy%3D%2218%22%20r%3D%222.6%22%20style%3D%22fill%3A%23ffffff%22%2F%3E%3Ccircle%20cx%3D%2250%22%20cy%3D%2246%22%20r%3D%222.6%22%20style%3D%22fill%3A%23ffffff%22%2F%3E%3C%2Fg%3E%3C%2Fsvg%3E">
<title>${title.replace(/</g, "&lt;")}</title>
<style>${css}</style></head>
<body><div class="viz-root" id="app"><noscript>The Switchyard dashboard needs JavaScript.</noscript></div>
<div class="tip" id="tip" role="tooltip" hidden></div>
<script type="application/json" id="sy-data">${safeJson(data)}</script>
<script type="application/json" id="sy-icons">${safeJson(Object.fromEntries(Object.keys(MENU_ICONS).map((k) => [k, menuIcon(k)])))}</script>
<script>${js}</script>
</body></html>`;
}
