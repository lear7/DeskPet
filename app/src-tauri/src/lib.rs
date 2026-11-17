mod hit;
mod llm;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum AppMode {
    Work,
    Play,
}

#[derive(Clone, Serialize)]
struct ModeChanged {
    mode: AppMode,
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("config.json"))
}

fn window_state_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("window.json"))
}

#[derive(Clone, Serialize, Deserialize, Default)]
struct WindowState {
    /// 物理像素：窗口左上角
    x: i32,
    y: i32,
}

/// Original play/work sizes shrunk to 70%. On ~27″ 4K-class panels, boost to 150% of that.
const SIZE_SHRINK: f64 = 0.70;
const SIZE_LARGE_4K_BOOST: f64 = 1.50;

fn base_mode_size(mode: &AppMode) -> (f64, f64) {
    match mode {
        AppMode::Work => (118.0 * SIZE_SHRINK, 132.0 * SIZE_SHRINK),
        AppMode::Play => (200.0 * SIZE_SHRINK, 236.0 * SIZE_SHRINK),
    }
}

fn is_4k_resolution(width: u32, height: u32) -> bool {
    let (long, short) = if width >= height {
        (width, height)
    } else {
        (height, width)
    };
    // 3840×2160 and near variants / scaled modes
    long >= 3600 && short >= 2000
}

/// Physical diagonal inches via GDI device caps when the driver reports real mm size.
#[cfg(windows)]
fn monitor_diagonal_inches(monitor: &tauri::Monitor) -> Option<f64> {
    use std::mem::zeroed;
    use windows_sys::core::BOOL;
    use windows_sys::Win32::Foundation::{LPARAM, RECT};
    use windows_sys::Win32::Graphics::Gdi::{
        CreateDCW, DeleteDC, EnumDisplayMonitors, GetDeviceCaps, GetMonitorInfoW, HDC, HMONITOR,
        HORZSIZE, MONITORINFOEXW, VERTSIZE,
    };

    struct Ctx {
        target: RECT,
        inches: Option<f64>,
    }

    let pos = monitor.position();
    let size = monitor.size();
    let mut ctx = Ctx {
        target: RECT {
            left: pos.x,
            top: pos.y,
            right: pos.x + size.width as i32,
            bottom: pos.y + size.height as i32,
        },
        inches: None,
    };

    unsafe extern "system" fn enum_proc(
        hmonitor: HMONITOR,
        _hdc: HDC,
        _lprc: *mut RECT,
        lparam: LPARAM,
    ) -> BOOL {
        let ctx = &mut *(lparam as *mut Ctx);
        let mut info: MONITORINFOEXW = zeroed();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        if GetMonitorInfoW(hmonitor, &mut info as *mut _ as *mut _) == 0 {
            return 1;
        }
        let r = info.monitorInfo.rcMonitor;
        if r.left != ctx.target.left
            || r.top != ctx.target.top
            || r.right != ctx.target.right
            || r.bottom != ctx.target.bottom
        {
            return 1;
        }

        // CreateDC("DISPLAY", \\.\DISPLAYn, ...) yields per-monitor mm on most drivers.
        let driver: Vec<u16> = "DISPLAY\0".encode_utf16().collect();
        let hdc = CreateDCW(
            driver.as_ptr(),
            info.szDevice.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
        );
        if hdc.is_null() {
            return 1;
        }
        let w_mm = GetDeviceCaps(hdc, HORZSIZE as i32);
        let h_mm = GetDeviceCaps(hdc, VERTSIZE as i32);
        DeleteDC(hdc);
        if w_mm > 0 && h_mm > 0 {
            let diag_mm = (w_mm as f64).hypot(h_mm as f64);
            ctx.inches = Some(diag_mm / 25.4);
            return 0; // stop enum
        }
        1
    }

    unsafe {
        EnumDisplayMonitors(
            std::ptr::null_mut(),
            std::ptr::null(),
            Some(enum_proc),
            &mut ctx as *mut _ as LPARAM,
        );
    }
    ctx.inches
}

#[cfg(not(windows))]
fn monitor_diagonal_inches(_monitor: &tauri::Monitor) -> Option<f64> {
    None
}

