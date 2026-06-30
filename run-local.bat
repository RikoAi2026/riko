@echo off
title Riko - local dev server
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js was not found on PATH.
  echo  Install Node 22 LTS from https://nodejs.org then run this again.
  echo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo.
  echo  First run - installing dependencies. This takes a few minutes...
  echo.
  call npm install
  if errorlevel 1 (
    echo  npm install failed - see the error above.
    pause
    exit /b 1
  )
)

echo.
echo  Starting Riko on http://localhost:3000  (press Ctrl+C in this window to stop)
echo.
start "" http://localhost:3000
call npm run dev
pause
