import { API, WS_URL, $ } from './utils.js';
import { state } from './state.js';
import { renderSimFrame } from './sources/simulator.js';
import { renderTermLine } from './sources/terminal.js';
import { renderDockerLine } from './sources/docker.js';
import { renderAGSnapshot } from './sources/antigravity.js';
import { renderBrowserFrame } from './sources/browser.js';
import { loadMaestroFlows, handleMaestroStatus, handleMaestroOutput, handleMaestroComplete } from './sources/maestro.js';

export function connectWS() {
  if (state.ws && state.ws.readyState <= 1) return;
  state.ws = new WebSocket(WS_URL);
  state.ws.binaryType = 'arraybuffer';
  let expectFrame = false;

  state.ws.onopen = () => {
    state.ws.send(JSON.stringify({ action: 'subscribe-antigravity' }));
    state.ws.send(JSON.stringify({ action: 'subscribe-simulator' }));
    state.ws.send(JSON.stringify({ action: 'subscribe-browser' }));
    if (state.activeTermLabel) state.ws.send(JSON.stringify({ action: 'subscribe-terminal', label: state.activeTermLabel }));
    if (state.activeDockerCid) state.ws.send(JSON.stringify({ action: 'subscribe-docker', containerId: state.activeDockerCid }));
    state.ws.send(JSON.stringify({ action: 'subscribe-maestro' }));
  };

  state.ws.onmessage = (e) => {
    if (e.data instanceof ArrayBuffer) { 
      if (expectFrame) { renderSimFrame(e.data); expectFrame = false; } 
      return; 
    }
    try {
      const m = JSON.parse(e.data);
      if (m.type === 'simulator-frame') expectFrame = true;
      else if (m.type === 'terminal-line') renderTermLine(m);
      else if (m.type === 'docker-line') renderDockerLine(m);
      else if (m.type === 'antigravity-snapshot') renderAGSnapshot(m);
      else if (m.type === 'browser-frame') renderBrowserFrame(m);
      else if (m.type === 'tunnel-url') handleTunnelUrl(m.url);
      else if (m.type === 'task-event' && window._handleTaskEvent) window._handleTaskEvent(m);
      else if (m.type === 'maestro-status') handleMaestroStatus(m);
      else if (m.type === 'maestro-output') handleMaestroOutput(m);
      else if (m.type === 'maestro-complete') handleMaestroComplete(m);
    } catch {}
  };

  state.ws.onclose = () => { setTimeout(connectWS, 3000); };
}

export function subscribeSource(src) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) return;
  if (src === 'simulator') state.ws.send(JSON.stringify({ action: 'subscribe-simulator' }));
  else if (src === 'antigravity') state.ws.send(JSON.stringify({ action: 'subscribe-antigravity' }));
  else if (src === 'terminal' && state.activeTermLabel) state.ws.send(JSON.stringify({ action: 'subscribe-terminal', label: state.activeTermLabel }));
  else if (src === 'docker' && state.activeDockerCid) state.ws.send(JSON.stringify({ action: 'subscribe-docker', containerId: state.activeDockerCid }));
  else if (src === 'browser') state.ws.send(JSON.stringify({ action: 'subscribe-browser' }));
  else if (src === 'maestro') {
    state.ws.send(JSON.stringify({ action: 'subscribe-maestro' }));
    loadMaestroFlows();
  }
}

export function handleTunnelUrl(url) {
  state.currentTunnelUrl = url;
  console.log('[Hub] Tunnel URL:', url);
  const el = $('#boot-all-btn');
  if (el) {
    const short = url.replace('https://', '').replace('.trycloudflare.com', '');
    el.title = `Boot all sources\nTunnel: ${short}`;
  }
}

export async function updateStatus() {
  try {
    const r = await fetch(`${API}/api/sources`, { credentials: 'include' });
    if (!r.ok) return;
    const d = await r.json();

    updateConnBar(d);
  } catch {}
}

function updateConnBar(d) {
  const ag = $('#conn-ag');
  const sim = $('#conn-sim');
  const dock = $('#conn-docker');
  const term = $('#conn-term');
  const brow = $('#conn-browser');

  // Preserve 'selected' class while updating connection status
  const setStatus = (el, active) => {
    if (!el) return;
    const isSelected = el.classList.contains('selected');
    el.className = `conn-item ${active ? 'active' : ''}${isSelected ? ' selected' : ''}`;
  };

  setStatus(ag, d.antigravity.connected);
  setStatus(sim, d.simulator.available);
  setStatus(dock, d.docker.available);
  setStatus(term, d.terminal.streams.length > 0);
  setStatus(brow, d.browser?.connected);

  // Also update dots inside the SOURCES panel sub-tabs
  const setDot = (id, active) => {
    const dot = $(`#${id}`);
    if (dot) dot.style.background = active ? '#6B8F71' : '';
  };
  setDot('src-dot-sim', d.simulator.available);
  setDot('src-dot-docker', d.docker.available);
  setDot('src-dot-term', d.terminal.streams.length > 0);
  setDot('src-dot-browser', d.browser?.connected);
}
