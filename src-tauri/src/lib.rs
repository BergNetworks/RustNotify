mod commands;
mod fcm;
mod game_files;
mod mcs_proto;
mod notify;
mod proto;
mod rustplus_client;
mod state;
mod steam;

use std::sync::Arc;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, WindowEvent};

use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::INFO)
        .init();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        let app = app.clone();
                        let shortcut = *shortcut;
                        tauri::async_runtime::spawn(async move {
                            let state = app.state::<Arc<AppState>>().inner().clone();
                            commands::handle_keybind_fired(&app, &state, &shortcut).await;
                        });
                    }
                })
                .build(),
        )
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app data dir");
            let state = Arc::new(AppState::new(data_dir));
            app.manage(state.clone());

            {
                use tauri_plugin_global_shortcut::GlobalShortcutExt;
                let handle = app.handle().clone();
                let keybind_state = state.clone();
                tauri::async_runtime::block_on(async {
                    let store = keybind_state.store.lock().await;
                    for server in &store.servers {
                        for entity in &server.entities {
                            if let Some(keybind) = &entity.keybind {
                                if let Ok(shortcut) =
                                    keybind.parse::<tauri_plugin_global_shortcut::Shortcut>()
                                {
                                    let _ = handle.global_shortcut().register(shortcut);
                                }
                            }
                        }
                    }
                });
            }

            let app_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let already_registered = state.store.lock().await.fcm.is_some();
                if already_registered {
                    let _ = commands::ensure_fcm_ready(&app_handle, &state).await;
                }
            });

            let show_hide = MenuItem::with_id(app, "show", "Show RustNotify", true, None::<&str>)?;
            let link_steam =
                MenuItem::with_id(app, "link_steam", "Link Steam Account", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let separator = PredefinedMenuItem::separator(app)?;
            let tray_menu = Menu::with_items(app, &[&show_hide, &link_steam, &separator, &quit])?;

            TrayIconBuilder::with_id("main")
                .icon(notify::idle_icon())
                .tooltip("RustNotify")
                .menu(&tray_menu)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                        notify::mark_seen(app);
                    }
                    "link_steam" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = commands::link_steam_account(
                                app.clone(),
                                app.state::<Arc<AppState>>(),
                            )
                            .await;
                        });
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: tauri::tray::MouseButton::Left,
                        button_state: tauri::tray::MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                        notify::mark_seen(app);
                    }
                })
                .build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::Focused(true) = event {
                    notify::mark_seen(&window.app_handle().clone());
                }
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let app = window.app_handle().clone();
                    let window = window.clone();
                    let state = app.state::<Arc<AppState>>();
                    let (close_to_tray, confirm_before_exit) = state
                        .store
                        .try_lock()
                        .map(|store| (store.close_to_tray, store.confirm_before_exit))
                        .unwrap_or((true, false));
                    if close_to_tray {
                        let _ = window.hide();
                        api.prevent_close();
                    } else if confirm_before_exit {
                        api.prevent_close();
                        let _ = window.set_focus();
                        let _ = app.emit("request-exit-confirm", ());
                    } else {
                        app.exit(0);
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::link_steam_account,
            commands::submit_steam_token,
            commands::is_steam_linked,
            commands::list_servers,
            commands::remove_server,
            commands::connect_server,
            commands::disconnect_server,
            commands::get_server_status,
            commands::get_team_chat,
            commands::send_team_message,
            commands::get_clan_info,
            commands::get_clan_chat,
            commands::send_clan_message,
            commands::toggle_entity,
            commands::refresh_entity,
            commands::rename_entity,
            commands::detect_game_folder,
            commands::get_game_folder,
            commands::set_game_folder,
            commands::pick_game_folder,
            commands::get_item_icon,
            commands::set_entity_icon,
            commands::set_device_layout,
            commands::set_entity_content_scale,
            commands::get_confirm_before_exit,
            commands::set_confirm_before_exit,
            commands::get_close_to_tray,
            commands::set_close_to_tray,
            commands::get_onboarding_seen,
            commands::set_onboarding_seen,
            commands::get_accent_color,
            commands::set_accent_color,
            commands::reset_accent_color,
            commands::get_map_settings,
            commands::set_map_settings,
            commands::reset_map_settings,
            commands::exit_app,
            commands::get_team_info,
            commands::get_map,
            commands::get_map_markers,
            commands::get_avatar,
            commands::get_steam_profile,
            commands::get_streamer_mode,
            commands::set_streamer_mode,
            commands::get_notification_settings,
            commands::set_notification_settings,
            commands::get_death_history_limit,
            commands::set_death_history_limit,
            commands::clear_death_log,
            commands::add_custom_pin,
            commands::remove_custom_pin,
            commands::add_threshold_alert,
            commands::remove_threshold_alert,
            commands::notify_local,
            commands::get_server_order,
            commands::set_server_order,
            commands::get_ui_density,
            commands::set_ui_density,
            commands::set_server_custom_icon,
            commands::pick_custom_icon_file,
            commands::get_icon_fit,
            commands::set_icon_fit,
            commands::set_entity_keybind,
            commands::get_check_prerelease_updates,
            commands::set_check_prerelease_updates,
            commands::check_for_update,
            commands::install_pending_update,
            commands::get_show_monument_images,
            commands::set_show_monument_images,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
