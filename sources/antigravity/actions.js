export function applyActionsMixin(BaseClass) {
  Object.assign(BaseClass.prototype, {
    async sendMessage(text) {
      try {
        const inputSelector = await this._findSelector('chatInput');
        if (!inputSelector) {
          console.error('[Antigravity] Chat input not found');
          return false;
        }

        const sendSelector = await this._findSelector('sendButton');

        // Determine if the input is a Lexical contenteditable or a standard textarea/input
        const isLexical = await this.evaluate(`
          (() => {
            const el = document.querySelector('${inputSelector}');
            return el && el.hasAttribute('data-lexical-editor');
          })()
        `);

        let typeResult;
        if (isLexical) {
          typeResult = await this._typeLexical(inputSelector, text);
        } else {
          typeResult = await this._typeStandard(inputSelector, text);
        }

        if (!typeResult) {
          console.error('[Antigravity] Type failed');
          return false;
        }

        await this._wait(300);

        // Click send button or press Enter
        if (sendSelector) {
          const clicked = await this.evaluate(`
            (() => {
              const btn = document.querySelector('${sendSelector}');
              if (btn && !btn.disabled) { btn.click(); return 'clicked'; }
              return 'no-btn-or-disabled';
            })()
          `);
          if (clicked === 'no-btn-or-disabled') {
            // Fallback: press Enter
            await this._pressEnter();
          }
        } else {
          await this._pressEnter();
        }
        return true;
      } catch (err) {
        console.error('[Antigravity] Send message failed:', err.message);
        return false;
      }
    },

    /**
     * Type into a Lexical contenteditable editor.
     * Lexical editors don't respond to value assignment -- they need
     * actual input events or clipboard paste to register content.
     */
    async _typeLexical(selector, text) {
      // Focus the editor
      await this.evaluate(`document.querySelector('${selector}')?.focus()`);
      await this._wait(100);

      // Clear existing content
      await this.evaluate(`
        (() => {
          const el = document.querySelector('${selector}');
          if (!el) return;
          // Select all and delete
          const sel = window.getSelection();
          sel.selectAllChildren(el);
          if (!sel.isCollapsed) {
            document.execCommand('delete');
          }
        })()
      `);
      await this._wait(50);

      // Insert text via execCommand (works with Lexical)
      const result = await this.evaluate(`
        (() => {
          const el = document.querySelector('${selector}');
          if (!el) return 'not-found';
          el.focus();
          document.execCommand('insertText', false, ${JSON.stringify(text)});
          return 'typed';
        })()
      `);

      if (result !== 'typed') {
        // Fallback: use clipboard paste approach
        const fallback = await this.evaluate(`
          (() => {
            const el = document.querySelector('${selector}');
            if (!el) return 'not-found';
            el.focus();
            el.textContent = ${JSON.stringify(text)};
            el.dispatchEvent(new InputEvent('input', { bubbles: true, data: ${JSON.stringify(text)} }));
            return 'fallback-typed';
          })()
        `);
        return fallback === 'fallback-typed';
      }

      return true;
    },

    /**
     * Type into a standard textarea or input element.
     */
    async _typeStandard(selector, text) {
      const result = await this.evaluate(`
        (() => {
          const input = document.querySelector('${selector}');
          if (!input) return 'input not found';

          input.focus();
          const isTextarea = input.tagName === 'TEXTAREA' || input.tagName === 'INPUT';

          if (isTextarea) {
            const nativeSetter = Object.getOwnPropertyDescriptor(
              window.HTMLTextAreaElement.prototype, 'value'
            )?.set || Object.getOwnPropertyDescriptor(
              window.HTMLInputElement.prototype, 'value'
            )?.set;
            if (nativeSetter) {
              nativeSetter.call(input, ${JSON.stringify(text)});
            } else {
              input.value = ${JSON.stringify(text)};
            }
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
          } else {
            input.innerText = ${JSON.stringify(text)};
            input.dispatchEvent(new InputEvent('input', { bubbles: true, data: ${JSON.stringify(text)} }));
          }
          return 'typed';
        })()
      `);
      return result === 'typed';
    },

    /**
     * Create a new chat session.
     * Antigravity uses keyboard shortcut Cmd+Shift+L to create a new chat.
     * Falls back to DOM button search if the shortcut approach fails.
     */
    async newChat() {
      try {
        // First approach: Try to find the "New Conversation" or "New Chat" button by text.
        // This works perfectly in the full-screen Manager/Launchpad windows.
        const clicked = await this._findByText(['new conversation', 'new chat', 'clear']);
        if (clicked) {
          await this._wait(1500);
          return true;
        }

        // Secondary approach: use Cmd+Shift+L keyboard shortcut
        // This is how Antigravity triggers new chat in the main workbench (sidebar)
        const shortcutWorked = await this._sendNewChatShortcut();
        if (shortcutWorked) {
          await this._wait(1500);
          return true;
        }

        // Fallback: try finding a button
        const selector = await this._findSelector('newChatButton');
        if (selector) {
          await this.evaluate(`document.querySelector('${selector}')?.click()`);
          await this._wait(1500);
          return true;
        }


        console.warn('[Antigravity] New chat: all methods failed');
        return false;
      } catch (err) {
        console.error('[Antigravity] New chat failed:', err.message);
        return false;
      }
    },

    /**
     * Send the Cmd+Shift+L keyboard shortcut via CDP to trigger new chat.
     * Returns true if the shortcut resulted in a fresh chat state.
     */
    async _sendNewChatShortcut() {
      try {
        // Check state before
        const hadCancel = await this.evaluate(
          `!!document.querySelector('button[aria-label="Cancel"]')`
        );
        const hadContent = await this.evaluate(`
          (() => {
            const input = document.querySelector('[aria-label="Message input"]');
            return input && input.textContent.trim().length > 0;
          })()
        `);

        // Send Cmd+Shift+L (modifier 9 = Meta(8) + Shift(1))
        await this.sendCommand('Input.dispatchKeyEvent', {
          type: 'keyDown',
          key: 'l',
          code: 'KeyL',
          modifiers: 9,
          windowsVirtualKeyCode: 76,
          nativeVirtualKeyCode: 76,
        });
        await this.sendCommand('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: 'l',
          code: 'KeyL',
          modifiers: 9,
          windowsVirtualKeyCode: 76,
          nativeVirtualKeyCode: 76,
        });

        await this._wait(1000);

        // Verify we got a fresh chat (Cancel gone, input empty)
        const hasCancel = await this.evaluate(
          `!!document.querySelector('button[aria-label="Cancel"]')`
        );
        const hasInput = await this.evaluate(
          `!!document.querySelector('[aria-label="Message input"]')`
        );

        if (!hasCancel && hasInput) {
          console.log('[Antigravity] New chat created via Cmd+Shift+L');
          return true;
        }

        // If we were in a generating state and cancel is still there,
        // the shortcut might not have worked
        if (hasCancel && hadCancel) {
          console.warn('[Antigravity] Cmd+Shift+L did not clear active generation');
          return false;
        }

        return hasInput;
      } catch (err) {
        console.error('[Antigravity] Keyboard shortcut failed:', err.message);
        return false;
      }
    },

    /**
     * Finds and clicks an element containing any of the given text strings.
     * Searches bottom-up to click the closest interactive element.
     */
    async _findByText(texts) {
      try {
        const textArray = JSON.stringify(texts.map(t => t.toLowerCase()));
        const clicked = await this.evaluate(`
          (() => {
            const targets = ${textArray};
            const allEls = Array.from(document.querySelectorAll('*'));
            const matches = allEls.filter(el => {
              if (el.children.length > 0) return false;
              const text = el.textContent?.toLowerCase().trim() || '';
              return targets.some(t => text === t || text.includes(t));
            });
            
            if (matches.length > 0) {
              // Try the first match
              let btn = matches[0];
              // Walk up to find a clickable container (div with role=button, button, a)
              while (btn && btn.getAttribute('role') !== 'button' && btn.tagName !== 'BUTTON' && btn.tagName !== 'A') {
                if (btn === document.body) break;
                btn = btn.parentElement;
              }
              if (btn && btn !== document.body) {
                btn.click();
                return true;
              }
              // If no explicit button parent, just click the element itself
              matches[0].click();
              return true;
            }
            return false;
          })()
        `);
        return clicked;
      } catch (e) {
        return false;
      }
    },

    async _pressEnter() {
      await this.sendCommand('Input.dispatchKeyEvent', {
        type: 'keyDown', key: 'Enter', code: 'Enter',
        windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13,
      });
      await this.sendCommand('Input.dispatchKeyEvent', {
        type: 'keyUp', key: 'Enter', code: 'Enter',
        windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13,
      });
    },

    async selectModel(modelName) {
      try {
        const lower = modelName.toLowerCase();
        const dropdownSelector = await this._findSelector('modelSelector');
        
        if (dropdownSelector) {
          await this.evaluate(`document.querySelector('${dropdownSelector}')?.click()`);
          await this._wait(500);
        }

        const result = await this.evaluate(`
          (() => {
            const target = ${JSON.stringify(lower)};
            const els = Array.from(document.querySelectorAll(
              'li, option, button, [role="option"], [role="menuitem"], [class*="option"], [class*="item"]'
            ));
            const match = els.find(el => el.textContent.toLowerCase().includes(target));
            if (match) { match.click(); return 'selected'; }
            return 'not found';
          })()
        `);

        if (result === 'not found') {
          console.warn(`[Antigravity] Model "${modelName}" not found in options`);
          return false;
        }

        return true;
      } catch (err) {
        console.error('[Antigravity] Select model failed:', err.message);
        return false;
      }
    },

    async typeText(text) {
      try {
        for (const char of text) {
          await this.sendCommand('Input.dispatchKeyEvent', {
            type: 'keyDown', text: char, key: char, code: `Key${char.toUpperCase()}`,
          });
          await this.sendCommand('Input.dispatchKeyEvent', {
            type: 'keyUp', key: char, code: `Key${char.toUpperCase()}`,
          });
        }
        return true;
      } catch (err) {
        console.error('[Antigravity] typeText failed:', err.message);
        return false;
      }
    },

    async waitForReady(timeoutMs = 10_000) {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const selector = await this._findSelector('chatInput');
        if (selector) {
          const ready = await this.evaluate(`
            (() => {
              const el = document.querySelector('${selector}');
              if (!el) return false;
              // For contenteditable, check that it exists and is visible
              if (el.contentEditable === 'true') {
                return el.offsetParent !== null;
              }
              // For textarea/input
              return !el.disabled && el.offsetParent !== null;
            })()
          `);
          if (ready) return true;
        }
        await this._wait(500);
      }
      return false;
    },

    async selectWorkspace(workspaceName) {
      try {
        const clicked = await this._findByText([workspaceName]);
        if (clicked) {
          await this._wait(500);
          return true;
        }
        console.warn(`[Antigravity] Workspace "${workspaceName}" not found`);
        return false;
      } catch (err) {
        console.error('[Antigravity] Select workspace failed:', err.message);
        return false;
      }
    },

    async executePrompt(model, prompt, workspace = 'GitHub') {
      if (workspace) {
        await this.selectWorkspace(workspace);
      }
      
      const chatCreated = await this.newChat();
      if (!chatCreated) throw new Error('Failed to create new chat');

      const ready = await this.waitForReady();
      if (!ready) throw new Error('Chat input not ready after new chat');

      if (model) {
        await this.selectModel(model);
        await this._wait(800);
      }

      const sent = await this.sendMessage(prompt);
      if (!sent) throw new Error('Failed to send message');
      console.log('[Antigravity] Prompt sent, waiting for completion...');

      const snapshot = await this.waitForIdle();
      const convId = await this.getConversationId();

      return { convId, snapshot };
    },

    async checkQuota(modelName) {
      try {
        console.log(`[Antigravity] Checking quota for ${modelName}...`);
        
        // Send Cmd+, to open settings
        await this.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key: ',', modifiers: 8 });
        await this.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: ',', modifiers: 8 });
        
        await this._wait(2500); // Give Settings time to open
        
        // Find Settings target
        const res = await fetch(`http://127.0.0.1:${this.cdpPort || 9000}/json/list`);
        const targets = await res.json();
        const settingsTarget = targets.find(t => t.title === 'Settings');
        
        if (!settingsTarget) {
          console.warn('[Antigravity] Settings target not found');
          return { hasQuota: true, refreshText: null };
        }
        
        const { AntigravityClient } = await import('./client.js');
        const sc = new AntigravityClient({ cdpPort: this.cdpPort || 9000 });
        sc.discoverTarget = async () => settingsTarget.webSocketDebuggerUrl;
        const connected = await sc.connect();
        
        if (!connected) return { hasQuota: true, refreshText: null };
        
        await sc._findByText(['models']);
        await this._wait(1000);
        
        const quotas = await sc.evaluate(`
          (() => {
            const texts = [];
            document.querySelectorAll('*').forEach(el => {
              if (el.children.length === 0 && el.textContent.includes('Refreshes in')) {
                 texts.push(el.parentElement.innerText);
              }
            });
            return texts;
          })()
        `);
        
        sc.disconnect();
        
        if (!quotas) return { hasQuota: true, refreshText: null };
        
        const lowerModel = modelName.toLowerCase();
        const match = quotas.find(q => {
          const parts = q.split('\\n');
          if (parts.length === 0) return false;
          const name = parts[0].toLowerCase().replace(/\\s*\\([^)]+\\)/, '').trim();
          const cleanModel = lowerModel.replace(/\\s*\\([^)]+\\)/, '').trim();
          return name === cleanModel || name.includes(cleanModel) || cleanModel.includes(name);
        });
        
        if (match) {
           const lines = match.split('\\n');
           if (lines.length > 1) {
             console.log(`[Antigravity] Found quota for ${modelName}: ${lines[1]}`);
             return { hasQuota: false, refreshText: lines[1] };
           }
        }
        
        return { hasQuota: true, refreshText: null };
      } catch (err) {
        console.error('[Antigravity] Quota check failed:', err.message);
        return { hasQuota: true, refreshText: null };
      }
    }
  });
}
