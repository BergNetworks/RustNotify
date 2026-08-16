fn main() {
    let proto_files = ["proto/rustplus.proto", "proto/mcs.proto"];
    for proto_file in proto_files {
        println!("cargo:rerun-if-changed={proto_file}");
    }

    let file_descriptor_set = protox::compile(proto_files, ["proto"])
        .unwrap_or_else(|e| panic!("failed to compile proto files: {e}"));

    const U64_AS_STRING: &str = "#[serde(serialize_with = \"crate::proto::u64_as_string\", deserialize_with = \"crate::proto::string_as_u64\")]";
    let u64_identifier_fields = [
        ".rustplus.ClanInfo.creator",
        ".rustplus.ClanInfo.motdAuthor",
        ".rustplus.ClanInfo.Member.steamId",
        ".rustplus.ClanInfo.Invite.steamId",
        ".rustplus.ClanInfo.Invite.recruiter",
        ".rustplus.ClanInvitations.Invitation.recruiter",
        ".rustplus.AppRequest.playerId",
        ".rustplus.AppPromoteToLeader.steamId",
        ".rustplus.AppTeamInfo.leaderSteamId",
        ".rustplus.AppTeamInfo.Member.steamId",
        ".rustplus.AppTeamMessage.steamId",
        ".rustplus.AppMarker.steamId",
        ".rustplus.AppClanMessage.steamId",
        ".rustplus.AppTeamChanged.playerId",
    ];

    let mut prost_config = prost_build::Config::new();
    prost_config
        .out_dir(std::env::var("OUT_DIR").unwrap())
        .type_attribute(".", "#[derive(serde::Serialize, serde::Deserialize)]");
    for field in u64_identifier_fields {
        prost_config.field_attribute(field, U64_AS_STRING);
    }
    prost_config
        .compile_fds(file_descriptor_set)
        .unwrap_or_else(|e| panic!("failed to generate protobuf types: {e}"));

    let app_manifest = tauri_build::AppManifest::new().commands(&[
        "link_steam_account",
        "submit_steam_token",
        "is_steam_linked",
        "list_servers",
        "remove_server",
        "connect_server",
        "disconnect_server",
        "get_server_status",
        "get_team_chat",
        "send_team_message",
        "get_clan_info",
        "get_clan_chat",
        "send_clan_message",
        "toggle_entity",
        "refresh_entity",
        "rename_entity",
        "detect_game_folder",
        "get_game_folder",
        "set_game_folder",
        "pick_game_folder",
        "get_item_icon",
        "set_entity_icon",
        "set_device_layout",
        "set_entity_content_scale",
        "get_confirm_before_exit",
        "set_confirm_before_exit",
        "get_close_to_tray",
        "set_close_to_tray",
        "get_onboarding_seen",
        "set_onboarding_seen",
        "get_accent_color",
        "set_accent_color",
        "reset_accent_color",
        "get_map_settings",
        "set_map_settings",
        "reset_map_settings",
        "exit_app",
        "get_team_info",
        "get_map",
        "get_map_markers",
        "get_avatar",
        "get_steam_profile",
        "get_streamer_mode",
        "set_streamer_mode",
        "get_notification_settings",
        "set_notification_settings",
        "get_death_history_limit",
        "set_death_history_limit",
        "clear_death_log",
        "add_custom_pin",
        "remove_custom_pin",
        "add_threshold_alert",
        "remove_threshold_alert",
        "notify_local",
        "get_server_order",
        "set_server_order",
        "get_ui_density",
        "set_ui_density",
        "set_server_custom_icon",
        "pick_custom_icon_file",
        "get_icon_fit",
        "set_icon_fit",
        "set_entity_keybind",
        "get_check_prerelease_updates",
        "set_check_prerelease_updates",
        "check_for_update",
        "install_pending_update",
        "get_show_monument_images",
        "set_show_monument_images",
    ]);

    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(app_manifest))
        .expect("failed to run tauri-build");
}
