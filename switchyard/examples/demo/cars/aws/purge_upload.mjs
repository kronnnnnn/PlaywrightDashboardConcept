import { purge } from "../../sim/backend.mjs";

// DEMO ONLY: a real yard would delete the S3 objects, the DynamoDB item and the Salesforce case.
export default async function purgeUpload(inputs, ctx) {
  const gone = await ctx.step("delete_records", () => purge(ctx.yardRoot, inputs.reference), inputs.reference);
  await ctx.step("confirm_gone", async () => {
    const again = await purge(ctx.yardRoot, inputs.reference);
    if (again.length) throw new Error(`still there after the delete: ${again.join(", ")}`);
  });
  return { removed: gone.join(", ") || "nothing" };
}
