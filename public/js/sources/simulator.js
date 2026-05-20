import { state } from '../state.js';
import { $ } from '../utils.js';

/**
 * Calculate tap percentage coordinates from a client position on the canvas.
 * Accounts for aspect ratio letterboxing so coordinates map to the actual
 * rendered image area rather than the CSS box.
 */
function getTapCoords(simCanvas, clientX, clientY) {
  const r = simCanvas.getBoundingClientRect();
  const imageAspect = simCanvas.width / simCanvas.height;
  const boxAspect = r.width / r.height;
  let renderW = r.width, renderH = r.height, offsetX = 0, offsetY = 0;

  if (imageAspect > boxAspect) {
    renderH = r.width / imageAspect;
    offsetY = (r.height - renderH) / 2;
  } else {
    renderW = r.height * imageAspect;
    offsetX = (r.width - renderW) / 2;
  }

  const imgX = clientX - r.left - offsetX;
  const imgY = clientY - r.top - offsetY;

  // Outside the rendered image area (letterbox margin)
  if (imgX < 0 || imgX > renderW || imgY < 0 || imgY > renderH) return null;

  return { x: imgX / renderW, y: imgY / renderH };
}

/** Send tap coordinates over the WebSocket. */
function sendTap(coords) {
  if (!coords || !state.ws || state.ws.readyState !== 1) return;
  state.ws.send(JSON.stringify({ action: 'simulator-tap', x: coords.x, y: coords.y }));
}

export function initSimulator() {
  const simCanvas = $('#sim-canvas');

  // Toggle tap mode and update canvas touch-action so the browser does not
  // intercept touches for scrolling / zooming while tap mode is active.
  $('#sim-tap-mode')?.addEventListener('click', () => {
    state.tapMode = !state.tapMode;
    $('#sim-tap-mode').classList.toggle('active', state.tapMode);
    if (simCanvas) {
      simCanvas.style.touchAction = state.tapMode ? 'none' : '';
    }
  });

  // Desktop: standard click handler
  simCanvas?.addEventListener('click', (e) => {
    if (!state.tapMode) return;
    sendTap(getTapCoords(simCanvas, e.clientX, e.clientY));
  });

  // Mobile: explicit touch handling -- 'click' on canvas is unreliable in
  // WebViews and can be swallowed by scroll/zoom gestures.
  simCanvas?.addEventListener('touchstart', (e) => {
    if (!state.tapMode) return;
    // Prevent the browser from turning this into a scroll or delayed click
    e.preventDefault();
  }, { passive: false });

  simCanvas?.addEventListener('touchend', (e) => {
    if (!state.tapMode) return;
    e.preventDefault();
    const touch = e.changedTouches[0];
    if (!touch) return;
    sendTap(getTapCoords(simCanvas, touch.clientX, touch.clientY));
  }, { passive: false });

  $('#sim-type-btn')?.addEventListener('click', () => {
    const inp = $('#sim-text-input');
    if (!inp.value.trim() || !state.ws || state.ws.readyState !== 1) return;
    state.ws.send(JSON.stringify({ action: 'simulator-type', text: inp.value }));
    inp.value = '';
  });
  $('#sim-text-input')?.addEventListener('keydown', e => { if (e.key === 'Enter') $('#sim-type-btn')?.click(); });
  $('#sim-enter-btn')?.addEventListener('click', () => {
    if (!state.ws || state.ws.readyState !== 1) return;
    state.ws.send(JSON.stringify({ action: 'simulator-key', key: 'enter' }));
  });

  setInterval(() => { 
    const d = $('#sim-fps-display'); 
    if (d) { d.textContent = `${state.simFrameCount} FPS`; state.simFrameCount = 0; } 
  }, 1000);
}

export function renderSimFrame(buf) {
  const simCanvas = $('#sim-canvas'), simCtx = simCanvas?.getContext('2d');
  if (!simCanvas) return;
  const blob = new Blob([buf], { type: 'image/jpeg' }), url = URL.createObjectURL(blob), img = new Image();
  img.onload = () => {
    if (simCanvas.width !== img.width || simCanvas.height !== img.height) {
      simCanvas.width = img.width; 
      simCanvas.height = img.height;
    }
    simCtx.drawImage(img, 0, 0);
    URL.revokeObjectURL(url);
    const empty = $('#sim-empty'); if (empty) empty.style.display = 'none';
    state.simFrameCount++;
  };
  img.src = url;
}
