// From app/: node --test scripts/voice-call.test.mjs (Node 22.15+ with TS stripping).
import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { mockIPC } from '@tauri-apps/api/mocks';
import { emit } from '@tauri-apps/api/event';

// Vite accepts extensionless TS imports. Run those same source files in Node.
registerHooks({ resolve(id, ctx, next) {
  if (id.startsWith('.') && !/\.\w+$/.test(id)) return next(id + '.ts', ctx);
  return next(id, ctx);
} });
const { VoiceChat } = await import('../src/llm/voiceChat.ts');
const echo = await import('../src/pet/mimic.ts');

const tick = () => new Promise(resolve => setImmediate(resolve));

globalThis.window = globalThis;
let processor, playing, echoSource, now = 0;
globalThis.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = () => {};
const node = () => ({ connect() {}, disconnect() {} });
globalThis.AudioContext = class {
  sampleRate = 16000;
  createMediaStreamSource = node;
  createBuffer() { return { copyToChannel() {}, duration: 1 }; }
  createBufferSource() { return echoSource = { ...node(), playbackRate: {}, start() {} }; }
  createScriptProcessor() { return processor = node(); }
  createGain() { return { ...node(), gain: {} }; }
};
Object.defineProperty(performance, 'now', { value: () => now });
globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
globalThis.speechSynthesis = {
  getVoices: () => [{ name: '测试中文', lang: 'zh-CN', localService: true, voiceURI: 'local-zh' }],
  speak(u) { playing = u; }, cancel() { playing = null; },
};
function stream() {
  const mic = { active: true, getTracks: () => [{ stop() { mic.active = false; } }] };
  return mic;
}
function fixture(t, getUserMedia = async () => stream()) {
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  const f = { transcripts: [], requests: [], cancelled: [], errors: [], users: [] };
  mockIPC((cmd, args) => {
    switch (cmd) {
      case 'load_llm_config': return { providers: [{ apiBaseUrl: 'http://localhost', model: 'fake' }] };
      case 'load_chat_history': return [];
      case 'save_chat_history': break;
      case 'stt_transcribe': {
        assert.equal(Buffer.from(args.wavBase64, 'base64').toString('ascii', 0, 4), 'RIFF');
        const pending = Promise.withResolvers();
        f.transcripts.push(pending);
        return pending.promise;
      }
      case 'chat_stream': f.requests.push(args); break;
      case 'chat_cancel': f.cancelled.push(args.requestId); break;
      default: throw new Error(`unexpected IPC ${cmd}`);
    }
  }, { shouldMockEvents: true });
  f.chat = new VoiceChat({ getContext: () => ({ childName: '豆豆' }),
    onError: e => f.errors.push(e), onUserText: s => f.users.push(s) });
  t.after(() => f.chat.dispose());
  return f;
}
const voice = Float32Array.from({ length: 2048 }, (_, i) => 0.1 * Math.sin(i * Math.PI / 40));
const silence = new Float32Array(2048);
function frame(data) {
  now += 128;
  processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => data } });
}
function say() {
  now += 1000;
  for (let i = 0; i < 5; i++) frame(voice);
  for (let i = 0; i < 7; i++) frame(silence);
}

test('legacy cloud voice settings migrate locally while preserving explicit opt-out', async () => {
  const { mergeLlmConfig } = await import('../src/llm/config.ts');
  const legacy = { stt: { mode: 'provider', model: 'whisper-1' }, tts: { mode: 'provider', voice: 'alloy' } };
  assert.deepEqual(mergeLlmConfig(legacy).stt, { mode: 'system' });
  assert.equal(mergeLlmConfig({ stt: { mode: 'off' } }).stt.mode, 'off');
});

test('start is synchronously cancellable while initialization is pending', async t => {
  let opens = 0;
  const { chat } = fixture(t, async () => { opens++; return stream(); });
  const starting = chat.startListening();
  assert.equal(chat.isListening, true);
  chat.stopListening();
  assert.equal(await starting, false);
  assert.equal(chat.currentState, 'idle');
  assert.equal(opens, 0);
});

test('one click accepts successive turns, ignoring audio throughout STT, generation and playback', async t => {
  const f = fixture(t);
  assert.equal(await f.chat.startListening(), true);
  for (const text of ['你好', '再讲一个']) {
    say();
    say(); // Echo in the same task, before the first STT continuation.
    await tick();
    assert.equal(f.transcripts.length, 1);
    f.transcripts.pop().resolve(text);
    await tick();
    assert.equal(f.chat.currentState, 'thinking');
    say();
    await tick();
    assert.equal(f.transcripts.length, 0);
    const { requestId } = f.requests.at(-1);
    await emit('llm://delta', { requestId, delta: '[happy]好呀。' });
    await emit('llm://done', { requestId });
    await tick();
    assert.equal(playing.text, '好呀。');
    say();
    await tick();
    assert.equal(f.transcripts.length, 0);
    playing.onend();
    await tick();
    assert.equal(f.chat.currentState, 'listening');
  }
  assert.deepEqual(f.users, ['你好', '再讲一个']);
});

