// =============================================
// MINECRAFT BEDROCK SERVER DASHBOARD - CLIENT JS
// =============================================

let ws = null;
let currentFilePath = '';

// =============================================
// INITIALIZATION
// =============================================

document.addEventListener('DOMContentLoaded', () => {
    initTabs();
    refreshStatus();
    connectWebSocket();
    loadBackups();
    loadWorlds();
    navigateFiles('');
    loadProperties();
    refreshPlayers();
    pollTunnel();

    // Auto-refresh status every 10s
    setInterval(() => {
        refreshStatus();
        pollTunnel();
    }, 10000);

    // Console input enter key
    document.getElementById('consoleInput').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') sendConsoleCommand();
    });
});

// =============================================
// TABS
// =============================================

function initTabs() {
    document.querySelectorAll('.tab').forEach(tab => {
        tab.addEventListener('click', () => {
            document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
            tab.classList.add('active');
            document.getElementById(`tab-${tab.dataset.tab}`).classList.add('active');

            // Refresh data when switching tabs
            const tabName = tab.dataset.tab;
            if (tabName === 'backups') { loadBackups(); loadWorlds(); }
            if (tabName === 'files') navigateFiles(currentFilePath);
            if (tabName === 'properties') loadProperties();
            if (tabName === 'players') refreshPlayers();
        });
    });
}

// =============================================
// TOAST NOTIFICATIONS
// =============================================

function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 4000);
}

// =============================================
// API HELPERS
// =============================================

async function api(url, options = {}) {
    try {
        const res = await fetch(url, {
            headers: { 'Content-Type': 'application/json' },
            ...options
        });
        return await res.json();
    } catch (err) {
        showToast(`Request failed: ${err.message}`, 'error');
        throw err;
    }
}

// =============================================
// SERVER STATUS
// =============================================

async function refreshStatus() {
    try {
        const data = await api('/api/status');
        const badge = document.getElementById('serverStatusBadge');
        const statusText = badge.querySelector('.status-text');

        if (data.running) {
            badge.className = 'status-indicator online';
            statusText.textContent = 'Online';
        } else {
            badge.className = 'status-indicator offline';
            statusText.textContent = 'Offline';
        }

        document.getElementById('playerCount').textContent = data.players?.online || 0;
        document.getElementById('ramUsage').textContent = `${data.system?.memory?.used || 0} MB`;
        document.getElementById('worldSize').textContent = `${data.worldSize || 0} MB`;

        const uptime = data.system?.uptime || 0;
        const hours = Math.floor(uptime / 3600);
        const mins = Math.floor((uptime % 3600) / 60);
        document.getElementById('uptime').textContent = `${hours}h ${mins}m`;
    } catch { }
}

// =============================================
// TUNNEL (UDP)
// =============================================

async function pollTunnel() {
    try {
        const data = await api('/api/tunnel/status');
        const banner = document.getElementById('connectionBanner');
        const addressText = document.getElementById('serverAddress');
        const btnClaim = document.getElementById('btnClaimTunnel');
        const btnCopy = document.getElementById('btnCopyAddress');
        const hintText = document.getElementById('connectionHint');

        if (data.status === 'offline') {
            banner.style.display = 'none';
            return;
        }

        banner.style.display = 'flex';

        if (data.status === 'unclaimed') {
            addressText.textContent = 'Tunnel waiting for claim...';
            btnClaim.style.display = 'inline-flex';
            btnClaim.href = data.claimUrl;
            btnCopy.style.display = 'none';
            hintText.textContent = 'Click to associate this server with a tunnel account (Free).';
        } else if (data.status === 'online') {
            if (data.address === 'ADD_TUNNEL') {
                addressText.textContent = 'Mapping required...';
                btnClaim.style.display = 'none';
                btnCopy.style.display = 'none';
                hintText.innerHTML = 'Agent online! Now <a href="https://playit.gg/account/agents" target="_blank" style="color: #6d5dfc; text-decoration: underline;">add a Tunnel mapping</a> (Minecraft Bedrock, UDP 19132) in your Playit.gg account.';
            } else {
                addressText.textContent = data.address;
                btnClaim.style.display = 'none';
                btnCopy.style.display = 'inline-flex';
                hintText.textContent = 'Share this address with players so they can join!';

                // Setup copy action
                btnCopy.onclick = () => {
                    navigator.clipboard.writeText(data.address).then(() => {
                        showToast('IP copied to clipboard!', 'success');
                    }).catch(err => {
                        showToast('Failed to copy', 'error');
                    });
                };
            }
        } else if (data.status === 'starting') {
            addressText.textContent = 'Connecting tunnel...';
            btnClaim.style.display = 'none';
            btnCopy.style.display = 'none';
        }
    } catch { }
}

