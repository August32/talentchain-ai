[CmdletBinding()]
param()
$ErrorActionPreference = "Stop"
$standardPython = "D:/TalentChain-Standard/runtime/Scripts/python.exe"
if (!(Test-Path -LiteralPath $standardPython -PathType Leaf)) {
    throw "Initialize the Standard runtime first."
}
& $standardPython (Join-Path $PSScriptRoot "run_checks.py") "release"
if ($LASTEXITCODE) { throw "release checks did not pass. See the recorded check report." }
