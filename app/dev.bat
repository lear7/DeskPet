@echo off
set PATH=C:\Users\Lear\.w64devkit\w64devkit\bin;C:\Users\Lear\.cargo\bin;%PATH%
cd /d "%~dp0"
npm run tauri dev
