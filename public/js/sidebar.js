import { API, $, $$, esc, timeAgo } from './utils.js';
import { state } from './state.js';
import { connectWS, subscribeSource } from './websocket.js';
import { openConversation } from './conversations.js';
import { bindContextMenu } from './sidebar-actions.js';
import { fitTerminal } from './sources/terminal.js';

export function initSidebar() {
  const sidebar = $('#sidebar'), overlay = $('#sidebar-overlay');
  $('#sidebar-toggle')?.addEventListener('click', () => {
    sidebar.classList.toggle('open'); overlay.classList.toggle('open');
  });
  overlay?.addEventListener('click', () => { sidebar.classList.remove('open'); overlay.classList.remove('open'); });






  // Green dot tabs -> click to show source panels
  $$('.conn-bar-sources .conn-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const src = btn.dataset.source;
      if (!src) return;

      if (src === 'antigravity') {
        if (state.activeConvId) {
          switchConvTab('chat');
        } else {
          showNotepadView();
        }
        return;
      }

      // If a conversation is open, switch to sources panel directly
      if (state.activeConvId) {
        state.activeTab = 'sources';
        $$('.conv-tab').forEach(t => t.classList.remove('active')); // deselect tabs
        $$('.conv-panel').forEach(p => p.classList.toggle('active', p.id === 'panel-sources'));
        switchSourceTab(src);
        $$('.conn-bar-sources .conn-item').forEach(el => {
          el.classList.toggle('selected', el.dataset.source === src);
        });
        return;
      }

      // Otherwise show source in notepad mode (reuses conv-view sources)
      showSourceFromNotepad(src);
    });
  });

  // Create folder button -- proper modal
  $('#add-folder-btn')?.addEventListener('click', showFolderModal);

  // Conv tabs within conversation view
  $$('.conv-tab').forEach(t => t.addEventListener('click', () => switchConvTab(t.dataset.view)));
}

/**
 * Show the notepad view (default landing state).
 */
export function showNotepadView() {
  state.activeConvId = null;
  state.activeInlineSource = null;

  // Reset header title removed


  // Show conn-bar
  const connBar = $('#conn-bar');
  if (connBar) connBar.style.display = '';

  // Show welcome state, hide conv view
  const welcome = $('#welcome-state');
  const conv = $('#conv-view');
  if (welcome) welcome.style.display = '';
  if (conv) conv.style.display = 'none';

  // Restore conv-tabs visibility (may have been hidden by source-from-notepad mode)
  const convTabs = $('.conv-tabs');
  if (convTabs) convTabs.style.display = '';

  // Select AG green dot tab
  $$('.conn-bar-sources .conn-item').forEach(el => el.classList.toggle('selected', el.dataset.source === 'antigravity'));

  // Deselect sidebar convos
  $$('.conv-item').forEach(el => el.classList.remove('active'));
}

/**
 * Show a source panel from notepad mode.
 * Reuses conv-view's source panels so they get real data.
 * Hides welcome-state, shows conv-view with only sources panel (no conv-tabs).
 */
export function showSourceFromNotepad(src) {
  state.activeInlineSource = src;
  state.activeConvId = null;

  // Show conn-bar
  const connBar = $('#conn-bar');
  if (connBar) connBar.style.display = '';

  // Hide welcome state
  const welcome = $('#welcome-state');
  if (welcome) welcome.style.display = 'none';

  // Show conv-view but hide the conv-tabs row (no conversation context)
  const conv = $('#conv-view');
  if (conv) conv.style.display = 'flex';
  const convTabs = $('.conv-tabs');
  if (convTabs) convTabs.style.display = 'none';

  // Show only the sources panel
  $$('.conv-panel').forEach(p => {
    p.classList.toggle('active', p.id === 'panel-sources');
  });

  // Select the right source sub-tab
  switchSourceTab(src);

  // Highlight the selected green dot tab
  $$('.conn-bar-sources .conn-item').forEach(el => {
    el.classList.toggle('selected', el.dataset.source === src);
  });

  // Deselect sidebar convos
  $$('.conv-item').forEach(el => el.classList.remove('active'));

  // Connect WebSocket and subscribe to source
  connectWS();
  subscribeSource(src);
}

