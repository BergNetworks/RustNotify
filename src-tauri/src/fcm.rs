use std::sync::Arc;
use std::time::Duration;

use prost::Message as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;

use crate::mcs_proto::DataMessageStanza;
use crate::state::{AppState, FcmSave, PairedEntity, PairedServer};

const FIREBASE_API_KEY: &str = "AIzaSyB5y2y-Tzqb4-I4Qnlsh_9naYv_TD8pCvY";
const FIREBASE_PROJECT_ID: &str = "rust-companion-app";
const FIREBASE_APP_ID: &str = "1:976529667804:android:d6f1ddeb4403b338fea619";
const GCM_SENDER_ID: &str = "976529667804";
const ANDROID_PACKAGE_NAME: &str = "com.facepunch.rust.companion";
const ANDROID_PACKAGE_CERT: &str = "E28D05345FB78A7A1A63D70F4A302DBF426CA5AD";
const EXPO_APP_ID: &str = "com.facepunch.rust.companion";
const EXPO_PROJECT_ID: &str = "49451aca-a822-41e6-ad59-955718d0ff9c";
const DEVICE_ID: &str = "rustnotify";
const COMPANION_REGISTER_URL: &str = "https://companion-rust.facepunch.com/api/push/register";
const STEAM_LOGIN_URL: &str = "https://companion-rust.facepunch.com/login";
const FIREBASE_CLIENT_HEADER: &str = "android-min-sdk/23 fire-core/20.0.0 device-name/a21snnxx device-brand/samsung device-model/a21s android-installer/com.android.vending fire-android/30 fire-installations/17.0.0 fire-fcm/22.0.0 android-platform/ kotlin/1.9.23 android-target-sdk/34";
const USER_AGENT: &str = "Dalvik/2.1.0 (Linux; U; Android 11; SM-A217F Build/RP1A.200720.012)";

