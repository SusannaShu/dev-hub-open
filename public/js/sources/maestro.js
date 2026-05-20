import { API, $, $$, esc, appendLogLine } from '../utils.js';
import { state } from '../state.js';

export async function loadMaestroFlows() {
  try {
    const res = await fetch(`${API}/api/maestro/flows`, { credentials: 'include' });
    if (!res.ok) return;
    const flows = await res.json();
    const el = $('#maestro-flows');
    if (!el) return;

    if (flows.length === 0) {
      el.innerHTML = '<div class="empty-state"><p>No test flows yet</p></div>';
      return;
    }

    el.innerHTML = '';
    for (const f of flows) {
      const card = document.createElement('div');
      card.className = 'maestro-flow-card';
      card.innerHTML = `<div class="maestro-flow-info">
        <span class="maestro-flow-name">${esc(f.name)}</span>
        <span class="maestro-flow-desc">${esc(f.description)}</span>
      </div>
      <button class="maestro-run-btn" data-flow="${esc(f.name)}">Run</button>`;
      card.querySelector('.maestro-run-btn').addEventListener('click', () => runMaestroFlow(f.name));
      el.appendChild(card);
    }
  } catch {}
}

export async function runMaestroFlow(name) {
  if (state.maestroRunning) return;
  state.maestroRunning = true;
  updateMaestroBtns();
  $('#maestro-output').innerHTML = '';

  try {
    const res = await fetch(`${API}/api/maestro/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flow: name }),
      credentials: 'include',
    });
    const d = await res.json();
    if (!d.ok && d.error) {
      appendLogLine('maestro-output', d.error, 'stderr');
      state.maestroRunning = false;
      updateMaestroBtns();
    }
  } catch (err) {
    appendLogLine('maestro-output', `Error: ${err.message}`, 'stderr');
    state.maestroRunning = false;
    updateMaestroBtns();
  }
}

export function handleMaestroStatus(m) {
  const badge = $('#maestro-status-badge');
  if (!badge) return;
  if (!m.installed) {
    badge.textContent = 'not installed';
    badge.className = 'maestro-status-badge error';
  } else if (m.running) {
    badge.textContent = `running: ${m.currentFlow}`;
    badge.className = 'maestro-status-badge running';
    state.maestroRunning = true;
  } else {
    badge.textContent = 'ready';
    badge.className = 'maestro-status-badge ready';
    state.maestroRunning = false;
  }
  updateMaestroBtns();
}

export function handleMaestroOutput(m) {
  appendLogLine('maestro-output', m.text, m.stream);
}

export function handleMaestroComplete(m) {
  state.maestroRunning = false;
  updateMaestroBtns();
  const badge = $('#maestro-status-badge');
  if (badge) {
    badge.textContent = m.passed ? 'PASSED' : 'FAILED';
    badge.className = `maestro-status-badge ${m.passed ? 'passed' : 'failed'}`;
  }
  appendLogLine('maestro-output', `\n-- ${m.flow}: ${m.passed ? 'PASSED' : 'FAILED'} (exit ${m.exitCode}) --`, m.passed ? 'stdout' : 'stderr');
}

export function updateMaestroBtns() {
  const cancelBtn = $('#maestro-cancel-btn');
  if (cancelBtn) cancelBtn.disabled = !state.maestroRunning;
  $$('.maestro-run-btn').forEach(b => { b.disabled = state.maestroRunning; });
}

export function initMaestro() {
  $('#maestro-cancel-btn')?.addEventListener('click', () => {
    if (!state.ws || state.ws.readyState !== 1) return;
    state.ws.send(JSON.stringify({ action: 'maestro-cancel' }));
  });

  $('#maestro-clear-output')?.addEventListener('click', () => {
    const out = $('#maestro-output');
    if (out) out.innerHTML = '';
  });
}
