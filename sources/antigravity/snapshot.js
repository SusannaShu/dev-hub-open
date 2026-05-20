export function applySnapshotMixin(BaseClass) {
  Object.assign(BaseClass.prototype, {
    async captureSnapshot() {
      try {
        const raw = await this.evaluate(`
          (() => {
            // Antigravity renders chat in the auxiliary sidebar panel.
            // Look for the chat content area inside it, falling back to generic selectors.
            const chat = document.querySelector('#workbench\\\\.parts\\\\.auxiliarybar .content')
              || document.querySelector('[class*="chat"]')
              || document.querySelector('.conversation-container')
              || document.querySelector('main');
            if (!chat) return JSON.stringify({ error: 'chat container not found' });

            // Model selector uses aria-label="Select model, current: ..."
            const modelBtn = document.querySelector('button[aria-label^="Select model, current:"]');
            const modelText = modelBtn?.textContent?.trim()
              || document.querySelector('[class*="model"]')?.textContent?.trim()
              || 'unknown';

            // Antigravity shows a Cancel button (not Stop) when generating
            const cancelBtn = document.querySelector('button[aria-label="Cancel"]');
            const stopBtn = document.querySelector('button[aria-label*="stop" i]')
              || document.querySelector('[class*="stop-generating"]')
              || document.querySelector('button[data-testid*="stop"]');
            const isGenerating = !!cancelBtn || !!stopBtn;

            return JSON.stringify({
              html: chat.outerHTML.substring(0, 100000),
              title: document.title,
              url: window.location.href,
              model: modelText,
              scrollHeight: chat.scrollHeight,
              scrollTop: chat.scrollTop,
              isGenerating,
            });
          })()
        `);

        if (raw) return JSON.parse(raw);
      } catch (err) {
        if (!err.message?.includes('timeout')) {
          console.error('[Antigravity] Snapshot failed:', err.message);
        }
      }
      return null;
    },

    startPolling(intervalMs = 1000) {
      if (this.pollInterval) return;
      console.log(`[Antigravity] Starting snapshot polling (${intervalMs}ms)`);

      this.pollInterval = setInterval(async () => {
        if (this.clients.size === 0) return;
        const snapshot = await this.captureSnapshot();
        if (!snapshot || snapshot.error) return;

        this.lastSnapshot = snapshot;
        const msg = JSON.stringify({
          type: 'antigravity-snapshot',
          ...snapshot,
          timestamp: Date.now(),
        });

        for (const ws of this.clients) {
          try {
            if (ws.readyState === 1) ws.send(msg);
          } catch { /* client gone */ }
        }
      }, intervalMs);
    },

    stopPolling() {
      if (this.pollInterval) {
        clearInterval(this.pollInterval);
        this.pollInterval = null;
      }
    },

    addClient(ws) {
      this.clients.add(ws);
      if (this.lastSnapshot) {
        ws.send(JSON.stringify({
          type: 'antigravity-snapshot',
          ...this.lastSnapshot,
          timestamp: Date.now(),
        }));
      }
      ws.on('close', () => this.clients.delete(ws));
    },

    async waitForIdle(timeoutMs = 600_000) { // 10 mins
      const startTime = Date.now();
      let wasGenerating = false;
      let settlingStart = null;

      while (Date.now() - startTime < timeoutMs) {
        await this._wait(2000); // IDLE_POLL_MS

        const snapshot = await this.captureSnapshot();
        if (!snapshot) continue;

        if (snapshot.isGenerating) {
          wasGenerating = true;
          settlingStart = null;
        } else if (wasGenerating && !snapshot.isGenerating) {
          if (!settlingStart) {
            settlingStart = Date.now();
          } else if (Date.now() - settlingStart > 5000) { // IDLE_SETTLING_MS
            return snapshot;
          }
        }
      }

      throw new Error(`waitForIdle timed out after ${timeoutMs / 1000}s`);
    },

    async getConversationId() {
      try {
        const convId = await this.evaluate(`
          (() => {
            const url = window.location.href;
            const urlMatch = url.match(/\\/(?:conversation|chat|c)\\/([a-zA-Z0-9_-]+)/);
            if (urlMatch) return urlMatch[1];
            const convEl = document.querySelector('[data-conversation-id]');
            if (convEl) return convEl.dataset.conversationId;
            return document.title || null;
          })()
        `);
        return convId;
      } catch {
        return null;
      }
    }
  });
}
