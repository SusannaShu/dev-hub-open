/**
 * Simulator Source -- Screenshots via xcrun simctl
 * Captures JPEG screenshots at configurable FPS and streams over WebSocket.
 * Handles tap forwarding, text input, and key presses via AppleScript.
 */
import { execSync, exec } from 'child_process';
import { readFileSync, mkdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCREENSHOT_DIR = join(dirname(__dirname), '.sim-captures');
const SCREENSHOT_PATH = join(SCREENSHOT_DIR, 'frame.jpg');
const DEFAULT_FPS = 5;

export class SimulatorSource {
  constructor(options = {}) {
    this.fps = options.fps || DEFAULT_FPS;
    this.device = options.device || 'booted';
    this.active = false;
    this.clients = new Set();
    this.interval = null;
    this.lastFrame = null;

    // Device logical dimensions for tap coordinate mapping
    // Default to iPhone 17 Pro (393x852)
    this._deviceWidth = 393;
    this._deviceHeight = 852;
    this._detectDeviceDimensions();
  }

  /** Detect device screen dimensions from the booted simulator */
  _detectDeviceDimensions() {
    const info = this.getDeviceInfo();
    if (!info) return;
    const name = info.name.toLowerCase();

    // Common iPhone logical point sizes
    const DIMENSIONS = {
      'iphone se': [375, 667],
      'iphone 8': [375, 667],
      'iphone 12 mini': [375, 812],
      'iphone 13 mini': [375, 812],
      'iphone 12': [390, 844],
      'iphone 13': [390, 844],
      'iphone 14': [390, 844],
      'iphone 15': [393, 852],
      'iphone 15 pro': [393, 852],
      'iphone 15 pro max': [430, 932],
      'iphone 16': [393, 852],
      'iphone 16 pro': [402, 874],
      'iphone 16 pro max': [440, 956],
      'iphone 17 pro': [393, 852],
      'iphone 17 pro max': [430, 932],
    };

    for (const [model, [w, h]] of Object.entries(DIMENSIONS)) {
      if (name.includes(model)) {
        this._deviceWidth = w;
        this._deviceHeight = h;
        console.log(`[Simulator] Device dimensions: ${w}x${h} (${info.name})`);
        return;
      }
    }
    console.log(`[Simulator] Unknown device "${info.name}", using default 393x852`);
  }

  /** Check if a simulator is booted */
  isAvailable() {
    try {
      const out = execSync('xcrun simctl list devices booted 2>&1', { encoding: 'utf-8' });
      return out.includes('(Booted)');
    } catch {
      return false;
    }
  }

  /** Get the booted device info */
  getDeviceInfo() {
    try {
      const out = execSync('xcrun simctl list devices booted 2>&1', { encoding: 'utf-8' });
      const match = out.match(/^\s+(.+?)\s+\(([A-F0-9-]+)\)\s+\(Booted\)/m);
      if (match) return { name: match[1], udid: match[2] };
    } catch { /* noop */ }
    return null;
  }

  /** Capture a single screenshot as a Buffer */
  captureFrame() {
    try {
      if (!existsSync(SCREENSHOT_DIR)) {
        mkdirSync(SCREENSHOT_DIR, { recursive: true });
      }
      execSync(
        `xcrun simctl io ${this.device} screenshot --type=jpeg ${SCREENSHOT_PATH}`,
        { timeout: 2000, stdio: 'pipe' }
      );
      const buf = readFileSync(SCREENSHOT_PATH);
      return buf;
    } catch (err) {
      console.error('[Simulator] Screenshot capture failed:', err.message?.substring(0, 100));
      return null;
    }
  }

  /** Start the capture loop */
  start() {
    if (this.active) return;
    this.active = true;
    const delayMs = Math.round(1000 / this.fps);

    console.log(`[Simulator] Starting capture at ${this.fps} FPS (${delayMs}ms interval)`);

    const tick = () => {
      if (!this.active) return;
      if (this.clients.size === 0) {
        this.interval = setTimeout(tick, delayMs);
        return;
      }

      const frame = this.captureFrame();
      if (frame) {
        this.lastFrame = frame;
        for (const client of this.clients) {
          try {
            if (client.readyState === 1) {
              client.send(JSON.stringify({
                type: 'simulator-frame',
                timestamp: Date.now(),
              }));
              client.send(frame);
            }
          } catch { /* client gone */ }
        }
      }
      this.interval = setTimeout(tick, delayMs);
    };

    tick();
  }

  /** Stop the capture loop */
  stop() {
    this.active = false;
    if (this.interval) {
      clearTimeout(this.interval);
      this.interval = null;
    }
    console.log('[Simulator] Capture stopped');
  }

  /** Add a WebSocket client to receive frames */
  addClient(ws) {
    this.clients.add(ws);
    if (this.lastFrame) {
      ws.send(JSON.stringify({ type: 'simulator-frame', timestamp: Date.now() }));
      ws.send(this.lastFrame);
    }
    ws.on('close', () => this.clients.delete(ws));
  }

  /**
   * Forward a tap from phone to simulator.
   * Uses AppleScript to get the Simulator window position and click
   * at the correct absolute screen coordinate.
   *
   * The coordinates received are in device points (from the screenshot).
   * The Simulator window may render at a different scale, so we need to
   * map from device points to window-relative coordinates, then add the
   * window origin to get absolute screen coordinates.
   */
  async forwardTap(x, y) {
    return new Promise((resolve, reject) => {
      // AppleScript: get window position and size, calculate the click point
      // The Simulator's content area starts below the title bar (~28px on macOS)
      // and may have device chrome margins.
      // We get the window bounds, then map the tap into window-local coords.
      const script = `
        tell application "Simulator" to activate
        delay 0.1
        tell application "System Events"
          tell process "Simulator"
            -- Find the actual device window, not an invisible menu or touch bar
            set targetWin to missing value
            repeat with w in windows
              set wSize to size of w
              if (item 1 of wSize) > 200 and (item 2 of wSize) > 400 then
                set targetWin to w
                exit repeat
              end if
            end repeat
            
            if targetWin is missing value then
              set targetWin to window 1
            end if
            
            set winPos to position of targetWin
            set winSize to size of targetWin
          end tell

          -- Window origin
          set winX to item 1 of winPos
          set winY to item 2 of winPos
          set winW to item 1 of winSize
          set winH to item 2 of winSize

          -- Title bar offset (macOS standard)
          set titleBar to 28

          -- Content area dimensions (window size minus title bar)
          set contentH to winH - titleBar

          -- Scale: map percentages to logical device points
          set devW to ${this._deviceWidth}
          set devH to ${this._deviceHeight}
          
          set logicalX to devW * ${x}
          set logicalY to devH * ${y}

          set scaleX to winW / devW
          set scaleY to contentH / devH

          -- Use the smaller scale to maintain aspect ratio
          if scaleX < scaleY then
            set s to scaleX
          else
            set s to scaleY
          end if

          -- Centered offset inside the window
          set offsetX to (winW - (devW * s)) / 2
          set offsetY to (contentH - (devH * s)) / 2

          set clickX to winX + offsetX + (logicalX * s)
          set clickY to winY + titleBar + offsetY + (logicalY * s)

          click at {clickX, clickY}
        end tell
      `;
      exec(`osascript -e '${script}'`, (err, stdout, stderr) => {
        if (err) {
          console.error('[Simulator] Tap forwarding failed:', err.message?.substring(0, 200));
          reject(err);
        } else {
          console.log(`[Simulator] Tap forwarded to device (${x}, ${y})`);
          resolve();
        }
      });
    });
  }

  /**
   * Type text into the simulator via AppleScript keystroke.
   * Activates the Simulator window and sends keystrokes.
   *
   * @param {string} text - text to type
   */
  async typeText(text) {
    return new Promise((resolve, reject) => {
      // Escape special characters for AppleScript
      const escaped = text
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"');

      const script = `
        tell application "Simulator" to activate
        delay 0.1
        tell application "System Events"
          keystroke "${escaped}"
        end tell
      `;
      exec(`osascript -e '${script}'`, (err) => {
        if (err) {
          console.error('[Simulator] Type text failed:', err.message);
          reject(err);
        } else {
          console.log(`[Simulator] Typed: ${text.substring(0, 40)}...`);
          resolve();
        }
      });
    });
  }

  /**
   * Press a special key in the simulator via AppleScript key code.
   *
   * @param {string} key - key name: enter, delete, escape, tab, up, down, left, right, space
   */
  async pressKey(key) {
    const KEY_CODES = {
      enter: 36,
      return: 36,
      delete: 51,
      backspace: 51,
      escape: 53,
      tab: 48,
      space: 49,
      up: 126,
      down: 125,
      left: 123,
      right: 124,
      home: 115,
      end: 119,
    };

    const code = KEY_CODES[key.toLowerCase()];
    if (!code) {
      console.warn(`[Simulator] Unknown key: ${key}`);
      return;
    }

    return new Promise((resolve, reject) => {
      const script = `
        tell application "Simulator" to activate
        delay 0.05
        tell application "System Events"
          key code ${code}
        end tell
      `;
      exec(`osascript -e '${script}'`, (err) => {
        if (err) {
          console.error('[Simulator] Key press failed:', err.message);
          reject(err);
        } else {
          console.log(`[Simulator] Key pressed: ${key}`);
          resolve();
        }
      });
    });
  }

  /** Forward a swipe gesture */
  async forwardSwipe(startX, startY, endX, endY, duration = 300) {
    return new Promise((resolve, reject) => {
      const steps = 10;
      const dx = (endX - startX) / steps;
      const dy = (endY - startY) / steps;

      let script = `
        tell application "Simulator" to activate
        delay 0.1
        tell application "System Events"
      `;
      for (let i = 0; i <= steps; i++) {
        const cx = Math.round(startX + dx * i);
        const cy = Math.round(startY + dy * i);
        if (i === 0) {
          script += `\n          click at {${cx}, ${cy}}`;
        }
      }
      script += `\n        end tell`;

      exec(`osascript -e '${script}'`, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }
}
