@echo off
setlocal

set "APP_DIR=C:\Users\vaici\OneDrive\Stalinis kompiuteris\auto-bot\badword-bot"
cd /d "%APP_DIR%" || exit /b 1

where pm2 >nul 2>nul
if errorlevel 1 (
  echo [start-bot] PM2 not found in PATH. Starting directly with Node...
  node index.js
  exit /b %errorlevel%
)

echo [start-bot] Resurrecting PM2 processes...
pm2 resurrect
if errorlevel 1 (
  echo [start-bot] Resurrect failed or no dump found. Starting badword-bot...
  pm2 start index.js --name badword-bot --time
  pm2 save
)

pm2 status
endlocal
