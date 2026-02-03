'use strict';

const express = require('express');
const path = require('path');
const { lightningAuth } = require('login-with-lightning/server');

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || 'localhost';
const JWT_SECRET = process.env.JWT_SECRET || 'demo-secret-change-in-production';

const app = express();

// Serve static files
app.use(express.static(path.join(__dirname, 'public')));

// Serve the widget JS and CSS directly for <script> tag usage
app.get('/lwl/widget.js', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'src', 'client', 'widget.js'));
});

app.get('/lwl/widget.css', (req, res) => {
  res.type('text/css').sendFile(path.join(__dirname, '..', 'src', 'client', 'widget.css'));
});

// Mount Lightning Auth middleware
const auth = lightningAuth({
  callbackUrl: `http://${HOST}:${PORT}/auth/lightning/verify`,
  jwtSecret: JWT_SECRET,
  jwtExpiresIn: '24h',
  challengeTtlMs: 5 * 60 * 1000,
  onAuth: (pubkey, token) => {
    console.log(`✅ User authenticated: ${pubkey.slice(0, 16)}...`);
  }
});

app.use('/auth', auth);

// Protected API route
app.get('/api/me', auth.requireAuth, (req, res) => {
  res.json({
    pubkey: req.user.pubkey,
    iat: req.user.iat,
    exp: req.user.exp,
    message: `Hello, ${req.user.pubkey.slice(0, 8)}...! You are authenticated. ⚡`
  });
});

// Start server
app.listen(PORT, () => {
  console.log(`
  ⚡ Login with Lightning — Demo Server
  ──────────────────────────────────────
  Local:    http://localhost:${PORT}
  Callback: http://${HOST}:${PORT}/auth/lightning/verify

  Open http://localhost:${PORT} in your browser.
  `);
});
