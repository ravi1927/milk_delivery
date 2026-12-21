import fs from "node:fs";
import path from "node:path";
import { loadEnv } from "./env";
import { dataDir, envPath, tokenPath } from "./paths";

export type TokenCache = {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scope?: string;
};

type DeviceCodeResponse = {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
  message: string;
};

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  error?: string;
  error_description?: string;
};

function ensureDataDir() {
  fs.mkdirSync(dataDir, { recursive: true });
}

export function readTokenCache(): TokenCache | null {
  if (!fs.existsSync(tokenPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(tokenPath, "utf8")) as TokenCache;
  } catch {
    return null;
  }
}

export function writeTokenCache(token: TokenCache) {
  ensureDataDir();
  fs.writeFileSync(tokenPath, JSON.stringify(token, null, 2), { mode: 0o600 });
}

export function clearTokenCache() {
  if (fs.existsSync(tokenPath)) fs.unlinkSync(tokenPath);
}

async function requestToken(
  tenantId: string,
  body: URLSearchParams,
): Promise<TokenResponse> {
  const res = await fetch(
    `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    },
  );
  return (await res.json()) as TokenResponse;
}

const SCOPES = "Chat.Read User.Read offline_access openid profile";

export async function loginWithDeviceCode(
  onPrompt: (info: { message: string; userCode: string; verificationUri: string }) => void,
): Promise<TokenCache> {
  const env = loadEnv();
  if (!env.azureClientId) {
    throw new Error(
      "Missing AZURE_CLIENT_ID. Copy .env.example to .env and set your Azure app Application (client) ID.",
    );
  }

  const deviceRes = await fetch(
    `https://login.microsoftonline.com/${env.azureTenantId}/oauth2/v2.0/devicecode`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.azureClientId,
        scope: SCOPES,
      }),
    },
  );
  const device = (await deviceRes.json()) as DeviceCodeResponse & {
    error?: string;
    error_description?: string;
  };
  if (!device.device_code) {
    throw new Error(device.error_description || device.error || "Device code request failed.");
  }

  onPrompt({
    message: device.message,
    userCode: device.user_code,
    verificationUri: device.verification_uri,
  });

  const intervalMs = Math.max(5, device.interval || 5) * 1000;
  const deadline = Date.now() + device.expires_in * 1000;

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, intervalMs));
    const token = await requestToken(
      env.azureTenantId,
      new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        client_id: env.azureClientId,
        device_code: device.device_code,
      }),
    );

    if (token.access_token) {
      const cache: TokenCache = {
        accessToken: token.access_token,
        refreshToken: token.refresh_token,
        expiresAt: Date.now() + (token.expires_in - 60) * 1000,
        scope: token.scope,
      };
      writeTokenCache(cache);
      return cache;
    }

    if (token.error === "authorization_pending") continue;
    if (token.error === "slow_down") {
      await new Promise((r) => setTimeout(r, intervalMs));
      continue;
    }
    throw new Error(token.error_description || token.error || "Login failed.");
  }

  throw new Error("Device code expired. Run login again.");
}

async function refreshAccessToken(cache: TokenCache): Promise<TokenCache> {
  const env = loadEnv();
  if (!cache.refreshToken) {
    throw new Error("No refresh token. Run: npm run login");
  }
  const token = await requestToken(
    env.azureTenantId,
    new URLSearchParams({
      grant_type: "refresh_token",
      client_id: env.azureClientId,
      refresh_token: cache.refreshToken,
      scope: SCOPES,
    }),
  );
  if (!token.access_token) {
    clearTokenCache();
    throw new Error(token.error_description || "Refresh failed. Run: npm run login");
  }
  const next: TokenCache = {
    accessToken: token.access_token,
    refreshToken: token.refresh_token || cache.refreshToken,
    expiresAt: Date.now() + (token.expires_in - 60) * 1000,
    scope: token.scope,
  };
  writeTokenCache(next);
  return next;
}

/** Returns a valid access token, refreshing or prompting as needed. */
export async function getAccessToken(opts?: {
  allowInteractiveLogin?: boolean;
}): Promise<string> {
  let cache = readTokenCache();
  if (cache && cache.expiresAt > Date.now() + 30_000) {
    return cache.accessToken;
  }
  if (cache?.refreshToken) {
    cache = await refreshAccessToken(cache);
    return cache.accessToken;
  }
  if (opts?.allowInteractiveLogin) {
    cache = await loginWithDeviceCode((info) => {
      console.log("\n" + info.message + "\n");
    });
    return cache.accessToken;
  }
  throw new Error("Not signed in. Run: npm run login");
}

export function authStatus(): {
  signedIn: boolean;
  tokenPath: string;
  expiresAt: number | null;
  envFile: string;
  hasClientId: boolean;
} {
  const env = loadEnv();
  const cache = readTokenCache();
  return {
    signedIn: Boolean(cache?.accessToken),
    tokenPath,
    expiresAt: cache?.expiresAt ?? null,
    envFile: path.basename(envPath),
    hasClientId: Boolean(env.azureClientId),
  };
}
