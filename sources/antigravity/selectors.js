// Multiple fallback selectors for each UI element.
// Ordered by specificity -- first match wins and gets cached.
//
// Antigravity is a VS Code-based Electron app. Its chat UI uses
// Tailwind-styled components rendered directly in the main window
// (no webview or shadow DOM). Key differences from typical web UIs:
//   - Chat input is a Lexical contenteditable div, not a textarea
//   - New chat is triggered via keyboard shortcut (Cmd+Shift+L), not a button
//   - Send button uses data-testid="send-button"
//   - Model selector uses aria-label pattern "Select model, current: ..."

export const SELECTORS = {
  chatInput: [
    'div[aria-label="Message input"][contenteditable="true"]',
    'div[contenteditable="true"][data-lexical-editor="true"]',
    'textarea[placeholder*="message" i]',
    'textarea[placeholder*="Ask" i]',
    'div[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"]',
    'textarea',
  ],
  sendButton: [
    'button[data-testid="send-button"]',
    'button[aria-label="Send message"]',
    'button[aria-label*="send" i]',
    'button[aria-label*="Send"]',
    'button[data-testid*="send"]',
    'button[class*="submit"]',
    'button[type="submit"]',
  ],
  newChatButton: [
    // Antigravity has no visible "New Chat" button in the DOM.
    // The newChat() method uses a keyboard shortcut instead.
    // These selectors are kept as fallbacks for future UI changes.
    'button[aria-label*="New chat" i]',
    'button[aria-label*="new conversation" i]',
    'a[aria-label*="New chat" i]',
    'div[aria-label*="New chat" i]',
    'button[data-testid*="new-chat"]',
    '.new-chat-button',
    '[data-test-id="new-chat-button"]',
  ],
  modelSelector: [
    'button[aria-label^="Select model, current:"]',
    'button[class*="model"]',
    'button[aria-label*="model" i]',
    'select[class*="model"]',
    '[data-testid*="model"]',
    'button[class*="selector"]',
  ],
  stopButton: [
    'button[aria-label="Cancel"]',
    'button[aria-label*="stop" i]',
    'button[aria-label*="Stop"]',
    '[class*="stop-generating"]',
    'button[class*="cancel-generation"]',
    'button[data-testid*="stop"]',
  ],
};
