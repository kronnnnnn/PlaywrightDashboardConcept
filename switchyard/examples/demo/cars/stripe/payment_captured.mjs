import { order } from "../../sim/shop.mjs";
import { NotArrived } from "../not_arrived.mjs";

export default async function payment(inputs, ctx) {
  const p = await ctx.step("search", async () => {
    const pay = order(inputs.order_id)?.payment;
    if (!pay) throw new NotArrived(`no payment with metadata.order_id=${inputs.order_id} yet`);
    return pay;
  }, inputs.order_id);
  await ctx.step("read_status", async () => p.status, p.failure ? `${p.status}: ${p.failure}` : p.status);
  return { payment_id: p.id, status: p.status, method: p.method, amount: p.amount };
}
