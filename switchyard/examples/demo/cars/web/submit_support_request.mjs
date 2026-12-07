import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { SupportPage } from "../../pages/SupportPage.mjs";
import { startMockServices, supportRequested } from "../../sim/mock-services.mjs";

export default async function submitSupportRequest(page, inputs, ctx) {
  const form = new SupportPage(page);
  await ctx.step("open_form", () => form.goto(pathToFileURL(join(ctx.yardRoot, "site", "support.html")).href), "site/support.html");
  await ctx.step("fill_request", () => form.fill(inputs.name, inputs.email, inputs.message));
  await ctx.step("send", () => form.send());
  const reference = await ctx.step("read_reference", () => form.readReference());

  // DEMO ONLY: stand in for the app's backend and the services it talks to.
  await startMockServices();
  supportRequested({ reference, email: inputs.email, name: inputs.name, scenario: inputs.scenario });

  return { reference, email: inputs.email };
}
