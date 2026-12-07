// The car's module: the generated page object's actions, each one a reported step.
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { StatusPage } from "../../pages/StatusPage.mjs";

/**
 * @param {import('playwright').Page} page
 * @param {Record<string, any>} inputs
 * @param {import("switchyard").CarContext} ctx
 */
export default async function checkStatus(page, inputs, ctx) {
  page.setDefaultTimeout(5_000); // the crawler's car template: fail fast on a missing element
  const status = new StatusPage(page);
  const url = pathToFileURL(join(ctx.yardRoot, "site", "status.html")).href;

  await ctx.step("open_status", () => status.goto(url), "site/status.html");
  await ctx.step("enter_reference", () => status.enterReference(inputs.reference), inputs.reference);
  await ctx.step("check_status", () => status.check());
  const text = await ctx.step("read_status", async () => {
    const t = await status.readStatus();
    if (!/received|processing|processed/i.test(t ?? "")) throw new Error(`status page shows "${t}"`);
    return t;
  });
  return { status_text: text };
}
