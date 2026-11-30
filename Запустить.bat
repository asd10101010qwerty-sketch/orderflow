@echo off
chcp 65001 >nul
title OrderFlow
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto nonode
if not exist node_modules (
  echo Устанавливаю пакеты, это один раз...
  call npm install --no-audit --no-fund
)
if not exist .next\BUILD_ID (
  echo Собираю сайт, это один раз...
  call npm run build
)
start "" cmd /c "timeout /t 5 >nul & start http://localhost:3500"
call npm start
pause
exit /b
:nonode
echo Node.js not found. Install it from https://nodejs.org
pause
