const express = require('express');
const { exec, execSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { WebSocketServer } = require('ws');
const multer = require('multer');
const os = require('os');

const app = express();
const PORT = 7860;
const MC_DIR = '/opt/minecraft/server';
const BACKUP_DIR = '/opt/minecraft/backups';
const LOG_FILE = path.join(MC_DIR, 'server.log');
const TUNNEL_LOG = '/opt/minecraft/tunnel.log';

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// File upload config
const upload = multer({ dest: '/tmp/uploads/' });

// ============================================================
// HELPERS
// ============================================================

function isServerRunning() {
    try {
        const result = execSync('screen -list', { encoding: 'utf-8' });
        return result.includes('minecraft');
    } catch (e) {
        return false;
    }
}

function sendCommand(cmd) {
    return new Promise((resolve, reject) => {
        if (!isServerRunning()) {
            return reject(new Error('Server is not running'));
        }
        exec(`screen -S minecraft -p 0 -X stuff "${cmd}\n"`, (err) => {
            if (err) reject(err);
            else resolve(true);
        });
    });
}

function getServerLog(lines = 100) {
    try {
        if (!fs.existsSync(LOG_FILE)) return '';
        const content = fs.readFileSync(LOG_FILE, 'utf-8');
        const allLines = content.split('\n');
        return allLines.slice(-lines).join('\n');
    } catch {
        return '';
    }
}

function parseProperties(filePath) {
    const content = fs.readFileSync(filePath, 'utf-8');
    const props = {};
    content.split('\n').forEach(line => {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith('#')) {
            const idx = trimmed.indexOf('=');
            if (idx > 0) {
                props[trimmed.substring(0, idx)] = trimmed.substring(idx + 1);
            }
        }
    });
    return props;
}

function writeProperties(filePath, props) {
    const lines = Object.entries(props).map(([k, v]) => `${k}=${v}`);
    fs.writeFileSync(filePath, lines.join('\n') + '\n');
}

function getSystemInfo() {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const cpus = os.cpus();
    const loadAvg = os.loadavg();

    return {
        memory: {
            total: Math.round(totalMem / 1024 / 1024),
            used: Math.round(usedMem / 1024 / 1024),
            free: Math.round(freeMem / 1024 / 1024),
            percent: Math.round((usedMem / totalMem) * 100)
        },
        cpu: {
            cores: cpus.length,
            model: cpus[0]?.model || 'Unknown',
            loadAvg: loadAvg.map(l => l.toFixed(2))
        },
        uptime: Math.round(os.uptime()),
        platform: os.platform(),
        arch: os.arch()
    };
}

function getDirSize(dirPath) {
    let size = 0;
    try {
        const entries = fs.readdirSync(dirPath, { withFileTypes: true });
        for (const entry of entries) {
            const fullPath = path.join(dirPath, entry.name);
            if (entry.isFile()) {
                size += fs.statSync(fullPath).size;
            } else if (entry.isDirectory()) {
                size += getDirSize(fullPath);
            }
        }
    } catch { }
    return size;
}

// ============================================================
// API ROUTES
// ============================================================

// --- Server Status ---
app.get('/api/status', (req, res) => {
    const running = isServerRunning();
    const sysInfo = getSystemInfo();
    const propsFile = path.join(MC_DIR, 'server.properties');
    let serverProps = {};
    try { serverProps = parseProperties(propsFile); } catch { }

    const worldsDir = path.join(MC_DIR, 'worlds');
    let worldSize = 0;
    try { worldSize = getDirSize(worldsDir); } catch { }

    // Try to get player count from logs
    let players = { online: 0, max: parseInt(serverProps['max-players'] || '10') };

    res.json({
        running,
        serverName: serverProps['server-name'] || 'Minecraft Server',
        gamemode: serverProps['gamemode'] || 'survival',
        difficulty: serverProps['difficulty'] || 'normal',
        port: serverProps['server-port'] || '19132',
        players,
        worldSize: Math.round(worldSize / 1024 / 1024 * 100) / 100, // MB
        system: sysInfo,
        persistentStorage: (() => { try { fs.accessSync('/data', fs.constants.W_OK); return true; } catch { return false; } })()
    });
});

