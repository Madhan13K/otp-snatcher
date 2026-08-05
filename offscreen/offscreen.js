/**
 * offscreen.js
 * Minimal offscreen document used only for clipboard writes (Chrome 116+).
 * Receives WRITE_CLIPBOARD from the service worker, writes to clipboard,
 * replies with success/failure.
 */

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'WRITE_CLIPBOARD') {
    navigator.clipboard.writeText(message.text)
      .then(() => sendResponse({ success: true }))
      .catch((err) => {
        console.warn('[OTP Snatcher offscreen] clipboard write failed:', err);
        sendResponse({ success: false });
      });
    return true; // keep channel open for async response
  }
});
