/**
 * Task Executor -- runs tasks through Antigravity CDP.
 *
 * Pulls tasks from the queue, sends them to Antigravity, monitors
 * for completion, handles credit exhaustion, and triggers post-actions
 * (git push, notifications, mock-backend sync).
 *
 * Two execution modes:
 *   1. Immediate (bugs, approved features): new chat -> prompt -> wait -> git -> notify
 *   2. Analysis (new features): new chat -> analysis prompt -> capture pros/cons -> needs_review
 *
 * Credit handling:
 *   - Detects credit exhaustion from the response
 *   - Falls back through model chain (Opus -> Pro -> Flash)
 *   - Queues for auto-resume when all models exhausted
 *   - Persists resume time across server restarts
 */

const CREDIT_PATTERNS = [
  /credit/i, /quota/i, /rate.?limit/i, /too many requests/i,
  /usage.?limit/i, /exceeded/i, /billing/i, /upgrade/i,
  /try again later/i,
];

const AVAILABILITY_PATTERNS = [
  /(?:available|reset|resets?)\s+(?:at|in)\s+([\d:]+\s*(?:AM|PM)?)/i,
  /(?:try again|available)\s+in\s+(\d+\s*(?:minutes?|mins?|hours?|hrs?|seconds?|secs?))/i,
  /(?:resets?|renews?)\s+in\s+(\d+\s*(?:minutes?|mins?|hours?|hrs?|seconds?|secs?))/i,
  /(\d+)\s*(?:minutes?|mins?)\s*(?:remaining|until|left)/i,
  /wait\s+(\d+\s*(?:minutes?|mins?|seconds?|secs?))/i,
];

const COMPLETION_POLL_MS = 3000;
const COMPLETION_TIMEOUT_MS = 600_000; // 10 minutes
const SETTLING_DELAY_MS = 5000;

export class TaskExecutor {
  constructor({ antigravity, taskQueue, gitOps, notify, mock-backendUrl }) {
    this.antigravity = antigravity;
    this.queue = taskQueue;
    this.git = gitOps;
    this.notify = notify;
    this.mock-backendUrl = mock-backendUrl || 'http://localhost:8080';
    this.running = false;
    this.currentTaskId = null;
    this.executionLoop = null;
    this._mock-backendJwt = null;
  }

  // ── Lifecycle ──

  /**
   * Start the execution loop.
   * Continuously pulls and executes tasks until queue is empty or paused.
   */
  start() {
    if (this.running) return;
    this.running = true;
    console.log('[Executor] Started');
    this._runLoop();
  }

  /**
   * Instantly trigger a loop iteration, bypassing sleep.
   */
  trigger() {
    if (!this.running) return this.start();
    if (this.executionLoop) {
      clearTimeout(this.executionLoop);
      this.executionLoop = null;
    }
    this._runLoop();
  }

  /**
   * Stop the execution loop.
   * Current task will finish but no new tasks will start.
   */
  stop() {
    this.running = false;
    if (this.executionLoop) {
      clearTimeout(this.executionLoop);
      this.executionLoop = null;
    }
    console.log('[Executor] Stopped');
  }

  // ── Public API ──

  /**
   * Execute a single task immediately (bypass queue ordering).
   */
  async executeTask(taskId) {
    const task = this.queue.getTask(taskId);
    if (!task) throw new Error(`Task not found: ${taskId}`);
    return this._execute(task);
  }

