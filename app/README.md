# Desk Pet（应用目录）

完整运行 / 打包说明见仓库根目录 [`README.md`](../README.md)。

## 快速开始

在仓库根目录：

```bat
install_deps.bat
start.bat          :: 开发
build_exe.bat      :: 打 exe
run.bat            :: 跑已构建版本
```

本目录也可：

```bat
npm install
dev.bat            :: 等同 start.bat（需 PATH 含 w64devkit）
run.bat            :: 仅启动已有 release exe
```

产物：`src-tauri\target\release\desk-pet.exe`

## 需要

Node 18+、Rust（`stable-x86_64-pc-windows-gnu` + w64devkit）、Windows WebView2。

根目录 `install_deps.bat` / `scripts\ensure_toolchain.ps1` 可一键补齐；`build_exe.bat` 会自动调用。详见仓库 [`README.md`](../README.md)。
