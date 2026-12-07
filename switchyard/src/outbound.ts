import type { Manifest, TrainSpec } from "./schema.js";

/**
 * Where a finished train goes. Slack and Teams incoming webhooks take {text};
 * `webhook` gets the whole manifest. A target is a URL or `env:NAME` (preferred:
 * webhook URLs are credentials). Email is not built in: route it through a
 * webhook to your mail service, or see DESIGN.md.
 */
export async function notifyOutbound(train: TrainSpec, m: Manifest, log: (s: string) => void): Promise<void> {
  const want = train.outbound.on;
  const ok = m.status === "passed";
  if (want === "failure" && ok) return;
  if (want === "success" && !ok) return;
  for (const n of train.outbound.notify) {
    let url = n.target;
    if (url.startsWith("env:")) {
      url = process.env[url.slice(4)] ?? "";
      if (!url) {
        log(`outbound ${n.kind}: $${n.target.slice(4)} is not set, skipped`);
        continue;
      }
    }
    if (n.kind === "email") {
      log(`outbound email: not built in, skipped`);
      continue;
    }
    const text = `Switchyard ${m.train} [${m.env}] ${m.status.toUpperCase()}: ${m.summary ?? ""} (run ${m.run_id})`;
    const body = n.kind === "webhook" ? m : { text };
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    log(`outbound ${n.kind}: HTTP ${res.status}`);
  }
}
