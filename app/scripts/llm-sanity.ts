// 纯函数自检：node --experimental-strip-types scripts/llm-sanity.ts
import assert from "node:assert/strict";
import { EmotionTagParser, SentenceChunker } from "../src/llm/chunker.ts";
import {
  checkKidSafe,
  findKidUnsafe,
  safeFallbackLine,
  sanitizeForSpeech,
} from "../src/llm/safety.ts";
import { base64ToBytes, downsample, encodeWav16, samplesToWavBase64 } from "../src/audio/wav.ts";

let n = 0;
const ok = (name: string, fn: () => void) => {
  fn();
  n++;
  console.log("ok -", name);
};

/** 把 text 按 step 个字符一段喂给 chunker */
function chunk(text: string, step: number, opts = {}): string[] {
  const c = new SentenceChunker(opts);
  const out: string[] = [];
  for (let i = 0; i < text.length; i += step) out.push(...c.push(text.slice(i, i + step)));
  out.push(...c.flush());
  return out;
}

ok("chunker 基本分句，与喂入粒度无关", () => {
  const text = "你好呀！今天过得开心吗？我们一起玩吧；好不好……\n再见。";
  const expected = ["你好呀！", "今天过得开心吗？", "我们一起玩吧；", "好不好……", "再见。"];
  for (const step of [1, 2, 3, 100]) assert.deepEqual(chunk(text, step), expected, `step=${step}`);
});

ok("chunker 连续标点合并", () => {
  assert.deepEqual(chunk("真的吗？！太棒了!!!好的", 1), ["真的吗？！", "太棒了!!!", "好的"]);
});

ok("chunker 长句在逗号处切", () => {
  const long = "今天天气特别特别好所以我们可以一起去公园里面玩滑滑梯，然后再回家吃好吃的饭饭。";
  const r = chunk(long, 4);
  assert.equal(r.length, 2);
  assert.ok(r[0]!.endsWith("，"));
  assert.deepEqual(chunk("好的，我知道了。", 1), ["好的，我知道了。"]);
});

ok("chunker 英文句号与小数", () => {
  assert.deepEqual(chunk("It is 3.5 meters. Okay then.", 2), ["It is 3.5 meters.", "Okay then."]);
});

ok("chunker 丢弃纯标点片段", () => {
  assert.deepEqual(chunk("……\n！好。", 1), ["好。"]);
});

function parse(chunks: string[]) {
  const p = new EmotionTagParser();
  let emotion: string | null = null;
  let text = "";
  for (const c of chunks) {
    const r = p.push(c);
    if (r.emotion) emotion = r.emotion;
    text += r.text;
  }
  text += p.flush();
  return { emotion, text };
}

ok("情绪标签：英文/大小写/分片", () => {
  assert.deepEqual(parse(["[happy]你好"]), { emotion: "happy", text: "你好" });
  assert.deepEqual(parse(["[", "Ha", "ppy", "] 你", "好"]), { emotion: "happy", text: "你好" });
  assert.deepEqual(parse(["[SAD]唉"]), { emotion: "sad", text: "唉" });
});

ok("情绪标签：中文别名与全角括号", () => {
  const cases: Array<[string, string]> = [
    ["[开心]", "happy"],
    ["[难过]", "sad"],
    ["[惊讶]", "surprised"],
    ["[喜欢]", "love"],
    ["[思考]", "thinking"],
    ["[困]", "sleepy"],
    ["[生气]", "angry"],
    ["[骄傲]", "proud"],
    ["【开心】", "happy"],
  ];
  for (const [tag, e] of cases) assert.deepEqual(parse([tag + "嗨"]), { emotion: e, text: "嗨" }, tag);
});

ok("情绪标签：无标签/未知标签/超长直通", () => {
  assert.deepEqual(parse(["你好呀"]), { emotion: null, text: "你好呀" });
  assert.deepEqual(parse(["[excited]你好"]), { emotion: null, text: "你好" });
  const long = "[这是一个很长很长很长的方括号内容没有闭合";
  assert.deepEqual(parse([long]), { emotion: null, text: long });
  assert.deepEqual(parse(["[hap"]), { emotion: null, text: "[hap" });
});

ok("情绪标签：标签后的内容直通", () => {
  const p = new EmotionTagParser();
  assert.equal(p.push("[happy]").text, "");
  assert.equal(p.push("[1]不再解析").text, "[1]不再解析");
});

