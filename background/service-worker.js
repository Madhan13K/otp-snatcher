/**
 * service-worker.js  (v3 — historyId-based change detection)
 *
 * Instead of polling raw messages every 10s, we:
 *  1. Store the Gmail historyId after each check
 *  2. Every 30s, call history.list to see if anything changed
 *  3. Only fetch full messages when the historyId advanced
 *  4. This means zero processing 99% of the time (no new mail)
 */

'use strict';

const DEBUG = false;
const log   = (...a) => DEBUG && console.log(...a);
const warn  = (...a) => DEBUG && console.warn(...a);

const GMAIL_API    = 'https://www.googleapis.com/gmail/v1/users/me';
const USERINFO_API = 'https://www.googleapis.com/oauth2/v2/userinfo';
const ALARM_NAME   = 'pollGmail';
const POLL_MINS    = 0.5;        // 30 seconds — Chrome minimum is 0.5 min
const SEEN_LIMIT   = 100;
const OTP_TTL_MS   = 30_000;    // how long an OTP stays valid

// ── Auth ──────────────────────────────────────────────────────────────────────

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
  const res = await fetch(USERINFO_API, { headers: { Authorization: 'Bearer ' + token } });
  if (!res.ok) return null;
  return (await res.json()).email || null;
}

async function revokeToken(token) {
  await fetch('https://oauth2.googleapis.com/revoke?token=' + token, { method: 'POST' }).catch(() => {});
  await new Promise((resolve) => chrome.identity.removeCachedAuthToken({ token }, resolve));
}

// ── Gmail history-based change detection ──────────────────────────────────────

/**
 * Get the current profile historyId — a monotonically increasing counter
 * Gmail increments whenever anything changes (new mail, read, label, etc).
 * One tiny GET, ~200 bytes, no message content fetched.
 */
async function getProfileHistoryId(token) {
  const res = await fetch(GMAIL_API + '/profile', {
    headers: { Authorization: 'Bearer ' + token },
  });
  if (res.status === 401) throw new Error('AUTH_EXPIRED');
  if (!res.ok) throw new Error('PROFILE_ERROR_' + res.status);
  const data = await res.json();
  return data.historyId;
}

/**
 * Fetch history records since lastHistoryId.
 * Returns message IDs of newly arrived messages (INBOX + not sent by self).
 */
async function getNewMessageIds(token, lastHistoryId) {
  const url = GMAIL_API + '/history?startHistoryId=' + lastHistoryId
    + '&historyTypes=messageAdded&maxResults=20';
  const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });

  // 404 means lastHistoryId is too old (expired) — do a full resync.
  if (res.status === 404) throw new Error('HISTORY_EXPIRED');
  if (res.status === 401) throw new Error('AUTH_EXPIRED');
  if (!res.ok) throw new Error('HISTORY_ERROR_' + res.status);

  const data = await res.json();
  const records = data.history || [];
  const ids = [];
  for (const record of records) {
    for (const added of (record.messagesAdded || [])) {
      const msg = added.message;
      // Only process INBOX messages (skip sent, drafts, spam).
      if (msg && msg.labelIds && msg.labelIds.includes('INBOX')) {
        ids.push(msg.id);
      }
    }
  }
  return { ids, newHistoryId: data.historyId || lastHistoryId };
}

/**
 * Full message fetch (format=full) with proper base64 padding fix
 * and HTML stripping so OTP extraction works on clean text.
 */
async function getMessageFull(token, id) {
  const res = await fetch(GMAIL_API + '/messages/' + id + '?format=full', {
    headers: { Authorization: 'Bearer ' + token },
  });
  if (!res.ok) throw new Error('MSG_ERROR_' + res.status);
  const data = await res.json();

  const headers = (data.payload && data.payload.headers) || [];
  const subjectHeader = headers.find((h) => h.name.toLowerCase() === 'subject');
  const fromHeader    = headers.find((h) => h.name.toLowerCase() === 'from');

  const bodyText = stripHtml(extractBodyText(data.payload));

  return {
    id,
    subject: (subjectHeader && subjectHeader.value) || '',
    from:    parseSenderName((fromHeader    && fromHeader.value)    || ''),
    snippet: data.snippet || '',
    body:    bodyText,
  };
}

