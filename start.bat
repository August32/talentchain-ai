@echo off
title TalentChain AI 2026 - Launcher
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1"
if errorlevel 1 (
    echo.
    echo [ERROR] Startup encountered an issue. Check the messages above.
    pause
)
