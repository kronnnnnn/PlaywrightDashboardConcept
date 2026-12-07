import { order } from "../../sim/shop.mjs";
import { NotArrived } from "../not_arrived.mjs";

export default async function stock(inputs, ctx) {
  const r = await ctx.step("get_item", async () => {
    const s = order(inputs.order_id)?.stock;
    if (!s) throw new NotArrived(`no reservation for ${inputs.order_id} in the warehouse table`);
    return s;
  }, `reservations/${inputs.order_id}`);
  return { reservation_id: r.id, location: r.location, status: r.status };
}
