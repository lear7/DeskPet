/** Hold-to-talk «学我说话»: AudioContext PCM capture → pitch-up playback. */

export type MimicProgress = (level: number) => void;

let mediaStream: MediaStream | null = null;
let audioCtx: AudioContext | null = null;
let sourceNode: MediaStreamAudioSourceNode | null = null;
let processor: ScriptProcessorNode | null = null;
let silentGain: GainNode | null = null;
let recording = false;
let samples: Float32Array[] = [];
let sampleRate = 48000;
let peak = 0;

function getCtx(): AudioContext {
  if (!audioCtx || audioCtx.state === "closed") {
    audioCtx = new AudioContext();
  }
  return audioCtx;
}

async function ensureMic(): Promise<MediaStream> {
  if (mediaStream && mediaStream.active) return mediaStream;
  mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: true,
      channelCount: 1,
    },
    video: false,
  });
  return mediaStream;
}

function teardownGraph() {
  try {
    processor?.disconnect();
  } catch {
    /* ignore */
  }
  try {
    sourceNode?.disconnect();
  } catch {
    /* ignore */
  }
  try {
    silentGain?.disconnect();
  } catch {
    /* ignore */
  }
  processor = null;
  sourceNode = null;
  silentGain = null;
}

export async function startMimicRecord(): Promise<void> {
  const stream = await ensureMic();
  const ctx = getCtx();
  if (ctx.state === "suspended") await ctx.resume();

  teardownGraph();
  samples = [];
  peak = 0;
  sampleRate = ctx.sampleRate;
  recording = true;

  sourceNode = ctx.createMediaStreamSource(stream);
  // ScriptProcessor is deprecated but widely available in WebView2; buffer 4096.
  processor = ctx.createScriptProcessor(4096, 1, 1);
  silentGain = ctx.createGain();
  silentGain.gain.value = 0;

  processor.onaudioprocess = (ev) => {
    if (!recording) return;
    const input = ev.inputBuffer.getChannelData(0);
    let localPeak = 0;
    for (let i = 0; i < input.length; i++) {
      const v = Math.abs(input[i]!);
      if (v > localPeak) localPeak = v;
    }
    if (localPeak > peak) peak = localPeak;
    // Always keep audio — kids may speak softly; boost later if needed.
    samples.push(new Float32Array(input));
  };

  sourceNode.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(ctx.destination);
}

function mergeSamples(): Float32Array {
  let total = 0;
  for (const chunk of samples) total += chunk.length;
  const out = new Float32Array(total);
  let offset = 0;
  for (const chunk of samples) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function amplify(data: Float32Array, targetPeak = 0.85): Float32Array {
  let max = 0;
  for (let i = 0; i < data.length; i++) {
    const v = Math.abs(data[i]!);
    if (v > max) max = v;
  }
  if (max < 0.0008) return data;
  const gain = Math.min(12, targetPeak / max);
  if (gain <= 1.05) return data;
  const out = new Float32Array(data.length);
  for (let i = 0; i < data.length; i++) {
    out[i] = Math.max(-1, Math.min(1, data[i]! * gain));
  }
  return out;
}

export async function stopAndPlayMimic(
  pitch = 1.45,
  onProgress?: MimicProgress,
): Promise<boolean> {
  recording = false;
  teardownGraph();

  const raw = mergeSamples();
  samples = [];

  // ~0.18s of audio minimum; soft speech still counts after amplify.
  const minSamples = Math.floor(sampleRate * 0.18);
  if (raw.length < minSamples) {
    onProgress?.(0);
    return false;
  }

  const data = amplify(raw);
  // Reject only near-total silence after amplify check on original peak.
  if (peak < 0.004) {
    onProgress?.(0);
    return false;
  }

  const ctx = getCtx();
  if (ctx.state === "suspended") await ctx.resume();

  const audio = ctx.createBuffer(1, data.length, sampleRate);
  audio.copyToChannel(data, 0);

  const rate = Math.min(2, Math.max(1.05, pitch));
  const src = ctx.createBufferSource();
  src.buffer = audio;
  src.playbackRate.value = rate;

  const gain = ctx.createGain();
  gain.gain.value = 1.15;
  src.connect(gain);
  gain.connect(ctx.destination);

  const durationMs = (audio.duration * 1000) / rate;
  const started = performance.now();
  let raf = 0;
  const pulse = () => {
    const t = (performance.now() - started) / durationMs;
    if (t < 1) {
      onProgress?.(0.25 + Math.abs(Math.sin(t * Math.PI * 10)) * 0.7);
      raf = requestAnimationFrame(pulse);
    } else {
      onProgress?.(0);
    }
  };
  raf = requestAnimationFrame(pulse);

  await new Promise<void>((resolve) => {
    src.onended = () => {
      cancelAnimationFrame(raf);
      onProgress?.(0);
      resolve();
    };
    src.start();
  });
  return true;
}

export function releaseMic() {
  recording = false;
  teardownGraph();
  mediaStream?.getTracks().forEach((t) => t.stop());
  mediaStream = null;
}
