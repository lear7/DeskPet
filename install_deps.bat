@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

echo =============================================
echo   Desk Pet · 安装依赖 / 工具链
echo =============================================
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\ensure_toolchain.ps1" -WithNpm -AllowInstallNode
if errorlevel 1 (
    echo.
    echo [ERROR] 工具链安装失败
    pause
    exit /b 1
)

echo.
echo 依赖安装完成。下一步：
echo   开发运行： start.bat
echo   打包 exe ： build_exe.bat
echo.
pause
exit /b 0
