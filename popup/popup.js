/**
 * popup.js (v2)
 * Manages sign-in/out UI and displays the last detected OTP with app/subject info.
 */

document.addEventListener('DOMContentLoaded', function () {
  'use strict';

  const viewSignout   = document.getElementById('view-signout');
  const viewSignin    = document.getElementById('view-signin');
  const btnSignin     = document.getElementById('btn-signin');
  const btnSignout    = document.getElementById('btn-signout');
  const btnCopy       = document.getElementById('btn-copy');
  const accountEmail  = document.getElementById('account-email');
  const avatarEl      = document.getElementById('avatar-initials');
  const otpCard       = document.getElementById('otp-card');
  const noOtp         = document.getElementById('no-otp');
  const otpValue      = document.getElementById('otp-value');
  const otpApp        = document.getElementById('otp-app');
  const otpSubject    = document.getElementById('otp-subject');
  const otpMeta       = document.getElementById('otp-meta');
  const historySection = document.getElementById('history-section');
  const historyList   = document.getElementById('history-list');
  const historyCount  = document.getElementById('history-count');
  const statusLine    = document.getElementById('status');
  const btnTest       = document.getElementById('btn-test');
  const otpCountdownBar = document.getElementById('otp-countdown-bar');
  const statusDot     = document.getElementById('status-dot');
  const statusPillTxt = document.getElementById('status-pill-text');

  var currentOTP  = null;
  var detectedAt  = null;
  var metaTimer   = null;
  var expiryTimer = null;

  var OTP_TTL_MS = 30000;

  chrome.runtime.sendMessage({ type: 'CLEAR_BADGE' });

  // ── Load state ──────────────────────────────────────────────────────────────

  chrome.runtime.sendMessage({ type: 'GET_STATUS' }, function (data) {
    render(data || {});
  });

  // Refresh every 2s so countdown bar stays smooth and expired OTPs disappear.
  expiryTimer = setInterval(function () {
    chrome.runtime.sendMessage({ type: 'GET_STATUS' }, function (data) {
      if (data) render(data);
    });
  }, 2000);

  // ── Sign in ─────────────────────────────────────────────────────────────────

  btnSignin.addEventListener('click', function () {
    // Open the dedicated sign-in page in a new tab.
    // getAuthToken({ interactive:true }) only works reliably from a full
    // extension page (not a popup which Chrome closes mid-OAuth).
    chrome.tabs.create({ url: chrome.runtime.getURL('signin.html') });
    window.close();
  });

  // ── Sign out ────────────────────────────────────────────────────────────────

  btnSignout.addEventListener('click', function () {
    btnSignout.disabled = true;
    clearInterval(expiryTimer);
    chrome.runtime.sendMessage({ type: 'SIGN_OUT' }, function () {
      btnSignout.disabled = false;
      render({ signedIn: false });
      setStatus('', false);
    });
  });

  // ── Force check ───────────────────────────────────────────────────────────

  btnTest.addEventListener('click', function () {
    btnTest.disabled = true;
    btnTest.textContent = '⏳ Checking…';
    setStatus('', false);
    chrome.runtime.sendMessage({ type: 'FORCE_POLL' }, function (res) {
      btnTest.disabled = false;
      btnTest.textContent = '🔍 Force Check Now';
      if (!res) {
        setStatus('No response from service worker — reload extension', true);
      } else if (res.success) {
        setStatus('✓ Found OTP: ' + res.otp + ' from ' + res.from, false);
        chrome.runtime.sendMessage({ type: 'GET_STATUS' }, function (data) {
          render(data || {});
        });
      } else {
        setStatus(res.error || 'No OTP found', true);
      }
    });
  });

  // ── Copy ────────────────────────────────────────────────────────────────────

  btnCopy.addEventListener('click', function () {
    if (!currentOTP) return;
    navigator.clipboard.writeText(currentOTP).then(function () {
      btnCopy.textContent = '✓ Copied!';
      setStatus('OTP copied to clipboard', false);
      setTimeout(function () {
        btnCopy.textContent = 'Copy OTP';
        setStatus('', false);
      }, 2000);
    }).catch(function () {
      setStatus('Copy failed — select the code manually', true);
    });
  });

  // ── Render ──────────────────────────────────────────────────────────────────

  function render(data) {
    if (!data || !data.signedIn) {
      if (viewSignout) viewSignout.hidden = false;
      if (viewSignin)  viewSignin.hidden  = true;
      setPill(false);
      clearInterval(metaTimer);
      return;
    }

    if (viewSignout) viewSignout.hidden = true;
    if (viewSignin)  viewSignin.hidden  = false;
    setPill(true);

    var email = data.userEmail || '';
    if (accountEmail) accountEmail.textContent = email || 'Signed in';
    if (avatarEl)     avatarEl.textContent = email ? email[0].toUpperCase() : '?';

    if (data.lastError && !data.lastOTP) {
      setStatus('Error: ' + data.lastError, true);
    }

    if (data.lastOTP) {
      currentOTP = data.lastOTP;
      detectedAt = data.lastDetectedAt || Date.now();

      // Treat OTP as expired if older than OTP_TTL_MS.
      var age = Date.now() - detectedAt;
      if (age > OTP_TTL_MS) {
        currentOTP = null;
        if (otpCard)  otpCard.hidden   = true;
        if (noOtp)    noOtp.hidden     = false;
        if (btnCopy)  btnCopy.disabled = true;
        clearInterval(metaTimer);
        renderHistory(data.otpHistory || []);
        return;
      }

      if (otpCard)   otpCard.hidden   = false;
      if (noOtp)     noOtp.hidden     = true;
      if (btnCopy)   btnCopy.disabled = false;

      if (otpValue)   otpValue.textContent = data.lastOTP;
      if (otpApp)     otpApp.textContent   = data.lastAppName || 'Gmail';

      if (otpSubject) {
        if (data.lastSubject) {
          otpSubject.textContent = data.lastSubject;
          otpSubject.hidden = false;
        } else {
          otpSubject.hidden = true;
        }
      }

      clearInterval(metaTimer);
      updateMeta();
      metaTimer = setInterval(updateMeta, 1000);
    } else {
      currentOTP = null;
      if (otpCard)  otpCard.hidden   = true;
      if (noOtp)    noOtp.hidden     = false;
      if (btnCopy)  btnCopy.disabled = true;
      clearInterval(metaTimer);
    }

    renderHistory(data.otpHistory || []);
  }

  function renderHistory(history) {
    var fresh = (history || []).filter(function (e) {
      return (Date.now() - e.detectedAt) < OTP_TTL_MS;
    });
    if (!fresh.length) {
      if (historySection) historySection.hidden = true;
      return;
    }
    if (historySection) historySection.hidden = false;
    if (historyList) historyList.innerHTML = '';
    if (historyCount) historyCount.textContent = fresh.length;

    var recent = fresh.slice(0, 5);
    recent.forEach(function (item) {
      var elapsed = Math.round((Date.now() - item.detectedAt) / 1000);
      var row = document.createElement('div');
      row.className = 'history-item';
      row.innerHTML =
        '<div class="h-app-dot"></div>' +
        '<span class="h-app">' + esc(item.appName || 'Gmail') + '</span>' +
        '<span class="h-code">' + esc(item.otp) + '</span>' +
        '<span class="h-time">' + formatElapsed(elapsed) + '</span>' +
        '<button class="h-copy-btn" data-otp="' + esc(item.otp) + '">Copy</button>';
      if (historyList) historyList.appendChild(row);
    });

    if (!historyList) return;
    historyList.querySelectorAll('.h-copy-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var code = btn.getAttribute('data-otp');
        navigator.clipboard.writeText(code).then(function () {
          btn.textContent = '✓';
          setTimeout(function () { btn.textContent = 'Copy'; }, 1500);
        }).catch(function () {});
      });
    });
  }

  function updateMeta() {
    if (!detectedAt || !otpMeta) return;
    var elapsed = Math.round((Date.now() - detectedAt) / 1000);
    otpMeta.textContent = formatElapsed(elapsed) + ' ago';
    if (otpCountdownBar) {
      var pct = Math.max(0, 100 - (elapsed / (OTP_TTL_MS / 1000)) * 100);
      otpCountdownBar.style.width = pct + '%';
    }
  }

  function setPill(online) {
    if (!statusDot || !statusPillTxt) return;
    if (online) {
      statusDot.classList.remove('offline');
      statusPillTxt.textContent = 'Active';
    } else {
      statusDot.classList.add('offline');
      statusPillTxt.textContent = 'Offline';
    }
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────

  function setStatus(msg, isError) {
    if (!statusLine) return;
    statusLine.textContent = msg;
    statusLine.className = 'status-bar' + (isError ? ' error' : '');
  }

  function formatElapsed(s) {
    if (s < 60)   return s + 's';
    if (s < 3600) return Math.floor(s / 60) + 'm';
    return Math.floor(s / 3600) + 'h';
  }

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
});
