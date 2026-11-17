import { listSystemVoices } from "../pet/tts";
import { clearHistory, importChatbox, listModels, testProvider } from "./client";
import { loadLlmConfig, mergeLlmConfig, saveLlmConfig } from "./config";
import { DEFAULT_CHATBOX_DIR, type ApiType, type LlmConfig, type LlmProvider } from "./types";

const TEMPLATE = `
<div class="llm-sec">供应商</div>
<div class="field">
  <label for="llm-active">当前供应商</label>
  <select id="llm-active"></select>
  <div class="llm-btns">
    <button type="button" class="mini" id="llm-add">添加</button>
    <button type="button" class="mini danger" id="llm-del">删除</button>
  </div>
</div>
<div id="llm-editor">
  <div class="field">
    <label for="llm-p-name">名称</label>
    <input id="llm-p-name" type="text" maxlength="40" />
  </div>
  <div class="row2">
    <div class="field">
      <label for="llm-p-type">协议</label>
      <select id="llm-p-type">
        <option value="openai">OpenAI 兼容</option>
        <option value="anthropic">Anthropic</option>
      </select>
    </div>
    <div class="field">
      <label for="llm-p-model">模型</label>
      <input id="llm-p-model" type="text" list="llm-models" autocomplete="off" spellcheck="false" />
      <datalist id="llm-models"></datalist>
    </div>
  </div>
  <div class="field">
    <label for="llm-p-url">接口地址</label>
    <input id="llm-p-url" type="text" placeholder="https://api.openai.com/v1" spellcheck="false" />
  </div>
  <div class="field">
    <label for="llm-p-key">API Key</label>
    <input id="llm-p-key" type="password" autocomplete="off" spellcheck="false" />
    <p class="hint-inline">已保存的密钥只显示前几位，不改就保持原样</p>
  </div>
  <div class="llm-btns">
    <button type="button" class="mini" id="llm-fetch">拉取模型</button>
    <button type="button" class="mini" id="llm-test">测试连接</button>
  </div>
  <p class="llm-msg" id="llm-action-msg" aria-live="polite"></p>
</div>
<div class="field llm-import">
  <label for="llm-dir">从 ChatBox 导入</label>
  <div class="llm-inline">
    <input id="llm-dir" type="text" spellcheck="false" />
    <button type="button" class="mini" id="llm-import">导入</button>
  </div>
</div>

<div class="llm-sec">对话</div>
<div class="field">
  <label for="llm-pet">宠物名字</label>
  <input id="llm-pet" type="text" maxlength="12" />
</div>
<div class="field">
  <label for="llm-prompt">额外人设 / 系统提示词</label>
  <textarea id="llm-prompt" rows="3" maxlength="2000" spellcheck="false"></textarea>
</div>
<div class="field">
  <label class="check"><input id="llm-kid" type="checkbox" />儿童模式（短句 + 安全过滤）</label>
</div>
<div class="row2">
  <div class="field">
    <label for="llm-hist">记忆条数</label>
    <input id="llm-hist" type="number" min="2" max="100" step="1" />
  </div>
  <div class="field">
    <label for="llm-tokens">最大回复长度</label>
    <input id="llm-tokens" type="number" min="50" max="8000" step="50" />
  </div>
</div>
<div class="row2">
  <div class="field">
    <label for="llm-temp">温度 <span id="llm-temp-val"></span></label>
    <input id="llm-temp" type="range" min="0" max="2" step="0.1" />
  </div>
  <div class="field">
    <label for="llm-reason">推理强度</label>
    <select id="llm-reason">
      <option value="">默认</option>
      <option value="low">低</option>
      <option value="medium">中</option>
      <option value="high">高</option>
    </select>
  </div>
</div>

<div class="llm-sec">网络代理</div>
<div class="field">
  <label class="check"><input id="llm-proxy-on" type="checkbox" />使用代理</label>
</div>
<div class="field">
  <input id="llm-proxy" type="text" placeholder="http://127.0.0.1:7890" spellcheck="false" />
</div>

<div class="llm-sec">语音识别（听）</div>
<div class="row2">
  <div class="field">
    <label for="llm-stt-mode">模式</label>
    <select id="llm-stt-mode">
      <option value="provider">供应商</option>
      <option value="off">关闭（只打字）</option>
    </select>
  </div>
  <div class="field">
    <label for="llm-stt-lang">语言</label>
    <input id="llm-stt-lang" type="text" maxlength="8" placeholder="zh" />
  </div>
</div>
<div class="field">
  <label for="llm-stt-model">识别模型</label>
  <input id="llm-stt-model" type="text" placeholder="whisper-1" spellcheck="false" />
  <p class="hint-inline">需要供应商支持 /audio/transcriptions，不支持就关闭，改用打字</p>
</div>

<div class="llm-sec">朗读（说）</div>
<div class="row2">
  <div class="field">
    <label for="llm-tts-mode">模式</label>
    <select id="llm-tts-mode">
      <option value="system">系统语音</option>
      <option value="provider">供应商</option>
    </select>
  </div>
  <div class="field">
    <label for="llm-tts-voice">声音</label>
    <select id="llm-tts-voice-sys"></select>
    <input id="llm-tts-voice" type="text" placeholder="alloy" spellcheck="false" />
  </div>
</div>
<div class="field" id="llm-tts-model-row">
  <label for="llm-tts-model">朗读模型</label>
  <input id="llm-tts-model" type="text" placeholder="gpt-4o-mini-tts" spellcheck="false" />
</div>

<div class="llm-foot">
  <button type="button" class="mini" id="llm-clear">清空对话记忆</button>
</div>
<p class="llm-msg" id="llm-msg" aria-live="polite"></p>
`;

