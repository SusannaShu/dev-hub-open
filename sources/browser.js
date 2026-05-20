/**
 * Browser Source -- Generic CDP bridge for any Chrome/Chromium browser.
 *
 * Unlike AntigravitySource (which targets the AI chat UI specifically),
 * this source connects to any Chrome instance for general web browsing.
 * Useful for viewing mock-backend admin, the running app in a browser, etc.
 *
 * Features:
 *   - Page screenshots for visual streaming
 *   - Mouse click forwarding (Input.dispatchMouseEvent)
 *   - Keyboard input forwarding (Input.dispatchKeyEvent)
 *   - URL navigation (Page.navigate)
 *   - Page title/URL tracking
 */
import WebSocket from 'ws';

const CDP_TIMEOUT_MS = 5000;
const SCREENSHOT_INTERVAL_MS = 500;

export class BrowserSource {
  constructor(options = {}) {
    this.cdpPort = options.port || 9222;
    this.cdpWs = null;
    this.clients = new Set();
    this.connected = false;
    this.pollInterval = null;
    this.lastScreenshot = null;
    this.lastPageInfo = null;
    this.messageId = 0;
    this.pendingCallbacks = new Map();
  }

  /** Discover Chrome CDP WebSocket URL */
  async discoverTarget() {
    try {
      const res = await fetch(`http://127.0.0.1:${this.cdpPort}/json/list`);
      const targets = await res.json();
      const target = targets.find(t =>
        t.type === 'page' && !t.url.includes('devtools')
      ) || targets[0];
      return target?.webSocketDebuggerUrl;
    } catch {
      return null;
    }
  }

  /** Connect to browser via CDP */
  async connect() {
    const wsUrl = await this.discoverTarget();
    if (!wsUrl) return false;

    return new Promise((resolve) => {
      this.cdpWs = new WebSocket(wsUrl);

      this.cdpWs.on('open', () => {
        this.connected = true;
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
        } catch {}
      });

      this.cdpWs.on('close', () => {
        this.connected = false;
      });

      this.cdpWs.on('error', () => {
        this.connected = false;
        resolve(false);
      });
    });
  }

  /** Send CDP command */
  sendCommand(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!this.cdpWs || this.cdpWs.readyState !== 1) {
        reject(new Error('Not connected'));
        return;
      }
      const id = ++this.messageId;
      this.pendingCallbacks.set(id, resolve);
      this.cdpWs.send(JSON.stringify({ id, method, params }));

      setTimeout(() => {
        if (this.pendingCallbacks.has(id)) {
          this.pendingCallbacks.delete(id);
          reject(new Error('CDP timeout'));
        }
      }, CDP_TIMEOUT_MS);
    });
  }

  /** Take a screenshot and return as base64 */
  async captureScreenshot() {
    try {
      const result = await this.sendCommand('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 60,
      });
      return result?.data; // base64 encoded
    } catch {
      return null;
    }
  }

  /** Get current page info */
  async getPageInfo() {
    try {
      const result = await this.sendCommand('Runtime.evaluate', {
        expression: 'JSON.stringify({ title: document.title, url: window.location.href })',
        returnByValue: true,
      });
      if (result?.result?.value) {
        return JSON.parse(result.result.value);
      }
    } catch {}
    return null;
  }

  /** Navigate to a URL */
  async navigate(url) {
    try {
      await this.sendCommand('Page.navigate', { url });
      return true;
    } catch (err) {
      console.error('[Browser] Navigate failed:', err.message);
      return false;
    }
  }

  /** Forward a mouse click */
  async click(x, y) {
    try {
      await this.sendCommand('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x, y,
        button: 'left',
        clickCount: 1,
      });
      await this.sendCommand('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x, y,
        button: 'left',
        clickCount: 1,
      });
      return true;
    } catch (err) {
      console.error('[Browser] Click failed:', err.message);
      return false;
    }
  }

  /** Type text via CDP keyboard events */
  async typeText(text) {
    try {
      for (const char of text) {
        await this.sendCommand('Input.dispatchKeyEvent', {
          type: 'keyDown',
          text: char,
          key: char,
        });
        await this.sendCommand('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: char,
        });
      }
      return true;
    } catch (err) {
      console.error('[Browser] Type failed:', err.message);
      return false;
    }
  }

  /** Press a special key */
  async pressKey(key) {
    const KEY_MAP = {
      enter: { key: 'Enter', code: 'Enter', keyCode: 13 },
      tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
      escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
      backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
      delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
      up: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
      down: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
      left: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
      right: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
    };

    const mapped = KEY_MAP[key.toLowerCase()];
    if (!mapped) return false;

    try {
      await this.sendCommand('Input.dispatchKeyEvent', {
        type: 'keyDown',
        ...mapped,
        windowsVirtualKeyCode: mapped.keyCode,
        nativeVirtualKeyCode: mapped.keyCode,
      });
      await this.sendCommand('Input.dispatchKeyEvent', {
        type: 'keyUp',
        ...mapped,
        windowsVirtualKeyCode: mapped.keyCode,
        nativeVirtualKeyCode: mapped.keyCode,
      });
      return true;
    } catch (err) {
      console.error('[Browser] Key press failed:', err.message);
      return false;
    }
  }

  /** Start streaming screenshots to connected clients */
  startStreaming() {
    if (this.pollInterval) return;

    this.pollInterval = setInterval(async () => {
      if (this.clients.size === 0) return;

      const [screenshot, pageInfo] = await Promise.all([
        this.captureScreenshot(),
        this.getPageInfo(),
      ]);

      if (screenshot) {
        this.lastScreenshot = screenshot;
        this.lastPageInfo = pageInfo;

        const msg = JSON.stringify({
          type: 'browser-frame',
          screenshot, // base64
          title: pageInfo?.title || '',
          url: pageInfo?.url || '',
          timestamp: Date.now(),
        });

        for (const ws of this.clients) {
          try { if (ws.readyState === 1) ws.send(msg); } catch {}
        }
      }
    }, SCREENSHOT_INTERVAL_MS);
  }

  stopStreaming() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }

  addClient(ws) {
    this.clients.add(ws);
    if (this.lastScreenshot) {
      ws.send(JSON.stringify({
        type: 'browser-frame',
        screenshot: this.lastScreenshot,
        title: this.lastPageInfo?.title || '',
        url: this.lastPageInfo?.url || '',
        timestamp: Date.now(),
      }));
    }
    ws.on('close', () => this.clients.delete(ws));
  }

  disconnect() {
    this.stopStreaming();
    if (this.cdpWs) {
      this.cdpWs.close();
      this.cdpWs = null;
    }
    this.connected = false;
  }
}
