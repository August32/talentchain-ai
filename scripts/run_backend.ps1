$Host.UI.RawUI.WindowTitle = "TalentChain Backend (:8000)"
$RootDir = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $RootDir "backend"
$UvDir = Join-Path $env:USERPROFILE ".local\bin"
$env:PATH = "$UvDir;$env:PATH"

Set-Location $BackendDir
Write-Host "Starting TalentChain FastAPI Backend on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
