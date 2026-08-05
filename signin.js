/**
 * signin.js
 * Runs in the dedicated sign-in tab. Calls getAuthToken with interactive:true
 * — this works because it's a full extension page (not a popup), so Chrome
 * keeps it open while the OAuth consent dialog runs.
 */

document.addEventListener('DOMContentLoaded', function () {
  var btn    = document.getElementById('btn');
  var status = document.getElementById('status');

  // Auto-trigger on page load so user just sees the Google dialog immediately.
  doSignIn();

  btn.addEventListener('click', doSignIn);

  function doSignIn() {
    btn.disabled = true;
    status.textContent = 'Opening Google sign-in…';
    status.className = 'status';

    chrome.identity.getAuthToken({ interactive: true }, function (token) {
      if (chrome.runtime.lastError || !token) {
        btn.disabled = false;
        status.textContent = (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'Sign-in failed.';
        status.className = 'status error';
        return;
      }

      status.textContent = 'Signed in! Setting up…';

      chrome.runtime.sendMessage({ type: 'SIGN_IN_TOKEN', token: token }, function (res) {
        if (res && res.success) {
          status.textContent = '✓ Connected as ' + (res.email || 'your account') + '. You can close this tab.';
          status.className = 'status';
          btn.textContent = '✓ Signed in';
          // Close this tab after 2 seconds.
          setTimeout(function () { window.close(); }, 2000);
        } else {
          btn.disabled = false;
          status.textContent = (res && res.error) || 'Setup failed. Try again.';
          status.className = 'status error';
        }
      });
    });
  }
});
