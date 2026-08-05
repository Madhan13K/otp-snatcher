# OTP Snatcher

A Chrome extension that automatically detects OTP codes from your Gmail inbox and delivers them to your active tab — no tab-switching needed.

## Features

- Signs in with your Google account via OAuth
- Polls Gmail every 30 seconds for new OTP emails
- Shows a floating toast notification on your active tab
- Auto-copies the OTP to clipboard
- Shows which app sent the OTP (sender name + email subject)
- Keeps a history of recent OTPs (visible for 30 seconds)

## Privacy

- All processing happens locally in your browser
- Full email content is fetched locally to extract the OTP code — no content is stored or transmitted beyond your browser
- No data is sent to any external server (only the Gmail API is called)
- OAuth token is managed by Chrome's identity API and never stored by the extension

## Install from Chrome Web Store

*(Link will be added once published)*

## Developer Install

1. Clone this repo
2. Go to `chrome://extensions` → enable **Developer Mode**
3. Click **Load unpacked** → select the `otp-snatcher` folder
4. See [SETUP.md](SETUP.md) to configure your own Google OAuth credentials
