@echo off
title Riko launcher
cd /d "%~dp0"

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js / npm not found on PATH. Install Node 22 LTS, then re-run.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing dependencies ^(first run only^)...
  call npm install
)

REM Free port 3000 if a previous dev server is still holding it.
for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":3000" ^| findstr LISTENING') do taskkill /F /PID %%p >nul 2>nul

REM Start the dev server MINIMIZED, logging to dev-server.log. Running it
REM minimized + file-logged avoids the Windows console QuickEdit "freeze on
REM click" problem and lets the log be read for status.
del /q dev-server.log >nul 2>nul
start "Riko dev server" /min cmd /c "npm run dev > dev-server.log 2>&1"

echo.
echo Dev server starting (minimized). It will be at http://localhost:3000
echo Status is written to dev-server.log in this folder.
echo You can close THIS window; leave the minimized "Riko dev server" running.
timeout /t 4 >nul
