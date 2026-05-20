/**
 * Note Parser -- splits raw notes into atomic, actionable items.
 *
 * Input:  free-form text (pasted from Apple Notes, typed in Dev Hub, etc.)
 * Output: array of structured NoteItem objects, each classified as
 *         bug | feature | improvement | question
 *
 * Parsing strategy:
 *   1. Split on clear delimiters (double newlines, bullet points, numbered lists)
 *   2. Merge fragments that are continuations of the same thought
 *   3. Classify each item using AI (via Antigravity CDP or local heuristics)
 *   4. Extract project hints from keywords
 */

// ── Keyword-to-project mapping ──
const PROJECT_KEYWORDS = {
  'mittens': ['mittens', 'pendant', 'notification', 'alarm', 'sleep', 'nutrition', 'activity', 'pipeline', 'brain', 'VLM', 'on-device', 'local AI', 'timer', 'today tab', 'life dashboard'],
  'sheyou': ['sheyou', 'fashion', 'closet', 'VTO', 'virtual try', 'licensing', 'creative economy', 'CLIP', 'AR art'],
  'susu-map': ['susu map', 'community', 'map', 'local platform', 'free stuff', 'events', 'marketplace', 'mapbox'],
  'infra': ['mock-backend', 'backend', 'heroku', 'railway', 'hosting', 'migration', 'postgres', 'database', 'redis', 'API'],
  'dev-tools': ['dev hub', 'tunnel', 'dashboard', 'simulator', 'CDP', 'remote', 'antigravity', 'agent'],
};

// ── Bug indicator patterns ──
const BUG_PATTERNS = [
  /\bbug\b/i, /\bbroken\b/i, /\bcrash(es|ing|ed)?\b/i, /\bfix\b/i,
  /\bnot working\b/i, /\bdoesn'?t work\b/i, /\berror\b/i, /\bfail(s|ing|ed)?\b/i,
  /\bwrong\b/i, /\bincorrect\b/i, /\bmissing\b/i, /\b404\b/, /\b500\b/,
  /\b429\b/, /\btimeout\b/i, /\bfreeze\b/i, /\bstuck\b/i, /\bglitch\b/i,
];

// ── Feature indicator patterns ──
const FEATURE_PATTERNS = [
  /\bshould\b/i, /\bcould\b/i, /\bwould be nice\b/i, /\bwhat if\b/i,
  /\bimplement\b/i, /\badd\b/i, /\bnew feature\b/i, /\bwant to\b/i,
  /\bthinking\b/i, /\bidea\b/i, /\bmaybe\b/i, /\bproposal\b/i,
  /\bwe need\b/i, /\blet'?s\b/i, /\bwhat do you think\b/i,
];

// ── Question patterns ──
const QUESTION_PATTERNS = [
  /\?$/, /\bhow (do|can|to)\b/i, /\bwhy (does|is|do)\b/i,
  /\bwhat (is|are|does)\b/i, /\bwhere (is|do)\b/i,
];

export class NoteParser {
  constructor(antigravitySource = null) {
    this.antigravity = antigravitySource;
  }

  /**
   * Parse raw text into structured note items.
   * @param {string} rawText - free-form notes
   * @returns {NoteItem[]}
   */
  async parse(rawText) {
    if (!rawText || !rawText.trim()) return [];

    // Step 1: Split into raw segments
    const segments = this._splitIntoSegments(rawText);

    // Step 2: Merge short continuations
    const merged = this._mergeFragments(segments);

    // Step 3: Classify each segment
    const items = [];
    for (const segment of merged) {
      const item = this._classifyLocally(segment);
      items.push(item);
    }

    // Step 4: If Antigravity is available, refine classifications with AI
    if (this.antigravity && this.antigravity.connected) {
      await this._refineWithAI(items);
    }

    return items;
  }

  /**
   * Split text into segments on natural boundaries.
   */
  _splitIntoSegments(text) {
    const segments = [];
    // Normalize line endings
    const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

    // Split on double newlines first (paragraph breaks)
    const paragraphs = normalized.split(/\n{2,}/);

    for (const para of paragraphs) {
      const trimmed = para.trim();
      if (!trimmed) continue;

      // Within a paragraph, check for bullet points or numbered lists
      const lines = trimmed.split('\n');
      let currentBlock = [];

      for (const line of lines) {
        const stripped = line.trim();
        if (!stripped) continue;

        // Is this a new bullet/numbered item?
        const isBullet = /^[-*+]\s/.test(stripped);
        const isNumbered = /^\d+[.)]\s/.test(stripped);

        if ((isBullet || isNumbered) && currentBlock.length > 0) {
          segments.push(currentBlock.join(' '));
          currentBlock = [stripped.replace(/^[-*+\d.)\s]+/, '')];
        } else {
          currentBlock.push(stripped);
        }
      }

