/**
 * Terminal Source -- Interactive terminal streaming over WebSocket.
 *
 * Uses node-pty for proper terminal emulation (colors, cursor movement,
 * interactive prompts, resize). Falls back to child_process.spawn if
 * node-pty is not available.
 *
 * Supports two modes:
 * - Standard: spawn a new command (zsh, npm run develop, etc.)
 * - Smart attach: detect if service is already running on its port,
 *   display process info, and drop into a shell in the right directory.
 *
 * Each stream is a labeled terminal session with its own process,
 * buffer, and set of WebSocket clients.
 */
import { spawn } from 'child_process';
import { ProcessScanner } from './process-scanner.js';

let pty = null;
try {
  pty = await import('node-pty');
} catch {
  console.log('[Terminal] node-pty not available, using basic spawn fallback');
}

const MAX_BUFFER = 500;

export class TerminalSource {
  constructor() {
    this.streams = new Map(); // label -> { proc, clients, buffer, usePty, meta }
    this.scanner = new ProcessScanner();
  }

  /**
   * Start streaming a command's output.
   * Uses node-pty if available for full terminal emulation.
   *
   * @param {string} label - Human-readable name (e.g., "Metro", "mock-backend")
   * @param {string} command - Shell command to run
   * @param {object} options - { cols, rows, cwd, env, meta }
   */
  startStream(label, command, options = {}) {
    if (this.streams.has(label)) {
      console.log(`[Terminal] Stream "${label}" already running`);
      return;
    }

    const cols = options.cols || 120;
    const rows = options.rows || 30;
    const cwd = options.cwd || process.env.HOME;

    console.log(`[Terminal] Starting stream: ${label} -> ${command}`);

    const buffer = [];
    const clients = new Set();
    const meta = options.meta || {};
    let proc;

    if (pty) {
      // Use node-pty for full terminal emulation
      try {
        const shell = process.env.SHELL || '/bin/sh';
        proc = pty.spawn(shell, ['-c', command], {
          name: 'xterm-256color',
          cols,
          rows,
          cwd,
          env: { ...process.env, FORCE_COLOR: '1', ...options.env },
        });

        proc.onData((data) => {
          const entry = {
            type: 'terminal-line',
            label,
            text: data,
            stream: 'stdout',
            timestamp: Date.now(),
          };

          buffer.push(entry);
          while (buffer.length > MAX_BUFFER) buffer.shift();

          const msg = JSON.stringify(entry);
          for (const ws of clients) {
            try { if (ws.readyState === 1) ws.send(msg); } catch {}
          }
        });

        proc.onExit(({ exitCode }) => {
          console.log(`[Terminal] Stream "${label}" exited with code ${exitCode}`);
          const exitMsg = JSON.stringify({
            type: 'terminal-line',
            label,
            text: `\r\n[Process exited with code ${exitCode}]`,
            stream: 'system',
            timestamp: Date.now(),
          });
          for (const ws of clients) {
            try { if (ws.readyState === 1) ws.send(exitMsg); } catch {}
          }
        });

        this.streams.set(label, { proc, clients, buffer, usePty: true, meta });
        return;
      } catch (err) {
        console.error(`[Terminal] node-pty failed for "${label}":`, err.message);
        // Fall through to spawn fallback
      }
    }

    // Fallback: basic child_process.spawn
    proc = spawn('bash', ['-c', command], {
      env: { ...process.env, FORCE_COLOR: '1', ...options.env },
      cwd,
    });

    const handleData = (isStderr) => (chunk) => {
      const lines = chunk.toString().split('\n').filter(l => l.length > 0);
      for (const line of lines) {
        const entry = {
          type: 'terminal-line',
          label,
          text: line,
          stream: isStderr ? 'stderr' : 'stdout',
          timestamp: Date.now(),
        };

        buffer.push(entry);
        while (buffer.length > MAX_BUFFER) buffer.shift();

        const msg = JSON.stringify(entry);
        for (const ws of clients) {
          try { if (ws.readyState === 1) ws.send(msg); } catch {}
        }
      }
    };

    proc.stdout.on('data', handleData(false));
    proc.stderr.on('data', handleData(true));

    proc.on('exit', (code) => {
      console.log(`[Terminal] Stream "${label}" exited with code ${code}`);
      const exitMsg = JSON.stringify({
        type: 'terminal-line',
        label,
        text: `[Process exited with code ${code}]`,
        stream: 'system',
        timestamp: Date.now(),
      });
      for (const ws of clients) {
        try { if (ws.readyState === 1) ws.send(exitMsg); } catch {}
      }
    });

    this.streams.set(label, { proc, clients, buffer, usePty: false, meta });
  }

