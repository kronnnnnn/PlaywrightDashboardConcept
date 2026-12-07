import { withdrawRequest } from "../../sim/mock-services.mjs";

// DEMO ONLY: a real yard would call the app's API (or drive its admin page).
export default async function withdraw(inputs, ctx) {
  const n = await ctx.step("withdraw", async () => withdrawRequest(inputs.reference), inputs.reference);
  await ctx.step("confirm_gone", async () => {
    const again = withdrawRequest(inputs.reference);
    if (again.mail + again.issues + again.slack) throw new Error("records came back after the withdraw");
  });
  return { withdrawn: n.mail + n.issues + n.slack };
}
