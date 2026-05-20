import { API, $, $$, appendLogLine } from '../utils.js';
import { state } from '../state.js';

export function renderDockerLine(m) { 
  appendLogLine('docker-output', m.text); 
}

export async function loadDockerContainers() {
  try {
    const res = await fetch(`${API}/api/docker/containers`, { credentials: 'include' });
    if (!res.ok) return;
    const containers = await res.json();
    const el = $('#docker-containers'); el.innerHTML = '';
    for (const c of containers) {
      const card = document.createElement('div');
      card.className = 'docker-card';
      card.innerHTML = `<div class="docker-card-name">${c.name}</div><div class="docker-card-status">${c.status}</div>`;
      card.addEventListener('click', async () => {
        await fetch(`${API}/api/docker/stream/${c.id}`, { method: 'POST', credentials: 'include' });
        state.activeDockerCid = c.id;
        $$('.docker-card').forEach(cc => cc.classList.remove('active'));
        card.classList.add('active');
        $('#docker-output').innerHTML = '';
        if (state.ws?.readyState === 1) state.ws.send(JSON.stringify({ action: 'subscribe-docker', containerId: c.id }));
      });
      el.appendChild(card);
    }
  } catch {}
}
