/**
 * Triage Engine -- routes parsed note items to the correct project,
 * determines conversation grouping strategy, and generates prompts.
 *
 * For bugs:     generates a "fix this now" prompt
 * For features: generates a pros/cons analysis prompt, marks needs_approval
 * For questions: generates a research prompt
 *
 * Grouping logic:
 *   - Items targeting the same project + same subfolder -> combined
 *   - Items with different projects -> separate conversations
 *   - Complex features -> always separate (one conversation per feature)
 *   - Simple bugs in the same area -> can be batched
 */

import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FOLDERS_CONFIG = join(__dirname, '..', 'folders', 'config.json');

export class TriageEngine {
  constructor() {
    this.folderConfig = this._loadFolderConfig();
  }

  _loadFolderConfig() {
    try {
      return JSON.parse(readFileSync(FOLDERS_CONFIG, 'utf-8'));
    } catch {
      return { folders: [] };
    }
  }

  /**
   * Triage an array of parsed note items into task groups.
   * Each group becomes one Antigravity conversation.
   *
   * @param {NoteItem[]} items - from NoteParser.parse()
   * @returns {TaskGroup[]}
   */
  triage(items) {
    if (!items || items.length === 0) return [];

    // Separate by type and project
    const groups = new Map(); // key: `${project}:${type}` -> items[]

    for (const item of items) {
      // Complex features always get their own conversation
      if (item.type === 'feature' && item.description.length > 100) {
        const key = `feature-solo:${item.id}`;
        groups.set(key, [item]);
        continue;
      }

      const key = `${item.project || 'unknown'}:${item.type}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }

    // Convert groups into task objects
    const tasks = [];
    for (const [key, groupItems] of groups) {
      const firstItem = groupItems[0];

      const task = {
        id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        type: firstItem.type,
        status: 'pending',
        items: groupItems,
        description: this._buildDescription(groupItems),
        project: firstItem.project,
        projectName: firstItem.projectName,
        subfolder: this._findSubfolder(firstItem.project, firstItem.description),
        projectPath: this._getProjectPath(firstItem.project),
        prompt: this._buildPrompt(groupItems),
        model: null,           // assigned by queue based on tier
        modelFallbackIndex: 0,
        conversationId: null,
        createdAt: new Date().toISOString(),
        startedAt: null,
        completedAt: null,
        gitPushed: false,
        notificationSent: false,
        retryCount: 0,
        error: null,
        priority: this._computePriority(groupItems),
      };

      // If the project is unknown, auto-create a new folder for it
      if (!task.project || task.project === 'unknown') {
        const newFolder = this._autoCreateFolder(groupItems);
        if (newFolder) {
          task.project = newFolder.id;
          task.projectName = newFolder.name;
        }
      }

      tasks.push(task);
    }

    // Sort: bugs first, then by priority
    tasks.sort((a, b) => {
      const typeOrder = { bug: 0, question: 1, improvement: 2, feature: 3 };
      const ta = typeOrder[a.type] ?? 4;
      const tb = typeOrder[b.type] ?? 4;
      if (ta !== tb) return ta - tb;
      const prioOrder = { high: 0, medium: 1, low: 2 };
      return (prioOrder[a.priority] ?? 3) - (prioOrder[b.priority] ?? 3);
    });

    return tasks;
  }

  /**
   * Build a human-readable description from grouped items.
   */
  _buildDescription(items) {
    if (items.length === 1) {
      return items[0].description.slice(0, 200);
    }
    return `${items.length} items: ` + items.map(i =>
      i.description.slice(0, 60)
    ).join(' | ');
  }

  /**
   * Build the prompt to send to Antigravity.
   */
  _buildPrompt(items) {
    const type = items[0].type;
    const project = items[0].projectName || items[0].project || 'the project';

    switch (type) {
      case 'bug':
        return this._buildBugPrompt(items, project);
      case 'feature':
        return this._buildFeaturePrompt(items, project);
      case 'question':
        return this._buildQuestionPrompt(items, project);
      case 'improvement':
        return this._buildImprovementPrompt(items, project);
      default:
        return items.map(i => i.description).join('\n\n');
    }
  }

  _buildBugPrompt(items, project) {
    const bugList = items.map((item, i) =>
      `${i + 1}. ${item.description}`
    ).join('\n');

    return `I found the following bug${items.length > 1 ? 's' : ''} while testing ${project}. Please investigate and fix ${items.length > 1 ? 'each one' : 'this'}:

${bugList}

For each bug:
1. Identify the root cause in the codebase
2. Implement the fix
3. Make sure nothing else breaks
4. Commit the changes with a clear commit message

Work through the existing codebase -- do not create new projects. Fix in place.`;
  }

  _buildFeaturePrompt(items, project) {
    const featureDesc = items.map(i => i.description).join('\n\n');

    return `I'm considering adding a new feature to ${project}. Before implementing, I need your analysis:

${featureDesc}

Please provide:
1. **Pros** -- what value does this add? How does it improve the user experience?
2. **Cons** -- what are the risks? Implementation complexity? Maintenance burden?
3. **Technical approach** -- high-level plan of how to implement this
4. **Estimated scope** -- is this a small tweak or a major undertaking?
5. **Recommendation** -- should we build this? Now or later?

Be honest and critical. I want to make a good decision here.`;
  }

  _buildQuestionPrompt(items, project) {
    const questions = items.map(i => i.description).join('\n\n');

    return `I have some questions about ${project}:

${questions}

Please research and provide clear answers. Reference specific files and code where relevant.`;
  }

  _buildImprovementPrompt(items, project) {
    const improvements = items.map((item, i) =>
      `${i + 1}. ${item.description}`
    ).join('\n');

    return `Here are some improvements I'd like to make to ${project}:

${improvements}

Please implement these improvements. Work through the existing codebase. For each:
1. Make the change
2. Ensure it integrates cleanly with the existing code
3. Commit with a clear message`;
  }

  /**
   * Find the best subfolder for an item based on its content.
   */
  _findSubfolder(projectId, description) {
    if (!projectId) return null;
    const folder = this.folderConfig.folders?.find(f => f.id === projectId);
    if (!folder) return null;

    const lower = description.toLowerCase();

    for (const sub of folder.children || []) {
      const subLower = sub.name.toLowerCase();
      if (lower.includes(subLower)) return sub.id;
    }

    // Return first subfolder as default
    return folder.children?.[0]?.id || null;
  }

  /**
   * Map project ID to filesystem path.
   */
  _getProjectPath(projectId) {
    const folder = this.folderConfig.folders?.find(f => f.id === projectId);
    if (folder?.projectPath) return folder.projectPath;

    // Fallback: derive from project ID
    const HOME = process.env.HOME || '';
    const pathMap = {
      'my-web-app': join(HOME, 'projects', 'my-web-app'),
      'my-mobile-app': join(HOME, 'projects', 'my-mobile-app'),
      'my-api': join(HOME, 'projects', 'my-api'),
    };

    return pathMap[projectId] || null;
  }

  /**
   * Compute aggregate priority for a task group.
   */
  _computePriority(items) {
    if (items.some(i => i.priority === 'high')) return 'high';
    if (items.some(i => i.priority === 'medium')) return 'medium';
    return 'low';
  }

  /**
   * Auto-create a new folder when a note doesn't match any existing project.
   * Derives folder name from the most distinctive words in the description.
   * Persists the new folder to config.json so it's available for future triaging.
   *
   * @param {NoteItem[]} items
   * @returns {{ id: string, name: string } | null}
   */
  _autoCreateFolder(items) {
    // Extract distinctive words from the descriptions
    const allText = items.map(i => i.description).join(' ').toLowerCase();
    const stopWords = new Set(['the', 'a', 'an', 'is', 'it', 'to', 'and', 'or', 'in', 'on',
      'for', 'of', 'we', 'i', 'my', 'this', 'that', 'with', 'be', 'so', 'if', 'but',
      'not', 'do', 'can', 'should', 'would', 'could', 'have', 'has', 'was', 'are',
      'just', 'like', 'also', 'need', 'want', 'think', 'some', 'when', 'what', 'how']);
    const words = allText.match(/[a-z]{3,}/g) || [];
    const wordCounts = {};
    for (const w of words) {
      if (!stopWords.has(w)) wordCounts[w] = (wordCounts[w] || 0) + 1;
    }

    // Pick top 2 most frequent meaningful words as the folder name
    const sorted = Object.entries(wordCounts).sort((a, b) => b[1] - a[1]);
    const nameWords = sorted.slice(0, 2).map(([w]) => w);
    if (nameWords.length === 0) return null;

    const name = nameWords.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    const id = nameWords.join('-');

    // Check if this folder already exists (by id)
    if (this.folderConfig.folders?.some(f => f.id === id)) {
      return { id, name };
    }

    // Create the folder
    const newFolder = {
      id,
      name,
      icon: name.charAt(0).toUpperCase(),
      children: [{ id: `${id}-general`, name: 'General', conversations: [] }],
    };

    if (!this.folderConfig.folders) this.folderConfig.folders = [];
    this.folderConfig.folders.push(newFolder);

    // Persist
    try {
      writeFileSync(FOLDERS_CONFIG, JSON.stringify(this.folderConfig, null, 2));
      console.log(`[Triage] Auto-created folder: ${name} (${id})`);
    } catch (err) {
      console.error('[Triage] Failed to save new folder:', err.message);
    }

    return { id, name };
  }
}
