/**
 * Task Queue -- persistent, credit-aware task queue.
 *
 * Manages the lifecycle of dev tasks from creation through execution,
 * handling credit exhaustion, model fallback, and auto-resume.
 *
 * Task states:
 *   pending        -> waiting to run
 *   running         -> currently being executed in Antigravity
 *   completed       -> done, ready for git push / notification
 *   failed          -> execution failed, may retry
 *   needs_review    -> feature proposal, waiting for user approval
 *   queued_credits  -> credits exhausted, waiting for availability
 *   approved        -> user approved a feature, ready to execute
 *   rejected        -> user rejected a feature
 *
 * Persistence: JSON file survives server restarts.
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, '..', 'data');
const QUEUE_FILE = join(DATA_DIR, 'task-queue.json');
const MODEL_CONFIG_FILE = join(DATA_DIR, 'model-config.json');
const RESUME_FILE = join(DATA_DIR, 'resume-at.json');

// Model tiers -- which model to use based on task type and complexity
const MODEL_TIERS = {
  // Complex work: features, large improvements, architectural questions
  heavy:  'Claude Opus 4.6 (Thinking)',
  // Simple code fixes: straightforward bugs, small UI issues
  medium: 'Gemini 3.1 Pro',
  // Trivial classification: "is this a bug or feature?", simple lookups
  light:  'Gemini 3.1 Flash',
};

// Fallback chains per tier -- what to try when the primary model is exhausted
const FALLBACK_CHAINS = {
  heavy:  ['Claude Opus 4.6 (Thinking)', 'Gemini 3.1 Pro'],
  medium: ['Gemini 3.1 Pro', 'Gemini 3.1 Flash'],
  light:  ['Gemini 3.1 Flash', 'Gemini 3.1 Pro'],
};

/**
 * Determine model tier based on task type and complexity.
 *  - features, complex improvements, architectural questions -> heavy (Opus)
 *  - simple bugs, small UI fixes -> medium (Gemini Pro)
 *  - triage/classification only -> light (Flash)
 */
function getTaskTier(task) {
  if (task.type === 'feature') return 'heavy';
  if (task.type === 'question' && (task.description?.length || 0) > 150) return 'heavy';
  if (task.type === 'improvement' && (task.description?.length || 0) > 200) return 'heavy';
  if (task.type === 'bug') return 'medium';
  if (task.type === 'improvement') return 'medium';
  return 'light';
}

export class TaskQueue {
  constructor() {
    this._ensureDataDir();
    this.tasks = this._load();
    this.modelConfig = this._loadModelConfig();
    this.paused = false;
    this.listeners = new Set();
    this.resumeTimer = null;
    this.resumeAt = null;

    // Check for deferred resume from previous server session
    this._checkDeferredResume();
  }

  /**
   * Check if a deferred resume was persisted from a previous session.
   * If the resume time has passed, immediately resume queued tasks.
   * If it is in the future, schedule a timer.
   */
  _checkDeferredResume() {
    try {
      if (!existsSync(RESUME_FILE)) return;
      const data = JSON.parse(readFileSync(RESUME_FILE, 'utf-8'));
      if (!data.resumeAt) return;

      const resumeTime = new Date(data.resumeAt);
      if (isNaN(resumeTime.getTime())) return;

      if (resumeTime <= new Date()) {
        console.log('[Queue] Deferred resume time has passed, resuming queued tasks...');
        this.resumeFromCredits();
        this._clearResumeFile();
      } else {
        console.log(`[Queue] Resuming deferred schedule: ${data.resumeAt}`);
        this.scheduleResume(data.resumeAt);
      }
    } catch (err) {
      console.error('[Queue] Failed to check deferred resume:', err.message);
    }
  }

  _saveResumeFile(resumeAt) {
    try {
      writeFileSync(RESUME_FILE, JSON.stringify({ resumeAt }, null, 2));
    } catch {}
  }

  _clearResumeFile() {
    try {
      if (existsSync(RESUME_FILE)) writeFileSync(RESUME_FILE, '{}');
    } catch {}
  }

