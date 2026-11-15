@echo off
chcp 65001 >nul
setlocal EnableExtensions
set "PATH=%USERPROFILE%\.w64devkit\w64devkit\bin;%USERPROFILE%\.cargo\bin;%PATH%"
cd /d "%~dp0"
npm run tauri dev
