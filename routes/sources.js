import express from 'express';

export function createSourcesRouter(context) {
  const router = express.Router();
  const { simulator, docker, terminal, antigravity, browser } = context;

  // Source status
  router.get('/sources', async (req, res) => {
    const simDevice = simulator.getDeviceInfo();
    const dockerAvailable = await docker.isAvailable();
    const containers = dockerAvailable ? await docker.listContainers() : [];

    res.json({
      antigravity: {
        connected: antigravity.connected,
        cdpPort: antigravity.cdpPort,
      },
      simulator: {
        available: simulator.isAvailable(),
        device: simDevice,
        fps: simulator.fps,
      },
      docker: {
        available: dockerAvailable,
        containers,
      },
      terminal: {
        streams: terminal.listStreams(),
      },
      browser: {
        connected: browser.connected,
        cdpPort: browser.cdpPort,
      },
    });
  });

  // ── Simulator Endpoints ────────────────────────────────

  router.post('/simulator/tap', async (req, res) => {
    const { x, y } = req.body;
    if (x == null || y == null) return res.status(400).json({ error: 'x, y required' });
    try {
      await simulator.forwardTap(x, y);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/simulator/type', async (req, res) => {
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: 'text required' });
    try {
      await simulator.typeText(text);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/simulator/key', async (req, res) => {
    const { key } = req.body;
    if (!key) return res.status(400).json({ error: 'key required' });
    try {
      await simulator.pressKey(key);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/simulator/swipe', async (req, res) => {
    const { startX, startY, endX, endY, duration } = req.body;
    if (startX == null || startY == null || endX == null || endY == null) {
      return res.status(400).json({ error: 'startX, startY, endX, endY required' });
    }
    try {
      await simulator.forwardSwipe(startX, startY, endX, endY, duration);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // ── Docker Endpoints ───────────────────────────────────

  router.get('/docker/containers', async (req, res) => {
    const containers = await docker.listContainers();
    res.json(containers);
  });

  router.post('/docker/stream/:containerId', async (req, res) => {
    const ok = await docker.startStream(req.params.containerId);
    res.json({ ok });
  });

  // ── Terminal Endpoints ─────────────────────────────────

  router.get('/terminal/streams', (req, res) => {
    res.json(terminal.listStreams());
  });

  router.get('/terminal/discover', (req, res) => {
    const services = terminal.discoverServices();
    res.json(services);
  });

  router.post('/terminal/start', (req, res) => {
    const { label, command, cwd, cols, rows } = req.body;
    if (!label || !command) return res.status(400).json({ error: 'label and command required' });
    terminal.startStream(label, command, { cwd, cols, rows });
    res.json({ ok: true });
  });

  router.post('/terminal/smart-start', (req, res) => {
    const { label, cols, rows } = req.body;
    if (!label) return res.status(400).json({ error: 'label required' });
    terminal.startSmartStream(label, { cols, rows });
    res.json({ ok: true });
  });

  router.post('/terminal/stop', (req, res) => {
    const { label } = req.body;
    if (!label) return res.status(400).json({ error: 'label required' });
    terminal.stopStream(label);
    res.json({ ok: true });
  });

  router.post('/terminal/resize', (req, res) => {
    const { label, cols, rows } = req.body;
    if (!label || !cols || !rows) return res.status(400).json({ error: 'label, cols, rows required' });
    const ok = terminal.resize(label, cols, rows);
    res.json({ ok });
  });

  // ── Antigravity Endpoints ──────────────────────────────

  router.post('/antigravity/send', async (req, res) => {
    const { message } = req.body;
    if (!message) return res.status(400).json({ error: 'message required' });
    const ok = await antigravity.sendMessage(message);
    res.json({ ok });
  });

  router.post('/antigravity/new-chat', async (req, res) => {
    const ok = await antigravity.newChat();
    res.json({ ok });
  });

  router.post('/antigravity/model', async (req, res) => {
    const { model } = req.body;
    if (!model) return res.status(400).json({ error: 'model required' });
    const ok = await antigravity.selectModel(model);
    res.json({ ok });
  });

  router.get('/antigravity/conversation', async (req, res) => {
    const convId = await antigravity.getConversationId();
    res.json({ conversationId: convId });
  });

  // ── Browser Endpoints ──────────────────────────────────

  router.get('/browser/status', (req, res) => {
    res.json({
      connected: browser.connected,
      cdpPort: browser.cdpPort,
    });
  });

  router.post('/browser/connect', async (req, res) => {
    const ok = await browser.connect();
    if (ok) browser.startStreaming();
    res.json({ ok });
  });

  router.post('/browser/navigate', async (req, res) => {
    const { url } = req.body;
    if (!url) return res.status(400).json({ error: 'url required' });
    const ok = await browser.navigate(url);
    res.json({ ok });
  });

  router.post('/browser/click', async (req, res) => {
    const { x, y } = req.body;
    if (x == null || y == null) return res.status(400).json({ error: 'x, y required' });
    const ok = await browser.click(x, y);
    res.json({ ok });
  });

  router.post('/browser/type', async (req, res) => {
    const { text } = req.body;
    if (!text) return res.status(400).json({ error: 'text required' });
    const ok = await browser.typeText(text);
    res.json({ ok });
  });

  router.post('/browser/key', async (req, res) => {
    const { key } = req.body;
    if (!key) return res.status(400).json({ error: 'key required' });
    const ok = await browser.pressKey(key);
    res.json({ ok });
  });

  return router;
}
