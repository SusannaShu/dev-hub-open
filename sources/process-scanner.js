/**
 * Process Scanner -- Discovers running dev services on the machine.
 *
 * Scans known ports for running Node processes (mock-backend, Metro, Vite, etc.)
 * and provides metadata for attaching terminal streams to them.
 */
import { execSync, exec } from 'child_process';

/**
 * Known service definitions.
 * Maps labels to the ports and directories where they typically run.
 */
const KNOWN_SERVICES = [
  {
    label: 'mock-backend',
    port: 8080,
    dir: 'mock-backend-backend',
    displayName: 'mock-backend',
    logHint: '.tmp/mock-backend.log',
  },
  {
    label: 'mittens',
    port: 8081,
    dir: 'mittens-app',
    displayName: 'Metro (Expo)',
    logHint: null,
  },
  {
    label: 'susu',
    port: 5173,
    dir: 'susu-map',
    displayName: 'Vite Dev',
    logHint: null,
  },
  {
    label: 'dev-hub',
    port: 4000,
    dir: 'dev-hub',
    displayName: 'Dev Hub',
    logHint: null,
  },
  {
    label: 'antigravity',
    port: 9000,
    dir: 'antigravity_phone_chat',
    displayName: 'Antigravity CDP',
    logHint: null,
  },
];

export class ProcessScanner {
  constructor(options = {}) {
    this.githubDir = options.githubDir || `${process.env.HOME}/Documents/GitHub`;
    this.services = KNOWN_SERVICES;
  }

  /**
   * Scan all known ports and return discovered running services.
   * Returns array of { label, port, pid, command, cwd, running, displayName }.
   */
  scan() {
    const results = [];

    for (const svc of this.services) {
      const info = this._findProcessOnPort(svc.port);
      results.push({
        label: svc.label,
        port: svc.port,
        displayName: svc.displayName,
        dir: `${this.githubDir}/${svc.dir}`,
        logHint: svc.logHint,
        running: info !== null,
        pid: info?.pid || null,
        command: info?.command || null,
      });
    }

    return results;
  }

  /**
   * Find the process listening on a given port.
   * Returns { pid, command } or null.
   */
  _findProcessOnPort(port) {
    try {
      const raw = execSync(
        `lsof -iTCP:${port} -sTCP:LISTEN -P -n 2>/dev/null | tail -1`,
        { encoding: 'utf8', timeout: 3000 }
      ).trim();

      if (!raw) return null;

      const parts = raw.split(/\s+/);
      const pid = parseInt(parts[1], 10);
      if (isNaN(pid)) return null;

      let command = '';
      try {
        command = execSync(`ps -p ${pid} -o command= 2>/dev/null`, {
          encoding: 'utf8',
          timeout: 2000,
        }).trim();
      } catch { /* ignore */ }

      return { pid, command };
    } catch {
      return null;
    }
  }

  /**
   * Get the full process tree for a given PID.
   * Useful for seeing child processes (e.g., mock-backend spawns workers).
   */
  getProcessTree(pid) {
    try {
      const raw = execSync(
        `pgrep -P ${pid} 2>/dev/null`,
        { encoding: 'utf8', timeout: 2000 }
      ).trim();

      const childPids = raw.split('\n').filter(Boolean).map(p => parseInt(p, 10));
      const children = [];

      for (const cpid of childPids) {
        try {
          const cmd = execSync(`ps -p ${cpid} -o command= 2>/dev/null`, {
            encoding: 'utf8',
            timeout: 2000,
          }).trim();
          children.push({ pid: cpid, command: cmd });
        } catch { /* ignore */ }
      }

      return children;
    } catch {
      return [];
    }
  }

  /**
   * Build the smart attach command for a service.
   * If the service is already running, show its info and drop into a shell.
   * The shell is cd-ed into the service directory for easy debugging.
   */
  buildAttachCommand(service) {
    const dir = service.dir;
    const port = service.port;
    const label = service.label;

    // Script that checks if a tmux session exists first. If so, attach to it.
    // Otherwise, show info and drop into a shell.
    const script = [
      `cd "${dir}" 2>/dev/null || cd ~`,
      `if tmux has-session -t "${label}" 2>/dev/null; then`,
      `  echo "  [Dev Hub] Attaching to tmux session '${label}'..."`,
      `  unset TMUX`,
      `  exec tmux attach-session -t "${label}"`,
      `fi`,
      `echo ""`,
      `PID=$(lsof -iTCP:${port} -sTCP:LISTEN -P -n 2>/dev/null | awk 'NR>1{print $2}' | head -1)`,
      `if [ -n "$PID" ]; then`,
      `  echo "  [LIVE] ${service.displayName} running on :${port} (PID $PID)"`,
      `  echo "  Command: $(ps -p $PID -o command= 2>/dev/null)"`,
      `  CHILDREN=$(pgrep -P $PID 2>/dev/null | wc -l | tr -d ' ')`,
      `  echo "  Workers: $CHILDREN child processes"`,
      `  MEM=$(ps -p $PID -o rss= 2>/dev/null | awk '{printf "%.1f MB", $1/1024}')`,
      `  echo "  Memory:  $MEM"`,
      `  echo ""`,
      `  echo "  [!] To see LIVE logs here, run this service in tmux on your Mac:"`,
      `  echo "      tmux new -s ${label}"`,
      `  echo ""`,
      `else`,
      `  echo "  [OFF] ${service.displayName} not running on :${port}"`,
      `  echo ""`,
      `fi`,
      `echo "  Working dir: $(pwd)"`,
      `echo ""`,
      `exec zsh`,
    ].join('; ');

    return `zsh -c '${script.replace(/'/g, "'\\''")}'`;
  }
}
