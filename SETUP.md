# OTP Snatcher — Google Cloud Setup Guide

Before the extension can fetch emails, you need a Google OAuth Client ID.
This is a one-time setup that takes about 5 minutes.

---

## Step 1 — Get your Extension ID

1. Open Chrome and go to: chrome://extensions
2. Enable **Developer Mode** (top-right toggle if not already on)
3. Click **Load unpacked** and select the `otp-snatcher/` folder
4. Find "OTP Snatcher" in the list and copy the **ID** shown beneath the name
   - It looks like: `abcdefghijklmnopabcdefghijklmnop`
   - Keep this handy for Step 3

---

## Step 2 — Create a Google Cloud Project

1. Go to: https://console.cloud.google.com/
2. Click the project dropdown (top-left, next to "Google Cloud") → **New Project**
3. Name it anything (e.g. "OTP Snatcher") → **Create**
4. Make sure your new project is selected in the dropdown

---

## Step 3 — Enable the Gmail API

1. In the left sidebar go to **APIs & Services** → **Library**
2. Search for **Gmail API** → click it → click **Enable**

---

## Step 4 — Configure the OAuth Consent Screen

1. Go to **APIs & Services** → **OAuth consent screen**
2. Choose **External** → **Create**
3. Fill in:
   - App name: `OTP Snatcher`
   - User support email: your email
   - Developer contact: your email
4. Click **Save and Continue**
5. On the **Scopes** step → click **Add or Remove Scopes**
6. Search for `gmail.readonly` → check it → click **Update** → **Save and Continue**
7. On the **Test users** step → click **Add Users** → add your Gmail address → **Save and Continue**
8. Click **Back to Dashboard**

> Note: The app stays in "Testing" mode which is fine for personal use.
> Only the test users you add can sign in.

---

## Step 5 — Create OAuth Credentials

1. Go to **APIs & Services** → **Credentials**
2. Click **+ Create Credentials** → **OAuth client ID**
3. Application type: **Chrome Extension**
4. Name: `OTP Snatcher`
5. **Item ID**: paste your extension ID from Step 1
6. Click **Create**
7. A dialog shows your **Client ID** — copy it
   - It looks like: `123456789-abcdefgh.apps.googleusercontent.com`

---

## Step 6 — Add the Client ID to the Extension

1. Open `otp-snatcher/manifest.json` in any text editor
2. Find this line:
   ```
   "client_id": "YOUR_CLIENT_ID.apps.googleusercontent.com",
   ```
3. Replace `YOUR_CLIENT_ID.apps.googleusercontent.com` with your actual Client ID
4. Save the file

---

## Step 7 — Reload the Extension

1. Go back to chrome://extensions
2. Find OTP Snatcher and click the **↺ refresh icon**
3. Click the 🔐 extension icon in your toolbar
4. Click **Sign in with Google**
5. Select your Google account → Grant permission
6. Done! The extension now polls your Gmail every 10 seconds for OTP emails

---

## Testing

Send yourself an email with the subject or body containing text like:
- "Your OTP is 123456"
- "Verification code: 789012"
- "Use code 4521 to sign in"

Within 10 seconds, a toast will appear on your active tab with the OTP,
and it will be copied to your clipboard automatically.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| "Sign-in failed" | Make sure Client ID is pasted correctly in manifest.json and extension was reloaded |
| "Sign-in failed" with redirect error | Verify the extension ID in Google Cloud matches the one on chrome://extensions |
| No toast appears | Make sure you added your email as a Test User in Step 4 |
| Extension not loading | Check chrome://extensions for error details |
| OTP not detected | The email must be received within the last 2 minutes and be unread |

---

## Privacy

- The extension only reads email subject lines and snippets (first ~100 characters)
- No email content is stored or transmitted anywhere
- The OAuth token stays in your browser's session storage (cleared on browser close)
- All processing happens locally — nothing leaves your machine except the Gmail API call