// =============================================
// SERVER CONTROLS
// =============================================

async function serverAction(action) {
    const btn = document.getElementById(`btn${action.charAt(0).toUpperCase() + action.slice(1)}`);
    if (btn) btn.disabled = true;

    try {
        const data = await api(`/api/${action}`, { method: 'POST' });
        showToast(data.message || `Server ${action} initiated`, 'success');
        setTimeout(refreshStatus, 3000);
    } catch {
        showToast(`Failed to ${action} server`, 'error');
    } finally {
        if (btn) setTimeout(() => btn.disabled = false, 3000);
    }
}

function broadcast() {
    const msg = document.getElementById('broadcastMsg').value.trim();
    if (!msg) return;
    api('/api/command', { method: 'POST', body: JSON.stringify({ command: `say ${msg}` }) })
        .then(() => {
            showToast('Message broadcast!', 'success');
            document.getElementById('broadcastMsg').value = '';
        });
}

// =============================================
// CONSOLE
// =============================================

function connectWebSocket() {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${protocol}//${location.host}/ws/console`);

    ws.onopen = () => {
        const output = document.getElementById('consoleOutput');
        output.innerHTML = '<div class="console-line info">Connected to server console</div>';
    };

    ws.onmessage = (event) => {
        try {
            const msg = JSON.parse(event.data);
            if (msg.type === 'log') {
                appendConsole(msg.data);
            }
        } catch { }
    };

    ws.onclose = () => {
        setTimeout(connectWebSocket, 3000);
    };

    ws.onerror = () => { };
}

function appendConsole(text) {
    const output = document.getElementById('consoleOutput');
    const lines = text.split('\n');

    for (const line of lines) {
        if (!line.trim()) continue;
        const div = document.createElement('div');
        div.className = 'console-line';

        // Color coding
        if (line.includes('ERROR') || line.includes('error')) div.className += ' error';
        else if (line.includes('WARN') || line.includes('warn')) div.className += ' warning';
        else if (line.includes('INFO') || line.includes('info')) div.className += ' info';

        div.textContent = line;
        output.appendChild(div);
    }

    // Auto scroll
    output.scrollTop = output.scrollHeight;

    // Limit lines
    while (output.children.length > 500) {
        output.removeChild(output.firstChild);
    }
}

function sendConsoleCommand() {
    const input = document.getElementById('consoleInput');
    const cmd = input.value.trim();
    if (!cmd) return;

    if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'command', command: cmd }));
        appendConsole(`> ${cmd}`);
        input.value = '';
    } else {
        // Fallback to REST
        api('/api/command', { method: 'POST', body: JSON.stringify({ command: cmd }) })
            .then(data => {
                if (data.log) appendConsole(data.log);
            });
        input.value = '';
    }
}

function clearConsole() {
    document.getElementById('consoleOutput').innerHTML = '';
}

// =============================================
// BACKUPS
// =============================================

async function loadBackups() {
    try {
        const data = await api('/api/backup/list');
        const list = document.getElementById('backupList');

        if (!data.backups || data.backups.length === 0) {
            list.innerHTML = '<div class="empty-state">📦 No backups yet. Create one to protect your world!</div>';
            return;
        }

        list.innerHTML = data.backups.map(b => `
            <div class="list-item">
                <div class="list-item-info">
                    <span class="list-item-icon">📦</span>
                    <div>
                        <div class="list-item-name">${b.name}</div>
                        <div class="list-item-meta">${b.size} MB • ${new Date(b.created).toLocaleString()}</div>
                    </div>
                </div>
                <div class="list-item-actions">
                    <button class="btn btn-ghost" onclick="downloadBackup('${b.name}')" title="Download">⬇️</button>
                    <button class="btn btn-warning" onclick="restoreBackup('${b.name}')" title="Restore">♻️</button>
                    <button class="btn btn-danger" onclick="deleteBackup('${b.name}')" title="Delete">🗑️</button>
                </div>
            </div>
        `).join('');
    } catch { }
}

