# Publishing Pulse Messenger on Google Play Store

Everything required by Google Play Console for **`in.xperiserv.pulse`** (`https://pulse.xperiserv.in`) is now built into this repository.

---

## 1. Prerequisites
- A **Google Play Developer account** ($25 one-time registration at https://play.google.com/console).
- Your live HTTPS server deployed at **`https://pulse.xperiserv.in`** (with Email OTP SMTP working).

---

## 2. Generate Your Play Store Upload Key & Build the Signed `.aab`

Google Play requires a signed **Android App Bundle (`.aab`)** built against **API 35** (already configured in `android/app/build.gradle.kts`).

### A. Create your Upload Keystore (one time)
Run on your computer (with JDK installed):
```bash
bash scripts/generate-android-keystore.sh pulse-upload.jks pulse-upload
```
Save `pulse-upload.jks` safely offline (never commit it to Git).

### B. Add 4 GitHub Secrets for Automatic Play Store Builds
In your GitHub repository → **Settings → Secrets and variables → Actions**, add:
| Secret Name | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Base64 output from the script above |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password you chose |
| `ANDROID_KEY_ALIAS` | `pulse-upload` |
| `ANDROID_KEY_PASSWORD` | Key password you chose |

### C. Trigger the Signed Release Build
1. Go to GitHub → **Actions → Build Pulse Android APK & AAB → Run workflow**.
2. Set `app_url = https://pulse.xperiserv.in`, `version_name = 1.0.0`, `version_code = 1`.
3. Download **`pulse-android-release`**, which contains:
   - `app-release.aab` → **Upload this file to Google Play Console**
   - `mapping.txt` → Upload under Play Console → App bundle explorer → Deobfuscation file

---

## 3. Store Listing Assets (Ready in `/play-store/`)

| Play Console Field | Ready Value / File |
|---|---|
| **App name** | `Pulse Messenger` |
| **Package ID** | `in.xperiserv.pulse` |
| **Category** | `Communication` |
| **Short description (≤ 80 chars)** | `Fast, secure real-time messaging, groups, and HD voice & video calls.` |
| **Full description** | `Pulse Messenger delivers fast, private communication with passwordless Email OTP login, end-to-end encrypted direct messages, rich media sharing, group chats, polls, status updates, channels, custom chat wallpapers, and resilient voice & video calls.` |
| **App Icon (512 × 512 PNG)** | `play-store/app-icon-512x512.png` |
| **Feature Graphic (1024 × 500 PNG)** | `play-store/feature-graphic-1024x500.png` |
| **Phone Screenshots (min 2)** | Capture 2–4 screenshots of Chats, Thread, Calls, and Settings from your Android phone |

---

## 4. Required Play Console Policy URLs (Already Live on Your Server)

Paste these exact URLs in Play Console → **App content**:

- **Privacy Policy URL:** `https://pulse.xperiserv.in/privacy-policy`
- **Account & Data Deletion URL:** `https://pulse.xperiserv.in/account-deletion`
- **Terms & Community Safety URL:** `https://pulse.xperiserv.in/terms`

In-app account deletion is already built into **Settings → Security → Delete My Account**.

---

## 5. Exact Answers for Google Play Console Forms

### A. Data Safety Form
- **Does your app collect or share any of the required user data types?** → **Yes**
- **Is all of the user data collected by your app encrypted in transit?** → **Yes** (HTTPS/TLS enforced)
- **Do you provide a way for users to request that their data is deleted?** → **Yes** (In-app + `https://pulse.xperiserv.in/account-deletion`)
- **Data types collected (App functionality & Account management — NOT shared with third parties / NOT sold):**
  - Personal info: **Email address**, **Name** (optional Phone number)
  - Messages: **Other in-app messages**
  - Photos and videos / Audio / Files and docs: **User-uploaded attachments (optional)**
  - App activity / Diagnostics: **None shared for advertising**

### B. App Access (Important for Email OTP Login!)
Under **App content → App access**, select **All or some functionality is restricted** and provide instructions for Google Play reviewers:
- Explain that sign-in uses passwordless Email OTP.
- Provide a dedicated reviewer email inbox OR temporarily pre-create a test account and explain how the reviewer can sign in with any email address to receive the 6-digit OTP code.

### C. User-Generated Content (UGC) & Child Safety Standards
- Confirm that Pulse includes:
  - In-app **Report Contact** and **Report Message** actions routed to the Admin Moderation Dashboard
  - In-app **Block Contact** controls
  - Published community safety policy at `https://pulse.xperiserv.in/terms`

### D. Advertising ID & Permissions
- **Does your app use Advertising ID?** → **No**
- **Permissions declared:** Camera & Microphone (only for user-initiated WebRTC calls & QR scan), Notifications (message/call alerts). No broad storage permissions are requested (uses Android's system file picker).

---

## 6. Connect Play App Signing SHA-256 for Verified App Links

After uploading your first `.aab` to Google Play Console:
1. Open Play Console → **Setup → App signing**.
2. Copy the **SHA-256 certificate fingerprint** under *App signing key certificate*.
3. Add it to your Easypanel environment variables:
   ```env
   ANDROID_PACKAGE_NAME=in.xperiserv.pulse
   ANDROID_SHA256_FINGERPRINTS=YOUR_PLAY_APP_SIGNING_SHA256
   ```
4. Verify `https://pulse.xperiserv.in/.well-known/assetlinks.json` returns your package name and fingerprint.

---

## 7. Testing & Production Release

1. **New Personal Play Console Accounts:** Google Play requires a **Closed Testing** track with at least **12 testers opted in for 14 continuous days** before applying for Production access.
2. Upload `app-release.aab` to **Testing → Closed testing**, invite 12+ testers via email list, and keep the track active for 14 days.
3. Once approved, click **Apply for Production → Publish**.
4. Paste your live Google Play link (`https://play.google.com/store/apps/details?id=in.xperiserv.pulse`) into **Admin Dashboard → App & Android → Android APK / Play Store Link** so web users see a direct Play Store button!
