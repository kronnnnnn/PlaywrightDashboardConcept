/** Library entry: embed the yard in your own test project or CI tooling. */
export * from "./schema.js";
export { loadYard, type Catalog, type Problem } from "./catalog.js";
export { validateYard, validateTrain, validateCar, aliasOf, stepsOf } from "./validate.js";
export { runTrain, checkParams, newRunId, type RunOptions } from "./engine.js";
export { registerAdapter, getAdapter, adapters, NotArrived, type Adapter, type CarContext } from "./adapters/index.js";
export { mermaidTrain, mermaidCar, svgTrain, designDoc } from "./diagram.js";
export { buildData, renderDashboard } from "./report.js";
export { listManifests, getManifest, saveManifest } from "./store.js";
export { CONNECTORS, toAdapters, matchesWhere, sinceMs, awaitStatus, getPath, type Connector, type Op } from "./connectors/index.js";
export { ICONS, ICON_IDS, CAR_SHAPES, ADAPTER_ICONS, carLook } from "./icons.js";
export { SYSTEMS, CATEGORIES, registerSystem, categoryOf, systemName, systemSlots } from "./systems.js";
