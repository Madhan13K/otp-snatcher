# OTP Snatcher

A Chrome extension that automatically fetches OTP codes from your Gmail inbox and delivers them to your active tab — no tab-switching needed.

## Features

- 🔐 Signs in with your Google account via OAuth
- 📬 Polls Gmail every 10 seconds for new OTP emails
- 🔔 Shows a floating toast notification on your active tab
- 📋 Auto-copies the OTP to clipboard
- 🏷️ Shows which app sent the OTP (sender name + email subject)
- 🕐 Keeps a history of the last 10 OTPs

## Setup

See [SETUP.md](SETUP.md) for full installation and Google Cloud setup instructions.

## Privacy

- All processing happens locally in your browser
- Only email subject lines and snippets are read
- No data is sent to any external server
- OAuth token is stored in session storage only (cleared on browser close)

## Install (Developer Mode)

1. Download or clone this repo
2. Go to `chrome://extensions` → Enable **Developer Mode**
3. Click **Load unpacked** → select the `otp-snatcher` folder
4. Follow [SETUP.md](SETUP.md) to configure your Google OAuth Client ID
