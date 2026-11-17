# Desk Pet

Windows 极简语音桌宠（几何头 + 发光眼睛）。可点、可拖、可学你说话；托盘切换陪玩 / 工作模式。

## 环境要求

- Windows 10/11 + WebView2
- Node.js 18+
- Rust（`rustup`），本机常用 `windows-gnu` + [w64devkit](https://github.com/skeeto/w64devkit)（默认路径 `%USERPROFILE%\.w64devkit\w64devkit\bin`）

## 一键脚本（仓库根目录）

| 脚本 | 作用 |
|------|------|
| `install_deps.bat` | 检查 Node/Rust，执行 `npm install` |
| `start.bat` | 开发模式（`tauri dev`，热重载） |
| `build_exe.bat` | Release 打包，复制到 `dist\`（含 `WebView2Loader.dll`），写桌面快捷方式并启动 |
| `run.bat` | 直接运行已构建的 exe（优先 `dist\`） |

图标：蓝色圆角方块 + 白胶囊眼（透明底，无黑边）。源文件 `assets\desk-pet.png`，重新生成：

```bat
python scripts\gen_icon.py
cd app && npx tauri icon ../assets/desk-pet.png
```

`build_exe.bat` 打完包会把 `Desk Pet.exe` 与 `WebView2Loader.dll` 一起拷到 `dist\`，并更新桌面快捷方式。

## 用法

- 启动后默认**陪玩模式**：点它会笑，连点会晕，拖可搬家
- 托盘：**左键**切换陪玩 / 工作；**右键**开设置或退出
- 工作模式：缩到右下角并鼠标穿透，不挡操作
- 陪玩：「听」学说话；「说」大模型对话；「键」打字聊天
- 右键宠物 → 设置：主题、动作、互动音效、大模型

## 开发（手动）

```bat
cd app
npm install
..\start.bat
```

产物路径：`app\src-tauri\target\release\desk-pet.exe`

## 项目文档

- `vision.md` · `features.md` · `tech-stack.md` · `market.md`
