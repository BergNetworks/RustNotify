use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_updater::UpdaterExt;

use crate::fcm;
use crate::proto::{AppEntityPayload, AppInfo, AppTeamMessage, AppTime};
use crate::rustplus_client::RustPlusClient;
use crate::state::{
    AppState, CustomPin, DeathRecord, FcmSave, MapSettings, NotificationSettings, PairedServer,
    ThresholdAlert,
};

fn chrono_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or_default()
}

const PAIRING_WINDOW_LABEL: &str = "pairing";

fn to_err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn is_valid_hex_color(hex: &str) -> bool {
    hex.len() == 7 && hex.starts_with('#') && hex[1..].chars().all(|c| c.is_ascii_hexdigit())
}

const PAIRING_INIT_SCRIPT: &str = r#"
window.ReactNativeWebView = {
    postMessage: function(message) {
        console.log('[RustNotify] ReactNativeWebView.postMessage received:', message);
        try {
            var auth = JSON.parse(message);
            var token = auth && (auth.Token || auth.token);
            if (token && window.__TAURI__) {
                console.log('[RustNotify] submitting steam token to backend');
                window.__TAURI__.core.invoke('submit_steam_token', { token: token })
                    .then(function () { console.log('[RustNotify] submit_steam_token resolved'); })
                    .catch(function (e) { console.error('[RustNotify] submit_steam_token failed:', e); });
            } else {
                console.warn('[RustNotify] no token found in payload or Tauri API unavailable', auth, !!window.__TAURI__);
            }
        } catch (e) {
            console.error('[RustNotify] failed to parse postMessage payload:', e, message);
        }
    }
};
console.log('[RustNotify] ReactNativeWebView bridge installed');
"#;

pub async fn ensure_fcm_ready(app: &AppHandle, state: &Arc<AppState>) -> Result<(), String> {
    let already_registered = state.store.lock().await.fcm.is_some();

    if !already_registered {
        let registration = fcm::register_fcm(&state.http).await.map_err(to_err)?;
        let expo_push_token = fcm::get_expo_push_token(&state.http, &registration.fcm_token)
            .await
            .map_err(to_err)?;

        let mut store = state.store.lock().await;
        store.fcm = Some(FcmSave {
            registration,
            expo_push_token,
            steam_auth_token: None,
            persistent_ids: Vec::new(),
        });
        drop(store);
        state.save().await;
    }

    if !state
        .fcm_listener_running
        .swap(true, std::sync::atomic::Ordering::SeqCst)
    {
        let app_clone = app.clone();
        let state_clone = state.clone();
        tokio::spawn(async move {
            fcm::run_listener(app_clone, state_clone).await;
        });
    }

    Ok(())
}

#[tauri::command]
pub async fn link_steam_account(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let state = state.inner().clone();
    ensure_fcm_ready(&app, &state).await?;

    if let Some(existing) = app.get_webview_window(PAIRING_WINDOW_LABEL) {
        let _ = existing.close();
    }

    let window = WebviewWindowBuilder::new(
        &app,
        PAIRING_WINDOW_LABEL,
        WebviewUrl::External(fcm::steam_login_url().parse().map_err(to_err)?),
    )
    .title("Link Steam Account")
    .inner_size(480.0, 720.0)
    .initialization_script(PAIRING_INIT_SCRIPT)
    .build()
    .map_err(to_err)?;

    #[cfg(debug_assertions)]
    window.open_devtools();
    #[cfg(not(debug_assertions))]
    let _ = window;

    Ok(())
}

#[tauri::command]
pub async fn submit_steam_token(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    token: String,
) -> Result<(), String> {
    let state = state.inner().clone();

    let expo_push_token = {
        let store = state.store.lock().await;
        store
            .fcm
            .as_ref()
            .map(|f| f.expo_push_token.clone())
            .ok_or_else(|| "FCM is not registered yet".to_string())?
    };

    fcm::register_with_facepunch(&state.http, &token, &expo_push_token)
        .await
        .map_err(to_err)?;

    {
        let mut store = state.store.lock().await;
        if let Some(fcm) = store.fcm.as_mut() {
            fcm.steam_auth_token = Some(token);
        }
    }
    state.save().await;

    if let Some(window) = app.get_webview_window(PAIRING_WINDOW_LABEL) {
        let _ = window.close();
    }

    let _ = app.emit("steam-linked", ());
    let _ = crate::notify::notify(
        &app,
        "Steam Account Linked",
        "Pair a server or smart device in-game to see it appear here.",
    );

    Ok(())
}

