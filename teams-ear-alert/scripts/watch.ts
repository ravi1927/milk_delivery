import { runWatcherLoop } from "../bot/lib/watcher-loop";

const once = process.argv.includes("--once");
await runWatcherLoop({ once });
