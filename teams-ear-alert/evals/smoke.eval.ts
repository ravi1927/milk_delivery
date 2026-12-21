import { defineEval } from "@grok/agent-sdk/evals";

export default defineEval({
  tags: ["smoke"],
  description: "Status tool reports watcher setup without guessing.",
  async test(t) {
    await t.send("Use get_status and tell me if AZURE_CLIENT_ID is configured.");
    t.succeeded();
    t.calledTool("get_status");
  },
});