  // ── Task Management ──

  /**
   * Add tasks to the queue.
   * @param {Task[]} tasks - from TriageEngine.triage()
   * @returns {Task[]} the added tasks
   */
  addTasks(tasks) {
    for (const task of tasks) {
      const tier = getTaskTier(task);
      task.tier = tier;
      task.model = task.model || MODEL_TIERS[tier];
      this.tasks.push(task);
    }
    this._save();
    this._notify('tasks_added', { count: tasks.length, tasks });
    return tasks;
  }

  /**
   * Get all tasks, optionally filtered by status.
   */
  getTasks(status = null) {
    if (!status) return [...this.tasks];
    return this.tasks.filter(t => t.status === status);
  }

  /**
   * Get a single task by ID.
   */
  getTask(id) {
    return this.tasks.find(t => t.id == id) || null;
  }

  /**
   * Get the next task ready to execute.
   * Priority: bugs > approved features > improvements > questions
   */
  getNextPending() {
    const executable = this.tasks.filter(t =>
      t.status === 'pending' || t.status === 'approved'
    );

    if (executable.length === 0) return null;

    // Priority sort
    const prioOrder = { high: 0, medium: 1, low: 2 };
    executable.sort((a, b) => {
      // Approved features go before pending ones
      if (a.status === 'approved' && b.status !== 'approved') return -1;
      if (b.status === 'approved' && a.status !== 'approved') return 1;
      return (prioOrder[a.priority] ?? 3) - (prioOrder[b.priority] ?? 3);
    });

    return executable[0];
  }

  /**
   * Update a task's status and optional fields.
   */
  updateTask(id, updates) {
    const task = this.tasks.find(t => t.id == id);
    if (!task) return null;

    Object.assign(task, updates);
    this._save();
    this._notify('task_updated', { task });
    return task;
  }

  /**
   * Mark a task as running.
   */
  startTask(id) {
    return this.updateTask(id, {
      status: 'running',
      startedAt: new Date().toISOString(),
    });
  }

  /**
   * Mark a task as completed.
   */
  completeTask(id) {
    return this.updateTask(id, {
      status: 'completed',
      completedAt: new Date().toISOString(),
    });
  }

  /**
   * Mark a task as failed.
   */
  failTask(id, error) {
    const task = this.getTask(id);
    if (!task) return null;

    return this.updateTask(id, {
      status: 'failed',
      error: error,
      retryCount: (task.retryCount || 0) + 1,
    });
  }

  /**
   * Approve a feature proposal.
   */
  approveTask(id) {
    return this.updateTask(id, { status: 'approved' });
  }

  /**
   * Reject a feature proposal.
   */
  rejectTask(id) {
    return this.updateTask(id, { status: 'rejected' });
  }

  /**
   * Retry a failed task.
   */
  retryTask(id) {
    return this.updateTask(id, {
      status: 'pending',
      error: null,
    });
  }

  /**
   * Delete a task.
   */
  deleteTask(id) {
    const idx = this.tasks.findIndex(t => t.id == id);
    if (idx !== -1) {
      this.tasks.splice(idx, 1);
      this._save();
      this._notify('task_deleted', { id });
      return true;
    }
    return false;
  }

  // ── Credit / Model Fallback ──