#[derive(thiserror::Error, Debug)]
pub enum FcmError {
    #[error("gcm/fcm registration failed: {0}")]
    Register(#[from] fcm_push_listener::Error),
    #[error("http request failed: {0}")]
    Http(#[from] reqwest::Error),
    #[error("unexpected response from {0}")]
    UnexpectedResponse(&'static str),
    #[error("gcm register3 rejected the request: {0}")]
    Rejected(String),
    #[error("io error: {0}")]
    Io(#[from] std::io::Error),
    #[error("protobuf decode error: {0}")]
    Decode(#[from] prost::DecodeError),
    #[error("mcs message length {0} exceeds sanity limit")]
    MessageTooLarge(usize),
}

#[derive(Clone, Serialize, Deserialize)]
pub struct FcmRegistration {
    pub gcm: fcm_push_listener::Session,
    pub fcm_token: String,
}

pub fn steam_login_url() -> &'static str {
    STEAM_LOGIN_URL
}

fn generate_firebase_fid() -> String {
    use base64::engine::general_purpose::URL_SAFE_NO_PAD as Base64;
    use base64::engine::Engine;
    use rand::RngCore;

    let mut fid = [0u8; 17];
    rand::rng().fill_bytes(&mut fid);
    fid[0] = 0b01110000 | (fid[0] & 0b00001111);
    Base64.encode(fid)
}

async fn install_request(http: &reqwest::Client) -> Result<String, FcmError> {
    let fid = generate_firebase_fid();

    #[derive(serde::Serialize)]
    struct Req<'a> {
        fid: &'a str,
        #[serde(rename = "appId")]
        app_id: &'a str,
        #[serde(rename = "authVersion")]
        auth_version: &'a str,
        #[serde(rename = "sdkVersion")]
        sdk_version: &'a str,
    }

    let body = Req {
        fid: &fid,
        app_id: FIREBASE_APP_ID,
        auth_version: "FIS_v2",
        sdk_version: "a:17.0.0",
    };

    let url = format!(
        "https://firebaseinstallations.googleapis.com/v1/projects/{FIREBASE_PROJECT_ID}/installations"
    );
    let response: Value = http
        .post(url)
        .header("Accept", "application/json")
        .header("X-Android-Package", ANDROID_PACKAGE_NAME)
        .header("X-Android-Cert", ANDROID_PACKAGE_CERT)
        .header("x-firebase-client", FIREBASE_CLIENT_HEADER)
        .header("x-firebase-client-log-type", "3")
        .header("x-goog-api-key", FIREBASE_API_KEY)
        .header("User-Agent", USER_AGENT)
        .json(&body)
        .send()
        .await?
        .json()
        .await?;

    response
        .get("authToken")
        .and_then(|a| a.get("token"))
        .and_then(|t| t.as_str())
        .map(String::from)
        .ok_or(FcmError::UnexpectedResponse("firebase installations"))
}

async fn gcm_register_request(
    http: &reqwest::Client,
    android_id: i64,
    security_token: u64,
    install_token: &str,
) -> Result<String, FcmError> {
    let android_id_str = android_id.to_string();
    let auth_header = format!("AidLogin {android_id_str}:{security_token}");

    let form: &[(&str, &str)] = &[
        ("device", &android_id_str),
        ("app", ANDROID_PACKAGE_NAME),
        ("cert", ANDROID_PACKAGE_CERT),
        ("app_ver", "1"),
        ("X-subtype", GCM_SENDER_ID),
        ("X-app_ver", "1"),
        ("X-osv", "29"),
        ("X-cliv", "fiid-21.1.1"),
        ("X-gmsv", "220217001"),
        ("X-scope", "*"),
        ("X-Goog-Firebase-Installations-Auth", install_token),
        ("X-gms_app_id", FIREBASE_APP_ID),
        ("X-Firebase-Client", FIREBASE_CLIENT_HEADER),
        ("X-Firebase-Client-Log-Type", "1"),
        ("X-app_ver_name", "1"),
        ("target_ver", "31"),
        ("sender", GCM_SENDER_ID),
    ];

    let response = http
        .post("https://android.clients.google.com/c2dm/register3")
        .header("Authorization", auth_header)
        .form(form)
        .send()
        .await?;

    let text = response.text().await?;
    if text.contains("Error") {
        return Err(FcmError::Rejected(text));
    }

    text.split('=')
        .nth(1)
        .map(|s| s.to_string())
        .ok_or(FcmError::UnexpectedResponse("gcm register3"))
}

pub async fn register_fcm(http: &reqwest::Client) -> Result<FcmRegistration, FcmError> {
    let gcm_session = fcm_push_listener::Session::create(http).await?;
    let install_token = install_request(http).await?;

    const MAX_ATTEMPTS: u32 = 6;
    let mut fcm_token = None;
    let mut last_err = None;
    for attempt in 1..=MAX_ATTEMPTS {
        match gcm_register_request(
            http,
            gcm_session.android_id,
            gcm_session.security_token,
            &install_token,
        )
        .await
        {
            Ok(token) => {
                fcm_token = Some(token);
                break;
            }
            Err(err) => {
                tracing::warn!("gcm register3 attempt {attempt} failed: {err}");
                last_err = Some(err);
                if attempt < MAX_ATTEMPTS {
                    tokio::time::sleep(Duration::from_millis(1000)).await;
                }
            }
        }
    }
    let fcm_token =
        fcm_token.ok_or_else(|| last_err.expect("loop always sets last_err before exiting"))?;

    Ok(FcmRegistration {
        gcm: gcm_session,
        fcm_token,
    })
}

pub async fn get_expo_push_token(
    http: &reqwest::Client,
    fcm_token: &str,
) -> Result<String, FcmError> {
    #[derive(serde::Serialize)]
    struct Req<'a> {
        r#type: &'a str,
        #[serde(rename = "deviceId")]
        device_id: String,
        development: bool,
        #[serde(rename = "appId")]
        app_id: &'a str,
        #[serde(rename = "deviceToken")]
        device_token: &'a str,
        #[serde(rename = "projectId")]
        project_id: &'a str,
    }

    let body = Req {
        r#type: "fcm",
        device_id: Uuid::new_v4().to_string(),
        development: false,
        app_id: EXPO_APP_ID,
        device_token: fcm_token,
        project_id: EXPO_PROJECT_ID,
    };

    let response: Value = http
        .post("https://exp.host/--/api/v2/push/getExpoPushToken")
        .json(&body)
        .send()
        .await?
        .json()
        .await?;

    response
        .get("data")
        .and_then(|d| d.get("expoPushToken"))
        .and_then(|t| t.as_str())
        .map(String::from)
        .ok_or(FcmError::UnexpectedResponse("exp.host getExpoPushToken"))
}

pub async fn register_with_facepunch(
    http: &reqwest::Client,
    steam_auth_token: &str,
    expo_push_token: &str,
) -> Result<(), FcmError> {
    #[derive(serde::Serialize)]
    struct Req<'a> {
        #[serde(rename = "AuthToken")]
        auth_token: &'a str,
        #[serde(rename = "DeviceId")]
        device_id: &'a str,
        #[serde(rename = "PushKind")]
        push_kind: u32,
        #[serde(rename = "PushToken")]
        push_token: &'a str,
    }

    http.post(COMPANION_REGISTER_URL)
        .json(&Req {
            auth_token: steam_auth_token,
            device_id: DEVICE_ID,
            push_kind: 3,
            push_token: expo_push_token,
        })
        .send()
        .await?
        .error_for_status()?;

    Ok(())
}

#[derive(Clone, Serialize)]
struct NotificationEvent {
    title: String,
    body: String,
    server_id: Option<String>,
}

pub async fn run_listener(app: AppHandle, state: Arc<AppState>) {
    loop {
        let registration = {
            let store = state.store.lock().await;
            match store.fcm.clone() {
                Some(fcm) => fcm,
                None => return,
            }
        };

        let result = listen_once(&app, &state, &state.http, registration).await;
        if let Err(err) = result {
            tracing::warn!("fcm listener disconnected: {err}");
        }

        tokio::time::sleep(Duration::from_secs(10)).await;
    }
}

async fn read_varint<R: AsyncRead + Unpin>(stream: &mut R) -> std::io::Result<usize> {
    let mut result: usize = 0;
    let mut shift = 0u32;
    loop {
        let byte = stream.read_u8().await?;
        result |= ((byte & 0x7f) as usize) << shift;
        if byte & 0x80 == 0 {
            break;
        }
        shift += 7;
    }
    Ok(result)
}

async fn listen_once(
    app: &AppHandle,
    state: &Arc<AppState>,
    http: &reqwest::Client,
    saved: FcmSave,
) -> Result<(), FcmError> {
    let checked_in = saved.registration.gcm.checkin(http).await?;
    let mut connection = checked_in
        .new_connection(saved.persistent_ids.clone())
        .await?;

    loop {
        let tag = match connection.read_u8().await {
            Ok(t) => t,
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(e.into()),
        };

        if tag == 4 {
            break;
        }

        let len = read_varint(&mut *connection).await?;
        const MAX_MCS_MESSAGE_LEN: usize = 1 << 20;
        if len > MAX_MCS_MESSAGE_LEN {
            return Err(FcmError::MessageTooLarge(len));
        }
        let mut buf = vec![0u8; len];
        if len > 0 {
            connection.read_exact(&mut buf).await?;
        }

        match tag {
            0 => {
                let ack = fcm_push_listener::new_heartbeat_ack();
                connection.write_all(&ack).await?;
            }
            8 => {
                let data = DataMessageStanza::decode(&*buf)?;

                if let Some(pid) = data.persistent_id.clone() {
                    const MAX_PERSISTENT_IDS: usize = 200;
                    let mut store = state.store.lock().await;
                    if let Some(fcm) = store.fcm.as_mut() {
                        if !fcm.persistent_ids.contains(&pid) {
                            fcm.persistent_ids.push(pid);
                            if fcm.persistent_ids.len() > MAX_PERSISTENT_IDS {
                                let excess = fcm.persistent_ids.len() - MAX_PERSISTENT_IDS;
                                fcm.persistent_ids.drain(0..excess);
                            }
                        }
                    }
                    drop(store);
                    state.save().await;
                }

                handle_data_message(app, state, &data).await;
            }
            _ => {}
        }
    }

    Ok(())
}

fn value_to_u64(v: &Value) -> Option<u64> {
    match v {
        Value::String(s) => s.parse().ok(),
        Value::Number(n) => n.as_u64(),
        _ => None,
    }
}

fn value_to_i32(v: &Value) -> Option<i32> {
    match v {
        Value::String(s) => s.parse().ok(),
        Value::Number(n) => n.as_i64().map(|n| n as i32),
        _ => None,
    }
}

async fn handle_data_message(app: &AppHandle, state: &Arc<AppState>, data: &DataMessageStanza) {
    let mut map = serde_json::Map::new();
    for kv in &data.app_data {
        map.insert(kv.key.clone(), Value::String(kv.value.clone()));
    }
    let data_value = Value::Object(map);

    let inner: Option<Value> = data_value
        .get("body")
        .and_then(|b| b.as_str())
        .and_then(|s| serde_json::from_str::<Value>(s).ok());

    let msg_type = inner
        .as_ref()
        .and_then(|v| v.get("type"))
        .and_then(|v| v.as_str())
        .unwrap_or_default();

    match msg_type {
        "server" => {
            if let Some(body) = inner {
                on_server_paired(app, state, &body).await;
            }
        }
        "entity" => {
            if let Some(body) = inner {
                on_entity_paired(app, state, &body).await;
            }
        }
        _ => {
            on_generic_notification(app, state, &data_value, inner.as_ref()).await;
        }
    }
}

async fn on_server_paired(app: &AppHandle, state: &Arc<AppState>, body: &Value) {
    let (Some(ip), Some(port), Some(player_id)) = (
        body.get("ip").and_then(|v| v.as_str()),
        body.get("port").and_then(|v| v.as_str()),
        body.get("playerId").and_then(value_to_u64),
    ) else {
        return;
    };
    let player_token = body
        .get("playerToken")
        .and_then(value_to_i32)
        .unwrap_or_default();
    let name = body
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("Unnamed Server")
        .to_string();

    let server = PairedServer {
        id: PairedServer::make_id(ip, port, player_id),
        name: name.clone(),
        desc: body
            .get("desc")
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string(),
        img: body
            .get("img")
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string(),
        logo: body
            .get("logo")
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string(),
        url: body
            .get("url")
            .and_then(|v| v.as_str())
            .unwrap_or_default()
            .to_string(),
        ip: ip.to_string(),
        port: port.to_string(),
        player_id,
        player_token,
        paired_at: chrono_now(),
        entities: Vec::new(),
        custom_pins: Vec::new(),
        death_log: Vec::new(),
        custom_icon: None,
    };

    {
        let mut store = state.store.lock().await;
        if let Some(existing) = store.servers.iter_mut().find(|s| s.id == server.id) {
            let entities = std::mem::take(&mut existing.entities);
            let custom_pins = std::mem::take(&mut existing.custom_pins);
            let death_log = std::mem::take(&mut existing.death_log);
            let custom_icon = existing.custom_icon.take();
            *existing = server.clone();
            existing.entities = entities;
            existing.custom_pins = custom_pins;
            existing.death_log = death_log;
            existing.custom_icon = custom_icon;
        } else {
            store.servers.push(server.clone());
        }
    }
    let notify_enabled = state.store.lock().await.notification_settings.server_paired;
    state.save().await;

    let _ = app.emit("server-paired", &server);
    if notify_enabled {
        crate::notify::notify(
            app,
            "Server Paired",
            &format!("{name} is now available in RustNotify"),
        );
    }
}

async fn on_entity_paired(app: &AppHandle, state: &Arc<AppState>, body: &Value) {
    let Some(entity_id) = body
        .get("entityId")
        .and_then(value_to_u64)
        .map(|v| v as u32)
    else {
        return;
    };
    let entity_type = body.get("entityType").and_then(value_to_i32).unwrap_or(0);
    let name = body
        .get("entityName")
        .and_then(|v| v.as_str())
        .unwrap_or("Smart Device")
        .to_string();

    let server_id = match (
        body.get("ip").and_then(|v| v.as_str()),
        body.get("port").and_then(|v| v.as_str()),
        body.get("playerId").and_then(value_to_u64),
    ) {
        (Some(ip), Some(port), Some(player_id)) => Some(PairedServer::make_id(ip, port, player_id)),
        _ => None,
    };

    let entity = PairedEntity {
        entity_id,
        entity_type,
        name: name.clone(),
        paired_at: chrono_now(),
        last_value: None,
        last_alarm_message: None,
        last_alarm_at: None,
        icon: None,
        grid_col: None,
        grid_row: None,
        grid_w: None,
        grid_h: None,
        content_scale: None,
        threshold_alerts: Vec::new(),
        keybind: None,
    };

    let mut matched_server_id = None;
    {
        let mut store = state.store.lock().await;
        let target = match &server_id {
            Some(id) => store.servers.iter_mut().find(|s| &s.id == id),
            None => store.servers.last_mut(),
        };
        if let Some(server) = target {
            matched_server_id = Some(server.id.clone());
            if let Some(existing) = server
                .entities
                .iter_mut()
                .find(|e| e.entity_id == entity_id)
            {
                existing.entity_type = entity_type;
            } else {
                server.entities.push(entity.clone());
            }
        }
    }
    let notify_enabled = state.store.lock().await.notification_settings.entity_paired;
    state.save().await;

    if let Some(server_id) = matched_server_id {
        let _ = app.emit(
            "entity-paired",
            &serde_json::json!({ "server_id": server_id, "entity": entity }),
        );
    }

    if notify_enabled {
        let kind = match entity_type {
            1 => "Smart Switch",
            2 => "Smart Alarm",
            3 => "Storage Monitor",
            _ => "Smart Device",
        };
        crate::notify::notify(app, "Device Paired", &format!("{kind} \"{name}\" paired"));
    }
}

async fn on_generic_notification(
    app: &AppHandle,
    state: &Arc<AppState>,
    data: &Value,
    inner: Option<&Value>,
) {
    let title = data
        .get("title")
        .and_then(|v| v.as_str())
        .or_else(|| inner.and_then(|i| i.get("title")).and_then(|v| v.as_str()))
        .unwrap_or("Rust+ Notification")
        .to_string();
    let message = data
        .get("message")
        .and_then(|v| v.as_str())
        .or_else(|| {
            inner
                .and_then(|i| i.get("message"))
                .and_then(|v| v.as_str())
        })
        .unwrap_or("")
        .to_string();

    let server_id = inner.and_then(|body| {
        match (
            body.get("ip").and_then(|v| v.as_str()),
            body.get("port").and_then(|v| v.as_str()),
            body.get("playerId").and_then(value_to_u64),
        ) {
            (Some(ip), Some(port), Some(player_id)) => {
                Some(PairedServer::make_id(ip, port, player_id))
            }
            _ => None,
        }
    });

    if let Some(entity_id) = inner
        .and_then(|body| body.get("entityId"))
        .and_then(value_to_u64)
        .map(|v| v as u32)
    {
        let now = chrono_now();
        let mut matched_server_id = None;
        {
            let mut store = state.store.lock().await;
            let target = match &server_id {
                Some(id) => store.servers.iter_mut().find(|s| &s.id == id),
                None => store
                    .servers
                    .iter_mut()
                    .find(|s| s.entities.iter().any(|e| e.entity_id == entity_id)),
            };
            if let Some(server) = target {
                if let Some(entity) = server
                    .entities
                    .iter_mut()
                    .find(|e| e.entity_id == entity_id)
                {
                    entity.last_alarm_message = Some(message.clone());
                    entity.last_alarm_at = Some(now);
                    matched_server_id = Some(server.id.clone());
                }
            }
        }
        if let Some(server_id) = matched_server_id {
            state.save().await;
            let _ = app.emit(
                "entity-alarm",
                &serde_json::json!({
                    "server_id": server_id,
                    "entity_id": entity_id,
                    "message": message,
                    "at": now,
                }),
            );
        }
    }

    if state.store.lock().await.notification_settings.alarms {
        let _ = app.emit(
            "notification",
            &NotificationEvent {
                title: title.clone(),
                body: message.clone(),
                server_id,
            },
        );
        crate::notify::notify(app, &title, &message);
    }
}

fn chrono_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or_default()
}
