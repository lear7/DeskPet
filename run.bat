@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

set "EXE=%~dp0app\src-tauri\target\release\desk-pet.exe"
set "DIST=%~dp0dist\Desk Pet.exe"

if exist "%DIST%" (
    start "" "%DIST%"
    exit /b 0
)

if exist "%EXE%" (
    start "" "%EXE%"
    exit /b 0
)

echo [ERROR] 还没有编译好的 exe。
echo 请先运行 build_exe.bat，或用 start.bat 开发模式启动。
pause
exit /b 1
