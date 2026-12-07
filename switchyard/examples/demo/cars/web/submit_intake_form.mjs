// The car's module: the page object's actions, each one a reported step.
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { IntakeFormPage } from "../../pages/IntakeFormPage.mjs";
import { submitted } from "../../sim/backend.mjs";

// A tiny valid-looking PDF, so the upload is a real file.
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n".padEnd(2048, " "));

/**
 * @param {import('playwright').Page} page
 * @param {Record<string, any>} inputs
 * @param {import("switchyard").CarContext} ctx
 */
export default async function submitIntakeForm(page, inputs, ctx) {
  const form = new IntakeFormPage(page);
  const url = pathToFileURL(join(ctx.yardRoot, "site", "intake.html")).href;

  await ctx.step("open_form", () => form.goto(url), "site/intake.html");
  await ctx.step("fill_applicant", async () => {
    await form.fillApplicant(inputs.applicant_name, inputs.email);
    await form.chooseDocumentType(inputs.document_type);
    await form.setSimulation(inputs.scenario);
  });
  await ctx.step("attach_document", () => form.attachDocument({ name: "document.pdf", mimeType: "application/pdf", buffer: PDF }));
  if (inputs.supplement) {
    await ctx.step("attach_supplement", () => form.addSupplement(inputs.existing_reference, inputs.supplement), `${inputs.existing_reference} + ${inputs.supplement}`);
  }
  await ctx.step("submit", () => form.submit());
  const outcome = await ctx.step("read_confirmation", async () => {
    const o = await form.readOutcome();
    if (o.error) throw new Error(`form rejected the submission: ${o.error}`);
    return o;
  });

  // DEMO ONLY: stand in for the application's backend pipeline.
  const submittedAt = new Date().toISOString(); // before the backend writes anything
  await submitted(ctx.yardRoot, { reference: outcome.reference, scenario: inputs.scenario, supplement: inputs.supplement, size: PDF.length });

  return { reference: outcome.reference, submitted_at: submittedAt, document_size: PDF.length };
}
