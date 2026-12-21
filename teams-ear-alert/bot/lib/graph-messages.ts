import fs from "node:fs";
import { formatSpokenAlert, type IncomingMessage } from "./format-alert";
import { getAccessToken } from "./graph-auth";
import { alertsPath, dataDir, statePath } from "./paths";

type GraphChat = {
  id: string;
  topic?: string | null;
  chatType?: string;
  lastMessagePreview?: {
    id?: string;
    createdDateTime?: string;
    isDeleted?: boolean;
    from?: {
      user?: { displayName?: string; id?: string };
      application?: { displayName?: string };
    };
    body?: { contentType?: string; content?: string };
  };
};

type WatcherState = {
  meId?: string;
  seenMessageIds: Record<string, string>;
  lastPollAt?: string;
};

export type AlertRecord = IncomingMessage & {
  id: string;
  spoken: string;
  at: string;
};

function ensureDataDir() {
  fs.mkdirSync(dataDir, { recursive: true });
}

function readState(): WatcherState {
  if (!fs.existsSync(statePath)) return { seenMessageIds: {} };
  try {
    return JSON.parse(fs.readFileSync(statePath, "utf8")) as WatcherState;
  } catch {
    return { seenMessageIds: {} };
  }
}

function writeState(state: WatcherState) {
  ensureDataDir();
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
}

function readAlerts(): AlertRecord[] {
  if (!fs.existsSync(alertsPath)) return [];
  try {
    return JSON.parse(fs.readFileSync(alertsPath, "utf8")) as AlertRecord[];
  } catch {
    return [];
  }
}

function pushAlert(alert: AlertRecord) {
  ensureDataDir();
  const list = readAlerts();
  list.unshift(alert);
  fs.writeFileSync(alertsPath, JSON.stringify(list.slice(0, 50), null, 2));
}

async function graphGet<T>(accessToken: string, url: string): Promise<T> {
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/json",
    },
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Graph ${res.status}: ${text.slice(0, 400)}`);
  }
  return (await res.json()) as T;
}

async function getMeId(accessToken: string, state: WatcherState): Promise<string> {
  if (state.meId) return state.meId;
  const me = await graphGet<{ id: string }>(
    accessToken,
    "https://graph.microsoft.com/v1.0/me?$select=id",
  );
  state.meId = me.id;
  return me.id;
}

function previewToIncoming(chat: GraphChat): IncomingMessage | null {
  const preview = chat.lastMessagePreview;
  if (!preview?.id || preview.isDeleted) return null;
  const fromName =
    preview.from?.user?.displayName ||
    preview.from?.application?.displayName ||
    "Someone";
  const body = preview.body?.content || "";
  return {
    fromName,
    body,
    chatTopic: chat.topic || undefined,
    createdDateTime: preview.createdDateTime,
  };
}

/**
 * Poll Teams chats for new last-message previews from other people.
 * First successful poll after login only seeds state (no speak flood).
 */
export async function pollNewMessages(opts?: {
  seedOnly?: boolean;
}): Promise<{
  newAlerts: AlertRecord[];
  chatCount: number;
  seeded: boolean;
}> {
  const accessToken = await getAccessToken();
  const state = readState();
  const meId = await getMeId(accessToken, state);

  const data = await graphGet<{ value: GraphChat[] }>(
    accessToken,
    "https://graph.microsoft.com/v1.0/me/chats?$expand=lastMessagePreview&$top=50",
  );

  const chats = data.value || [];
  const hadAnySeen = Object.keys(state.seenMessageIds).length > 0;
  const seedOnly = opts?.seedOnly || !hadAnySeen;
  const newAlerts: AlertRecord[] = [];

  for (const chat of chats) {
    const preview = chat.lastMessagePreview;
    if (!preview?.id) continue;

    const fromUserId = preview.from?.user?.id;
    if (fromUserId && fromUserId === meId) {
      state.seenMessageIds[preview.id] = preview.createdDateTime || "";
      continue;
    }

    if (state.seenMessageIds[preview.id]) continue;

    state.seenMessageIds[preview.id] = preview.createdDateTime || "";

    if (seedOnly) continue;

    const incoming = previewToIncoming(chat);
    if (!incoming) continue;

    const spoken = formatSpokenAlert(incoming);
    const alert: AlertRecord = {
      id: preview.id,
      ...incoming,
      spoken,
      at: new Date().toISOString(),
    };
    pushAlert(alert);
    newAlerts.push(alert);
  }

  // Cap seen map growth
  const ids = Object.keys(state.seenMessageIds);
  if (ids.length > 500) {
    const keep = ids.slice(-300);
    const next: Record<string, string> = {};
    for (const id of keep) next[id] = state.seenMessageIds[id];
    state.seenMessageIds = next;
  }

  state.lastPollAt = new Date().toISOString();
  writeState(state);

  return { newAlerts, chatCount: chats.length, seeded: seedOnly };
}

export function getRecentAlerts(limit = 10): AlertRecord[] {
  return readAlerts().slice(0, limit);
}

export function getWatcherStatus(): {
  lastPollAt: string | null;
  seenCount: number;
  recentAlertCount: number;
  statePath: string;
} {
  const state = readState();
  return {
    lastPollAt: state.lastPollAt ?? null,
    seenCount: Object.keys(state.seenMessageIds).length,
    recentAlertCount: readAlerts().length,
    statePath,
  };
}
