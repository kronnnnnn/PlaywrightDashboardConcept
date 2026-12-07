import { closeIssue } from "../../sim/mock-services.mjs";

// DEMO ONLY: a real yard would POST /rest/api/3/issue/{key}/transitions with
// the "Done" transition id and a resolution.
export default async function close(inputs, ctx) {
  const r = await ctx.step("close", async () => {
    const out = closeIssue(inputs.key);
    if (!out) throw new Error(`issue ${inputs.key} not found`);
    return out;
  }, inputs.key);
  await ctx.step("confirm_closed", async () => {
    if (r.now !== "Done") throw new Error(`issue ${inputs.key} is still ${r.now}`);
  });
  return { key: inputs.key, was: r.was, status: r.now };
}