  /**
   * Handle credit exhaustion for a task.
   * Uses tier-specific fallback chains:
   *   heavy (Opus) -> falls back to Gemini Pro
   *   medium (Pro) -> falls back to Flash
   *   light (Flash) -> falls back to Pro
   *
   * @param {string} taskId
   * @param {string|null} availableAt - ISO timestamp when credits return (parsed from UI)
   * @returns {{ fallback: boolean, model: string|null }}
   */
  handleCreditExhaustion(taskId, availableAt = null) {
    const task = this.getTask(taskId);
    if (!task) return { fallback: false, model: null };

    const tier = task.tier || getTaskTier(task);
    const chain = FALLBACK_CHAINS[tier] || FALLBACK_CHAINS.medium;
    const nextIndex = (task.modelFallbackIndex || 0) + 1;

    if (nextIndex < chain.length) {
      const nextModel = chain[nextIndex];
      this.updateTask(taskId, {
        model: nextModel,
        modelFallbackIndex: nextIndex,
        status: 'pending',
      });
      console.log(`[Queue] Credit fallback: ${task.model} -> ${nextModel}`);
      this._notify('model_fallback', { taskId, from: task.model, to: nextModel });
      return { fallback: true, model: nextModel };
    }

    // All fallbacks exhausted -- queue for credit recovery
    this.updateTask(taskId, { status: 'queued_credits' });
    console.log('[Queue] All models exhausted. Task queued for credit recovery.');
    this._notify('credits_exhausted', { taskId, queuedCount: this.getQueuedCreditCount() });

    // Schedule auto-resume at the exact availability time instead of polling
    if (availableAt) {
      this.scheduleResume(availableAt);
    }

    return { fallback: false, model: null };
  }

  /**
   * Schedule auto-resume at a specific time (from the credit exhaustion message).
   * Replaces polling -- sets a single timer to fire when credits return.
   *
   * @param {string} availableAt - ISO timestamp or relative like "in 45 minutes"
   */
  scheduleResume(availableAt) {
    // Clear any existing timer
    if (this.resumeTimer) {
      clearTimeout(this.resumeTimer);
      this.resumeTimer = null;
    }

    let resumeTime;
    if (availableAt instanceof Date) {
      resumeTime = availableAt;
    } else if (typeof availableAt === 'string') {
      // Try ISO parse first
      resumeTime = new Date(availableAt);
      if (isNaN(resumeTime.getTime())) {
        // Try relative: "in X minutes", "X min", etc.
        const minMatch = availableAt.match(/(\d+)\s*min/i);
        const hrMatch = availableAt.match(/(\d+)\s*h/i);
        const secMatch = availableAt.match(/(\d+)\s*sec/i);
        let delayMs = 0;
        if (hrMatch) delayMs += parseInt(hrMatch[1]) * 3600_000;
        if (minMatch) delayMs += parseInt(minMatch[1]) * 60_000;
        if (secMatch) delayMs += parseInt(secMatch[1]) * 1000;
        if (delayMs > 0) {
          resumeTime = new Date(Date.now() + delayMs + 30_000); // 30s buffer
        } else {
          // Can't parse -- fall back to 10 minute wait
          resumeTime = new Date(Date.now() + 600_000);
        }
      }
    } else {
      resumeTime = new Date(Date.now() + 600_000);
    }

    const delayMs = Math.max(resumeTime.getTime() - Date.now(), 5000);
    this.resumeAt = resumeTime.toISOString();

    // Persist to disk so it survives server restarts
    this._saveResumeFile(this.resumeAt);

    console.log(`[Queue] Scheduled auto-resume at ${this.resumeAt} (in ${Math.round(delayMs / 1000)}s)`);
    this._notify('resume_scheduled', { resumeAt: this.resumeAt, delayMs });

    this.resumeTimer = setTimeout(() => {
      console.log('[Queue] Auto-resume triggered');
      this.resumeFromCredits();
      this.resumeTimer = null;
      this.resumeAt = null;
      this._clearResumeFile();
    }, delayMs);
  }

  /**
   * Reset credit-queued tasks when credits become available.
   * Assigns the correct model per task tier.
   */
  resumeFromCredits() {
    const queuedTasks = this.tasks.filter(t => t.status === 'queued_credits');

    for (const task of queuedTasks) {
      const tier = task.tier || getTaskTier(task);
      this.updateTask(task.id, {
        status: 'pending',
        model: MODEL_TIERS[tier],
        modelFallbackIndex: 0,
      });
    }

    console.log(`[Queue] Resumed ${queuedTasks.length} tasks with tier-appropriate models`);
    this._notify('credits_resumed', { count: queuedTasks.length });
  }

  getQueuedCreditCount() {
    return this.tasks.filter(t => t.status === 'queued_credits').length;
  }

