/**
 * Antigravity Dev Hub -- Main Server
 * Multi-source remote dev dashboard with mock-backend SESSION auth
 */
import express from 'express';
import { createServer } from 'http';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { config } from 'dotenv';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { networkInterfaces } from 'os';

import { SimulatorSource } from './sources/simulator.js';
import { TerminalSource } from './sources/terminal.js';
import { DockerSource } from './sources/docker.js';
import { AntigravitySource } from './sources/antigravity/index.js';
import { BrowserSource } from './sources/browser.js';
import { FoldersAPI } from './folders/folders-api.js';
import { ConversationsAPI } from './sources/conversations-api.js';
import { NoteParser } from './sources/note-parser.js';
import { TriageEngine } from './sources/triage-engine.js';
import { TaskQueue } from './sources/task-queue.js';
import { TaskExecutor } from './sources/task-executor.js';
import { MittensNotify } from './sources/notify.js';
import { GitOps } from './sources/git-ops.js';

import { createAuth } from './routes/auth.js';
import { createSourcesRouter } from './routes/sources.js';
import { createTasksRouter } from './routes/tasks.js';
import { setupWebSocketHub } from './websockets/hub.js';
import { CloudflareTunnel } from './utils/tunnel.js';
import { listPresets, getPreset } from './presets/configs.js';
import { bootPreset, stopPreset, stopService, getStatus } from './presets/boot-service.js';

config();

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = parseInt(process.env.PORT || '4000', 10);
const mock-backend_URL = process.env.mock-backend_URL || 'http://localhost:8080';
let lanAddress = null;

// ── Express Setup ──────────────────────────────────────
const app = express();
app.use(compression());
app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));

// CORS for tunnel domains
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && (
    origin.includes('trycloudflare.com') ||
    origin.includes('localhost') ||
    origin.includes('127.0.0.1')
  )) {
    res.header('Access-Control-Allow-Origin', origin);
    res.header('Access-Control-Allow-Credentials', 'true');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(200);
  next();
});

app.use(express.static(join(__dirname, 'public')));

// ── Auth Middleware ────────────────────────────────────
const { router: authRouter, authCheck, validateSESSION } = createAuth(mock-backend_URL);
app.use('/api', authCheck);

// ── Initialize Sources ─────────────────────────────────
const simulator = new SimulatorSource({
  fps: parseInt(process.env.SIM_FPS || '5', 10),
  device: process.env.SIM_DEVICE || 'booted',
});
const terminal = new TerminalSource();
const docker = new DockerSource();
const antigravity = new AntigravitySource({
  cdpPort: parseInt(process.env.CDP_PORT || '9000', 10),
});
const browser = new BrowserSource({
  port: parseInt(process.env.BROWSER_CDP_PORT || '9222', 10),
});
const folders = new FoldersAPI();
const conversations = new ConversationsAPI();

// ── Initialize Pipeline Modules ────────────────────────
const noteParser = new NoteParser(antigravity);
const triageEngine = new TriageEngine();
const taskQueue = new TaskQueue();
const notify = new MittensNotify();
const gitOps = new GitOps();
const taskExecutor = new TaskExecutor({
  antigravity,
  taskQueue,
  gitOps,
  notify,
  mock-backendUrl: mock-backend_URL,
});

// ── WebSocket Hub ──────────────────────────────────────
const server = createServer(app);
const { autoBootSources, broadcastTunnelUrl } = setupWebSocketHub(server, {
  validateSESSION,
  simulator,
  terminal,
  docker,
  antigravity,
  browser,
  taskQueue,
  port: PORT,
});

// ── REST API Endpoints ─────────────────────────────────

// Health & boot
app.get('/health', (req, res) => {
  res.json({
    ok: true,
    uptime: process.uptime(),
    lanAddress,
    sources: {
      antigravity: antigravity.connected,
      simulator: simulator.isAvailable(),
      docker: docker.docker !== null,
      terminal: terminal.listStreams().length,
      browser: browser.connected,
    },
  });
});

app.post('/api/boot', async (req, res) => {
  const results = await autoBootSources();
  res.json({ ok: true, ...results });
});

// Preset boot routes
app.get('/api/presets', (req, res) => {
  res.json(listPresets());
});

app.post('/api/presets/boot', async (req, res) => {
  const { preset } = req.body;
  if (!preset) return res.status(400).json({ error: 'preset is required' });
  const config = getPreset(preset);
  if (!config) return res.status(404).json({ error: `Unknown preset: ${preset}` });

  try {
    const result = await bootPreset(preset, { simulator, docker, terminal, browser });

    // Auto-boot Dev Hub sources based on preset
    if (config.simulator && simulator.isAvailable() && !simulator.pollInterval) {
      simulator.start();
    }
    if (config.docker && docker.docker) {
      const available = await docker.isAvailable();
      if (available) {
        const containers = await docker.listContainers();
        const target = config.services.find(s => s.docker);
        if (target) {
          const found = containers.find(c => c.name.includes('backend_mock-backend') || c.name.includes('mock-backend'));
          if (found) await docker.startStream(found.id);
        }
      }
    }

    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/presets/stop', (req, res) => {
  const result = stopPreset();
  res.json({ ok: true, ...result });
});

app.post('/api/presets/stop-service', (req, res) => {
  const { serviceId } = req.body;
  if (!serviceId) return res.status(400).json({ error: 'serviceId is required' });
  const stopped = stopService(serviceId);
  res.json({ ok: stopped });
});

app.get('/api/presets/status', (req, res) => {
  res.json(getStatus());
});

// Mount routers
app.use('/api', authRouter);
app.use('/api', createSourcesRouter({ simulator, docker, terminal, antigravity, browser }));
// Proxy dev-task endpoints to mock-backend for remote clients
const devTaskProxy = async (req, res) => {
  const url = `${mock-backend_URL}${req.originalUrl}`;
  try {
    const headers = { ...req.headers };
    delete headers.host;
    if (!headers.authorization && req.cookies?.devhub_session) {
      headers.authorization = `Bearer ${req.cookies.devhub_session}`;
    }

    const options = { method: req.method, headers };
    if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
      options.body = JSON.stringify(req.body);
    }
    
    const response = await fetch(url, options);
    const data = await response.text();
    
    res.status(response.status);
    for (const [key, val] of response.headers.entries()) {
      res.setHeader(key, val);
    }
    res.send(data);
  } catch (err) {
    console.error(`[Proxy] ${req.originalUrl} error:`, err.message);
    res.status(500).json({ error: 'Proxy failed to reach mock-backend' });
  }
};

