import { state } from '../state.js';
import { $ } from '../utils.js';

/**
 * Web tabs: each tab holds a URL, screenshot, and label.
 * Similar to terminal tabs but for browser contexts.
 */

const DEFAULT_TABS = [
  { label: 'mock-backend Admin', url: 'http://localhost:8080/admin' },
  { label: 'SUSU Map', url: 'http://localhost:5173' },
];

let webTabs = [];
let activeWebTab = null;

function ensureDefaultTabs() {
  if (webTabs.length === 0) {
    webTabs = DEFAULT_TABS.map(t => ({ ...t, screenshot: null }));
    activeWebTab = webTabs[0].label;
  }
}

function renderWebTabs() {
  const container = $('#web-tabs');
  if (!container) return;
  container.innerHTML = '';

  for (const tab of webTabs) {
    const btn = document.createElement('button');
    btn.className = 'term-tab' + (tab.label === activeWebTab ? ' active' : '');
    btn.textContent = tab.label;
    btn.dataset.label = tab.label;

    // Running dot (show if we have a screenshot)
    if (tab.screenshot) {
      const dot = document.createElement('span');
      dot.style.color = '#10B981';
      dot.style.marginLeft = '4px';
      dot.style.fontSize = '0.8em';
      dot.textContent = '\u25CF';
      btn.appendChild(dot);
    }

    btn.addEventListener('click', () => {
      activeWebTab = tab.label;
      renderWebTabs();
      showActiveTab();
      // Navigate the CDP browser to this tab's URL
      if (tab.url && state.ws && state.ws.readyState === 1) {
        state.ws.send(JSON.stringify({ action: 'browser-navigate', url: tab.url }));
      }
    });
    container.appendChild(btn);
  }

  // Add tab button
  const addBtn = document.createElement('button');
  addBtn.className = 'term-tab add-btn';
  addBtn.textContent = '+';
  addBtn.title = 'New web tab';
  addBtn.style.padding = '4px 12px';
  addBtn.addEventListener('click', () => {
    const label = prompt('Tab name:', 'New Tab');
    if (!label) return;
    webTabs.push({ label, url: '', screenshot: null });
    activeWebTab = label;
    renderWebTabs();
    showActiveTab();
    // Focus the URL input
    const urlInput = $('#browser-url-input');
    if (urlInput) { urlInput.value = ''; urlInput.focus(); }
  });
  container.appendChild(addBtn);
}

function showActiveTab() {
  const tab = webTabs.find(t => t.label === activeWebTab);
  if (!tab) return;

  const urlInput = $('#browser-url-input');
  const img = $('#browser-screenshot');
  const empty = $('#browser-empty');

  if (urlInput && !urlInput.matches(':focus')) {
    urlInput.value = tab.url || '';
  }

  if (img && tab.screenshot) {
    img.src = `data:image/jpeg;base64,${tab.screenshot}`;
    img.style.display = 'block';
    if (empty) empty.style.display = 'none';
  } else {
    if (img) img.style.display = 'none';
    if (empty) empty.style.display = 'flex';
  }
}

function getActiveTab() {
  return webTabs.find(t => t.label === activeWebTab) || null;
}

export function renderBrowserFrame(d) {
  const tab = getActiveTab();
  if (!tab) return;

  if (d.screenshot) {
    tab.screenshot = d.screenshot;
  }
  if (d.url) {
    tab.url = d.url;
  }

  showActiveTab();
  renderWebTabs();
}

export function initBrowser() {
  ensureDefaultTabs();
  renderWebTabs();
  showActiveTab();

  $('#browser-screenshot')?.addEventListener('click', (e) => {
    if (!state.ws || state.ws.readyState !== 1) return;
    const img = e.target;
    const rect = img.getBoundingClientRect();
    const scaleX = img.naturalWidth / rect.width;
    const scaleY = img.naturalHeight / rect.height;
    const x = (e.clientX - rect.left) * scaleX;
    const y = (e.clientY - rect.top) * scaleY;
    state.ws.send(JSON.stringify({ action: 'browser-click', x: Math.round(x), y: Math.round(y) }));
  });

  $('#browser-go-btn')?.addEventListener('click', () => {
    const url = $('#browser-url-input')?.value;
    if (!url) return;

    // Update the active tab's URL
    const tab = getActiveTab();
    if (tab) {
      tab.url = url;
      tab.screenshot = null;
      renderWebTabs();
    }

    if (state.ws && state.ws.readyState === 1) {
      state.ws.send(JSON.stringify({ action: 'browser-navigate', url }));
    }
  });
  $('#browser-url-input')?.addEventListener('keydown', e => { if (e.key === 'Enter') $('#browser-go-btn')?.click(); });

  $('#browser-type-btn')?.addEventListener('click', () => {
    const inp = $('#browser-text-input');
    if (!inp.value || !state.ws || state.ws.readyState !== 1) return;
    state.ws.send(JSON.stringify({ action: 'browser-type', text: inp.value }));
    inp.value = '';
  });
  $('#browser-text-input')?.addEventListener('keydown', e => { if (e.key === 'Enter') $('#browser-type-btn')?.click(); });
}
