import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { authStatus } from "../lib/graph-auth";
import { getWatcherStatus } from "../lib/graph-messages";
import { loadEnv } from "../lib/env";

export default defineTool({
  description:
    "Read Teams ear-alert setup status: Azure client id, sign-in, watcher poll, speak setting.",
  effect: "read",
  inputSchema: z.object({}),
  async execute() {
    const env = loadEnv();
    const auth = authStatus();
    const watcher = getWatcherStatus();
    return {
      hasClientId: auth.hasClientId,
      signedIn: auth.signedIn,
      tokenExpiresAt: auth.expiresAt,
      speakEnabled: env.speakEnabled,
      pollIntervalMs: env.pollIntervalMs,
      platform: process.platform,
      watcher,
    };
  },
});