export async function loadFolders() {
  const [fRes, cRes] = await Promise.all([
    fetch(`${API}/api/folders`, { credentials: 'include' }),
    fetch(`${API}/api/conversations`, { credentials: 'include' }),
  ]);
  if (!fRes.ok || !cRes.ok) return;
  const folders = await fRes.json();
  const allConvs = await cRes.json();

  state.folderData = folders;
  const titleMap = {};
  allConvs.forEach(c => { titleMap[c.id] = c.title; });

  state.folderMap = {};

  const tree = $('#folder-tree');
  tree.innerHTML = '';

  const selectEl = $('#notepad-folder-select');
  if (selectEl) {
    selectEl.innerHTML = '<option value="">Unfiled</option>';
  }

  const filedIds = new Set();
  for (const folder of folders) {
    if (selectEl) {
      const optgroup = document.createElement('optgroup');
      optgroup.label = folder.name;
      for (const sub of folder.children) {
        const opt = document.createElement('option');
        opt.value = sub.id;
        opt.textContent = sub.name;
        optgroup.appendChild(opt);
      }
      selectEl.appendChild(optgroup);
    }

    const total = folder.children.reduce((s, c) => s + c.conversations.length, 0);
    const group = document.createElement('div');
    group.className = 'folder-group';

    group.innerHTML = `<div class="folder-header">
      <span class="folder-icon">${folder.icon || folder.name[0]}</span>
      <span class="folder-name">${folder.name}</span>
      <span class="folder-count">${total}</span>
      <button class="add-subfolder-btn" title="New Subfolder">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
      </button>
      <span class="folder-chevron">&#9654;</span>
    </div>`;

    const header = group.querySelector('.folder-header');
    header.addEventListener('click', () => group.classList.toggle('open'));
    bindContextMenu(header, 'folder', folder.id);
    
    const addSubBtn = group.querySelector('.add-subfolder-btn');
    if (addSubBtn) {
      addSubBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        showSubfolderModal(folder.id, folder.name);
      });
    }

    for (const sub of folder.children) {
      const subEl = document.createElement('div');
      subEl.className = 'subfolder';

      let convHtml = '';
      for (const conv of sub.conversations) {
        const cid = typeof conv === 'string' ? conv : conv.id;
        filedIds.add(cid);
        const title = titleMap[cid] || cid.substring(0, 8) + '...';
        const ago = conv.lastModified ? timeAgo(new Date(conv.lastModified)) : '';
        
        state.folderMap[cid] = `${folder.name} / ${sub.name}`;
        
        const isChecked = state.selectedConvIds.has(cid) ? 'checked' : '';
        const checkboxHtml = state.selectionMode ? `<input type="checkbox" class="conv-checkbox" data-id="${cid}" ${isChecked}>` : '';
        
        convHtml += `<div class="conv-item-wrapper ${state.selectionMode ? 'selectable' : ''}">
          ${checkboxHtml}
          <button class="conv-item" data-id="${cid}">
            <span class="conv-dot"></span>
            <span class="conv-title-text">${esc(title)}</span>
            <span class="conv-meta">${ago}</span>
          </button>
        </div>`;
      }

      subEl.innerHTML = `<div class="subfolder-header">
        <svg class="subfolder-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"/></svg>
        <span class="subfolder-name">${sub.name}</span>
        <span style="color:var(--text-dim);font-size:11px">(${sub.conversations.length})</span>
        <button class="add-note-btn" title="Add Note to Project">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
        </button>
      </div>
      <div class="conv-list" style="display:none">${convHtml}</div>`;

      const subHeader = subEl.querySelector('.subfolder-header');
      subHeader.addEventListener('click', () => {
        const cl = subEl.querySelector('.conv-list');
        cl.style.display = cl.style.display === 'none' ? 'block' : 'none';
      });
      bindContextMenu(subHeader, 'subfolder', sub.id);
      
      const addNoteBtn = subEl.querySelector('.add-note-btn');
      if (addNoteBtn) {
        addNoteBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          showNotepadView();
          const select = document.getElementById('notepad-folder-select');
          if (select) select.value = sub.id;
          const input = document.getElementById('notes-welcome-input') || document.getElementById('notes-input');
          if (input) input.focus();
          const sidebar = document.getElementById('sidebar');
          const overlay = document.getElementById('sidebar-overlay');
          if (sidebar) sidebar.classList.remove('open');
          if (overlay) overlay.classList.remove('open');
        });
      }
      
      subEl.querySelectorAll('.conv-item').forEach(el => bindContextMenu(el, 'conv', el.dataset.id));
      
      group.appendChild(subEl);
    }
    tree.appendChild(group);
  }

  const unfiled = allConvs.filter(c => !filedIds.has(c.id));
  if (unfiled.length > 0) {
    const sec = document.createElement('div');
    sec.className = 'unfiled-section';
    sec.innerHTML = `<div class="unfiled-title">UNFILED (${unfiled.length})</div>` +
      unfiled.map(c => {
        const isChecked = state.selectedConvIds.has(c.id) ? 'checked' : '';
        const checkboxHtml = state.selectionMode ? `<input type="checkbox" class="conv-checkbox" data-id="${c.id}" ${isChecked}>` : '';
        return `<div class="conv-item-wrapper ${state.selectionMode ? 'selectable' : ''}">
          ${checkboxHtml}
          <button class="conv-item" data-id="${c.id}">
            <span class="conv-dot" style="background:var(--text-dim)"></span>
            <span class="conv-title-text">${esc(c.title)}</span>
            <span class="conv-meta">${timeAgo(new Date(c.lastModified))}</span>
          </button>
        </div>`;
      }).join('');
    tree.appendChild(sec);
    sec.querySelectorAll('.conv-item').forEach(el => bindContextMenu(el, 'conv', el.dataset.id));
  }

  tree.querySelectorAll('.conv-item').forEach(el => {
    el.addEventListener('click', (e) => {
      if (state.selectionMode) {
        const cb = el.parentElement.querySelector('.conv-checkbox');
        if (cb) {
          cb.checked = !cb.checked;
          cb.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return;
      }
      openConversation(el.dataset.id);
    });
  });
  
  if (state.selectionMode) {
    tree.querySelectorAll('.conv-checkbox').forEach(cb => {
      cb.addEventListener('change', (e) => {
        if (e.target.checked) state.selectedConvIds.add(e.target.dataset.id);
        else state.selectedConvIds.delete(e.target.dataset.id);
        
        const count = document.getElementById('bulk-count');
        if (count) count.textContent = `${state.selectedConvIds.size} selected`;
      });
    });
  }
}

