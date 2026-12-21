import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { getRecentAlerts } from "../lib/graph-messages";

export default defineTool({
  description: "List recent Teams alerts this watcher has spoken or recorded.",
  effect: "read",
  inputSchema: z.object({
    limit: z.number().int().min(1).max(50).optional(),
  }),
  async execute({ limit }) {
    return { alerts: getRecentAlerts(limit ?? 10) };
  },
});