#[tauri::command]
pub async fn is_steam_linked(state: State<'_, Arc<AppState>>) -> Result<bool, String> {
    let store = state.store.lock().await;
    Ok(store
        .fcm
        .as_ref()
        .map(|f| f.steam_auth_token.is_some())
        .unwrap_or(false))
}

#[tauri::command]
pub async fn list_servers(state: State<'_, Arc<AppState>>) -> Result<Vec<PairedServer>, String> {
    Ok(state.store.lock().await.servers.clone())
}

#[tauri::command]
pub async fn get_server_order(state: State<'_, Arc<AppState>>) -> Result<Vec<String>, String> {
    Ok(state.store.lock().await.server_order.clone())
}

#[tauri::command]
pub async fn remove_server(
    state: State<'_, Arc<AppState>>,
    server_id: String,
) -> Result<(), String> {
    let state = state.inner().clone();
    {
        let mut store = state.store.lock().await;
        store.servers.retain(|s| s.id != server_id);
    }
    state.clients.lock().await.remove(&server_id);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub async fn set_server_order(
    state: State<'_, Arc<AppState>>,
    order: Vec<String>,
) -> Result<(), String> {
    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    store.server_order = order;
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub async fn set_server_custom_icon(
    state: State<'_, Arc<AppState>>,
    server_id: String,
    icon: Option<String>,
) -> Result<(), String> {
    if let Some(value) = &icon {
        let valid = value.starts_with("http://") || value.starts_with("https://") || value.starts_with("data:image/");
        if !valid {
            return Err("Icon must be an http(s) URL or a picked image file".to_string());
        }
    }

    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    let server = store
        .servers
        .iter_mut()
        .find(|s| s.id == server_id)
        .ok_or_else(|| "unknown server".to_string())?;
    server.custom_icon = icon;
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub fn pick_custom_icon_file(app: AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let Some(picked) = app
        .dialog()
        .file()
        .add_filter("Images", &["png", "jpg", "jpeg", "gif", "webp", "bmp"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(to_err)?;

    const MAX_ICON_BYTES: u64 = 5 * 1024 * 1024;
    let metadata = std::fs::metadata(&path).map_err(to_err)?;
    if metadata.len() > MAX_ICON_BYTES {
        return Err("Image is too large (max 5MB).".to_string());
    }

    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("png").to_lowercase();
    let mime = match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        _ => "image/png",
    };

    let bytes = std::fs::read(&path).map_err(to_err)?;
    use base64::Engine;
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(Some(format!("data:{mime};base64,{encoded}")))
}

#[tauri::command]
pub async fn get_ui_density(state: State<'_, Arc<AppState>>) -> Result<String, String> {
    Ok(state.store.lock().await.ui_density.clone())
}

#[tauri::command]
pub async fn set_ui_density(
    state: State<'_, Arc<AppState>>,
    density: String,
) -> Result<(), String> {
    if !["compact", "normal", "spacious"].contains(&density.as_str()) {
        return Err("Invalid density value".to_string());
    }
    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    store.ui_density = density;
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub async fn get_icon_fit(state: State<'_, Arc<AppState>>) -> Result<String, String> {
    Ok(state.store.lock().await.icon_fit.clone())
}

#[tauri::command]
pub async fn set_icon_fit(state: State<'_, Arc<AppState>>, fit: String) -> Result<(), String> {
    if !["cover", "contain", "fill"].contains(&fit.as_str()) {
        return Err("Invalid fit value".to_string());
    }
    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    store.icon_fit = fit;
    drop(store);
    state.save().await;
    Ok(())
}

async fn get_client(
    app: &AppHandle,
    state: &Arc<AppState>,
    server_id: &str,
) -> Result<Arc<RustPlusClient>, String> {
    if let Some(client) = state.clients.lock().await.get(server_id) {
        return Ok(client.clone());
    }

    let server = {
        let store = state.store.lock().await;
        store
            .servers
            .iter()
            .find(|s| s.id == server_id)
            .cloned()
            .ok_or_else(|| "unknown server".to_string())?
    };

    let client = RustPlusClient::connect(&server.ip, &server.port, server.player_id, server.player_token)
        .await
        .map_err(to_err)?;

    let mut rx = client.subscribe_broadcasts();
    let app_clone = app.clone();
    let state_clone = state.clone();
    let server_id_owned = server.id.clone();
    tokio::spawn(async move {
        while let Ok(broadcast) = rx.recv().await {
            if let Some(team_info) = broadcast
                .team_changed
                .as_ref()
                .and_then(|t| t.team_info.as_ref())
            {
                handle_team_changed(&app_clone, &state_clone, &server_id_owned, team_info).await;
            }

            let _ = app_clone.emit(
                "rustplus-broadcast",
                &serde_json::json!({ "server_id": server_id_owned, "broadcast": broadcast }),
            );
        }
    });

    state
        .clients
        .lock()
        .await
        .insert(server.id.clone(), client.clone());

    Ok(client)
}

async fn handle_team_changed(
    app: &AppHandle,
    state: &Arc<AppState>,
    server_id: &str,
    team_info: &crate::proto::AppTeamInfo,
) {
    let mut newly_dead: Vec<(String, String, f32, f32)> = Vec::new();
    {
        let mut alive_state = state.last_alive_state.lock().await;
        for member in &team_info.members {
            let key = (server_id.to_string(), member.steam_id.to_string());
            let was_alive = alive_state.get(&key).copied().unwrap_or(true);
            if was_alive && !member.is_alive {
                newly_dead.push((
                    member.steam_id.to_string(),
                    member.name.clone(),
                    member.x,
                    member.y,
                ));
            }
            alive_state.insert(key, member.is_alive);
        }
    }
    if newly_dead.is_empty() {
        return;
    }

    let mut store = state.store.lock().await;
    let notify_enabled = store.notification_settings.team_death;
    let limit = store.death_history_limit.max(1) as usize;
    let Some(server) = store.servers.iter_mut().find(|s| s.id == server_id) else {
        return;
    };
    let now = chrono_now();
    for (steam_id, name, x, y) in &newly_dead {
        server.death_log.push(DeathRecord {
            steam_id: steam_id.clone(),
            name: name.clone(),
            x: *x,
            y: *y,
            time: now,
        });
    }
    let overflow = server.death_log.len().saturating_sub(limit);
    if overflow > 0 {
        server.death_log.drain(0..overflow);
    }
    drop(store);
    state.save().await;

    if notify_enabled {
        for (_, name, _, _) in &newly_dead {
            crate::notify::notify(app, "Team Member Died", &format!("{name} has died."));
        }
    }
    let _ = app.emit("death-log-updated", server_id);
}

#[tauri::command]
pub async fn connect_server(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    server_id: String,
) -> Result<(), String> {
    let state = state.inner().clone();
    get_client(&app, &state, &server_id).await?;
    Ok(())
}

#[tauri::command]
pub async fn disconnect_server(
    state: State<'_, Arc<AppState>>,
    server_id: String,
) -> Result<(), String> {
    state.clients.lock().await.remove(&server_id);
    Ok(())
}

#[derive(Serialize)]
pub struct ServerStatus {
    info: AppInfo,
    time: AppTime,
}

#[tauri::command]
pub async fn get_server_status(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    server_id: String,
) -> Result<ServerStatus, String> {
    let state = state.inner().clone();
    let client = get_client(&app, &state, &server_id).await?;
    let info = client.get_info().await.map_err(to_err)?;
    let time = client.get_time().await.map_err(to_err)?;
    Ok(ServerStatus { info, time })
}

#[tauri::command]
pub async fn get_team_chat(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    server_id: String,
) -> Result<Vec<AppTeamMessage>, String> {
    let state = state.inner().clone();
    let client = get_client(&app, &state, &server_id).await?;
    let chat = client.get_team_chat().await.map_err(to_err)?;
    Ok(chat.messages)
}

#[tauri::command]
pub async fn send_team_message(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    server_id: String,
    message: String,
) -> Result<(), String> {
    let state = state.inner().clone();
    let client = get_client(&app, &state, &server_id).await?;
    client.send_team_message(&message).await.map_err(to_err)
}

#[tauri::command]
pub async fn get_clan_info(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    server_id: String,
) -> Result<Option<crate::proto::ClanInfo>, String> {
    let state = state.inner().clone();
    let client = get_client(&app, &state, &server_id).await?;
    let resp = client.get_clan_info().await.map_err(to_err)?;
    Ok(resp.and_then(|c| c.clan_info))
}

#[tauri::command]
pub async fn get_clan_chat(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    server_id: String,
) -> Result<Vec<crate::proto::AppClanMessage>, String> {
    let state = state.inner().clone();
    let client = get_client(&app, &state, &server_id).await?;
    let chat = client.get_clan_chat().await.map_err(to_err)?;
    Ok(chat.messages)
}

#[tauri::command]
pub async fn send_clan_message(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    server_id: String,
    message: String,
) -> Result<(), String> {
    let state = state.inner().clone();
    let client = get_client(&app, &state, &server_id).await?;
    client.send_clan_message(&message).await.map_err(to_err)
}

#[tauri::command]
pub async fn toggle_entity(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    server_id: String,
    entity_id: u32,
    value: bool,
) -> Result<(), String> {
    let state = state.inner().clone();
    apply_entity_toggle(&app, &state, &server_id, entity_id, value).await
}

async fn apply_entity_toggle(
    app: &AppHandle,
    state: &Arc<AppState>,
    server_id: &str,
    entity_id: u32,
    value: bool,
) -> Result<(), String> {
    let client = get_client(app, state, server_id).await?;
    client
        .set_entity_value(entity_id, value)
        .await
        .map_err(to_err)?;

    let mut store = state.store.lock().await;
    if let Some(server) = store.servers.iter_mut().find(|s| s.id == server_id) {
        if let Some(entity) = server.entities.iter_mut().find(|e| e.entity_id == entity_id) {
            entity.last_value = Some(value);
        }
    }
    drop(store);
    state.save().await;

    let _ = app.emit(
        "entity-toggled",
        &serde_json::json!({ "server_id": server_id, "entity_id": entity_id, "value": value }),
    );
    Ok(())
}

pub async fn handle_keybind_fired(
    app: &AppHandle,
    state: &Arc<AppState>,
    shortcut: &tauri_plugin_global_shortcut::Shortcut,
) {
    let target = {
        let store = state.store.lock().await;
        store.servers.iter().find_map(|s| {
            s.entities
                .iter()
                .find(|e| {
                    e.keybind
                        .as_deref()
                        .and_then(|k| k.parse::<tauri_plugin_global_shortcut::Shortcut>().ok())
                        .is_some_and(|stored| &stored == shortcut)
                })
                .map(|e| (s.id.clone(), e.entity_id, e.last_value.unwrap_or(false)))
        })
    };
    let Some((server_id, entity_id, current_value)) = target else {
        return;
    };
    let _ = apply_entity_toggle(app, state, &server_id, entity_id, !current_value).await;
}

#[tauri::command]
pub async fn set_entity_keybind(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    server_id: String,
    entity_id: u32,
    keybind: Option<String>,
) -> Result<(), String> {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;

    let state = state.inner().clone();

    let new_shortcut = match &keybind {
        Some(s) => Some(
            s.parse::<tauri_plugin_global_shortcut::Shortcut>()
                .map_err(|_| "Couldn't recognize that key combination".to_string())?,
        ),
        None => None,
    };

    let old_keybind = {
        let mut store = state.store.lock().await;
        if let Some(new_str) = &keybind {
            let taken = store.servers.iter().any(|s| {
                s.entities.iter().any(|e| {
                    e.keybind.as_deref() == Some(new_str.as_str())
                        && !(s.id == server_id && e.entity_id == entity_id)
                })
            });
            if taken {
                return Err("That key combination is already assigned to another switch".to_string());
            }
        }
        let server = store
            .servers
            .iter_mut()
            .find(|s| s.id == server_id)
            .ok_or_else(|| "unknown server".to_string())?;
        let entity = server
            .entities
            .iter_mut()
            .find(|e| e.entity_id == entity_id)
            .ok_or_else(|| "unknown device".to_string())?;
        entity.keybind.clone()
    };

    let unchanged = old_keybind.as_deref() == keybind.as_deref();
    if let Some(shortcut) = new_shortcut {
        if !unchanged {
            app.global_shortcut().register(shortcut).map_err(|e| {
                format!("Couldn't register that hotkey (it may already be used by another app): {e}")
            })?;
        }
    }
    if !unchanged {
        if let Some(old_str) = &old_keybind {
            if let Ok(old_shortcut) = old_str.parse::<tauri_plugin_global_shortcut::Shortcut>() {
                let _ = app.global_shortcut().unregister(old_shortcut);
            }
        }
    }

    let mut store = state.store.lock().await;
    let server = store
        .servers
        .iter_mut()
        .find(|s| s.id == server_id)
        .ok_or_else(|| "unknown server".to_string())?;
    let entity = server
        .entities
        .iter_mut()
        .find(|e| e.entity_id == entity_id)
        .ok_or_else(|| "unknown device".to_string())?;
    entity.keybind = keybind;
    drop(store);
    state.save().await;

    Ok(())
}

#[tauri::command]
pub async fn refresh_entity(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    server_id: String,
    entity_id: u32,
) -> Result<AppEntityPayload, String> {
    let state = state.inner().clone();
    let client = get_client(&app, &state, &server_id).await?;

    let _ = client.set_subscription(entity_id, true).await;

    let info = client.get_entity_info(entity_id).await.map_err(to_err)?;
    let payload = info.payload.unwrap_or_default();

    let mut store = state.store.lock().await;
    if let Some(server) = store.servers.iter_mut().find(|s| s.id == server_id) {
        if let Some(entity) = server.entities.iter_mut().find(|e| e.entity_id == entity_id) {
            entity.last_value = Some(payload.value);
        }
    }
    drop(store);
    state.save().await;

    Ok(payload)
}

#[tauri::command]
pub async fn rename_entity(
    state: State<'_, Arc<AppState>>,
    server_id: String,
    entity_id: u32,
    name: String,
) -> Result<(), String> {
    let state = state.inner().clone();
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("Name cannot be empty".to_string());
    }

    let mut store = state.store.lock().await;
    let server = store
        .servers
        .iter_mut()
        .find(|s| s.id == server_id)
        .ok_or_else(|| "unknown server".to_string())?;
    let entity = server
        .entities
        .iter_mut()
        .find(|e| e.entity_id == entity_id)
        .ok_or_else(|| "unknown device".to_string())?;
    entity.name = name;
    drop(store);
    state.save().await;

    Ok(())
}

#[tauri::command]
pub async fn detect_game_folder() -> Result<Option<String>, String> {
    Ok(crate::game_files::detect_rust_install().map(|p| p.to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn get_game_folder(state: State<'_, Arc<AppState>>) -> Result<Option<String>, String> {
    Ok(state.store.lock().await.game_folder.clone())
}

#[tauri::command]
pub async fn set_game_folder(
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<(), String> {
    let state = state.inner().clone();
    if !crate::game_files::is_valid_rust_folder(std::path::Path::new(&path)) {
        return Err("That folder doesn't look like a Rust install (missing Bundles/items).".to_string());
    }

    let mut store = state.store.lock().await;
    store.game_folder = Some(path);
    drop(store);
    state.save().await;

    Ok(())
}

#[tauri::command]
pub fn pick_game_folder(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    let Some(picked) = app.dialog().file().blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(to_err)?;

    if !crate::game_files::is_valid_rust_folder(&path) {
        return Err("That folder doesn't look like a Rust install (missing Bundles/items).".to_string());
    }

    let path_string = path.to_string_lossy().to_string();
    let state = state.inner().clone();
    tauri::async_runtime::block_on(async {
        let mut store = state.store.lock().await;
        store.game_folder = Some(path_string.clone());
        drop(store);
        state.save().await;
    });

    Ok(Some(path_string))
}

#[tauri::command]
pub async fn get_item_icon(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    shortname: String,
) -> Result<Option<String>, String> {
    let state = state.inner().clone();
    let game_folder = state.store.lock().await.game_folder.clone();
    let Some(game_folder) = game_folder else {
        return Ok(None);
    };

    let cache_dir = app
        .path()
        .app_data_dir()
        .map_err(to_err)?
        .join("icon_cache");

    crate::game_files::get_or_cache_icon_base64(
        &cache_dir,
        std::path::Path::new(&game_folder),
        &shortname,
    )
    .map_err(to_err)
}

#[tauri::command]
pub async fn set_entity_icon(
    state: State<'_, Arc<AppState>>,
    server_id: String,
    entity_id: u32,
    shortname: Option<String>,
) -> Result<(), String> {
    if let Some(name) = shortname.as_deref() {
        if !crate::game_files::is_safe_shortname(name) {
            return Err("Invalid item shortname".to_string());
        }
    }

    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    let server = store
        .servers
        .iter_mut()
        .find(|s| s.id == server_id)
        .ok_or_else(|| "unknown server".to_string())?;
    let entity = server
        .entities
        .iter_mut()
        .find(|e| e.entity_id == entity_id)
        .ok_or_else(|| "unknown device".to_string())?;
    entity.icon = shortname;
    drop(store);
    state.save().await;
    Ok(())
}

#[derive(serde::Deserialize)]
pub struct DeviceLayoutUpdate {
    entity_id: u32,
    grid_col: u32,
    grid_row: u32,
    grid_w: u32,
    grid_h: u32,
}

#[tauri::command]
pub async fn set_device_layout(
    state: State<'_, Arc<AppState>>,
    server_id: String,
    updates: Vec<DeviceLayoutUpdate>,
) -> Result<(), String> {
    const MAX_GRID_COLS: u32 = 4;
    const MAX_GRID_SPAN: u32 = 4;

    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    let server = store
        .servers
        .iter_mut()
        .find(|s| s.id == server_id)
        .ok_or_else(|| "unknown server".to_string())?;

    for update in updates {
        if let Some(entity) = server
            .entities
            .iter_mut()
            .find(|e| e.entity_id == update.entity_id)
        {
            entity.grid_w = Some(update.grid_w.clamp(1, MAX_GRID_SPAN));
            entity.grid_h = Some(update.grid_h.clamp(1, MAX_GRID_SPAN));
            entity.grid_col = Some(update.grid_col.min(MAX_GRID_COLS - 1));
            entity.grid_row = Some(update.grid_row);
        }
    }
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub async fn set_entity_content_scale(
    state: State<'_, Arc<AppState>>,
    server_id: String,
    entity_id: u32,
    scale: i32,
) -> Result<(), String> {
    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    let server = store
        .servers
        .iter_mut()
        .find(|s| s.id == server_id)
        .ok_or_else(|| "unknown server".to_string())?;
    let entity = server
        .entities
        .iter_mut()
        .find(|e| e.entity_id == entity_id)
        .ok_or_else(|| "unknown device".to_string())?;
    entity.content_scale = Some(scale.clamp(-3, 3));
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub async fn get_confirm_before_exit(state: State<'_, Arc<AppState>>) -> Result<bool, String> {
    Ok(state.store.lock().await.confirm_before_exit)
}

#[tauri::command]
pub async fn set_confirm_before_exit(
    state: State<'_, Arc<AppState>>,
    value: bool,
) -> Result<(), String> {
    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    store.confirm_before_exit = value;
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub async fn get_close_to_tray(state: State<'_, Arc<AppState>>) -> Result<bool, String> {
    Ok(state.store.lock().await.close_to_tray)
}

#[tauri::command]
pub async fn set_close_to_tray(
    state: State<'_, Arc<AppState>>,
    value: bool,
) -> Result<(), String> {
    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    store.close_to_tray = value;
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub async fn get_onboarding_seen(state: State<'_, Arc<AppState>>) -> Result<bool, String> {
    Ok(state.store.lock().await.onboarding_seen)
}

#[tauri::command]
pub async fn set_onboarding_seen(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    store.onboarding_seen = true;
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub async fn get_accent_color(state: State<'_, Arc<AppState>>) -> Result<Option<String>, String> {
    Ok(state.store.lock().await.accent_color.clone())
}

#[tauri::command]
pub async fn set_accent_color(state: State<'_, Arc<AppState>>, hex: String) -> Result<(), String> {
    if !is_valid_hex_color(&hex) {
        return Err("Expected a hex color like #ce6b2c.".to_string());
    }

    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    store.accent_color = Some(hex);
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub async fn reset_accent_color(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    store.accent_color = None;
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub async fn get_map_settings(state: State<'_, Arc<AppState>>) -> Result<MapSettings, String> {
    Ok(state.store.lock().await.map_settings.clone())
}

#[tauri::command]
pub async fn set_map_settings(
    state: State<'_, Arc<AppState>>,
    settings: MapSettings,
) -> Result<(), String> {
    for hex in [
        &settings.grid_color,
        &settings.grid_text_color,
        &settings.monument_text_color,
        &settings.monument_dot_color,
        &settings.train_tunnel_color,
    ]
    .into_iter()
    .flatten()
    {
        if !is_valid_hex_color(hex) {
            return Err(format!("Invalid color: {hex}"));
        }
    }
    for hex in settings.monument_colors.values() {
        if !is_valid_hex_color(hex) {
            return Err(format!("Invalid color: {hex}"));
        }
    }

    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    store.map_settings = settings;
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub async fn reset_map_settings(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    store.map_settings = MapSettings::default();
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub fn exit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub async fn get_team_info(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    server_id: String,
) -> Result<crate::proto::AppTeamInfo, String> {
    let state = state.inner().clone();
    let client = get_client(&app, &state, &server_id).await?;
    client.get_team_info().await.map_err(to_err)
}

#[derive(Serialize)]
pub struct MapInfo {
    width: u32,
    height: u32,
    ocean_margin: i32,
    monuments: Vec<crate::proto::app_map::Monument>,
    image: String,
}

#[tauri::command]
pub async fn get_map(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    server_id: String,
) -> Result<MapInfo, String> {
    let state = state.inner().clone();
    let client = get_client(&app, &state, &server_id).await?;
    let map = client.get_map().await.map_err(to_err)?;

    use base64::Engine;
    let encoded = base64::engine::general_purpose::STANDARD.encode(&map.jpg_image);

    Ok(MapInfo {
        width: map.width,
        height: map.height,
        ocean_margin: map.ocean_margin,
        monuments: map.monuments,
        image: format!("data:image/jpeg;base64,{encoded}"),
    })
}

#[tauri::command]
pub async fn get_map_markers(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    server_id: String,
) -> Result<Vec<crate::proto::AppMarker>, String> {
    let state = state.inner().clone();
    let client = get_client(&app, &state, &server_id).await?;
    let markers = client.get_map_markers().await.map_err(to_err)?;
    Ok(markers.markers)
}

#[tauri::command]
pub async fn get_avatar(
    state: State<'_, Arc<AppState>>,
    steam_id: String,
) -> Result<Option<String>, String> {
    Ok(crate::steam::fetch_avatar_url(&state.http, &steam_id).await)
}

#[tauri::command]
pub async fn get_steam_profile(
    state: State<'_, Arc<AppState>>,
    steam_id: String,
) -> Result<Option<crate::steam::SteamProfile>, String> {
    Ok(crate::steam::fetch_profile(&state.http, &steam_id).await)
}

#[tauri::command]
pub async fn get_streamer_mode(state: State<'_, Arc<AppState>>) -> Result<bool, String> {
    Ok(state.store.lock().await.streamer_mode)
}

#[tauri::command]
pub async fn set_streamer_mode(
    state: State<'_, Arc<AppState>>,
    value: bool,
) -> Result<(), String> {
    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    store.streamer_mode = value;
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub async fn get_notification_settings(
    state: State<'_, Arc<AppState>>,
) -> Result<NotificationSettings, String> {
    Ok(state.store.lock().await.notification_settings.clone())
}

#[tauri::command]
pub async fn set_notification_settings(
    state: State<'_, Arc<AppState>>,
    settings: NotificationSettings,
) -> Result<(), String> {
    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    store.notification_settings = settings;
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub async fn get_death_history_limit(state: State<'_, Arc<AppState>>) -> Result<u32, String> {
    Ok(state.store.lock().await.death_history_limit)
}

#[tauri::command]
pub async fn set_death_history_limit(
    state: State<'_, Arc<AppState>>,
    limit: u32,
) -> Result<(), String> {
    let state = state.inner().clone();
    let limit = limit.clamp(1, 200);
    let mut store = state.store.lock().await;
    store.death_history_limit = limit;
    for server in store.servers.iter_mut() {
        let overflow = server.death_log.len().saturating_sub(limit as usize);
        if overflow > 0 {
            server.death_log.drain(0..overflow);
        }
    }
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub async fn clear_death_log(
    state: State<'_, Arc<AppState>>,
    server_id: String,
) -> Result<(), String> {
    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    let server = store
        .servers
        .iter_mut()
        .find(|s| s.id == server_id)
        .ok_or_else(|| "unknown server".to_string())?;
    server.death_log.clear();
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub async fn add_custom_pin(
    state: State<'_, Arc<AppState>>,
    server_id: String,
    x: f32,
    y: f32,
    label: String,
) -> Result<CustomPin, String> {
    let label = label.trim().to_string();
    if label.is_empty() {
        return Err("Label cannot be empty".to_string());
    }
    if label.len() > 60 {
        return Err("Label is too long".to_string());
    }

    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    let server = store
        .servers
        .iter_mut()
        .find(|s| s.id == server_id)
        .ok_or_else(|| "unknown server".to_string())?;

    let pin = CustomPin {
        id: uuid_v4(),
        x,
        y,
        label,
        created_at: chrono_now(),
    };
    server.custom_pins.push(pin.clone());
    drop(store);
    state.save().await;
    Ok(pin)
}

#[tauri::command]
pub async fn remove_custom_pin(
    state: State<'_, Arc<AppState>>,
    server_id: String,
    pin_id: String,
) -> Result<(), String> {
    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    let server = store
        .servers
        .iter_mut()
        .find(|s| s.id == server_id)
        .ok_or_else(|| "unknown server".to_string())?;
    server.custom_pins.retain(|p| p.id != pin_id);
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub async fn add_threshold_alert(
    state: State<'_, Arc<AppState>>,
    server_id: String,
    entity_id: u32,
    item_id: i32,
    threshold: i32,
    direction: String,
) -> Result<ThresholdAlert, String> {
    if direction != "below" && direction != "above" {
        return Err("direction must be \"below\" or \"above\"".to_string());
    }
    if threshold < 0 {
        return Err("threshold cannot be negative".to_string());
    }

    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    let server = store
        .servers
        .iter_mut()
        .find(|s| s.id == server_id)
        .ok_or_else(|| "unknown server".to_string())?;
    let entity = server
        .entities
        .iter_mut()
        .find(|e| e.entity_id == entity_id)
        .ok_or_else(|| "unknown device".to_string())?;

    let alert = ThresholdAlert {
        id: uuid_v4(),
        item_id,
        threshold,
        direction,
    };
    entity.threshold_alerts.push(alert.clone());
    drop(store);
    state.save().await;
    Ok(alert)
}

#[tauri::command]
pub async fn remove_threshold_alert(
    state: State<'_, Arc<AppState>>,
    server_id: String,
    entity_id: u32,
    alert_id: String,
) -> Result<(), String> {
    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    let server = store
        .servers
        .iter_mut()
        .find(|s| s.id == server_id)
        .ok_or_else(|| "unknown server".to_string())?;
    let entity = server
        .entities
        .iter_mut()
        .find(|e| e.entity_id == entity_id)
        .ok_or_else(|| "unknown device".to_string())?;
    entity.threshold_alerts.retain(|a| a.id != alert_id);
    drop(store);
    state.save().await;
    Ok(())
}

#[tauri::command]
pub fn notify_local(app: AppHandle, title: String, body: String) {
    let title: String = title.chars().take(200).collect();
    let body: String = body.chars().take(1000).collect();
    crate::notify::notify(&app, &title, &body);
}

fn uuid_v4() -> String {
    uuid::Uuid::new_v4().to_string()
}

const GITHUB_REPO: &str = "BergNetworks/RustNotify";

#[tauri::command]
pub async fn get_check_prerelease_updates(state: State<'_, Arc<AppState>>) -> Result<bool, String> {
    Ok(state.store.lock().await.check_prerelease_updates)
}

#[tauri::command]
pub async fn set_check_prerelease_updates(
    state: State<'_, Arc<AppState>>,
    value: bool,
) -> Result<(), String> {
    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    store.check_prerelease_updates = value;
    drop(store);
    state.save().await;
    Ok(())
}

#[derive(Deserialize)]
struct GhRelease {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    created_at: String,
}

async fn resolve_update_endpoint(
    http: &reqwest::Client,
    include_prerelease: bool,
) -> Result<reqwest::Url, String> {
    let stable = reqwest::Url::parse(&format!(
        "https://github.com/{GITHUB_REPO}/releases/latest/download/latest.json"
    ))
    .map_err(|e| e.to_string())?;

    if !include_prerelease {
        return Ok(stable);
    }

    let releases: Vec<GhRelease> = http
        .get(format!("https://api.github.com/repos/{GITHUB_REPO}/releases"))
        .header("User-Agent", "RustNotify-Updater")
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;

    let newest = releases
        .into_iter()
        .filter(|r| !r.draft)
        .max_by(|a, b| a.created_at.cmp(&b.created_at));

    match newest {
        Some(r) => reqwest::Url::parse(&format!(
            "https://github.com/{GITHUB_REPO}/releases/download/{}/latest.json",
            r.tag_name
        ))
        .map_err(|e| e.to_string()),
        None => Ok(stable),
    }
}

#[derive(Serialize)]
pub struct UpdateInfo {
    pub version: String,
    pub notes: Option<String>,
}

#[tauri::command]
pub async fn check_for_update(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<Option<UpdateInfo>, String> {
    let include_prerelease = state.store.lock().await.check_prerelease_updates;
    let endpoint = resolve_update_endpoint(&state.http, include_prerelease).await?;

    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|e| e.to_string())?
        .build()
        .map_err(|e| e.to_string())?;

    let update = updater.check().await.map_err(|e| e.to_string())?;

    let info = update.as_ref().map(|u| UpdateInfo {
        version: u.version.clone(),
        notes: u.body.clone(),
    });

    *state.pending_update.lock().await = update;
    Ok(info)
}

#[tauri::command]
pub async fn install_pending_update(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let update = state
        .pending_update
        .lock()
        .await
        .take()
        .ok_or_else(|| "No update available to install.".to_string())?;

    update
        .download_and_install(|_chunk, _total| {}, || {})
        .await
        .map_err(|e| e.to_string())?;

    app.request_restart();
    Ok(())
}

#[tauri::command]
pub async fn get_show_monument_images(state: State<'_, Arc<AppState>>) -> Result<bool, String> {
    Ok(state.store.lock().await.show_monument_images)
}

#[tauri::command]
pub async fn set_show_monument_images(
    state: State<'_, Arc<AppState>>,
    value: bool,
) -> Result<(), String> {
    let state = state.inner().clone();
    let mut store = state.store.lock().await;
    store.show_monument_images = value;
    drop(store);
    state.save().await;
    Ok(())
}
