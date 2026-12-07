import { read, simDir } from "../../sim/backend.mjs";
import { NotArrived } from "../not_arrived.mjs";

export default async function documentProcessed(inputs, ctx) {
  const record = await ctx.step("query_case", async () => {
    const r = await read(simDir(ctx.yardRoot), "crm", inputs.reference);
    if (!r) throw new NotArrived(`no case for ${inputs.reference} yet`);
    return r;
  }, `SELECT Id, Status FROM Case WHERE Reference__c = '${inputs.reference}'`);

  const status = await ctx.step("check_status", () => {
    if (record.status === "Needs Info") {
      ctx.emit("needs_more_info", { missing: record.missing, reference: inputs.reference, case_id: record.case_id });
      return record.status;
    }
    if (record.status !== "Processed") throw new NotArrived(`case ${record.case_id} is ${record.status}`);
    return record.status;
  }, record.status);

  if (status === "Processed") {
    await ctx.step("read_document", () => {
      if (!record.document_id) throw new Error("processed case has no document linked");
    }, record.document_id);
  }
  return { case_id: record.case_id, status, document_id: record.document_id ?? "" };
}
