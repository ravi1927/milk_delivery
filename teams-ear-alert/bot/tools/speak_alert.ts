import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { formatSpokenAlert } from "../lib/format-alert";
import { speakText } from "../lib/speak";

export default defineTool({
  description:
    "Speak a Teams-style alert through the Windows default audio device (Bluetooth earphones when set as default). Example: Priya messaged you. Are you free?",
  effect: "idempotent",
  inputSchema: z.object({
    fromName: z.string().describe("Sender display name"),
    message: z.string().describe("Message text to speak"),
  }),
  async execute({ fromName, message }) {
    const spoken = formatSpokenAlert({ fromName, body: message });
    const result = await speakText(spoken);
    return {
      spoken: result.spoken,
      ok: result.ok,
      platform: result.platform,
      mode: result.mode,
      detail: result.detail,
    };
  },
});
