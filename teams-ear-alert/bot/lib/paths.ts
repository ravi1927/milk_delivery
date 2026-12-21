import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Project root (teams-ear-alert/). */
export const projectRoot = path.resolve(here, "../..");

export const dataDir = path.join(projectRoot, "data");
export const tokenPath = path.join(dataDir, "token.json");
export const statePath = path.join(dataDir, "watcher-state.json");
export const alertsPath = path.join(dataDir, "recent-alerts.json");
export const envPath = path.join(projectRoot, ".env");
