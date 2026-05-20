import { API, $, esc } from './utils.js';

const mock-backend_URL = window.__mock-backend_URL || '/api';

function getmock-backendHeaders() {
  const h = { 'Content-Type': 'application/json' };
  const match = document.cookie.match(/devhub_session=([^;]+)/);
  if (match) h['Authorization'] = `Bearer ${match[1]}`;
  return h;
}

let currentPastedImage = null;

export async function submitNotes(text, folderId = '', image = null) {
  if (!text.trim() && !image) return;
  try {
    // --- COMMENTED OUT TRIAGE PIPELINE ---
    // const body = { text };
    // if (folderId) body.folderId = folderId;
    // if (image) body.image = image;
    // 
    // const res = await fetch(`${API}/api/notes`, {
    //   method: 'POST',
    //   headers: getmock-backendHeaders(),
    //   body: JSON.stringify(body),
    // });
    // const data = await res.json();
    // if (!res.ok) { console.error('Error: ' + (data.error?.message || data.error || 'failed')); return; }
    // loadTaskQueue();
    // // Instantly wake up the executor to bypass the polling delay
    // fetch(`${API}/api/executor/trigger`, { method: 'POST', headers: getmock-backendHeaders() });

    // SEND DIRECTLY TO ANTIGRAVITY INSTEAD
    await fetch(`${API}/api/antigravity/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text }),
      credentials: 'include'
    });

  } catch (err) {
    console.error('Error: ' + err.message);
  }
}



function renderParsedTasks(tasks) {
  const container = $('#parsed-items');
  const list = $('#parsed-items-list');
  if (!container || !list) return;
  container.style.display = 'block';
  list.innerHTML = tasks.map(t => `
    <div class="parsed-item ${t.type}">
      <span class="parsed-item-type">${t.type}</span>
      <span class="parsed-item-project">${t.project || 'unassigned'}</span>
      <span class="parsed-item-desc">${esc(t.description.slice(0, 120))}</span>
      <span class="parsed-item-priority ${t.priority}">${t.priority}</span>
    </div>
  `).join('');
}

export async function loadTaskQueue() {
  try {
    const headers = getmock-backendHeaders();
    const [tasksRes, statusRes] = await Promise.all([
      fetch(`${API}/api/tasks`, { headers }),
      fetch(`${API}/api/queue/status`, { headers }),
    ]);
    if (!tasksRes.ok || !statusRes.ok) return;
    const tasks = await tasksRes.json();
    const status = await statusRes.json();
    renderQueueStats(status);
    renderTaskList(tasks);
    updateQueueIndicator(status);
    updateQuotaUI(tasks);
    const summary = $('#queue-summary');
    if (summary && tasks.length > 0) summary.style.display = 'block';
  } catch { }
}

function updateQuotaUI(tasks) {
  const quotaTask = tasks.find(t => t.quotaRefreshText && (t.status === 'failed' || t.status === 'queued_credits'));
  const container = document.getElementById('quota-status-container');
  const textEl = document.getElementById('quota-status-text');
  if (quotaTask && container && textEl) {
    textEl.textContent = `Quota Exhausted: ${quotaTask.quotaRefreshText} (${quotaTask.model})`;
    container.style.display = 'block';
  } else if (container) {
    container.style.display = 'none';
  }
}

function renderQueueStats(s) {
  const targets = ['#task-queue-stats', '#queue-stats'];
  const html = `<span class="qs-item">Pending: ${s.pending}</span>
    <span class="qs-item">Running: ${s.running}</span>
    <span class="qs-item">Done: ${s.completed}</span>
    <span class="qs-item">Review: ${s.needsReview}</span>
    ${s.queuedCredits > 0 ? `<span class="qs-item qs-credits">Credits: ${s.queuedCredits} queued</span>` : ''}
    ${s.paused ? '<span class="qs-item qs-paused">PAUSED</span>' : ''}`;
  targets.forEach(sel => { const el = document.querySelector(sel); if (el) el.innerHTML = html; });
}

function renderTaskList(tasks) {
  const targets = ['#task-list', '#queue-task-list'];
  if (tasks.length === 0) {
    targets.forEach(sel => { const el = document.querySelector(sel); if (el) el.innerHTML = '<div class="empty-state"><p>No tasks</p></div>'; });
    return;
  }
  const html = tasks.slice(0, 50).map(t => `
    <div class="task-card ${t.status}" data-id="${t.documentId || t.id}">
      <div class="task-card-top">
        <span class="task-type-badge ${t.type}">${t.type}</span>
        <span class="task-status-badge ${t.status}">${(t.status || '').replace('_', ' ')}</span>
        <button class="task-delete-btn" data-id="${t.documentId || t.id}" title="Delete task">&times;</button>
      </div>
      <div class="task-card-desc">${esc((t.description || '').slice(0, 150))}</div>
      <div class="task-card-meta">
        <span>${t.project || ''}</span>
        <span>${t.model || ''}</span>
      </div>
      ${t.status === 'failed' ? `<div class="task-card-actions">
        <button class="task-action-btn retry" data-action="retry" data-id="${t.documentId || t.id}">Retry</button>
      </div>` : ''}
      ${t.error ? `<div class="task-card-error">${esc(t.error)}</div>` : ''}
    </div>
  `).join('');

  targets.forEach(sel => {
    const el = document.querySelector(sel);
    if (el) {
      el.innerHTML = html;
      // bind event listeners
      el.querySelectorAll('.task-delete-btn').forEach(btn => btn.addEventListener('click', () => deleteTask(btn.dataset.id)));
      el.querySelectorAll('.task-action-btn').forEach(btn => btn.addEventListener('click', () => taskAction(btn.dataset.id, btn.dataset.action)));
      el.querySelectorAll('.task-card').forEach(card => card.addEventListener('click', (e) => {
        if (!e.target.closest('button')) {
          const id = card.dataset.id;
          const task = tasks.find(t => t.id == id || t.documentId == id);
          if (task && task.conversationId && typeof window.openConversation === 'function') {
            window.openConversation(task.conversationId);
          }
        }
      }));
    }
  });
}

function updateQueueIndicator(s) {
  const dot = $('#queue-dot');
  const label = $('#queue-label');
  if (!dot || !label) return;
  const active = s.pending + s.running;
  label.textContent = active;
  dot.className = 'queue-dot' + (s.running > 0 ? ' running' : active > 0 ? ' pending' : s.queuedCredits > 0 ? ' credits' : '');
}

async function taskAction(id, action) {
  await fetch(`${API}/api/tasks/${id}/${action}`, { method: 'POST', headers: getmock-backendHeaders() });
  loadTaskQueue();
}

function deleteTask(id) {
  const card = document.querySelector(`.task-card[data-id="${id}"]`);
  if (!card) return;
  if (card.querySelector('.task-delete-confirm')) return;

  const row = document.createElement('div');
  row.className = 'task-delete-confirm';
  row.innerHTML = `<span>Delete this task?</span>
    <button class="task-delete-yes">Delete</button>
    <button class="task-delete-no">Cancel</button>`;

  row.querySelector('.task-delete-yes').addEventListener('click', async () => {
    row.remove();
    await fetch(`${API}/api/tasks/${id}`, { method: 'DELETE', headers: getmock-backendHeaders() });
    loadTaskQueue();
  });

  row.querySelector('.task-delete-no').addEventListener('click', () => row.remove());
  card.appendChild(row);
}

async function executorControl(action) {
  await fetch(`${API}/api/executor/${action}`, { method: 'POST', credentials: 'include' });
  loadTaskQueue();
}

async function queueControl(action) {
  await fetch(`${API}/api/queue/${action}`, { method: 'POST', credentials: 'include' });
  loadTaskQueue();
}

export function initTasks() {
  const previewContainer = $('#notepad-image-preview-container');
  const previewImg = $('#notepad-image-preview');

  $('#notes-welcome-input')?.addEventListener('paste', (e) => {
    const items = (e.clipboardData || e.originalEvent.clipboardData).items;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const blob = items[i].getAsFile();
        const reader = new FileReader();
        reader.onload = (event) => {
          currentPastedImage = event.target.result;
          if (previewImg) previewImg.src = currentPastedImage;
          if (previewContainer) previewContainer.style.display = 'inline-block';
        };
        reader.readAsDataURL(blob);
      }
    }
  });

  $('#notepad-image-remove')?.addEventListener('click', () => {
    currentPastedImage = null;
    if (previewImg) previewImg.src = '';
    if (previewContainer) previewContainer.style.display = 'none';
  });

  $('#notes-submit')?.addEventListener('click', () => {
    submitNotes($('#notes-input')?.value || '');
  });
  $('#notes-welcome-submit')?.addEventListener('click', () => {
    submitNotes(
      $('#notes-welcome-input')?.value || '',
      $('#notepad-folder-select')?.value || '',
      currentPastedImage
    ).then(() => {
      currentPastedImage = null;
      if (previewImg) previewImg.src = '';
      if (previewContainer) previewContainer.style.display = 'none';
      const input = $('#notes-welcome-input');
      if (input) input.value = '';
    });
  });
  $('#parsed-items-clear')?.addEventListener('click', () => {
    const c = $('#parsed-items'); if (c) c.style.display = 'none';
  });

  $('#executor-start-btn')?.addEventListener('click', () => executorControl('start'));
  $('#executor-stop-btn')?.addEventListener('click', () => executorControl('stop'));
  $('#queue-pause-btn-2')?.addEventListener('click', () => queueControl('pause'));
  $('#queue-resume-btn')?.addEventListener('click', () => queueControl('resume'));
  $('#queue-start-btn')?.addEventListener('click', () => executorControl('start'));
  $('#queue-pause-btn')?.addEventListener('click', () => queueControl('pause'));

  window._handleTaskEvent = () => loadTaskQueue();

  loadTaskQueue();
}