/// ~27″ 4K desktop panels: UHD resolution + diagonal ≈27″ (25–29). If mm is
/// unavailable, fall back to UHD + common Windows scale (125%–200%).
fn is_27inch_4k_class(monitor: &tauri::Monitor) -> bool {
    let size = monitor.size();
    if !is_4k_resolution(size.width, size.height) {
        return false;
    }
    if let Some(inches) = monitor_diagonal_inches(monitor) {
        return (25.0..=29.0).contains(&inches);
    }
    let scale = monitor.scale_factor();
    (1.25..=2.0).contains(&scale)
}

fn display_size_mul(monitor: &tauri::Monitor) -> f64 {
    if is_27inch_4k_class(monitor) {
        SIZE_LARGE_4K_BOOST
    } else {
        1.0
    }
}

fn mode_logical_size(mode: &AppMode, monitor: Option<&tauri::Monitor>) -> (f64, f64) {
    let (bw, bh) = base_mode_size(mode);
    let mul = monitor.map(display_size_mul).unwrap_or(1.0);
    ((bw * mul).round(), (bh * mul).round())
}

/// 右下角默认位：离边有呼吸空间，避开任务栏，别贴死屏幕角。
fn bottom_right_position(
    monitor: &tauri::Monitor,
    win_w: i32,
    win_h: i32,
) -> (i32, i32) {
    let scale = monitor.scale_factor();
    let screen = monitor.size();
    let pos = monitor.position();
    let margin_x = (148.0 * scale).round() as i32;
    let margin_y = (128.0 * scale).round() as i32;
    let x = pos.x + screen.width as i32 - win_w - margin_x;
    let y = pos.y + screen.height as i32 - win_h - margin_y;
    (x, y)
}

fn clamp_on_monitor(
    monitor: &tauri::Monitor,
    x: i32,
    y: i32,
    win_w: i32,
    win_h: i32,
) -> (i32, i32) {
    let scale = monitor.scale_factor();
    let screen = monitor.size();
    let pos = monitor.position();
    let pad = (24.0 * scale).round() as i32;
    let min_x = pos.x + pad;
    let min_y = pos.y + pad;
    let max_x = pos.x + screen.width as i32 - win_w - pad;
    let max_y = pos.y + screen.height as i32 - win_h - pad;
    let cx = if max_x >= min_x { x.clamp(min_x, max_x) } else { pos.x };
    let cy = if max_y >= min_y { y.clamp(min_y, max_y) } else { pos.y };
    (cx, cy)
}

fn pick_monitor_for_point(
    app: &AppHandle,
    x: i32,
    y: i32,
) -> Option<tauri::Monitor> {
    let Ok(monitors) = app.available_monitors() else {
        return None;
    };
    for m in monitors {
        let p = m.position();
        let s = m.size();
        if x >= p.x
            && y >= p.y
            && x < p.x + s.width as i32
            && y < p.y + s.height as i32
        {
            return Some(m);
        }
    }
    app.primary_monitor().ok().flatten()
}

fn apply_size_and_pos(win: &tauri::WebviewWindow, mode: &AppMode, x: i32, y: i32) {
    let monitor = win.current_monitor().ok().flatten();
    let (lw, lh) = mode_logical_size(mode, monitor.as_ref());
    let scale = win.scale_factor().unwrap_or(1.0);
    let w = (lw * scale).round() as i32;
    let h = (lh * scale).round() as i32;
    let (cx, cy) = if let Some(ref m) = monitor {
        clamp_on_monitor(m, x, y, w, h)
    } else {
        (x, y)
    };
    let _ = win.set_size(tauri::LogicalSize::new(lw, lh));
    let _ = win.set_position(tauri::PhysicalPosition::new(cx, cy));
}

fn place_default_bottom_right(win: &tauri::WebviewWindow, mode: &AppMode) {
    let monitor = win
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| win.primary_monitor().ok().flatten());
    let (lw, lh) = mode_logical_size(mode, monitor.as_ref());
    let Some(monitor) = monitor else {
        let _ = win.set_size(tauri::LogicalSize::new(lw, lh));
        return;
    };
    let scale = monitor.scale_factor();
    let w = (lw * scale).round() as i32;
    let h = (lh * scale).round() as i32;
    let (x, y) = bottom_right_position(&monitor, w, h);
    apply_size_and_pos(win, mode, x, y);
}

