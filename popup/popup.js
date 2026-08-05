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
  const statusPill    = document.getElementById('status-pill');
  const statusDot     = document.getElementById('status-dot');
  const statusPillTxt = document.getElementById('status-pill-text');

  var currentOTP = null;
  var detectedAt = null;
  var metaTimer  = null;

  chrome.runtime.sendMessage({ type: 'CLEAR_BADGE' });

  // ── Load state ──────────────────────────────────────────────────────────────

  chrome.runtime.sendMessage({ type: 'GET_STATUS' }, function (data) {
    render(data || {});
  });

  // ── Sign in ─────────────────────────────────────────────────────────────────

  btnSignin.addEventListener('click', function () {
    setStatus('Signing in…', false);
    btnSignin.disabled = true;

    chrome.identity.getAuthToken({ interactive: true }, function (token) {
      if (chrome.runtime.lastError || !token) {
        btnSignin.disabled = false;
        var msg = (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'Sign-in failed.';
        setStatus(msg, true);
        return;
      }
      chrome.runtime.sendMessage({ type: 'SIGN_IN_TOKEN', token: token }, function (res) {
        btnSignin.disabled = false;
        if (res && res.success) {
          render({ signedIn: true, userEmail: res.email });
          setStatus('', false);
        } else {
          setStatus((res && res.error) || 'Sign-in failed.', true);
        }
      });
    });
  });

  // ── Sign out ────────────────────────────────────────────────────────────────

  btnSignout.addEventListener('click', function () {
    btnSignout.disabled = true;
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
      viewSignout.hidden = false;
      viewSignin.hidden  = true;
      setPill(false);
      clearInterval(metaTimer);
      return;
    }

    viewSignout.hidden = true;
    viewSignin.hidden  = false;
    setPill(true);

    var email = data.userEmail || '';
    accountEmail.textContent = email || 'Signed in';
    avatarEl.textContent = email ? email[0].toUpperCase() : '?';

    if (data.lastError && !data.lastOTP) {
      setStatus('Error: ' + data.lastError, true);
    }

    if (data.lastOTP) {
      currentOTP = data.lastOTP;
      detectedAt = data.lastDetectedAt || Date.now();

      otpCard.hidden    = false;
      noOtp.hidden      = true;
      btnCopy.disabled  = false;

      otpValue.textContent  = data.lastOTP;
      otpApp.textContent    = data.lastAppName || 'Gmail';

      if (data.lastSubject) {
        otpSubject.textContent = data.lastSubject;
        otpSubject.hidden = false;
      } else {
        otpSubject.hidden = true;
      }

      clearInterval(metaTimer);
      updateMeta();
      metaTimer = setInterval(updateMeta, 1000);
    } else {
      currentOTP = null;
      otpCard.hidden   = true;
      noOtp.hidden     = false;
      btnCopy.disabled = true;
      clearInterval(metaTimer);
    }

    renderHistory(data.otpHistory || []);
  }

  function renderHistory(history) {
    if (!history.length) {
      historySection.hidden = true;
      return;
    }
    historySection.hidden = false;
    historyList.innerHTML = '';
    historyCount.textContent = history.length;

    var recent = history.slice().reverse().slice(0, 5);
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
      historyList.appendChild(row);
    });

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
    if (!detectedAt) return;
    var elapsed = Math.round((Date.now() - detectedAt) / 1000);
    otpMeta.textContent = formatElapsed(elapsed) + ' ago';
  }

  function setPill(online) {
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
