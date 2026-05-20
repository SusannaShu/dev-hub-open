import { API, $, $$, esc, timeAgo, formatTime } from './utils.js';
import { state } from './state.js';
import { switchConvTab } from './sidebar.js';

export async function openConversation(convId) {
  state.activeConvId = convId;
  state.activeInlineSource = null;

  $$('.conv-item').forEach(el => el.classList.toggle('active', el.dataset.id === convId));

  const sidebar = $('#sidebar'), overlay = $('#sidebar-overlay');
  if (sidebar) sidebar.classList.remove('open');
  if (overlay) overlay.classList.remove('open');

  // Deselect green dot tabs
  $$('.conn-bar-sources .conn-item').forEach(el => el.classList.remove('selected'));

  // Restore conv-tabs visibility (may have been hidden by source-from-notepad mode)
  const convTabs = $('.conv-tabs');
  if (convTabs) convTabs.style.display = '';

  $('#welcome-state').style.display = 'none';
  $('#conv-view').style.display = 'flex';

  await loadTranscript(convId);
  loadArtifacts(convId);
  switchConvTab('chat');
}

export async function loadTranscript(convId) {
  const scroll = $('#chat-scroll');
  scroll.innerHTML = '<div class="chat-loading">Loading transcript...</div>';

  try {
    const res = await fetch(`${API}/api/conversations/${convId}`, { credentials: 'include' });
    if (!res.ok) { scroll.innerHTML = '<div class="chat-loading">Failed to load</div>'; return; }
    const data = await res.json();

    const titleEl = $('#header-title');
    if (titleEl) titleEl.textContent = state.folderMap[convId] || 'Unfiled';

    if (!data.messages || data.messages.length === 0) {
      scroll.innerHTML = '<div class="chat-loading">No transcript available</div>';
      return;
    }

    scroll.innerHTML = '';
    for (const msg of data.messages) {
      const isUser = msg.source === 'USER_EXPLICIT';
      const div = document.createElement('div');
      div.className = `chat-msg ${isUser ? 'user' : 'model'}`;

      let html = `<div class="chat-msg-header">
        <span class="chat-msg-role ${isUser ? 'user' : 'model'}">${isUser ? 'You' : 'Antigravity'}</span>
        <span class="chat-msg-time">${msg.createdAt ? formatTime(msg.createdAt) : ''}</span>
      </div>`;

      if (msg.content) {
        html += `<div class="chat-msg-body">${esc(msg.content)}</div>`;
      }

      if (msg.toolCalls && msg.toolCalls.length > 0) {
        html += '<div class="chat-tools">' +
          msg.toolCalls.map(tc => `<span class="tool-badge">${esc(tc.summary)}</span>`).join('') +
          '</div>';
      }

      div.innerHTML = html;
      scroll.appendChild(div);
    }

    scroll.scrollTop = scroll.scrollHeight;
  } catch (err) {
    scroll.innerHTML = `<div class="chat-loading">Error: ${err.message}</div>`;
  }
}

export async function loadArtifacts(convId) {
  const list = $('#artifacts-list');
  list.innerHTML = '';
  $('#artifact-content').style.display = 'none';
  list.style.display = 'block';

  try {
    const res = await fetch(`${API}/api/conversations/${convId}/artifacts`, { credentials: 'include' });
    if (!res.ok) return;
    const artifacts = await res.json();

    if (artifacts.length === 0) {
      list.innerHTML = '<div class="empty-state"><p>No artifacts for this conversation</p></div>';
      return;
    }

    for (const a of artifacts) {
      const item = document.createElement('div');
      item.className = 'artifact-item';
      item.innerHTML = `<div class="artifact-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
      </div>
      <div class="artifact-info">
        <div class="artifact-name">${a.filename}</div>
        <div class="artifact-meta">${a.sizeKB}KB -- ${timeAgo(new Date(a.lastModified))}</div>
      </div>
      <span class="artifact-type ${a.type}">${a.type}</span>`;
      item.addEventListener('click', () => openArtifact(convId, a.filename));
      list.appendChild(item);
    }
  } catch {}
}

export async function openArtifact(convId, filename) {
  $('#artifacts-list').style.display = 'none';
  $('#artifact-content').style.display = 'flex';
  $('#artifact-body').textContent = 'Loading...';

  try {
    const res = await fetch(`${API}/api/conversations/${convId}/artifacts/${filename}`, { credentials: 'include' });
    if (!res.ok) { $('#artifact-body').textContent = 'Failed to load'; return; }
    $('#artifact-body').textContent = await res.text();
  } catch (err) { $('#artifact-body').textContent = err.message; }
}

export function initConversations() {
  $('#artifact-back')?.addEventListener('click', () => {
    $('#artifact-content').style.display = 'none';
    $('#artifacts-list').style.display = 'block';
  });
}

window.openConversation = openConversation;

