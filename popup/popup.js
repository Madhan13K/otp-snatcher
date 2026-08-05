/**
 * popup.js (v2)
 * Manages sign-in/out UI and displays the last detected OTP with app/subject info.
 */

document.addEventListener('DOMContentLoaded', function () {
  'use strict';

  const viewSignout  = document.getElementById('view-signout');
  const viewSignin   = document.getElementById('view-signin');
  const btnSignin    = document.getElementById('btn-signin');
  const btnSignout   = document.getElementById('btn-signout');
  const btnCopy      = document.getElementById('btn-copy');
  const accountEmail = document.getElementById('account-email');
  const avatarEl     = document.getElementById('avatar-initials');
  const otpCard      = document.getElementById('otp-card');
  const noOtp        = document.getElementById('no-otp');
  const otpValue     = document.getElementById('otp-value');
  const otpApp       = document.getElementById('otp-app');
  const otpSubject   = document.getElementById('otp-subject');
  const otpMeta      = document.getElementById('otp-meta');
  const historyList  = document.getElementById('history-list');
  const statusLine   = document.getElementById('status');

  var currentOTP = null;
  var detectedAt = null;
  var metaTimer  = null;

  // Clear badge when popup opens.
  chrome.runtime.sendMessage({ type: 'CLEAR_BADGE' });

  // ── Load current state ────────────────────────────────────────────────────

  chrome.runtime.sendMessage({ type: 'GET_STATUS' }, function (data) {
    render(data || {});
  });

  // ── Sign in ───────────────────────────────────────────────────────────────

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

  // ── Sign out ──────────────────────────────────────────────────────────────

  btnSignout.addEventListener('click', function () {
    btnSignout.disabled = true;
    chrome.runtime.sendMessage({ type: 'SIGN_OUT' }, function () {
      btnSignout.disabled = false;
      render({ signedIn: false });
      setStatus('', false);
    });
  });

  // ── Copy ──────────────────────────────────────────────────────────────────

  btnCopy.addEventListener('click', function () {
    if (!currentOTP) return;
    navigator.clipboard.writeText(currentOTP).then(function () {
      setStatus('✓ Copied!', false);
      setTimeout(function () { setStatus('', false); }, 2500);
    }).catch(function () {
      setStatus('Copy failed — select the code above', true);
    });
  });

  // ── Render ────────────────────────────────────────────────────────────────

  function render(data) {
    if (!data || !data.signedIn) {
      viewSignout.hidden = false;
      viewSignin.hidden  = true;
      clearInterval(metaTimer);
      return;
    }

    viewSignout.hidden = true;
    viewSignin.hidden  = false;

    var email = data.userEmail || '';
    accountEmail.textContent = email || 'Signed in';
    avatarEl.textContent = email ? email[0].toUpperCase() : '?';

    if (data.lastError && !data.lastOTP) {
      setStatus('Poll error: ' + data.lastError, true);
    }

    if (data.lastOTP) {
      currentOTP = data.lastOTP;
      detectedAt = data.lastDetectedAt || Date.now();

      otpCard.hidden   = false;
      noOtp.hidden     = true;
      btnCopy.disabled = false;

      otpValue.textContent   = data.lastOTP;
      otpApp.textContent     = data.lastAppName || 'Gmail';
      otpSubject.textContent = data.lastSubject || '';
      otpSubject.hidden      = !data.lastSubject;

      clearInterval(metaTimer);
      updateMeta();
      metaTimer = setInterval(updateMeta, 1000);

      // Render history.
      renderHistory(data.otpHistory || []);
    } else {
      currentOTP = null;
      otpCard.hidden   = true;
      noOtp.hidden     = false;
      btnCopy.disabled = true;
      clearInterval(metaTimer);
      renderHistory(data.otpHistory || []);
    }
  }

  function renderHistory(history) {
    if (!history.length) {
      historyList.hidden = true;
      return;
    }
    historyList.hidden = false;
    historyList.innerHTML = '';

    var heading = document.createElement('div');
    heading.className = 'history-heading';
    heading.textContent = 'Recent OTPs';
    historyList.appendChild(heading);

    // Show up to 5, most recent first (history is oldest-first).
    var recent = history.slice().reverse().slice(0, 5);
    recent.forEach(function (item) {
      var row = document.createElement('div');
      row.className = 'history-row';

      var elapsed = Math.round((Date.now() - item.detectedAt) / 1000);

      row.innerHTML =
        '<span class="h-app">' + esc(item.appName || 'Gmail') + '</span>' +
        '<span class="h-otp">' + esc(item.otp) + '</span>' +
        '<span class="h-time">' + formatElapsed(elapsed) + ' ago</span>' +
        '<button class="h-copy" data-otp="' + esc(item.otp) + '">Copy</button>';

      historyList.appendChild(row);
    });

    // Wire copy buttons.
    historyList.querySelectorAll('.h-copy').forEach(function (btn) {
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

  // ── Helpers ───────────────────────────────────────────────────────────────

  function setStatus(msg, isError) {
    statusLine.textContent = msg;
    statusLine.className = 'status-line' + (isError ? ' error' : '');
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
