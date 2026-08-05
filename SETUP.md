# OTP Snatcher — Developer Setup Guide

This guide is for developers who want to self-host the extension with their own Google OAuth credentials.

**If you installed from the Chrome Web Store, no setup is needed — just install and sign in.**

---

## Step 1 — Get your Extension ID

1. Go to `chrome://extensions` and enable **Developer Mode**
2. Click **Load unpacked** → select the `otp-snatcher/` folder
3. Copy the **Extension ID** shown beneath the extension name

---

## Step 2 — Create a Google Cloud Project

1. Go to [https://console.cloud.google.com/](https://console.cloud.google.com/)
2. Create a new project (e.g. "OTP Snatcher")

---

## Step 3 — Enable the Gmail API

1. Go to **APIs & Services** → **Library**
2. Search for **Gmail API** → Enable it

---

## Step 4 — Configure the OAuth Consent Screen

1. Go to **APIs & Services** → **OAuth consent screen**
2. Choose **External** → **Create**
3. Fill in App name, support email, and developer contact
4. Add scope: `https://www.googleapis.com/auth/gmail.readonly`
5. Add scope: `https://www.googleapis.com/auth/userinfo.email`
6. Add your Gmail address as a **Test User**

> For production/store publishing, submit the consent screen for Google verification.
> This requires a privacy policy URL and takes several days to weeks.

---

## Step 5 — Create OAuth Credentials

1. Go to **APIs & Services** → **Credentials**
2. Click **+ Create Credentials** → **OAuth client ID**
3. Application type: **Chrome Extension**
4. **Item ID**: paste your Extension ID from Step 1
5. Click **Create** and copy the **Client ID**

---

## Step 6 — Add the Client ID to the Extension

1. Open `manifest.json`
2. Replace the existing `client_id` value under `"oauth2"` with your Client ID
3. Save and reload the extension in `chrome://extensions`

---

## Testing

Send yourself an email with subject or body containing:
- "Your OTP is 123456"
- "Verification code: 789012"
- "Your one-time passcode is 4521"

Within 30 seconds a toast will appear on your active tab with the OTP copied to clipboard.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| "Sign-in failed" | Check Client ID is correct in manifest.json and extension was reloaded |
| Redirect error on sign-in | Verify the extension ID in Google Cloud matches `chrome://extensions` |
| "Access blocked" on sign-in | Your email is not added as a Test User, or the OAuth app needs Google verification |
| No toast appears | Make sure you're on a regular webpage (not chrome:// pages) |
| OTP not detected | Email must arrive after sign-in; the extension only processes new emails |
| OTP disappears quickly | OTPs expire after 30 seconds — this is intentional for security |
