import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Catalog } from "./catalog.js";
import { Manifest } from "./schema.js";

/** Manifests are JSON files, one per run. Swap this module for S3 or DynamoDB later without touching the engine. */
export function runsDir(catalog: Catalog): string {
  return resolve(catalog.root, catalog.yard.runs_dir);
}

export async function saveManifest(dir: string, m: Manifest): Promise<void> {
  await mkdir(dir, { recursive: true });
  const file = join(dir, `${m.run_id}.json`);
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(m, null, 2));
  await rename(tmp, file);
}

export async function getManifest(dir: string, runId: string): Promise<Manifest | undefined> {
  if (!/^[a-z0-9_.-]+$/i.test(runId)) return undefined; // never a path
  try {
    return Manifest.parse(JSON.parse(await readFile(join(dir, `${runId}.json`), "utf8")));
  } catch {
    return undefined;
  }
}

export async function listManifests(dir: string, opts: { train?: string; limit?: number } = {}): Promise<Manifest[]> {
  let names: string[] = [];
  try {
    names = (await readdir(dir)).filter((n) => n.endsWith(".json"));
  } catch {
    return [];
  }
  const out: Manifest[] = [];
  for (const n of names) {
    try {
      const m = Manifest.parse(JSON.parse(await readFile(join(dir, n), "utf8")));
      if (!opts.train || m.train === opts.train) out.push(m);
    } catch {
      /* skip a partial or foreign file */
    }
  }
  out.sort((a, b) => b.started_at.localeCompare(a.started_at));
  return opts.limit ? out.slice(0, opts.limit) : out;
}
