/**
 * Login with Lightning ⚡ — React Wrapper
 * 
 * Optional React component that wraps the vanilla JS widget.
 * 
 * Usage:
 *   import { LightningLogin } from 'login-with-lightning/client/react';
 *   <LightningLogin endpoint="/auth/lightning" onSuccess={(token, pubkey) => ...} />
 */

'use strict';

// This file requires React as a peer dependency
let React;
try {
  React = require('react');
} catch {
  // React not available — that's fine, this is optional
}

const LightningLoginWidget = require('./widget');

/**
 * React component for Lightning Login.
 * 
 * @param {object} props
 * @param {string} [props.endpoint='/auth/lightning'] - Server auth endpoint
 * @param {string} [props.theme='dark'] - 'dark' or 'light'
 * @param {string} [props.buttonText] - Custom button text
 * @param {string} [props.title] - Modal title
 * @param {string} [props.subtitle] - Modal subtitle
 * @param {number} [props.pollInterval=2000] - Polling interval in ms
 * @param {string} [props.storageKey='lwl_token'] - localStorage key for JWT
 * @param {boolean} [props.storeToken=true] - Whether to persist token
 * @param {function} [props.onSuccess] - Callback(token, pubkey) on auth success
 * @param {function} [props.onError] - Callback(error) on failure
 * @param {function} [props.onCancel] - Callback when user closes modal
 * @param {string} [props.accentColor] - Custom accent color
 * @param {string} [props.className] - Additional CSS class for container
 */
function LightningLogin(props) {
  if (!React) {
    throw new Error('login-with-lightning: React is required for the React component. Install react as a dependency.');
  }

  const containerRef = React.useRef(null);
  const widgetRef = React.useRef(null);

  React.useEffect(function () {
    if (!containerRef.current) return;

    var widget = new LightningLoginWidget({
      endpoint: props.endpoint,
      theme: props.theme,
      buttonText: props.buttonText,
      title: props.title,
      subtitle: props.subtitle,
      pollInterval: props.pollInterval,
      storageKey: props.storageKey,
      storeToken: props.storeToken,
      onSuccess: props.onSuccess,
      onError: props.onError,
      onCancel: props.onCancel,
      accentColor: props.accentColor
    });

    widget.mount(containerRef.current);
    widgetRef.current = widget;

    return function () {
      widget.unmount();
    };
  }, [
    props.endpoint,
    props.theme,
    props.buttonText,
    props.title,
    props.subtitle,
    props.pollInterval,
    props.storageKey,
    props.storeToken,
    props.accentColor
  ]);

  return React.createElement('div', {
    ref: containerRef,
    className: props.className || ''
  });
}

/**
 * Hook to access the Lightning Login token.
 * @param {string} [storageKey='lwl_token']
 * @returns {{ token: string|null, pubkey: string|null, logout: function }}
 */
function useLightningAuth(storageKey) {
  if (!React) {
    throw new Error('login-with-lightning: React is required for hooks.');
  }

  const key = storageKey || 'lwl_token';
  const _React$useState = React.useState(function () {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  });
  var token = _React$useState[0];
  var setToken = _React$useState[1];

  // Decode pubkey from JWT payload (no verification, just parsing)
  var pubkey = React.useMemo(function () {
    if (!token) return null;
    try {
      var payload = JSON.parse(atob(token.split('.')[1]));
      return payload.pubkey || null;
    } catch (e) {
      return null;
    }
  }, [token]);

  var logout = React.useCallback(function () {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
    setToken(null);
  }, [key]);

  // Listen for storage changes
  React.useEffect(function () {
    function onStorage(e) {
      if (e.key === key) setToken(e.newValue);
    }
    window.addEventListener('storage', onStorage);
    return function () { window.removeEventListener('storage', onStorage); };
  }, [key]);

  return { token: token, pubkey: pubkey, logout: logout };
}

module.exports = { LightningLogin: LightningLogin, useLightningAuth: useLightningAuth };
