@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

echo =============================================
echo   Desk Pet · 构建 exe
echo =============================================
echo.

for /f %%i in ('powershell -NoProfile -Command "[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()"') do set "T_ALL=%%i"

echo 检查 / 补齐工具链...
for /f %%i in ('powershell -NoProfile -Command "[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()"') do set "T0=%%i"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\ensure_toolchain.ps1" -WithNpm -SkipLinkTest
if errorlevel 1 (
    echo [ERROR] 工具链未就绪。也可手动运行 install_deps.bat
    pause
    exit /b 1
)
for /f %%i in ('powershell -NoProfile -Command "[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()"') do set "T1=%%i"
set /a "SEC_TOOL=!T1!-!T0!"
echo 工具链检查耗时: !SEC_TOOL!s
echo.

set "W64=%USERPROFILE%\.w64devkit\w64devkit\bin"
if exist "%W64%" set "PATH=%W64%;%USERPROFILE%\.cargo\bin;%PATH%"
if exist "%USERPROFILE%\.cargo\bin" set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"

echo Using Node:
node -v
echo Using Rust:
rustc --version
echo.

cd /d "%~dp0app"
if not exist package.json (
    echo [ERROR] Missing app\package.json
    pause
    exit /b 1
)

call :stop_running_instances

rem 本仓库交付路径是裸 exe（复制到 dist\），不需要 MSI/NSIS。
rem 跳过 bundler，避免 GitHub 下载 WiX 失败导致整次构建报错。
echo Building release ^(tauri build --no-bundle^)...
echo 提示：首次 / 改过 Cargo profile 会较慢；之后增量编译会快很多。
echo.

for /f %%i in ('powershell -NoProfile -Command "[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()"') do set "T2=%%i"
call npm run tauri -- build --no-bundle
if errorlevel 1 (
    echo [ERROR] Build failed.
    pause
    exit /b 1
)
for /f %%i in ('powershell -NoProfile -Command "[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()"') do set "T3=%%i"
set /a "SEC_BUILD=!T3!-!T2!"
echo.
echo 编译耗时: !SEC_BUILD!s

set "BUILT_EXE=%CD%\src-tauri\target\release\desk-pet.exe"
if not exist "%BUILT_EXE%" (
    echo [ERROR] 未找到产物：%BUILT_EXE%
    pause
    exit /b 1
)

if not exist "%~dp0dist" mkdir "%~dp0dist"
copy /Y "%BUILT_EXE%" "%~dp0dist\Desk Pet.exe" >nul
if errorlevel 1 (
    echo [ERROR] 无法更新 dist 中的桌宠。请从托盘退出旧版后重试。
    exit /b 1
) else (
    echo Copied: "%~dp0dist\Desk Pet.exe"
)

rem WebView2Loader.dll 必须和 exe 同目录，否则桌面快捷方式会报「找不到 WebView2Loader.dll」
set "WV2_DLL=%CD%\src-tauri\target\release\WebView2Loader.dll"
if exist "%WV2_DLL%" (
    copy /Y "%WV2_DLL%" "%~dp0dist\WebView2Loader.dll" >nul
    echo Copied: "%~dp0dist\WebView2Loader.dll"
) else (
    echo [WARN] 未找到 WebView2Loader.dll，dist 里的 exe 可能无法单独运行。
)

rem gnu 工具链下可能还需要这些运行库（有就一并拷）
for %%F in (desk_pet_lib.dll libgcc_s_seh-1.dll libstdc++-6.dll libwinpthread-1.dll) do (
    if exist "%CD%\src-tauri\target\release\%%F" (
        copy /Y "%CD%\src-tauri\target\release\%%F" "%~dp0dist\%%F" >nul
    )
)

set "ICON_FILE=%CD%\src-tauri\icons\icon.ico"
if not exist "%ICON_FILE%" set "ICON_FILE=%BUILT_EXE%"

rem 快捷方式与构建完成后的启动使用同一个目标。
set "SHORTCUT_TARGET=%BUILT_EXE%"
if exist "%~dp0dist\Desk Pet.exe" if exist "%~dp0dist\WebView2Loader.dll" (
    set "SHORTCUT_TARGET=%~dp0dist\Desk Pet.exe"
)

echo Creating desktop shortcut...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\create_desktop_shortcut.ps1" -TargetExe "%SHORTCUT_TARGET%" -IconFile "%ICON_FILE%"
if errorlevel 1 (
    echo [WARN] Failed to create desktop shortcut.
) else (
    echo Desktop shortcut ready.
)

for /f %%i in ('powershell -NoProfile -Command "[DateTimeOffset]::UtcNow.ToUnixTimeSeconds()"') do set "T4=%%i"
set /a "SEC_ALL=!T4!-!T_ALL!"
echo.
echo Build complete: "%BUILT_EXE%"
echo 总耗时: !SEC_ALL!s ^(工具链 !SEC_TOOL!s + 编译 !SEC_BUILD!s^)
echo Starting Desk Pet...
start "" "%SHORTCUT_TARGET%"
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
