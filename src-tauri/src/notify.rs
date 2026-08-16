use std::sync::atomic::Ordering;
use std::sync::Arc;

use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

use crate::state::AppState;

const TRAY_ID: &str = "main";

fn load_icon(bytes: &[u8]) -> tauri::image::Image<'static> {
    let decoded = image::load_from_memory(bytes)
        .expect("bundled tray icon should decode")
        .into_rgba8();
    let (width, height) = decoded.dimensions();
    tauri::image::Image::new_owned(decoded.into_raw(), width, height)
}

fn active_icon() -> tauri::image::Image<'static> {
    load_icon(include_bytes!("../icons/tray/logo.png"))
}

pub fn idle_icon() -> tauri::image::Image<'static> {
    load_icon(include_bytes!("../icons/tray/logo-grey.png"))
}

pub fn notify(app: &AppHandle, title: &str, body: &str) {
    let result = app.notification().builder().title(title).body(body).show();
    if let Err(err) = result {
        tracing::warn!("failed to show notification: {err}");
    }
    mark_unseen(app);
}

pub fn mark_unseen(app: &AppHandle) {
    let state = app.state::<Arc<AppState>>();
    state.has_unseen_notifications.store(true, Ordering::Relaxed);
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_icon(Some(active_icon()));
    }
}

pub fn mark_seen(app: &AppHandle) {
    let state = app.state::<Arc<AppState>>();
    state.has_unseen_notifications.store(false, Ordering::Relaxed);
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_icon(Some(idle_icon()));
    }
}