// Legacy pipeline endpoints (queue, executor, git, etc.)
app.use('/api', createTasksRouter({ noteParser, triageEngine, taskQueue, taskExecutor, notify, gitOps, folders }));

// Register folder and conversation routes
folders.registerRoutes(app);
conversations.registerRoutes(app);

// Fallback Proxy: Anything else under /api/* goes to mock-backend (e.g. Mittens app requests)
app.use('/api', devTaskProxy);

// Tunnel instance
const tunnel = new CloudflareTunnel(PORT);
tunnel.on('url', url => broadcastTunnelUrl(url));

// Tunnel URL endpoint (for Mittens WebView)
app.get('/api/tunnel-url', (req, res) => {
  res.json({ tunnelUrl: tunnel.tunnelUrl, lanAddress });
});

// ── Startup ────────────────────────────────────────────
async function startup() {
  console.log('');
  console.log('  Antigravity Dev Hub');
  console.log('  -------------------');
  console.log('');

  if (docker.init()) {
    const available = await docker.isAvailable();
    if (available) {
      console.log('[OK] Docker connected');
      const containers = await docker.listContainers();
      console.log(`     ${containers.length} running containers`);
      const defaultContainer = process.env.DOCKER_CONTAINER;
      if (defaultContainer) {
        const found = containers.find(c => c.name.includes(defaultContainer) || c.id.startsWith(defaultContainer));
        if (found) {
          await docker.startStream(found.id);
          console.log(`     Streaming logs: ${found.name}`);
        }
      }
    } else {
      console.log('[--] Docker not available');
    }
  }

  if (simulator.isAvailable()) {
    const device = simulator.getDeviceInfo();
    console.log(`[OK] Simulator: ${device?.name || 'booted'}`);
    simulator.start();
  } else {
    console.log('[--] No simulator booted');
  }

  const cdpConnected = await antigravity.connect();
  if (cdpConnected) {
    console.log('[OK] Antigravity CDP connected');
    antigravity.startPolling(1000);
  } else {
    console.log('[--] Antigravity not detected (launch with --remote-debugging-port=9000)');
  }

  const browserConnected = await browser.connect();
  if (browserConnected) {
    console.log(`[OK] Browser CDP connected (:${browser.cdpPort})`);
    browser.startStreaming();
  } else {
    console.log(`[--] Browser CDP not detected (:${browser.cdpPort})`);
  }

  console.log(`[OK] Folders: ${folders.getFolders().length} projects loaded`);
  console.log(`[OK] Conversations: ${conversations.listAll().length} indexed`);



  const queueStatus = taskQueue.getStatus();
  console.log(`[OK] Task Queue: ${queueStatus.total} tasks (${queueStatus.pending} pending, ${queueStatus.running} running)`);
  console.log(`[OK] Auth: mock-backend SESSION via ${mock-backend_URL}`);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`\n  Local: http://localhost:${PORT}`);
    try {
      const nets = networkInterfaces();
      for (const name of Object.keys(nets)) {
        for (const net of nets[name]) {
          if (net.family === 'IPv4' && !net.internal) {
            lanAddress = `http://${net.address}:${PORT}`;
            console.log(`  LAN:   ${lanAddress}`);
          }
        }
      }
    } catch {}
    console.log('');

    if (process.env.TUNNEL_ENABLED === 'true') {
      tunnel.start();
    }



    const termConfig = process.env.TERMINAL_STREAMS || '';
    if (termConfig && termConfig !== 'metro:tail -f /dev/null') {
      const pairs = termConfig.split(',').map(s => s.trim()).filter(Boolean);
      for (const pair of pairs) {
        const colonIdx = pair.indexOf(':');
        if (colonIdx > 0) {
          const label = pair.substring(0, colonIdx).trim();
          const command = pair.substring(colonIdx + 1).trim();
          const known = terminal.discoverServices().find(s => s.label === label);
          if (known) {
            terminal.startSmartStream(label, { cwd: process.cwd() });
          } else {
            terminal.startStream(label, command, { cwd: process.cwd() });
          }
          console.log(`[OK] Terminal: ${label}`);
        }
      }
    }
  });
}

process.on('SIGINT', () => {
  console.log('\nShutting down...');
  taskExecutor.stop();
  simulator.stop();
  terminal.stopAll();
  docker.stopAll();
  antigravity.disconnect();
  browser.disconnect();
  tunnel.stop();
  server.close();
  process.exit(0);
});

startup();
