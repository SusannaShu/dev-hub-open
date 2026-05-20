import WebSocket from 'ws';
import { SELECTORS } from './selectors.js';

const RECONNECT_BASE_MS = 2000;
const RECONNECT_MAX_MS = 60_000;
const CDP_TIMEOUT_MS = 5000;

export class AntigravityClient {
  constructor(options = {}) {
    this.cdpPort = options.cdpPort || 9000;
    this.cdpWs = null;
    this.clients = new Set();
    this.connected = false;
    this.messageId = 0;
    this.pendingCallbacks = new Map();

    this._selectorCache = {};
    this._reconnecting = false;
    this._reconnectAttempts = 0;
    this._reconnectTimer = null;
    this._shouldReconnect = true;
    this._eventListeners = new Set();
  }

  async discoverTarget() {
    try {
      const res = await fetch(`http://127.0.0.1:${this.cdpPort}/json/list`);
      const targets = await res.json();
      const pages = targets.filter(t => t.type === 'page' && !t.url.includes('devtools'));

      // Prefer the full-screen Agent Manager or Launchpad windows
      const managerWindow = pages.find(t => 
        t.url.includes('workbench-jetski-agent.html') && 
        (t.title?.toLowerCase().includes('manager') || t.title?.toLowerCase().includes('launchpad'))
      );

      // Fallback to the main workbench page (contains the sidebar chat panel).
      const mainWorkbench = pages.find(t =>
        t.url.includes('workbench.html') &&
        !t.url.includes('jetski-agent') &&
        !t.title?.toLowerCase().includes('settings')
      );

      const target = managerWindow || mainWorkbench || pages[0] || targets[0];
      if (target) {
        console.log(`[Antigravity] Using CDP target: "${target.title}" (${target.id})`);
      }
      return target?.webSocketDebuggerUrl;
    } catch {
      return null;
    }
  }

  async connect() {
    this._shouldReconnect = true;

    const wsUrl = await this.discoverTarget();
    if (!wsUrl) {
      console.log('[Antigravity] CDP not found. Is Antigravity running with --remote-debugging-port=9000?');
      return false;
    }

    return new Promise((resolve) => {
      this.cdpWs = new WebSocket(wsUrl);

      this.cdpWs.on('open', () => {
        console.log('[Antigravity] CDP connected');
        this.connected = true;
        this._reconnectAttempts = 0;
        this._selectorCache = {};
        this._emit('connected');
        resolve(true);
      });

      this.cdpWs.on('message', (data) => {
        try {
          const msg = JSON.parse(data);
          const cb = this.pendingCallbacks.get(msg.id);
          if (cb) {
            cb(msg.result || msg.error);
            this.pendingCallbacks.delete(msg.id);
          }
        } catch { /* ignore parse errors */ }
      });

      this.cdpWs.on('close', () => {
        console.log('[Antigravity] CDP disconnected');
        this.connected = false;
        this._emit('disconnected');
        this._scheduleReconnect();
      });

      this.cdpWs.on('error', (err) => {
        this.connected = false;
        if (!this._reconnecting) resolve(false);
      });
    });
  }

  async ensureConnected() {
    if (this.connected) return true;
    this._shouldReconnect = true;
    this._reconnectAttempts = 0;
    return this.connect();
  }

  _scheduleReconnect() {
    if (!this._shouldReconnect || this._reconnecting) return;
    this._reconnecting = true;
    this._reconnectAttempts++;

    const delay = Math.min(
      RECONNECT_BASE_MS * Math.pow(1.5, this._reconnectAttempts - 1),
      RECONNECT_MAX_MS
    );

    console.log(`[Antigravity] Reconnecting in ${Math.round(delay / 1000)}s (attempt ${this._reconnectAttempts})`);

    this._reconnectTimer = setTimeout(async () => {
      this._reconnecting = false;
      const ok = await this.connect();
      if (ok) {
        console.log('[Antigravity] Reconnected successfully');
        if (this.startPolling) this.startPolling(1000); // from snapshot mixin
      }
    }, delay);
  }

  sendCommand(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!this.cdpWs || this.cdpWs.readyState !== 1) {
        reject(new Error('Not connected'));
        return;
      }
      const id = ++this.messageId;
      this.pendingCallbacks.set(id, (result) => {
        if (result?.exceptionDetails) {
          reject(new Error(result.exceptionDetails.text || 'CDP evaluation error'));
        } else {
          resolve(result);
        }
      });
      this.cdpWs.send(JSON.stringify({ id, method, params }));

      setTimeout(() => {
        if (this.pendingCallbacks.has(id)) {
          this.pendingCallbacks.delete(id);
          reject(new Error('CDP timeout'));
        }
      }, CDP_TIMEOUT_MS);
    });
  }

  async evaluate(expression) {
    const result = await this.sendCommand('Runtime.evaluate', {
      expression,
      returnByValue: true,
    });
    return result?.result?.value;
  }

  async _findSelector(elementKey) {
    if (this._selectorCache[elementKey]) {
      const cached = this._selectorCache[elementKey];
      const stillValid = await this.evaluate(`!!document.querySelector('${cached}')`);
      if (stillValid) return cached;
      delete this._selectorCache[elementKey];
    }

    const candidates = SELECTORS[elementKey];
    if (!candidates) return null;

    for (const selector of candidates) {
      const found = await this.evaluate(`!!document.querySelector('${selector}')`);
      if (found) {
        this._selectorCache[elementKey] = selector;
        return selector;
      }
    }
    return null;
  }

  async _findByText(texts, tagFilter = 'button, a, div[role="button"], span, div') {
    const textsJson = JSON.stringify(texts.map(t => t.toLowerCase()));
    const expr = `
      (() => {
        const targets = ${textsJson};
        const els = Array.from(document.querySelectorAll('${tagFilter}'));
        for (const t of targets) {
          const found = els.find(el => el.textContent.toLowerCase().includes(t));
          if (found) { found.click(); return true; }
        }
        return false;
      })()
    `;
    return await this.evaluate(expr);
  }

  disconnect() {
    this._shouldReconnect = false;
    if (this.stopPolling) this.stopPolling();
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    if (this.cdpWs) {
      this.cdpWs.close();
      this.cdpWs = null;
    }
    this.connected = false;
  }

  on(listener) {
    this._eventListeners.add(listener);
    return () => this._eventListeners.delete(listener);
  }

  _emit(event, data) {
    for (const listener of this._eventListeners) {
      try { listener(event, data); } catch { /* listener error */ }
    }
    const msg = JSON.stringify({ type: 'antigravity-event', event, ...data });
    for (const ws of this.clients) {
      try { if (ws.readyState === 1) ws.send(msg); } catch {}
    }
  }

  _wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}
