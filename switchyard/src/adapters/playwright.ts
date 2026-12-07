import { mkdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { loadExport } from "./module.js";
import type { Adapter } from "./types.js";
import { optionalImport } from "./types.js";

/**
 * A web car. The browser is launched once per run and shared by every
 * playwright car in it; each visit gets its own context (clean cookies), its
 * own page and, on failure, a screenshot and a trace in the artifacts folder.
 *
 * The module export is `(page, inputs, ctx) => outputs`. This is where the
 * crawler's page objects plug in: the generated car's module builds the page
 * object and calls its action methods inside ctx.step().
 */
export const playwrightAdapter: Adapter = {
  name: "playwright",
  description: "Runs a function (page, inputs, ctx) => outputs in headless Chromium.",
  config: {
    required: ["module"],
    optional: ["export", "start_url", "headless", "trace", "viewport", "storage_state", "browser"],
  },
  defaultSteps: [
    { id: "open", name: "Open page", kind: "action", emits: [], optional: false },
    { id: "run", name: "Page actions", kind: "action", emits: [], optional: false },
  ],
  async run(ctx, config, inputs) {
    const pw = await optionalImport<any>(
      "playwright",
      "Install it in the project that runs the yard (npm i -D playwright) or set SWITCHYARD_NODE_PATH.",
    );
    const browserName = String(config.browser ?? "chromium");
    const key = `playwright.${browserName}`;
    let browser = ctx.shared.get(key) as any;
    if (!browser) {
      browser = await pw[browserName].launch({ headless: config.headless !== false });
      ctx.shared.set(key, browser);
      ctx.onDispose(() => browser.close());
    }
    const context = await browser.newContext({
      viewport: (config.viewport as object) ?? { width: 1280, height: 800 },
      storageState: config.storage_state ? String(config.storage_state) : undefined,
    });
    const trace = String(config.trace ?? "on-failure");
    if (trace !== "off") await context.tracing.start({ screenshots: true, snapshots: true });
    const page = await context.newPage();
    ctx.signal.addEventListener("abort", () => void context.close().catch(() => {}));
    await mkdir(ctx.artifactsDir, { recursive: true });
    try {
      if (config.start_url) {
        await ctx.step("open", () => page.goto(String(config.start_url), { waitUntil: "domcontentloaded" }), String(config.start_url));
      }
      const fn = await loadExport(ctx, config);
      const out = (await fn(page, inputs, ctx)) ?? {};
      if (trace === "on") {
        const p = join(ctx.artifactsDir, "trace.zip");
        await context.tracing.stop({ path: p });
        ctx.artifact(relative(ctx.yardRoot, p));
      }
      return out as Record<string, unknown>;
    } catch (e) {
      try {
        const shot = join(ctx.artifactsDir, "failure.png");
        await page.screenshot({ path: shot, fullPage: true });
        ctx.artifact(relative(ctx.yardRoot, shot));
        if (trace !== "off") {
          const p = join(ctx.artifactsDir, "trace.zip");
          await context.tracing.stop({ path: p });
          ctx.artifact(relative(ctx.yardRoot, p));
        }
      } catch {
        /* the page may be gone (timeout) */
      }
      throw e;
    } finally {
      await context.close().catch(() => {});
    }
  },
};
