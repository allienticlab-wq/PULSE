import crypto from 'node:crypto';
import nodemailer from 'nodemailer';

export interface ResolvedSmtpConfig {
  configured: boolean;
  source: 'database' | 'env' | 'unconfigured';
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromName: string;
  fromEmail: string;
}

const FALLBACK_KEY_MATERIAL = crypto.randomBytes(32);

function deriveSettingsCipherKey(): Buffer {
  const secret =
    process.env['SETTINGS_ENCRYPTION_KEY']?.trim() ||
    process.env['SESSION_SECRET']?.trim() ||
    process.env['DATABASE_URL']?.trim() ||
    process.env['SQL_PASSWORD']?.trim();

  if (secret) {
    return crypto.createHash('sha256').update(`pulse-smtp-key-v1:${secret}`).digest();
  }
  return FALLBACK_KEY_MATERIAL;
}

export function encryptSecret(plaintext: string): string {
  const key = deriveSettingsCipherKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(encoded: string | null | undefined): string {
  if (!encoded) return '';
  try {
    const parts = encoded.split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') return '';
    const key = deriveSettingsCipherKey();
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const ct = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function resolveSmtpFromSettingsAndEnv(dbRow: {
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPassEnc: string | null;
  smtpFromName: string;
  smtpFromEmail: string;
}): ResolvedSmtpConfig {
  const dbPass = decryptSecret(dbRow.smtpPassEnc);
  if (dbRow.smtpHost.trim() && dbRow.smtpUser.trim() && dbPass) {
    return {
      configured: true,
      source: 'database',
      host: dbRow.smtpHost.trim(),
      port: dbRow.smtpPort || 465,
      secure: Boolean(dbRow.smtpSecure),
      user: dbRow.smtpUser.trim(),
      pass: dbPass,
      fromName: dbRow.smtpFromName.trim() || 'Pulse Messenger',
      fromEmail: dbRow.smtpFromEmail.trim() || dbRow.smtpUser.trim(),
    };
  }

  const envHost = process.env['SMTP_HOST']?.trim() || '';
  const envUser = process.env['SMTP_USER']?.trim() || '';
  const envPass = process.env['SMTP_PASS']?.trim() || '';
  if (envHost && envUser && envPass) {
    const envPort = Number(process.env['SMTP_PORT'] ?? 465);
    const envSecure =
      process.env['SMTP_SECURE'] !== undefined
        ? process.env['SMTP_SECURE'] === 'true'
        : envPort === 465;
    return {
      configured: true,
      source: 'env',
      host: envHost,
      port: Number.isFinite(envPort) && envPort > 0 ? envPort : 465,
      secure: envSecure,
      user: envUser,
      pass: envPass,
      fromName: process.env['SMTP_FROM_NAME']?.trim() || dbRow.smtpFromName || 'Pulse Messenger',
      fromEmail: process.env['SMTP_FROM_EMAIL']?.trim() || envUser,
    };
  }

  return {
    configured: false,
    source: 'unconfigured',
    host: dbRow.smtpHost.trim() || 'smtp.zoho.in',
    port: dbRow.smtpPort || 465,
    secure: Boolean(dbRow.smtpSecure),
    user: dbRow.smtpUser.trim(),
    pass: '',
    fromName: dbRow.smtpFromName.trim() || 'Pulse Messenger',
    fromEmail: dbRow.smtpFromEmail.trim(),
  };
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildTransporter(config: ResolvedSmtpConfig) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: {
      user: config.user,
      pass: config.pass,
    },
    connectionTimeout: 12_000,
    greetingTimeout: 12_000,
    socketTimeout: 15_000,
  });
}

export async function sendOtpEmail(input: {
  smtp: ResolvedSmtpConfig;
  to: string;
  code: string;
  appName: string;
  appDomain: string;
}): Promise<void> {
  if (!input.smtp.configured) {
    throw new Error('SMTP is not configured.');
  }

  const transporter = buildTransporter(input.smtp);
  const safeAppName = escapeHtml(input.appName || 'Pulse');
  const safeDomain = escapeHtml(input.appDomain || 'pulse.allienticlab.in');
  const spacedCode = `${input.code.slice(0, 3)} ${input.code.slice(3)}`;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background:#f8fafc; padding:32px 16px; color:#0f172a;">
      <div style="max-width:460px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:16px; padding:32px;">
        <div style="display:flex; align-items:center; gap:10px; margin-bottom:20px;">
          <div style="width:32px; height:32px; border-radius:8px; background:#4f46e5; color:#ffffff; font-weight:700; font-size:16px; line-height:32px; text-align:center;">P</div>
          <span style="font-weight:700; font-size:18px; letter-spacing:-0.02em;">${safeAppName}</span>
        </div>
        <h1 style="font-size:20px; font-weight:600; margin:0 0 8px 0; color:#0f172a;">Your sign-in verification code</h1>
        <p style="font-size:14px; line-height:1.6; color:#475569; margin:0 0 24px 0;">
          Enter this one-time code on <strong>${safeDomain}</strong> to sign in securely. The code expires in 10 minutes.
        </p>
        <div style="background:#f1f5f9; border:1px solid #e2e8f0; border-radius:12px; padding:18px; text-align:center; font-family:'JetBrains Mono', ui-monospace, monospace; font-size:30px; font-weight:700; letter-spacing:0.22em; color:#0f172a;">
          ${escapeHtml(spacedCode)}
        </div>
        <p style="font-size:12px; line-height:1.6; color:#64748b; margin:24px 0 0 0;">
          If you did not request this code, you can safely ignore this email. Never share your verification code with anyone.
        </p>
      </div>
    </div>
  `.trim();

  await transporter.sendMail({
    from: `"${input.smtp.fromName}" <${input.smtp.fromEmail}>`,
    to: input.to,
    subject: `${input.code} is your ${input.appName} verification code`,
    text: `Your ${input.appName} (${input.appDomain}) verification code is ${input.code}. It expires in 10 minutes. If you did not request this code, ignore this email.`,
    html,
  });
}

export async function sendTestSmtpEmail(input: {
  smtp: ResolvedSmtpConfig;
  to: string;
  appName: string;
  appDomain: string;
}): Promise<void> {
  if (!input.smtp.configured) {
    throw new Error('Please fill in SMTP host, username, and password before testing.');
  }
  const transporter = buildTransporter(input.smtp);
  await transporter.verify();
  await transporter.sendMail({
    from: `"${input.smtp.fromName}" <${input.smtp.fromEmail}>`,
    to: input.to,
    subject: `${input.appName} SMTP Test Successful (${input.appDomain})`,
    text: `Your Zoho / SMTP configuration for ${input.appName} (${input.appDomain}) is working properly. Email OTP delivery is ready.`,
  });
}
