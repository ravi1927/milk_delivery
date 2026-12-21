import fs from "node:fs";
import { envPath } from "./paths";

export type AppEnv = {
  azureClientId: string;
  azureTenantId: string;
  pollIntervalMs: number;
  speakEnabled: boolean;
};

function parseEnvFile(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export function loadEnv(): AppEnv {
  const fileVals: Record<string, string> = fs.existsSync(envPath)
    ? parseEnvFile(fs.readFileSync(envPath, "utf8"))
    : {};
  const get = (key: string, fallback = "") =>
    process.env[key] ?? fileVals[key] ?? fallback;

  const speakRaw = get("SPEAK_ENABLED", "true").toLowerCase();
  return {
    azureClientId: get("AZURE_CLIENT_ID"),
    azureTenantId: get("AZURE_TENANT_ID", "common"),
    pollIntervalMs: Math.max(5_000, Number(get("POLL_INTERVAL_MS", "15000")) || 15_000),
    speakEnabled: speakRaw !== "0" && speakRaw !== "false" && speakRaw !== "no",
  };
}
