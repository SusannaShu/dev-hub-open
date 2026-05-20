/**
 * Mittens Notification Bridge -- push notifications from Dev Hub to Mittens.
 *
 * Uses Expo Push API to send notifications directly.
 * Push sessionKey is stored locally in data/push-config.json.
 *
 * Notification types:
 *   task_completed   -- "Fixed: {description} in {project}"
 *   needs_review     -- "Feature proposal ready: {title}"
 *   credits_exhausted -- "Credits ran out. N tasks queued."
 *   git_pushed       -- "Pushed to {repo}"
 *   task_failed      -- "Task failed: {description}"
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', 'data');
const CONFIG_FILE = join(DATA_DIR, 'push-config.json');

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

export class MittensNotify {
  constructor() {
    this._ensureDataDir();
    this.config = this._loadConfig();
  }

  /**
   * Store the Expo push sessionKey (received from Mittens app).
   */
  setSessionKey(sessionKey) {
    this.config.mockSessionKey = sessionKey;
    this._saveConfig();
    console.log('[Notify] Push sessionKey stored');
  }

  /**
   * Get the current push sessionKey.
   */
  getSessionKey() {
    return this.config.mockSessionKey;
  }

  /**
   * Check if notifications are configured.
   */
  isConfigured() {
    return !!this.config.mockSessionKey;
  }

  /**
   * Send a notification to Mittens.
   *
   * @param {string} type - notification type
   * @param {object} data - notification data
   */
  async send(type, data) {
    if (!this.isConfigured()) {
      console.log(`[Notify] No push sessionKey configured, skipping ${type} notification`);
      return false;
    }

    const notification = this._buildNotification(type, data);
    if (!notification) return false;

    try {
      const res = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: this.config.mockSessionKey,
          ...notification,
        }),
      });

      if (res.ok) {
        const result = await res.json();
        console.log(`[Notify] Sent ${type}:`, result.data?.status || 'ok');
        return true;
      } else {
        const err = await res.text();
        console.error(`[Notify] Push failed (${res.status}):`, err);
        return false;
      }
    } catch (err) {
      console.error(`[Notify] Push error:`, err.message);
      return false;
    }
  }

  /**
   * Build notification payload for each type.
   */
  _buildNotification(type, data) {
    switch (type) {
      case 'task_completed':
        return {
          title: 'Dev Hub',
          subtitle: data.project || undefined,
          body: `${data.type === 'bug' ? 'Fixed' : 'Completed'}: ${this._truncate(data.description, 100)}`,
          sound: 'default',
          data: { type: 'dev_task_completed', taskId: data.taskId },
        };

      case 'needs_review':
        return {
          title: 'Dev Hub -- Review Needed',
          subtitle: data.project || undefined,
          body: `Feature proposal ready: ${this._truncate(data.description, 100)}`,
          sound: 'default',
          data: { type: 'dev_needs_review', taskId: data.taskId },
        };

      case 'credits_exhausted':
        return {
          title: 'Dev Hub -- Credits',
          body: `Credits ran out. ${data.queuedCount} task${data.queuedCount !== 1 ? 's' : ''} queued, will auto-resume.`,
          sound: 'default',
          data: { type: 'dev_credits', taskId: data.taskId },
        };

      case 'git_pushed':
        return {
          title: 'Dev Hub',
          body: `Pushed to ${data.project}: ${this._truncate(data.commitMessage, 80)}`,
          data: { type: 'dev_git_push', taskId: data.taskId },
        };

      case 'task_failed':
        return {
          title: 'Dev Hub -- Task Failed',
          subtitle: data.project || undefined,
          body: `${this._truncate(data.description, 60)} -- ${this._truncate(data.error, 40)}`,
          sound: 'default',
          data: { type: 'dev_task_failed', taskId: data.taskId },
        };

      case 'credits_resumed':
        return {
          title: 'Dev Hub',
          body: `Credits available. Resuming ${data.count} queued task${data.count !== 1 ? 's' : ''}.`,
          data: { type: 'dev_credits_resumed' },
        };

      default:
        console.warn(`[Notify] Unknown notification type: ${type}`);
        return null;
    }
  }

  _truncate(text, maxLen) {
    if (!text) return '';
    if (text.length <= maxLen) return text;
    return text.slice(0, maxLen - 3) + '...';
  }

  _ensureDataDir() {
    if (!existsSync(DATA_DIR)) {
      mkdirSync(DATA_DIR, { recursive: true });
    }
  }

  _loadConfig() {
    try {
      if (!existsSync(CONFIG_FILE)) return {};
      return JSON.parse(readFileSync(CONFIG_FILE, 'utf-8'));
    } catch {
      return {};
    }
  }

  _saveConfig() {
    try {
      writeFileSync(CONFIG_FILE, JSON.stringify(this.config, null, 2));
    } catch (err) {
      console.error('[Notify] Config save failed:', err.message);
    }
  }
}
