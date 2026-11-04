# desk-pet · 技术选型

## 结论

**Tauri 2（Rust 后端）+ 原生 TS + Canvas 2D / SVG 前端。**语音全部在 Rust 侧做，前端只负责画和交互。

## 为什么不是别的

| 方案 | 空闲内存 | 透明置顶穿透 | 打包体积 | 结论 |
|---|---|---|---|---|
| Electron | 150~250MB | 好 | 80MB+ | 太重，违背「高性能常驻」 |
| Tauri 2 | 40~80MB | 好（WebView2 透明 + `set_ignore_cursor_events`） | 5~15MB（不含模型） | **选它**；前端就是熟悉的 HTML/JS |
| C# WPF / WinUI | 50~90MB | 好 | 中 | 也行，但语音生态要自己拼 |
| Flutter Desktop | 60~120MB | 透明窗口要插件，坑多 | 中 | 熟悉但窗口能力不成熟 |
| Python + PySide | 80MB+ | 可以 | 打包大、启动慢 | 不适合常驻 |

## 模块划分

```
src/                 前端（WebView2）
  pet/renderer.ts    Canvas 绘制：身体形状 + 眼睛 + 嘴，参数化
  pet/fsm.ts         表情状态机（idle/happy/dizzy/listen/talk/sleep…）
  pet/interact.ts    点击、连点、拖拽、鼠标跟随
  ui/settings.html   设置面板
src-tauri/           Rust
  window.rs          透明/置顶/穿透/工作-陪玩模式切换
  audio/record.rs    cpal 录音
  audio/play.rs      rodio 播放 + 音量包络回传前端驱动嘴型
  audio/voicefx.rs   变声（升调/机器人音），给「学我说话」
  asr.rs             语音识别
  tts/               TTS 引擎抽象：edge / sherpa / sapi
  llm.rs             OpenAI 兼容流式客户端（reqwest + SSE）
  safety.rs          儿童模式过滤 + 时长控制
config.json          颜色、大小、形状、声线、LLM 配置（Key 用 Windows DPAPI 加密存）
scripts/*.json       离线台词剧本
```

## 语音选型

- **TTS（三档可切）**
  - 在线默认：**Edge TTS**（免费、中文声线多）。声线映射示例：可爱女孩 `zh-CN-XiaoyiNeural`，小男孩 `zh-CN-YunxiaNeural`，温柔姐姐 `zh-CN-XiaoxiaoNeural`，成熟男声 `zh-CN-YunjianNeural`；音调 / 语速用 SSML 调。非官方接口，可能失效，所以必须有离线兜底。
  - 离线：**sherpa-onnx**（Rust 有绑定）+ 中文多说话人模型（如 Kokoro / MeloTTS 中文），模型 100~300MB，首次使用再下载。
  - 最低保底：Windows 自带 SAPI（慧慧 / 康康），零依赖但声音生硬。
- **ASR**：sherpa-onnx + SenseVoice-Small 或 Paraformer 中文模型，离线、CPU 实时；搭配 Silero VAD 截掉静音。儿童发音识别率不会高，产品上不依赖它。
- **变声**：录音做简单 pitch shift（升 4~7 个半音就是「汤姆猫」声），纯 DSP，不用模型。

## 性能红线

- 空闲 CPU < 1%：idle 状态降到 15fps，眨眼用定时器触发，窗口被遮挡/最小化时停渲染。
- 内存 < 100MB（不含加载的 ASR/TTS 模型）；模型按需懒加载，10 分钟没用就卸载。
- 首次反应 < 300ms：点击后的表情变化纯前端完成，不经过 Rust。
- 大模型流式：按标点切句，第一句出来就送 TTS，边说边生成。

## 选型三问

- 够用吗：一个窗口 + 一个画布 + 一条语音链路，够。
- 熟悉吗：前端是熟悉的 HTML/JS；Rust 是新东西，但用量集中在窗口和音频胶水层，AI 辅助写可控。若 Rust 卡太久，退路是 C# WPF。
- 可维护吗：形象全参数化、台词全 JSON，改样式不改代码。

## 开发顺序

1. Tauri 透明置顶窗口 + Canvas 画出机器人 + 眨眼（半天验证性能红线）。
2. 状态机 + 交互。
3. 录音 + 变声回放（学我说话）。
4. TTS 三档。
5. ASR + LLM + 安全层。
