/**
 * `switchyard serve`: the dashboard, live. Binds to 127.0.0.1 unless told
 * otherwise; there is no auth here, so put it behind your SSO proxy before
 * exposing it to a network.
 *
 *   GET /            the app
 *   GET /api/data    the bundle (ETag: changes when a manifest or a yard file changes)
 *   GET /files/...   artifacts, only from inside the yard's artifacts_dir
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { loadYard } from "./catalog.js";
import { buildData, renderDashboard } from "./report.js";
import { listManifests, runsDir } from "./store.js";

const TYPES: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".json": "application/json", ".zip": "application/zip", ".txt": "text/plain; charset=utf-8", ".html": "text/plain; charset=utf-8",
};

async function fingerprint(dirs: string[]): Promise<string> {
  const h = createHash("sha1");
  for (const d of dirs) {
    try {
      for (const e of await readdir(d, { withFileTypes: true, recursive: true })) {
        if (!e.isFile()) continue;
        const p = join(e.parentPath ?? (e as any).path, e.name);
        const s = await stat(p);
        h.update(`${p}:${s.mtimeMs}:${s.size};`);
      }
    } catch {
      /* missing dir */
    }
  }
  return `"${h.digest("hex").slice(0, 16)}"`;
}

export async function serve(yardRoot: string, port: number, host = "127.0.0.1"): Promise<void> {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://x");
      const catalog = await loadYard(yardRoot);
      const runs = runsDir(catalog);
      if (url.pathname === "/" || url.pathname === "/index.html") {
        const data = buildData(catalog, await listManifests(runs, { limit: 300 }), { live: true, artifactBase: "files/" });
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(renderDashboard(data));
        return;
      }
      if (url.pathname === "/api/data") {
        const tag = await fingerprint([runs, join(yardRoot, "cars"), join(yardRoot, "trains")]);
        if (req.headers["if-none-match"] === tag) {
          res.writeHead(304, { etag: tag });
          res.end();
          return;
        }
        const data = buildData(catalog, await listManifests(runs, { limit: 300 }), { live: true, artifactBase: "files/" });
        res.writeHead(200, { "content-type": "application/json", etag: tag, "cache-control": "no-cache" });
        res.end(JSON.stringify(data));
        return;
      }
      if (url.pathname.startsWith("/files/")) {
        const root = resolve(catalog.root, catalog.yard.artifacts_dir);
        const rel = decodeURIComponent(url.pathname.slice("/files/".length));
        const file = resolve(catalog.root, rel);
        if (!file.startsWith(root + sep)) {
          res.writeHead(403).end("outside the artifacts folder");
          return;
        }
        const s = await stat(file).catch(() => undefined);
        if (!s?.isFile()) {
          res.writeHead(404).end("not found");
          return;
        }
        res.writeHead(200, { "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream", "content-length": s.size, "x-content-type-options": "nosniff" });
        createReadStream(file).pipe(res);
        return;
      }
      res.writeHead(404).end("not found");
    } catch (e) {
      res.writeHead(500).end((e as Error).message);
    }
  });
  await new Promise<void>((ok) => server.listen(port, host, ok));
  console.log(`Switchyard dashboard: http://${host}:${port}/  (Ctrl+C to stop)`);
}
