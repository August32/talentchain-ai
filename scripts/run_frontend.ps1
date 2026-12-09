$Host.UI.RawUI.WindowTitle = "TalentChain Frontend (:5173)"
$RootDir = Split-Path -Parent $PSScriptRoot
$FrontendDir = Join-Path $RootDir "frontend"

Set-Location $FrontendDir
Write-Host "Starting TalentChain Vite Frontend on http://127.0.0.1:5173 ..." -ForegroundColor Cyan
pnpm dev --host 127.0.0.1 --port 5173
