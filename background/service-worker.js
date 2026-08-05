/**
 * service-worker.js  (v2 — Gmail API polling)
 *
 * Flow:
 *  1. Popup calls chrome.identity.getAuthToken directly, sends SIGN_IN_TOKEN
 *  2. Service worker stores state in storage.local (survives restarts)
 *     and starts a chrome.alarms poll every ~10 seconds
 *  3. Alarm fires → poll Gmail API → extract OTP → toast + clipboard + badge
 *  4. Popup sends SIGN_OUT → revoke token + clear alarm + clear storage
 */

'use strict';

const GMAIL_API    = 'https://www.googleapis.com/gmail/v1/users/me';
const USERINFO_API = 'https://www.googleapis.com/oauth2/v2/userinfo';
const ALARM_NAME   = 'pollGmail';
const POLL_MINS    = 10 / 60;   // 10 seconds in minutes
const SEEN_LIMIT   = 100;
const OFFSCREEN_URL = chrome.runtime.getURL('offscreen/offscreen.html');

// ── Auth helpers ──────────────────────────────────────────────────────────────

function getAuthToken(interactive) {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive: !!interactive }, (token) => {
      if (chrome.runtime.lastError || !token) {
        reject(chrome.runtime.lastError || new Error('No token'));
      } else {
        resolve(token);
      }
    });
  });
}

async function getUserEmail(token) {
  const res = await fetch(USERINFO_API, {
    headers: { Authorization: 'Bearer ' + token },
  });
  if (!res.ok) return null;
  const data = await res.json();
  return data.email || null;
}

async function revokeToken(token) {
  await fetch('https://oauth2.googleapis.com/revoke?token=' + token, {
    method: 'POST',
  }).catch(() => {});
  await new Promise((resolve) => {
    chrome.identity.removeCachedAuthToken({ token }, resolve);
  });
}

// ── Gmail API ─────────────────────────────────────────────────────────────────

async function listRecentMessages(token) {
  // Use newer_than:10m so we never miss an email due to poll timing jitter.
  // Deduplication via seenIds prevents re-processing old messages.
  const query = encodeURIComponent('is:unread newer_than:10m');
  const url   = GMAIL_API + '/messages?q=' + query + '&maxResults=10';
  let res;
  try {
    res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  } catch (err) {
    throw new Error('NETWORK_ERROR');
  }
  if (res.status === 401) throw new Error('AUTH_EXPIRED');
  if (res.status === 429) throw new Error('RATE_LIMITED');
  if (!res.ok) throw new Error('API_ERROR_' + res.status);
  const data = await res.json();
  const ids = (data.messages || []).map((m) => m.id);
  console.log('[OTP Snatcher] poll: found', ids.length, 'messages in last 10m');
  return ids;
}

async function getMessageMeta(token, id) {
  // format=full gives us the entire body so we never miss an OTP that
  // falls beyond the ~100-char snippet boundary.
  const url = GMAIL_API + '/messages/' + id + '?format=full';
  let res;
  try {
    res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  } catch {
    throw new Error('NETWORK_ERROR');
  }
  if (!res.ok) throw new Error('META_ERROR_' + res.status);
  const data = await res.json();

  const headers = (data.payload && data.payload.headers) || [];
  const subjectHeader = headers.find((h) => h.name.toLowerCase() === 'subject');
  const fromHeader    = headers.find((h) => h.name.toLowerCase() === 'from');

  // Walk the MIME tree and collect all text/plain + text/html parts.
  function extractParts(part) {
    if (!part) return '';
    let text = '';
    if (part.mimeType === 'text/plain' || part.mimeType === 'text/html') {
      const encoded = part.body && part.body.data;
      if (encoded) {
        try {
          // Gmail uses URL-safe base64.
          text += atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
        } catch { /* ignore decode errors */ }
      }
    }
    if (part.parts) {
      for (const child of part.parts) text += extractParts(child);
    }
    return text;
  }

  const bodyText = extractParts(data.payload);

  return {
    id,
    subject: (subjectHeader && subjectHeader.value) || '',
    from:    parseSenderName((fromHeader && fromHeader.value) || ''),
    snippet: data.snippet || '',
    body: bodyText,
  };
}

/**
 * Extract a friendly sender name from a From header.
 * "Oracle Human Resources <noreply@oracle.com>" → "Oracle Human Resources"
 * "noreply@github.com"                          → "github.com"
 */
