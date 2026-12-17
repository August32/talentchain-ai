# Local interview launcher. Production defaults and user processes are not modified.
param([ValidateSet('start','stop','status','restart')][string]$Action='start',
      [ValidateSet('Core','Graph','Workflow')][string]$Mode='Graph',
      [ValidateSet('real','demo')][string]$AI='real')
$ErrorActionPreference='Stop'
$repo=Split-Path -Parent $PSScriptRoot
$stateDir=Join-Path $repo '.standard-local/interview'
$stateFile=Join-Path $stateDir 'processes.json'
$python='D:/TalentChain-Standard/runtime/Scripts/python.exe'
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
$records=@()
if (Test-Path -LiteralPath $stateFile) {
    $loaded=Get-Content -Raw -LiteralPath $stateFile | ConvertFrom-Json
    $records=@($loaded) # Windows PowerShell 5.1 otherwise wraps the JSON array.
}
function Owned($record) {
    $process=Get-CimInstance Win32_Process -Filter "ProcessId=$($record.pid)" -ErrorAction SilentlyContinue
    return $process -and $process.CommandLine -and $process.CommandLine.Contains($record.encoded)
}
if ($Action -eq 'status') {
    $records | ForEach-Object { [pscustomobject]@{name=$_.name;pid=$_.pid;ownedRunning=[bool](Owned $_)} }
    exit 0
}
if ($Action -in @('stop','restart')) {
    foreach ($record in $records) {
        if (Owned $record) { & taskkill.exe /PID $record.pid /T /F | Out-Null }
    }
    '[]' | Set-Content -LiteralPath $stateFile
    if ($Action -eq 'stop') {
        & (Join-Path $PSScriptRoot 'standard.ps1') stop $Mode
        exit $LASTEXITCODE
    }
    $records=@()
    $Action='start'
}
# Reopening an existing healthy Core/Graph instance requires no infrastructure changes.
if ($Mode -in @('Core','Graph') -and $records.Count -gt 0) {
    $expected=@('backend','frontend','worker-tasks','worker-reviews','worker-analytics','worker-talents')
    if ($Mode -eq 'Graph') { $expected += 'worker-graph' }
    $matching=$true
    foreach ($name in $expected) {
        $record=$records | Where-Object {$_.name -eq $name} | Select-Object -First 1
        if (-not $record -or -not (Owned $record)) { $matching=$false; break }
        $oldScript=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($record.encoded))
        if (-not $oldScript.Contains("TC_AI_MODE='$AI'")) { $matching=$false; break }
    }
    if ($matching -and $Mode -eq 'Graph') {
        $neo=Get-NetTCPConnection -LocalPort 27687 -State Listen -ErrorAction SilentlyContinue
        if (-not $neo) { $matching=$false }
    }
    if ($matching) {
        try {
            $health=Invoke-RestMethod 'http://127.0.0.1:8000/api/v1/health' -TimeoutSec 3
            $frontend=Invoke-WebRequest 'http://127.0.0.1:5173' -UseBasicParsing -TimeoutSec 3
            if ($health.code -eq 0 -and $frontend.StatusCode -eq 200) {
                Write-Output 'Already running and ready: http://127.0.0.1:5173'
                exit 0
            }
        } catch { Write-Output 'Existing processes need a readiness check; continuing startup.' }
    }
}
if (-not (Test-Path -LiteralPath $python)) { throw 'Standard Python is not installed.' }
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) { throw 'pnpm is not installed.' }
if (-not (Test-Path (Join-Path $repo 'frontend/node_modules'))) { throw 'Install frozen frontend dependencies first.' }
$env:TC_AI_MODE=$AI
Write-Output '[1/3] Checking resources and starting Standard infrastructure...'
& (Join-Path $PSScriptRoot 'standard.ps1') up $Mode
if ($LASTEXITCODE) { throw 'Standard infrastructure did not pass admission.' }
$env:TC_AI_MODE=$AI
$env:TC_STANDARD='m0'
$env:UV_PROJECT_ENVIRONMENT='D:/TalentChain-Standard/runtime'
$env:ACCESS_POLICY_ENABLED='true'
# Do not run migrations/seed implicitly. Coordinator provisions and verifies once.
Write-Output '[2/3] Checking database migrations...'
$ready=& $python -c "import asyncio,sys; sys.path.insert(0,r'$repo/backend'); from app.core.config import get_settings; from app.core.readiness import migration_status; print(asyncio.run(migration_status(get_settings())))"
Write-Output $ready
if ($LASTEXITCODE -or $ready -match "'ready': False") { throw 'Migration readiness failed; no automatic migration attempted.' }
function Launch($name,$directory,$command) {
    $old=$records | Where-Object {$_.name -eq $name} | Select-Object -First 1
    if ($old -and (Owned $old)) {
        $oldScript=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($old.encoded))
        if (-not $oldScript.Contains("TC_AI_MODE='$AI'")) {
            throw "Existing app uses another AI mode. Stop it first, then start the selected mode."
        }
        return
    }
    $marker=[guid]::NewGuid().ToString('N')
    $script="`$env:TC_AI_MODE='$AI'; `$env:TC_STANDARD='m0'; `$env:UV_PROJECT_ENVIRONMENT='D:/TalentChain-Standard/runtime'; `$env:ACCESS_POLICY_ENABLED='true'; Set-Location -LiteralPath '$directory'; # $marker`n$command"
    $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
    $launched=Start-Process powershell.exe -WindowStyle Hidden -PassThru -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand',$encoded) -RedirectStandardOutput (Join-Path $stateDir "$name.out.log") -RedirectStandardError (Join-Path $stateDir "$name.err.log")
    $script:records=@($script:records | Where-Object {$_.name -ne $name}) + [pscustomobject]@{name=$name;pid=$launched.Id;encoded=$encoded}
    ConvertTo-Json -InputObject @($script:records) | Set-Content -LiteralPath $stateFile
}
# Fail on unrelated listeners; never kill whatever owns a port.
foreach ($entry in @(@('backend',8000),@('frontend',5173))) {
    $own=$records | Where-Object {$_.name -eq $entry[0]} | Select-Object -First 1
    if ((Get-NetTCPConnection -LocalPort $entry[1] -State Listen -ErrorAction SilentlyContinue) -and -not ($own -and (Owned $own))) { throw "Port $($entry[1]) belongs to an unmanaged process." }
}
Launch 'backend' (Join-Path $repo 'backend') "& '$python' -m uvicorn app.main:app --host 127.0.0.1 --port 8000"
Launch 'frontend' (Join-Path $repo 'frontend') '& pnpm dev --host 127.0.0.1 --port 5173 --strictPort'
foreach ($module in @('tasks','reviews','analytics','talents')) {
    Launch "worker-$module" (Join-Path $repo 'backend') "& '$python' -m app.workers.$module"
}
if ($Mode -eq 'Workflow') { Launch 'worker-workflows' (Join-Path $repo 'backend') "& '$python' -m app.workers.workflows" }
if ($Mode -eq 'Graph') { Launch 'worker-graph' (Join-Path $repo 'backend') "& '$python' -m app.workers.graph" }
Write-Output '[3/3] Waiting for backend and frontend readiness...'
$deadline=(Get-Date).AddSeconds(60)
do {
    try {
        $response=Invoke-RestMethod 'http://127.0.0.1:8000/api/v1/health' -TimeoutSec 3
        $frontend=Invoke-WebRequest 'http://127.0.0.1:5173' -UseBasicParsing -TimeoutSec 3
        if ($response.code -eq 0 -and $frontend.StatusCode -eq 200) {
            Write-Output "Open http://127.0.0.1:5173 (AI mode: $AI; no startup model charges)"
            exit 0
        }
    } catch { Start-Sleep -Seconds 1 }
} while ((Get-Date) -lt $deadline)
throw "Backend did not become healthy. Inspect $stateDir"
