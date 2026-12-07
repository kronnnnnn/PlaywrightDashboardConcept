import { okta } from "../../sim/shop.mjs";

export default async function verified(inputs, ctx) {
  const u = await ctx.step("lookup", async () => okta(inputs.email), inputs.email);
  return { user_id: u.id, status: u.status };
}
