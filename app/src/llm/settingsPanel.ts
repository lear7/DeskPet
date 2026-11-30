
import { clearHistory, importChatbox, listModels, testProvider } from "./client";
import { loadLlmConfig, mergeLlmConfig, saveLlmConfig } from "./config";
import { DEFAULT_CHATBOX_DIR, type ApiType, type LlmConfig, type LlmProvider } from "./types";

const TEMPLATE = `
<div class="field">
  <label class="check"><input id="llm-voice-chat" type="checkbox" aria-describedby="llm-voice-flow" />启用语音对话</label>
  <p class="hint-inline" id="llm-voice-flow"><strong>新版 · Windows 本机听写</strong><br />本机将语音转成文字，发送文字给当前聊天供应商，再在本机朗读回复。</p>
</div>
<div class="field">
  <label class="check"><input id="llm-kid" type="checkbox" /><strong>儿童保护</strong>（短句和安全过滤）</label>
</div>
<div class="row2">
  <div class="field">
    <label for="llm-active">当前聊天供应商</label>
    <select id="llm-active"></select>
  </div>
  <div class="field">
    <label for="llm-p-model">模型</label>
    <input id="llm-p-model" type="text" list="llm-models" autocomplete="off" spellcheck="false" />
    <datalist id="llm-models"></datalist>
  </div>
</div>
<button type="button" class="mini" id="llm-test">测试连接</button>
<p class="llm-msg" id="llm-action-msg" role="status"></p>
<details class="panel nested">
  <summary>连接设置（添加或编辑供应商）</summary>
  <div class="panel-body">
    <div class="llm-btns">
      <button type="button" class="mini" id="llm-add">添加</button>
      <button type="button" class="mini danger" id="llm-del">删除</button>
    </div>
    <div class="field">
      <label for="llm-p-name">名称</label>
      <input id="llm-p-name" type="text" maxlength="40" />
    </div>
    <div class="field">
      <label for="llm-p-type">协议</label>
      <select id="llm-p-type">
        <option value="openai">OpenAI 兼容</option>
        <option value="anthropic">Anthropic</option>
      </select>
    </div>
    <div class="field">
      <label for="llm-p-url">接口地址</label>
      <input id="llm-p-url" type="text" placeholder="https://api.openai.com/v1" spellcheck="false" />
    </div>
    <div class="field">
      <label for="llm-p-key">API Key</label>
      <input id="llm-p-key" type="password" autocomplete="off" spellcheck="false" />
      <p class="hint-inline">连接设置自动保存。已保存的密钥只显示前几位。</p>
    </div>
    <button type="button" class="mini" id="llm-fetch">拉取模型</button>
    <div class="field llm-import">
      <label for="llm-dir">从 ChatBox 导入</label>
      <div class="llm-inline">
        <input id="llm-dir" type="text" spellcheck="false" />
        <button type="button" class="mini" id="llm-import">导入</button>
      </div>
    </div>
    <div class="field">
      <label class="check"><input id="llm-proxy-on" type="checkbox" />使用代理</label>
      <label for="llm-proxy">代理地址</label>
      <input id="llm-proxy" type="text" placeholder="http://127.0.0.1:7890" spellcheck="false" />
    </div>
  </div>
</details>

<details class="panel nested">
  <summary>宠物对话偏好</summary>
  <div class="panel-body">
    <div class="field">
      <label for="llm-pet">宠物名字</label>
      <input id="llm-pet" type="text" maxlength="12" />
    </div>
    <div class="field">
      <label for="llm-prompt">额外人设 / 系统提示词</label>
      <textarea id="llm-prompt" rows="3" maxlength="2000" spellcheck="false"></textarea>
    </div>
    <button type="button" class="mini" id="llm-clear">清空对话记忆</button>
  </div>
</details>
<p class="llm-msg" id="llm-msg" aria-live="polite"></p>
`;

function el<T extends HTMLElement = HTMLInputElement>(id: string): T {
  return document.getElementById(id) as T;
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
      o.textContent = "请在连接设置中添加";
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


  const fillAll = () => {
    fillActive();
    fillProvider();
    el("llm-pet").value = cfg.petName;
    el<HTMLTextAreaElement>("llm-prompt").value = cfg.systemPrompt;
    el("llm-kid").checked = cfg.kidSafe;

    el("llm-proxy-on").checked = cfg.proxyEnabled;
    el("llm-proxy").value = cfg.proxy;
    el("llm-voice-chat").checked = cfg.stt.mode === "system";
  };

  const reload = async () => {
    cfg = await loadLlmConfig();
    fillAll();
  };

  el("llm-dir").value = DEFAULT_CHATBOX_DIR;

  try {
    await reload();
  } catch (e) {
    fillAll();
    msg(errText(e), "err", true);
  }


  const onChange = (id: string, fn: () => void) => {
    el(id).addEventListener("change", () => {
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

  onChange("llm-proxy-on", () => (cfg.proxyEnabled = el("llm-proxy-on").checked));
  onChange("llm-proxy", () => (cfg.proxy = el("llm-proxy").value.trim()));
  onChange("llm-voice-chat", () => {
    cfg.stt.mode = el("llm-voice-chat").checked ? "system" : "off";
  });
}
