@echo off
setlocal
title TalentChain AI 2026 - Launcher
set "TC_RUN_AI=real"
set "TC_RUN_MODE=Graph"
if /I "%~1"=="Demo" (
    set "TC_RUN_AI=demo"
) else if not "%~1"=="" (
    set "TC_RUN_MODE=%~1"
)
echo Starting TalentChain [%TC_RUN_MODE% / %TC_RUN_AI%]...
echo Please keep this window open while services are checked.
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\interview.ps1" start -Mode "%TC_RUN_MODE%" -AI "%TC_RUN_AI%"
if errorlevel 1 (
    echo.
    echo [ERROR] Startup encountered an issue. Check the messages above.
    pause
    exit /b 1
)
echo.
echo [READY] http://127.0.0.1:5173
echo Opening your browser. Closing this window will not stop the services.
start "" "http://127.0.0.1:5173"
powershell.exe -NoProfile -Command "Start-Sleep -Seconds 5"
endlocal
