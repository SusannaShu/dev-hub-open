import { API, $, $$, esc, timeAgo } from './utils.js';
import { state } from './state.js';
import { openConversation } from './conversations.js';

let searchConvs = [];
let selectedIndex = -1;

export function initSearch() {
  const btn = $('#search-btn');
  const overlay = $('#search-overlay');
  const input = $('#search-input');
  const closeBtn = $('#search-close');
  const resultsEl = $('#search-results');

  if (!btn || !overlay || !input) return;

  btn.addEventListener('click', async () => {
    overlay.style.display = 'flex';
    input.value = '';
    resultsEl.innerHTML = '<div class="search-empty">Loading...</div>';
    input.focus();
    selectedIndex = -1;

    try {
      const res = await fetch(`${API}/api/conversations`, { credentials: 'include' });
      if (res.ok) {
        searchConvs = await res.json();
        renderResults('');
      } else {
        resultsEl.innerHTML = '<div class="search-empty">Failed to load conversations</div>';
      }
    } catch (e) {
      resultsEl.innerHTML = '<div class="search-empty">Error loading conversations</div>';
    }
  });

  const close = () => {
    overlay.style.display = 'none';
  };

  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  input.addEventListener('input', (e) => {
    selectedIndex = -1;
    renderResults(e.target.value.trim().toLowerCase());
  });

  input.addEventListener('keydown', (e) => {
    const items = $$('.search-result-item');
    if (items.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      selectedIndex = (selectedIndex + 1) % items.length;
      updateSelection(items);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      selectedIndex = (selectedIndex - 1 + items.length) % items.length;
      updateSelection(items);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (selectedIndex >= 0 && selectedIndex < items.length) {
        items[selectedIndex].click();
      } else if (items.length > 0) {
        items[0].click();
      }
    } else if (e.key === 'Escape') {
      close();
    }
  });

  function updateSelection(items) {
    items.forEach((item, idx) => {
      item.classList.toggle('selected', idx === selectedIndex);
      if (idx === selectedIndex) {
        item.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function renderResults(query) {
    if (!searchConvs.length) {
      resultsEl.innerHTML = '<div class="search-empty">No conversations found</div>';
      return;
    }

    const filtered = query 
      ? searchConvs.filter(c => 
          (c.title && c.title.toLowerCase().includes(query)) ||
          (state.folderMap[c.id] && state.folderMap[c.id].toLowerCase().includes(query)) ||
          c.id.toLowerCase().includes(query)
        )
      : searchConvs;

    if (filtered.length === 0) {
      resultsEl.innerHTML = '<div class="search-empty">No matching conversations</div>';
      return;
    }

    resultsEl.innerHTML = filtered.map((c, i) => {
      const folderStr = state.folderMap[c.id] || 'Unfiled';
      const timeStr = c.lastModified ? timeAgo(new Date(c.lastModified)) : '';
      return `<div class="search-result-item ${i === 0 ? (query ? 'selected' : '') : ''}" data-id="${c.id}">
        <span class="search-result-title">${esc(c.title || c.id)}</span>
        <span class="search-result-meta">${esc(folderStr)} &bull; ${timeStr}</span>
      </div>`;
    }).join('');

    if (query && filtered.length > 0) {
      selectedIndex = 0;
    }

    $$('.search-result-item').forEach(item => {
      item.addEventListener('click', () => {
        close();
        openConversation(item.dataset.id);
      });
      item.addEventListener('mouseenter', () => {
        $$('.search-result-item').forEach(i => i.classList.remove('selected'));
        item.classList.add('selected');
        selectedIndex = Array.from(item.parentElement.children).indexOf(item);
      });
    });
  }
}
