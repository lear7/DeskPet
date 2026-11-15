@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

echo =============================================
echo   Desk Pet · 安装依赖
echo =============================================
echo.

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] 未找到 Node.js，请安装 Node 18+：https://nodejs.org/
    pause
    exit /b 1
)
echo Node: 
node -v
echo.

where rustc >nul 2>&1
if errorlevel 1 (
    echo [ERROR] 未找到 Rust，请安装：https://rustup.rs/
    pause
    exit /b 1
)
echo Rust:
rustc --version
echo.

set "W64=%USERPROFILE%\.w64devkit\w64devkit\bin"
if exist "%W64%\gcc.exe" (
    echo 发现 w64devkit: %W64%
) else (
    echo [WARN] 未找到 %W64%
    echo [HINT] 本机若用 windows-gnu 工具链，需把 MinGW/w64devkit 放进 PATH
)
echo.

cd /d "%~dp0app"
if not exist package.json (
    echo [ERROR] 缺少 app\package.json
    pause
    exit /b 1
)

echo 安装 npm 依赖...
call npm install
if errorlevel 1 (
    echo [ERROR] npm install 失败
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