  /**
   * Generate pros/cons analysis for a feature task.
   * Uses a quick model (Gemini Pro) to analyze the feature,
   * then stores the result on the task and sets it to needs_review.
   */
  async generateAnalysis(taskId) {
    const task = this.queue.getTask(taskId);
    if (!task) throw new Error(`Task not found: ${taskId}`);
    if (task.type !== 'feature') return;

    console.log(`[Executor] Generating analysis for feature: ${taskId}`);

    if (!this.antigravity.connected) {
      console.log('[Executor] Antigravity not connected, skipping analysis');
      return;
    }

    try {
      // Use the analysis prompt from the triage engine
      const analysisPrompt = task.prompt || this._buildAnalysisPrompt(task);

      // Execute with a fast model (Gemini Pro)
      const { convId, snapshot } = await this.antigravity.executePrompt(
        'Gemini 3.1 Pro',
        analysisPrompt
      );

      // Extract the analysis text from the response
      const analysisText = this._extractResponseText(snapshot);

      // Parse into structured pros/cons
      const analysis = this._parseAnalysis(analysisText);

      // Update the task with the analysis
      this.queue.updateTask(taskId, {
        analysis,
        analysisConversationId: convId,
        status: 'needs_review',
      });

      // Sync to mock-backend
      await this._syncAnalysisTomock-backend(taskId, analysis);

      // Notify via push
      await this.notify?.send('needs_review', {
        taskId: task.id,
        description: task.description,
        project: task.projectName || task.project,
      });

      console.log(`[Executor] Analysis complete for ${taskId}`);
    } catch (err) {
      console.error(`[Executor] Analysis failed for ${taskId}:`, err.message);
      // Non-fatal -- task stays in needs_review without analysis
    }
  }

  // ── Internal Loop ──

  async _runLoop() {
    if (!this.running) return;

    // Check preconditions
    if (this.queue.isPaused()) {
      this.executionLoop = setTimeout(() => this._runLoop(), 10_000);
      return;
    }

    if (!this.antigravity.connected) {
      console.log('[Executor] Antigravity not connected, waiting...');
      this.executionLoop = setTimeout(() => this._runLoop(), 10_000);
      return;
    }

    // Get next task from local queue instead of polling mock-backend
    let task = this.queue.getNextPending();

    if (!task) {
      this.executionLoop = setTimeout(() => this._runLoop(), 5000);
      return;
    }

    // Execute
    try {
      await this._execute(task);
    } catch (err) {
      console.error(`[Executor] Task ${task.id} error:`, err.message);
    }

    // Schedule next iteration
    if (this.running) {
      this.executionLoop = setTimeout(() => this._runLoop(), 2000);
    }
  }

  async _execute(task) {
    this.currentTaskId = task.id;
    console.log(`[Executor] Starting task: ${task.id} (${task.type})`);

    // Create task in mock-backend if it doesn't exist yet
    if (!task.mock-backendDocumentId) {
      await this._createTaskInmock-backend(task.id);
      // Reload task to get the document ID
      task = this.queue.getTask(task.id);
    }

    // Mark as running
    this.queue.startTask(task.id);
    await this._syncStatusTomock-backend(task.id, 'running');

    try {
      // Use the full autonomous execution flow
      const { convId, snapshot } = await this.antigravity.executePrompt(
        task.model,
        task.prompt
      );
      
      if (convId) {
        this.queue.updateTask(task.id, { conversationId: convId });
        await this._syncStatusTomock-backend(task.id, null, { conversation_id: convId });
      }

      // Check for credit exhaustion or agent error in the response
      if (snapshot?.html) {
        const hasCreditError = CREDIT_PATTERNS.some(p => p.test(snapshot.html));
        const hasAgentError = /Agent execution terminated due to error/i.test(snapshot.html);

        if (hasCreditError || hasAgentError) {
          if (hasAgentError) console.log(`[Executor] Agent error detected for task ${task.id}`);
          else console.log(`[Executor] Credits exhausted during task ${task.id}`);

          const quotaCheck = await this.antigravity.checkQuota(task.model);
          
          if (!quotaCheck.hasQuota && quotaCheck.refreshText) {
            console.log(`[Executor] No quota available: ${quotaCheck.refreshText}`);
            this.queue.updateTask(task.id, { quotaRefreshText: quotaCheck.refreshText });
            const fallback = this.queue.handleCreditExhaustion(task.id, quotaCheck.refreshText);
            
            if (fallback.fallback) {
              console.log(`[Executor] Retrying with model: ${fallback.model}`);
            } else {
              await this.notify?.send('credits_exhausted', {
                taskId: task.id,
                description: task.description,
                queuedCount: this.queue.getQueuedCreditCount(),
              });
            }
            return;
          } else if (hasAgentError) {
            throw new Error('Agent execution terminated due to error.');
          } else {
            let availableAt = null;
            for (const pattern of AVAILABILITY_PATTERNS) {
              const match = snapshot.html.match(pattern);
              if (match) {
                availableAt = match[1] || match[0];
                break;
              }
            }
            const fallback = this.queue.handleCreditExhaustion(task.id, availableAt);
            if (!fallback.fallback) {
              await this.notify?.send('credits_exhausted', {
                taskId: task.id,
                description: task.description,
                queuedCount: this.queue.getQueuedCreditCount(),
              });
            }
            return;
          }
        }
      }

      // Task completed successfully
      this.queue.completeTask(task.id);
      console.log(`[Executor] Task ${task.id} completed`);

      // Post-actions
      await this._postActions(task);

      // Sync to mock-backend
      await this._syncStatusTomock-backend(task.id, 'completed');

    } catch (err) {
      console.error(`[Executor] Task ${task.id} failed:`, err.message);
      this.queue.failTask(task.id, err.message);
      await this._syncStatusTomock-backend(task.id, 'failed', { error: err.message });

      await this.notify?.send('task_failed', {
        taskId: task.id,
        description: task.description,
        error: err.message,
      });
    } finally {
      this.currentTaskId = null;
    }
  }

