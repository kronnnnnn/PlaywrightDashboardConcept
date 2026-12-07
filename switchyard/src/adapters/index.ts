import { dynamoItemAdapter, s3ObjectAdapter } from "./aws.js";
import { httpAdapter } from "./http.js";
import { moduleAdapter } from "./module.js";
import { playwrightAdapter } from "./playwright.js";
import { sfRestAdapter, soqlAdapter } from "./salesforce.js";
import type { Adapter } from "./types.js";
import { connectorAdapters } from "../connectors/index.js";

export * from "./types.js";

const registry = new Map<string, Adapter>();
for (const a of [moduleAdapter, playwrightAdapter, s3ObjectAdapter, dynamoItemAdapter, soqlAdapter, sfRestAdapter, httpAdapter]) {
  registry.set(a.name, a);
}
for (const a of connectorAdapters()) registry.set(a.name, a);

/** Add an adapter (e.g. aws.sqs-message, aws.sigv4-http) from your own code before running. */
export function registerAdapter(adapter: Adapter): void {
  registry.set(adapter.name, adapter);
}

export function getAdapter(name: string): Adapter | undefined {
  return registry.get(name);
}

export function adapters(): Adapter[] {
  return [...registry.values()];
}
