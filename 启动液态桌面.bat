@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "dist\index.html" (
  call npm run build
)
if not exist "dist-electron\main\index.js" (
  call npm run build:main
)
start "" "node_modules\electron\dist\electron.exe" .