  /**
   * Post-completion actions: git push + notifications.
   */
  async _postActions(task) {
    // Git push (only for bugs and approved features/improvements)
    if (task.projectPath && task.type !== 'question') {
      try {
        const status = await this.git?.getStatus(task.projectPath);
        if (status?.dirty) {
          const commitMsg = this._buildCommitMessage(task);
          const result = await this.git?.commitAndPush(task.projectPath, commitMsg);
          this.queue.updateTask(task.id, {
            gitPushed: true,
            gitCommit: result?.commit,
          });
          console.log(`[Executor] Git pushed for task ${task.id}`);

          await this._syncStatusTomock-backend(task.id, null, {
            git_commit: result?.commit,
          });

          await this.notify?.send('git_pushed', {
            taskId: task.id,
            project: task.projectName || task.project,
            commitMessage: commitMsg,
          });
        }
      } catch (err) {
        console.error(`[Executor] Git push failed for task ${task.id}:`, err.message);
        // Git failure is non-fatal -- task is still complete
      }
    }

    // Send completion notification
    if (task.type === 'feature' && task.status !== 'approved') {
      await this.notify?.send('needs_review', {
        taskId: task.id,
        description: task.description,
        project: task.projectName || task.project,
      });
    } else {
      await this.notify?.send('task_completed', {
        taskId: task.id,
        type: task.type,
        description: task.description,
        project: task.projectName || task.project,
      });
    }

    this.queue.updateTask(task.id, { notificationSent: true });
  }

  // ── Analysis Helpers ──

  _buildAnalysisPrompt(task) {
    const project = task.projectName || task.project || 'the project';
    return `I'm considering adding a new feature to ${project}. Before implementing, I need your analysis:

${task.description}

Please provide:
1. **Pros** -- what value does this add? How does it improve the user experience?
2. **Cons** -- what are the risks? Implementation complexity? Maintenance burden?
3. **Technical approach** -- high-level plan of how to implement this
4. **Estimated scope** -- is this a small tweak or a major undertaking?
5. **Recommendation** -- should we build this? Now or later?

Be honest and critical. I want to make a good decision here.`;
  }

  _extractResponseText(snapshot) {
    if (!snapshot?.html) return '';
    // Strip HTML tags to get plain text
    return snapshot.html
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .substring(0, 10000);
  }

