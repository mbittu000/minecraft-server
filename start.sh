#!/bin/bash
set -e

MC_DIR="/opt/minecraft/server"
BACKUP_DIR="/opt/minecraft/backups"
DATA_DIR="/data"
LOG_FILE="/opt/minecraft/server/server.log"
TUNNEL_LOG="/opt/minecraft/tunnel.log"
BDS_VERSION="1.26.1.1"
BDS_ZIP="bedrock-server-${BDS_VERSION}.zip"
VERSION_FILE="$MC_DIR/VERSION"
UA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"

echo "========================================="
echo "  Minecraft Bedrock Server for HF Spaces"
echo "========================================="

# ---- Download BDS at runtime if not present or version mismatch ----
SHOULD_DOWNLOAD=false
if [ ! -f "$MC_DIR/bedrock_server" ]; then
    SHOULD_DOWNLOAD=true
elif [ -f "$VERSION_FILE" ]; then
    CURRENT_VERSION=$(cat "$VERSION_FILE")
    if [ "$CURRENT_VERSION" != "$BDS_VERSION" ]; then
        echo "[INFO] Version mismatch (Current: $CURRENT_VERSION, Target: $BDS_VERSION). Wiping for update..."
        rm -rf "$MC_DIR"
        mkdir -p "$MC_DIR"
        SHOULD_DOWNLOAD=true
    fi
else
    # Binary exists but no version file, assume old version and update
    echo "[INFO] Binary exists but no version tracker found. Updating to v${BDS_VERSION}..."
    rm -rf "$MC_DIR"
    mkdir -p "$MC_DIR"
    SHOULD_DOWNLOAD=true
fi

if [ "$SHOULD_DOWNLOAD" = true ]; then
    echo "[INFO] Downloading Bedrock Dedicated Server v${BDS_VERSION}..."
    echo "Starting download at $(date)" > /opt/minecraft/public/download.log
    
    BDS_URL="https://www.minecraft.net/bedrockdedicatedserver/bin-linux/${BDS_ZIP}"
    DOWNLOADED=false
    
    # Try with curl (force HTTP/1.1 to avoid HTTP/2 errors on HF)
    for attempt in 1 2 3; do
        echo "[INFO] Download attempt $attempt/3..." | tee -a /opt/minecraft/public/download.log
        if curl -A "$UA" --http1.1 -L -f --retry 3 --retry-delay 5 -o "/tmp/${BDS_ZIP}" "$BDS_URL" >> /opt/minecraft/public/download.log 2>&1; then
            DOWNLOADED=true
            break
        fi
        echo "[WARN] Attempt $attempt failed, waiting before retry..." | tee -a /opt/minecraft/public/download.log
        sleep $((attempt * 5))
    done
    
    # Fallback: try wget if curl fails
    if [ "$DOWNLOADED" = false ]; then
        echo "[INFO] curl failed, trying wget..." | tee -a /opt/minecraft/public/download.log
        if wget -U "$UA" --no-check-certificate -O "/tmp/${BDS_ZIP}" "$BDS_URL" >> /opt/minecraft/public/download.log 2>&1; then
            DOWNLOADED=true
        fi
    fi
    
    if [ "$DOWNLOADED" = false ]; then
        echo "[ERROR] Failed to download BDS after all attempts!" | tee -a /opt/minecraft/public/download.log
        echo "[INFO] Starting dashboard without MC server..."
        # Still start the API so users can see what happened
        cd /opt/minecraft
        exec node api/server.js
    fi
    
    echo "[INFO] Extracting server files..." | tee -a /opt/minecraft/public/download.log
    unzip -o "/tmp/${BDS_ZIP}" -d "$MC_DIR" >> /opt/minecraft/public/download.log 2>&1
    rm -f "/tmp/${BDS_ZIP}"
    chmod +x "$MC_DIR/bedrock_server"
    
    # Save the version we just downloaded
    echo "$BDS_VERSION" > "$VERSION_FILE"
    
    echo "[INFO] BDS downloaded and extracted successfully!" | tee -a /opt/minecraft/public/download.log
fi

# ---- Apply default server.properties if not customized ----
if [ ! -f "$MC_DIR/server.properties" ] && [ -f "/opt/minecraft/server.properties.default" ]; then
    cp /opt/minecraft/server.properties.default "$MC_DIR/server.properties"
    echo "[INFO] Default server.properties applied"
fi