async function createBackup() {
    const btn = document.getElementById('btnBackup');
    btn.disabled = true;
    btn.textContent = '⏳ Creating...';

    try {
        const data = await api('/api/backup', { method: 'POST' });
        showToast(`Backup created: ${data.backup?.name}`, 'success');
        loadBackups();
    } catch {
        showToast('Failed to create backup', 'error');
    } finally {
        btn.textContent = '📦 Create Backup';
    }
}

async function uploadBackup(input) {
    if (!input.files || input.files.length === 0) return;
    const file = input.files[0];

    if (!file.name.endsWith('.tar.gz')) {
        showToast('Only .tar.gz backup files are supported', 'error');
        input.value = '';
        return;
    }

    const btn = document.getElementById('btnUploadBackup');
    const originalText = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '⏳ Uploading...';

    const formData = new FormData();
    formData.append('file', file);

    try {
        const res = await fetch('/api/backup/upload', {
            method: 'POST',
            body: formData
        });
        const data = await res.json();

        if (!res.ok) throw new Error(data.error || 'Upload failed');

        showToast('Backup successfully uploaded!', 'success');
        loadBackups();
    } catch (err) {
        showToast(`Upload failed: ${err.message}`, 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = originalText;
        input.value = ''; // Reset input
    }
}

function downloadBackup(name) {
    window.open(`/api/backup/download/${name}`, '_blank');
}

async function restoreBackup(name) {
    if (!confirm(`⚠️ Restore backup "${name}"? This will STOP the server and REPLACE current worlds!`)) return;
    try {
        const data = await api(`/api/backup/restore/${name}`, { method: 'POST' });
        showToast(data.message, 'success');
        setTimeout(refreshStatus, 5000);
    } catch {
        showToast('Restore failed', 'error');
    }
}

async function deleteBackup(name) {
    if (!confirm(`Delete backup "${name}"?`)) return;
    try {
        await api(`/api/backup/${name}`, { method: 'DELETE' });
        showToast('Backup deleted', 'success');
        loadBackups();
    } catch { }
}

// =============================================
// WORLDS
// =============================================

async function loadWorlds() {
    try {
        const data = await api('/api/worlds');
        const list = document.getElementById('worldList');

        if (!data.worlds || data.worlds.length === 0) {
            list.innerHTML = '<div class="empty-state">🌍 No worlds found. Start the server to generate one!</div>';
            return;
        }

        list.innerHTML = data.worlds.map(w => `
            <div class="list-item">
                <div class="list-item-info">
                    <span class="list-item-icon">🌍</span>
                    <div>
                        <div class="list-item-name">${w.name}</div>
                        <div class="list-item-meta">${w.size} MB</div>
                    </div>
                </div>
                <div class="list-item-actions">
                    <button class="btn btn-primary" onclick="downloadWorld('${w.name}')">⬇️ Download</button>
                </div>
            </div>
        `).join('');
    } catch { }
}

function downloadWorld(name) {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = `/api/worlds/download/${name}`;
    document.body.appendChild(form);
    form.submit();
    form.remove();
}

// =============================================
// FILE MANAGER
// =============================================

async function navigateFiles(filePath) {
    currentFilePath = filePath;
    document.getElementById('fileBreadcrumb').textContent = `/ ${filePath}`;

    try {
        const data = await api(`/api/files?path=${encodeURIComponent(filePath)}`);
        const list = document.getElementById('fileList');

        if (data.type === 'directory') {
            if (!data.entries || data.entries.length === 0) {
                list.innerHTML = '<div class="empty-state">Empty directory</div>';
                return;
            }

            // Sort: directories first, then files
            const sorted = data.entries.sort((a, b) => {
                if (a.isDirectory && !b.isDirectory) return -1;
                if (!a.isDirectory && b.isDirectory) return 1;
                return a.name.localeCompare(b.name);
            });

            list.innerHTML = sorted.map(entry => {
                const icon = entry.isDirectory ? '📁' : getFileIcon(entry.name);
                const size = entry.isDirectory ? '' : formatSize(entry.size);

                if (entry.isDirectory) {
                    return `
                        <div class="list-item" onclick="navigateFiles('${entry.path}')" style="cursor:pointer">
                            <div class="list-item-info">
                                <span class="list-item-icon">${icon}</span>
                                <div>
                                    <div class="list-item-name">${entry.name}</div>
                                    <div class="list-item-meta">Directory</div>
                                </div>
                            </div>
                        </div>
                    `;
                } else {
                    return `
                        <div class="list-item">
                            <div class="list-item-info">
                                <span class="list-item-icon">${icon}</span>
                                <div>
                                    <div class="list-item-name">${entry.name}</div>
                                    <div class="list-item-meta">${size}</div>
                                </div>
                            </div>
                            <div class="list-item-actions">
                                <button class="btn btn-ghost" onclick="editFile('${entry.path}')">✏️ Edit</button>
                                <button class="btn btn-danger" onclick="deleteFile('${entry.path}')">🗑️</button>
                            </div>
                        </div>
                    `;
                }
            }).join('');
        }
    } catch { }
}

function goUpDirectory() {
    if (!currentFilePath) return;
    const parts = currentFilePath.split('/');
    parts.pop();
    navigateFiles(parts.join('/'));
}

function getFileIcon(name) {
    if (name.endsWith('.properties')) return '⚙️';
    if (name.endsWith('.json')) return '📋';
    if (name.endsWith('.log')) return '📝';
    if (name.endsWith('.txt')) return '📄';
    if (name.endsWith('.dat') || name.endsWith('.db')) return '💾';
    return '📄';
}

function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function editFile(filePath) {
    try {
        const data = await api(`/api/files/read?path=${encodeURIComponent(filePath)}`);
        document.getElementById('editorFileName').textContent = filePath;
        document.getElementById('fileEditorContent').value = data.content;
        document.getElementById('fileEditorContent').dataset.path = filePath;
        document.getElementById('fileEditorModal').classList.add('open');
    } catch {
        showToast('Cannot edit this file', 'error');
    }
}

function closeFileEditor() {
    document.getElementById('fileEditorModal').classList.remove('open');
}

async function saveFile() {
    const textarea = document.getElementById('fileEditorContent');
    const filePath = textarea.dataset.path;
    const content = textarea.value;

    try {
        await api('/api/files/write', {
            method: 'POST',
            body: JSON.stringify({ path: filePath, content })
        });
        showToast('File saved!', 'success');
        closeFileEditor();
    } catch {
        showToast('Failed to save file', 'error');
    }
}

async function deleteFile(filePath) {
    if (!confirm(`Delete "${filePath}"?`)) return;
    try {
        await api(`/api/files?path=${encodeURIComponent(filePath)}`, { method: 'DELETE' });
        showToast('Deleted', 'success');
        navigateFiles(currentFilePath);
    } catch { }
}

// =============================================
// PROPERTIES EDITOR
// =============================================

let propertiesData = {};

async function loadProperties() {
    try {
        const data = await api('/api/properties');
        propertiesData = data.properties || {};
        const grid = document.getElementById('propertiesGrid');

        const dropdownProps = {
            'gamemode': ['survival', 'creative', 'adventure'],
            'difficulty': ['peaceful', 'easy', 'normal', 'hard'],
            'default-player-permission-level': ['visitor', 'member', 'operator'],
            'chat-restriction': ['None', 'Dropped', 'Disabled'],
            'compression-algorithm': ['zlib', 'snappy'],
            'server-authoritative-movement': ['client-auth', 'server-auth', 'server-auth-with-rewind']
        };

        const boolProps = [
            'online-mode', 'allow-cheats', 'allow-list', 'force-gamemode',
            'texturepack-required', 'content-log-file-enabled',
            'correct-player-movement', 'server-authoritative-block-breaking',
            'disable-custom-skins', 'emit-server-telemetry', 'enable-lan-visibility'
        ];

        grid.innerHTML = Object.entries(propertiesData).map(([key, value]) => {
            let inputHtml;

            if (dropdownProps[key]) {
                const options = dropdownProps[key].map(opt =>
                    `<option value="${opt}" ${opt === value ? 'selected' : ''}>${opt}</option>`
                ).join('');
                inputHtml = `<select data-key="${key}">${options}</select>`;
            } else if (boolProps.includes(key)) {
                inputHtml = `<select data-key="${key}">
                    <option value="true" ${value === 'true' ? 'selected' : ''}>true</option>
                    <option value="false" ${value === 'false' ? 'selected' : ''}>false</option>
                </select>`;
            } else {
                inputHtml = `<input type="text" data-key="${key}" value="${value}">`;
            }

            return `
                <div class="property-item">
                    <span class="property-key">${key}</span>
                    <div class="property-value">${inputHtml}</div>
                </div>
            `;
        }).join('');
    } catch { }
}

async function saveProperties() {
    const inputs = document.querySelectorAll('#propertiesGrid [data-key]');
    const props = {};
    inputs.forEach(input => {
        props[input.dataset.key] = input.value;
    });

    try {
        const data = await api('/api/properties', {
            method: 'PUT',
            body: JSON.stringify({ properties: props })
        });
        showToast(data.message || 'Properties saved!', 'success');

        // Offer restart
        if (confirm('Properties saved! Restart server for changes to take effect?')) {
            serverAction('restart');
        }
    } catch {
        showToast('Failed to save properties', 'error');
    }
}

// =============================================
// PLAYERS
// =============================================

async function refreshPlayers() {
    try {
        const data = await api('/api/players');
        const list = document.getElementById('playerList');

        if (!data.players || data.players.length === 0) {
            list.innerHTML = '<div class="empty-state">👤 No players online</div>';
            return;
        }

        list.innerHTML = data.players.map(p => `
            <div class="list-item">
                <div class="list-item-info">
                    <span class="list-item-icon">👤</span>
                    <div>
                        <div class="list-item-name">${p}</div>
                        <div class="list-item-meta">Online</div>
                    </div>
                </div>
                <div class="list-item-actions">
                    <button class="btn btn-ghost" onclick="quickOp('${p}')">⭐ Op</button>
                    <button class="btn btn-danger" onclick="quickKick('${p}')">🚫 Kick</button>
                </div>
            </div>
        `).join('');
    } catch { }
}

async function opPlayer() {
    const name = document.getElementById('opPlayerName').value.trim();
    if (!name) return;
    await api('/api/players/op', { method: 'POST', body: JSON.stringify({ player: name }) });
    showToast(`${name} is now an operator`, 'success');
    document.getElementById('opPlayerName').value = '';
}

async function deopPlayer() {
    const name = document.getElementById('opPlayerName').value.trim();
    if (!name) return;
    await api('/api/players/deop', { method: 'POST', body: JSON.stringify({ player: name }) });
    showToast(`${name} is no longer an operator`, 'success');
}

async function whitelistAdd() {
    const name = document.getElementById('whitelistPlayerName').value.trim();
    if (!name) return;
    await api('/api/players/whitelist', { method: 'POST', body: JSON.stringify({ player: name }) });
    showToast(`${name} added to whitelist`, 'success');
    document.getElementById('whitelistPlayerName').value = '';
}

async function whitelistRemove() {
    const name = document.getElementById('whitelistPlayerName').value.trim();
    if (!name) return;
    await api('/api/players/whitelist', { method: 'DELETE', body: JSON.stringify({ player: name }) });
    showToast(`${name} removed from whitelist`, 'success');
}

async function kickPlayer() {
    const name = document.getElementById('kickPlayerName').value.trim();
    if (!name) return;
    await api('/api/players/ban', { method: 'POST', body: JSON.stringify({ player: name }) });
    showToast(`${name} kicked`, 'success');
    document.getElementById('kickPlayerName').value = '';
    refreshPlayers();
}

function quickOp(name) {
    api('/api/players/op', { method: 'POST', body: JSON.stringify({ player: name }) })
        .then(() => showToast(`${name} is now op`, 'success'));
}

function quickKick(name) {
    api('/api/players/ban', { method: 'POST', body: JSON.stringify({ player: name }) })
        .then(() => { showToast(`${name} kicked`, 'success'); refreshPlayers(); });
}
