/**
 * offscreen.js
 * Clipboard write using execCommand — works without a user gesture,
 * unlike navigator.clipboard.writeText which requires one.
 */

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'WRITE_CLIPBOARD') {
    try {
      const ta = document.createElement('textarea');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
      ta.value = message.text;
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      sendResponse({ success: ok });
    } catch (err) {
      console.warn('[OTP Snatcher offscreen] execCommand failed:', err);
      sendResponse({ success: false });
    }
    return false;
  }
});
