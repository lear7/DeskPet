@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
title Desk Pet

echo =============================================
echo   Desk Pet · 开发启动
echo =============================================
echo.

cd /d "%~dp0"

set "W64=%USERPROFILE%\.w64devkit\w64devkit\bin"
if exist "%W64%" set "PATH=%W64%;%USERPROFILE%\.cargo\bin;%PATH%"
if exist "%USERPROFILE%\.cargo\bin" set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] 未找到 Node.js，请先运行 install_deps.bat
    pause
    exit /b 1
)

where rustc >nul 2>&1
if errorlevel 1 (
    echo [ERROR] 未找到 Rust，请先安装 rustup
    pause
    exit /b 1
)

cd /d "%~dp0app"
if not exist node_modules (
    echo 首次运行，正在 npm install...
    call npm install
    if errorlevel 1 (
        echo [ERROR] npm install 失败
        pause
        exit /b 1
    )
)

echo 启动 tauri dev ...
echo （热重载；关掉窗口或 Ctrl+C 结束）
echo.
call npm run tauri dev
set "EC=!errorlevel!"
if not "!EC!"=="0" (
    echo.
    echo [ERROR] 启动失败，exit=!EC!
    pause
    exit /b !EC!
)
exit /b 0
