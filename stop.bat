@echo off
title TalentChain AI 2026 - Stop Services
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop.ps1"
timeout /t 3
