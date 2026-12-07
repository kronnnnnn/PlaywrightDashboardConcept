// SIMULATED downstream pipeline for the demo yard. In a real yard this file
// does not exist: your application's backend writes to S3 and Salesforce, and
// the AWS and Salesforce cars read the real services.
//
// Layout under <yard>/.switchyard/sim:
//   bucket/<reference>.json   what an S3 HeadObject would return
//   crm/<reference>.json      what a Salesforce query would return
//   scan/<reference>.json     the malware-scan record (a DynamoDB item) for the latest upload
//
// Timings scale with SWITCHYARD_SIM_SPEED (default 1; tests use 0.3).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const speed = Number(process.env.SWITCHYARD_SIM_SPEED ?? 1);
const later = (ms, fn) => setTimeout(() => fn().catch(() => {}), ms * speed).unref?.();

export function simDir(yardRoot) {
  return join(yardRoot, ".switchyard", "sim");
}

async function put(dir, kind, ref, value) {
  await mkdir(join(dir, kind), { recursive: true });
  await writeFile(join(dir, kind, `${ref}.json`), JSON.stringify(value, null, 2));
}

export async function read(dir, kind, ref) {
  try {
    return JSON.parse(await readFile(join(dir, kind, `${ref}.json`), "utf8"));
  } catch {
    return undefined;
  }
}

/** Called by the web car right after the form confirms, standing in for the app's backend. */
export async function submitted(yardRoot, { reference, scenario, supplement, size }) {
  const dir = simDir(yardRoot);
  const key = `intake/${reference}/${supplement ? `supplement-${supplement}` : "document"}.pdf`;
  const object = { key, size, content_type: "application/pdf", etag: `"${reference.toLowerCase()}${size}"`, received_at: null };

  if (supplement) {
    // A supplement: Salesforce moves the case back to processing at once, then finishes it.
    await put(dir, "crm", reference, { case_id: `500${reference.slice(4)}`, status: "Processing", document_id: null });
    later(400, async () => put(dir, "bucket", reference, { ...object, received_at: new Date().toISOString() }));
    later(600, async () => put(dir, "scan", reference, { key, verdict: "clean", engine: "clamav 1.3", scanned_at: new Date().toISOString() }));
    later(1200, async () => put(dir, "crm", reference, { case_id: `500${reference.slice(4)}`, status: "Processed", document_id: `069${reference.slice(4)}` }));
    return;
  }
  if (scenario === "lost_in_transit") return; // nothing ever lands
  const receiptAt = scenario === "slow_receipt" ? 3500 : 700;
  later(receiptAt, async () => put(dir, "bucket", reference, { ...object, received_at: new Date().toISOString() }));
  later(receiptAt + 250, async () => put(dir, "scan", reference, { key, verdict: "clean", engine: "clamav 1.3", scanned_at: new Date().toISOString() }));
  later(receiptAt + 900, async () =>
    put(dir, "crm", reference,
      scenario === "needs_info"
        ? { case_id: `500${reference.slice(4)}`, status: "Needs Info", missing: "proof_of_address", document_id: null }
        : { case_id: `500${reference.slice(4)}`, status: "Processed", document_id: `069${reference.slice(4)}` }),
  );
}

/** The cleanup car's stand-in for deleting a test application: every record under the reference. */
export async function purge(yardRoot, reference) {
  const { rm } = await import("node:fs/promises");
  const dir = simDir(yardRoot);
  const gone = [];
  for (const kind of ["bucket", "scan", "crm"]) {
    if (await read(dir, kind, reference)) {
      await rm(join(dir, kind, `${reference}.json`), { force: true });
      gone.push(kind);
    }
  }
  return gone;
}
