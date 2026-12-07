import { order } from "../../sim/shop.mjs";
import { NotArrived } from "../not_arrived.mjs";

export default async function terms(inputs, ctx) {
  const e = await ctx.step("search", async () => {
    const env = order(inputs.order_id)?.envelope;
    if (!env) throw new NotArrived(`no envelope for ${inputs.order_id} yet`);
    return env;
  }, `Net-30 terms for ${inputs.order_id}`);
  return { envelope_id: e.id, status: e.status };
}
