@echo off
chcp 65001 >nul
setlocal EnableExtensions
set "EXE=%~dp0src-tauri\target\release\desk-pet.exe"
if not exist "%EXE%" (
    echo [ERROR] 缺少 %EXE%
    echo 请先在仓库根目录运行 build_exe.bat
    pause
    exit /b 1
)
start "" "%EXE%"
