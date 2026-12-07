import { placeOrder } from "../../sim/shop.mjs";

// DEMO ONLY: a real yard would drive the checkout page with Playwright.
export default async function place(inputs, ctx) {
  await ctx.step("add_to_cart", async () => {
    if (!(inputs.quantity > 0)) throw new Error(`quantity ${inputs.quantity}`);
  }, `${inputs.quantity} x ${inputs.sku}`);
  const o = await ctx.step("checkout", async () => placeOrder(inputs), inputs.method);
  await ctx.step("read_order", async () => {
    if (!/^ORD-\d+$/.test(o.order_id)) throw new Error(`no order number on the confirmation page`);
  }, o.order_id);
  return o;
}