  /**
   * Start a smart-attach stream for a known service.
   * Detects if the service is already running, shows its process info,
   * and drops into an interactive shell in the service directory.
   *
   * @param {string} label - Service label (e.g., "mock-backend", "mittens")
   * @param {object} options - { cols, rows }
   */
  startSmartStream(label, options = {}) {
    if (this.streams.has(label)) {
      console.log(`[Terminal] Stream "${label}" already running`);
      return;
    }

    const discovered = this.scanner.scan();
    const service = discovered.find(s => s.label === label);

    if (!service) {
      // Unknown label -- fall back to a plain shell
      console.log(`[Terminal] No known service for "${label}", starting plain shell`);
      this.startStream(label, 'zsh', options);
      return;
    }

    const command = this.scanner.buildAttachCommand(service);
    const meta = {
      port: service.port,
      displayName: service.displayName,
      running: service.running,
      pid: service.pid,
      serviceDir: service.dir,
    };

    this.startStream(label, command, {
      ...options,
      cwd: service.dir,
      meta,
    });
  }

  /** Add a client to receive a specific stream's output */
  addClient(label, ws) {
    const stream = this.streams.get(label);
    if (!stream) return false;

    // Send buffered history first
    for (const entry of stream.buffer) {
      ws.send(JSON.stringify(entry));
    }

    stream.clients.add(ws);
    ws.on('close', () => stream.clients.delete(ws));
    return true;
  }

  /** List available terminal streams */
  listStreams() {
    const result = [];
    for (const [label, { proc, usePty, meta }] of this.streams) {
      result.push({
        label,
        pid: proc.pid,
        running: usePty ? true : proc.exitCode === null,
        pty: usePty,
        meta: meta || {},
      });
    }
    return result;
  }

  /**
   * Scan for running services and return their status.
   * This does NOT require existing streams -- it discovers processes
   * running on the machine by port.
   */
  discoverServices() {
    return this.scanner.scan();
  }

  /**
   * Send input to a running stream.
   * Works for both PTY and basic spawn modes.
   *
   * @param {string} label - stream label
   * @param {string} text - text to send (include \r\n for Enter)
   */
  sendInput(label, text) {
    const stream = this.streams.get(label);
    if (!stream) return false;

    if (stream.usePty) {
      stream.proc.write(text);
      return true;
    }

    // Basic spawn fallback
    if (stream.proc.exitCode !== null) return false;
    stream.proc.stdin.write(text);
    return true;
  }

  /**
   * Resize a PTY terminal.
   *
   * @param {string} label - stream label
   * @param {number} cols - new column count
   * @param {number} rows - new row count
   */
  resize(label, cols, rows) {
    const stream = this.streams.get(label);
    if (!stream || !stream.usePty) return false;
    try {
      stream.proc.resize(cols, rows);
      return true;
    } catch (err) {
      console.error(`[Terminal] Resize failed for "${label}":`, err.message);
      return false;
    }
  }

  /** Stop a specific stream */
  stopStream(label) {
    const stream = this.streams.get(label);
    if (!stream) return;
    if (stream.usePty) {
      stream.proc.kill();
    } else {
      stream.proc.kill('SIGTERM');
    }
    this.streams.delete(label);
    console.log(`[Terminal] Stopped stream: ${label}`);
  }

  /** Restart a stopped or crashed stream */
  restartStream(label) {
    const stream = this.streams.get(label);
    if (stream) {
      // Stop existing and re-create
      this.stopStream(label);
    }
    // Caller needs to provide the command again -- or use startSmartStream
  }

  /** Stop all streams */
  stopAll() {
    for (const label of this.streams.keys()) {
      this.stopStream(label);
    }
  }
}