      if (currentBlock.length > 0) {
        segments.push(currentBlock.join(' '));
      }
    }

    return segments.filter(s => s.length > 5); // Drop trivial fragments
  }

  /**
   * Merge segments that look like continuations of the same thought.
   * A short segment following a longer one is likely a continuation.
   */
  _mergeFragments(segments) {
    if (segments.length <= 1) return segments;

    const merged = [];
    let buffer = segments[0];

    for (let i = 1; i < segments.length; i++) {
      const current = segments[i];

      // If the current segment starts with a lowercase letter or conjunction,
      // and is short, merge it with the buffer
      const startsLower = /^[a-z]/.test(current);
      const isShort = current.length < 40;
      const startsContinuation = /^(and|but|also|then|so|because|since|like)\b/i.test(current);

      if ((startsLower && isShort) || startsContinuation) {
        buffer += ' ' + current;
      } else {
        merged.push(buffer);
        buffer = current;
      }
    }
    merged.push(buffer);

    return merged;
  }

  /**
   * Classify a segment using local pattern matching.
   */
  _classifyLocally(text) {
    const bugScore = BUG_PATTERNS.reduce((s, p) => s + (p.test(text) ? 1 : 0), 0);
    const featureScore = FEATURE_PATTERNS.reduce((s, p) => s + (p.test(text) ? 1 : 0), 0);
    const questionScore = QUESTION_PATTERNS.reduce((s, p) => s + (p.test(text) ? 1 : 0), 0);

    let type = 'improvement'; // default
    let confidence = 0.5;

    if (bugScore > featureScore && bugScore > questionScore) {
      type = 'bug';
      confidence = Math.min(0.5 + bugScore * 0.15, 0.95);
    } else if (featureScore > bugScore && featureScore > questionScore) {
      type = 'feature';
      confidence = Math.min(0.5 + featureScore * 0.15, 0.95);
    } else if (questionScore > 0) {
      type = 'question';
      confidence = Math.min(0.5 + questionScore * 0.2, 0.9);
    }

    // Detect project from keywords
    const project = this._detectProject(text);
    const priority = type === 'bug' ? 'high' : type === 'feature' ? 'medium' : 'low';

    return {
      id: this._generateId(),
      type,
      confidence,
      description: text.trim(),
      project: project.id,
      projectName: project.name,
      priority,
      suggestedFolder: project.subfolder || null,
      createdAt: new Date().toISOString(),
    };
  }

  /**
   * Detect which project a note segment belongs to.
   */
  _detectProject(text) {
    const lower = text.toLowerCase();
    let bestMatch = { id: null, name: 'Unassigned', subfolder: null };
    let bestScore = 0;

    for (const [projectId, keywords] of Object.entries(PROJECT_KEYWORDS)) {
      let score = 0;
      for (const kw of keywords) {
        if (lower.includes(kw.toLowerCase())) {
          score += kw.length; // Longer keyword matches are more specific
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestMatch = { id: projectId, name: projectId, subfolder: null };
      }
    }

    return bestMatch;
  }

  /**
   * Use Antigravity AI to refine classifications.
   * Sends a batch classification prompt via CDP.
   */
  async _refineWithAI(items) {
    if (items.length === 0) return;

    const itemSummaries = items.map((item, i) =>
      `${i + 1}. "${item.description.slice(0, 200)}"`
    ).join('\n');

    const prompt = `Classify each item as exactly one of: bug, feature, improvement, question.
Also identify which project it belongs to: mittens, sheyou, susu-map, infra, dev-tools, or unknown.

Items:
${itemSummaries}

Return JSON array: [{"index":1,"type":"bug","project":"mittens","priority":"high"}]
priority: high (bugs, urgent), medium (features), low (improvements, questions)`;

    try {
      const result = await this.antigravity.sendCommand('Runtime.evaluate', {
        expression: `
          (() => {
            const input = document.querySelector('textarea[placeholder*="message"]')
              || document.querySelector('textarea');
            if (!input) return 'no-input';

            const nativeSetter = Object.getOwnPropertyDescriptor(
              window.HTMLTextAreaElement.prototype, 'value'
            ).set;
            nativeSetter.call(input, ${JSON.stringify(prompt)});
            input.dispatchEvent(new Event('input', { bubbles: true }));

            setTimeout(() => {
              const sendBtn = document.querySelector('button[aria-label*="send"]')
                || document.querySelector('button[class*="submit"]');
              if (sendBtn) sendBtn.click();
            }, 100);

            return 'sent';
          })()
        `,
        returnByValue: true,
      });

      // Note: AI refinement is fire-and-forget for now.
      // The response will come through the normal CDP snapshot polling.
      // In the future, we can parse the response and update items.
      console.log('[NoteParser] AI refinement request sent');
    } catch (err) {
      console.error('[NoteParser] AI refinement failed:', err.message);
      // Fall back to local classification (already done)
    }
  }

  _generateId() {
    return `note-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
}
