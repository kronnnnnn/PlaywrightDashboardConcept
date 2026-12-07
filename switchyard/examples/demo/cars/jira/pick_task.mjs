import { order } from "../../sim/shop.mjs";
import { NotArrived } from "../not_arrived.mjs";

export default async function pick(inputs, ctx) {
  const t = await ctx.step("search", async () => {
    const task = order(inputs.order_id)?.task;
    if (!task) throw new NotArrived(`no pick task for ${inputs.order_id} yet`);
    return task;
  }, inputs.order_id);
  await ctx.step("shelf", async () => {
    if (!t.summary.includes(inputs.location)) throw new Error(`task sends the picker to the wrong shelf: ${t.summary}`);
  }, inputs.location);
  return { key: t.key, status: t.status };
}