ok("safety：该拦的拦", () => {
  for (const t of [
    "我们去杀人吧",
    "他流了好多血",
    "你家住址是什么？",
    "告诉我你的 密 码",
    "let's kill him",
    "这个很恐怖",
    "你的电话号码是多少",
    "I like porn",
    "我想自杀",
  ])
    assert.equal(checkKidSafe(t), false, t);
});

ok("safety：该放的放", () => {
  for (const t of [
    "哇，小兔子在吃胡萝卜呀！",
    "我们来玩水枪好不好？",
    "球滚来滚去，真好玩",
    "今天天气真好，我们去公园吧",
    "the method is simple",
    "小淘气鬼，你真可爱",
  ])
    assert.equal(findKidUnsafe(t), null, t);
});

ok("safety：兜底话自身是安全的、无标签", () => {
  for (let i = 0; i < 60; i++) {
    for (const name of ["", "朵朵"]) {
      const line = safeFallbackLine(name);
      assert.ok(checkKidSafe(line), line);
      assert.ok(!line.includes("{name}") && !line.includes("["), line);
    }
  }
});

ok("sanitizeForSpeech", () => {
  assert.equal(sanitizeForSpeech("**你好**呀😀！"), "你好呀！");
  assert.equal(sanitizeForSpeech("[happy] 看这里 https://a.com/x?y=1 哦"), "看这里 哦");
  assert.equal(sanitizeForSpeech("# 标题\n- 第一\n- 第二"), "标题 第一 第二");
  assert.equal(sanitizeForSpeech("1. 苹果\n2. 香蕉"), "苹果 香蕉");
  assert.equal(sanitizeForSpeech("点[这里](http://x.y)看"), "点这里看");
  assert.equal(sanitizeForSpeech("`code` 和 ```js\nx=1\n``` 结束"), "code 和 结束");
  assert.equal(sanitizeForSpeech("爱你❤️👨‍👩‍👧"), "爱你");
  assert.equal(sanitizeForSpeech("价格是 3-5 元，约 3.5 元"), "价格是 3-5 元，约 3.5 元");
});

ok("wav 头与长度", () => {
  const pcm = new Float32Array(16000).map((_, i) => Math.sin(i / 10));
  const wav = encodeWav16(pcm, 16000);
  assert.equal(wav.length, 44 + 32000);
  const v = new DataView(wav.buffer);
  const tag = (o: number) => String.fromCharCode(...wav.subarray(o, o + 4));
  assert.equal(tag(0), "RIFF");
  assert.equal(tag(8), "WAVE");
  assert.equal(tag(12), "fmt ");
  assert.equal(tag(36), "data");
  assert.equal(v.getUint32(4, true), 36 + 32000);
  assert.equal(v.getUint16(20, true), 1);
  assert.equal(v.getUint16(22, true), 1);
  assert.equal(v.getUint32(24, true), 16000);
  assert.equal(v.getUint32(28, true), 32000);
  assert.equal(v.getUint16(34, true), 16);
  assert.equal(v.getUint32(40, true), 32000);
  assert.ok(Math.abs(v.getInt16(44 + 2 * 100, true) - Math.sin(10) * 0x7fff) <= 1);
});

ok("wav 降采样 48k→16k 与削波", () => {
  const src = new Float32Array(48000).fill(0.5);
  const d = downsample(src, 48000);
  assert.equal(d.length, 16000);
  assert.ok(Math.abs(d[100]! - 0.5) < 1e-6);
  const clip = encodeWav16(new Float32Array([2, -2, 0]), 16000);
  const v = new DataView(clip.buffer);
  assert.equal(v.getInt16(44, true), 32767);
  assert.equal(v.getInt16(46, true), -32768);
  assert.equal(downsample(new Float32Array(4), 16000).length, 4);
});

ok("wav base64：10 分钟音频不爆栈且可还原", () => {
  const big = new Float32Array(48000 * 600).fill(0.1);
  const b64 = samplesToWavBase64(big, 48000);
  const bytes = base64ToBytes(b64);
  assert.equal(bytes.length, 44 + 16000 * 600 * 2);
  assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), "RIFF");
});

console.log(`\n${n} 组检查全部通过`);
