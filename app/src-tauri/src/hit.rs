use serde::Deserialize;
use serde_json::json;
use std::{sync::Mutex, time::Duration};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Clone, Copy, Deserialize, Default)]
#[serde(default)]
pub struct HitRect {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

impl HitRect {
    fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x && x < self.x + self.w && y >= self.y && y < self.y + self.h
    }
}

struct Inner {
    regions: Vec<HitRect>,
    full: bool,
    /// 模式切换后强制重新下发一次穿透状态
    force: bool,
}

pub struct HitState(Mutex<Inner>);

impl Default for HitState {
    fn default() -> Self {
        Self(Mutex::new(Inner {
            regions: Vec::new(),
            full: true,
            force: true,
        }))
    }
}

impl HitState {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 回到前端上报之前的默认：陪玩整窗可点，工作模式全穿透。
    pub fn reset(&self, full: bool) {
        let mut s = self.lock();
        s.regions.clear();
        s.full = full;
        s.force = true;
    }

    fn set(&self, regions: Vec<HitRect>, full: bool) {
        let mut s = self.lock();
        s.regions = regions;
        s.full = full;
    }

    fn inside(&self, x: f64, y: f64) -> bool {
        let s = self.lock();
        s.full || s.regions.iter().any(|r| r.contains(x, y))
    }

    fn take_force(&self) -> bool {
        std::mem::replace(&mut self.lock().force, false)
    }
}

#[tauri::command]
pub fn set_hit_regions(state: State<'_, HitState>, regions: Vec<HitRect>, full: bool) {
    state.set(regions, full);
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last_ignore: Option<bool> = None;
        let mut last_cursor: Option<(f64, f64)> = None;
        loop {
            std::thread::sleep(Duration::from_millis(33));
            tick(&app, &mut last_ignore, &mut last_cursor);
        }
    });
}

fn tick(app: &AppHandle, last_ignore: &mut Option<bool>, last_cursor: &mut Option<(f64, f64)>) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let Ok(cursor) = app.cursor_position() else {
        return;
    };
    let (Ok(pos), Ok(scale)) = (win.inner_position(), win.scale_factor()) else {
        return;
    };
    if scale <= 0.0 {
        return;
    }
    let x = (cursor.x - pos.x as f64) / scale;
    let y = (cursor.y - pos.y as f64) / scale;

    let moved = match *last_cursor {
        Some((lx, ly)) => (x - lx).abs() >= 1.0 || (y - ly).abs() >= 1.0,
        None => true,
    };
    if moved {
        *last_cursor = Some((x, y));
        let _ = app.emit_to("main", "cursor-moved", json!({ "x": x, "y": y }));
    }

    let state = app.state::<HitState>();
    let ignore = !state.inside(x, y);
    let force = state.take_force();
    if force || *last_ignore != Some(ignore) {
        if win.set_ignore_cursor_events(ignore).is_ok() {
            *last_ignore = Some(ignore);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn region_contains() {
        let r = HitRect { x: 10.0, y: 10.0, w: 20.0, h: 20.0 };
        assert!(r.contains(10.0, 10.0));
        assert!(r.contains(29.9, 29.9));
        assert!(!r.contains(30.0, 15.0));
        assert!(!r.contains(5.0, 15.0));
    }

    #[test]
    fn default_and_reset() {
        let s = HitState::default();
        assert!(s.inside(-50.0, -50.0));
        s.reset(false);
        assert!(!s.inside(5.0, 5.0));
        s.set(vec![HitRect { x: 0.0, y: 0.0, w: 10.0, h: 10.0 }], false);
        assert!(s.inside(5.0, 5.0));
        assert!(!s.inside(50.0, 5.0));
    }
}
