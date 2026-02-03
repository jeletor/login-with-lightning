'use strict';

const { createAuthServer } = require('lightning-agent');
const { createJwtHelper } = require('./jwt');

/**
 * Create Express middleware that adds LNURL-auth routes.
 *
 * Mounts three routes:
 *   GET  /lightning          — generate challenge (k1 + LNURL + QR data)
 *   GET  /lightning/verify   — wallet callback: verify signature, issue JWT
 *   GET  /lightning/status/:k1 — polling endpoint for frontend
 *
 * @param {object} opts
 * @param {string} opts.callbackUrl - Public URL wallets will hit (e.g. "https://example.com/auth/lightning/verify")
 * @param {string} opts.jwtSecret   - Secret for signing JWTs
 * @param {string} [opts.jwtExpiresIn='24h'] - JWT lifetime
 * @param {number} [opts.challengeTtlMs=300000] - Challenge validity in ms (default 5 min)
 * @param {function} [opts.onAuth] - Callback(pubkey, token) after successful auth
 * @returns {express.Router}
 */
function lightningAuth(opts = {}) {
  if (!opts.callbackUrl) throw new Error('login-with-lightning: callbackUrl is required');
  if (!opts.jwtSecret) throw new Error('login-with-lightning: jwtSecret is required');

  // Auth server from lightning-agent
  const auth = createAuthServer({
    callbackUrl: opts.callbackUrl,
    challengeTtlMs: opts.challengeTtlMs || 5 * 60 * 1000
  });

  // JWT helper
  const jwtHelper = createJwtHelper({
    secret: opts.jwtSecret,
    expiresIn: opts.jwtExpiresIn || '24h'
  });

  // Store authenticated sessions: k1 → { pubkey, token }
  const sessions = new Map();

  // Cleanup old sessions periodically
  const sessionTtl = opts.challengeTtlMs || 5 * 60 * 1000;
  const sessionTimers = new Map();

  function setSessionExpiry(k1) {
    const timer = setTimeout(() => {
      sessions.delete(k1);
      sessionTimers.delete(k1);
    }, sessionTtl * 2); // Keep sessions a bit longer than challenges
    timer.unref && timer.unref();
    sessionTimers.set(k1, timer);
  }

  // Build a simple router using Express Router if available, else manual
  let Router;
  try {
    Router = require('express').Router;
  } catch {
    throw new Error('login-with-lightning: express is required as a peer dependency');
  }

  const router = Router();

  // ── GET /lightning — generate challenge ──
  router.get('/lightning', (req, res) => {
    try {
      const challenge = auth.createChallenge();
      res.json({
        k1: challenge.k1,
        lnurl: challenge.lnurl || null,
        expiresAt: challenge.expiresAt,
        qr: challenge.lnurl ? `lightning:${challenge.lnurl}` : null
      });
    } catch (err) {
      res.status(500).json({ error: 'Failed to create challenge' });
    }
  });

  // ── GET /lightning/verify — wallet callback (LNURL-auth spec) ──
  router.get('/lightning/verify', (req, res) => {
    const { k1, sig, key, tag } = req.query;

    // If no sig/key, this is a direct request — just return the LNURL-auth params
    if (!sig && !key) {
      const challenge = auth.createChallenge();
      return res.json({
        tag: 'login',
        k1: challenge.k1,
        callback: opts.callbackUrl,
        action: 'login'
      });
    }

    // Verify the signature
    const result = auth.verify(k1, sig, key);

    if (result.valid) {
      // Generate JWT
      const token = jwtHelper.sign(result.pubkey);

      // Store session for polling
      sessions.set(k1, { pubkey: result.pubkey, token });
      setSessionExpiry(k1);

      // Callback
      if (opts.onAuth) {
        try { opts.onAuth(result.pubkey, token); } catch {}
      }

      // LNURL-auth spec: return { status: "OK" }
      res.json({ status: 'OK' });
    } else {
      res.status(400).json({
        status: 'ERROR',
        reason: result.error || 'Invalid signature'
      });
    }
  });

  // ── GET /lightning/status/:k1 — polling for frontend ──
  router.get('/lightning/status/:k1', (req, res) => {
    const { k1 } = req.params;
    const session = sessions.get(k1);

    if (session) {
      res.json({
        status: 'complete',
        token: session.token,
        pubkey: session.pubkey
      });
    } else {
      res.json({ status: 'pending' });
    }
  });

  // ── Attach JWT verification as a utility ──
  router.verifyToken = jwtHelper.verify.bind(jwtHelper);

  /**
   * Express middleware to require authentication.
   * Checks Authorization: Bearer <token> header.
   */
  router.requireAuth = function requireAuth(req, res, next) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'No token provided' });
    }

    const token = authHeader.slice(7);
    const decoded = jwtHelper.verify(token);

    if (!decoded) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }

    req.user = decoded;
    next();
  };

  return router;
}

module.exports = { lightningAuth };