// --- Start Server ---
app.post('/api/start', async (req, res) => {
    if (isServerRunning()) {
        return res.status(400).json({ error: 'Server is already running' });
    }
    try {
        exec(`cd ${MC_DIR} && screen -dmS minecraft bash -c "LD_LIBRARY_PATH=. ./bedrock_server 2>&1 | tee ${LOG_FILE}"`);
        res.json({ success: true, message: 'Server starting...' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- Stop Server ---
app.post('/api/stop', async (req, res) => {
    if (!isServerRunning()) {
        return res.status(400).json({ error: 'Server is not running' });
    }
    try {
        await sendCommand('stop');
        res.json({ success: true, message: 'Server stopping...' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- Restart Server ---
app.post('/api/restart', async (req, res) => {
    try {
        if (isServerRunning()) {
            await sendCommand('stop');
            // Wait for shutdown
            await new Promise(resolve => setTimeout(resolve, 5000));
        }
        exec(`cd ${MC_DIR} && screen -dmS minecraft bash -c "LD_LIBRARY_PATH=. ./bedrock_server 2>&1 | tee ${LOG_FILE}"`);
        res.json({ success: true, message: 'Server restarting...' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- Send Command ---
app.post('/api/command', async (req, res) => {
    const { command } = req.body;
    if (!command) {
        return res.status(400).json({ error: 'Command is required' });
    }
    try {
        await sendCommand(command);
        // Wait a moment for output
        await new Promise(resolve => setTimeout(resolve, 500));
        const log = getServerLog(20);
        res.json({ success: true, log });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- Get Logs ---
app.get('/api/logs', (req, res) => {
    const lines = parseInt(req.query.lines || '200');
    const log = getServerLog(lines);
    res.json({ log });
});

// ============================================================
// BACKUP ENDPOINTS
// ============================================================

app.post('/api/backup', async (req, res) => {
    const worldsDir = path.join(MC_DIR, 'worlds');
    if (!fs.existsSync(worldsDir)) {
        return res.status(400).json({ error: 'No worlds directory found' });
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupName = `backup-${timestamp}.tar.gz`;
    const backupPath = path.join(BACKUP_DIR, backupName);

    try {
        // Tell server to prepare for backup
        if (isServerRunning()) {
            await sendCommand('save hold');
            await new Promise(resolve => setTimeout(resolve, 3000));
            await sendCommand('save query');
            await new Promise(resolve => setTimeout(resolve, 2000));
        }

        execSync(`tar -czf "${backupPath}" -C "${MC_DIR}" worlds`);

        // Resume saving
        if (isServerRunning()) {
            await sendCommand('save resume');
        }

        const stats = fs.statSync(backupPath);
        res.json({
            success: true,
            backup: {
                name: backupName,
                size: Math.round(stats.size / 1024 / 1024 * 100) / 100,
                created: stats.mtime
            }
        });
    } catch (err) {
        // Make sure to resume saving even on error
        if (isServerRunning()) {
            try { await sendCommand('save resume'); } catch { }
        }
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/backup/upload', upload.single('file'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
    }

    const { originalname, path: targetPath } = req.file;
    if (!originalname.endsWith('.tar.gz')) {
        try { fs.unlinkSync(targetPath); } catch { }
        return res.status(400).json({ error: 'File must be a .tar.gz archive' });
    }

    const fullPath = path.join(BACKUP_DIR, originalname);
    try {
        if (!fs.existsSync(BACKUP_DIR)) {
            fs.mkdirSync(BACKUP_DIR, { recursive: true });
        }

        // Move the uploaded temp file to the backups directory
        fs.renameSync(targetPath, fullPath);
        res.json({ success: true, message: 'Backup successfully imported' });
    } catch (err) {
        try { fs.unlinkSync(targetPath); } catch { }
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/backup/list', (req, res) => {
    try {
        if (!fs.existsSync(BACKUP_DIR)) {
            return res.json({ backups: [] });
        }
        const files = fs.readdirSync(BACKUP_DIR)
            .filter(f => f.endsWith('.tar.gz'))
            .map(f => {
                const stats = fs.statSync(path.join(BACKUP_DIR, f));
                return {
                    name: f,
                    size: Math.round(stats.size / 1024 / 1024 * 100) / 100,
                    created: stats.mtime
                };
            })
            .sort((a, b) => new Date(b.created) - new Date(a.created));
        res.json({ backups: files });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/backup/download/:name', (req, res) => {
    const backupPath = path.join(BACKUP_DIR, req.params.name);
    if (!fs.existsSync(backupPath)) {
        return res.status(404).json({ error: 'Backup not found' });
    }
    // Security: prevent path traversal
    if (!backupPath.startsWith(BACKUP_DIR)) {
        return res.status(403).json({ error: 'Forbidden' });
    }
    res.download(backupPath);
});

app.post('/api/backup/restore/:name', async (req, res) => {
    const backupPath = path.join(BACKUP_DIR, req.params.name);
    if (!fs.existsSync(backupPath)) {
        return res.status(404).json({ error: 'Backup not found' });
    }
    if (!backupPath.startsWith(BACKUP_DIR)) {
        return res.status(403).json({ error: 'Forbidden' });
    }

    try {
        // Stop server first
        if (isServerRunning()) {
            await sendCommand('stop');
            await new Promise(resolve => setTimeout(resolve, 5000));
        }

        // Remove current worlds and restore
        execSync(`rm -rf "${path.join(MC_DIR, 'worlds')}"`);
        execSync(`tar -xzf "${backupPath}" -C "${MC_DIR}"`);

        // Restart server
        exec(`cd ${MC_DIR} && screen -dmS minecraft bash -c "LD_LIBRARY_PATH=. ./bedrock_server 2>&1 | tee ${LOG_FILE}"`);

        res.json({ success: true, message: 'Backup restored. Server restarting...' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/backup/:name', (req, res) => {
    const backupPath = path.join(BACKUP_DIR, req.params.name);
    if (!fs.existsSync(backupPath)) {
        return res.status(404).json({ error: 'Backup not found' });
    }
    if (!backupPath.startsWith(BACKUP_DIR)) {
        return res.status(403).json({ error: 'Forbidden' });
    }
    fs.unlinkSync(backupPath);
    res.json({ success: true });
});

// ============================================================
// FILE MANAGER ENDPOINTS
// ============================================================

app.get('/api/files', (req, res) => {
    const reqPath = req.query.path || '';
    const fullPath = path.join(MC_DIR, reqPath);

    // Prevent path traversal
    if (!fullPath.startsWith(MC_DIR)) {
        return res.status(403).json({ error: 'Forbidden' });
    }

    if (!fs.existsSync(fullPath)) {
        return res.status(404).json({ error: 'Path not found' });
    }

    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
        const entries = fs.readdirSync(fullPath, { withFileTypes: true }).map(entry => {
            const entryPath = path.join(fullPath, entry.name);
            const entryStat = fs.statSync(entryPath);
            return {
                name: entry.name,
                path: path.join(reqPath, entry.name),
                isDirectory: entry.isDirectory(),
                size: entryStat.size,
                modified: entryStat.mtime
            };
        });
        res.json({ type: 'directory', path: reqPath, entries });
    } else {
        res.json({ type: 'file', path: reqPath, size: stat.size, modified: stat.mtime });
    }
});

app.get('/api/files/read', (req, res) => {
    const reqPath = req.query.path || '';
    const fullPath = path.join(MC_DIR, reqPath);

    if (!fullPath.startsWith(MC_DIR)) {
        return res.status(403).json({ error: 'Forbidden' });
    }
    if (!fs.existsSync(fullPath)) {
        return res.status(404).json({ error: 'File not found' });
    }

    const stat = fs.statSync(fullPath);
    // Don't read files larger than 5MB
    if (stat.size > 5 * 1024 * 1024) {
        return res.status(400).json({ error: 'File too large to read (>5MB)' });
    }

    try {
        const content = fs.readFileSync(fullPath, 'utf-8');
        res.json({ path: reqPath, content, size: stat.size });
    } catch {
        res.status(400).json({ error: 'Cannot read file (may be binary)' });
    }
});

app.post('/api/files/write', (req, res) => {
    const { path: filePath, content } = req.body;
    if (!filePath) {
        return res.status(400).json({ error: 'Path is required' });
    }

    const fullPath = path.join(MC_DIR, filePath);
    if (!fullPath.startsWith(MC_DIR)) {
        return res.status(403).json({ error: 'Forbidden' });
    }

    try {
        const dir = path.dirname(fullPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        fs.writeFileSync(fullPath, content);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/files', (req, res) => {
    const reqPath = req.query.path || '';
    const fullPath = path.join(MC_DIR, reqPath);

    if (!fullPath.startsWith(MC_DIR) || reqPath === '' || reqPath === '/') {
        return res.status(403).json({ error: 'Forbidden' });
    }
    if (!fs.existsSync(fullPath)) {
        return res.status(404).json({ error: 'Not found' });
    }

    try {
        const stat = fs.statSync(fullPath);
        if (stat.isDirectory()) {
            fs.rmSync(fullPath, { recursive: true });
        } else {
            fs.unlinkSync(fullPath);
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/files/upload', upload.single('file'), (req, res) => {
    const targetPath = req.body.path || '';
    const fullPath = path.join(MC_DIR, targetPath, req.file.originalname);

    if (!fullPath.startsWith(MC_DIR)) {
        return res.status(403).json({ error: 'Forbidden' });
    }

    try {
        const dir = path.dirname(fullPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        fs.renameSync(req.file.path, fullPath);
        res.json({ success: true, path: path.join(targetPath, req.file.originalname) });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================
// SERVER PROPERTIES ENDPOINTS
// ============================================================

app.get('/api/properties', (req, res) => {
    const propsFile = path.join(MC_DIR, 'server.properties');
    try {
        const props = parseProperties(propsFile);
        res.json({ properties: props });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/api/properties', (req, res) => {
    const propsFile = path.join(MC_DIR, 'server.properties');
    const { properties } = req.body;
    if (!properties || typeof properties !== 'object') {
        return res.status(400).json({ error: 'Properties object is required' });
    }

    try {
        // Merge with existing
        let existing = {};
        try { existing = parseProperties(propsFile); } catch { }
        const merged = { ...existing, ...properties };
        writeProperties(propsFile, merged);
        res.json({ success: true, message: 'Properties saved. Restart server for changes to take effect.' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================
// PLAYER MANAGEMENT
// ============================================================

app.get('/api/players', (req, res) => {
    // Attempt to get players from recent log
    const log = getServerLog(50);
    const connectedPlayers = [];

    // Parse log for player connections (basic heuristic)
    const lines = log.split('\n');
    const connected = new Set();
    for (const line of lines) {
        const joinMatch = line.match(/Player connected: ([^,]+)/);
        const leaveMatch = line.match(/Player disconnected: ([^,]+)/);
        if (joinMatch) connected.add(joinMatch[1]);
        if (leaveMatch) connected.delete(leaveMatch[1]);
    }

    res.json({ players: Array.from(connected) });
});

app.post('/api/players/whitelist', async (req, res) => {
    const { player } = req.body;
    if (!player) return res.status(400).json({ error: 'Player name required' });
    try {
        await sendCommand(`whitelist add "${player}"`);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/players/whitelist', async (req, res) => {
    const { player } = req.body;
    if (!player) return res.status(400).json({ error: 'Player name required' });
    try {
        await sendCommand(`whitelist remove "${player}"`);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/players/ban', async (req, res) => {
    const { player } = req.body;
    if (!player) return res.status(400).json({ error: 'Player name required' });
    try {
        await sendCommand(`kick "${player}" You have been banned`);
        // BDS uses allowlist, for banning we'd need to manage it differently
        // For now, kick + log
        res.json({ success: true, message: `Kicked ${player}` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/players/op', async (req, res) => {
    const { player } = req.body;
    if (!player) return res.status(400).json({ error: 'Player name required' });
    try {
        await sendCommand(`op "${player}"`);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/players/deop', async (req, res) => {
    const { player } = req.body;
    if (!player) return res.status(400).json({ error: 'Player name required' });
    try {
        await sendCommand(`deop "${player}"`);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================
// WORLD MANAGEMENT
// ============================================================

app.get('/api/worlds', (req, res) => {
    const worldsDir = path.join(MC_DIR, 'worlds');
    try {
        if (!fs.existsSync(worldsDir)) {
            return res.json({ worlds: [] });
        }
        const worlds = fs.readdirSync(worldsDir, { withFileTypes: true })
            .filter(d => d.isDirectory())
            .map(d => {
                const worldPath = path.join(worldsDir, d.name);
                const size = getDirSize(worldPath);
                return {
                    name: d.name,
                    size: Math.round(size / 1024 / 1024 * 100) / 100
                };
            });
        res.json({ worlds });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/worlds/download/:name', (req, res) => {
    const worldPath = path.join(MC_DIR, 'worlds', req.params.name);
    if (!fs.existsSync(worldPath)) {
        return res.status(404).json({ error: 'World not found' });
    }

    const tmpFile = `/tmp/world-${Date.now()}.tar.gz`;
    try {
        execSync(`tar -czf "${tmpFile}" -C "${path.join(MC_DIR, 'worlds')}" "${req.params.name}"`);
        res.download(tmpFile, `${req.params.name}.tar.gz`, () => {
            try { fs.unlinkSync(tmpFile); } catch { }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ============================================================
// WEBSOCKET - CONSOLE STREAMING
// ============================================================

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws/console' });

let logWatcher = null;
let lastLogSize = 0;

function startLogWatcher() {
    if (logWatcher) return;

    logWatcher = setInterval(() => {
        try {
            if (!fs.existsSync(LOG_FILE)) return;
            const stat = fs.statSync(LOG_FILE);
            if (stat.size > lastLogSize) {
                const stream = fs.createReadStream(LOG_FILE, {
                    start: lastLogSize,
                    encoding: 'utf-8'
                });
                let newContent = '';
                stream.on('data', chunk => { newContent += chunk; });
                stream.on('end', () => {
                    if (newContent.trim()) {
                        wss.clients.forEach(client => {
                            if (client.readyState === 1) {
                                client.send(JSON.stringify({ type: 'log', data: newContent }));
                            }
                        });
                    }
                });
                lastLogSize = stat.size;
            }
        } catch { }
    }, 1000);
}

wss.on('connection', (ws) => {
    console.log('[WS] Client connected to console');
    startLogWatcher();

    // Send existing log
    const existingLog = getServerLog(100);
    if (existingLog) {
        ws.send(JSON.stringify({ type: 'log', data: existingLog }));
    }

    ws.on('message', async (data) => {
        try {
            const msg = JSON.parse(data);
            if (msg.type === 'command' && msg.command) {
                await sendCommand(msg.command);
            }
        } catch { }
    });

    ws.on('close', () => {
        console.log('[WS] Client disconnected');
        if (wss.clients.size === 0 && logWatcher) {
            clearInterval(logWatcher);
            logWatcher = null;
        }
    });
});

// ============================================================
// STATUS CHECK (persistent storage)
// ============================================================

app.get('/api/storage', (req, res) => {
    let persistent = false;
    try {
        fs.accessSync('/data', fs.constants.W_OK);
        persistent = true;
    } catch { }

    res.json({
        persistent,
        backupDir: BACKUP_DIR,
        serverDir: MC_DIR
    });
});

// ============================================================
// TUNNEL STATUS
// ============================================================

app.get('/api/tunnel/status', (req, res) => {
    if (!fs.existsSync(TUNNEL_LOG)) {
        return res.json({ status: 'offline', claimUrl: null, address: null });
    }

    try {
        const logs = fs.readFileSync(TUNNEL_LOG, 'utf8');

        // Check for claim/setup link
        const claimMatch = logs.match(/https:\/\/[a-zA-Z0-9.-]+\/claim\/[a-zA-Z0-9]+/);
        if (claimMatch && !logs.toLowerCase().includes('tunnel running')) {
            return res.json({
                status: 'unclaimed',
                claimUrl: claimMatch[0],
                address: null
            });
        }

        // Check if running and grab the address
        if (logs.toLowerCase().includes('tunnel running') || logs.includes('Registered tunnel')) {
            // Parse allocated address from tunnel log output
            // New playit agent might show: "tunnel running, 1 tunnels registered" 
            // but it doesn't always show the public address in the text logs.
            const addressMatch = logs.match(/([a-zA-Z0-9-]+\.playit\.(gg|link):\d+)/);

            if (addressMatch) {
                return res.json({
                    status: 'online',
                    claimUrl: null,
                    address: addressMatch[1]
                });
            }

            // Detect if claimed but no tunnels added
            if (logs.includes('0 tunnels registered')) {
                return res.json({
                    status: 'online',
                    claimUrl: null,
                    address: 'ADD_TUNNEL'
                });
            }

            // If running but address not spotted yet
            return res.json({
                status: 'starting',
                claimUrl: null,
                address: null
            });
        }

        return res.json({ status: 'offline', claimUrl: null, address: null });
    } catch (e) {
        return res.status(500).json({ error: 'Failed to read tunnel status' });
    }
});

// DEBUG
app.get('/api/debug/tunnel-log', (req, res) => {
    try {
        if (!fs.existsSync(TUNNEL_LOG)) return res.send('NO_FILE');
        const logs = fs.readFileSync(TUNNEL_LOG, 'utf8');
        res.type('text/plain').send('LOGS START\n' + logs + '\nLOGS END');
    } catch (e) {
        res.send('ERROR: ' + e.message);
    }
});

// ============================================================
// START
// ============================================================

server.listen(PORT, '0.0.0.0', () => {
    console.log(`[API] Dashboard running at http://0.0.0.0:${PORT}`);
    console.log(`[API] MC Server dir: ${MC_DIR}`);
    console.log(`[API] Backups dir: ${BACKUP_DIR}`);

    // ---- Keep-Alive Ping ----
    // HF Spaces pauses free spaces after ~48h of no traffic.
    // This self-ping every 25min keeps the space awake.
    const http = require('http');
    setInterval(() => {
        const req = http.get(`http://localhost:${PORT}/api/status`, (res) => {
            res.resume(); // consume response
        });
        req.on('error', () => { }); // ignore errors silently
        req.end();
        console.log('[API] Keep-alive ping sent');
    }, 25 * 60 * 1000); // every 25 minutes
});
