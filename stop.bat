@echo off
title TalentChain AI 2026 - Stop Services
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\interview.ps1" stop -Mode Workflow
timeout /t 3
