# teams-ear-alert — first-time setup on Windows
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)

Write-Host "=== teams-ear-alert setup ===" -ForegroundColor Cyan

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Host "Node.js 22+ is required. Install from https://nodejs.org and re-run." -ForegroundColor Red
  exit 1
}

$ver = (node -v) -replace '^v', ''
Write-Host "Node $($ver)"

if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
  Write-Host "Created .env from .env.example — edit AZURE_CLIENT_ID before login." -ForegroundColor Yellow
} else {
  Write-Host ".env already exists"
}

Write-Host "Installing npm packages…"
npm install
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host ""
Write-Host "Next steps:" -ForegroundColor Green
Write-Host "  1. Edit .env and set AZURE_CLIENT_ID (Azure portal app registration)"
Write-Host "  2. npm run login"
Write-Host "  3. Connect Bluetooth earphones and set them as Default playback device"
Write-Host "  4. npm run watch"
Write-Host "  (optional) npm run demo-speak  — test voice without Teams"
