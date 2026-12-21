# teams-ear-alert

Agent SDK project (`@grok/agent-sdk`) plus a Windows Graph watcher that speaks Teams messages.

## Product path (Windows)

```bash
npm run setup
# edit .env → AZURE_CLIENT_ID
npm run login
npm run watch
npm run demo-speak
```

## Agent loop

```bash
npx @grok/agent-sdk validate --dir .
npx @grok/agent-sdk info --dir . --json
npx @grok/agent-sdk tool call get_status --dir . --input '{}'
npm run check
```

Run under Node, never Bun.

## Layout

- `bot/instructions.md` — agent prompt
- `bot/tools/` — get_status, speak_alert, list_recent_alerts
- `bot/lib/` — Graph auth, poll, Windows SAPI speak (not discovered)
- `scripts/` — login, watch, demo-speak, Windows PowerShell helpers
- `evals/` — smoke eval

## Do not

- Put secrets in the repo; `.env` and `data/token.json` stay local.
- Expect Graph chat APIs on personal consumer Microsoft accounts without M365.
