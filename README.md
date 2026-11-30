# Desk Pet

Windows 极简语音桌宠（几何头 + 发光眼睛）。可点、可拖、可学你说话；托盘切换陪玩 / 工作模式。

## 环境要求

| 组件 | 说明 |
|------|------|
| Windows 10/11 | 需已安装 [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)（Win11 一般自带） |
| Node.js 18+ | 前端与 `@tauri-apps/cli` |
| Rust（`rustup`） | **必须** `stable-x86_64-pc-windows-gnu`（本仓库不用 MSVC） |
| [w64devkit](https://github.com/skeeto/w64devkit) | gnu 链接器；默认路径 `%USERPROFILE%\.w64devkit\w64devkit\bin` |
| `libgcc_eh.a` stub | w64devkit 新版 GCC 无独立 `libgcc_eh`；安装脚本会自动补空库，否则 rustc 链接失败 |

一键安装（可重复执行，已装则跳过）：

```bat
install_deps.bat
```

内部调用 `scripts\ensure_toolchain.ps1`：检查/安装 Node（可经 winget）、Rust gnu、w64devkit、`libgcc_eh` stub，并执行 `npm install`。`build_exe.bat` / `start.bat` 也会在开始时自动调用同一脚本。

约占用磁盘：Rust ~1.6GB + w64devkit ~0.7GB + Cargo ~0.2GB。

## 一键脚本（仓库根目录）

| 脚本 | 作用 |
|------|------|
| `install_deps.bat` | 一键安装/检查工具链 + `npm install` |
| `start.bat` | 开发模式（先确保工具链，再 `tauri dev`） |
| `build_exe.bat` | Release 打包裸 exe（`--no-bundle`），复制到 `dist\`，写桌面快捷方式并启动 |
| `run.bat` | 直接运行已构建的 exe（优先 `dist\`） |

编译加速：`Cargo.toml` release 使用 `lto = "thin"` + `codegen-units = 8` + `incremental`（比原来的 fat LTO / `codegen-units = 1` 快很多）。`build_exe.bat` 会打印工具链检查、编译、总耗时。改 profile 后**第一次**会全量重编，之后增量会明显加快。

`build_exe.bat` 使用 `tauri build --no-bundle`：本仓库交付的是可执行文件拷贝，不打 MSI/NSIS，避免依赖 WiX 从 GitHub 下载（此前失败原因：`io: unexpected end of file`）。若以后需要安装包，可手动：

```bat
cd app
npm run tauri -- build --bundles msi
```

（需能完整下载 WiX 到 `%LOCALAPPDATA%\tauri\WixTools314`。）

图标：蓝色圆角方块 + 白胶囊眼（透明底，无黑边）。源文件 `assets\desk-pet.png`，重新生成：

```bat
python scripts\gen_icon.py
cd app && npx tauri icon ../assets/desk-pet.png
```

## 用法

- 启动后默认**陪玩模式**：点它会笑，连点会晕，拖可搬家
- 托盘：**左键**切换陪玩 / 工作；**右键**开设置或退出
- 工作模式：缩到右下角并鼠标穿透，不挡操作
- 陪玩时点一次「说」开始连续语音对话。看到「可以说话」就提问，停顿约 0.8 秒自动发送。等它读完，直接问下一句。点「挂断」或切到工作模式结束通话。通话外也可长按「说」只问一句。
- 只需配好聊天模型。语音对话默认开启，由 Windows 在本机听写中文并朗读回复，只有转写文字和对话上下文发给聊天供应商。若提示缺少中文语音，到 Windows 设置 → 时间和语言 → 中文语言选项安装语音组件，再重启桌宠。
- 「听」用于变声复读，「键」用于打字聊天。
- 右键宠物 → 设置：主题、动作、互动音效、大模型

## 开发（手动）

```bat
cd app
npm install
..\start.bat
```

产物路径：`app\src-tauri\target\release\desk-pet.exe`

## 项目文档

- `project-replan.md` · `research-desktop-pet.md`
- `vision.md` · `features.md` · `tech-stack.md` · `market.md`
