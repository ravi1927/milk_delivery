import { formatSpokenAlert } from "../bot/lib/format-alert";
import { speakText } from "../bot/lib/speak";

const spoken = formatSpokenAlert({
  fromName: "Priya",
  body: "Are you free for a quick call?",
});

console.log("Demo alert:", spoken);
const result = await speakText(spoken);
console.log(result);
if (!result.ok) process.exit(1);