function el<T extends HTMLElement = HTMLInputElement>(id: string): T {
  return document.getElementById(id) as T;
}

function clamp(v: number, lo: number, hi: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback;
  return Math.min(hi, Math.max(lo, v));
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function newProvider(): LlmProvider {
  return {
    id: `p-${Date.now().toString(36)}`,
    name: "新供应商",
    apiType: "openai",
    apiBaseUrl: "https://api.openai.com/v1",
    apiKey: "",
    model: "",
    modelOptions: [],
  };
}

export async function mountLlmPanel(container: HTMLElement): Promise<void> {
  container.innerHTML = TEMPLATE;

  let cfg: LlmConfig = mergeLlmConfig(null);
  let systemVoices: string[] = [];
  let msgTimer = 0;
  let actionMsgTimer = 0;
  let delArmed = 0;

  const setMsg = (
    id: "llm-msg" | "llm-action-msg",
    text: string,
    kind: "" | "ok" | "err" = "",
    sticky = false,
  ) => {
    const m = el<HTMLElement>(id);
    m.textContent = text;
    m.className = `llm-msg ${kind}`;
    const clearTimer = (t: number) => window.clearTimeout(t);
    if (id === "llm-action-msg") {
      clearTimer(actionMsgTimer);
      if (text && !sticky) actionMsgTimer = window.setTimeout(() => (m.textContent = ""), 6000);
    } else {
      clearTimer(msgTimer);
      if (text && !sticky) msgTimer = window.setTimeout(() => (m.textContent = ""), 4500);
    }
  };

  const msg = (text: string, kind: "" | "ok" | "err" = "", sticky = false) =>
    setMsg("llm-msg", text, kind, sticky);
  /** 拉取 / 测试：显示在按钮正下方，避免滚到页面底部才看见 */
  const actionMsg = (text: string, kind: "" | "ok" | "err" = "", sticky = false) =>
    setMsg("llm-action-msg", text, kind, sticky);

  const current = (): LlmProvider | null =>
    cfg.providers.find((p) => p.id === cfg.activeProviderId) ?? cfg.providers[0] ?? null;

  const save = async (opts?: { silent?: boolean }): Promise<boolean> => {
    try {
      const saved = await saveLlmConfig(cfg);
      for (const p of cfg.providers) {
        const sp = saved.providers.find((x) => x.id === p.id);
        if (sp) p.apiKey = sp.apiKey;
      }
      const keyEl = el("llm-p-key");
      const cur = current();
      if (cur && document.activeElement !== keyEl) keyEl.value = cur.apiKey;
      if (!opts?.silent) msg("已保存", "ok");
      return true;
    } catch (e) {
      msg(`保存失败：${errText(e)}`, "err", true);
      return false;
    }
  };

  const fillActive = () => {
    const sel = el<HTMLSelectElement>("llm-active");
    sel.innerHTML = "";
    if (cfg.providers.length === 0) {
      const o = document.createElement("option");
      o.value = "";
      o.textContent = "（还没有，点添加或导入）";
      sel.appendChild(o);
      sel.disabled = true;
      return;
    }
    sel.disabled = false;
    for (const p of cfg.providers) {
      const o = document.createElement("option");
      o.value = p.id;
      o.textContent = p.name || p.id;
      sel.appendChild(o);
    }
    sel.value = current()?.id ?? "";
  };

  function fillProvider() {
    const p = current();
    el("llm-editor").classList.toggle("disabled", !p);
    for (const id of ["llm-p-name", "llm-p-type", "llm-p-model", "llm-p-url", "llm-p-key", "llm-fetch", "llm-test", "llm-del"]) {
      (el(id) as HTMLInputElement).disabled = !p;
    }
    const list = el<HTMLDataListElement>("llm-models");
    list.innerHTML = "";
    if (!p) {
      el("llm-p-name").value = "";
      el("llm-p-model").value = "";
      el("llm-p-url").value = "";
      el("llm-p-key").value = "";
      return;
    }
    el("llm-p-name").value = p.name;
    el<HTMLSelectElement>("llm-p-type").value = p.apiType;
    el("llm-p-model").value = p.model;
    el("llm-p-url").value = p.apiBaseUrl;
    el("llm-p-key").value = p.apiKey;
    for (const m of p.modelOptions) {
      const o = document.createElement("option");
      o.value = m;
      list.appendChild(o);
    }
  }

  const fillTtsVoice = () => {
    const sys = cfg.tts.mode === "system";
    const sel = el<HTMLSelectElement>("llm-tts-voice-sys");
    sel.hidden = !sys;
    el("llm-tts-voice").hidden = sys;
    el("llm-tts-model-row").hidden = sys;
    sel.innerHTML = "";
    const auto = document.createElement("option");
    auto.value = "";
    auto.textContent = "自动（中文优先）";
    sel.appendChild(auto);
    for (const name of systemVoices) {
      const o = document.createElement("option");
      o.value = name;
      o.textContent = name;
      sel.appendChild(o);
    }
    sel.value = systemVoices.includes(cfg.tts.voice) ? cfg.tts.voice : "";
    el("llm-tts-voice").value = cfg.tts.voice;
  };

  const fillAll = () => {
    fillActive();
    fillProvider();
    el("llm-pet").value = cfg.petName;
    el<HTMLTextAreaElement>("llm-prompt").value = cfg.systemPrompt;
    el("llm-kid").checked = cfg.kidSafe;
    el("llm-hist").value = String(cfg.maxHistory);
    el("llm-tokens").value = String(cfg.maxTokens);
    el("llm-temp").value = String(cfg.temperature);
    el("llm-temp-val").textContent = cfg.temperature.toFixed(1);
    el<HTMLSelectElement>("llm-reason").value = cfg.reasoningLevel;
    el("llm-proxy-on").checked = cfg.proxyEnabled;
    el("llm-proxy").value = cfg.proxy;
    el<HTMLSelectElement>("llm-stt-mode").value = cfg.stt.mode;
    el("llm-stt-lang").value = cfg.stt.language;
    el("llm-stt-model").value = cfg.stt.model;
    el<HTMLSelectElement>("llm-tts-mode").value = cfg.tts.mode;
    el("llm-tts-model").value = cfg.tts.model;
    fillTtsVoice();
  };

  const reload = async () => {
    cfg = await loadLlmConfig();
    fillAll();
  };

  el("llm-dir").value = DEFAULT_CHATBOX_DIR;

  try {
    cfg = await loadLlmConfig();
  } catch (e) {
    msg(errText(e), "err", true);
  }
  fillAll();

  void listSystemVoices()
    .then((list) => {
      systemVoices = list.map((v) => v.name);
      fillTtsVoice();
    })
    .catch(() => {});

  const onChange = (id: string, fn: () => void, evt: "change" | "input" = "change") => {
    el(id).addEventListener(evt, () => {
      fn();
      void save();
    });
  };

  const provField = <K extends keyof LlmProvider>(id: string, key: K, read: () => LlmProvider[K], after?: () => void) => {
    onChange(id, () => {
      const p = current();
      if (!p) return;
      p[key] = read();
      after?.();
    });
  };

  provField("llm-p-name", "name", () => el("llm-p-name").value.trim() || "未命名", fillActive);
  provField("llm-p-type", "apiType", () => el<HTMLSelectElement>("llm-p-type").value as ApiType);
  provField("llm-p-url", "apiBaseUrl", () => el("llm-p-url").value.trim());
  provField("llm-p-key", "apiKey", () => el("llm-p-key").value.trim());

  // datalist 会按当前输入过滤：已选模型时往往只剩自身一条。聚焦时清空以展开完整列表。
  const modelInput = el("llm-p-model");
  let modelBeforeFocus = "";
  let modelListOpen = false;
  modelInput.addEventListener("focus", () => {
    modelBeforeFocus = modelInput.value;
    if ((current()?.modelOptions.length ?? 0) === 0) return;
    modelListOpen = true;
    modelInput.value = "";
  });
  modelInput.addEventListener("blur", () => {
    if (!modelListOpen) return;
    modelListOpen = false;
    if (!modelInput.value.trim()) modelInput.value = modelBeforeFocus;
  });
  modelInput.addEventListener("change", () => {
    const p = current();
    if (!p) return;
    const v = modelInput.value.trim();
    // 展开列表时临时清空会在 blur 前触发 change，忽略空值以免把模型写丢
    if (!v) {
      if (modelListOpen) return;
      p.model = "";
      void save();
      return;
    }
    p.model = v;
    modelBeforeFocus = v;
    void save();
  });

  el<HTMLSelectElement>("llm-active").addEventListener("change", () => {
    cfg.activeProviderId = el<HTMLSelectElement>("llm-active").value;
    fillProvider();
    void save();
  });

  el("llm-add").addEventListener("click", () => {
    const p = newProvider();
    cfg.providers.push(p);
    cfg.activeProviderId = p.id;
    fillActive();
    fillProvider();
    el("llm-p-name").focus();
    el("llm-p-name").select();
    void save();
  });

  const delBtn = el<HTMLButtonElement>("llm-del");
  delBtn.addEventListener("click", () => {
    const p = current();
    if (!p) return;
    if (!delArmed) {
      delBtn.textContent = "再点确认";
      delArmed = window.setTimeout(() => {
        delArmed = 0;
        delBtn.textContent = "删除";
      }, 2500);
      return;
    }
    window.clearTimeout(delArmed);
    delArmed = 0;
    delBtn.textContent = "删除";
    cfg.providers = cfg.providers.filter((x) => x.id !== p.id);
    cfg.activeProviderId = cfg.providers[0]?.id ?? "";
    fillActive();
    fillProvider();
    void save();
  });

  const busyRun = async (
    btn: HTMLButtonElement,
    label: string,
    fn: () => Promise<void>,
    onError: (text: string) => void = (text) => msg(text, "err", true),
  ) => {
    if (btn.disabled) return;
    const old = btn.textContent;
    btn.disabled = true;
    btn.textContent = label;
    try {
      await fn();
    } catch (e) {
      onError(errText(e) || "操作失败");
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  };

  el<HTMLButtonElement>("llm-fetch").addEventListener("click", (ev) =>
    busyRun(
      ev.currentTarget as HTMLButtonElement,
      "拉取中…",
      async () => {
        const p = current();
        if (!p) return;
        actionMsg("正在拉取模型…", "", true);
        const list = await listModels(p);
        p.modelOptions = list;
        if (!p.model && list[0]) p.model = list[0];
        fillProvider();
        await save({ silent: true });
        actionMsg(
          list.length ? `拉到 ${list.length} 个模型，在“模型”框里选` : "供应商没有返回模型列表",
          list.length ? "ok" : "err",
          true,
        );
      },
      (text) => actionMsg(text, "err", true),
    ),
  );

  el<HTMLButtonElement>("llm-test").addEventListener("click", (ev) =>
    busyRun(
      ev.currentTarget as HTMLButtonElement,
      "测试中…",
      async () => {
        const p = current();
        if (!p) return;
        actionMsg("正在连接…", "", true);
        const reply = await testProvider(p);
        actionMsg(`连接成功：${reply.trim().slice(0, 120) || "（空回复）"}`, "ok", true);
      },
      (text) => actionMsg(text, "err", true),
    ),
  );

  el<HTMLButtonElement>("llm-import").addEventListener("click", (ev) =>
    busyRun(ev.currentTarget as HTMLButtonElement, "导入中…", async () => {
      const dir = el("llm-dir").value.trim() || DEFAULT_CHATBOX_DIR;
      const r = await importChatbox(dir);
      await reload();
      msg(`导入了 ${r.imported} 个供应商`, "ok");
    }),
  );

  el<HTMLButtonElement>("llm-clear").addEventListener("click", (ev) =>
    busyRun(ev.currentTarget as HTMLButtonElement, "清空中…", async () => {
      await clearHistory();
      msg("对话记忆已清空", "ok");
    }),
  );

  onChange("llm-pet", () => (cfg.petName = el("llm-pet").value.trim() || "小豆"));
  onChange("llm-prompt", () => (cfg.systemPrompt = el<HTMLTextAreaElement>("llm-prompt").value.trim()));
  onChange("llm-kid", () => (cfg.kidSafe = el("llm-kid").checked));
  onChange("llm-hist", () => {
    cfg.maxHistory = Math.round(clamp(Number(el("llm-hist").value), 2, 100, cfg.maxHistory));
    el("llm-hist").value = String(cfg.maxHistory);
  });
  onChange("llm-tokens", () => {
    cfg.maxTokens = Math.round(clamp(Number(el("llm-tokens").value), 50, 8000, cfg.maxTokens));
    el("llm-tokens").value = String(cfg.maxTokens);
  });
  el("llm-temp").addEventListener("input", () => {
    el("llm-temp-val").textContent = Number(el("llm-temp").value).toFixed(1);
  });
  onChange("llm-temp", () => (cfg.temperature = clamp(Number(el("llm-temp").value), 0, 2, cfg.temperature)));
  onChange("llm-reason", () => (cfg.reasoningLevel = el<HTMLSelectElement>("llm-reason").value));
  onChange("llm-proxy-on", () => (cfg.proxyEnabled = el("llm-proxy-on").checked));
  onChange("llm-proxy", () => (cfg.proxy = el("llm-proxy").value.trim()));
  onChange("llm-stt-mode", () => (cfg.stt.mode = el<HTMLSelectElement>("llm-stt-mode").value as LlmConfig["stt"]["mode"]));
  onChange("llm-stt-lang", () => (cfg.stt.language = el("llm-stt-lang").value.trim()));
  onChange("llm-stt-model", () => (cfg.stt.model = el("llm-stt-model").value.trim()));
  onChange("llm-tts-mode", () => {
    cfg.tts.mode = el<HTMLSelectElement>("llm-tts-mode").value as LlmConfig["tts"]["mode"];
    if (cfg.tts.mode === "system") {
      if (!systemVoices.includes(cfg.tts.voice)) cfg.tts.voice = "";
    } else if (!cfg.tts.voice) {
      cfg.tts.voice = "alloy";
    }
    fillTtsVoice();
  });
  onChange("llm-tts-voice-sys", () => (cfg.tts.voice = el<HTMLSelectElement>("llm-tts-voice-sys").value));
  onChange("llm-tts-voice", () => (cfg.tts.voice = el("llm-tts-voice").value.trim()));
  onChange("llm-tts-model", () => (cfg.tts.model = el("llm-tts-model").value.trim()));
}
