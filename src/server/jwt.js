'use strict';

const jwt = require('jsonwebtoken');

/**
 * Create JWT helper functions with a given secret and options.
 *
 * @param {object} opts
 * @param {string} opts.secret - JWT signing secret
 * @param {string} [opts.expiresIn='24h'] - Token lifetime
 * @param {string} [opts.issuer='login-with-lightning'] - Token issuer
 * @returns {{ sign: function, verify: function }}
 */
function createJwtHelper(opts) {
  const secret = opts.secret;
  if (!secret) throw new Error('login-with-lightning: jwtSecret is required');

  const expiresIn = opts.expiresIn || '24h';
  const issuer = opts.issuer || 'login-with-lightning';

  return {
    /**
     * Sign a token for an authenticated pubkey.
     * @param {string} pubkey - Hex-encoded public key
     * @param {object} [extra] - Additional claims
     * @returns {string} JWT
     */
    sign(pubkey, extra = {}) {
      return jwt.sign({ pubkey, ...extra }, secret, { expiresIn, issuer });
    },

    /**
     * Verify and decode a JWT.
     * @param {string} token
     * @returns {{ pubkey: string, iat: number, exp: number } | null}
     */
    verify(token) {
      try {
        return jwt.verify(token, secret, { issuer });
      } catch {
        return null;
      }
    }
  };
}

module.exports = { createJwtHelper };
