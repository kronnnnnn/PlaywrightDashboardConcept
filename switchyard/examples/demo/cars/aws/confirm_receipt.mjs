import { read, simDir } from "../../sim/backend.mjs";

import { NotArrived } from "../not_arrived.mjs";

export default async function confirmReceipt(inputs, ctx) {
  const obj = await ctx.step("head_object", async () => {
    const o = await read(simDir(ctx.yardRoot), "bucket", inputs.reference);
    if (!o) throw new NotArrived(`no object for ${inputs.reference} in the intake bucket`);
    if (inputs.after && o.received_at < inputs.after) throw new NotArrived(`the object predates the latest upload (${o.received_at})`);
    return o;
  }, `intake/${inputs.reference}/`);
  await ctx.step("verify_object", () => {
    if (obj.content_type !== "application/pdf") throw new Error(`content type is ${obj.content_type}`);
    if (inputs.expected_size && obj.size !== inputs.expected_size) throw new Error(`size ${obj.size}, sent ${inputs.expected_size}`);
  });
  return { key: obj.key, size: obj.size, content_type: obj.content_type, received_at: obj.received_at };
}
