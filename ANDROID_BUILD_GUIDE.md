# Pulse Messenger — Web to Android App Build Guide

Your repository includes a complete, production-ready native Kotlin Android wrapper in `/android/` configured for **`https://pulse.xperiserv.in`** (Package ID: **`in.xperiserv.pulse`**) with:

- Full-screen native splash screen & adaptive launcher icons
- WebRTC Voice & Video Call camera/microphone permission bridge
- Native Android file picker for sending photos, videos, voice notes, and documents
- Native download manager for chat attachments
- Verified HTTPS App Links (`https://pulse.xperiserv.in/?u=username`) & `pulse://user/@username` QR deep links
- Strict HTTPS-only security (`usesCleartextTraffic="false"`) and verified origin isolation

---

## Option 1: Build an Installable APK Automatically in GitHub (No Android Studio Required)

1. Push this repository to GitHub.
2. Open your GitHub repository → **Actions** tab → **Build Pulse Android APK & AAB** → click **Run workflow**.
3. Wait ~2 minutes, then download the **`pulse-android-debug-apk`** artifact and install `app-debug.apk` directly on any Android phone.

### Optional: Build a Play Store Signed Release APK / AAB in GitHub Actions
Add these 4 repository secrets under **GitHub → Settings → Secrets and variables → Actions**:
- `ANDROID_KEYSTORE_BASE64` — Base64-encoded `.jks` keystore (`base64 -w 0 pulse-release.jks`)
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

---

## Option 2: Build Locally in Android Studio

1. Open **Android Studio** → **Open** → select the `/android` folder inside this repository.
2. Let Gradle sync automatically (uses Gradle 8.7 & JDK 17).
3. To install on a connected Android phone, click **Run ▶**.
4. To export a standalone APK or Play Store bundle:
   - **Build → Generate Signed App Bundle / APK…**

---

## Option 3: Enable Verified Android App Links & Distribute Inside Pulse

1. Extract your signing key's SHA-256 fingerprint:
   ```bash
   keytool -list -v -keystore pulse-release.jks -alias your-alias
   ```
2. Set these environment variables on your Easypanel server:
   ```env
   ANDROID_PACKAGE_NAME=in.xperiserv.pulse
   ANDROID_SHA256_FINGERPRINTS=AA:BB:CC:...
   ```
   Your server automatically publishes `https://pulse.xperiserv.in/.well-known/assetlinks.json`.
3. Upload your APK (or Google Play listing URL) and paste the HTTPS link into **Admin Dashboard → App & Android → Android APK / Play Store URL** so users see a direct Android download button inside Pulse.
