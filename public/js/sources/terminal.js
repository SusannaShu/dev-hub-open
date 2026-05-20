import { API, $ } from '../utils.js';
import { state } from '../state.js';

let term = null;
let fitAddon = null;

export function renderTermLine(m) { 
  if (term) {
    term.write(m.text);
  }
}

export function initTerminal() {
  if (window.Terminal && !term) {
    term = new window.Terminal({
      theme: { 
        background: '#F5F5F5',
        foreground: '#1a1a1a',
        cursor: '#1a1a1a',
        selectionBackground: 'rgba(0, 0, 0, 0.1)',
        black: '#000000',
        white: '#ffffff'
      },
      allowTransparency: false,
      fontFamily: 'var(--mono), monospace',
      fontSize: 12,
      cursorBlink: true,
      scrollback: 5000
    });
    if (window.FitAddon) {
      fitAddon = new window.FitAddon.FitAddon();
      term.loadAddon(fitAddon);
    }
    
    const container = $('#xterm-container');
    if (container) {
      term.open(container);
      if (fitAddon) fitAddon.fit();
      
      window.addEventListener('resize', () => {
        if (fitAddon) fitAddon.fit();
      });

      term.onResize(size => {
        if (!state.ws || state.ws.readyState !== 1 || !state.activeTermLabel) return;
        state.ws.send(JSON.stringify({ action: 'terminal-resize', label: state.activeTermLabel, cols: size.cols, rows: size.rows }));
      });

      term.onData(data => {
        if (!state.ws || state.ws.readyState !== 1 || !state.activeTermLabel) return;
        state.ws.send(JSON.stringify({ action: 'terminal-input', label: state.activeTermLabel, text: data }));
      });
      
      container.addEventListener('click', () => term.focus());
    }
  }

  $('#term-send-btn')?.addEventListener('click', () => {
    const inp = $('#term-text-input');
    if (!inp.value || !state.ws || state.ws.readyState !== 1 || !state.activeTermLabel) return;
    state.ws.send(JSON.stringify({ action: 'terminal-input', label: state.activeTermLabel, text: inp.value + '\n' }));
    inp.value = '';
    if (term) term.focus();
  });
  $('#term-text-input')?.addEventListener('keydown', e => { if (e.key === 'Enter') $('#term-send-btn')?.click(); });
}

export function fitTerminal() {
  if (fitAddon) {
    fitAddon.fit();
    if (term && term.cols && state.ws?.readyState === 1 && state.activeTermLabel) {
      state.ws.send(JSON.stringify({ action: 'terminal-resize', label: state.activeTermLabel, cols: term.cols, rows: term.rows }));
    }
  }
}

export async function initAppTerminalTabs() {
  try {
    const r = await fetch(`${API}/api/terminal/streams`, { credentials: 'include' });
    if (r.ok) {
      const streams = await r.json();
      const tabs = $('#terminal-tabs');
      tabs.innerHTML = '';
      for (const s of streams) {
        const tab = document.createElement('button');
        tab.className = 'term-tab'; tab.textContent = s.label;
        tab.dataset.label = s.label;
        if (s.meta && s.meta.running) {
          const dot = document.createElement('span');
          dot.style.color = '#10B981';
          dot.style.marginLeft = '4px';
          dot.style.fontSize = '0.8em';
          dot.textContent = '●';
          tab.appendChild(dot);
        }
        tab.addEventListener('click', () => {
          state.activeTermLabel = s.label;
          document.querySelectorAll('.term-tab').forEach(t => t.classList.toggle('active', t.dataset.label === s.label));
          if (term) term.clear();
          if (state.ws?.readyState === 1) {
            state.ws.send(JSON.stringify({ action: 'subscribe-terminal', label: s.label }));
            if (term && term.cols) {
              state.ws.send(JSON.stringify({ action: 'terminal-resize', label: s.label, cols: term.cols, rows: term.rows }));
            }
          }
        });
        tabs.appendChild(tab);
      }
      
      if (streams.length > 0 && !streams.find(s => s.label === state.activeTermLabel)) {
        state.activeTermLabel = streams[0].label;
      }
      if (state.activeTermLabel) {
        document.querySelectorAll('.term-tab').forEach(t => {
          if (t.dataset.label === state.activeTermLabel) t.classList.add('active');
        });
        if (state.ws?.readyState === 1) {
          state.ws.send(JSON.stringify({ action: 'subscribe-terminal', label: state.activeTermLabel }));
          if (term && term.cols) {
            state.ws.send(JSON.stringify({ action: 'terminal-resize', label: state.activeTermLabel, cols: term.cols, rows: term.rows }));
          }
        }
      }
      
      const addBtn = document.createElement('button');
      addBtn.className = 'term-tab add-btn';
      addBtn.textContent = '+';
      addBtn.title = 'New shell';
      addBtn.style.padding = '4px 12px';
      addBtn.addEventListener('click', () => {
        const overlay = $('#modal-overlay');
        const input = $('#modal-input');
        const cancelBtn = $('#modal-cancel');
        const confirmBtn = $('#modal-confirm');

        if (!overlay || !input) return;

        const cleanup = () => {
          cancelBtn.removeEventListener('click', close);
          confirmBtn.removeEventListener('click', submit);
          input.removeEventListener('keydown', onKeyDown);
        };

        const close = () => {
          overlay.style.display = 'none';
          input.value = '';
          cleanup();
        };

        const submit = async () => {
          const label = input.value.trim() || 'shell';
          close();
          try {
            const res = await fetch(`${API}/api/terminal/smart-start`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ label }),
              credentials: 'include'
            });
            if (res.ok) {
              state.activeTermLabel = label;
              initAppTerminalTabs();
            }
          } catch (e) { console.error(e); }
        };

        const onKeyDown = (e) => {
          if (e.key === 'Enter') submit();
          if (e.key === 'Escape') close();
        };

        cancelBtn.addEventListener('click', close);
        confirmBtn.addEventListener('click', submit);
        input.addEventListener('keydown', onKeyDown);

        overlay.style.display = 'flex';
        input.focus();
      });
      tabs.appendChild(addBtn);
    }
  } catch {}
}
