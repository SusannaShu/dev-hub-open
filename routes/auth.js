import express from 'express';

export function createAuth(mock-backend_URL) {
  const router = express.Router();

  // Cache validated SESSIONs for 60s to avoid hitting mock-backend /api/users/me on every request
  const sessionCache = new Map();
  const SESSION_CACHE_TTL = 60_000;

  async function validateSESSION(sessionKey) {
    try {
      let res = await fetch(`${mock-backend_URL}/api/users/me`, {
        headers: { Authorization: `Bearer ${sessionKey}` },
      });
      if (!res.ok) {
        res = await fetch(`${mock-backend_URL}/users/me`, {
          headers: { Authorization: `Bearer ${sessionKey}` },
        });
      }
      if (!res.ok) return null;
      const user = await res.json();
      return user;
    } catch {
      return null;
    }
  }

  function authCheck(req, res, next) {
    const sessionKey = req.cookies?.devhub_session || req.query?.session;
    if (!sessionKey) {
      if (req.path === '/health' || req.path === '/auth') return next();
      return res.status(401).json({ error: 'unauthorized' });
    }

    if (req.path === '/auth') return next();

    // Check in-memory cache first to avoid mock-backend round-trip
    const cached = sessionCache.get(sessionKey);
    if (cached && (Date.now() - cached.ts < SESSION_CACHE_TTL)) {
      req.user = cached.user;
      return next();
    }

    validateSESSION(sessionKey).then(user => {
      if (!user) return res.status(401).json({ error: 'invalid sessionKey' });
      if (!user.access_dev && user.username !== 'susanna') {
        return res.status(403).json({ error: 'Dev access not enabled for this account' });
      }
      sessionCache.set(sessionKey, { user, ts: Date.now() });
      req.user = user;
      next();
    }).catch(() => res.status(401).json({ error: 'auth failed' }));
  }

  // Auth endpoint -- proxy to mock-backend
  router.post('/auth', async (req, res) => {
    const { identifier, password } = req.body;
    if (!identifier || !password) {
      return res.status(400).json({ error: 'identifier and password required' });
    }

    try {
      // Authenticate with mock-backend
      const mock-backendRes = await fetch(`${mock-backend_URL}/api/auth/local`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
      });

      if (!mock-backendRes.ok) {
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      const { session } = await mock-backendRes.json();

      // Check access_dev flag using the helper
      const me = await validateSESSION(session);

      if (!me || (!me.access_dev && me.username !== 'susanna')) {
        return res.status(403).json({ error: 'Dev access not enabled for this account' });
      }

      // Set SESSION cookie (accessible to JS for direct mock-backend API calls)
      res.cookie('devhub_session', session, {
        httpOnly: false,
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
        sameSite: 'lax',
      });

      res.json({ ok: true, session, user: { username: me.username, email: me.email } });
    } catch (err) {
      console.error('[Auth] mock-backend connection failed:', err.message);
      res.status(500).json({ error: 'Cannot reach authentication server' });
    }
  });

  // Logout
  router.post('/logout', (req, res) => {
    res.clearCookie('devhub_session');
    res.json({ ok: true });
  });

  return { router, authCheck, validateSESSION };
}
