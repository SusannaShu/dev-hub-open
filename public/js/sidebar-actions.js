import { API, $, $$, esc } from './utils.js';
import { state } from './state.js';
import { loadFolders } from './sidebar.js';

const SELECT_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 11 12 14 22 4"></polyline><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path></svg>';

export function initSidebarActions() {
  const menu = $('#context-menu');
  const bulkBar = $('#bulk-bar');
  const selectModeBtn = $('#select-mode-btn');

  // Hide context menu on outside click
  document.addEventListener('click', (e) => {
    if (menu && !menu.contains(e.target)) {
      menu.style.display = 'none';
    }
  });

  // Handle context menu actions
  $$('.context-item').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      menu.style.display = 'none';
      if (!state.contextTarget) return;

      const action = btn.dataset.action;
      const { type, id } = state.contextTarget;

      if (action === 'rename') await handleRename(type, id);
      else if (action === 'move') await handleMove(type, id);
      else if (action === 'delete') await handleDelete(type, id);
    });
  });

  // Toggle selection mode
  selectModeBtn?.addEventListener('click', () => {
    state.selectionMode = !state.selectionMode;
    state.selectedConvIds.clear();
    
    selectModeBtn.innerHTML = state.selectionMode ? 'Cancel' : SELECT_ICON_SVG;
    if (bulkBar) bulkBar.style.display = state.selectionMode ? 'flex' : 'none';
    
    // Re-render folders to show/hide checkboxes
    loadFolders();
  });

  // Bulk actions
  $('#bulk-cancel-btn')?.addEventListener('click', () => {
    state.selectionMode = false;
    state.selectedConvIds.clear();
    selectModeBtn.innerHTML = SELECT_ICON_SVG;
    if (bulkBar) bulkBar.style.display = 'none';
    loadFolders();
  });

  $('#bulk-delete-btn')?.addEventListener('click', async () => {
    if (state.selectedConvIds.size === 0) return;
    if (!confirm(`Delete ${state.selectedConvIds.size} conversation(s)?`)) return;
    
    for (const id of state.selectedConvIds) {
      await fetch(`${API}/api/conversations/${id}`, { method: 'DELETE', credentials: 'include' });
    }
    
    state.selectionMode = false;
    state.selectedConvIds.clear();
    selectModeBtn.innerHTML = SELECT_ICON_SVG;
    if (bulkBar) bulkBar.style.display = 'none';
    loadFolders();
  });
  
  $('#bulk-move-btn')?.addEventListener('click', async () => {
    if (state.selectedConvIds.size === 0) return;
    await handleBulkMove();
  });
}

export function bindContextMenu(el, type, id) {
  // Mobile long-press handling
  let pressTimer;
  el.addEventListener('touchstart', (e) => {
    pressTimer = setTimeout(() => {
      e.preventDefault();
      showMenu(e.touches[0].clientX, e.touches[0].clientY, type, id);
    }, 500);
  }, { passive: true });
  el.addEventListener('touchend', () => clearTimeout(pressTimer));
  el.addEventListener('touchmove', () => clearTimeout(pressTimer));

  // Desktop right-click
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    showMenu(e.clientX, e.clientY, type, id);
  });
}

function showMenu(x, y, type, id) {
  const menu = $('#context-menu');
  if (!menu) return;
  
  state.contextTarget = { type, id };
  
  // Setup menu options visibility based on type
  const moveBtn = menu.querySelector('[data-action="move"]');
  if (moveBtn) moveBtn.style.display = type === 'conv' ? 'block' : 'none';
  
  menu.style.display = 'block';
  
  // Calculate position
  menu.style.left = `${Math.min(x, window.innerWidth - menu.offsetWidth)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - menu.offsetHeight)}px`;
}

async function handleRename(type, id) {
  const newName = prompt('Enter new name:');
  if (!newName) return;
  
  if (type === 'conv') {
    await fetch(`${API}/api/conversations/${id}/title`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: newName }),
      credentials: 'include'
    });
  } else if (type === 'folder') {
    await fetch(`${API}/api/folders/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName }),
      credentials: 'include'
    });
  } else if (type === 'subfolder') {
    const folderId = findFolderIdForSub(id);
    if (folderId) {
      await fetch(`${API}/api/folders/${folderId}/subfolders/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName }),
        credentials: 'include'
      });
    }
  }
  
  loadFolders();
}

