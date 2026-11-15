mod hit;
mod llm;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder,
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

fn place_on_work_area(win: &tauri::WebviewWindow, mode: &AppMode) {
    let Ok(Some(monitor)) = win.current_monitor() else {
        let _ = win.center();
        return;
    };
    let scale = monitor.scale_factor();
    let screen = monitor.size();
    let pos = monitor.position();
    let margin = (96.0 * scale) as i32;
    let (lw, lh) = match mode {
        // 紧凑窗口：身体几乎撑满，顶部只留薄气泡边，底部菜单与阴影分开
        AppMode::Work => (118.0, 132.0),
        AppMode::Play => (200.0, 236.0),
    };
    let w = (lw * scale) as i32;
    let h = (lh * scale) as i32;

    match mode {
        AppMode::Work => {
            // Bottom-right corner, clear of taskbar.
            let x = pos.x + screen.width as i32 - w - margin;
            let y = pos.y + screen.height as i32 - h - margin;
            let _ = win.set_size(tauri::LogicalSize::new(lw, lh));
            let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
        }
        AppMode::Play => {
            let mut x = pos.x + (screen.width as i32 - w) / 2;
            let mut y = pos.y + (screen.height as i32 - h) / 2;
            let min_x = pos.x + margin;
            let min_y = pos.y + margin;
            let max_x = pos.x + screen.width as i32 - w - margin;
            let max_y = pos.y + screen.height as i32 - h - margin;
            if max_x >= min_x {
                x = x.clamp(min_x, max_x);
            }
            if max_y >= min_y {
                y = y.clamp(min_y, max_y);
            }
            let _ = win.set_size(tauri::LogicalSize::new(lw, lh));
            let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
        }
    }
}

fn emit_mode(app: &AppHandle, mode: AppMode) {
    let _ = app.emit("mode-changed", ModeChanged { mode: mode.clone() });
    if let Some(win) = app.get_webview_window("main") {
        match mode {
            AppMode::Work => {
                // Click-through until the frontend reports the pet bbox.
                app.state::<hit::HitState>().reset(false);
                place_on_work_area(&win, &AppMode::Work);
            }
            AppMode::Play => {
                app.state::<hit::HitState>().reset(true);
                place_on_work_area(&win, &AppMode::Play);
                let _ = win.set_focus();
            }
        }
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
                        "quit" => app.exit(0),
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

            // Start in play mode so a child can interact immediately.
            if let Some(win) = app.get_webview_window("main") {
                // WebView2 defaults to opaque gray unless alpha is forced to 0.
                let _ = win.set_background_color(Some(tauri::window::Color(0, 0, 0, 0)));
                place_on_work_area(&win, &AppMode::Play);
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
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
