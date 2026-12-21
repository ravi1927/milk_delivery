import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { sanitizeForSpeech } from "./format-alert";

const execFileAsync = promisify(execFile);

export type SpeakResult = {
  ok: boolean;
  platform: string;
  spoken: string;
  mode: "windows-sapi" | "log-only";
  detail?: string;
};

/**
 * Speak through the Windows default audio device (Bluetooth earphones when
 * that device is the default playback target).
 */
export async function speakText(text: string): Promise<SpeakResult> {
  const spoken = sanitizeForSpeech(text);
  const platform = process.platform;

  if (!spoken) {
    return {
      ok: false,
      platform,
      spoken: "",
      mode: platform === "win32" ? "windows-sapi" : "log-only",
      detail: "Empty text after sanitizing.",
    };
  }

  if (platform !== "win32") {
    console.log(`[speak/log-only] ${spoken}`);
    return {
      ok: true,
      platform,
      spoken,
      mode: "log-only",
      detail: "Not Windows — printed instead of speaking.",
    };
  }

  const escaped = spoken.replace(/'/g, "''");
  const script = [
    "Add-Type -AssemblyName System.Speech",
    "$speak = New-Object System.Speech.Synthesis.SpeechSynthesizer",
    "$speak.Rate = 0",
    `$speak.Speak('${escaped}')`,
  ].join("; ");

  try {
    await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      { windowsHide: true, timeout: 120_000 },
    );
    return { ok: true, platform, spoken, mode: "windows-sapi" };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { ok: false, platform, spoken, mode: "windows-sapi", detail };
  }
}
