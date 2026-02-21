---
title: Minecraft Bedrock Server
emoji: ⛏️
colorFrom: green
colorTo: indigo
sdk: docker
app_port: 7860
pinned: true
---

# ⛏️ Minecraft Bedrock Server Manager

A fully managed **Minecraft Bedrock Edition** server running on Hugging Face Spaces with a web dashboard for complete control.

## Features

- 🎮 **Server Controls** – Start, stop, restart with one click
- 🖥️ **Live Console** – Real-time log streaming + send commands via WebSocket
- 📦 **World Backups** – Create, download, restore, and delete backups
- 📁 **File Manager** – Browse, edit, and delete any server file
- ⚙️ **Properties Editor** – Visual editor for `server.properties`
- 👤 **Player Management** – Op, whitelist, kick players
- 🌍 **World Downloads** – Download world folders as `.tar.gz`

## Connecting

The server runs **Bedrock Edition** on port `19132` (UDP).

**On the same network:** Connect with the server's IP/hostname.

**From the internet:** You'll need a UDP tunnel service since HF Spaces only exposes the web port (7860).

## API Endpoints

| Endpoint | Method | Description |
|---|---|---|
| `/api/status` | GET | Server status + system info |
| `/api/start` | POST | Start server |
| `/api/stop` | POST | Stop server |
| `/api/restart` | POST | Restart server |
| `/api/command` | POST | Send console command |
| `/api/logs` | GET | Get server logs |
| `/api/backup` | POST | Create backup |
| `/api/backup/list` | GET | List backups |
| `/api/backup/download/:name` | GET | Download backup |
| `/api/backup/restore/:name` | POST | Restore backup |
| `/api/files` | GET | Browse files |
| `/api/files/read` | GET | Read file |
| `/api/files/write` | POST | Write file |
| `/api/properties` | GET/PUT | Server properties |
| `/api/players` | GET | Online players |
| `/api/worlds` | GET | List worlds |
| `/ws/console` | WebSocket | Live console stream |

## Storage

- **Ephemeral (free tier):** Data lost on restart. Use backup API regularly!
- **Persistent (paid):** Enable HF persistent storage → auto-detected at `/data`
