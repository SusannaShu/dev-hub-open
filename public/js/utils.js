export const API = window.location.origin;
export const WS_URL = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;

export const $ = s => document.querySelector(s);
export const $$ = s => document.querySelectorAll(s);

export function timeAgo(d) {
  const diff = Date.now() - d, m = Math.floor(diff / 60000), h = Math.floor(diff / 3600000), dy = Math.floor(diff / 86400000);
  if (m < 1) return 'now'; if (m < 60) return `${m}m`; if (h < 24) return `${h}h`; return `${dy}d`;
}

export function formatTime(iso) {
  try { const d = new Date(iso); return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
}

export function esc(s) {
  if (!s) return '';
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function appendLogLine(targetId, text, stream) {
  const out = $(`#${targetId}`);
  if (!out) return;
  if (out.querySelector('.empty-state')) out.innerHTML = '';
  const line = document.createElement('div');
  line.className = `log-line ${stream || ''}`;
  line.textContent = text;
  out.appendChild(line);
  out.scrollTop = out.scrollHeight;
  while (out.children.length > 500) out.removeChild(out.firstChild);
}
