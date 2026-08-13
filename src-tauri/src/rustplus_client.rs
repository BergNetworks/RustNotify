use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use prost::Message as _;
use tokio::sync::{broadcast, oneshot, Mutex};
use tokio_tungstenite::tungstenite::Message as WsMessage;

use crate::proto::{
    AppBroadcast, AppClanChat, AppClanInfo, AppEmpty, AppEntityInfo, AppFlag, AppInfo, AppMap,
    AppMapMarkers, AppMessage, AppRequest, AppResponse, AppSendMessage, AppSetEntityValue,
    AppTeamChat, AppTeamInfo, AppTime,
};

#[derive(thiserror::Error, Debug)]
pub enum ClientError {
    #[error("websocket error: {0}")]
    WebSocket(#[from] tokio_tungstenite::tungstenite::Error),
    #[error("protobuf decode error: {0}")]
    Decode(#[from] prost::DecodeError),
    #[error("request timed out")]
    Timeout,
    #[error("connection closed")]
    Closed,
    #[error("server returned an error: {0}")]
    ServerError(String),
}

pub struct RustPlusClient {
    write_tx: tokio::sync::mpsc::UnboundedSender<WsMessage>,
    pending: Arc<Mutex<HashMap<u32, oneshot::Sender<AppResponse>>>>,
    broadcast_tx: broadcast::Sender<AppBroadcast>,
    seq: AtomicU32,
    player_id: u64,
    player_token: i32,
    writer_task: tokio::task::JoinHandle<()>,
    reader_task: tokio::task::JoinHandle<()>,
}

impl Drop for RustPlusClient {
    fn drop(&mut self) {
        self.writer_task.abort();
        self.reader_task.abort();
    }
}

impl RustPlusClient {
    pub async fn connect(
        ip: &str,
        port: &str,
        player_id: u64,
        player_token: i32,
    ) -> Result<Arc<Self>, ClientError> {
        let url = format!("ws://{ip}:{port}");
        let (ws_stream, _) = tokio_tungstenite::connect_async(url).await?;
        let (mut write, mut read) = ws_stream.split();

        let (write_tx, mut write_rx) = tokio::sync::mpsc::unbounded_channel::<WsMessage>();
        let pending: Arc<Mutex<HashMap<u32, oneshot::Sender<AppResponse>>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let (broadcast_tx, _) = broadcast::channel(128);

        let writer_task = tokio::spawn(async move {
            while let Some(msg) = write_rx.recv().await {
                if write.send(msg).await.is_err() {
                    break;
                }
            }
        });

        let pending_reader = pending.clone();
        let broadcast_reader = broadcast_tx.clone();
        let reader_task = tokio::spawn(async move {
            while let Some(Ok(msg)) = read.next().await {
                let data = match msg {
                    WsMessage::Binary(data) => data,
                    WsMessage::Close(_) => break,
                    _ => continue,
                };
                let app_message = match AppMessage::decode(&*data) {
                    Ok(m) => m,
                    Err(_) => continue,
                };
                if let Some(response) = app_message.response {
                    let seq = response.seq;
                    let mut pending = pending_reader.lock().await;
                    if let Some(tx) = pending.remove(&seq) {
                        let _ = tx.send(response);
                    }
                }
                if let Some(broadcast) = app_message.broadcast {
                    let _ = broadcast_reader.send(broadcast);
                }
            }
        });

        Ok(Arc::new(Self {
            write_tx,
            pending,
            broadcast_tx,
            seq: AtomicU32::new(0),
            player_id,
            player_token,
            writer_task,
            reader_task,
        }))
    }

    pub fn subscribe_broadcasts(&self) -> broadcast::Receiver<AppBroadcast> {
        self.broadcast_tx.subscribe()
    }

    async fn request(
        &self,
        entity_id: u32,
        build: impl FnOnce(&mut AppRequest),
    ) -> Result<AppResponse, ClientError> {
        let seq = self.seq.fetch_add(1, Ordering::SeqCst) + 1;
        let mut request = AppRequest {
            seq,
            player_id: self.player_id,
            player_token: self.player_token,
            entity_id,
            ..Default::default()
        };
        build(&mut request);

        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(seq, tx);

        let bytes = request.encode_to_vec();
        if self.write_tx.send(WsMessage::Binary(bytes.into())).is_err() {
            self.pending.lock().await.remove(&seq);
            return Err(ClientError::Closed);
        }

        let response = match tokio::time::timeout(Duration::from_secs(12), rx).await {
            Ok(Ok(response)) => response,
            Ok(Err(_)) => return Err(ClientError::Closed),
            Err(_) => {
                self.pending.lock().await.remove(&seq);
                return Err(ClientError::Timeout);
            }
        };

        if let Some(error) = response.error.as_ref() {
            return Err(ClientError::ServerError(error.error.clone()));
        }

        Ok(response)
    }

    pub async fn get_info(&self) -> Result<AppInfo, ClientError> {
        let response = self
            .request(0, |r| r.get_info = Some(AppEmpty {}))
            .await?;
        response.info.ok_or(ClientError::Closed)
    }

    pub async fn get_time(&self) -> Result<AppTime, ClientError> {
        let response = self
            .request(0, |r| r.get_time = Some(AppEmpty {}))
            .await?;
        response.time.ok_or(ClientError::Closed)
    }

    pub async fn get_map(&self) -> Result<AppMap, ClientError> {
        let response = self.request(0, |r| r.get_map = Some(AppEmpty {})).await?;
        response.map.ok_or(ClientError::Closed)
    }

    pub async fn get_map_markers(&self) -> Result<AppMapMarkers, ClientError> {
        let response = self
            .request(0, |r| r.get_map_markers = Some(AppEmpty {}))
            .await?;
        response.map_markers.ok_or(ClientError::Closed)
    }

    pub async fn get_team_info(&self) -> Result<AppTeamInfo, ClientError> {
        let response = self
            .request(0, |r| r.get_team_info = Some(AppEmpty {}))
            .await?;
        response.team_info.ok_or(ClientError::Closed)
    }

    pub async fn get_team_chat(&self) -> Result<AppTeamChat, ClientError> {
        let response = self
            .request(0, |r| r.get_team_chat = Some(AppEmpty {}))
            .await?;
        response.team_chat.ok_or(ClientError::Closed)
    }

    pub async fn send_team_message(&self, message: &str) -> Result<(), ClientError> {
        let message = message.to_string();
        self.request(0, |r| {
            r.send_team_message = Some(AppSendMessage { message })
        })
        .await?;
        Ok(())
    }

    pub async fn get_clan_info(&self) -> Result<Option<AppClanInfo>, ClientError> {
        let response = self
            .request(0, |r| r.get_clan_info = Some(AppEmpty {}))
            .await?;
        Ok(response.clan_info)
    }

    pub async fn get_clan_chat(&self) -> Result<AppClanChat, ClientError> {
        let response = self
            .request(0, |r| r.get_clan_chat = Some(AppEmpty {}))
            .await?;
        response.clan_chat.ok_or(ClientError::Closed)
    }

    pub async fn send_clan_message(&self, message: &str) -> Result<(), ClientError> {
        let message = message.to_string();
        self.request(0, |r| {
            r.send_clan_message = Some(AppSendMessage { message })
        })
        .await?;
        Ok(())
    }

    pub async fn get_entity_info(&self, entity_id: u32) -> Result<AppEntityInfo, ClientError> {
        let response = self
            .request(entity_id, |r| r.get_entity_info = Some(AppEmpty {}))
            .await?;
        response.entity_info.ok_or(ClientError::Closed)
    }

    pub async fn set_entity_value(&self, entity_id: u32, value: bool) -> Result<(), ClientError> {
        self.request(entity_id, |r| {
            r.set_entity_value = Some(AppSetEntityValue { value })
        })
        .await?;
        Ok(())
    }

    pub async fn set_subscription(&self, entity_id: u32, value: bool) -> Result<(), ClientError> {
        self.request(entity_id, |r| {
            r.set_subscription = Some(AppFlag { value })
        })
        .await?;
        Ok(())
    }
}