  // ── Queue Control ──

  pause() {
    this.paused = true;
    this._notify('queue_paused', {});
  }

  resume() {
    this.paused = false;
    this._notify('queue_resumed', {});
  }

  isPaused() {
    return this.paused;
  }

  /**
   * Get overall queue status.
   */
  getStatus() {
    return {
      paused: this.paused,
      total: this.tasks.length,
      pending: this.tasks.filter(t => t.status === 'pending').length,
      running: this.tasks.filter(t => t.status === 'running').length,
      completed: this.tasks.filter(t => t.status === 'completed').length,
      failed: this.tasks.filter(t => t.status === 'failed').length,
      needsReview: this.tasks.filter(t => t.status === 'needs_review').length,
      queuedCredits: this.tasks.filter(t => t.status === 'queued_credits').length,
      approved: this.tasks.filter(t => t.status === 'approved').length,
      rejected: this.tasks.filter(t => t.status === 'rejected').length,
      modelTiers: MODEL_TIERS,
      resumeAt: this.resumeAt || null,
    };
  }

  // ── Model Configuration ──

  setModelChain(chain) {
    this.modelConfig.chain = chain;
    this._saveModelConfig();
  }

  getModelChain() {
    return this.modelConfig.chain || Object.values(MODEL_TIERS);
  }

  // ── Event Listeners ──

  /**
   * Subscribe to queue events.
   * @param {Function} listener - (eventType, data) => void
   * @returns {Function} unsubscribe function
   */
  onEvent(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  _notify(event, data) {
    for (const listener of this.listeners) {
      try { listener(event, data); } catch { /* listener error */ }
    }
  }

  // ── Persistence ──

  _ensureDataDir() {
    if (!existsSync(DATA_DIR)) {
      mkdirSync(DATA_DIR, { recursive: true });
    }
  }

  _load() {
    try {
      if (!existsSync(QUEUE_FILE)) return [];
      const data = JSON.parse(readFileSync(QUEUE_FILE, 'utf-8'));
      // Reset any tasks that were "running" when server died
      for (const task of data) {
        if (task.status === 'running') {
          task.status = 'pending';
          console.log(`[Queue] Reset interrupted task: ${task.id}`);
        }
      }
      return data;
    } catch {
      return [];
    }
  }

  _save() {
    try {
      writeFileSync(QUEUE_FILE, JSON.stringify(this.tasks, null, 2));
    } catch (err) {
      console.error('[Queue] Save failed:', err.message);
    }
  }

  _loadModelConfig() {
    try {
      if (!existsSync(MODEL_CONFIG_FILE)) {
        return { chain: Object.values(MODEL_TIERS) };
      }
      return JSON.parse(readFileSync(MODEL_CONFIG_FILE, 'utf-8'));
    } catch {
      return { chain: Object.values(MODEL_TIERS) };
    }
  }

  _saveModelConfig() {
    try {
      writeFileSync(MODEL_CONFIG_FILE, JSON.stringify(this.modelConfig, null, 2));
    } catch (err) {
      console.error('[Queue] Model config save failed:', err.message);
    }
  }

  // ── Cleanup ──

  cancelScheduledResume() {
    if (this.resumeTimer) {
      clearTimeout(this.resumeTimer);
      this.resumeTimer = null;
      this.resumeAt = null;
      this._clearResumeFile();
      console.log('[Queue] Cancelled scheduled resume');
    }
  }

  /**
   * Clean up completed/rejected tasks older than N days.
   */
  cleanup(maxAgeDays = 7) {
    const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
    const before = this.tasks.length;
    this.tasks = this.tasks.filter(t => {
      if (t.status === 'completed' || t.status === 'rejected') {
        const completedAt = new Date(t.completedAt || t.createdAt).getTime();
        return completedAt > cutoff;
      }
      return true;
    });
    if (this.tasks.length < before) {
      this._save();
      console.log(`[Queue] Cleaned up ${before - this.tasks.length} old tasks`);
    }
  }
}
