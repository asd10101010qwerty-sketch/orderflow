@echo off
title OrderFlow
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto nonode
set OF_OPEN=1
node server.js
pause
exit /b
:nonode
echo Node.js not found. Install it from https://nodejs.org
pause
