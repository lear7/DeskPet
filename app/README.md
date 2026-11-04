# Desk Pet

Windows 极简语音桌宠（Grok Bot 风格）。OPC 项目文档见上一级目录。

## 开发

本机默认 Rust 工具链是 `windows-gnu`，编译前需把 MinGW 放进 PATH（已写进 `dev.bat`）：

```bat
cd projects\desk-pet\app
npm install
dev.bat
```

或直接跑已编译版本：`run.bat`  
产物：`src-tauri\target\release\desk-pet.exe`（约 26MB 工作集）

需要：Node 18+、Rust（gnu + w64devkit）、Windows WebView2。

## 用法

- 启动后默认**陪玩模式**（可点、可拖、有按钮）
- 托盘图标：左键切换陪玩/工作；右键可开设置、退出
- 工作模式：缩到右下角并鼠标穿透，不挡操作
- 陪玩：点它会笑，连点会晕，拖可搬家；**按住说话**会录音变声回放；「聊聊」念离线台词

## 第 1 版范围

透明置顶窗口、表情状态机、点击/拖拽、托盘、设置（颜色/大小/形状/变声调）、学我说话。
