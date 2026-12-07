/**
 * Every bundled connector. Each operation is registered as an adapter named
 * "<connector>.<operation>" (src/adapters/index.ts).
 */
import { BUSINESS } from "./business.js";
import type { Connector } from "./core.js";
import { toAdapters } from "./core.js";
import { EMAIL } from "./email.js";
import { MESSAGING } from "./messaging.js";
import { MICROSOFT } from "./microsoft.js";
import { OBSERVABILITY } from "./observability.js";
import { STORAGE } from "./storage.js";
import { WORK } from "./work.js";

export * from "./core.js";
export const CONNECTORS: Connector[] = [...EMAIL, ...MICROSOFT, ...MESSAGING, ...WORK, ...STORAGE, ...BUSINESS, ...OBSERVABILITY];
export const connectorAdapters = () => CONNECTORS.flatMap(toAdapters);
