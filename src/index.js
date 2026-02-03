'use strict';

const { lightningAuth, createJwtHelper } = require('./server/index');
const { LightningLoginWidget } = require('./client/index');

module.exports = {
  // Server
  lightningAuth,
  createJwtHelper,

  // Client (for SSR or bundler usage)
  LightningLoginWidget
};
