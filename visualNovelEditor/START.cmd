@echo off
cd /d "%~dp0"
if not exist "dist\app.js" (
  echo Build the workspace first. See README.md.
  pause
  exit /b 1
)
node src/server.mjs --open %*
if errorlevel 1 pause
