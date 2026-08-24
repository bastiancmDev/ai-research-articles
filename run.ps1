$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js no está instalado o no está en PATH."
}
if (-not (Get-Command opencode -ErrorAction SilentlyContinue)) {
  throw "OpenCode no está instalado o no está en PATH."
}

npm run run
