// Real-shaped web car module: wraps the crawler's page object. Each method
// call is a step, so the dashboard shows exactly which action broke.
// (pages/IntakeFormPage.ts comes from your crawler project.)
import { IntakeFormPage } from "../../pages/IntakeFormPage.js";

export default async function submitIntakeForm(page, inputs, ctx) {
  const form = new IntakeFormPage(page);
  await ctx.step("sign_in", () => form.signIn(process.env.INTAKE_TEST_USER, process.env.INTAKE_TEST_PASSWORD));
  await ctx.step("fill_applicant", () => form.fillApplicant(inputs.applicant_name, inputs.email));
  await ctx.step("attach_document", () => form.attachDocument(inputs.document_path));
  await ctx.step("submit", () => form.submit());
  const reference = await ctx.step("read_confirmation", () => form.readReference());
  return { reference, submitted_at: new Date().toISOString() };
}
