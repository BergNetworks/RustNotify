use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tokio::sync::Mutex as AsyncMutex;

use crate::rustplus_client::RustPlusClient;

#[derive(Clone, Serialize, Deserialize)]
pub struct FcmSave {
    pub registration: crate::fcm::FcmRegistration,
    pub expo_push_token: String,
    pub steam_auth_token: Option<String>,
    #[serde(default)]
    pub persistent_ids: Vec<String>,
}

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct PairedEntity {
    pub entity_id: u32,
    pub entity_type: i32,
    pub name: String,
    pub paired_at: i64,
    #[serde(default)]
    pub last_value: Option<bool>,
    #[serde(default)]
    pub last_alarm_message: Option<String>,
    #[serde(default)]
    pub last_alarm_at: Option<i64>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub grid_col: Option<u32>,
    #[serde(default)]
    pub grid_row: Option<u32>,
    #[serde(default)]
    pub grid_w: Option<u32>,
    #[serde(default)]
    pub grid_h: Option<u32>,
    #[serde(default)]
    pub content_scale: Option<i32>,
    #[serde(default)]
    pub threshold_alerts: Vec<ThresholdAlert>,
    #[serde(default)]
    pub keybind: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct ThresholdAlert {
    pub id: String,
    pub item_id: i32,
    pub threshold: i32,
    pub direction: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct CustomPin {
    pub id: String,
    pub x: f32,
    pub y: f32,
    pub label: String,
    pub created_at: i64,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct DeathRecord {
    pub steam_id: String,
    pub name: String,
    pub x: f32,
    pub y: f32,
    pub time: i64,
}

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct PairedServer {
    pub id: String,
    pub name: String,
    pub desc: String,
    pub img: String,
    pub logo: String,
    pub url: String,
    pub ip: String,
    pub port: String,
    pub player_id: u64,
    pub player_token: i32,
    pub paired_at: i64,
    #[serde(default)]
    pub entities: Vec<PairedEntity>,
    #[serde(default)]
    pub custom_pins: Vec<CustomPin>,
    #[serde(default)]
    pub death_log: Vec<DeathRecord>,
    #[serde(default)]
    pub custom_icon: Option<String>,
}

impl PairedServer {
    pub fn make_id(ip: &str, port: &str, player_id: u64) -> String {
        format!("{ip}:{port}:{player_id}")
    }
}

fn default_true() -> bool {
    true
}

#[derive(Clone, Serialize, Deserialize)]
pub struct NotificationSettings {
    #[serde(default = "default_true")]
    pub server_paired: bool,
    #[serde(default = "default_true")]
    pub entity_paired: bool,
    #[serde(default = "default_true")]
    pub alarms: bool,
    #[serde(default = "default_true")]
    pub team_death: bool,
    #[serde(default = "default_true")]
    pub storage_threshold: bool,
}

impl Default for NotificationSettings {
    fn default() -> Self {
        Self {
            server_paired: true,
            entity_paired: true,
            alarms: true,
            team_death: true,
            storage_threshold: true,
        }
    }
}

fn default_death_history_limit() -> u32 {
    20
}

#[derive(Clone, Serialize, Deserialize)]
pub struct MapSettings {
    #[serde(default)]
    pub grid_color: Option<String>,
    #[serde(default)]
    pub grid_text_color: Option<String>,
    #[serde(default)]
    pub monument_text_color: Option<String>,
    #[serde(default)]
    pub monument_dot_color: Option<String>,
    #[serde(default)]
    pub train_tunnel_color: Option<String>,
    #[serde(default)]
    pub monument_colors: HashMap<String, String>,
    #[serde(default = "default_true")]
    pub show_team: bool,
    #[serde(default = "default_true")]
    pub show_grid: bool,
    #[serde(default = "default_true")]
    pub show_monuments: bool,
    #[serde(default = "default_true")]
    pub show_train_tunnels: bool,
}

impl Default for MapSettings {
    fn default() -> Self {
        Self {
            grid_color: None,
            grid_text_color: None,
            monument_text_color: None,
            monument_dot_color: None,
            train_tunnel_color: None,
            monument_colors: HashMap::new(),
            show_team: true,
            show_grid: true,
            show_monuments: true,
            show_train_tunnels: true,
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Store {
    pub fcm: Option<FcmSave>,
    #[serde(default)]
    pub servers: Vec<PairedServer>,
    #[serde(default)]
    pub game_folder: Option<String>,
    #[serde(default = "default_true")]
    pub confirm_before_exit: bool,
    #[serde(default)]
    pub accent_color: Option<String>,
    #[serde(default)]
    pub map_settings: MapSettings,
    #[serde(default)]
    pub streamer_mode: bool,
    #[serde(default)]
    pub notification_settings: NotificationSettings,
    #[serde(default = "default_death_history_limit")]
    pub death_history_limit: u32,
    #[serde(default)]
    pub server_order: Vec<String>,
    #[serde(default = "default_ui_density")]
    pub ui_density: String,
    #[serde(default = "default_icon_fit")]
    pub icon_fit: String,
    #[serde(default = "default_true")]
    pub check_prerelease_updates: bool,
    #[serde(default = "default_true")]
    pub show_monument_images: bool,
    #[serde(default)]
    pub close_to_tray: bool,
    #[serde(default)]
    pub onboarding_seen: bool,
}

fn default_ui_density() -> String {
    "normal".to_string()
}

fn default_icon_fit() -> String {
    "cover".to_string()
}

impl Default for Store {
    fn default() -> Self {
        Self {
            fcm: None,
            servers: Vec::new(),
            game_folder: None,
            confirm_before_exit: true,
            accent_color: None,
            map_settings: MapSettings::default(),
            streamer_mode: false,
            notification_settings: NotificationSettings::default(),
            death_history_limit: 20,
            server_order: Vec::new(),
            ui_density: default_ui_density(),
            icon_fit: default_icon_fit(),
            check_prerelease_updates: true,
            show_monument_images: true,
            close_to_tray: false,
            onboarding_seen: false,
        }
    }
}

pub struct AppState {
    pub data_dir: PathBuf,
    pub store: AsyncMutex<Store>,
    pub clients: AsyncMutex<HashMap<String, Arc<RustPlusClient>>>,
    pub fcm_listener_running: std::sync::atomic::AtomicBool,
    pub http: reqwest::Client,
    pub last_alive_state: AsyncMutex<HashMap<(String, String), bool>>,
    pub pending_update: AsyncMutex<Option<tauri_plugin_updater::Update>>,
    pub has_unseen_notifications: std::sync::atomic::AtomicBool,
}

impl AppState {
    pub fn new(data_dir: PathBuf) -> Self {
        std::fs::create_dir_all(&data_dir).ok();
        let store = Self::load(&data_dir).unwrap_or_default();
        Self {
            data_dir,
            store: AsyncMutex::new(store),
            clients: AsyncMutex::new(HashMap::new()),
            fcm_listener_running: std::sync::atomic::AtomicBool::new(false),
            http: reqwest::Client::new(),
            last_alive_state: AsyncMutex::new(HashMap::new()),
            pending_update: AsyncMutex::new(None),
            has_unseen_notifications: std::sync::atomic::AtomicBool::new(false),
        }
    }

    fn store_path(data_dir: &PathBuf) -> PathBuf {
        data_dir.join("store.json")
    }

    fn load(data_dir: &PathBuf) -> Option<Store> {
        let bytes = std::fs::read(Self::store_path(data_dir)).ok()?;
        serde_json::from_slice(&bytes).ok()
    }

    pub async fn save(&self) {
        let store = self.store.lock().await;
        if let Ok(bytes) = serde_json::to_vec_pretty(&*store) {
            let _ = std::fs::write(Self::store_path(&self.data_dir), bytes);
        }
    }
}
