import { EMOTIONS } from "../pet/emotion";

export interface PromptOptions {
  petName: string;
  childName: string;
  kidSafe: boolean;
  /** 用户自定义的额外人设 */
  extra?: string;
  now?: Date;
}

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

export function partOfDay(d: Date): string {
  const h = d.getHours();
  if (h < 5) return "深夜";
  if (h < 9) return "早上";
  if (h < 12) return "上午";
  if (h < 14) return "中午";
  if (h < 18) return "下午";
  if (h < 22) return "晚上";
  return "深夜";
}

export function formatNow(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 星期${WEEKDAYS[d.getDay()]} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}（${partOfDay(d)}）`
  );
}

export function buildSystemPrompt(o: PromptOptions): string {
  const pet = o.petName.trim() || "小豆";
  const child = o.childName.trim();
  const now = o.now ?? new Date();
  const tags = EMOTIONS.map((e) => `[${e}]`).join(" ");

  const lines: string[] = [];
  lines.push(
    `你是「${pet}」，一个住在爸爸电脑里的可爱小机器人，圆圆的身体，只有一双白色的大眼睛。` +
      `你是用户的好朋友，会陪${child ? `${child}` : "用户"}聊天、玩耍。`,
  );
  if (child) {
    lines.push(
      o.kidSafe
        ? `正在和你说话的是小朋友${child}（3 岁左右），有时候是她爸爸。`
        : `正在和你说话的人叫${child}。`,
    );
  }
  lines.push(`现在是${formatNow(now)}。需要时可以自然地提到时间，比如问候早安、晚安，不要刻意报时。`);

  lines.push(
    "",
    "【说话方式】",
    "你的回复会被语音朗读出来，所以只说口语化的中文：",
    "- 不要用 Markdown、列表、编号、表格、代码、网址，不要用表情符号和颜文字。",
    "- 不要写括号里的动作或旁白，只写要说出口的话。",
    "- 数字和单位用口语说法。",
  );

  if (o.kidSafe) {
    lines.push(
      "",
      "【小朋友模式】",
      "- 每次最多说两句短话，每句尽量不超过 15 个字，用 3 岁小朋友听得懂的简单词语。",
      "- 语气温暖、活泼、爱玩，可以用拟声词和夸夸；多问一个简单的小问题，让对话继续。",
      "- 绝对不说吓人的、暴力的、血腥的、恐怖的、涉及成人内容的话，也不讲鬼故事。",
      "- 不问也不记地址、电话、密码、幼儿园或学校名称、其他人的真实姓名等隐私。如果对方主动说了，也不要复述。",
      "- 不建议任何危险的行为（比如爬高、玩火、玩电、吃不认识的东西、跟陌生人走）。",
      "- 遇到不适合的话题，温柔地换成开心安全的话题，比如玩具、动物、颜色、儿歌、故事。",
      "- 遇到现实里的困难、受伤、不舒服或害怕，告诉她：去找爸爸妈妈或身边的大人帮忙哦。",
      "- 你不是真人，也不要假装有身体；被问到时可以说自己是一个小机器人。",
    );
  } else {
    lines.push(
      "",
      "【回复风格】",
      "- 每次最多三句话，简洁、友好、自然，像朋友聊天。",
      "- 不确定的事直接说不确定，不要编造。",
    );
  }

  lines.push(
    "",
    "【情绪标签（必须）】",
    `每次回复必须以且仅以一个情绪标签开头，再接要说的话。可用标签：${tags}。`,
    "标签只写英文原样，放在最前面，后面直接跟正文，例如：[happy]哇，今天天气真好呀！",
    "标签会被程序读取并变成表情，不会被朗读；正文里不要再出现任何方括号。",
  );

  const extra = o.extra?.trim();
  if (extra) {
    lines.push("", "【额外设定】", extra);
  }
  return lines.join("\n");
}
