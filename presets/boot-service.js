/**
 * Dev Hub Boot Service
 * 
 * Manages booting presets via tmux sessions.
 * This service handles preset booting and stops.
 * It manages running processes and reports status.
 */

import { execSync, spawn } from 'child_process';
import { existsSync } from 'fs';
import { PRESET_CONFIGS, getPreset, getServiceDir } from './configs.js';

let _currentPreset = null;
let _runningServices = new Map();
let _pollTimer = null;

/**
 * Boot a preset -- start all its services in tmux sessions.
 */
export async function bootPreset(presetName, context) {
  const preset = getPreset(presetName);
  if (!preset) throw new Error(`Unknown preset: ${presetName}`);

  console.log(`[Boot] Starting preset: ${preset.name} (${preset.services.length} services)`);
  _currentPreset = presetName;

  const results = [];

  for (const service of preset.services) {
    try {
      const result = await startService(service);
      results.push({ id: service.id, status: 'started', ...result });
      _runningServices.set(service.id, service);
    } catch (err) {
      console.error(`[Boot] Failed to start ${service.id}:`, err.message);
      results.push({ id: service.id, status: 'error', error: err.message });
    }
  }

  console.log(`[Boot] Preset ${preset.name} booted:`, results.map(r => `${r.id}:${r.status}`).join(', '));
  return { preset: presetName, results };
}

/**
 * Start a single service in a tmux session.
 */
async function startService(service) {
  const sessionName = `dh-${service.label}`;

  // Check if tmux session already exists
  try {
    execSync(`tmux has-session -t ${sessionName} 2>/dev/null`);
    console.log(`[Boot] Session ${sessionName} already exists, skipping`);
    return { session: sessionName, skipped: true };
  } catch {
    // Session doesn't exist, create it
  }

  const dir = getServiceDir(service);
  if (!existsSync(dir)) {
    throw new Error(`Directory not found: ${dir}`);
  }

  // Build the command with proper Node version via nvm
  let fullCmd;
  if (service.docker) {
    fullCmd = `cd ${dir} && docker-compose up`;
  } else if (service.node) {
    // Use nvm to switch Node version before running
    fullCmd = `cd ${dir} && export NVM_DIR="$HOME/.nvm" && [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" && nvm use ${service.node} && ${service.cmd}`;
  } else {
    fullCmd = `cd ${dir} && ${service.cmd}`;
  }

  // Create detached tmux session
  execSync(`tmux new-session -d -s ${sessionName} '${fullCmd.replace(/'/g, "'\\''")}'`);

  console.log(`[Boot] Started ${service.id} in tmux session ${sessionName}`);
  return { session: sessionName, skipped: false };
}

/**
 * Stop all services in the current preset.
 */
export function stopPreset() {
  if (!_currentPreset) return { stopped: 0 };

  let stopped = 0;
  for (const [id, service] of _runningServices) {
    const sessionName = `dh-${service.label}`;
    try {
      execSync(`tmux kill-session -t ${sessionName} 2>/dev/null`);
      stopped++;
      console.log(`[Boot] Stopped ${id}`);
    } catch {
      // Session already gone
    }
  }

  _runningServices.clear();
  const preset = _currentPreset;
  _currentPreset = null;

  return { preset, stopped };
}

/**
 * Stop a single service.
 */
export function stopService(serviceId) {
  const service = _runningServices.get(serviceId);
  if (!service) return false;

  const sessionName = `dh-${service.label}`;
  try {
    execSync(`tmux kill-session -t ${sessionName} 2>/dev/null`);
    _runningServices.delete(serviceId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Get status of all services.
 */
export function getStatus() {
  const services = {};

  // Check all known services across all presets
  const allServices = new Set();
  for (const preset of Object.values(PRESET_CONFIGS)) {
    for (const svc of preset.services) {
      allServices.add(svc);
    }
  }

  for (const service of allServices) {
    const sessionName = `dh-${service.label}`;
    let running = false;
    try {
      execSync(`tmux has-session -t ${sessionName} 2>/dev/null`);
      running = true;
    } catch {
      // Not running
    }

    // Also check port
    let portOpen = false;
    if (service.port) {
      try {
        execSync(`lsof -i :${service.port} -sTCP:LISTEN >/dev/null 2>&1`);
        portOpen = true;
      } catch {
        // Port not listening
      }
    }

    services[service.id] = {
      id: service.id,
      label: service.label,
      port: service.port,
      running,
      portOpen,
      node: service.node || null,
      docker: service.docker || false,
    };
  }

  return {
    currentPreset: _currentPreset,
    services,
    runningCount: Object.values(services).filter(s => s.running).length,
    totalCount: Object.keys(services).length,
  };
}


