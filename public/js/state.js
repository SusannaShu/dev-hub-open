export const state = {
  ws: null,
  activeConvId: null,
  activeTab: 'chat',
  activeSourceTab: 'simulator',
  activeInlineSource: null,
  tapMode: false,
  simFrameCount: 0,
  activeTermLabel: null,
  activeDockerCid: null,
  currentTunnelUrl: null,
  lastGenerating: false,
  maestroRunning: false,
  // Folder management
  folderMap: {},           // convId -> "FolderName / SubfolderName"
  folderData: [],          // raw folder data from API
  // Sidebar selection mode
  selectionMode: false,
  selectedConvIds: new Set(),
  // Context menu target
  contextTarget: null,     // { type: 'conv'|'folder'|'subfolder', id: '...' }
};