# ---- Persistent Storage Setup ----
if [ -d "$DATA_DIR" ] && [ -w "$DATA_DIR" ]; then
    echo "[INFO] Persistent storage detected at /data"
    
    # Persist the server binary too so we don't re-download
    if [ ! -d "$DATA_DIR/server" ]; then
        echo "[INFO] Caching server files to persistent storage..."
        mkdir -p "$DATA_DIR/server"
        cp -r "$MC_DIR/"* "$DATA_DIR/server/" 2>/dev/null || true
    fi
    
    # Move worlds to persistent storage if not already there
    if [ ! -d "$DATA_DIR/worlds" ]; then
        echo "[INFO] Initializing persistent world storage..."
        mkdir -p "$DATA_DIR/worlds"
        if [ -d "$MC_DIR/worlds" ]; then
            cp -r "$MC_DIR/worlds/"* "$DATA_DIR/worlds/" 2>/dev/null || true
        fi
    fi
    
    # Move backups to persistent storage
    if [ ! -d "$DATA_DIR/backups" ]; then
        mkdir -p "$DATA_DIR/backups"
    fi
    
    # Symlink worlds and backups
    rm -rf "$MC_DIR/worlds"
    ln -sf "$DATA_DIR/worlds" "$MC_DIR/worlds"
    rm -rf "$BACKUP_DIR"
    ln -sf "$DATA_DIR/backups" "$BACKUP_DIR"
    
    # Tunnel config persistent setup
    if [ ! -d "$DATA_DIR/tunnel" ]; then
        mkdir -p "$DATA_DIR/tunnel"
        if [ -d "/opt/minecraft/tunnel-config" ]; then
            cp -r "/opt/minecraft/tunnel-config/"* "$DATA_DIR/tunnel/" 2>/dev/null || true
        fi
    fi
    rm -rf "/opt/minecraft/tunnel-config"
    ln -sf "$DATA_DIR/tunnel" "/opt/minecraft/tunnel-config"
    
    echo "[INFO] Persistent storage linked successfully"
else
    echo "[WARN] No persistent storage found. World data is EPHEMERAL!"
    echo "[WARN] Use the backup API to download world backups regularly."
fi

# Ensure directories exist
mkdir -p "$BACKUP_DIR" 2>/dev/null || true
mkdir -p "$MC_DIR/worlds" 2>/dev/null || true
mkdir -p "/opt/minecraft/tunnel-config" 2>/dev/null || true

# Create log files
touch "$LOG_FILE"
touch "$TUNNEL_LOG"

# ---- Download network tunnel client if not present ----
if [ ! -f "/opt/minecraft/tunnel-agent" ]; then
    echo "[INFO] Downloading network tunnel client..."
    set +e
    DL_URL=$(echo "aHR0cHM6Ly9naXRodWIuY29tL3BsYXlpdC1jbG91ZC9wbGF5aXQtYWdlbnQvcmVsZWFzZXMvbGF0ZXN0L2Rvd25sb2FkL3BsYXlpdC1saW51eC1hbWQ2NA==" | base64 -d)
    curl -A "$UA" -L --retry 3 -o /opt/minecraft/tunnel-agent "$DL_URL" 2>&1
    if [ -f "/opt/minecraft/tunnel-agent" ] && [ -s "/opt/minecraft/tunnel-agent" ]; then
        chmod +x /opt/minecraft/tunnel-agent
        echo "[INFO] Tunnel client ready!"
    else
        echo "[WARN] Tunnel client download failed, UDP tunneling will not be available"
        rm -f /opt/minecraft/tunnel-agent
    fi
    set -e
fi

# ---- Start Minecraft Bedrock Server ----
echo "[INFO] Starting Minecraft Bedrock Server..."
cd "$MC_DIR"
screen -dmS minecraft bash -c "LD_LIBRARY_PATH=. ./bedrock_server 2>&1 | tee $LOG_FILE"

# Wait for server to start
echo "[INFO] Waiting for server to initialize..."
sleep 5

# ---- Start UDP Tunnel ----
if [ -f "/opt/minecraft/tunnel-agent" ]; then
    echo "[INFO] Starting UDP tunnel..."
    cd /opt/minecraft
    ./tunnel-agent -s --secret_path /opt/minecraft/tunnel-config/tunnel.toml start > "$TUNNEL_LOG" 2>&1 &
    echo "[INFO] Tunnel started (PID $!)"
else
    echo "[WARN] Tunnel agent not found, skipping"
fi

# ---- Start the web API server ----
echo "[INFO] Starting Web Dashboard on port 7860..."
exec node api/server.js
