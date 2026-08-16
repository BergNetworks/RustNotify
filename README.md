<div align="center">

<img src="logo-large.png" width="160" height="160" alt="RustNotify icon" />

# RustNotify

**A native Windows companion app for [Rust](https://rust.facepunch.com/), built on Facepunch's Rust+ API.**

[![Release](https://github.com/BergNetworks/RustNotify/actions/workflows/release.yml/badge.svg)](https://github.com/BergNetworks/RustNotify/actions/workflows/release.yml)
[![Latest release](https://img.shields.io/github/v/release/BergNetworks/RustNotify?include_prereleases&label=latest)](https://github.com/BergNetworks/RustNotify/releases/latest)
[![Platform](https://img.shields.io/badge/platform-Windows-0078D6)](#installation)
[![Built with Tauri](https://img.shields.io/badge/built%20with-Tauri%20v2-24C8DB)](https://tauri.app)

</div>

---

RustNotify pairs with your Rust servers the same way the official Rust+ mobile app does, then gives you a full desktop dashboard for your Smart Switches, Smart Alarms, and Storage Monitors - plus team chat, the live map, clan info, and desktop notifications - without needing your phone.

## Table of Contents

- [Features](#features)
- [Installation](#installation)
- [Getting Started](#getting-started)
- [Auto-Updates](#auto-updates)
- [Building from Source](#building-from-source)
- [Tech Stack](#tech-stack)
- [Privacy](#privacy)

## Features

### 🛰️ Server & Pairing
- Pair with any Rust+ enabled server by linking your Steam account, exactly like the mobile app.
- Manage multiple paired servers at once from a single sidebar.
- **Drag-to-reorder** the sidebar server list, and set a **custom icon** per server (paste an image URL or pick a local file).

### 🔌 Smart Devices
- Live dashboard for every paired **Smart Switch**, **Smart Alarm**, and **Storage Monitor**.
- Toggle switches directly from the app, with real-time state sync.
- Assign a **global OS-level hotkey** to any Smart Switch to toggle it instantly, even while the app isn't focused.
- Custom device icons, a resizable/arrangeable device grid, and adjustable content scale per tile.
- **Storage threshold alerts** - get notified when a Storage Monitor's contents cross a quantity you set.

### 🗺️ Live Map
- Full in-game map rendering with pan & zoom, grid overlay, and monument labels.
- Click any monument for a detail popup - puzzle info, loot table, radiation level, recycler/repair bench availability, and (where applicable) how to power it.
- Drop your own **custom labeled pins** anywhere on the map.
- Toggle teammate positions, grid lines, monument labels, and train tunnels independently - your choices persist across restarts.

### 🗿 Monuments
- A dedicated Monuments tab covering the monuments that actually need a keycard to loot - no filler.
- Step-by-step walkthroughs for each one, written in plain language rather than Rust jargon.
- A real reference photo per monument, sourced and credited to where it came from.

### 👥 Team & Clan
- Live team member list with positions, health, and status.
- Full **death history** per server, with a configurable retention limit.
- Team chat and clan chat, both readable and writable from the app.
- Clan info panel, including MOTD.

### 🔔 Notifications
- Native Windows desktop notifications for the events you care about: server paired, device paired, alarm triggers, teammate deaths, and storage threshold alerts - each toggle independent.
- The system tray icon itself tells you at a glance whether anything's waiting - it switches color the moment a notification comes in and clears back to idle as soon as you bring the app back into focus.

### 🎨 Customization
- Pick an accent color and the whole UI re-themes around it.
- **UI Density** control (Compact / Normal / Spacious) for the whole app.
- Server icon fit mode (Cover / Contain / Stretch).
- Collapsible Settings sections so you only see what you're configuring.
- Real item icons pulled from your local Rust install - Storage Monitor contents, keycards, and more - with a first-run prompt to link your install (or skip it, and turn it on later from Settings).
- **Close to tray** toggle - choose whether the titlebar X fully exits the app or just minimizes it.

### 🕵️ Privacy
- **Streamer mode** masks server names and every player's name/avatar (team, clan, chat, and map) throughout the app - flip it on before you go live.

### 🔄 Auto-Updates
- Checks GitHub Releases on launch and lets you download & install new versions in one click, no manual reinstall required.
- **Check for pre-release updates** toggle in Settings, on by default while the app is still in beta.

## Installation

1. Grab the latest installer from the [Releases page](https://github.com/BergNetworks/RustNotify/releases/latest).
2. Run the `.exe` installer (NSIS) and follow the prompts.
3. Launch RustNotify and link your Steam account to start pairing servers.

> Windows only, for now.

## Getting Started

1. Open RustNotify and click **Link Steam Account**.
2. In-game, open the Rust+ app from the pause menu and pair with your server.
3. The server appears in RustNotify's sidebar automatically - select it to see devices, team, clan, and map.
4. Head to **Settings** to configure notifications, hotkeys, map colors, and everything else above.

## Auto-Updates

RustNotify checks `github.com/BergNetworks/RustNotify` for new releases on startup (and on demand via **Settings → General → Check for Updates**). Updates are cryptographically signed - the app will only install a release signed with the matching private key, so a compromised or spoofed release can't be installed silently.

## Building from Source

Requires:
- [Node.js](https://nodejs.org/) + npm
- [Rust](https://rustup.rs/) (MSVC toolchain)
- [OpenSSL](https://slproweb.com/products/Win32OpenSSL.html) and `protoc`, both installable via `choco install openssl protoc`

```bash
npm install
npm run tauri dev     # run in dev mode
npm run tauri build   # produce a release installer
```

## Tech Stack

| Layer      | Tech                                                             |
| ---------- | ----------------------------------------------------------------- |
| Shell      | [Tauri v2](https://tauri.app) (Rust backend, native WebView2 UI) |
| Frontend   | Vanilla HTML / CSS / JavaScript - no framework                   |
| Protocol   | Facepunch's unofficial Rust+ protobuf API, over WebSocket + FCM   |
| Updates    | `tauri-plugin-updater`, signed releases published via GitHub Actions |

## Privacy

RustNotify only talks to Facepunch's Rust+ servers (for pairing and live data) and to GitHub (for update checks). No telemetry, no third-party analytics, no data leaves your machine otherwise.
