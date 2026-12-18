# Deploying Pulse (`pulse.allienticlab.in`) on Easypanel

Pulse runs as a self-contained Docker service (Express API + Socket.IO + Vite web app) backed by PostgreSQL, server-side Email OTP authentication via **Zoho Mail SMTP**, and a persistent upload volume. **No Google or Firebase Auth setup is required.**

---

## Prerequisites

1. A Linux VPS running **Easypanel** (2 vCPU / 2 GB RAM minimum recommended).
2. DNS `A` record pointing **`pulse.allienticlab.in`** to your VPS public IP address.
3. A **Zoho Mail** mailbox (for example `noreply@allienticlab.in`) with a **Zoho App Password** generated under **Zoho Accounts -> Security -> App Passwords**.
4. This repository pushed to GitHub (or GitLab / Bitbucket).

---

## Step 1: Create PostgreSQL in Easypanel

1. In Easypanel, click **New Project** and name it `pulse`.
2. Inside the `pulse` project, click **+ Service -> Postgres**:
   - Service name: `postgres`
   - Database name: `pulse`
   - User: `pulse`
   - Password: generate a strong password.
3. Click **Create** and copy the **Internal Connection URL**, e.g.:
   ```text
   postgres://pulse:YOUR_STRONG_PASSWORD@pulse_postgres:5432/pulse
   ```

---

## Step 2: Create the Pulse Web Service

1. Inside the `pulse` project, click **+ Service -> App** and name it `web`.
2. Under **Source**:
   - Connect your repository and `main` branch.
   - Build Method: **Dockerfile** (uses `/Dockerfile`).
3. Under **Environment**, paste:
   ```env
   NODE_ENV=production
   PORT=3000
   APP_URL=https://pulse.allienticlab.in
   ADMIN_EMAIL=swayamsiddhantn@gmail.com
   SETTINGS_ENCRYPTION_KEY=replace-with-a-long-random-secret-key-32-chars
   DATABASE_URL=postgres://pulse:YOUR_STRONG_PASSWORD@pulse_postgres:5432/pulse
   DATABASE_SSL=false
   AUTO_MIGRATE=true
   UPLOAD_DIR=/data/uploads

   # Zoho Mail SMTP (use smtp.zoho.in for India DC or smtp.zoho.com for Global DC)
   SMTP_HOST=smtp.zoho.in
   SMTP_PORT=465
   SMTP_SECURE=true
   SMTP_USER=noreply@allienticlab.in
   SMTP_PASS=your-zoho-app-password
   SMTP_FROM_NAME=Pulse Messenger
   SMTP_FROM_EMAIL=noreply@allienticlab.in

   # Optional: coturn TURN relay for WebRTC voice & video calls behind strict NATs
   TURN_URL=
   TURN_USERNAME=
   TURN_CREDENTIAL=
   ```
   > **Tip:** Once signed in as admin, you can also update Zoho SMTP host, port, username, App Password, and run live test emails anytime from **Admin Dashboard -> SMTP & Zoho** (the password is encrypted with AES-256-GCM inside PostgreSQL).

4. Under **Mounts (Storage)**, attach a persistent volume for media uploads:
   - Type: **Volume**
   - Name: `pulse-uploads`
   - Mount Path: `/data/uploads`

5. Under **Domains**:
   - Click **Add Domain**, enter **`pulse.allienticlab.in`**, Port **`3000`**, and enable **HTTPS (Let's Encrypt)**.
   - Easypanel's Traefik proxy automatically upgrades Socket.IO WebSocket connections over HTTPS.

6. Click **Deploy**.
   - On startup, `AUTO_MIGRATE=true` automatically pushes the Drizzle PostgreSQL schema (`npm run db:push`) before booting Express + Socket.IO.

---

## Step 3: Verify Deployment & Admin Dashboard

1. Check service health:
   - `https://pulse.allienticlab.in/api/health` -> `{"ok":true,"service":"pulse-api",...}`
   - `https://pulse.allienticlab.in/api/ready` -> `{"ok":true,"db":"connected",...}`
2. Visit **`https://pulse.allienticlab.in`**, enter your admin email (`swayamsiddhantn@gmail.com`), and verify the 6-digit code delivered via Zoho Mail.
3. Open the **Admin** shield tab in the navigation rail to:
   - Test live Zoho SMTP delivery (**SMTP & Zoho -> Send Test Email**),
   - Manage user roles, suspensions, and active sessions,
   - Configure registration policy, max upload size, and maintenance notices,
   - Review safety reports, groups/channels, and immutable admin audit logs.

---

## Optional: Reliable WebRTC Calls Behind Strict Networks (coturn)

Voice and video calls work over STUN out of the box. For guaranteed connectivity behind strict cellular or corporate NATs:

1. Deploy `coturn/coturn` with UDP/TCP ports `3478` and `5349` open.
2. Add `TURN_URL=turn:turn.allienticlab.in:3478`, `TURN_USERNAME`, and `TURN_CREDENTIAL` to Easypanel's Environment tab and redeploy `web`.
