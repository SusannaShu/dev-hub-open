import { initAuth } from './auth.js';
import { initSidebar, loadFolders, showNotepadView } from './sidebar.js';
import { initConversations } from './conversations.js';
import { connectWS, updateStatus } from './websocket.js';
import { initSimulator } from './sources/simulator.js';
import { initTerminal, initAppTerminalTabs } from './sources/terminal.js';
import { loadDockerContainers } from './sources/docker.js';
import { initAntigravity } from './sources/antigravity.js';
import { initBrowser } from './sources/browser.js';
import { initMaestro } from './sources/maestro.js';
import { initTasks } from './tasks.js';
import { initSidebarActions } from './sidebar-actions.js';
import { initSearch } from './search.js';

function initApp() {
  initSidebar();
  initSidebarActions();
  initSearch();
  initConversations();
  initSimulator();
  initTerminal();
  initAntigravity();
  initBrowser();
  initMaestro();
  initTasks();

  showNotepadView();
  loadFolders();
  initAppTerminalTabs();
  loadDockerContainers();
  updateStatus();
}

// Start auth flow, which will call initApp and connectWS on success
document.addEventListener('DOMContentLoaded', () => {
  initAuth(() => {
    initApp();
    connectWS();
  });
});
