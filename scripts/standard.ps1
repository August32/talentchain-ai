param([ValidateSet("up","check","probe","stop","init")][string]$Action="check",
      [ValidateSet("Core","Graph","Workflow","Evaluation","Full")][string]$Mode="Core")
$graph=$Mode -in @("Graph","Full")
$workflow=$Mode -in @("Workflow","Full")
$ErrorActionPreference="Stop"
$repo=Split-Path -Parent $PSScriptRoot
$runtime="D:/TalentChain-Standard/runtime"
$python=Join-Path $runtime "Scripts/python.exe"
$private="D:/TalentChain-Standard/private"
$envFile=Join-Path $private "space.env"
$compose=@("compose","--env-file",$envFile,"-f",(Join-Path $repo "docker/standard.yml"),"-p","tcstd_m0")
if ($Mode -eq "Evaluation") {
    if ($Action -eq "stop") { Write-Output "Evaluation runs once and does not retain a process."; return }
    if ($Action -notin @("up","check")) { throw "Evaluation supports up, check and stop only." }
    $evalRoot="D:/TalentChain-Standard/evaluation"
    $evalPython="$evalRoot/runtime/Scripts/python.exe"
    $oldEnv=$env:UV_PROJECT_ENVIRONMENT
    try {
        $env:UV_PROJECT_ENVIRONMENT="$evalRoot/runtime"
        & "$HOME/.local/bin/uv.exe" sync --project "$PSScriptRoot/evaluation" --frozen --link-mode copy
        if ($LASTEXITCODE) { throw "DeepEval unavailable." }
        Push-Location $evalRoot
        try {
            & $evalPython -I "$PSScriptRoot/evaluation/smoke.py"
            if ($LASTEXITCODE) { throw "DeepEval offline check failed." }
        } finally { Pop-Location }
    } finally { $env:UV_PROJECT_ENVIRONMENT=$oldEnv }
    return
}
if ($env:DOCKER_HOST -or $env:DOCKER_CONTEXT -or (docker context show) -notin @("default","desktop-linux")) {
    throw "Standard requires a local Docker Desktop context."
}
if ((Get-ChildItem Env:STD_*)) { throw "Remove STD_* overrides before running." }
if ($Action -eq "init") {
    if (Test-Path $private) { throw "Refusing to replace an existing Standard configuration." }
    if ((docker volume ls --filter label=com.docker.compose.project=tcstd_m0 -q) -or $LASTEXITCODE) {
        throw "Initialization requires a fresh Compose project."
    }
    New-Item -ItemType Directory -Path $private | Out-Null
    icacls $private /inheritance:r /grant:r "$([Security.Principal.WindowsIdentity]::GetCurrent().Name):(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" | Out-Null
    if ($LASTEXITCODE) { throw "Cannot restrict configuration directory." }
    $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
    $keys=@{}
    try {
        foreach ($k in "MY_ROOT","MY","PG","RO","REDIS","VECTOR","JWT","MARK","GRAPH") {
            $bytes=New-Object byte[] 20
            $rng.GetBytes($bytes)
            $keys[$k]=[BitConverter]::ToString($bytes).Replace("-","")
        }
    } finally { $rng.Dispose() }
    $keys.Keys | ForEach-Object { "STD_$_=$($keys[$_])" } | Set-Content $envFile -Encoding ascii
    "common:`n  security:`n    authorizationEnabled: true`n    defaultRootPassword: $($keys.VECTOR)" |
        Set-Content "$private/milvus.yaml" -Encoding ascii
}
if (!(Test-Path $envFile -PathType Leaf)) { throw "Missing Standard credentials." }
if (!(Select-String -LiteralPath $envFile -Pattern '^STD_GRAPH=' -Quiet)) {
    if ($Action -ne "up") { throw "Run standard.ps1 up to initialize graph credentials." }
    $bytes=New-Object byte[] 20
    $rng=[Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    Add-Content -LiteralPath $envFile -Value ("STD_GRAPH="+[BitConverter]::ToString($bytes).Replace("-","")) -Encoding ascii
}
if ($Action -eq "stop") {
    if ($workflow) {
        & $python "$PSScriptRoot/workflow.py" stop
        if ($LASTEXITCODE) { throw "Workflow stop failed." }
    }
    docker @compose --profile graph stop
    if ($LASTEXITCODE) { throw "Standard stop failed." }
    return
}
if ($Action -in @("up","init") -or !(Test-Path $python -PathType Leaf)) {
    $uv=Join-Path $HOME ".local/bin/uv.exe"
    if (!(Test-Path $uv)) { $uv=(Get-Command uv -ErrorAction Stop).Source }
    $oldEnv=$env:UV_PROJECT_ENVIRONMENT
    try {
        $env:UV_PROJECT_ENVIRONMENT=$runtime
        & $uv sync --project "$repo/backend" --frozen --link-mode copy
        if ($LASTEXITCODE) { throw "Standard runtime setup failed." }
    } finally { $env:UV_PROJECT_ENVIRONMENT=$oldEnv }
}
if ($Action -in @("init","up")) {
    & $python "$PSScriptRoot/preflight.py" $Mode
    if ($LASTEXITCODE) { throw "Preflight failed." }
    if ($graph) { $compose+=@("--profile","graph") }
    docker @compose up -d --pull never
    if ($LASTEXITCODE) { throw "Standard startup failed." }
    if ($workflow) {
        & $python "$PSScriptRoot/workflow.py" up
        if ($LASTEXITCODE) { throw "Workflow unavailable. Check the Dify distribution and pinned images." }
    }
}
$previous=$env:TC_STANDARD
try {
    $env:TC_STANDARD="m0"
    & $python "$PSScriptRoot/standard_probe.py" $Action $Mode
    if ($LASTEXITCODE) { throw "Standard isolation check failed." }
} finally { $env:TC_STANDARD=$previous }
