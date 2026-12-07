import { order } from "../../sim/shop.mjs";
import { NotArrived } from "../not_arrived.mjs";

export default async function confirmation(inputs, ctx) {
  const m = await ctx.step("activity", async () => {
    const mail = order(inputs.order_id)?.mail;
    if (!mail || mail.to !== inputs.email) throw new NotArrived(`no message to ${inputs.email} yet`);
    return mail;
  }, inputs.email);
  await ctx.step("subject", async () => {
    if (!m.subject.includes(inputs.order_id)) throw new Error(`subject "${m.subject}" does not name ${inputs.order_id}`);
  });
  return { message_id: m.id, subject: m.subject };
}
