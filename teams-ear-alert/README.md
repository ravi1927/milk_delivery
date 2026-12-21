# teams-ear-alert

Portable **Windows** project: when someone messages you in **Microsoft Teams**, your PC speaks:

> **Priya messaged you. Are you free for a quick call?**

Audio goes to the **Windows default playback device** — set your Bluetooth earphones as Default and you hear it there.

## Requirements

- Windows 10/11 PC with Teams (work or school Microsoft 365 account)
- [Node.js 22+](https://nodejs.org)
- Bluetooth earphones (optional, but set as default sound output)
- An Azure app registration (free) — one-time, ~5 minutes

## Copy to another PC

1. Copy the whole `teams-ear-alert` folder (or unzip the release zip).
2. Open **PowerShell** in that folder.
3. Run:

```powershell
.\scripts\setup-windows.ps1
```

4. Edit `.env` and set `AZURE_CLIENT_ID` (see below).
5. Sign in and start watching:

```powershell
npm run login
npm run watch
```

Leave the `watch` window open. New Teams chat messages from other people are spoken aloud.

Test speakers without Teams:

```powershell
npm run demo-speak
```

## Azure app (one-time)

1. Open [Azure Portal → App registrations](https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade) → **New registration**.
2. Name: `teams-ear-alert`. Supported account types: **Accounts in any organizational directory** (or your org only).
3. Register. Copy **Application (client) ID** into `.env` as `AZURE_CLIENT_ID`.
4. **Authentication** → **Allow public client flows** → **Yes** → Save.
5. **API permissions** → Add a permission → Microsoft Graph → **Delegated**:
   - `Chat.Read`
   - `User.Read`
   - `offline_access` (if listed; otherwise device login still requests it)
6. If your company requires it: **Grant admin consent**.

Personal (consumer) Microsoft accounts / free Teams may not expose chat via Graph. Use a **work or school** account.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run setup` / `.\scripts\setup-windows.ps1` | Install deps, create `.env` |
| `npm run login` | Device-code Microsoft login |
| `npm run watch` | Poll Teams + speak new messages |
| `npm run demo-speak` | Speak a sample Priya alert |
| `npm run agent` | Optional Agent SDK playground (`npx @grok/agent-sdk dev`) |

## Bluetooth tip

Windows → **Settings** → **System** → **Sound** → set your earphones as the **Output** default while `watch` is running.

## Privacy

- Tokens are stored only under `data/token.json` on this PC (gitignored).
- The watcher reads chat **previews** via Microsoft Graph with **your** sign-in.
- No message content is uploaded to a third-party server by this project’s watcher.

## Optional agent playground

This folder is also an Agent SDK project. After `npx @grok/agent-sdk login` (Cursor credential), run `npm run agent` to chat about status / test `speak_alert`. Live alerts still come from `npm run watch`.
