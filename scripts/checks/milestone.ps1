[CmdletBinding()]
param()
$ErrorActionPreference = "Stop"
$standardPython = "D:/TalentChain-Standard/runtime/Scripts/python.exe"
if (!(Test-Path -LiteralPath $standardPython -PathType Leaf)) {
    throw "Initialize the Standard runtime first."
}
& $standardPython (Join-Path $PSScriptRoot "run_checks.py") "milestone"
if ($LASTEXITCODE) { throw "milestone checks did not pass. See the recorded check report." }
