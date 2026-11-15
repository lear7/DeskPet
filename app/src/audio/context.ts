/** 全应用共用一个 AudioContext：麦克风采集、变声回放、TTS 解码播放都走它。 */
let ctx: AudioContext | null = null;

export function getAudioContext(): AudioContext {
  if (!ctx || ctx.state === "closed") {
    ctx = new AudioContext();
  }
  return ctx;
}

export async function resumeAudioContext(): Promise<AudioContext> {
  const c = getAudioContext();
  if (c.state === "suspended") {
    try {
      await c.resume();
    } catch {
      /* 没有用户手势时可能失败，忽略 */
    }
  }
  return c;
}
