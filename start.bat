@echo off
title TalentChain AI 2026 - Launcher
if "%~1"=="" (
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\interview.ps1" start
) else (
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\interview.ps1" start -Mode "%~1"
)
if errorlevel 1 (
    echo.
    echo [ERROR] Startup encountered an issue. Check the messages above.
    pause
)
