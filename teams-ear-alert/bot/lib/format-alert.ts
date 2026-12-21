export type IncomingMessage = {
  fromName: string;
  body: string;
  chatTopic?: string;
  createdDateTime?: string;
};

/** Spoken line: "Priya messaged you. Hello how are you" */
export function formatSpokenAlert(msg: IncomingMessage): string {
  const name = (msg.fromName || "Someone").trim() || "Someone";
  const body = sanitizeForSpeech(msg.body || "");
  if (!body) return `${name} messaged you.`;
  return `${name} messaged you. ${body}`;
}

export function sanitizeForSpeech(text: string): string {
  return text
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "and")
    .replace(/&lt;/gi, " ")
    .replace(/&gt;/gi, " ")
    .replace(/https?:\/\/\S+/gi, " link ")
    .replace(/[^\p{L}\p{N}\s.,!?'\-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
}
