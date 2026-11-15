import { isEmotion, type Emotion } from "../pet/emotion.ts";

/* ---------- 流式分句 ---------- */

const HARD_STOPS = new Set(["。", "！", "？", "!", "?", "；", ";", "…", "\n"]);
const SOFT_STOPS = new Set(["，", ","]);
const CLOSERS = new Set(["”", "’", "」", "』", "）", ")", "\"", "'", "】", "]"]);
const HAS_CONTENT = /[\p{L}\p{N}]/u;

export interface ChunkerOptions {
  /** 逗号处断句所需的最小累计长度（超过才在 ，/, 处切），默认 24 */
  softLimit?: number;
}

/** 喂入增量文本，吐出完整的句子。句末标点后会多等一个字符（吸收「？！」「……」连续标点）。 */
export class SentenceChunker {
  private buf = "";
  private readonly softLimit: number;

  constructor(options: ChunkerOptions = {}) {
    this.softLimit = options.softLimit ?? 24;
  }

  push(delta: string): string[] {
    this.buf += delta;
    return this.drain(false);
  }

  /** 流结束：把剩下的全部吐出。 */
  flush(): string[] {
    return this.drain(true);
  }

  reset(): void {
    this.buf = "";
  }

  private drain(final: boolean): string[] {
    const out: string[] = [];
    const s = this.buf;
    let start = 0;
    let i = 0;

    while (i < s.length) {
      const ch = s[i]!;
      let stop = HARD_STOPS.has(ch);
      if (!stop && SOFT_STOPS.has(ch)) {
        stop = i - start + 1 > this.softLimit;
      }
      if (!stop && ch === ".") {
        // 英文句号：后面是空白才算句末（避开小数、网址）
        if (i + 1 >= s.length) {
          if (!final) break;
        } else if (/\s/.test(s[i + 1]!) && !/\d/.test(s[i - 1] ?? "")) {
          stop = true;
        }
      }

      if (!stop) {
        i++;
        continue;
      }

      let j = i + 1;
      while (j < s.length && (HARD_STOPS.has(s[j]!) || SOFT_STOPS.has(s[j]!) || CLOSERS.has(s[j]!) || s[j] === ".")) {
        j++;
      }
      if (j >= s.length && !final) break;

      this.emit(out, s.slice(start, j));
      start = j;
      i = j;
    }

    if (final) {
      this.emit(out, s.slice(start));
      this.buf = "";
    } else {
      this.buf = s.slice(start);
    }
    return out;
  }

  private emit(out: string[], raw: string) {
    const t = raw.trim();
    if (t && HAS_CONTENT.test(t)) out.push(t);
  }
}

/* ---------- 流式情绪标签 ---------- */

const ALIASES: Record<string, Emotion> = {
  开心: "happy",
  高兴: "happy",
  快乐: "happy",
  难过: "sad",
  伤心: "sad",
  悲伤: "sad",
  惊讶: "surprised",
  惊喜: "surprised",
  喜欢: "love",
  爱: "love",
  喜爱: "love",
  思考: "thinking",
  想: "thinking",
  困: "sleepy",
  困了: "sleepy",
  睡觉: "sleepy",
  生气: "angry",
  愤怒: "angry",
  骄傲: "proud",
  得意: "proud",
  平静: "neutral",
  普通: "neutral",
  中性: "neutral",
};

const OPEN_BRACKETS = new Set(["[", "【", "［"]);
const CLOSE_BRACKETS = new Set(["]", "】", "］"]);

export function parseEmotionName(name: string): Emotion | null {
  const k = name.trim().toLowerCase().replace(/^emotion\s*[:=：]\s*/, "");
  if (isEmotion(k)) return k;
  return ALIASES[k] ?? null;
}

export interface EmotionPushResult {
  /** 本次刚解析出的情绪（只在解析成功的那一次出现） */
  emotion: Emotion | null;
  /** 可以往后传的正文 */
  text: string;
}

/**
 * 流式解析回复开头的 `[emotion]`：先缓冲最多 16 个字符，
 * 识别出标签就去掉并给出情绪，识别不出就原样放行。之后全部直通。
 */
export class EmotionTagParser {
  private buf = "";
  private decided = false;
  private readonly maxLen: number;

  constructor(maxLen = 16) {
    this.maxLen = maxLen;
  }

  get done(): boolean {
    return this.decided;
  }

  push(delta: string): EmotionPushResult {
    if (this.decided) return { emotion: null, text: delta };
    this.buf += delta;
    const s = this.buf.replace(/^\s+/, "");
    if (s === "") return { emotion: null, text: "" };

    if (!OPEN_BRACKETS.has(s[0]!)) return this.release(s, null);

    let close = -1;
    for (let i = 1; i < s.length && i < this.maxLen; i++) {
      if (CLOSE_BRACKETS.has(s[i]!)) {
        close = i;
        break;
      }
    }
    if (close >= 0) {
      const emotion = parseEmotionName(s.slice(1, close));
      // 方括号开头且 16 字内闭合：无论认不认识都当标签剥掉
      return this.release(s.slice(close + 1).replace(/^\s+/, ""), emotion);
    }
    if (s.length >= this.maxLen) return this.release(s, null);
    return { emotion: null, text: "" };
  }

  /** 流结束时调用：把还在缓冲里的内容放出来。 */
  flush(): string {
    if (this.decided) return "";
    this.decided = true;
    const s = this.buf.replace(/^\s+/, "");
    this.buf = "";
    return s;
  }

  reset(): void {
    this.buf = "";
    this.decided = false;
  }

  private release(text: string, emotion: Emotion | null): EmotionPushResult {
    this.decided = true;
    this.buf = "";
    return { emotion, text };
  }
}
