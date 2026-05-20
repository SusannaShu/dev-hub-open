/**
 * Git Operations -- automated git workflows for Dev Hub tasks.
 *
 * Handles status checks, commits, pushes, and branch creation
 * for completed dev tasks. Safety-first: never force-pushes,
 * creates feature branches for non-bug work.
 */

import { execSync, exec } from 'child_process';
import { existsSync } from 'fs';

export class GitOps {
  constructor() {
    this.dryRun = false; // Set to true for testing
  }

  /**
   * Get the git status of a project directory.
   *
   * @param {string} projectPath - absolute path to project root
   * @returns {{ dirty: boolean, branch: string, uncommitted: number, unpushed: number }}
   */
  async getStatus(projectPath) {
    if (!projectPath || !existsSync(projectPath)) {
      return { dirty: false, branch: 'unknown', uncommitted: 0, unpushed: 0 };
    }

    try {
      const branch = this._exec('git branch --show-current', projectPath).trim();
      const statusOutput = this._exec('git status --porcelain', projectPath);
      const uncommitted = statusOutput.split('\n').filter(l => l.trim()).length;

      let unpushed = 0;
      try {
        const logOutput = this._exec(`git log origin/${branch}..HEAD --oneline`, projectPath);
        unpushed = logOutput.split('\n').filter(l => l.trim()).length;
      } catch {
        // No upstream tracking
      }

      return {
        dirty: uncommitted > 0,
        branch,
        uncommitted,
        unpushed,
      };
    } catch (err) {
      console.error(`[GitOps] Status failed for ${projectPath}:`, err.message);
      return { dirty: false, branch: 'unknown', uncommitted: 0, unpushed: 0 };
    }
  }

  /**
   * Stage all changes, commit with message, and push.
   *
   * @param {string} projectPath - absolute path to project root
   * @param {string} message - commit message
   * @returns {{ success: boolean, commit: string }}
   */
  async commitAndPush(projectPath, message) {
    if (!projectPath || !existsSync(projectPath)) {
      throw new Error(`Project path not found: ${projectPath}`);
    }

    if (this.dryRun) {
      console.log(`[GitOps] DRY RUN: would commit and push at ${projectPath}`);
      console.log(`[GitOps] DRY RUN: message: ${message}`);
      return { success: true, commit: 'dry-run' };
    }

    try {
      // Stage all changes
      this._exec('git add -A', projectPath);

      // Check if there's anything to commit
      const status = this._exec('git status --porcelain', projectPath);
      if (!status.trim()) {
        console.log('[GitOps] Nothing to commit');
        return { success: true, commit: 'nothing-to-commit' };
      }

      // Commit
      const safeMsg = message.replace(/"/g, '\\"');
      this._exec(`git commit -m "${safeMsg}"`, projectPath);

      // Get the commit hash
      const commit = this._exec('git rev-parse --short HEAD', projectPath).trim();

      // Push
      const branch = this._exec('git branch --show-current', projectPath).trim();
      this._exec(`git push origin ${branch}`, projectPath);

      console.log(`[GitOps] Pushed commit ${commit} to ${branch} at ${projectPath}`);
      return { success: true, commit };
    } catch (err) {
      console.error(`[GitOps] Commit/push failed:`, err.message);
      throw err;
    }
  }

  /**
   * Create a new branch for feature work.
   *
   * @param {string} projectPath - absolute path to project root
   * @param {string} branchName - branch name (will be sanitized)
   * @returns {{ success: boolean, branch: string }}
   */
  async createBranch(projectPath, branchName) {
    if (!projectPath || !existsSync(projectPath)) {
      throw new Error(`Project path not found: ${projectPath}`);
    }

    // Sanitize branch name
    const safeName = branchName
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 50);

    const fullBranch = `feature/${safeName}`;

    if (this.dryRun) {
      console.log(`[GitOps] DRY RUN: would create branch ${fullBranch}`);
      return { success: true, branch: fullBranch };
    }

    try {
      this._exec(`git checkout -b ${fullBranch}`, projectPath);
      console.log(`[GitOps] Created branch: ${fullBranch}`);
      return { success: true, branch: fullBranch };
    } catch (err) {
      // Branch might already exist
      if (err.message.includes('already exists')) {
        this._exec(`git checkout ${fullBranch}`, projectPath);
        return { success: true, branch: fullBranch };
      }
      throw err;
    }
  }

  /**
   * Get recent commit log for a project.
   *
   * @param {string} projectPath
   * @param {number} count - number of commits to return
   * @returns {Array<{ hash: string, message: string, date: string }>}
   */
  getLog(projectPath, count = 5) {
    try {
      const output = this._exec(
        `git log -${count} --pretty=format:"%h|%s|%ci"`,
        projectPath
      );
      return output.split('\n').filter(l => l.trim()).map(line => {
        const [hash, message, date] = line.split('|');
        return { hash, message, date };
      });
    } catch {
      return [];
    }
  }

  /**
   * Execute a git command synchronously.
   */
  _exec(cmd, cwd) {
    return execSync(cmd, {
      cwd,
      encoding: 'utf-8',
      timeout: 30_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  }
}
