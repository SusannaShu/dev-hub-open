import { spawn } from 'child_process';
import { EventEmitter } from 'events';

export class CloudflareTunnel extends EventEmitter {
  constructor(port) {
    super();
    this.port = port;
    this.tunnelUrl = null;
    this.process = null;
  }

  start() {
    console.log('[..] Starting Cloudflare Tunnel...');
    this.process = spawn('cloudflared', ['tunnel', '--url', `http://localhost:${this.port}`], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    this.process.stderr.on('data', (data) => {
      const line = data.toString();
      const urlMatch = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (urlMatch) {
        this.tunnelUrl = urlMatch[0];
        console.log('');
        console.log(`  Tunnel: ${this.tunnelUrl}`);
        console.log('');
        this.emit('url', this.tunnelUrl);
      }
    });

    this.process.on('error', (err) => {
      console.log(`[--] Tunnel failed: ${err.message}`);
      console.log('     Install with: brew install cloudflare/cloudflare/cloudflared');
    });

    this.process.on('close', (code) => {
      if (code !== 0) {
        console.log(`[--] Tunnel exited with code ${code}`);
        this.tunnelUrl = null;
        this.emit('close', code);
      }
    });
  }

  stop() {
    if (this.process) {
      this.process.kill();
      this.process = null;
    }
  }
}