export function switchConvTab(tab) {
  state.activeTab = tab;
  $$('.conv-tab').forEach(t => t.classList.toggle('active', t.dataset.view === tab));
  $$('.conv-panel').forEach(p => p.classList.toggle('active', p.id === `panel-${tab}`));
  
  if (tab === 'chat') {
    $$('.conn-bar-sources .conn-item').forEach(el => el.classList.toggle('selected', el.dataset.source === 'antigravity'));
  } else {
    $$('.conn-bar-sources .conn-item').forEach(el => el.classList.remove('selected'));
  }
}

export function switchSourceTab(src) {
  state.activeSourceTab = src;
  $$('.source-panel').forEach(p => p.classList.toggle('active', p.id === `src-${src}`));
  subscribeSource(src);
  if (src === 'terminal') {
    setTimeout(fitTerminal, 50); // Small delay to let DOM render
  }
}

/**
 * Show folder creation modal (reuses existing modal overlay).
 */
function showFolderModal() {
  const overlay = $('#modal-overlay');
  const title = $('.modal-title');
  const input = $('#modal-input');
  const confirm = $('#modal-confirm');
  const cancel = $('#modal-cancel');

  if (!overlay || !input) return;

  title.textContent = 'New Folder';
  input.value = '';
  input.placeholder = 'Folder name';
  overlay.style.display = 'flex';
  input.focus();

  // Remove old listeners by cloning
  const newConfirm = confirm.cloneNode(true);
  const newCancel = cancel.cloneNode(true);
  confirm.replaceWith(newConfirm);
  cancel.replaceWith(newCancel);

  const close = () => { overlay.style.display = 'none'; };

  newCancel.addEventListener('click', close);
  newConfirm.addEventListener('click', () => {
    const name = input.value.trim();
    if (!name) return;
    close();
    fetch(`${API}/api/folders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
      credentials: 'include',
    })
      .then(r => r.json())
      .then(() => loadFolders())
      .catch(err => console.error('Failed to create folder:', err));
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') newConfirm.click();
    if (e.key === 'Escape') close();
  });
}

/**
 * Show subfolder creation modal (reuses existing modal overlay).
 */
function showSubfolderModal(folderId, folderName) {
  const overlay = $('#modal-overlay');
  const title = $('.modal-title');
  const input = $('#modal-input');
  const confirm = $('#modal-confirm');
  const cancel = $('#modal-cancel');

  if (!overlay || !input) return;

  title.textContent = `New Subfolder in ${folderName}`;
  input.value = '';
  input.placeholder = 'Subfolder name';
  overlay.style.display = 'flex';
  input.focus();

  // Remove old listeners by cloning
  const newConfirm = confirm.cloneNode(true);
  const newCancel = cancel.cloneNode(true);
  confirm.replaceWith(newConfirm);
  cancel.replaceWith(newCancel);

  const close = () => { overlay.style.display = 'none'; };

  newCancel.addEventListener('click', close);
  newConfirm.addEventListener('click', () => {
    const name = input.value.trim();
    if (!name) return;
    close();
    fetch(`${API}/api/folders/${folderId}/subfolders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
      credentials: 'include',
    })
      .then(r => r.json())
      .then(() => loadFolders())
      .catch(err => console.error('Failed to create subfolder:', err));
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') newConfirm.click();
    if (e.key === 'Escape') close();
  });
}