async function handleDelete(type, id) {
  if (!confirm(`Delete this ${type}?`)) return;
  
  if (type === 'conv') {
    await fetch(`${API}/api/conversations/${id}`, { method: 'DELETE', credentials: 'include' });
  } else if (type === 'folder') {
    await fetch(`${API}/api/folders/${id}`, { method: 'DELETE', credentials: 'include' });
  } else if (type === 'subfolder') {
    const folderId = findFolderIdForSub(id);
    if (folderId) {
      await fetch(`${API}/api/folders/${folderId}/subfolders/${id}`, { method: 'DELETE', credentials: 'include' });
    }
  }
  
  loadFolders();
}

async function handleMove(type, id) {
  if (type !== 'conv') return;
  showMoveModal([id]);
}

async function handleBulkMove() {
  showMoveModal(Array.from(state.selectedConvIds));
}

function showMoveModal(convIds) {
  const overlay = $('#modal-overlay');
  const title = $('.modal-title');
  const input = $('#modal-input');
  const select = $('#modal-select');
  const picker = $('#modal-folder-picker');
  const confirm = $('#modal-confirm');
  const cancel = $('#modal-cancel');
  
  if (!overlay || !picker) return;
  
  title.textContent = `Move ${convIds.length} conversation(s)`;
  if (input) input.style.display = 'none';
  if (select) select.style.display = 'none';
  picker.style.display = 'block';
  
  // Build folder picker items
  const folderSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>';
  const fileSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z"/><polyline points="13 2 13 9 20 9"/></svg>';
  const inboxSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11L2 12v6a2 2 0 002 2h16a2 2 0 002-2v-6l-3.45-6.89A2 2 0 0016.76 4H7.24a2 2 0 00-1.79 1.11z"/></svg>';

  picker.innerHTML = '';

  // Unfiled option
  const unfiledEl = document.createElement('div');
  unfiledEl.className = 'folder-picker-item selected';
  unfiledEl.dataset.value = '';
  unfiledEl.innerHTML = `${inboxSvg}<span>Unfiled</span>`;
  picker.appendChild(unfiledEl);

  // Folder groups
  for (const f of state.folderData) {
    const groupLabel = document.createElement('div');
    groupLabel.className = 'folder-picker-group-label';
    groupLabel.textContent = f.name;
    picker.appendChild(groupLabel);

    for (const sub of f.children) {
      const item = document.createElement('div');
      item.className = 'folder-picker-item subfolder';
      item.dataset.value = sub.id;
      item.innerHTML = `${fileSvg}<span>${esc(sub.name)}</span>`;
      picker.appendChild(item);
    }
  }

  // Selection handling
  let selectedValue = '';
  picker.querySelectorAll('.folder-picker-item').forEach(item => {
    item.addEventListener('click', () => {
      picker.querySelectorAll('.folder-picker-item').forEach(el => el.classList.remove('selected'));
      item.classList.add('selected');
      selectedValue = item.dataset.value;
    });
  });
  
  overlay.style.display = 'flex';
  
  const newConfirm = confirm.cloneNode(true);
  const newCancel = cancel.cloneNode(true);
  confirm.replaceWith(newConfirm);
  cancel.replaceWith(newCancel);
  
  const close = () => {
    overlay.style.display = 'none';
    if (input) input.style.display = 'block';
    picker.style.display = 'none';
  };
  
  newCancel.addEventListener('click', close);
  newConfirm.addEventListener('click', async () => {
    const targetSubId = selectedValue;
    
    close();
    
    for (const cid of convIds) {
      if (!targetSubId) {
        // Move to unfiled -> just delete from current folder
        await fetch(`${API}/api/conversations/${cid}`, { method: 'DELETE', credentials: 'include' });
      } else {
        await fetch(`${API}/api/conversations/${cid}/move`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subfolderId: targetSubId }),
          credentials: 'include'
        });
      }
    }
    
    if (state.selectionMode) {
      state.selectionMode = false;
      state.selectedConvIds.clear();
      $('#select-mode-btn').innerHTML = SELECT_ICON_SVG;
      $('#bulk-bar').style.display = 'none';
    }
    
    loadFolders();
  });
}

function findFolderIdForSub(subId) {
  for (const f of state.folderData) {
    if (f.children.some(c => c.id === subId)) return f.id;
  }
  return null;
}
