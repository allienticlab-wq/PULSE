function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface LegalPageContext {
  appName: string;
  appDomain: string;
  supportEmail: string;
}

function renderShell(title: string, ctx: LegalPageContext, bodyHtml: string): string {
  const safeApp = escapeHtml(ctx.appName || 'Pulse Messenger');
  const safeDomain = escapeHtml(ctx.appDomain || 'pulse.xperiserv.in');
  const safeTitle = escapeHtml(title);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle} — ${safeApp}</title>
  <meta name="robots" content="index,follow" />
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #090e1a;
      color: #e2e8f0;
      line-height: 1.65;
    }
    .wrap { max-width: 780px; margin: 0 auto; padding: 36px 20px 64px; }
    .card {
      background: #111827;
      border: 1px solid #1e293b;
      border-radius: 18px;
      padding: 28px;
    }
    h1 { margin: 0 0 8px; font-size: 26px; color: #f8fafc; }
    h2 { margin: 26px 0 8px; font-size: 17px; color: #f8fafc; }
    p, li { color: #cbd5e1; font-size: 14.5px; }
    ul, ol { padding-left: 20px; }
    a { color: #818cf8; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .meta { font-size: 12.5px; color: #94a3b8; margin-bottom: 20px; }
    .nav { display: flex; flex-wrap: wrap; gap: 14px; margin-bottom: 22px; font-size: 13px; }
    .pill {
      display: inline-block;
      background: rgba(79, 70, 229, 0.16);
      color: #a5b4fc;
      border: 1px solid rgba(99, 102, 241, 0.35);
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
    }
    .callout {
      background: rgba(244, 63, 94, 0.08);
      border: 1px solid rgba(244, 63, 94, 0.3);
      border-radius: 12px;
      padding: 14px 16px;
      margin: 16px 0;
    }
    footer { margin-top: 24px; font-size: 12.5px; color: #64748b; text-align: center; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="nav">
      <a href="/">← Back to ${safeApp}</a>
      <a href="/privacy-policy">Privacy Policy</a>
      <a href="/terms">Terms &amp; Safety</a>
      <a href="/account-deletion">Account Deletion</a>
    </div>
    <main class="card">
      <span class="pill">${safeApp} · ${safeDomain}</span>
      ${bodyHtml}
    </main>
    <footer>${safeApp} (${safeDomain}) · Package ID: in.xperiserv.pulse</footer>
  </div>
</body>
</html>`;
}

export function renderPrivacyPolicyHtml(ctx: LegalPageContext): string {
  const safeApp = escapeHtml(ctx.appName || 'Pulse Messenger');
  const safeDomain = escapeHtml(ctx.appDomain || 'pulse.xperiserv.in');
  const safeEmail = escapeHtml(ctx.supportEmail || 'info@mailsystem.xperiserv.in');

  return renderShell(
    'Privacy Policy',
    ctx,
    `<h1>Privacy Policy</h1>
    <p class="meta">Effective Date: December 2026 · Applies to ${safeApp} Web (${safeDomain}) and Android App (<code>in.xperiserv.pulse</code>)</p>

    <h2>1. Information We Collect</h2>
    <ul>
      <li><strong>Account &amp; Authentication:</strong> Your email address for passwordless one-time passcode (OTP) sign-in, plus optional profile details you choose to set (display name, @username, bio, avatar, and phone number).</li>
      <li><strong>Messages &amp; Media:</strong> Messages, polls, status stories, and attachments you send. Direct messages support client-side end-to-end encryption (ECDH P-256 + HKDF-SHA256 + AES-256-GCM) where private keys remain on your device.</li>
      <li><strong>Voice &amp; Video Calls:</strong> When you initiate or join a call, ${safeApp} uses your device camera and microphone strictly during active WebRTC sessions. Audio and video streams are transmitted peer-to-peer / via encrypted DTLS-SRTP and are not recorded on our servers.</li>
      <li><strong>Safety &amp; Moderation Reports:</strong> If you report a user or message, we store the report reason, optional notes, and referenced message context so administrators can investigate abuse.</li>
    </ul>

    <h2>2. Device Permissions (Android)</h2>
    <ul>
      <li><strong>Camera &amp; Microphone:</strong> Requested only when you place or answer a voice/video call or scan a Pulse ID QR code.</li>
      <li><strong>Notifications:</strong> Used to alert you about incoming messages, calls, and system notices.</li>
      <li><strong>File Picker:</strong> Uses Android's system file picker so you explicitly choose individual files without granting broad device storage access.</li>
    </ul>

    <h2>3. How We Use &amp; Protect Data</h2>
    <p>We use your data strictly to deliver messaging, calls, device sync, account security (such as optional two-step PIN and encrypted backups), and platform abuse prevention. All network traffic is encrypted in transit via HTTPS/TLS. We do not sell your personal information or serve third-party advertising SDKs.</p>

    <h2>4. Data Retention &amp; Account Deletion</h2>
    <p>You may delete your account and associated personal data at any time directly inside the app under <strong>Settings → Security → Delete My Account</strong>, or follow the instructions on our <a href="/account-deletion">Account &amp; Data Deletion page</a>.</p>

    <h2>5. Contact Us</h2>
    <p>For privacy questions or data requests, contact <a href="mailto:${safeEmail}">${safeEmail}</a>.</p>`,
  );
}

export function renderTermsHtml(ctx: LegalPageContext): string {
  const safeApp = escapeHtml(ctx.appName || 'Pulse Messenger');
  const safeEmail = escapeHtml(ctx.supportEmail || 'info@mailsystem.xperiserv.in');

  return renderShell(
    'Terms of Service & Community Safety',
    ctx,
    `<h1>Terms of Service &amp; Community Safety</h1>
    <p class="meta">Effective Date: December 2026 · ${safeApp}</p>

    <h2>1. Acceptable Use &amp; Zero-Tolerance Policy</h2>
    <p>${safeApp} prohibits harassment, hate speech, impersonation, spam, malware distribution, non-consensual content, and any illegal or harmful activity (including Child Sexual Abuse and Exploitation — CSAE, which is strictly forbidden and reported to authorities).</p>

    <h2>2. User Controls: Block &amp; Report</h2>
    <ul>
      <li>You can block any contact at any time from the chat info drawer or Settings → Security.</li>
      <li>You can report abusive contacts or individual messages directly inside any thread; reports are routed in real time to our moderation team for review, message removal, warning, or account suspension.</li>
    </ul>

    <h2>3. Account Enforcement</h2>
    <p>Administrators may issue official warnings, remove violating messages or groups, or suspend accounts that breach these terms. You may delete your account at any time via <a href="/account-deletion">Account Deletion</a>.</p>

    <h2>4. Contact</h2>
    <p>Report safety concerns or policy questions to <a href="mailto:${safeEmail}">${safeEmail}</a>.</p>`,
  );
}

export function renderAccountDeletionHtml(ctx: LegalPageContext): string {
  const safeApp = escapeHtml(ctx.appName || 'Pulse Messenger');
  const safeEmail = escapeHtml(ctx.supportEmail || 'info@mailsystem.xperiserv.in');

  return renderShell(
    'Account & Data Deletion',
    ctx,
    `<h1>Account &amp; Data Deletion</h1>
    <p class="meta">Google Play User Data Deletion Resource · ${safeApp} (<code>in.xperiserv.pulse</code>)</p>

    <h2>Delete Immediately Inside the App (Recommended)</h2>
    <ol>
      <li>Open ${safeApp} on Android or Web and sign in to your account via Email OTP.</li>
      <li>Go to <strong>Settings → Security</strong>.</li>
      <li>Scroll to <strong>Delete Account</strong>, type <code>DELETE</code> to confirm, and tap <strong>Permanently Delete Account</strong>.</li>
    </ol>

    <div class="callout">
      <strong>Immediate Effect:</strong> Your active sessions are revoked immediately and your account cannot be recovered once deleted.
    </div>

    <h2>What Data Is Deleted</h2>
    <ul>
      <li>Your user profile (email, @username, display name, bio, phone number, avatar).</li>
      <li>Active sessions, linked companion devices, E2EE public key bundles, and encrypted backups.</li>
      <li>Your status stories, channel subscriptions, blocked-user list, and conversation memberships.</li>
    </ul>

    <h2>Data That May Be Retained Briefly</h2>
    <p>Minimal security and abuse-prevention records (such as anonymized moderation audit logs or safety reports filed against violating accounts) may be retained as required for legal compliance and fraud prevention.</p>

    <h2>Need Assistance?</h2>
    <p>If you cannot access your account, email <a href="mailto:${safeEmail}">${safeEmail}</a> from your registered email address with the subject <strong>Account Deletion Request</strong> and our team will process it within 7 days.</p>`,
  );
}