function parseSenderName(from) {
  if (!from) return '';
  // "Display Name <email@domain.com>"
  const named = from.match(/^([^<]+)<[^>]+>/);
  if (named) return named[1].trim().replace(/^["']|["']$/g, '').trim();
  // Plain email address — use the domain as app name.
  const email = from.match(/([a-zA-Z0-9._%+\-]+)@([a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/);
  if (email) {
    // Strip common prefixes like "mail.", "noreply@", "no-reply@"
    const domain = email[2].replace(/^(mail|smtp|send|email|notify|noreply|no-reply)\./i, '');
    // Title-case the domain root (e.g. "github.com" → "Github")
    const root = domain.split('.')[0];
    return root.charAt(0).toUpperCase() + root.slice(1);
  }
  return from.trim();
}

// ── OTP extraction ────────────────────────────────────────────────────────────

const OTP_PATTERNS = [
  // "one-time pass code: 510108" or "one-time passcode: 510108"
  /\bone[- ]time\s+pass\s*code[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  // "one-time password: 510108"
  /\bone[- ]time\s+password[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  // "OTP: 510108"
  /\bOTP[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  // "verification code: 510108"
  /\bverification\s+code[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  // "your code is 510108" / "code: 510108"
  /\b(?:your\s+)?code[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  // "pass code: 510108" (two words)
  /\bpass\s+code[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  // "passcode: 510108"
  /\bpasscode[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  // "security code: 510108"
  /\bsecurity\s+code[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  // "PIN: 1234"
  /\bpin[\s\-:is]+([0-9]{4,8})\b/i,
  // "enter 510108 to" / "use 510108"
  /\b(?:enter|use)\s+([A-Z0-9]{4,8})\b(?:\s+to\b)?/i,
  // Standalone 4–8 digit block (last resort)
  /(?<![0-9])([0-9]{4,8})(?![0-9])/,
];

function extractOTP(text) {
  if (!text) return null;
  const s = text.replace(/\s+/g, ' ').slice(0, 2000);
  for (const re of OTP_PATTERNS) {
    const m = s.match(re);
    if (m && m[1] && /^[A-Z0-9]{4,8}$/i.test(m[1].trim())) {
      return m[1].trim().toUpperCase();
    }
  }
  return null;
}

// ── Seen-message deduplication ────────────────────────────────────────────────

async function getSeenIds() {
  const data = await chrome.storage.session.get('seenIds');
  return data.seenIds || [];
}

async function markSeen(id) {
  const seen = await getSeenIds();
  await chrome.storage.session.set({ seenIds: [...seen, id].slice(-SEEN_LIMIT) });
}

// ── Clipboard via offscreen (Chrome 116+) ─────────────────────────────────────

async function writeClipboardViaOffscreen(text) {
  if (typeof chrome.offscreen === 'undefined') return false;
  try {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    if (contexts.length === 0) {
      await chrome.offscreen.createDocument({
        url: OFFSCREEN_URL,
        reasons: ['CLIPBOARD'],
        justification: 'Copy OTP to clipboard',
      });
    }
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'WRITE_CLIPBOARD', text }, (res) => {
        chrome.offscreen.closeDocument().catch(() => {});
        resolve(!!(res && res.success));
      });
    });
  } catch {
    return false;
  }
}

// ── Badge helpers ─────────────────────────────────────────────────────────────

function setBadge(text, color) {
  chrome.action.setBadgeText({ text: text || '' });
  if (color) chrome.action.setBadgeBackgroundColor({ color });
}

// ── Target tab helpers ────────────────────────────────────────────────────────

async function getTargetTab() {
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (active && active.url &&
      !active.url.startsWith('chrome://') &&
      !active.url.startsWith('chrome-extension://')) {
    return active;
  }
  const all = await chrome.tabs.query({});
  const candidates = all.filter(
    (t) => t.url && !t.url.startsWith('chrome://') && !t.url.startsWith('chrome-extension://')
  );
  candidates.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  return candidates[0] || null;
}

async function ensureOverlayInjected(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: 'PING' }).catch(() => null);
    if (res && res.type === 'PONG') return true;
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content-scripts/otp-overlay.js'] });
    await chrome.scripting.insertCSS({ target: { tabId }, files: ['styles/overlay.css'] });
    return true;
  } catch (err) {
    console.error('[OTP Snatcher] overlay inject failed for tab', tabId, err.message);
    return false;
  }
}

// ── Dispatch OTP ──────────────────────────────────────────────────────────────

async function dispatchOTP(otp, appName, subject) {
  appName = appName || 'Gmail';
  subject = subject || '';

  console.log('[OTP Snatcher] OTP detected:', otp, 'from:', appName);

  // Append to history (keep last 10).
  const { otpHistory } = await chrome.storage.session.get('otpHistory');
  const history = otpHistory || [];
  history.push({ otp, appName, subject, detectedAt: Date.now() });
  if (history.length > 10) history.shift();

  await chrome.storage.session.set({
    lastOTP: otp,
    lastAppName: appName,
    lastSubject: subject,
    lastDetectedAt: Date.now(),
    lastError: null,
    otpHistory: history,
  });

  // Badge on icon — cleared when popup opens or after 60s.
  setBadge('OTP', '#cba6f7');
  setTimeout(() => setBadge(''), 60_000);

  let clipboardWritten = await writeClipboardViaOffscreen(otp);
  console.log('[OTP Snatcher] clipboard written via offscreen:', clipboardWritten);

  const target = await getTargetTab();
  console.log('[OTP Snatcher] target tab:', target && target.id, target && target.url);
  if (!target) {
    console.warn('[OTP Snatcher] no injectable tab found — OTP saved to popup only');
    return;
  }

  const injected = await ensureOverlayInjected(target.id);
  console.log('[OTP Snatcher] overlay injected:', injected);
  if (!injected) return;

  if (!clipboardWritten) {
    const res = await chrome.tabs.sendMessage(target.id, { type: 'WRITE_CLIPBOARD', text: otp }).catch(() => null);
    clipboardWritten = !!(res && res.success);
  }

  chrome.tabs.sendMessage(target.id, {
    type: 'SHOW_OTP_TOAST',
    otp,
    appName,
    subject,
    clipboardWritten,
  }).catch(() => {});
}

// ── Poll function ─────────────────────────────────────────────────────────────

async function pollGmail() {
  let token;
  try {
    token = await getAuthToken(false);
    console.log('[OTP Snatcher] poll: got token');
  } catch {
    console.log('[OTP Snatcher] poll: no token — not signed in');
    return;
  }

  let messageIds;
  try {
    messageIds = await listRecentMessages(token);
  } catch (err) {
    console.error('[OTP Snatcher] poll: list error:', err.message);
    if (err.message === 'AUTH_EXPIRED') {
      await new Promise((resolve) => chrome.identity.removeCachedAuthToken({ token }, resolve));
      try { await getAuthToken(false); } catch {
        await chrome.storage.local.set({ signedIn: false });
        setBadge('!', '#f38ba8');
      }
    }
    await chrome.storage.session.set({ lastError: err.message, lastErrorAt: Date.now() });
    return;
  }

  if (!messageIds.length) {
    console.log('[OTP Snatcher] poll: no recent messages');
    return;
  }

  const seen = await getSeenIds();
  const fresh = messageIds.filter((id) => !seen.includes(id));
  console.log('[OTP Snatcher] poll:', messageIds.length, 'total,', fresh.length, 'fresh (unseen)');

  if (!fresh.length) return;

  for (const id of fresh) {
    await markSeen(id);
    let meta;
    try {
      meta = await getMessageMeta(token, id);
      console.log('[OTP Snatcher] checking message — subject:', meta.subject, '| snippet:', meta.snippet.slice(0, 80));
      console.log('[OTP Snatcher] body preview:', meta.body.replace(/\s+/g, ' ').slice(0, 200));
    } catch (err) {
      console.error('[OTP Snatcher] getMessageMeta failed:', err.message);
      continue;
    }
    const combined = meta.subject + ' ' + meta.snippet + ' ' + meta.body;
    const otp = extractOTP(combined);
    console.log('[OTP Snatcher] extractOTP result:', otp, '| searched in', combined.replace(/\s+/g, ' ').slice(0, 150));
    if (otp) {
      await dispatchOTP(otp, meta.from, meta.subject);
      break;
    }
  }
}

// ── Alarm listener ────────────────────────────────────────────────────────────

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    pollGmail().catch((err) => console.error('[OTP Snatcher] poll error:', err));
  }
});

// ── Message listener ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {

  if (message.type === 'SIGN_IN_TOKEN') {
    (async () => {
      try {
        const email = await getUserEmail(message.token);
        // Use storage.local so sign-in survives browser restarts.
        await chrome.storage.local.set({ signedIn: true, userEmail: email });
        await chrome.storage.session.set({ signedIn: true, userEmail: email });
        chrome.alarms.create(ALARM_NAME, {
          delayInMinutes: POLL_MINS,
          periodInMinutes: POLL_MINS,
        });
        setBadge('');
        pollGmail();
        sendResponse({ success: true, email });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (message.type === 'SIGN_OUT') {
    (async () => {
      try {
        const token = await getAuthToken(false);
        await revokeToken(token);
      } catch { /* already gone */ }
      await chrome.alarms.clear(ALARM_NAME);
      await chrome.storage.local.clear();
      await chrome.storage.session.clear();
      setBadge('');
      sendResponse({ success: true });
    })();
    return true;
  }

  if (message.type === 'GET_STATUS') {
    // Merge local (persistent) + session (last OTP / errors).
    Promise.all([
      chrome.storage.local.get(['signedIn', 'userEmail']),
      chrome.storage.session.get(['lastOTP', 'lastAppName', 'lastSubject', 'lastDetectedAt', 'lastError', 'lastErrorAt', 'otpHistory']),
    ]).then(([local, session]) => {
      sendResponse(Object.assign({}, local, session));
    });
    return true;
  }

  if (message.type === 'CLEAR_BADGE') {
    setBadge('');
    return false;
  }
});

// ── Restore alarm on browser startup ─────────────────────────────────────────

chrome.runtime.onStartup.addListener(async () => {
  // Restore session flags from local storage (survives restart).
  const { signedIn, userEmail } = await chrome.storage.local.get(['signedIn', 'userEmail']);
  if (signedIn) {
    await chrome.storage.session.set({ signedIn: true, userEmail });
    chrome.alarms.create(ALARM_NAME, {
      delayInMinutes: POLL_MINS,
      periodInMinutes: POLL_MINS,
    });
  }
});
