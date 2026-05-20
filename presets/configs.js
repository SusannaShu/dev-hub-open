/**
 * Dev Hub Preset Configurations
 * 
 * Defines which services, browser tabs, and sources to connect
 * when booting a project preset.
 */

const GITHUB_BASE = process.env.GITHUB_BASE || `${process.env.HOME}/Documents/GitHub`;

export const PRESET_CONFIGS = {
  'demo-stack': {
    name: 'Demo Stack',
    description: 'Example full-stack application',
    services: [
      { id: 'backend-api', label: 'api', dir: 'example-api', cmd: 'npm run dev', node: 20, port: 3000 },
      { id: 'web-client', label: 'web', dir: 'example-web', cmd: 'npm start', node: 20, port: 3001 },
      { id: 'mobile-app', label: 'mobile', dir: 'example-mobile', cmd: 'npx expo run:ios', node: 20, port: 8081 },
    ],
    browser: [
      'http://localhost:3000',
      'http://localhost:3001',
    ],
    docker: false,
    simulator: true,
    terminals: ['api', 'web', 'mobile'],
  },
};

/**
 * Get a preset config by name.
 * Returns null if not found.
 */
export function getPreset(name) {
  return PRESET_CONFIGS[name] || null;
}

/**
 * List all available presets (for API response).
 */
export function listPresets() {
  return Object.entries(PRESET_CONFIGS).map(([key, config]) => ({
    id: key,
    name: config.name,
    description: config.description,
    serviceCount: config.services.length,
    services: config.services.map(s => s.id),
    docker: config.docker,
    simulator: config.simulator,
  }));
}

/**
 * Get the absolute directory path for a service.
 */
export function getServiceDir(service) {
  return `${GITHUB_BASE}/${service.dir}`;
}
