import { loadEnv } from "./env";
import { pollNewMessages } from "./graph-messages";
import { speakText } from "./speak";

export async function runWatcherLoop(opts?: { once?: boolean }) {
  const env = loadEnv();
  console.log("teams-ear-alert watcher starting");
  console.log(`Poll every ${env.pollIntervalMs}ms · speak=${env.speakEnabled}`);
  console.log("Set your Bluetooth earphones as the Windows default playback device.\n");

  const tick = async () => {
    try {
      const { newAlerts, chatCount, seeded } = await pollNewMessages();
      if (seeded) {
        console.log(`[seed] Synced ${chatCount} chats. Waiting for new messages…`);
        return;
      }
      if (newAlerts.length === 0) {
        process.stdout.write(".");
        return;
      }
      console.log("");
      for (const alert of newAlerts) {
        console.log(`[new] ${alert.spoken}`);
        if (env.speakEnabled) {
          const result = await speakText(alert.spoken);
          if (!result.ok) {
            console.error(`[speak failed] ${result.detail || "unknown"}`);
          }
        }
      }
    } catch (err) {
      console.error("\n[poll error]", err instanceof Error ? err.message : err);
    }
  };

  await tick();
  if (opts?.once) return;

  for (;;) {
    await new Promise((r) => setTimeout(r, env.pollIntervalMs));
    await tick();
  }
}
