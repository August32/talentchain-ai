[CmdletBinding()]
param([switch]$Once)

$ErrorActionPreference = "Stop"
$repo = (Resolve-Path (Join-Path $PSScriptRoot "../..")).Path
$runtime = "D:/TalentChain-Standard/runtime/Scripts/python.exe"
if (!(Test-Path -LiteralPath $runtime -PathType Leaf)) {
    throw "Initialize the Standard runtime first."
}
$previous = $env:TC_STANDARD
Push-Location (Join-Path $repo "backend")
try {
    $env:TC_STANDARD = "m0"
    $options = @("-m", "app.workers.tasks")
    if ($Once) { $options += "--once" }
    & $runtime @options
    if ($LASTEXITCODE) { throw "Standard task worker stopped with code $LASTEXITCODE." }
} finally {
    $env:TC_STANDARD = $previous
    Pop-Location
}
