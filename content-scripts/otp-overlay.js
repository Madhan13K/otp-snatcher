/**
 * otp-overlay.js
 * Injected into all non-email tabs.
 * Listens for SHOW_OTP_TOAST from the service worker and renders a
 * floating toast in a shadow DOM to avoid CSS conflicts with the host page.
 */

(function () {
  'use strict';

  // Guard against double-injection.
  if (window.__otpSnatcherLoaded) return;
  window.__otpSnatcherLoaded = true;

  const TOAST_HOST_ID = '__otp_snatcher_host__';
  const AUTO_DISMISS_MS = 10_000;

  let dismissTimer = null;
  let shadowRoot = null;

  // ── Shadow DOM setup ──────────────────────────────────────────────────────

  function getOrCreateShadowRoot() {
    if (shadowRoot) return shadowRoot;

    let host = document.getElementById(TOAST_HOST_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = TOAST_HOST_ID;
      host.style.cssText = [
        'all: initial',
        'position: fixed',
        'bottom: 24px',
        'right: 24px',
        'z-index: 2147483647',
        'pointer-events: none',
        'display: block',
      ].join('; ');
      (document.body || document.documentElement).appendChild(host);
    }

    shadowRoot = host.attachShadow({ mode: 'closed' });

    const style = document.createElement('style');
    style.textContent = getToastCSS();
    shadowRoot.appendChild(style);

    return shadowRoot;
  }

  function getToastCSS() {
    return `
      .otp-toast {
        pointer-events: all;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        font-size: 14px;
        background: #1e1e2e;
        color: #cdd6f4;
        border: 1px solid #45475a;
        border-radius: 12px;
        box-shadow: 0 8px 32px rgba(0,0,0,0.5);
        padding: 16px 20px;
        max-width: 320px;
        min-width: 240px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        animation: otp-slide-in 0.25s ease-out forwards;
        position: relative;
        box-sizing: border-box;
      }
      .otp-toast.otp-hiding {
        animation: otp-slide-out 0.2s ease-in forwards;
      }
      @keyframes otp-slide-in {
        from { opacity: 0; transform: translateY(16px) scale(0.95); }
        to   { opacity: 1; transform: translateY(0) scale(1); }
      }
      @keyframes otp-slide-out {
        from { opacity: 1; transform: translateY(0) scale(1); }
        to   { opacity: 0; transform: translateY(16px) scale(0.95); }
      }
      .otp-header {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 11px;
        color: #a6adc8;
        text-transform: uppercase;
        letter-spacing: 0.08em;
        font-weight: 600;
      }
      .otp-subject {
        font-size: 11px;
        color: #6c7086;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        margin-top: -4px;
      }
      .otp-code {
        font-size: 34px;
        font-weight: 700;
        letter-spacing: 0.18em;
        color: #cba6f7;
        text-align: center;
        user-select: all;
        cursor: text;
        padding: 2px 0;
        font-variant-numeric: tabular-nums;
      }
      .otp-actions {
        display: flex;
        gap: 8px;
        justify-content: space-between;
        align-items: center;
      }
      .otp-status {
        font-size: 11px;
        color: #a6e3a1;
        flex: 1;
      }
      .otp-status.error { color: #f38ba8; }
      .otp-btn {
        background: #cba6f7;
        color: #1e1e2e;
        border: none;
        border-radius: 6px;
        padding: 6px 16px;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
        transition: background 0.15s;
        white-space: nowrap;
      }
      .otp-btn:hover { background: #d0bcff; }
      .otp-btn:active { background: #b794f4; }
      .otp-close {
        position: absolute;
        top: 10px;
        right: 10px;
        background: none;
        border: none;
        color: #585b70;
        font-size: 17px;
        cursor: pointer;
        padding: 2px 5px;
        border-radius: 4px;
        line-height: 1;
        transition: color 0.15s, background 0.15s;
      }
      .otp-close:hover { color: #cdd6f4; background: #313244; }
      .otp-progress {
        height: 3px;
        background: #313244;
        border-radius: 2px;
        overflow: hidden;
      }
      .otp-progress-bar {
        height: 100%;
        background: #cba6f7;
        border-radius: 2px;
        animation: otp-shrink 10s linear forwards;
        transform-origin: left;
      }
      @keyframes otp-shrink {
        from { width: 100%; }
        to   { width: 0%; }
      }
    `;
  }

  // ── Toast rendering ───────────────────────────────────────────────────────

  function showToast({ otp, appName, subject, clipboardWritten }) {
    const shadow = getOrCreateShadowRoot();

    const existing = shadow.querySelector('.otp-toast');
    if (existing) {
      existing.remove();
      clearTimeout(dismissTimer);
    }

    const label      = appName || 'Gmail';
    const subLine    = subject || '';
    const statusText = clipboardWritten ? '✓ Copied to clipboard' : 'Click Copy to save';
    const statusClass = clipboardWritten ? '' : 'error';

    const toast = document.createElement('div');
    toast.className = 'otp-toast';
    toast.setAttribute('role', 'alertdialog');
    toast.setAttribute('aria-label', 'OTP ' + otp + ' from ' + label);

    toast.innerHTML =
      '<button class="otp-close" aria-label="Dismiss" title="Dismiss">&times;</button>' +
      '<div class="otp-header">' +
        '<span aria-hidden="true">🔐</span>' +
        '<span>' + escapeHTML(label) + '</span>' +
      '</div>' +
      (subLine ? '<div class="otp-subject">' + escapeHTML(subLine) + '</div>' : '') +
      '<div class="otp-code" aria-live="polite">' + escapeHTML(otp) + '</div>' +
      '<div class="otp-actions">' +
        '<span class="otp-status ' + statusClass + '">' + escapeHTML(statusText) + '</span>' +
        '<button class="otp-btn">Copy</button>' +
      '</div>' +
      '<div class="otp-progress" aria-hidden="true">' +
        '<div class="otp-progress-bar"></div>' +
      '</div>';

    toast.querySelector('.otp-btn').addEventListener('click', () => {
      copyText(otp, toast);
    });

    toast.querySelector('.otp-close').addEventListener('click', () => {
      dismissToast(toast);
    });

    shadow.appendChild(toast);

    dismissTimer = setTimeout(() => dismissToast(toast), AUTO_DISMISS_MS);
  }

  function copyText(text, toast) {
    const updateStatus = (msg, isError) => {
      const el = toast.querySelector('.otp-status');
      if (!el) return;
      el.textContent = msg;
      el.className = 'otp-status' + (isError ? ' error' : '');
    };

    navigator.clipboard.writeText(text)
      .then(() => {
        updateStatus('✓ Copied!', false);
        setTimeout(() => updateStatus('✓ Copied to clipboard', false), 2000);
      })
      .catch(() => {
        // execCommand fallback for pages with restrictive CSP.
        try {
          const inp = document.createElement('input');
          inp.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
          inp.value = text;
          document.body.appendChild(inp);
          inp.focus();
          inp.select();
          document.execCommand('copy');
          document.body.removeChild(inp);
          updateStatus('✓ Copied!', false);
        } catch {
          updateStatus('Copy failed — select the code above', true);
        }
      });
  }

  function dismissToast(toastEl) {
    if (!toastEl || !toastEl.isConnected) return;
    clearTimeout(dismissTimer);
    toastEl.classList.add('otp-hiding');
    toastEl.addEventListener('animationend', () => toastEl.remove(), { once: true });
  }

  function escapeHTML(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ── Message listener ──────────────────────────────────────────────────────

  function isExtensionContextValid() {
    try { return !!chrome.runtime?.id; } catch { return false; }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!isExtensionContextValid()) return false;
    if (message.type === 'PING') {
      sendResponse({ type: 'PONG' });
      return false;
    }
    if (message.type === 'SHOW_OTP_TOAST') {
      showToast(message);
      sendResponse({ shown: true });
      return false;
    }
    if (message.type === 'WRITE_CLIPBOARD') {
      // Fallback clipboard path used by service worker on Chrome < 116.
      navigator.clipboard.writeText(message.text)
        .then(() => sendResponse({ success: true }))
        .catch(() => sendResponse({ success: false }));
      return true;
    }
  });
})();
