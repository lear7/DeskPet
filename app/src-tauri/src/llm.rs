use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use fernet::Fernet;
use futures_util::StreamExt;
use reqwest::{multipart, Client, RequestBuilder, Response};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::HashMap, fs, path::PathBuf, sync::Mutex, time::Duration};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio_util::sync::CancellationToken;

const ENC_PREFIX: &str = "enc::";
const MASK_SUFFIX: &str = "****";
const ANTHROPIC_VERSION: &str = "2023-06-01";
const USER_AGENT: &str = "Mozilla/5.0 (compatible; DeskPet/1.0)";
const NO_PROVIDER_MSG: &str = "还没配置大模型，请在设置里添加供应商";

// ───────────────────────── 数据结构 ─────────────────────────

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LlmProvider {
    pub id: String,
    pub name: String,
    pub api_type: String,
    pub api_base_url: String,
    pub api_key: String,
    pub model: String,
    pub model_options: Vec<String>,
}

impl Default for LlmProvider {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            api_type: "openai".into(),
            api_base_url: String::new(),
            api_key: String::new(),
            model: String::new(),
            model_options: Vec::new(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SttConfig {
    pub mode: String,
    pub provider_id: String,
    pub model: String,
    pub language: String,
}

impl Default for SttConfig {
    fn default() -> Self {
        Self {
            mode: "provider".into(),
            provider_id: String::new(),
            model: "whisper-1".into(),
            language: "zh".into(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TtsConfig {
    pub mode: String,
    pub provider_id: String,
    pub model: String,
    pub voice: String,
}

impl Default for TtsConfig {
    fn default() -> Self {
        Self {
            mode: "system".into(),
            provider_id: String::new(),
            model: "gpt-4o-mini-tts".into(),
            voice: "alloy".into(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LlmConfig {
    pub providers: Vec<LlmProvider>,
    pub active_provider_id: String,
    pub pet_name: String,
    pub system_prompt: String,
    pub kid_safe: bool,
    pub max_history: u32,
    pub temperature: f64,
    pub max_tokens: u32,
    pub reasoning_level: String,
    pub proxy: String,
    pub proxy_enabled: bool,
    pub stt: SttConfig,
    pub tts: TtsConfig,
}

impl Default for LlmConfig {
    fn default() -> Self {
        Self {
            providers: Vec::new(),
            active_provider_id: String::new(),
            pet_name: "小豆".into(),
            system_prompt: String::new(),
            kid_safe: true,
            max_history: 20,
            temperature: 0.8,
            max_tokens: 400,
            reasoning_level: String::new(),
            proxy: String::new(),
            proxy_enabled: false,
            stt: SttConfig::default(),
            tts: TtsConfig::default(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatboxImportResult {
    pub imported: usize,
    pub active_provider_id: String,
}

#[derive(Default)]
pub struct ChatTasks(Mutex<HashMap<String, CancellationToken>>);

// ───────────────────────── 存储与加密 ─────────────────────────

fn data_path(app: &AppHandle, name: &str) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(name))
}

fn secret(app: &AppHandle) -> Result<Fernet, String> {
    let path = data_path(app, "llm_secret.key")?;
    if path.exists() {
        let raw = fs::read_to_string(&path).map_err(|e| e.to_string())?;
        return Fernet::new(raw.trim()).ok_or_else(|| "密钥文件已损坏：llm_secret.key".to_string());
    }
    let key = Fernet::generate_key();
    fs::write(&path, &key).map_err(|e| e.to_string())?;
    Fernet::new(&key).ok_or_else(|| "生成密钥失败".to_string())
}

fn encrypt_key(f: &Fernet, plain: &str) -> String {
    if plain.is_empty() || plain.starts_with(ENC_PREFIX) {
        return plain.to_string();
    }
    format!("{ENC_PREFIX}{}", f.encrypt(plain.as_bytes()))
}

fn decrypt_key(f: &Fernet, stored: &str) -> String {
    match stored.strip_prefix(ENC_PREFIX) {
        Some(token) => f
            .decrypt(token.trim())
            .ok()
            .and_then(|b| String::from_utf8(b).ok())
            .unwrap_or_default(),
        None => stored.to_string(),
    }
}

pub fn mask_key(key: &str) -> String {
    if key.is_empty() {
        return String::new();
    }
    if key.chars().count() > 8 {
        let head: String = key.chars().take(6).collect();
        format!("{head}{MASK_SUFFIX}")
    } else {
        MASK_SUFFIX.to_string()
    }
}

fn is_masked(key: &str) -> bool {
    key.ends_with(MASK_SUFFIX)
}

fn gen_id() -> String {
    format!("p_{:08x}", rand::random::<u32>())
}

fn read_stored(app: &AppHandle) -> Result<LlmConfig, String> {
    let path = data_path(app, "llm.json")?;
    if !path.exists() {
        return Ok(LlmConfig::default());
    }
    let raw = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&raw).map_err(|e| format!("llm.json 解析失败：{e}"))
}

fn write_stored(app: &AppHandle, cfg: &LlmConfig) -> Result<(), String> {
    let path = data_path(app, "llm.json")?;
    let raw = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(path, raw).map_err(|e| e.to_string())
}

/// 读取配置，api key 为解密后的明文；仅限后端内部使用。
fn read_plain(app: &AppHandle) -> Result<LlmConfig, String> {
    let f = secret(app)?;
    let mut cfg = read_stored(app)?;
    for p in &mut cfg.providers {
        p.api_key = decrypt_key(&f, &p.api_key);
    }
    Ok(cfg)
}

fn normalize_api_type(t: &str) -> String {
    if t.trim().eq_ignore_ascii_case("anthropic") {
        "anthropic".into()
    } else {
        "openai".into()
    }
}

#[tauri::command]
pub async fn load_llm_config(app: AppHandle) -> Result<LlmConfig, String> {
    let f = secret(&app)?;
    let mut cfg = read_stored(&app)?;
    for p in &mut cfg.providers {
        p.api_key = mask_key(&decrypt_key(&f, &p.api_key));
    }
    Ok(cfg)
}

#[tauri::command]
pub async fn save_llm_config(app: AppHandle, config: LlmConfig) -> Result<(), String> {
    let f = secret(&app)?;
    let old = read_stored(&app).unwrap_or_default();
    let mut cfg = config;
    for p in &mut cfg.providers {
        p.id = p.id.trim().to_string();
        if p.id.is_empty() {
            p.id = gen_id();
        }
        p.api_type = normalize_api_type(&p.api_type);
        p.api_base_url = p.api_base_url.trim().to_string();
        let key = p.api_key.trim();
        p.api_key = if key.is_empty() {
            String::new()
        } else if is_masked(key) {
            old.providers
                .iter()
                .find(|o| o.id == p.id)
                .map(|o| o.api_key.clone())
                .unwrap_or_default()
        } else {
            encrypt_key(&f, key)
        };
    }
    write_stored(&app, &cfg)?;
    let _ = app.emit("llm-config-changed", ());
    Ok(())
}

// ───────────────────────── 聊天记录 ─────────────────────────

#[tauri::command]
pub async fn load_chat_history(app: AppHandle) -> Result<Vec<ChatMessage>, String> {
    let path = data_path(&app, "chat_history.json")?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    Ok(serde_json::from_str(&raw).unwrap_or_default())
}

#[tauri::command]
pub async fn save_chat_history(app: AppHandle, messages: Vec<ChatMessage>) -> Result<(), String> {
    let path = data_path(&app, "chat_history.json")?;
    let raw = serde_json::to_string(&messages).map_err(|e| e.to_string())?;
    fs::write(path, raw).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn clear_chat_history(app: AppHandle) -> Result<(), String> {
    let path = data_path(&app, "chat_history.json")?;
    if path.exists() {
        fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    let _ = app.emit("chat-history-cleared", ());
    Ok(())
}

// ───────────────────────── 供应商解析与 HTTP 基础 ─────────────────────────

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    OpenAi,
    Anthropic,
}

fn kind_of(p: &LlmProvider) -> Kind {
    if normalize_api_type(&p.api_type) == "anthropic" {
        Kind::Anthropic
    } else {
        Kind::OpenAi
    }
}

fn display_name(p: &LlmProvider) -> &str {
    if p.name.trim().is_empty() {
        &p.id
    } else {
        &p.name
    }
}

fn check_provider(p: &LlmProvider) -> Result<(), String> {
    if p.api_key.trim().is_empty() {
        return Err(format!("供应商「{}」还没填 API Key，请在设置里补上", display_name(p)));
    }
    if p.api_base_url.trim().is_empty() {
        return Err(format!("供应商「{}」还没填接口地址，请在设置里补上", display_name(p)));
    }
    Ok(())
}

fn resolve_provider(cfg: &LlmConfig, id: Option<&str>) -> Result<LlmProvider, String> {
    if cfg.providers.is_empty() {
        return Err(NO_PROVIDER_MSG.into());
    }
    let id = id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| cfg.active_provider_id.trim());
    let found = if id.is_empty() {
        cfg.providers.first()
    } else {
        cfg.providers.iter().find(|p| p.id == id)
    };
    let p = found.ok_or_else(|| "找不到所选的供应商，请在设置里重新选择".to_string())?;
    check_provider(p)?;
    Ok(p.clone())
}

/// 设置页传来的供应商：掩码 key 换成已存的明文。
fn resolve_input_provider(cfg: &LlmConfig, mut p: LlmProvider) -> Result<LlmProvider, String> {
    let key = p.api_key.trim().to_string();
    p.api_key = if is_masked(&key) {
        cfg.providers
            .iter()
            .find(|o| o.id == p.id)
            .map(|o| o.api_key.clone())
            .unwrap_or_default()
    } else {
        key
    };
    check_provider(&p)?;
    Ok(p)
}

fn build_client(cfg: &LlmConfig) -> Result<Client, String> {
    build_client_timeout(cfg, Duration::from_secs(120))
}

fn build_client_timeout(cfg: &LlmConfig, timeout: Duration) -> Result<Client, String> {
    let mut b = Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(15))
        .timeout(timeout);
    let proxy = cfg.proxy.trim();
    if cfg.proxy_enabled && !proxy.is_empty() {
        let proxy = reqwest::Proxy::all(proxy).map_err(|e| format!("代理地址无效：{e}"))?;
        b = b.proxy(proxy);
    }
    b.build().map_err(|e| format!("创建网络客户端失败：{e}"))
}

fn with_auth(rb: RequestBuilder, kind: Kind, key: &str) -> RequestBuilder {
    match kind {
        Kind::OpenAi => rb.bearer_auth(key),
        Kind::Anthropic => rb
            .header("x-api-key", key)
            .header("anthropic-version", ANTHROPIC_VERSION),
    }
}

fn trim_base(base: &str) -> String {
    base.trim().trim_end_matches('/').to_string()
}

pub fn openai_chat_url(base: &str) -> String {
    let base = trim_base(base);
    if base.ends_with("/chat/completions") {
        base
    } else if base.ends_with("/v1") {
        format!("{base}/chat/completions")
    } else {
        format!("{base}/v1/chat/completions")
    }
}

pub fn anthropic_messages_url(base: &str) -> String {
    let base = trim_base(base);
    if base.ends_with("/messages") {
        base
    } else if base.ends_with("/v1") {
        format!("{base}/messages")
    } else {
        format!("{base}/v1/messages")
    }
}

/// 归一到 `…/v1`，供 models / audio 接口使用。
pub fn v1_base(base: &str) -> String {
    let mut base = trim_base(base);
    for suffix in ["/chat/completions", "/messages"] {
        if let Some(stripped) = base.strip_suffix(suffix) {
            base = stripped.trim_end_matches('/').to_string();
            break;
        }
    }
    if base.ends_with("/v1") {
        base
    } else {
        format!("{base}/v1")
    }
}

fn clip(s: &str, max: usize) -> String {
    s.trim().chars().take(max).collect()
}

fn scrub(msg: &str, key: &str) -> String {
    let key = key.trim();
    if key.len() >= 8 {
        msg.replace(key, MASK_SUFFIX)
    } else {
        msg.to_string()
    }
}

enum SendError {
    Http(u16, String),
    Net(String),
}

impl SendError {
    fn text(&self) -> String {
        match self {
            SendError::Http(status, body) => {
                let body = clip(body, 300);
                if body.is_empty() {
                    format!("HTTP {status}")
                } else {
                    format!("HTTP {status}: {body}")
                }
            }
            SendError::Net(m) => m.clone(),
        }
    }
}

fn net_err(e: reqwest::Error) -> SendError {
    let e = e.without_url();
    let msg = if e.is_timeout() {
        "请求超时，请检查网络或代理".to_string()
    } else if e.is_connect() {
        format!("无法连接到服务器：{e}")
    } else {
        format!("网络请求失败：{e}")
    };
    SendError::Net(msg)
}

async fn check_status(resp: Response) -> Result<Response, SendError> {
    if resp.status().is_success() {
        return Ok(resp);
    }
    let status = resp.status().as_u16();
    let body = resp.text().await.unwrap_or_default();
    Err(SendError::Http(status, body))
}

async fn post_json(
    client: &Client,
    url: &str,
    kind: Kind,
    key: &str,
    payload: &Value,
) -> Result<Response, SendError> {
    let resp = with_auth(client.post(url), kind, key)
        .json(payload)
        .send()
        .await
        .map_err(net_err)?;
    check_status(resp).await
}

fn is_param_error(body: &str) -> bool {
    let b = body.to_lowercase();
    ["temperature", "max_tokens", "max_completion_tokens", "unsupported", "parameter"]
        .iter()
        .any(|k| b.contains(k))
}

// ───────────────────────── 请求构造 ─────────────────────────

struct Attempt {
    url: String,
    kind: Kind,
    full: Value,
    minimal: Option<Value>,
}

fn reasoning_effort(cfg: &LlmConfig) -> Option<String> {
    let level = cfg.reasoning_level.trim().to_lowercase();
    matches!(level.as_str(), "low" | "medium" | "high").then_some(level)
}

fn openai_payload(model: &str, msgs: &[ChatMessage], cfg: &LlmConfig, minimal: bool, stream: bool) -> Value {
    let messages: Vec<Value> = msgs
        .iter()
        .map(|m| json!({"role": m.role, "content": m.content}))
        .collect();
    let mut v = json!({"model": model, "messages": messages, "stream": stream});
    if !minimal {
        if cfg.temperature.is_finite() {
            v["temperature"] = json!(cfg.temperature);
        }
        if cfg.max_tokens > 0 {
            v["max_tokens"] = json!(cfg.max_tokens);
        }
    }
    if let Some(level) = reasoning_effort(cfg) {
        v["reasoning_effort"] = json!(level);
    }
    v
}

/// system 合并进独立字段，相邻同角色消息合并，且首条必须是 user。
fn build_anthropic_messages(msgs: &[ChatMessage]) -> (String, Vec<Value>) {
    let mut system: Vec<&str> = Vec::new();
    let mut merged: Vec<(&str, String)> = Vec::new();
    for m in msgs {
        let content = m.content.trim();
        if content.is_empty() {
            continue;
        }
        if m.role == "system" {
            system.push(content);
            continue;
        }
        let role = if m.role == "assistant" { "assistant" } else { "user" };
        match merged.last_mut() {
            Some((r, text)) if *r == role => {
                text.push_str("\n\n");
                text.push_str(content);
            }
            _ => merged.push((role, content.to_string())),
        }
    }
    let skip = merged.iter().take_while(|(r, _)| *r == "assistant").count();
    let messages = merged
        .into_iter()
        .skip(skip)
        .map(|(role, text)| json!({"role": role, "content": text}))
        .collect();
    (system.join("\n\n"), messages)
}

fn build_attempts(
    p: &LlmProvider,
    cfg: &LlmConfig,
    msgs: &[ChatMessage],
    stream: bool,
) -> Result<Vec<Attempt>, String> {
    let model = p.model.trim();
    if model.is_empty() {
        return Err(format!("供应商「{}」还没选模型，请在设置里补上", display_name(p)));
    }
    let openai = Attempt {
        url: openai_chat_url(&p.api_base_url),
        kind: Kind::OpenAi,
        full: openai_payload(model, msgs, cfg, false, stream),
        minimal: Some(openai_payload(model, msgs, cfg, true, stream)),
    };
    if kind_of(p) == Kind::OpenAi {
        return Ok(vec![openai]);
    }

    let (system, messages) = build_anthropic_messages(msgs);
    if messages.is_empty() {
        return Err("没有可发送的消息内容".into());
    }
    let max_tokens = if cfg.max_tokens > 0 { cfg.max_tokens } else { 1024 };
    let mut payload = json!({
        "model": model,
        "messages": messages,
        "max_tokens": max_tokens,
        "stream": stream,
    });
    if !system.is_empty() {
        payload["system"] = json!(system);
    }
    let anthropic = Attempt {
        url: anthropic_messages_url(&p.api_base_url),
        kind: Kind::Anthropic,
        full: payload,
        minimal: None,
    };
    Ok(vec![anthropic, openai])
}

/// 依次尝试；仅 HTTP 错误才回退到下一个，OpenAI 兼容请求遇参数类 400 时用精简载荷重试一次。
async fn send_attempts(
    client: &Client,
    key: &str,
    attempts: Vec<Attempt>,
) -> Result<(Response, Kind), SendError> {
    let total = attempts.len();
    let mut first_status: Option<u16> = None;
    for (i, a) in attempts.into_iter().enumerate() {
        let mut r = post_json(client, &a.url, a.kind, key, &a.full).await;
        let retry = matches!(&r, Err(SendError::Http(400, b)) if is_param_error(b));
        if let (true, Some(min)) = (retry, &a.minimal) {
            r = post_json(client, &a.url, a.kind, key, min).await;
        }
        match r {
            Ok(resp) => return Ok((resp, a.kind)),
            Err(SendError::Http(status, _)) if i + 1 < total => {
                first_status.get_or_insert(status);
            }
            Err(e) => {
                return Err(match first_status {
                    Some(s) => SendError::Net(format!("{}（Anthropic 接口先返回 HTTP {s}）", e.text())),
                    None => e,
                });
            }
        }
    }
    Err(SendError::Net("没有可用的请求".into()))
}

// ───────────────────────── 响应解析 ─────────────────────────

#[derive(Debug, PartialEq)]
pub enum SseItem {
    Data(String),
    Done,
    Other(String),
}

#[derive(Default)]
pub struct SseParser {
    buf: Vec<u8>,
}

impl SseParser {
    /// 按字节缓冲，只在整行（\n 结尾）后才解码，多字节字符不会被切断。
    pub fn feed(&mut self, bytes: &[u8]) -> Vec<SseItem> {
        self.buf.extend_from_slice(bytes);
        let mut out = Vec::new();
        while let Some(pos) = self.buf.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = self.buf.drain(..=pos).collect();
            if let Some(item) = parse_sse_line(&String::from_utf8_lossy(&line)) {
                out.push(item);
            }
        }
        out
    }

    pub fn finish(&mut self) -> Vec<SseItem> {
        let rest = std::mem::take(&mut self.buf);
        parse_sse_line(&String::from_utf8_lossy(&rest)).into_iter().collect()
    }
}

fn parse_sse_line(line: &str) -> Option<SseItem> {
    let line = line.trim_end_matches(['\r', '\n']);
    if line.trim().is_empty() {
        return None;
    }
    if let Some(rest) = line.strip_prefix("data:") {
        let data = rest.trim();
        return match data {
            "" => None,
            "[DONE]" => Some(SseItem::Done),
            _ => Some(SseItem::Data(data.to_string())),
        };
    }
    if line.starts_with(':') || ["event:", "id:", "retry:"].iter().any(|p| line.starts_with(p)) {
        return None;
    }
    Some(SseItem::Other(line.to_string()))
}

#[derive(Debug, PartialEq)]
enum Chunk {
    Delta(String),
    Stop,
    Error(String),
    Skip,
}

fn error_text(v: &Value) -> Option<String> {
    let e = v.get("error")?;
    if e.is_null() {
        return None;
    }
    let msg = e
        .get("message")
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| e.as_str().map(str::to_string))
        .unwrap_or_else(|| e.to_string());
    Some(clip(&msg, 300))
}

fn parse_chunk(kind: Kind, data: &str) -> Chunk {
    let Ok(v) = serde_json::from_str::<Value>(data) else {
        return Chunk::Skip;
    };
    if let Some(msg) = error_text(&v) {
        return Chunk::Error(msg);
    }
    match kind {
        Kind::OpenAi => v["choices"][0]["delta"]["content"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(|s| Chunk::Delta(s.to_string()))
            .unwrap_or(Chunk::Skip),
        Kind::Anthropic => match v["type"].as_str() {
            Some("message_stop") => Chunk::Stop,
            Some("content_block_delta") => v["delta"]["text"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(|s| Chunk::Delta(s.to_string()))
                .unwrap_or(Chunk::Skip),
            _ => Chunk::Skip,
        },
    }
}

fn content_to_text(c: &Value) -> String {
    match c {
        Value::String(s) => s.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter_map(|p| p.get("text").and_then(Value::as_str))
            .collect::<Vec<_>>()
            .join(""),
        _ => String::new(),
    }
}

/// 非流式整包响应：OpenAI `choices[0].message.content` 或 Anthropic `content[].text`。
fn parse_full_response(body: &str) -> Result<String, String> {
    let v: Value = serde_json::from_str(body.trim())
        .map_err(|_| format!("响应格式无法识别：{}", clip(body, 200)))?;
    if let Some(msg) = error_text(&v) {
        return Err(msg);
    }
    let openai = content_to_text(&v["choices"][0]["message"]["content"]);
    if !openai.is_empty() {
        return Ok(openai);
    }
    if v["content"].is_array() {
        let text: String = v["content"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|b| b["type"].as_str().map_or(true, |t| t == "text"))
            .filter_map(|b| b["text"].as_str())
            .collect();
        return Ok(text);
    }
    Ok(String::new())
}

// ───────────────────────── 流式聊天 ─────────────────────────

struct StreamCtx<'a> {
    app: &'a AppHandle,
    request_id: &'a str,
    kind: Kind,
    text: &'a mut String,
    saw_data: bool,
    raw: String,
}

impl StreamCtx<'_> {
    fn push(&mut self, delta: &str) {
        self.text.push_str(delta);
        let _ = self.app.emit(
            "llm://delta",
            json!({"requestId": self.request_id, "delta": delta}),
        );
    }

    /// 返回 true 表示流结束。
    fn handle(&mut self, item: SseItem) -> Result<bool, String> {
        match item {
            SseItem::Done => Ok(true),
            SseItem::Other(line) => {
                if self.raw.len() < 1_000_000 {
                    self.raw.push_str(&line);
                    self.raw.push('\n');
                }
                Ok(false)
            }
            SseItem::Data(data) => {
                self.saw_data = true;
                match parse_chunk(self.kind, &data) {
                    Chunk::Delta(d) => {
                        self.push(&d);
                        Ok(false)
                    }
                    Chunk::Stop => Ok(true),
                    Chunk::Error(m) => Err(m),
                    Chunk::Skip => Ok(false),
                }
            }
        }
    }
}

async fn consume_stream(
    resp: Response,
    kind: Kind,
    app: &AppHandle,
    request_id: &str,
    text: &mut String,
) -> Result<(), String> {
    let mut ctx = StreamCtx {
        app,
        request_id,
        kind,
        text,
        saw_data: false,
        raw: String::new(),
    };
    let mut parser = SseParser::default();
    let mut stream = resp.bytes_stream();
    let mut finished = false;
    while !finished {
        let Some(chunk) = stream.next().await else { break };
        let chunk = chunk.map_err(|e| net_err(e).text())?;
        for item in parser.feed(&chunk) {
            if ctx.handle(item)? {
                finished = true;
                break;
            }
        }
    }
    if !finished {
        for item in parser.finish() {
            if ctx.handle(item)? {
                break;
            }
        }
    }
    // 网关不支持流式时会直接回 JSON
    if !ctx.saw_data && ctx.text.is_empty() && !ctx.raw.trim().is_empty() {
        let full = parse_full_response(&ctx.raw)?;
        if !full.is_empty() {
            ctx.push(&full);
        }
    }
    if ctx.text.trim().is_empty() {
        return Err("模型没有返回内容（可能被过滤，或 max_tokens 太小）".into());
    }
    Ok(())
}

async fn chat_inner(
    app: &AppHandle,
    request_id: &str,
    messages: Vec<ChatMessage>,
    provider_id: Option<String>,
    text: &mut String,
    key_out: &mut String,
) -> Result<(), String> {
    let cfg = read_plain(app)?;
    let p = resolve_provider(&cfg, provider_id.as_deref())?;
    *key_out = p.api_key.clone();
    let client = build_client(&cfg)?;
    let attempts = build_attempts(&p, &cfg, &messages, true)?;
    let (resp, kind) = send_attempts(&client, &p.api_key, attempts)
        .await
        .map_err(|e| e.text())?;
    consume_stream(resp, kind, app, request_id, text).await
}

#[tauri::command]
pub fn chat_stream(
    app: AppHandle,
    tasks: State<'_, ChatTasks>,
    request_id: String,
    messages: Vec<ChatMessage>,
    provider_id: Option<String>,
) -> Result<(), String> {
    let token = CancellationToken::new();
    tasks
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(request_id.clone(), token.clone());

    tauri::async_runtime::spawn(async move {
        let mut text = String::new();
        let mut key = String::new();
        let outcome = tokio::select! {
            _ = token.cancelled() => None,
            r = chat_inner(&app, &request_id, messages, provider_id, &mut text, &mut key) => Some(r),
        };
        match outcome {
            Some(Err(msg)) => {
                let _ = app.emit(
                    "llm://error",
                    json!({"requestId": request_id, "message": scrub(&msg, &key)}),
                );
            }
            _ => {
                let _ = app.emit("llm://done", json!({"requestId": request_id, "text": text}));
            }
        }
        app.state::<ChatTasks>()
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&request_id);
    });
    Ok(())
}

#[tauri::command]
pub fn chat_cancel(tasks: State<'_, ChatTasks>, request_id: String) {
    let token = tasks
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&request_id);
    if let Some(t) = token {
        t.cancel();
    }
}

// ───────────────────────── 测试 / 模型列表 ─────────────────────────

#[tauri::command]
pub async fn llm_test(app: AppHandle, provider: LlmProvider) -> Result<String, String> {
    let cfg = read_plain(&app)?;
    let p = resolve_input_provider(&cfg, provider)?;
    let key = p.api_key.clone();
    run_test(&cfg, &p).await.map_err(|m| scrub(&m, &key))
}

async fn run_test(cfg: &LlmConfig, p: &LlmProvider) -> Result<String, String> {
    // 连通性探测用较短超时，避免按钮一直停在「测试中」像没反应
    let client = build_client_timeout(cfg, Duration::from_secs(30))?;
    let msgs = [ChatMessage {
        role: "user".into(),
        content: "请只回复 OK".into(),
    }];
    let attempts = build_attempts(p, cfg, &msgs, false)?;
    let (resp, _) = send_attempts(&client, &p.api_key, attempts)
        .await
        .map_err(|e| e.text())?;
    let body = resp.text().await.map_err(|e| net_err(e).text())?;
    let text = parse_full_response(&body)?;
    let text = clip(&text, 200);
    Ok(if text.is_empty() {
        "（模型返回为空，但连接正常）".into()
    } else {
        text
    })
}

#[tauri::command]
pub async fn llm_list_models(app: AppHandle, provider: LlmProvider) -> Result<Vec<String>, String> {
    let cfg = read_plain(&app)?;
    let p = resolve_input_provider(&cfg, provider)?;
    let key = p.api_key.clone();
    list_models(&cfg, &p).await.map_err(|m| scrub(&m, &key))
}

async fn list_models(cfg: &LlmConfig, p: &LlmProvider) -> Result<Vec<String>, String> {
    let client = build_client(cfg)?;
    let url = format!("{}/models", v1_base(&p.api_base_url));
    let resp = with_auth(client.get(url), kind_of(p), &p.api_key)
        .send()
        .await
        .map_err(|e| net_err(e).text())?;
    let resp = check_status(resp).await.map_err(|e| e.text())?;
    let v: Value = resp
        .json()
        .await
        .map_err(|e| format!("模型列表格式无法识别：{}", e.without_url()))?;
    let list = v["data"].as_array().or_else(|| v["models"].as_array());
    let mut ids: Vec<String> = list
        .into_iter()
        .flatten()
        .filter_map(|m| m["id"].as_str().or_else(|| m["name"].as_str()))
        .map(str::to_string)
        .collect();
    ids.sort();
    ids.dedup();
    Ok(ids)
}

// ───────────────────────── 语音 ─────────────────────────

fn audio_provider(cfg: &LlmConfig, provider_id: &str) -> Result<LlmProvider, String> {
    resolve_provider(cfg, Some(provider_id))
}

#[tauri::command]
pub async fn stt_transcribe(app: AppHandle, wav_base64: String) -> Result<String, String> {
    let cfg = read_plain(&app)?;
    let p = audio_provider(&cfg, &cfg.stt.provider_id)?;
    if kind_of(&p) == Kind::Anthropic {
        return Err("该供应商不支持语音识别，请在设置里选择 OpenAI 兼容的识别供应商".into());
    }
    let b64 = wav_base64.trim();
    let b64 = b64.split_once("base64,").map_or(b64, |(_, rest)| rest);
    let wav = B64.decode(b64).map_err(|e| format!("音频数据无效：{e}"))?;

    let part = multipart::Part::bytes(wav)
        .file_name("audio.wav")
        .mime_str("audio/wav")
        .map_err(|e| e.to_string())?;
    let mut form = multipart::Form::new()
        .part("file", part)
        .text("model", cfg.stt.model.clone())
        .text("response_format", "json");
    if !cfg.stt.language.trim().is_empty() {
        form = form.text("language", cfg.stt.language.trim().to_string());
    }

    let run = async {
        let client = build_client(&cfg)?;
        let url = format!("{}/audio/transcriptions", v1_base(&p.api_base_url));
        let resp = client
            .post(url)
            .bearer_auth(&p.api_key)
            .multipart(form)
            .send()
            .await
            .map_err(|e| net_err(e).text())?;
        let resp = check_status(resp).await.map_err(|e| e.text())?;
        let v: Value = resp
            .json()
            .await
            .map_err(|e| format!("识别结果格式无法识别：{}", e.without_url()))?;
        Ok::<String, String>(v["text"].as_str().unwrap_or_default().trim().to_string())
    };
    run.await.map_err(|m| scrub(&m, &p.api_key))
}

#[tauri::command]
pub async fn tts_synthesize(app: AppHandle, text: String) -> Result<String, String> {
    let cfg = read_plain(&app)?;
    let p = audio_provider(&cfg, &cfg.tts.provider_id)?;
    let run = async {
        let client = build_client(&cfg)?;
        let url = format!("{}/audio/speech", v1_base(&p.api_base_url));
        let payload = json!({
            "model": cfg.tts.model,
            "input": text,
            "voice": cfg.tts.voice,
            "response_format": "mp3",
        });
        let resp = post_json(&client, &url, Kind::OpenAi, &p.api_key, &payload)
            .await
            .map_err(|e| e.text())?;
        let bytes = resp.bytes().await.map_err(|e| net_err(e).text())?;
        Ok::<String, String>(B64.encode(bytes))
    };
    run.await.map_err(|m| scrub(&m, &p.api_key))
}

// ───────────────────────── 导入 ChatBox ─────────────────────────

fn str_field(v: &Value, key: &str) -> String {
    v[key].as_str().unwrap_or_default().trim().to_string()
}

#[tauri::command]
pub async fn import_chatbox_config(app: AppHandle, dir: String) -> Result<ChatboxImportResult, String> {
    let dir = PathBuf::from(dir.trim());
    let raw = fs::read_to_string(dir.join("config.json"))
        .map_err(|e| format!("读取 ChatBox 的 config.json 失败：{e}"))?;
    let src: Value = serde_json::from_str(&raw).map_err(|e| format!("ChatBox 的 config.json 解析失败：{e}"))?;
    let src_fernet = fs::read_to_string(dir.join(".secret_key"))
        .ok()
        .and_then(|k| Fernet::new(k.trim()));

    let ours = secret(&app)?;
    let mut cfg = read_stored(&app)?;
    let mut imported = 0;
    for item in src["providers"].as_array().into_iter().flatten() {
        if !item.is_object() {
            continue;
        }
        let stored_key = str_field(item, "api_key");
        let plain = match (&src_fernet, stored_key.starts_with(ENC_PREFIX)) {
            (Some(f), true) => decrypt_key(f, &stored_key),
            (None, true) => String::new(),
            _ => stored_key,
        };
        let mut id = str_field(item, "id");
        if id.is_empty() {
            id = gen_id();
        }
        let provider = LlmProvider {
            id: id.clone(),
            name: str_field(item, "name"),
            api_type: normalize_api_type(&str_field(item, "api_type")),
            api_base_url: str_field(item, "api_base_url"),
            api_key: encrypt_key(&ours, plain.trim()),
            model: str_field(item, "model"),
            model_options: item["model_options"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|m| m.as_str().map(str::to_string))
                .collect(),
        };
        match cfg.providers.iter_mut().find(|p| p.id == id) {
            Some(slot) => *slot = provider,
            None => cfg.providers.push(provider),
        }
        imported += 1;
    }

    let active_ok = cfg.providers.iter().any(|p| p.id == cfg.active_provider_id);
    if !active_ok {
        let theirs = str_field(&src, "llm_provider");
        cfg.active_provider_id = if cfg.providers.iter().any(|p| p.id == theirs) {
            theirs
        } else {
            cfg.providers.first().map(|p| p.id.clone()).unwrap_or_default()
        };
    }
    if let Some(proxy) = src["proxy"].as_str() {
        cfg.proxy = proxy.trim().to_string();
    }
    if let Some(enabled) = src["proxy_enabled"].as_bool() {
        cfg.proxy_enabled = enabled;
    }

    write_stored(&app, &cfg)?;
    let _ = app.emit("llm-config-changed", ());
    Ok(ChatboxImportResult {
        imported,
        active_provider_id: cfg.active_provider_id,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn openai_url() {
        assert_eq!(openai_chat_url("https://a.com/v1/chat/completions"), "https://a.com/v1/chat/completions");
        assert_eq!(openai_chat_url("https://a.com/v1"), "https://a.com/v1/chat/completions");
        assert_eq!(openai_chat_url("https://a.com/v1/"), "https://a.com/v1/chat/completions");
        assert_eq!(openai_chat_url("https://a.com"), "https://a.com/v1/chat/completions");
    }

    #[test]
    fn anthropic_url() {
        assert_eq!(anthropic_messages_url("https://a.com/v1/messages"), "https://a.com/v1/messages");
        assert_eq!(anthropic_messages_url("https://a.com/v1"), "https://a.com/v1/messages");
        assert_eq!(anthropic_messages_url("https://a.com/"), "https://a.com/v1/messages");
    }

    #[test]
    fn v1_base_normalize() {
        assert_eq!(v1_base("https://a.com"), "https://a.com/v1");
        assert_eq!(v1_base("https://a.com/v1/"), "https://a.com/v1");
        assert_eq!(v1_base("https://a.com/v1/chat/completions"), "https://a.com/v1");
        assert_eq!(v1_base("https://a.com/v1/messages"), "https://a.com/v1");
    }

    #[test]
    fn mask() {
        assert_eq!(mask_key(""), "");
        assert_eq!(mask_key("sk-12"), "****");
        assert_eq!(mask_key("sk-1234567890abcdef"), "sk-123****");
        assert!(is_masked("sk-123****"));
        assert!(!is_masked("sk-1234567890"));
    }

    #[test]
    fn fernet_roundtrip() {
        let f = Fernet::new(&Fernet::generate_key()).unwrap();
        let enc = encrypt_key(&f, "sk-secret");
        assert!(enc.starts_with(ENC_PREFIX));
        assert_eq!(encrypt_key(&f, &enc), enc);
        assert_eq!(decrypt_key(&f, &enc), "sk-secret");
        assert_eq!(decrypt_key(&f, "plain"), "plain");
        assert_eq!(decrypt_key(&f, "enc::garbage"), "");
    }

    #[test]
    fn sse_chunk_boundaries() {
        let mut p = SseParser::default();
        let mut items = p.feed(b"data: {\"a\":1}\r\nda");
        items.extend(p.feed(b"ta:{\"b\":2}\n\ndata: [DO"));
        items.extend(p.feed(b"NE]\n"));
        assert_eq!(
            items,
            vec![
                SseItem::Data("{\"a\":1}".into()),
                SseItem::Data("{\"b\":2}".into()),
                SseItem::Done,
            ]
        );
    }

    #[test]
    fn sse_utf8_split() {
        let line = "data: {\"t\":\"你好\"}\n".as_bytes();
        let cut = line.iter().position(|&b| b > 127).unwrap() + 1;
        let mut p = SseParser::default();
        let mut items = p.feed(&line[..cut]);
        items.extend(p.feed(&line[cut..]));
        assert_eq!(items, vec![SseItem::Data("{\"t\":\"你好\"}".into())]);
    }

    #[test]
    fn sse_finish_and_other() {
        let mut p = SseParser::default();
        assert_eq!(p.feed(b"event: x\n: ping\n{\"error\":1}\ndata:{\"z\":1}"), vec![SseItem::Other("{\"error\":1}".into())]);
        assert_eq!(p.finish(), vec![SseItem::Data("{\"z\":1}".into())]);
    }

    #[test]
    fn chunk_parsing() {
        assert_eq!(
            parse_chunk(Kind::OpenAi, r#"{"choices":[{"delta":{"content":"hi"}}]}"#),
            Chunk::Delta("hi".into())
        );
        assert_eq!(
            parse_chunk(Kind::OpenAi, r#"{"choices":[{"delta":{"reasoning_content":"x"}}]}"#),
            Chunk::Skip
        );
        assert_eq!(
            parse_chunk(Kind::Anthropic, r#"{"type":"content_block_delta","delta":{"type":"text_delta","text":"yo"}}"#),
            Chunk::Delta("yo".into())
        );
        assert_eq!(parse_chunk(Kind::Anthropic, r#"{"type":"message_stop"}"#), Chunk::Stop);
        assert_eq!(
            parse_chunk(Kind::Anthropic, r#"{"type":"error","error":{"message":"boom"}}"#),
            Chunk::Error("boom".into())
        );
    }

    #[test]
    fn full_response() {
        assert_eq!(
            parse_full_response(r#"{"choices":[{"message":{"content":"OK"}}]}"#).unwrap(),
            "OK"
        );
        assert_eq!(
            parse_full_response(r#"{"content":[{"type":"text","text":"A"},{"type":"text","text":"B"}]}"#).unwrap(),
            "AB"
        );
        assert!(parse_full_response(r#"{"error":{"message":"bad"}}"#).is_err());
    }

    #[test]
    fn anthropic_message_merge() {
        let m = |r: &str, c: &str| ChatMessage { role: r.into(), content: c.into() };
        let (system, msgs) = build_anthropic_messages(&[
            m("system", "a"),
            m("assistant", "hello"),
            m("user", "x"),
            m("user", "y"),
            m("system", "b"),
            m("assistant", "z"),
        ]);
        assert_eq!(system, "a\n\nb");
        assert_eq!(msgs.len(), 2);
        assert_eq!(msgs[0]["content"], "x\n\ny");
        assert_eq!(msgs[1]["role"], "assistant");
    }

    #[test]
    fn param_error_detect() {
        assert!(is_param_error(r#"{"error":"Unsupported parameter: temperature"}"#));
        assert!(!is_param_error(r#"{"error":"invalid api key"}"#));
    }
}
