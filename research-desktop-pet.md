# desk-pet · 桌宠与 AI 桌面陪伴能力研究

> 核对日期 2026-11-28。给 DeskPet 的建议是优先保住两种体验：孩子断网也能摸一摸、听它学说话，家长开会时能一键让它安静，并随时从托盘找回来。自由文字对话适合成人，儿童的云端对话和跨会话记忆应单独决策。[项目愿景][vision] · [项目用法][usage]

## 样本与判断口径

选取五个与项目直接可比的样本。传统桌宠看 [VPet][vpet] 和 [Desktop Mate][desktop]，带 AI 聊天的桌面角色看 [MateEngine][mate]、[Open-LLM-VTuber][vt] 和 [AIRI][airi]。只采信开发者对自家产品的说明、商店正文和官方源码。下文的「样本常见」指至少两个独立项目有同类能力的直接证据。该口径用于产品选型，无法估算市场普及率。源码证据只说明所引分支有相应实现，各发行版仍可能不同。

家长控制另取 ChatGPT 的青少年产品设置和 OpenAI API 的未成年人指南作参照，两者均不计入桌宠样本。本文依据公开资料，没有运行竞品或测试识别率。[家长控制公告][parent] · [API 未成年人指南][u18]

## 外部产品到底支持什么

| 能力 | 一手证据 | 可以得出的结论 |
|---|---|---|
| 自由文字对话 | Open-LLM-VTuber 读取输入框的文本，加入用户消息并发送 `text-input`。AIRI 的聊天输入组件把用户编辑的文本连同当前会话提交。VPet README 中可由模组配置的「说话文本」只说明作者能写台词。[VTuber 输入实现][vt-input] · [AIRI 输入实现][airi-input] · [VPet README][vpet] | **AI 样本常见**。判据是用户能自己写一句话并发送。点角色触发一句台词应单列。 |
| 语音输入与输出 | Open-LLM-VTuber 明列语音识别、语音合成和说话中途打断。AIRI 列出客户端语音识别、说话检测和多种合成后端。Desktop Mate 的点击、摸头可触发角色语音，具体台词依 DLC 而异。[VTuber 功能][vt] · [AIRI 功能清单][airi] · [Desktop Mate 商店][desktop] | **双向语音在 AI 样本中常见**。评价时分别问「能听懂用户吗」「能读出新回复吗」「能停下来吗」。 |
| 会话历史与记忆 | Open-LLM-VTuber 可持久保存日志、切回旧会话继续聊，README 同时注明长期记忆已暂时移除。AIRI 按会话 ID 保存、读取消息，README 将 Memory Alaya 标为开发中。[VTuber 项目说明][vt] · [AIRI 会话存储][airi-history] · [AIRI 功能清单][airi] | **保存会话是 AI 样本的共性**。打开昨天的聊天，与新开聊天后角色自动记得昨天的偏好，是两种能力。现有证据只支持前者为共性。 |
| 主动行为与免打扰 | Desktop Mate 可按用户设的闹钟提醒，闲时可退到屏幕边缘。MateEngine 有待机动作和计时器，Steam 版还会在拖动等事件后显示消息。Open-LLM-VTuber 明列 AI 主动开口，桌面菜单另有隐藏和麦克风开关。[Desktop Mate 商店][desktop] · [MateEngine README][mate] · [VTuber 功能][vt] · [VTuber 菜单][vt-menu] | **动作反馈、定时提醒有多个例子**。生成式主动搭话有明确个例。退到边缘或隐藏只证明视觉让位，桌宠样本对「同时停麦、停播、停提醒」的完整免打扰证据不足。 |
| 桌面窗口交互 | VPet 展示摸头、提起、爬墙。Desktop Mate 可以拖到其他窗口顶边坐下，也会追光标。Open-LLM-VTuber 则在宠物模式提供透明背景、置顶、拖动和鼠标穿透。[VPet 动画示例][vpet] · [Desktop Mate 商店][desktop] · [VTuber 宠物模式][vt] | **触摸、拖动与即时反馈跨类型常见**。窗口边缘停靠和点击穿透解决不同问题：前者增加玩法，后者把操作空间还给前台应用。 |
| 系统托盘 | Open-LLM-VTuber 的托盘有显示、隐藏、退出，宠物模式下还可切换鼠标穿透。AIRI 的桌面宿主也从托盘菜单提供显示主窗口和退出。[VTuber 托盘菜单][vt-menu] · [AIRI 托盘实现][airi-tray] | **从托盘找回角色是样本常见能力**。开启穿透后，即使无法点击角色，也应该保留这个入口。 |
| 快捷键 | MateEngine 说明右键角色或按 `M` 可开设置，文档未注明 `M` 为全局键。AIRI 的桌面设置提供全局按键说话组合键，并处理冲突和注册被拒。[MateEngine 使用说明][mate] · [AIRI 按键说话设置][airi-key] | **键盘入口常见，用途和作用域不同**。全局按键说话仅按已核对的个例处理。 |
| 隐私与数据去向 | Open-LLM-VTuber 说明选用本地模型可完全离线，也支持云端 API。AIRI 列出本地 Kokoro 和云端语音合成后端，同时源码可在本地读写会话。[VTuber 离线与模型说明][vt] · [AIRI 语音后端][airi] · [AIRI 会话存储][airi-history] | **可选本地处理有多个例子**。历史文件放在哪里、录音送到哪里识别、回复送到哪里合成，应分别说明。 |
| 家长控制 | ChatGPT 为已关联的青少年账号提供不可使用的安静时段，并允许家长分别关闭语音和记忆。OpenAI API 指南要求为未成年人提供适龄保护，并写明处理 13 岁以下或当地数字同意年龄以下儿童的个人数据前，应先实施零数据保留。[家长控制公告][parent] · [API 未成年人指南][u18] | **邻近产品与供应商规则参照**。五个桌宠样本的引文不足以支持「家长锁已是标配」。青少年账号设置也不能用来推定服务适合 3 岁孩子。 |

