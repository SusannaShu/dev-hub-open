/**
 * Conversations API -- Title extraction, transcript parsing, artifact listing.
 * Reads from Antigravity's brain directory to provide conversation data.
 */
import { readFileSync, readdirSync, statSync, existsSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const HOME = process.env.HOME || '';
const AG_BASE = join(HOME, '.gemini', 'antigravity');
const BRAIN_DIR = join(AG_BASE, 'brain');
const CONVERSATIONS_DIR = join(AG_BASE, 'conversations');

const CONFIG_PATH = join(dirname(fileURLToPath(import.meta.url)), '../folders/config.json');

export class ConversationsAPI {
  constructor() {
    this.titleCache = this.loadConfigTitles();
  }

  loadConfigTitles() {
    try {
      const config = JSON.parse(readFileSync(CONFIG_PATH, 'utf-8'));
      return config.titles || {};
    } catch {
      return {};
    }
  }

  saveConfigTitle(id, title) {
    try {
      const config = JSON.parse(readFileSync(CONFIG_PATH, 'utf-8'));
      if (!config.titles) config.titles = {};
      config.titles[id] = title;
      writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
      this.titleCache[id] = title;
    } catch {}
  }

  /**
   * Extract a title from a conversation's overview.txt.
   * Strategy: look for the first model response content, extract first line.
   */
  extractTitle(convId) {
    if (this.titleCache[convId]) return this.titleCache[convId];

    const overviewPath = join(BRAIN_DIR, convId, '.system_generated', 'logs', 'overview.txt');
    if (!existsSync(overviewPath)) {
      return this._titleFromFirstMessage(convId, overviewPath);
    }

    try {
      const content = readFileSync(overviewPath, 'utf-8');
      const lines = content.split('\n').filter(l => l.trim());

      // Look for the first model response with substantive content
      for (const line of lines) {
        try {
          const entry = JSON.parse(line);
          if (entry.source === 'MODEL' && entry.content && entry.content.length > 10) {
            // Clean the content -- remove markdown, extract first sentence
            let title = entry.content
              .replace(/[#*_`]/g, '')
              .replace(/\n/g, ' ')
              .trim()
              .split(/[.!?\n]/)[0]
              .trim();

            if (title.length > 60) title = title.substring(0, 57) + '...';
            if (title.length > 5) {
              this.titleCache[convId] = title;
              return title;
            }
          }
        } catch { /* skip malformed line */ }
      }

      // Fallback: extract from first user message
      return this._titleFromFirstMessage(convId, overviewPath);
    } catch {
      return 'Untitled Conversation';
    }
  }

  _titleFromFirstMessage(convId, overviewPath) {
    try {
      if (!existsSync(overviewPath)) return 'Untitled Conversation';
      const firstLine = readFileSync(overviewPath, 'utf-8').split('\n')[0];
      const entry = JSON.parse(firstLine);
      let text = (entry.content || '')
        .replace(/<[^>]+>/g, '')
        .replace(/\\n/g, ' ')
        .trim();
      if (text.length > 60) text = text.substring(0, 57) + '...';
      this.titleCache[convId] = text || 'Untitled Conversation';
      return this.titleCache[convId];
    } catch {
      return 'Untitled Conversation';
    }
  }

  /**
   * List all conversations with titles, dates, and sizes.
   */
  listAll() {
    try {
      const pbFiles = readdirSync(CONVERSATIONS_DIR)
        .filter(f => f.endsWith('.pb'));

      return pbFiles.map(f => {
        const id = f.replace('.pb', '');
        const stat = statSync(join(CONVERSATIONS_DIR, f));
        const hasBrain = existsSync(join(BRAIN_DIR, id));
        const title = this.extractTitle(id);

        return {
          id,
          title,
          sizeKB: Math.round(stat.size / 1024),
          lastModified: stat.mtime.toISOString(),
          hasBrain,
        };
      }).sort((a, b) => new Date(b.lastModified) - new Date(a.lastModified));
    } catch {
      return [];
    }
  }

  /**
   * Get full conversation transcript from overview.txt.
   * Returns parsed message entries.
   */
  getTranscript(convId) {
    const overviewPath = join(BRAIN_DIR, convId, '.system_generated', 'logs', 'overview.txt');
    if (!existsSync(overviewPath)) {
      return { id: convId, title: this.extractTitle(convId), messages: [], error: 'No transcript available' };
    }

    try {
      const content = readFileSync(overviewPath, 'utf-8');
      const lines = content.split('\n').filter(l => l.trim());
      const messages = [];

      for (const line of lines) {
        try {
          const entry = JSON.parse(line);
          const msg = {
            stepIndex: entry.step_index,
            source: entry.source,       // USER_EXPLICIT or MODEL
            type: entry.type,           // USER_INPUT or PLANNER_RESPONSE
            status: entry.status,
            createdAt: entry.created_at,
          };

          if (entry.content) {
            // Clean user content: strip XML wrapper tags
            let text = entry.content;
            text = text.replace(/<USER_REQUEST>\n?/g, '');
            text = text.replace(/<\/USER_REQUEST>/g, '');
            text = text.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, '');
            text = text.replace(/<truncated \d+ bytes>/g, '[truncated]');
            text = text.replace(/\\n/g, '\n');
            msg.content = text.trim();
          }

          if (entry.tool_calls && entry.tool_calls.length > 0) {
            msg.toolCalls = entry.tool_calls.map(tc => ({
              name: tc.name,
              summary: tc.args?.toolSummary?.replace(/"/g, '') || tc.name,
            }));
          }

          // Only include messages with content or tool calls
          if (msg.content || msg.toolCalls) {
            messages.push(msg);
          }
        } catch { /* skip malformed line */ }
      }

      return {
        id: convId,
        title: this.extractTitle(convId),
        messages,
      };
    } catch (err) {
      return { id: convId, title: this.extractTitle(convId), messages: [], error: err.message };
    }
  }

  /**
   * List artifacts for a conversation (implementation plans, walkthroughs, etc.)
   */
  listArtifacts(convId) {
    const brainDir = join(BRAIN_DIR, convId);
    if (!existsSync(brainDir)) return [];

    try {
      const files = readdirSync(brainDir);
      const artifacts = [];

      for (const f of files) {
        // Only include readable artifacts, skip system files and metadata
        if (f.startsWith('.') || f.endsWith('.metadata.json') || f.endsWith('.resolved')
            || f.endsWith('.resolved.0') || f.endsWith('.resolved.1') || f.endsWith('.resolved.2')
            || f.endsWith('.png') || f.endsWith('.webp') || f.endsWith('.jpg')) {
          continue;
        }

        const fullPath = join(brainDir, f);
        const stat = statSync(fullPath);
        if (stat.isDirectory()) continue;

        artifacts.push({
          filename: f,
          sizeKB: Math.round(stat.size / 1024),
          lastModified: stat.mtime.toISOString(),
          type: this._classifyArtifact(f),
        });
      }

      return artifacts.sort((a, b) => {
        // Sort: plans first, then tasks, then walkthroughs, then others
        const order = { plan: 0, task: 1, walkthrough: 2, other: 3 };
        return (order[a.type] || 3) - (order[b.type] || 3);
      });
    } catch {
      return [];
    }
  }

  _classifyArtifact(filename) {
    if (filename.includes('implementation_plan')) return 'plan';
    if (filename.includes('task')) return 'task';
    if (filename.includes('walkthrough')) return 'walkthrough';
    return 'other';
  }

  /**
   * Get artifact content.
   */
  getArtifact(convId, filename) {
    // Security: prevent directory traversal
    if (filename.includes('..') || filename.includes('/')) return null;

    const filePath = join(BRAIN_DIR, convId, filename);
    if (!existsSync(filePath)) return null;

    try {
      return readFileSync(filePath, 'utf-8');
    } catch {
      return null;
    }
  }

  /**
   * Register Express routes.
   */
  registerRoutes(app) {
    app.get('/api/conversations', (req, res) => {
      res.json(this.listAll());
    });

    app.get('/api/conversations/:id', (req, res) => {
      const transcript = this.getTranscript(req.params.id);
      res.json(transcript);
    });

    app.get('/api/conversations/:id/artifacts', (req, res) => {
      const artifacts = this.listArtifacts(req.params.id);
      res.json(artifacts);
    });

    app.get('/api/conversations/:id/artifacts/:filename', (req, res) => {
      const content = this.getArtifact(req.params.id, req.params.filename);
      if (content === null) {
        return res.status(404).json({ error: 'Artifact not found' });
      }
      res.type('text/plain').send(content);
    });

    app.put('/api/conversations/:id/title', (req, res) => {
      const { title } = req.body;
      if (!title) return res.status(400).json({ error: 'title required' });
      this.saveConfigTitle(req.params.id, title);
      res.json({ ok: true });
    });
  }
}
