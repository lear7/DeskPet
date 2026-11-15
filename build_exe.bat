@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

echo =============================================
echo   Desk Pet · 构建 exe
echo =============================================
echo.

set "W64=%USERPROFILE%\.w64devkit\w64devkit\bin"
if exist "%W64%" set "PATH=%W64%;%USERPROFILE%\.cargo\bin;%PATH%"
if exist "%USERPROFILE%\.cargo\bin" set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"

where node >nul 2>&1
if errorlevel 1 (
    echo [ERROR] 未找到 Node.js，请安装 Node 18+
    echo [HINT] 或先运行 install_deps.bat
    pause
    exit /b 1
)
echo Using Node:
node -v
echo.

where rustc >nul 2>&1
if errorlevel 1 (
    echo [ERROR] 未找到 Rust / rustc
    echo [HINT] 安装：https://rustup.rs/
    pause
    exit /b 1
)
echo Using Rust:
rustc --version
echo.

if not exist "%W64%\gcc.exe" (
    echo [WARN] 未检测到 w64devkit gcc。若当前是 windows-gnu 工具链，编译可能失败。
    echo [HINT] 期望路径：%W64%
    echo.
)

cd /d "%~dp0app"
if not exist package.json (
    echo [ERROR] Missing app\package.json
    pause
    exit /b 1
)

if not exist node_modules (
    echo Installing npm dependencies...
    call npm install
    if errorlevel 1 (
        echo [ERROR] npm install failed
        pause
        exit /b 1
    )
)

call :stop_running_instances

echo Building release ^(tauri build^)...
echo 首次编译可能要几分钟，请耐心等待...
echo.
call npm run tauri build
if errorlevel 1 (
    echo [ERROR] Build failed.
    pause
    exit /b 1
)

set "BUILT_EXE=%CD%\src-tauri\target\release\desk-pet.exe"
if not exist "%BUILT_EXE%" (
    echo [ERROR] 未找到产物：%BUILT_EXE%
    pause
    exit /b 1
)

if not exist "%~dp0dist" mkdir "%~dp0dist"
copy /Y "%BUILT_EXE%" "%~dp0dist\Desk Pet.exe" >nul
if errorlevel 1 (
    echo [WARN] 复制到 dist 失败，仍可使用源路径运行。
) else (
    echo Copied: "%~dp0dist\Desk Pet.exe"
)

set "ICON_FILE=%CD%\src-tauri\icons\icon.ico"
if not exist "%ICON_FILE%" set "ICON_FILE=%BUILT_EXE%"

set "SHORTCUT_TARGET=%BUILT_EXE%"
if exist "%~dp0dist\Desk Pet.exe" set "SHORTCUT_TARGET=%~dp0dist\Desk Pet.exe"

echo Creating desktop shortcut...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\create_desktop_shortcut.ps1" -TargetExe "%SHORTCUT_TARGET%" -IconFile "%ICON_FILE%"
if errorlevel 1 (
    echo [WARN] Failed to create desktop shortcut.
) else (
    echo Desktop shortcut ready.
)

echo.
echo Build complete: "%BUILT_EXE%"
echo Starting Desk Pet...
start "" "%BUILT_EXE%"
echo Started. 托盘图标左键切换陪玩/工作模式。
pause
exit /b 0

:stop_running_instances
echo Stopping running Desk Pet instances...
set FOUND=0
taskkill /F /IM "desk-pet.exe" >nul 2>&1
if not errorlevel 1 set FOUND=1
taskkill /F /IM "Desk Pet.exe" >nul 2>&1
if not errorlevel 1 set FOUND=1
if "!FOUND!"=="1" (
    echo Running instances stopped.
    ping -n 2 127.0.0.1 >nul
) else (
    echo No running Desk Pet process found.
)
exit /b 0
