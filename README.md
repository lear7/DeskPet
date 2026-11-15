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
| `build_exe.bat` | Release 打包，复制到 `dist\Desk Pet.exe`，写桌面快捷方式并启动 |
| `run.bat` | 直接运行已构建的 exe（优先 `dist\`） |

图标源文件：`assets\desk-pet.png`（可用 `npx tauri icon ../assets/desk-pet.png` 在 `app` 目录重新生成全套图标）。

## 用法

- 启动后默认**陪玩模式**：点它会笑，连点会晕，拖可搬家
- 托盘：**左键**切换陪玩 / 工作；**右键**开设置或退出
- 工作模式：缩到右下角并鼠标穿透，不挡操作
- 陪玩：「听」打开学说话监听；「聊」念离线台词
- 右键宠物 → 设置：先选主题，外观 / 互动选项默认收起

## 开发（手动）

```bat
cd app
npm install
..\start.bat
```

产物路径：`app\src-tauri\target\release\desk-pet.exe`

## 项目文档

- `vision.md` · `features.md` · `tech-stack.md` · `market.md`
