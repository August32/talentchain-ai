param([ValidateSet("up","check","probe","stop","init")][string]$Action="check")
$ErrorActionPreference="Stop"
$repo=Split-Path -Parent $PSScriptRoot
$runtime="D:/TalentChain-Standard/runtime"
$python=Join-Path $runtime "Scripts/python.exe"
$private="D:/TalentChain-Standard/private"
$envFile=Join-Path $private "space.env"
$compose=@("compose","--env-file",$envFile,"-f",(Join-Path $repo "docker/standard.yml"),"-p","tcstd_m0")
if ($env:DOCKER_HOST -or $env:DOCKER_CONTEXT -or (docker context show) -notin @("default","desktop-linux")) {
    throw "M0 requires a local Docker Desktop context."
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
        foreach ($k in "MY_ROOT","MY","PG","RO","REDIS","VECTOR","JWT","MARK") {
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
if ($Action -eq "stop") {
    docker @compose stop
    if ($LASTEXITCODE) { throw "Standard stop failed." }
    return
}
if (!(Test-Path $python -PathType Leaf)) {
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
    docker @compose up -d --pull never
    if ($LASTEXITCODE) { throw "Standard startup failed." }
}
$previous=$env:TC_STANDARD
try {
    $env:TC_STANDARD="m0"
    & $python "$PSScriptRoot/standard_probe.py" $Action
    if ($LASTEXITCODE) { throw "Standard isolation check failed." }
} finally { $env:TC_STANDARD=$previous }
