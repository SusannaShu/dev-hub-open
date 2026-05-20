import { API, $, esc } from '../utils.js';
import { state } from '../state.js';

// Track pasted image data for sending with messages
let pendingImageData = null;

export function renderAGSnapshot(d) {
  const vp = $('#ag-viewport');
  if (vp) {
    if (d.error) { vp.innerHTML = `<div class="empty-state"><p>${d.error}</p></div>`; }
    else { vp.innerHTML = d.html || ''; }
  }

  if (state.lastGenerating && !d.isGenerating) {
    if (Notification.permission === 'granted') {
      new Notification('Dev Hub', { body: 'Agent has finished processing.' });
    }
  }
  state.lastGenerating = d.isGenerating;
}

function showImagePreview(dataUrl) {
  pendingImageData = dataUrl;
  const preview = $('#chat-image-preview');
  const img = $('#chat-preview-img');
  if (preview && img) {
    img.src = dataUrl;
    preview.style.display = 'flex';
  }
}

function clearImagePreview() {
  pendingImageData = null;
  const preview = $('#chat-image-preview');
  if (preview) preview.style.display = 'none';
}

export function initAntigravity() {
  $('#ag-send-btn')?.addEventListener('click', () => {
    const inp = $('#ag-message-input');
    if (!inp.value.trim() || !state.ws || state.ws.readyState !== 1) return;
    state.ws.send(JSON.stringify({ action: 'antigravity-send', message: inp.value }));
    inp.value = '';
  });
  $('#ag-message-input')?.addEventListener('keydown', e => { if (e.key === 'Enter') $('#ag-send-btn')?.click(); });

  $('#agent-new-chat-btn')?.addEventListener('click', () => {
    fetch(`${API}/api/antigravity/new-chat`, { method: 'POST', credentials: 'include' });
  });

  $('#agent-model-select')?.addEventListener('change', (e) => {
    const model = e.target.value;
    if (!model) return;
    fetch(`${API}/api/antigravity/model`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
      credentials: 'include'
    });
  });

  // Image paste: show as thumbnail preview above input, not inline
  $('#main-chat-input')?.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const blob = item.getAsFile();
        if (!blob) return;
        const reader = new FileReader();
        reader.onload = () => showImagePreview(reader.result);
        reader.readAsDataURL(blob);
        return;
      }
    }
  });

  // Remove image preview button
  $('#chat-preview-remove')?.addEventListener('click', clearImagePreview);

  // Send message (with optional image)
  $('#main-chat-send')?.addEventListener('click', () => {
    const inp = $('#main-chat-input');
    const hasText = inp.value.trim();
    const hasImage = !!pendingImageData;
    if (!hasText && !hasImage) return;

    fetch(`${API}/api/antigravity/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: inp.value }),
      credentials: 'include'
    });

    // Show sent message in chat scroll
    const scroll = $('#chat-scroll');
    if (scroll) {
      const div = document.createElement('div');
      div.className = 'chat-msg user';
      let body = '';
      if (hasImage) {
        body += `<img src="${pendingImageData}" class="chat-preview-thumb" alt="attached image" style="margin-bottom:4px;display:block">`;
      }
      if (hasText) {
        body += esc(inp.value);
      }
      div.innerHTML = `<div class="chat-msg-header"><span class="chat-msg-role user">You</span></div><div class="chat-msg-body">${body}</div>`;
      scroll.appendChild(div);
      scroll.scrollTop = scroll.scrollHeight;
    }

    inp.value = '';
    clearImagePreview();
  });
  $('#main-chat-input')?.addEventListener('keydown', e => { if (e.key === 'Enter') $('#main-chat-send')?.click(); });
}
