@echo off
setlocal
title TalentChain AI 2026 - Launcher
set "TC_RUN_AI=real"
set "TC_RUN_MODE=Core"
if /I "%~1"=="Demo" (
    set "TC_RUN_AI=demo"
) else if not "%~1"=="" (
    set "TC_RUN_MODE=%~1"
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\interview.ps1" start -Mode "%TC_RUN_MODE%" -AI "%TC_RUN_AI%"
if errorlevel 1 (
    echo.
    echo [ERROR] Startup encountered an issue. Check the messages above.
    pause
)
endlocal
