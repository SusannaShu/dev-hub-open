import express from 'express';

export function createTasksRouter(context) {
  const router = express.Router();
  const { noteParser, triageEngine, taskQueue, taskExecutor, notify, gitOps, folders } = context;

  // ── Notes Pipeline Endpoints ───────────────────────────

  // Submit raw notes for parsing and triage
  router.post('/notes', async (req, res) => {
    const { text } = req.body;
    if (!text || !text.trim()) {
      return res.status(400).json({ error: 'text required' });
    }

    try {
      // Step 1: Parse notes into atomic items
      const items = await noteParser.parse(text);

      // Step 2: Triage items into task groups
      const tasks = triageEngine.triage(items);

      // Step 3: Add to queue
      const added = taskQueue.addTasks(tasks);

      res.json({
        ok: true,
        parsed: items.length,
        tasks: added.map(t => ({
          id: t.id,
          type: t.type,
          status: t.status,
          description: t.description,
          project: t.project,
          priority: t.priority,
        })),
      });
    } catch (err) {
      console.error('[Notes] Parse/triage failed:', err.message);
      res.status(500).json({ error: err.message });
    }
  });

  // ── Task Queue Endpoints ───────────────────────────────

  // List all tasks
  router.get('/tasks', (req, res) => {
    const status = req.query.status || null;
    const tasks = taskQueue.getTasks(status);
    res.json(tasks);
  });

  // Get single task
  router.get('/tasks/:id', (req, res) => {
    const task = taskQueue.getTask(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    res.json(task);
  });

  // Approve a feature proposal
  router.post('/tasks/:id/approve', (req, res) => {
    const task = taskQueue.approveTask(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    res.json({ ok: true, task });
  });

  // Reject a feature proposal
  router.post('/tasks/:id/reject', (req, res) => {
    const task = taskQueue.rejectTask(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    res.json({ ok: true, task });
  });

  // Retry a failed task
  router.post('/tasks/:id/retry', (req, res) => {
    const task = taskQueue.retryTask(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    res.json({ ok: true, task });
  });

  // Delete a task
  router.delete('/tasks/:id', async (req, res) => {
    const task = taskQueue.getTask(req.params.id);
    if (!task) return res.status(404).json({ error: 'Task not found' });
    
    // Attempt to delete from mock-backend as well
    if (task.mock-backendDocumentId) {
      try {
        const fetchStr = `${process.env.mock-backend_URL || 'http://localhost:8080'}/api/dev-tasks/${task.mock-backendDocumentId}`;
        const headers = req.headers.authorization ? { Authorization: req.headers.authorization } : {};
        await fetch(fetchStr, { method: 'DELETE', headers });
      } catch (err) {
        console.error('[Tasks] Failed to delete from mock-backend:', err.message);
      }
    }
    
    taskQueue.deleteTask(req.params.id);
    res.json({ ok: true });
  });

  // Queue control
  router.post('/queue/pause', (req, res) => {
    taskQueue.pause();
    res.json({ ok: true, paused: true });
  });

  router.post('/queue/resume', (req, res) => {
    taskQueue.resume();
    res.json({ ok: true, paused: false });
  });

  // Queue status
  router.get('/queue/status', (req, res) => {
    res.json(taskQueue.getStatus());
  });

  // Start/stop executor
  router.post('/executor/start', (req, res) => {
    taskQueue.resume();
    taskExecutor.start();
    res.json({ ok: true, running: true });
  });

  router.post('/executor/trigger', (req, res) => {
    taskQueue.resume();
    taskExecutor.trigger();
    res.json({ ok: true, running: true });
  });

  router.post('/executor/stop', (req, res) => {
    taskQueue.pause();
    taskExecutor.stop();
    res.json({ ok: true, running: false });
  });

  router.get('/executor/status', (req, res) => {
    res.json({
      running: taskExecutor.running,
      currentTaskId: taskExecutor.currentTaskId,
    });
  });

  // Model chain configuration
  router.get('/queue/models', (req, res) => {
    res.json({ chain: taskQueue.getModelChain() });
  });

  router.put('/queue/models', (req, res) => {
    const { chain } = req.body;
    if (!Array.isArray(chain)) return res.status(400).json({ error: 'chain must be an array' });
    taskQueue.setModelChain(chain);
    res.json({ ok: true, chain });
  });

  // Push notification settings
  router.get('/settings/push-sessionKey', (req, res) => {
    res.json({
      configured: notify.isConfigured(),
      hasSessionKey: !!notify.getSessionKey(),
    });
  });

  router.post('/settings/push-sessionKey', (req, res) => {
    const { sessionKey } = req.body;
    if (!sessionKey) return res.status(400).json({ error: 'sessionKey required' });
    notify.setSessionKey(sessionKey);
    res.json({ ok: true });
  });

  // Git status for projects
  router.get('/git/status', async (req, res) => {
    const folderConfig = folders.loadConfig();
    const statuses = {};

    for (const folder of folderConfig.folders || []) {
      if (folder.projectPath) {
        statuses[folder.id] = await gitOps.getStatus(folder.projectPath);
      }
    }

    res.json(statuses);
  });

  return router;
}