  _parseAnalysis(text) {
    const sections = {
      pros: [],
      cons: [],
      approach: '',
      scope: '',
      recommendation: '',
      rawText: text.substring(0, 5000),
    };

    // Try to extract structured sections
    const prosMatch = text.match(/(?:Pros|Benefits|Advantages)[:\s]*([\s\S]*?)(?=Cons|Risks|Disadvantages|Technical|$)/i);
    if (prosMatch) {
      sections.pros = prosMatch[1]
        .split(/[-*]\s+/)
        .map(s => s.trim())
        .filter(s => s.length > 5);
    }

    const consMatch = text.match(/(?:Cons|Risks|Disadvantages)[:\s]*([\s\S]*?)(?=Technical|Approach|Scope|$)/i);
    if (consMatch) {
      sections.cons = consMatch[1]
        .split(/[-*]\s+/)
        .map(s => s.trim())
        .filter(s => s.length > 5);
    }

    const approachMatch = text.match(/(?:Technical approach|Implementation)[:\s]*([\s\S]*?)(?=Scope|Estimated|Recommendation|$)/i);
    if (approachMatch) sections.approach = approachMatch[1].trim().substring(0, 1000);

    const scopeMatch = text.match(/(?:Scope|Estimated scope)[:\s]*([\s\S]*?)(?=Recommendation|$)/i);
    if (scopeMatch) sections.scope = scopeMatch[1].trim().substring(0, 500);

    const recMatch = text.match(/(?:Recommendation)[:\s]*([\s\S]*?)$/i);
    if (recMatch) sections.recommendation = recMatch[1].trim().substring(0, 500);

    return sections;
  }

  // ── mock-backend Sync ──

  /**
   * Create task in mock-backend so it is visible to remote apps (Mittens).
   */
  async _createTaskInmock-backend(taskId) {
    try {
      const session = await this._getmock-backendJwt();
      if (!session) return;

      const task = this.queue.getTask(taskId);
      if (!task || task.mock-backendDocumentId) return;

      const body = {
        type: task.type,
        status: task.status,
        description: task.description,
        project: task.project,
        priority: task.priority,
        model: task.model,
        tier: task.tier,
        prompt: task.prompt,
      };

      const res = await fetch(`${this.mock-backendUrl}/api/dev-tasks`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session}`,
        },
        body: JSON.stringify({ data: body }),
      });
      
      const json = await res.json();
      if (json.data?.documentId) {
        this.queue.updateTask(taskId, { mock-backendDocumentId: json.data.documentId });
        console.log(`[Executor] Synced task ${taskId} to mock-backend (${json.data.documentId})`);
      }
    } catch (err) {
      console.error('[Executor] mock-backend task creation failed:', err.message);
    }
  }

  /**
   * Sync task status to mock-backend backend.
   * Finds the mock-backend document by matching description + creation time,
   * or by conversation_id if available.
   */
  async _syncStatusTomock-backend(taskId, status, extraData = {}) {
    try {
      const session = await this._getmock-backendJwt();
      if (!session) return;

      const task = this.queue.getTask(taskId);
      if (!task?.mock-backendDocumentId) return;

      const body = { ...extraData };
      if (status) body.status = status;

      await fetch(`${this.mock-backendUrl}/api/dev-tasks/${task.mock-backendDocumentId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session}`,
        },
        body: JSON.stringify({ data: body }),
      });
    } catch (err) {
      console.error('[Executor] mock-backend sync failed:', err.message);
    }
  }

  async _syncAnalysisTomock-backend(taskId, analysis) {
    try {
      const session = await this._getmock-backendJwt();
      if (!session) return;

      const task = this.queue.getTask(taskId);
      if (!task?.mock-backendDocumentId) return;

      await fetch(`${this.mock-backendUrl}/api/dev-tasks/${task.mock-backendDocumentId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session}`,
        },
        body: JSON.stringify({
          data: { analysis, status: 'needs_review' },
        }),
      });
    } catch (err) {
      console.error('[Executor] mock-backend analysis sync failed:', err.message);
    }
  }

  async _getmock-backendJwt() {
    if (this._mock-backendJwt) return this._mock-backendJwt;

    // Try to get SESSION from env or auth
    try {
      const res = await fetch(`${this.mock-backendUrl}/api/auth/local`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: process.env.mock-backend_USER || 'demouser',
          password: process.env.mock-backend_PASS || '',
        }),
      });
      if (res.ok) {
        const { session } = await res.json();
        this._mock-backendJwt = session;
        return session;
      }
    } catch {}
    return null;
  }

  // ── Helpers ──

  _buildCommitMessage(task) {
    const prefix = {
      bug: 'fix',
      feature: 'feat',
      improvement: 'improve',
      question: 'docs',
    }[task.type] || 'chore';

    const scope = task.project || '';
    const desc = task.description.slice(0, 72).replace(/\n/g, ' ');

    return scope ? `${prefix}(${scope}): ${desc}` : `${prefix}: ${desc}`;
  }

  _wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}