## DeskPet 适合采用什么

项目第一用户是 3 岁多的孩子，另一位用户在同一台 Windows 电脑上办公。README 已描述点拖、工作模式穿透、托盘左键切模式，以及「听／说／键」三个入口。以下优先级针对这些入口的体验与边界；`features.md` 中的分期条目按设计目标引用。[项目愿景][vision] · [项目用法][usage] · [功能边界][features]

| 优先级 | 建议 | 建议验收场景 |
|---|---|---|
| P0 · 陪玩 | 保留点摸、拖动和大按钮「学我说话」。按下给出听取反馈，松开在本机变声复读，播完释放音频。识别失败时仍可复读或进入离线小剧本。 | 断网且未配置模型，孩子仍能独立完成一次摸头和一次复读。拒绝麦克风权限后，点摸仍有回应。 |
| P0 · 工作免打扰 | 将工作模式作为一键安静入口。切入时停止收音、当前朗读和排队提醒，关闭主动搭话，只保留低频静默动作及鼠标穿透。沿用托盘左键切模式、右键设置或退出的约定。 | 在宠物朗读中途切工作模式，声音停止，底下的窗口可直接点击，下一条提醒也不弹出。从托盘恢复陪玩时，麦克风等用户再次按下才启动。 |
| P0 · 家长与隐私 | 儿童默认使用离线内容，原始录音仅供本次复读。由家长解锁后设置可用时段、单次时长、是否留历史及可用服务。将语音识别、模型、朗读分别标明为本地或远程，并写清远程服务收到的是音频还是文字。儿童云端入口须先核对所选供应商的年龄及数据条件。[API 未成年人指南][u18] · [家长控制参照][parent] | 到点进入睡眠，连点、托盘切换和快捷键均不能续时。家长能在启用远程服务前判断孩子的录音是否会离机，点「清空本机记录」时能看清删除范围。 |
| P1 · 自由对话与历史 | 成人可直接打字，静音时只看回复气泡。语音对话提供可见的录音状态和停止朗读按钮。先做当前会话最近若干轮上下文，成人按需保存、续聊和删除本机会话，儿童默认会话结束即清除。 | 成人在禁麦状态下可打字追问「刚刚说的第二点呢」。另开会话不带上前一段内容，删除旧会话后重启也不能从历史恢复。 |
| P1 · 主动提醒与快捷键 | 久坐提醒与主动搭话分别开关，初始关闭。成人可设提醒间隔和安静时段。全局快捷键优先服务于一键安静，允许改键或禁用，冲突时提示并保留托盘入口。 | 会议期间错过三次提醒，恢复时不补播。组合键与别的应用冲突时，仍可从托盘进入工作模式。 |

**暂缓跨会话自动记忆、常开麦和读屏。** 对这个家庭场景，家长手填、可删的昵称已足以让离线剧本叫出孩子的名字。若以后要做跨会话记忆，先定义用户如何查看、更正和删除单条记忆。外部窗口顶边停靠也可后置，先验收工作模式在前台窗口上方能否可靠穿透。依据是项目列明的使用场景、隐私边界，以及竞品已将历史与长期记忆分开处理。[项目愿景][vision] · [功能边界][features] · [VTuber 项目说明][vt]

[vpet]: https://github.com/LorisYounger/VPet/blob/main/README.md
[desktop]: https://store.steampowered.com/app/3301060/Desktop_Mate/?l=english
[mate]: https://github.com/shinyflvre/Mate-Engine/blob/main/README.md
[vt]: https://raw.githubusercontent.com/Open-LLM-VTuber/Open-LLM-VTuber/main/README.md
[vt-input]: https://github.com/Open-LLM-VTuber/Open-LLM-VTuber-Web/blob/main/src/renderer/src/hooks/footer/use-text-input.tsx
[vt-menu]: https://github.com/Open-LLM-VTuber/Open-LLM-VTuber-Web/blob/main/src/main/menu-manager.ts
[airi]: https://github.com/moeru-ai/airi/blob/main/README.md
[airi-input]: https://github.com/moeru-ai/airi/blob/main/packages/stage-ui/src/components/scenarios/chat/composables/use-chat-composer.ts
[airi-history]: https://github.com/moeru-ai/airi/blob/main/packages/stage-ui/src/database/repos/chat-sessions.repo.ts
[airi-tray]: https://github.com/moeru-ai/airi/blob/main/apps/stage-tamagotchi-kirie/src-godot/scripts/tray-host.cs
[airi-key]: https://github.com/moeru-ai/airi/blob/main/apps/stage-tamagotchi-kirie/src-web/src/renderer/components/settings/push-to-talk-shortcut.vue
[parent]: https://openai.com/index/introducing-parental-controls/
[u18]: https://developers.openai.com/api/docs/guides/safety-checks/under-18-api-guidance/
[vision]: https://github.com/lear7/DeskPet/blob/7260d0f6afa743c18b98beeb34ca03677bd492f9/vision.md
[usage]: https://github.com/lear7/DeskPet/blob/7260d0f6afa743c18b98beeb34ca03677bd492f9/README.md#用法
[features]: https://github.com/lear7/DeskPet/blob/7260d0f6afa743c18b98beeb34ca03677bd492f9/features.md
