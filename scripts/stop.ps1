param([string]$Mode="Full")
$ErrorActionPreference="Stop"
& (Join-Path $PSScriptRoot "standard.ps1") stop $Mode