fn load_window_state(app: &AppHandle) -> Option<WindowState> {
    let path = window_state_path(app).ok()?;
    if !path.exists() {
        return None;
    }
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_window_state(app: &AppHandle) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let Ok(pos) = win.outer_position() else {
        return;
    };
    let state = WindowState { x: pos.x, y: pos.y };
    let Ok(path) = window_state_path(app) else {
        return;
    };
    if let Ok(raw) = serde_json::to_string_pretty(&state) {
        let _ = fs::write(path, raw);
    }
}

/// 启动：有上次位置就还原（并夹回屏幕内），否则右下角默认位。
fn restore_or_default(app: &AppHandle, win: &tauri::WebviewWindow, mode: &AppMode) {
    let scale = win.scale_factor().unwrap_or(1.0);

    if let Some(st) = load_window_state(app) {
        let probe_monitor = pick_monitor_for_point(app, st.x + 40, st.y + 40)
            .or_else(|| win.current_monitor().ok().flatten())
            .or_else(|| app.primary_monitor().ok().flatten());
        let (lw, lh) = mode_logical_size(mode, probe_monitor.as_ref());
        let w = (lw * scale).round() as i32;
        let h = (lh * scale).round() as i32;
        if let Some(m) = probe_monitor {
            let (x, y) = clamp_on_monitor(&m, st.x, st.y, w, h);
            apply_size_and_pos(win, mode, x, y);
            return;
        }
    }
    place_default_bottom_right(win, mode);
}

/// 切换模式时只改尺寸，尽量留在原地（锚定左上角）。
fn resize_in_place(win: &tauri::WebviewWindow, mode: &AppMode) {
    let Ok(pos) = win.outer_position() else {
        place_default_bottom_right(win, mode);
        return;
    };
    apply_size_and_pos(win, mode, pos.x, pos.y);
}

fn emit_mode(app: &AppHandle, mode: AppMode) {
    let _ = app.emit("mode-changed", ModeChanged { mode: mode.clone() });
    if let Some(win) = app.get_webview_window("main") {
        match mode {
            AppMode::Work => {
                app.state::<hit::HitState>().reset(false);
                resize_in_place(&win, &AppMode::Work);
            }
            AppMode::Play => {
                app.state::<hit::HitState>().reset(true);
                resize_in_place(&win, &AppMode::Play);
                let _ = win.set_focus();
            }
        }
        save_window_state(app);
    }
}

/// Windows deadlocks if WebviewWindowBuilder runs inside a sync command /
/// tray callback. Always create on a background thread.
fn open_settings(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        if let Some(win) = app.get_webview_window("settings") {
            let _ = win.show();
            let _ = win.set_focus();
            return;
        }

        let builder = WebviewWindowBuilder::new(
            &app,
            "settings",
            WebviewUrl::App("settings.html".into()),
        )
        .title("Desk Pet 设置")
        .inner_size(460.0, 700.0)
        .resizable(true)
        .min_inner_size(380.0, 480.0)
        .center()
        .always_on_top(true)
        .visible(true)
        .focused(true);

        if let Err(e) = builder.build() {
            eprintln!("failed to open settings window: {e}");
        }
    });
}

#[tauri::command]
async fn set_mode(app: AppHandle, mode: String) -> Result<(), String> {
    let m = match mode.as_str() {
        "play" => AppMode::Play,
        _ => AppMode::Work,
    };
    emit_mode(&app, m);
    Ok(())
}

#[tauri::command]
async fn set_click_through(app: AppHandle, enabled: bool) -> Result<(), String> {
    app.state::<hit::HitState>().reset(!enabled);
    Ok(())
}

#[tauri::command]
async fn open_settings_window(app: AppHandle) -> Result<(), String> {
    open_settings(&app);
    Ok(())
}

#[tauri::command]
async fn quit_app(app: AppHandle) {
    save_window_state(&app);
    app.exit(0);
}

