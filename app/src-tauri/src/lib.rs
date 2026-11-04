use serde::{Deserialize, Serialize};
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

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PetConfig {
    body_color: String,
    eye_color: String,
    scale: f64,
    shape: String,
    opacity: f64,
    show_mouth: bool,
    child_name: String,
    #[serde(default = "default_mimic_pitch")]
    mimic_pitch: f64,
}

fn default_mimic_pitch() -> f64 {
    1.45
}

impl Default for PetConfig {
    fn default() -> Self {
        Self {
            body_color: "#1a1a1e".into(),
            eye_color: "#7dd3fc".into(),
            scale: 1.0,
            shape: "squircle".into(),
            opacity: 0.96,
            show_mouth: true,
            child_name: "宝贝".into(),
            mimic_pitch: 1.45,
        }
    }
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
        AppMode::Work => (160.0, 200.0),
        AppMode::Play => (320.0, 440.0),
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
                // Click-through: tray is the only way back to play.
                let _ = win.set_ignore_cursor_events(true);
                place_on_work_area(&win, &AppMode::Work);
            }
            AppMode::Play => {
                let _ = win.set_ignore_cursor_events(false);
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
        .inner_size(420.0, 720.0)
        .resizable(false)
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
    if let Some(win) = app.get_webview_window("main") {
        win.set_ignore_cursor_events(enabled)
            .map_err(|e| e.to_string())?;
    }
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
async fn load_pet_config(app: AppHandle) -> Result<PetConfig, String> {
    let path = config_path(&app)?;
    if !path.exists() {
        return Ok(PetConfig::default());
    }
    let raw = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_pet_config(app: AppHandle, config: PetConfig) -> Result<(), String> {
    let path = config_path(&app)?;
    let raw = serde_json::to_string_pretty(&config).map_err(|e| e.to_string())?;
    fs::write(&path, raw).map_err(|e| e.to_string())?;
    let _ = app.emit("config-changed", ());
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            set_mode,
            set_click_through,
            open_settings_window,
            quit_app,
            load_pet_config,
            save_pet_config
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
                let _ = win.set_ignore_cursor_events(false);
                place_on_work_area(&win, &AppMode::Play);
                let _ = win.set_focus();
                let _ = app.emit(
                    "mode-changed",
                    ModeChanged {
                        mode: AppMode::Play,
                    },
                );
            }

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