test('a late microphone grant after hangup cannot replace or close the echo toy microphone', async t => {
  const grant = Promise.withResolvers();
  const oldMic = stream(), toyMic = stream();
  let opens = 0, hearing = 0;
  const f = fixture(t, () => ++opens === 1 ? grant.promise : Promise.resolve(toyMic));
  const opening = f.chat.startListening();
  await tick();
  assert.equal(opens, 1);
  f.chat.stopListening();
  await echo.startEchoToy({ onHearing: () => hearing++ });
  t.after(() => echo.releaseMic());
  grant.resolve(oldMic);
  assert.equal(await opening, false);
  assert.equal(oldMic.active, false);
  f.chat.dispose();
  frame(voice);
  assert.equal(hearing, 1);
  assert.equal(toyMic.active, true);
});

test('hangup cancels streaming and current playback, ignoring late deltas', async t => {
  const f = fixture(t);
  await f.chat.startListening();
  say();
  await tick();
  f.transcripts.pop().resolve('讲故事');
  await tick();
  const { requestId } = f.requests[0];
  await emit('llm://delta', { requestId, delta: '[happy]从前有座山。山里有个庙' });
  assert.equal(playing.text, '从前有座山。');
  f.chat.stopListening();
  assert.deepEqual(f.cancelled, [requestId]);
  assert.equal(playing, null);
  await emit('llm://delta', { requestId, delta: '迟到的回复。' });
  await tick();
  assert.equal(f.chat.currentState, 'idle');
});

test('noise, empty STT and service errors allow another utterance with actionable safe bubbles', async t => {
  const f = fixture(t);
  await f.chat.startListening();
  for (const result of ['', '字幕由志愿者提供', new Error('unexpected: {"id":"secret"}'),
    new Error('本机识别缺少中文听写，请在 Windows 语言选项中安装中文语音')]) {
    say();
    await tick();
    assert.equal(f.transcripts.length, 1);
    const stt = f.transcripts.pop();
    if (result instanceof Error) stt.reject(result);
    else stt.resolve(result);
    await tick();
  }
  assert.equal(f.requests.length, 0);
  assert.equal(f.errors.length, 2);
  assert.match(f.errors[0], /再说/);
  assert.match(f.errors[1], /安装中文语音/);
  assert.doesNotMatch(f.errors.join(''), /[{}]|secret/);
  say();
  await tick();
  f.chat.stopListening();
  f.transcripts.pop().resolve('过期的转写');
  await tick();
  assert.deepEqual(f.users, []);
});

test('a finishing echo playback cannot resume capture during call transcription', async t => {
  const f = fixture(t);
  await echo.startEchoToy();
  say();
  await tick();
  await echo.stopEchoToy();
  await f.chat.startListening();
  say();
  await tick();
  echoSource.onended();
  await tick();
  say();
  await tick();
  assert.equal(f.transcripts.length, 1);
});

test('text and push-to-talk work outside calls, and manual input can interrupt a call turn', async t => {
  const f = fixture(t);
  const text = f.chat.sendText('文字输入');
  await tick();
  assert.equal(await f.chat.pushToTalkStart(), true);
  await text;
  for (let i = 0; i < 4; i++) frame(voice);
  f.chat.pushToTalkEnd();
  await tick();
  f.transcripts.pop().resolve('手动输入');
  await tick();
  assert.equal(f.chat.isListening, false);
  await f.chat.startListening();
  say();
  await tick();
  assert.equal(f.transcripts.length, 0);
  assert.equal(await f.chat.pushToTalkStart(), true);
  for (let i = 0; i < 4; i++) frame(voice);
  f.chat.pushToTalkEnd();
  await tick();
  f.transcripts.pop().resolve('');
  await tick();
  say();
  await tick();
  assert.equal(f.transcripts.length, 1);
  assert.deepEqual(f.users, ['文字输入', '手动输入']);
});

test('text supersedes a pending push-to-talk grant and the next press still works', async t => {
  const grant = Promise.withResolvers();
  const mic = stream();
  let opens = 0;
  const f = fixture(t, () => ++opens === 1 ? grant.promise : Promise.resolve(stream()));
  const pressing = f.chat.pushToTalkStart();
  await tick();
  const typing = f.chat.sendText('改成文字');
  await tick();
  grant.resolve(mic);
  assert.equal(await pressing, false);
  assert.equal(mic.active, false);
  assert.equal(await f.chat.pushToTalkStart(), true);
  await typing;
  f.chat.pushToTalkEnd();
});

test('disposing during a microphone prompt discards the late grant', async t => {
  const grant = Promise.withResolvers();
  const mic = stream();
  const f = fixture(t, () => grant.promise);
  const opening = f.chat.startListening();
  await tick();
  f.chat.dispose();
  grant.resolve(mic);
  assert.equal(await opening, false);
  assert.equal(mic.active, false);
  assert.deepEqual(f.errors, []);
  assert.equal(await f.chat.startListening(), false);
});
