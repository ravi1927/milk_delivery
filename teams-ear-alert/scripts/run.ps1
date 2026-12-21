# Start the Teams message watcher (speaks new messages)
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)

if (-not (Test-Path "node_modules")) {
  Write-Host "Run scripts\setup-windows.ps1 first." -ForegroundColor Yellow
  exit 1
}

npm run watch
