import { WebSocketServer, WebSocket } from 'ws';

export function setupWebSocketHub(server, context) {
  const { 
    validateSESSION, 
    simulator, 
    terminal, 
    docker, 
    antigravity, 
    browser, 
    maestro, 
    taskQueue, 
    port 
  } = context;
  
  const wss = new WebSocketServer({ server, path: '/ws' });
  let sourcesBooted = false;
  const AUTO_BOOT = process.env.AUTO_BOOT_SOURCES !== 'false';
  let currentTunnelUrl = null;

  wss.on('connection', async (ws, req) => {
    // Check auth from query params (SESSION)
    const url = new URL(req.url, `http://localhost:${port}`);
    const session = url.searchParams.get('session');

    if (session) {
      const user = await validateSESSION(session);
      if (!user || (!user.access_dev && user.username !== 'susanna')) {
        ws.close(4001, 'unauthorized');
        return;
      }
    } else {
      // Also accept cookie-based auth via the upgrade request
      const cookies = req.headers.cookie || '';
      const sessionMatch = cookies.match(/devhub_session=([^;]+)/);
      if (sessionMatch) {
        const user = await validateSESSION(sessionMatch[1]);
        if (!user || (!user.access_dev && user.username !== 'susanna')) {
          ws.close(4001, 'unauthorized');
          return;
        }
      }
    }

    console.log('[Hub] New WebSocket client connected');

    // Auto-boot sources on first authenticated connection
    if (AUTO_BOOT && !sourcesBooted) {
      autoBootSources().catch(err => {
        console.error('[Boot] Auto-boot failed:', err.message);
      });
    }

    // Send current tunnel URL if available
    if (currentTunnelUrl) {
      ws.send(JSON.stringify({ type: 'tunnel-url', url: currentTunnelUrl }));
    }

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data);

        switch (msg.action) {
          // ── Source subscriptions ──
          case 'subscribe-simulator':
            simulator.addClient(ws);
            break;
          case 'subscribe-antigravity':
            antigravity.addClient(ws);
            break;
          case 'subscribe-terminal':
            terminal.addClient(msg.label, ws);
            break;
          case 'subscribe-docker':
            docker.addClient(msg.containerId, ws);
            break;
          case 'subscribe-browser':
            browser.addClient(ws);
            break;

          // ── Simulator interactions ──
          case 'simulator-tap':
            simulator.forwardTap(msg.x, msg.y).catch(e => console.error('[Hub] Tap failed:', e.message));
            break;
          case 'simulator-type':
            simulator.typeText(msg.text).catch(e => console.error('[Hub] Type failed:', e.message));
            break;
          case 'simulator-key':
            simulator.pressKey(msg.key).catch(e => console.error('[Hub] Key failed:', e.message));
            break;
          case 'simulator-swipe':
            simulator.forwardSwipe(msg.startX, msg.startY, msg.endX, msg.endY, msg.duration).catch(e => console.error('[Hub] Swipe failed:', e.message));
            break;

          // ── Antigravity interactions ──
          case 'antigravity-send':
            antigravity.sendMessage(msg.message).catch(e => console.error('[Hub] AG send failed:', e.message));
            break;
          case 'antigravity-new-chat':
            antigravity.newChat().catch(e => console.error('[Hub] AG new-chat failed:', e.message));
            break;
          case 'antigravity-model':
            antigravity.selectModel(msg.model).catch(e => console.error('[Hub] AG model failed:', e.message));
            break;

          // ── Terminal interactions ──
          case 'terminal-input':
            terminal.sendInput(msg.label, msg.text);
            break;
          case 'terminal-resize':
            terminal.resize(msg.label, msg.cols, msg.rows);
            break;

          // ── Browser interactions ──
          case 'browser-click':
            browser.click(msg.x, msg.y).catch(e => console.error('[Hub] Browser click failed:', e.message));
            break;
          case 'browser-type':
            browser.typeText(msg.text).catch(e => console.error('[Hub] Browser type failed:', e.message));
            break;
          case 'browser-key':
            browser.pressKey(msg.key).catch(e => console.error('[Hub] Browser key failed:', e.message));
            break;
          case 'browser-navigate':
            browser.navigate(msg.url).catch(e => console.error('[Hub] Browser nav failed:', e.message));
            break;

          // ── Maestro interactions ──
          case 'subscribe-maestro':
            maestro.addClient(ws);
            break;
          case 'maestro-run':
            maestro.runFlow(msg.flow).catch(e => console.error('[Hub] Maestro run failed:', e.message));
            break;
          case 'maestro-cancel':
            maestro.cancel();
            break;

          default:
            console.log('[Hub] Unknown action:', msg.action);
        }
      } catch (err) {
        console.error('[Hub] Message parse error:', err.message);
      }
    });

    ws.on('close', () => {
      console.log('[Hub] Client disconnected');
    });
  });

  // ── Broadcast task queue events via WebSocket ──────────
  taskQueue.onEvent((event, data) => {
    const msg = JSON.stringify({ type: 'task-event', event, ...data });
    for (const client of wss.clients) {
      try {
        if (client.readyState === WebSocket.OPEN) {
          client.send(msg);
        }
      } catch { /* client gone */ }
    }
  });

  function broadcastTunnelUrl(url) {
    currentTunnelUrl = url;
    const msg = JSON.stringify({ type: 'tunnel-url', url });
    for (const client of wss.clients) {
      try { if (client.readyState === WebSocket.OPEN) client.send(msg); } catch {}
    }
  }

  // ── Auto-Boot Sources ──────────────────────────────────
  async function autoBootSources() {
    if (sourcesBooted) return { alreadyBooted: true };
    sourcesBooted = true;
    console.log('[Boot] Auto-booting all sources...');

    const results = { antigravity: false, simulator: false, docker: false, terminal: [], browser: false };

    // Antigravity CDP
    if (!antigravity.connected) {
      const ok = await antigravity.ensureConnected();
      results.antigravity = ok;
      if (ok) antigravity.startPolling(1000);
    } else {
      results.antigravity = true;
    }

    // Simulator
    if (simulator.isAvailable() && !simulator.pollInterval) {
      simulator.start();
      results.simulator = true;
    } else {
      results.simulator = simulator.isAvailable();
    }

    // Docker
    if (!docker.docker) docker.init();
    const dockerOk = await docker.isAvailable();
    if (dockerOk) {
      const containers = await docker.listContainers();
      const target = process.env.DOCKER_CONTAINER;
      if (target) {
        const found = containers.find(c =>
          c.name.includes(target) || c.id.startsWith(target)
        );
        if (found) {
          await docker.startStream(found.id);
          results.docker = true;
        }
      }
    }

    // Terminal -- auto-start configured streams
    const termConfig = process.env.TERMINAL_STREAMS || '';
    if (termConfig && termConfig !== 'metro:tail -f /dev/null') {
      const pairs = termConfig.split(',').map(s => s.trim()).filter(Boolean);
      for (const pair of pairs) {
        const colonIdx = pair.indexOf(':');
        if (colonIdx > 0) {
          const label = pair.substring(0, colonIdx).trim();
          const command = pair.substring(colonIdx + 1).trim();
          if (!terminal.streams.has(label)) {
            const known = terminal.discoverServices().find(s => s.label === label);
            if (known) {
              terminal.startSmartStream(label, { cwd: process.cwd() });
            } else {
              terminal.startStream(label, command, { cwd: process.cwd() });
            }
            results.terminal.push(label);
          }
        }
      }
    }

    // Browser CDP
    if (!browser.connected) {
      const ok = await browser.connect();
      if (ok) {
        browser.startStreaming();
        results.browser = true;
      }
    } else {
      results.browser = true;
    }

    console.log('[Boot] Results:', JSON.stringify(results));
    return results;
  }

  return { wss, autoBootSources, broadcastTunnelUrl };
}
