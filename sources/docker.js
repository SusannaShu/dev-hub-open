/**
 * Docker Source — Stream container logs via Docker Engine API
 * Connects to the local Docker socket and tails container output.
 */
import Docker from 'dockerode';

export class DockerSource {
  constructor(options = {}) {
    this.socketPath = options.socketPath || '/var/run/docker.sock';
    this.docker = null;
    this.activeStreams = new Map(); // containerId → { stream, clients, buffer }
  }

  /** Initialize Docker connection */
  init() {
    try {
      this.docker = new Docker({ socketPath: this.socketPath });
      return true;
    } catch (err) {
      console.error('[Docker] Failed to connect:', err.message);
      return false;
    }
  }

  /** Check if Docker is available */
  async isAvailable() {
    if (!this.docker) return false;
    try {
      await this.docker.ping();
      return true;
    } catch {
      return false;
    }
  }

  /** List running containers */
  async listContainers() {
    if (!this.docker) return [];
    try {
      const containers = await this.docker.listContainers();
      return containers.map(c => ({
        id: c.Id.substring(0, 12),
        name: c.Names[0]?.replace(/^\//, '') || c.Id.substring(0, 12),
        image: c.Image,
        status: c.Status,
        state: c.State,
      }));
    } catch (err) {
      console.error('[Docker] List containers failed:', err.message);
      return [];
    }
  }

  /** Start streaming logs for a container */
  async startStream(containerNameOrId) {
    if (!this.docker) return false;
    if (this.activeStreams.has(containerNameOrId)) return true;

    try {
      const container = this.docker.getContainer(containerNameOrId);
      const info = await container.inspect();
      const name = info.Name.replace(/^\//, '');

      console.log(`[Docker] Starting log stream for: ${name}`);

      const logStream = await container.logs({
        follow: true,
        stdout: true,
        stderr: true,
        tail: 100, // Last 100 lines on connect
        timestamps: true,
      });

      const buffer = [];
      const MAX_BUFFER = 200;
      const clients = new Set();

      // Docker log stream has 8-byte headers per message
      // We need to parse them out
      logStream.on('data', (chunk) => {
        const text = chunk.toString('utf-8');
        // Split on newlines and filter out header artifacts
        const lines = text.split('\n').filter(l => l.trim().length > 0);

        for (let line of lines) {
          // Strip Docker stream header bytes (first 8 bytes per frame)
          // They show up as garbage chars at line start
          if (line.charCodeAt(0) <= 2 && line.length > 8) {
            line = line.substring(8);
          }

          const entry = {
            type: 'docker-line',
            container: name,
            containerId: containerNameOrId,
            text: line.trim(),
            timestamp: Date.now(),
          };

          buffer.push(entry);
          if (buffer.length > MAX_BUFFER) buffer.shift();

          const msg = JSON.stringify(entry);
          for (const ws of clients) {
            try {
              if (ws.readyState === 1) ws.send(msg);
            } catch { /* client gone */ }
          }
        }
      });

      logStream.on('error', (err) => {
        console.error(`[Docker] Stream error for ${name}:`, err.message);
      });

      logStream.on('end', () => {
        console.log(`[Docker] Stream ended for ${name}`);
        this.activeStreams.delete(containerNameOrId);
      });

      this.activeStreams.set(containerNameOrId, { stream: logStream, clients, buffer, name });
      return true;
    } catch (err) {
      console.error(`[Docker] Failed to stream ${containerNameOrId}:`, err.message);
      return false;
    }
  }

  /** Add a WebSocket client to a container's log stream */
  addClient(containerNameOrId, ws) {
    const stream = this.activeStreams.get(containerNameOrId);
    if (!stream) return false;

    // Send buffered history
    for (const entry of stream.buffer) {
      ws.send(JSON.stringify(entry));
    }

    stream.clients.add(ws);
    ws.on('close', () => stream.clients.delete(ws));
    return true;
  }

  /** Stop a container's log stream */
  stopStream(containerNameOrId) {
    const stream = this.activeStreams.get(containerNameOrId);
    if (!stream) return;
    try { stream.stream.destroy(); } catch {}
    this.activeStreams.delete(containerNameOrId);
  }

  /** Stop all streams */
  stopAll() {
    for (const id of this.activeStreams.keys()) {
      this.stopStream(id);
    }
  }

  /**
   * Convenience: init + discover + stream in one call.
   * Returns the container info if found, or null.
   */
  async autoStart(containerName) {
    if (!this.docker) {
      if (!this.init()) return null;
    }
    const available = await this.isAvailable();
    if (!available) return null;

    const containers = await this.listContainers();
    if (!containerName) return containers.length > 0 ? containers[0] : null;

    const found = containers.find(c =>
      c.name.includes(containerName) || c.id.startsWith(containerName)
    );
    if (found) {
      await this.startStream(found.id);
      return found;
    }
    return null;
  }
}