#[tauri::command]
async fn load_pet_config(app: AppHandle) -> Result<Value, String> {
    let path = config_path(&app)?;
    if !path.exists() {
        return Ok(json!({}));
    }
    let raw = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_pet_config(app: AppHandle, config: Value) -> Result<(), String> {
    if !config.is_object() {
        return Err("配置必须是对象".into());
    }
    let path = config_path(&app)?;
    let raw = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(&path, raw).map_err(|e| e.to_string())?;
    let _ = app.emit("config-changed", ());
    Ok(())
}

/// Resize the main window keeping its bottom-center fixed, clamped to the monitor.
#[tauri::command]
async fn resize_main(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    if !(width.is_finite() && height.is_finite()) || width < 1.0 || height < 1.0 {
        return Err("无效的窗口尺寸".into());
    }
    let (width, height) = (width.min(4000.0), height.min(4000.0));
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    let scale = win.scale_factor().map_err(|e| e.to_string())?;
    let pos = win.outer_position().map_err(|e| e.to_string())?;
    let size = win.outer_size().map_err(|e| e.to_string())?;

    let nw = (width * scale).round() as i32;
    let nh = (height * scale).round() as i32;
    let mut x = pos.x + size.width as i32 / 2 - nw / 2;
    let mut y = pos.y + size.height as i32 - nh;

    if let Ok(Some(monitor)) = win.current_monitor() {
        let mp = monitor.position();
        let ms = monitor.size();
        x = x.min(mp.x + ms.width as i32 - nw).max(mp.x);
        y = y.min(mp.y + ms.height as i32 - nh).max(mp.y);
    }

    win.set_size(tauri::LogicalSize::new(width, height))
        .map_err(|e| e.to_string())?;
    win.set_position(tauri::PhysicalPosition::new(x, y))
        .map_err(|e| e.to_string())?;
    save_window_state(&app);
    Ok(())
}

/// Apply play-mode default size (70% base, ×1.5 on ~27″ 4K). Used by frontend boot / HMR.
#[tauri::command]
async fn apply_default_main_size(app: AppHandle) -> Result<(), String> {
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    resize_in_place(&win, &AppMode::Play);
    save_window_state(&app);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(hit::HitState::default())
        .manage(llm::ChatTasks::default())
        .invoke_handler(tauri::generate_handler![
            set_mode,
            set_click_through,
            open_settings_window,
            quit_app,
            load_pet_config,
            save_pet_config,
            resize_main,
            apply_default_main_size,
            hit::set_hit_regions,
            llm::load_llm_config,
            llm::save_llm_config,
            llm::chat_stream,
            llm::chat_cancel,
            llm::llm_test,
            llm::llm_list_models,
            llm::stt_transcribe,
            llm::tts_synthesize,
            llm::import_chatbox_config,
            llm::load_chat_history,
            llm::save_chat_history,
            llm::clear_chat_history
        ])
        .setup(|app| {
            let show_play = MenuItem::with_id(app, "play", "陪玩模式", true, None::<&str>)?;
            let show_work = MenuItem::with_id(app, "work", "工作模式", true, None::<&str>)?;
            let settings = MenuItem::with_id(app, "settings", "设置…", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_play, &show_work, &settings, &quit])?;

            let app_handle = app.handle().clone();
            let _tray = TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Desk Pet · 左键切换模式")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event({
                    let app_handle = app_handle.clone();
                    move |app, event| match event.id.as_ref() {
                        "play" => emit_mode(app, AppMode::Play),
                        "work" => emit_mode(app, AppMode::Work),
                        "settings" => open_settings(&app_handle),
                        "quit" => {
                            save_window_state(app);
                            app.exit(0);
                        }
                        _ => {}
                    }
                })
                .on_tray_icon_event({
                    let app_handle = app_handle.clone();
                    move |_tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            if let Some(win) = app_handle.get_webview_window("main") {
                                let _ = win.emit("tray-toggle", ());
                            }
                        }
                    }
                })
                .build(app)?;

            // Start in play mode; restore last spot or sit bottom-right with margin.
            if let Some(win) = app.get_webview_window("main") {
                // WebView2 defaults to opaque gray unless alpha is forced to 0.
                let _ = win.set_background_color(Some(tauri::window::Color(0, 0, 0, 0)));
                restore_or_default(app.handle(), &win, &AppMode::Play);
                let _ = win.set_focus();
                let _ = app.emit(
                    "mode-changed",
                    ModeChanged {
                        mode: AppMode::Play,
                    },
                );
            }

            hit::spawn(app.handle().clone());

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let RunEvent::WindowEvent { label, event, .. } = &event {
                if label == "main" {
                    match event {
                        WindowEvent::Moved(_)
                        | WindowEvent::CloseRequested { .. }
                        | WindowEvent::Destroyed => {
                            save_window_state(app);
                        }
                        _ => {}
                    }
                }
            }
            if matches!(event, RunEvent::Exit) {
                save_window_state(app);
            }
        });
}
