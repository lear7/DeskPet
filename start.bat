@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
title Desk Pet

echo =============================================
echo   Desk Pet · 开发启动
echo =============================================
echo.

cd /d "%~dp0"

echo 检查 / 补齐工具链...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\ensure_toolchain.ps1" -WithNpm -SkipLinkTest
if errorlevel 1 (
    echo [ERROR] 工具链未就绪。也可手动运行 install_deps.bat
    pause
    exit /b 1
)
echo.

set "W64=%USERPROFILE%\.w64devkit\w64devkit\bin"
if exist "%W64%" set "PATH=%W64%;%USERPROFILE%\.cargo\bin;%PATH%"
if exist "%USERPROFILE%\.cargo\bin" set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"

cd /d "%~dp0app"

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
