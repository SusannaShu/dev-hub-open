import { AntigravityClient } from './client.js';
import { applySnapshotMixin } from './snapshot.js';
import { applyActionsMixin } from './actions.js';

export class AntigravitySource extends AntigravityClient {
  constructor(options = {}) {
    super(options);
    this.pollInterval = null;
    this.lastSnapshot = null;
  }
}

// Apply the mixins to the prototype
applySnapshotMixin(AntigravitySource);
applyActionsMixin(AntigravitySource);
