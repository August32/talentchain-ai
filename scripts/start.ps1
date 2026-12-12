param([string]$Mode="Core")
$ErrorActionPreference="Stop"
& (Join-Path $PSScriptRoot "standard.ps1") up $Mode
