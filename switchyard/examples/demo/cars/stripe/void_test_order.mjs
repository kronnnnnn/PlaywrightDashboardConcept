import { voidOrder } from "../../sim/shop.mjs";

// DEMO ONLY: a real yard would refund through Stripe and call the warehouse API.
export default async function voidOrderCar(inputs, ctx) {
  const gone = await ctx.step("void", async () => voidOrder(inputs.order_id), inputs.order_id);
  await ctx.step("release", async () => {
    if (voidOrder(inputs.order_id).length) throw new Error("records came back after the void");
  });
  return { released: gone.join(", ") || "nothing" };
}