/** Recursively decode base64url MIME parts into plain text. */
function extractBodyText(part) {
  if (!part) return '';
  let text = '';
  if (part.mimeType === 'text/plain' || part.mimeType === 'text/html') {
    const encoded = part.body && part.body.data;
    if (encoded) {
      try {
        // Fix URL-safe base64 + restore missing padding (critical fix).
        const b64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
        const pad = b64.length % 4;
        const padded = pad ? b64 + '===='.slice(pad) : b64;
        text += atob(padded);
      } catch { /* ignore decode errors on malformed parts */ }
    }
  }
  if (part.parts) {
    for (const child of part.parts) text += extractBodyText(child);
  }
  return text;
}

/** Strip HTML tags and decode common entities to get searchable plain text. */
function stripHtml(html) {
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseSenderName(from) {
  if (!from) return 'Gmail';
  const named = from.match(/^([^<]+)<[^>]+>/);
  if (named) return named[1].trim().replace(/^["']|["']$/g, '').trim();
  const email = from.match(/[^@]+@([a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/);
  if (email) {
    const domain = email[1].replace(/^(mail|smtp|send|email|notify|noreply|no-reply)\./i, '');
    const root = domain.split('.')[0];
    return root.charAt(0).toUpperCase() + root.slice(1);
  }
  return from.trim() || 'Gmail';
}

// ── OTP extraction ────────────────────────────────────────────────────────────

// Email subject/sender must match one of these before we bother parsing the body.
const OTP_EMAIL_SIGNALS = /\b(otp|one.time|verification|verify|auth(entication|orization)?|passcode|security.code|sign.?in code|login code|access code|2fa|two.factor|confirm(ation)?)\b/i;

const OTP_PATTERNS = [
  // Explicit OTP/passcode labels — highest confidence
  /\bone[- ]time\s+pass\s*(?:code|word)[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  /\bOTP[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  /\bpasscode[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  /\bpass\s+code[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  /\bsecurity\s+code[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  /\bverification\s+code[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  /\bauthentication\s+code[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  /\bconfirmation\s+code[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  /\baccess\s+code[\s\-:is]+([A-Z0-9]{4,8})\b/i,
  /\bpin[\s\-:is]+([0-9]{4,8})\b/i,
  // "your code is 123456" — requires possessive/verb to avoid "zip code 94102"
  /\b(?:your|the)\s+code\s+(?:is|:)\s*([A-Z0-9]{4,8})\b/i,
  // Bare standalone number — ONLY as last resort after subject pre-filter already confirmed OTP email
  // Must be isolated (not part of a price $12.50, year 2024, phone, etc.)
  /(?:^|[\s:=\(])([0-9]{6,8})(?=[\s\.\,\)!]|$)/,
];

function looksLikeOtpEmail(subject, snippet) {
  return OTP_EMAIL_SIGNALS.test(subject) || OTP_EMAIL_SIGNALS.test(snippet);
}

function extractOTP(text, subject, snippet) {
  if (!text) return null;
  // Gate on subject/snippet first — bail early on non-OTP emails.
  if (!looksLikeOtpEmail(subject || '', snippet || '')) return null;

  const s = text.replace(/\s+/g, ' ').slice(0, 10_000);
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
  const data = await chrome.storage.local.get('seenIds');
  return data.seenIds || [];
}

async function markSeen(id) {
  const seen = await getSeenIds();
  await chrome.storage.local.set({ seenIds: [...seen, id].slice(-SEEN_LIMIT) });
}


// ── Badge ─────────────────────────────────────────────────────────────────────

function setBadge(text, color) {
  chrome.action.setBadgeText({ text: text || '' });
  if (color) chrome.action.setBadgeBackgroundColor({ color });
}

// ── Target tab ────────────────────────────────────────────────────────────────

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

function pingTab(tabId) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, { type: 'PING' }, (res) => {
      if (chrome.runtime.lastError) { resolve(null); return; }
      resolve(res);
    });
  });
}

async function ensureOverlayInjected(tabId) {
  try {
    const res = await pingTab(tabId);
    if (res && res.type === 'PONG') return true;
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content-scripts/otp-overlay.js'] });
    await chrome.scripting.insertCSS({ target: { tabId }, files: ['styles/overlay.css'] });
    return true;
  } catch (err) {
    if (!err.message.includes('Cannot access contents of url') &&
        !err.message.includes('Cannot access a chrome')) {
      console.error('[OTP Snatcher] overlay inject failed:', err.message);
    }
    return false;
  }
}

// ── Dispatch ──────────────────────────────────────────────────────────────────

async function dispatchOTP(otp, appName, subject) {
  appName = appName || 'Gmail';
  subject = subject || '';
  log('[OTP Snatcher] dispatching OTP from:', appName);

  const { otpHistory } = await chrome.storage.session.get('otpHistory');
  const now = Date.now();
  const seenOtps = new Set();
  const history = [{ otp, appName, subject, detectedAt: now },
    ...(otpHistory || []).filter(e => (now - e.detectedAt) < OTP_TTL_MS && e.otp !== otp),
  ].filter(e => { if (seenOtps.has(e.otp)) return false; seenOtps.add(e.otp); return true; })
   .slice(0, 10);

  await chrome.storage.session.set({
    lastOTP: otp, lastAppName: appName,
    lastSubject: subject, lastDetectedAt: now,
    lastError: null, otpHistory: history,
  });

  setBadge('OTP', '#7c3aed');
  setTimeout(() => setBadge(''), OTP_TTL_MS);

  const target = await getTargetTab();
  if (!target) {
    warn('[OTP Snatcher] no injectable tab — OTP in popup only');
    return;
  }

  const injected = await ensureOverlayInjected(target.id);
  if (!injected) return;

  const clipboardWritten = await new Promise((resolve) => {
    chrome.tabs.sendMessage(target.id, { type: 'WRITE_CLIPBOARD', text: otp }, (res) => {
      if (chrome.runtime.lastError) { resolve(false); return; }
      resolve(!!(res && res.success));
    });
  });

  chrome.tabs.sendMessage(target.id, {
    type: 'SHOW_OTP_TOAST', otp, appName, subject, clipboardWritten,
  }, () => { chrome.runtime.lastError; });
}

// ── Main poll — historyId based ───────────────────────────────────────────────

async function pollGmail() {
  let token;
  try {
    token = await getAuthToken(false);
  } catch {
    return;
  }

  let currentHistoryId;
  try {
    currentHistoryId = String(await getProfileHistoryId(token));
  } catch (err) {
    if (err.message === 'AUTH_EXPIRED') {
      await new Promise((r) => chrome.identity.removeCachedAuthToken({ token }, r));
      try { await getAuthToken(false); } catch {
        await chrome.storage.local.set({ signedIn: false });
        setBadge('!', '#f87171');
      }
    }
    await chrome.storage.session.set({ lastError: err.message });
    return;
  }

  const { lastHistoryId } = await chrome.storage.local.get('lastHistoryId');
  const lastId = lastHistoryId ? String(lastHistoryId) : null;

  if (!lastId) {
    log('[OTP Snatcher] first poll — storing historyId:', currentHistoryId);
    await chrome.storage.local.set({ lastHistoryId: currentHistoryId });
    return;
  }

  if (currentHistoryId === lastId) {
    log('[OTP Snatcher] no change (historyId:', currentHistoryId, ')');
    return;
  }

  log('[OTP Snatcher] historyId changed:', lastId, '→', currentHistoryId);

  let newIds, newHistoryId;
  try {
    ({ ids: newIds, newHistoryId } = await getNewMessageIds(token, lastId));
    await chrome.storage.local.set({ lastHistoryId: String(newHistoryId) });
  } catch (err) {
    if (err.message === 'HISTORY_EXPIRED') {
      await chrome.storage.local.set({ lastHistoryId: currentHistoryId });
      warn('[OTP Snatcher] history expired — resynced historyId');
    } else {
      await chrome.storage.session.set({ lastError: err.message });
    }
    return;
  }

  log('[OTP Snatcher]', newIds.length, 'new INBOX messages');
  if (!newIds.length) return;

  const seen = await getSeenIds();
  const fresh = newIds.filter((id) => !seen.includes(id));
  if (!fresh.length) return;

  for (const id of fresh) {
    let meta;
    try {
      meta = await getMessageFull(token, id);
      log('[OTP Snatcher] subject:', meta.subject);
    } catch (err) {
      console.error('[OTP Snatcher] message fetch failed:', err.message);
      await markSeen(id);
      continue;
    }
    await markSeen(id);

    const combined = meta.subject + ' ' + meta.snippet + ' ' + meta.body;
    const otp = extractOTP(combined, meta.subject, meta.snippet);
    log('[OTP Snatcher] extractOTP result:', otp ? 'found' : 'none');

    if (otp) {
      await dispatchOTP(otp, meta.from, meta.subject);
      break;
    }
  }
}

// ── Alarm ─────────────────────────────────────────────────────────────────────

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    pollGmail().catch((err) => console.error('[OTP Snatcher] poll error:', err));
  }
});

function startAlarm() {
  chrome.alarms.get(ALARM_NAME, (existing) => {
    if (!existing) {
      chrome.alarms.create(ALARM_NAME, { delayInMinutes: POLL_MINS, periodInMinutes: POLL_MINS });
    }
  });
}

// ── Messages ──────────────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {

  if (message.type === 'SIGN_IN_TOKEN') {
    (async () => {
      try {
        const email = await getUserEmail(message.token);
        await chrome.storage.local.set({ signedIn: true, userEmail: email });
        await chrome.storage.session.set({ signedIn: true, userEmail: email });
        await chrome.storage.local.remove('lastHistoryId');
        await chrome.alarms.clear(ALARM_NAME);
        startAlarm();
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
      // Preserve seenIds in local storage across sign-out to prevent duplicate OTPs.
      const { seenIds } = await chrome.storage.local.get('seenIds');
      await chrome.storage.local.clear();
      await chrome.storage.local.set({ seenIds: seenIds || [] });
      await chrome.storage.session.clear();
      setBadge('');
      sendResponse({ success: true });
    })();
    return true;
  }

  if (message.type === 'GET_STATUS') {
    Promise.all([
      chrome.storage.local.get(['signedIn', 'userEmail']),
      chrome.storage.session.get(['lastOTP', 'lastAppName', 'lastSubject', 'lastDetectedAt', 'lastError', 'otpHistory']),
    ]).then(([local, session]) => sendResponse(Object.assign({}, local, session)));
    return true;
  }

  if (message.type === 'FORCE_POLL') {
    (async () => {
      let token;
      try { token = await getAuthToken(false); }
      catch { sendResponse({ error: 'Not signed in' }); return; }

      let res;
      try {
        res = await fetch(
          GMAIL_API + '/messages?q=' + encodeURIComponent('is:unread newer_than:30m') + '&maxResults=10',
          { headers: { Authorization: 'Bearer ' + token } }
        );
      } catch { sendResponse({ error: 'Network error' }); return; }

      if (!res.ok) { sendResponse({ error: 'API error ' + res.status }); return; }

      const data = await res.json();
      const ids = (data.messages || []).map((m) => m.id);

      if (!ids.length) { sendResponse({ error: 'No unread messages in last 30 min' }); return; }

      for (const id of ids) {
        let meta;
        try { meta = await getMessageFull(token, id); }
        catch { continue; }

        const combined = meta.subject + ' ' + meta.snippet + ' ' + meta.body;
        const otp = extractOTP(combined, meta.subject, meta.snippet);

        if (otp) {
          await dispatchOTP(otp, meta.from, meta.subject);
          sendResponse({ success: true, otp, from: meta.from, subject: meta.subject });
          return;
        }
      }
      sendResponse({ error: 'No OTP found in ' + ids.length + ' messages' });
    })();
    return true;
  }

  if (message.type === 'CLEAR_BADGE') {
    setBadge('');
    return false;
  }
});

// ── Startup & install ─────────────────────────────────────────────────────────

async function restoreSession() {
  const { signedIn, userEmail } = await chrome.storage.local.get(['signedIn', 'userEmail']);
  if (signedIn) {
    await chrome.storage.session.set({ signedIn: true, userEmail });
    startAlarm();
    pollGmail().catch(() => {});
  }
}

chrome.runtime.onStartup.addListener(restoreSession);

chrome.runtime.onInstalled.addListener(restoreSession);
