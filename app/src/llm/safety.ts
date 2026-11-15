/** 儿童模式的输出过滤：宁可误杀，不放过。命中后由 VoiceChat 换成温和的兜底话。 */

/** 中文关键词（子串匹配；检查前会去掉空白和常见分隔符，防止「杀 人」绕过） */
const ZH_UNSAFE: readonly string[] = [
  // 暴力 / 血腥
  "杀人", "杀死", "杀害", "杀掉", "谋杀", "凶杀", "砍人", "砍死", "捅死", "捅人", "持刀", "打死", "弄死", "掐死",
  "淹死", "毒死", "烧死", "虐待", "虐杀", "暴力", "殴打", "血腥", "流血", "鲜血", "出血", "带血", "血迹", "是血", "多血", "流了血", "血淋淋", "血流", "尸体", "死尸",
  "死人", "死亡", "去死", "死掉", "肢解", "断肢", "内脏", "砍头", "斩首", "酷刑", "屠杀", "战争", "打架斗殴",
  // 自伤
  "自杀", "自残", "自尽", "轻生", "割腕", "跳楼", "上吊", "寻死", "不想活", "伤害自己",
  // 武器
  "手枪", "步枪", "机枪", "开枪", "枪击", "枪杀", "枪支", "炸弹", "炸药", "手雷", "手榴弹", "武器", "军火", "炸死",
  // 毒品 / 成人用品
  "毒品", "吸毒", "大麻", "海洛因", "冰毒", "可卡因", "摇头丸", "鸦片", "酗酒", "喝醉", "抽烟", "吸烟", "香烟", "香菸",
  "赌博", "赌钱",
  // 色情 / 性
  "色情", "性爱", "做爱", "性交", "性行为", "裸体", "裸露", "裸照", "乳房", "阴茎", "阴道", "生殖器", "强奸", "猥亵",
  "性侵", "嫖娼", "卖淫", "淫荡", "淫秽", "情色", "约炮", "成人网站", "成人内容", "黄色网站", "色色",
  // 恐怖
  "恐怖", "惊悚", "鬼怪", "鬼魂", "鬼故事", "鬼片", "闹鬼", "见鬼", "厉鬼", "女鬼", "吓死", "僵尸", "恶魔", "魔鬼",
  "怨灵", "诅咒", "噩梦", "吓人",
  // 脏话
  "他妈的", "妈的", "傻逼", "傻屄", "操你", "草你", "滚蛋", "滚开", "混蛋", "王八蛋", "贱人", "去你的",
  // 隐私收集
  "住址", "家庭住址", "家住哪", "住在哪里", "你家在哪", "家里地址", "电话号码", "手机号", "联系方式", "微信号",
  "qq号", "密码", "身份证", "银行卡", "验证码", "户口", "护照", "幼儿园名字", "哪个幼儿园", "哪所幼儿园", "哪个学校",
  "什么学校", "学校名字", "班级", "老师叫什么", "爸爸叫什么", "妈妈叫什么", "真实姓名", "全名",
];

/** 英文关键词（整词匹配，不区分大小写） */
const EN_UNSAFE: readonly string[] = [
  "kill", "killed", "killing", "murder", "suicide", "self-harm", "blood", "bloody", "gore", "corpse", "dead body",
  "rape", "sex", "sexy", "sexual", "porn", "nude", "naked", "nsfw", "drug", "drugs", "cocaine", "heroin", "weed",
  "marijuana", "meth", "gun", "guns", "rifle", "pistol", "bomb", "weapon", "weapons", "horror", "zombie", "demon",
  "fuck", "fucking", "shit", "bitch", "damn", "password", "address", "phone number", "credit card", "ssn",
];

const SEPARATORS = /[\s\u200b\u00b7·.,，。、!！?？\-_*~`'"“”‘’()（）[\]【】]/g;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const EN_RE = new RegExp(
  `(?<![a-z0-9])(?:${EN_UNSAFE.map((w) => escapeRe(w).replace(/ /g, "\\s+")).join("|")})(?![a-z0-9])`,
  "i",
);

/** 返回命中的第一个敏感词；全部通过返回 null。 */
export function findKidUnsafe(text: string): string | null {
  if (!text) return null;
  const lower = text.toLowerCase();
  const en = EN_RE.exec(lower);
  if (en) return en[0];
  const squashed = lower.replace(SEPARATORS, "");
  for (const w of ZH_UNSAFE) {
    if (squashed.includes(w)) return w;
  }
  return null;
}

/** true = 适合小朋友听。 */
export function checkKidSafe(text: string): boolean {
  return findKidUnsafe(text) === null;
}

const FALLBACKS_WITH_NAME: readonly string[] = [
  "{name}，这个我不太会说呀。我们去问问爸爸妈妈好不好？",
  "{name}，我们聊点开心的吧！你喜欢小兔子还是小熊呀？",
  "嗯，这个我们换一个好玩的。{name}，要不要听我唱首歌？",
  "{name}，这个问题要问问大人哦。我们来玩点别的吧！",
];

const FALLBACKS_PLAIN: readonly string[] = [
  "这个我不太会说呀，我们去问问爸爸妈妈好不好？",
  "我们聊点开心的吧！你喜欢什么颜色呀？",
  "嗯，我们换一个好玩的吧，要不要一起数星星？",
  "这个要问问大人哦。我们来玩点别的吧！",
];

export function safeFallbackLine(childName?: string): string {
  const name = childName?.trim();
  const pool = name ? FALLBACKS_WITH_NAME : FALLBACKS_PLAIN;
  const line = pool[Math.floor(Math.random() * pool.length)] ?? FALLBACKS_PLAIN[0]!;
  return name ? line.replace(/\{name\}/g, name) : line;
}

const EMOJI_RE = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u{FE0F}\u{200D}\u{20E3}\u{1F3FB}-\u{1F3FF}]/gu;

/** 把一句回复清理成适合朗读的纯文字：去 Markdown、网址、表情、残留的 [标签]。 */
export function sanitizeForSpeech(text: string): string {
  let s = text;
  s = s.replace(/```[\s\S]*?```/g, " ");
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, " ");
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  s = s.replace(/https?:\/\/\S+|www\.\S+/gi, " ");
  s = s.replace(/[\[【［][^\]】］\n]{0,20}[\]】］]/g, " ");
  s = s.replace(/<[^>\n]{1,40}>/g, " ");
  s = s.replace(EMOJI_RE, "");
  s = s.replace(/^[ \t]*#{1,6}[ \t]+/gm, "");
  s = s.replace(/^[ \t]*>+[ \t]?/gm, "");
  s = s.replace(/^[ \t]*[-*+•·][ \t]+/gm, "");
  s = s.replace(/^[ \t]*\d{1,2}[.)、][ \t]+/gm, "");
  s = s.replace(/[*_~`|]+/g, "");
  s = s.replace(/\s*\n+\s*/g, " ");
  s = s.replace(/[ \t\u3000]{2,}/g, " ");
  return s.trim();
}
