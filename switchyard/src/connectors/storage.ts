/**
 * Storage: an Azure blob and a Google Cloud Storage object. (S3 is the built-in
 * aws.s3-object adapter; SharePoint / OneDrive is in microsoft.ts.)
 *
 * Both answer "is the object there, written by this run": NotArrived on a 404,
 * or while its last-modified time is older than the run. `read: true` also
 * downloads it (JSON is parsed) so `where` can check its contents.
 */
import type { Connector } from "./core.js";
import { bearer, enc, none, s, step } from "./core.js";

const OBJECT_STEPS = [step("request", "Look up the object"), step("match", "Check it is this run's", "check")];

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// ── Azure Blob Storage ────────────────────────────────────────────────────

export const azure: Connector = {
  id: "azure",
  system: "azure",
  name: "Azure Blob Storage",
  docs: "https://learn.microsoft.com/en-us/rest/api/storageservices/get-blob-properties",
  base: (c) => `https://${s(c, "account")}.blob.core.windows.net`,
  auth: none,
  connection: { required: ["account", "sas"], optional: [] },
  sample: { account: "acmeexports", sas: "{{ secrets.azure_sas }}" },
  ops: [
    {
      id: "find_blob",
      title: "Find a blob in Azure Storage",
      kind: "check",
      side_effects: "none",
      description: "Reads the blob's properties with a SAS token (read permission on the container). NotArrived on 404 or while it was last modified before the run started. `read: true` downloads it for `where`.",
      config: { required: ["container", "blob"], optional: ["read"] },
      outputs: ["url", "size", "modified", "etag", "content_type", "content"],
      steps: OBJECT_STEPS,
      sample: { container: "exports", blob: "receipts/{{ inputs.reference }}.json", read: true, where: { "content.status": "processed" } },
      async run(x, cfg) {
        const path = `/${enc(s(cfg, "container"))}/${s(cfg, "blob").split("/").map(enc).join("/")}`;
        const sas = Object.fromEntries(new URLSearchParams(s(cfg, "sas").replace(/^\?/, "")));
        const res = await x.call({ step: "request", method: cfg.read ? "GET" : "HEAD", path, query: sas, notFound: true, headers: { "x-ms-version": "2021-12-02" } }, cfg);
        const item = { size: Number(res.headers["content-length"] ?? 0), modified: res.headers["last-modified"], etag: res.headers.etag, content_type: res.headers["content-type"], content: cfg.read ? parse(res.text) : undefined };
        const [hit] = await x.match([item], cfg, { what: "blob", time: (b) => b.modified });
        return { url: `${String(cfg.base_url ?? azure.base(cfg))}${path}`, ...hit };
      },
    },
  ],
};

// ── Google Cloud Storage ──────────────────────────────────────────────────

export const gcs: Connector = {
  id: "gcs",
  system: "gcs",
  name: "Google Cloud Storage",
  docs: "https://cloud.google.com/storage/docs/json_api/v1/objects/get",
  base: () => "https://storage.googleapis.com",
  auth: bearer("access_token"),
  connection: { required: [], optional: [] },
  sample: { access_token: "{{ secrets.gcp_token }}" },
  ops: [
    {
      id: "find_object",
      title: "Find an object in Cloud Storage",
      kind: "check",
      side_effects: "none",
      description: "Reads the object's metadata (JSON API). NotArrived on 404 or while it was last updated before the run started. `read: true` downloads it for `where`. The token needs storage.objects.get (a service account's access token).",
      config: { required: ["bucket", "object"], optional: ["read"] },
      outputs: ["name", "size", "updated", "md5", "content_type", "content"],
      steps: OBJECT_STEPS,
      sample: { bucket: "acme-exports", object: "receipts/{{ inputs.reference }}.json", read: true },
      async run(x, cfg) {
        const at = `/storage/v1/b/${enc(s(cfg, "bucket"))}/o/${enc(s(cfg, "object"))}`;
        const meta = await x.call({ step: "request", path: at, notFound: true }, cfg);
        const m = meta.body ?? {};
        const item: Record<string, unknown> = { name: m.name, size: Number(m.size ?? 0), updated: m.updated, md5: m.md5Hash, content_type: m.contentType, metadata: m.metadata ?? {} };
        if (cfg.read) item.content = parse((await x.call({ step: "request", path: at, query: { alt: "media" }, notFound: true, note: `GET ${s(cfg, "object")} (content)` }, cfg)).text);
        const [hit] = await x.match([item], cfg, { what: "object", time: (o) => o.updated });
        return hit;
      },
    },
  ],
};

export const STORAGE = [azure, gcs];
