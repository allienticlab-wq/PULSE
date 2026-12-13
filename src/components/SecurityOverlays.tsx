import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  Flag,
  KeyRound,
  Lock,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { SafetyReportReason, UserProfile } from '../shared/types.ts';
import { authFetch } from '../lib/firebase.ts';
import { computePairwiseSafetyNumber } from '../lib/e2ee.ts';
import type { ThemeMode } from '../lib/theme.ts';

interface AppLockScreenProps {
  user: UserProfile;
  onUnlock: () => void;
  onSignOut: () => void;
}

export function AppLockScreen({ user, onUnlock, onSignOut }: AppLockScreenProps) {
  const [pin, setPin] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = pin.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setError('Enter your 6-digit Pulse PIN.');
      return;
    }
    setVerifying(true);
    setError(null);
    try {
      const res = await authFetch('/api/security/pin/verify', {
        method: 'POST',
        body: JSON.stringify({ pin: cleaned }),
      });
      if (res.ok) {
        setPin('');
        onUnlock();
      } else {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? 'Incorrect PIN. Please try again.');
        setPin('');
      }
    } catch {
      setError('Could not verify PIN. Check your connection.');
    } finally {
      setVerifying(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#F8FAFC]/95 dark:bg-[#090E1A]/95 backdrop-blur-md p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-2xl p-6 text-center">
        <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto">
          <Lock className="w-5 h-5" />
        </div>
        <h2 className="mt-4 font-display text-lg font-bold text-[#0F172A] dark:text-[#F8FAFC]">
          Pulse is locked
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Enter your 6-digit PIN to unlock messages for{' '}
          <span className="font-medium text-slate-700 dark:text-slate-200">
            {user.displayName}
          </span>
          .
        </p>

        {user.twoStepHint && (
          <p className="mt-2 text-[11px] text-indigo-600 dark:text-indigo-400">
            Hint: {user.twoStepHint}
          </p>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-3">
          <input
            type="password"
            inputMode="numeric"
            autoFocus
            maxLength={6}
            value={pin}
            onChange={(e) => {
              setPin(e.target.value.replace(/\D/g, '').slice(0, 6));
              if (error) setError(null);
            }}
            placeholder="••••••"
            aria-label="6-digit unlock PIN"
            className="w-full min-h-[48px] px-4 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 focus:border-indigo-500 focus:outline-none text-center font-mono text-2xl tracking-[0.45em] tabular-nums text-[#0F172A] dark:text-[#F8FAFC]"
          />

          {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

          <button
            type="submit"
            disabled={verifying || pin.length !== 6}
            className="w-full min-h-[44px] rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 disabled:opacity-45 text-white text-sm font-medium transition-colors cursor-pointer"
          >
            {verifying ? 'Verifying…' : 'Unlock Pulse'}
          </button>
        </form>

        <button
          type="button"
          onClick={onSignOut}
          className="mt-4 inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign out of this device</span>
        </button>
      </div>
    </div>
  );
}

interface SafetyNumberModalProps {
  open: boolean;
  contactName: string;
  myPublicJwk: JsonWebKey | null;
  peerPublicJwk: JsonWebKey | null;
  myFingerprint: string;
  peerFingerprint: string | null;
  theme: ThemeMode;
  onClose: () => void;
}

export function SafetyNumberModal({
  open,
  contactName,
  myPublicJwk,
  peerPublicJwk,
  myFingerprint,
  peerFingerprint,
  theme,
  onClose,
}: SafetyNumberModalProps) {
  const [safetyNumber, setSafetyNumber] = useState<string>('');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !myPublicJwk || !peerPublicJwk) {
      setSafetyNumber('');
      setQrDataUrl('');
      return;
    }

    let active = true;
    computePairwiseSafetyNumber(myPublicJwk, peerPublicJwk)
      .then((digits) => {
        if (!active) return;
        setSafetyNumber(digits);
        return QRCode.toDataURL(`pulse-safety-v1:${digits.replace(/\s+/g, '')}`, {
          width: 176,
          margin: 2,
          color: {
            dark: theme === 'dark' ? '#F8FAFC' : '#0F172A',
            light: '#00000000',
          },
        });
      })
      .then((url) => {
        if (active && url) setQrDataUrl(url);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [open, myPublicJwk, peerPublicJwk, theme]);

  if (!open) return null;

  const groups = safetyNumber ? safetyNumber.split(' ') : [];

  async function handleCopy() {
    if (!safetyNumber) return;
    try {
      await navigator.clipboard.writeText(safetyNumber);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h3 className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
              Verify safety number
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            aria-label="Close safety number modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Direct messages with{' '}
            <span className="font-medium text-slate-700 dark:text-slate-200">{contactName}</span>{' '}
            are encrypted on your device before leaving your browser. Compare these 60 digits in
            person or on a call to confirm nobody is intercepting your chat.
          </p>

          {peerPublicJwk && groups.length === 12 ? (
            <>
              <div className="flex flex-col items-center p-4 rounded-2xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200/80 dark:border-slate-800">
                {qrDataUrl && (
                  <img
                    src={qrDataUrl}
                    alt="End-to-end encryption verification QR code"
                    className="w-40 h-40 mb-3"
                  />
                )}
                <div className="grid grid-cols-4 gap-x-4 gap-y-2 text-center font-mono text-xs tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
                  {groups.map((grp, idx) => (
                    <span key={idx} className="tracking-wider">
                      {grp}
                    </span>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="truncate font-mono">
                  Your key: {myFingerprint.slice(0, 14)}…
                </span>
                {peerFingerprint && (
                  <span className="truncate font-mono">
                    Contact: {peerFingerprint.slice(0, 14)}…
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={handleCopy}
                className="w-full min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Safety number copied' : 'Copy 60-digit safety number'}</span>
              </button>
            </>
          ) : (
            <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 space-y-2">
              <div className="flex items-center gap-1.5 font-medium">
                <KeyRound className="w-3.5 h-3.5" />
                <span>Waiting for {contactName}&apos;s encryption key</span>
              </div>
              <p className="leading-relaxed opacity-90">
                Once {contactName} opens Pulse, their public key will sync automatically and new
                messages will upgrade to end-to-end encryption.
              </p>
              <p className="font-mono text-[11px] pt-1">Your device key: {myFingerprint}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface ReportContactModalProps {
  open: boolean;
  targetUserId: number | null;
  conversationId: number;
  contactName: string;
  messageId?: number | null;
  messagePreview?: string | null;
  onClose: () => void;
  onReported: (blocked: boolean) => void;
}

const REPORT_REASONS: Array<{ value: SafetyReportReason; label: string }> = [
  { value: 'spam', label: 'Spam or unwanted promotions' },
  { value: 'harassment', label: 'Harassment or abusive behavior' },
  { value: 'impersonation', label: 'Fake identity or impersonation' },
  { value: 'scam', label: 'Phishing, fraud, or scam' },
  { value: 'other', label: 'Other safety concern' },
];

export function ReportContactModal({
  open,
  targetUserId,
  conversationId,
  contactName,
  messageId = null,
  messagePreview = null,
  onClose,
  onReported,
}: ReportContactModalProps) {
  const [reason, setReason] = useState<SafetyReportReason>('spam');
  const [details, setDetails] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await authFetch('/api/safety/reports', {
        method: 'POST',
        body: JSON.stringify({
          targetUserId,
          conversationId,
          messageId,
          reason,
          details: details.trim(),
          alsoBlock,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? 'Could not submit report.');
        return;
      }
      const data = await res.json();
      setDetails('');
      onReported(Boolean(data.blocked));
      onClose();
    } catch {
      setError('Network error while submitting report.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400" />
            <h3 className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
              {messageId ? `Report message from ${contactName}` : `Report ${contactName}`}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            aria-label="Close report modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Tell us what happened. Your report is delivered directly to the admin safety queue and the contact will not be notified.
          </p>

          {messagePreview && (
            <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/60 dark:bg-rose-500/10 px-3 py-2 text-xs text-slate-700 dark:text-slate-200">
              <span className="font-semibold text-rose-700 dark:text-rose-300 block mb-0.5">
                Reported message:
              </span>
              <span className="line-clamp-3 break-words">“{messagePreview}”</span>
            </div>
          )}

          <div className="space-y-1.5">
            {REPORT_REASONS.map((opt) => (
              <label
                key={opt.value}
                className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-xs cursor-pointer transition-colors ${
                  reason === opt.value
                    ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-500/15 text-indigo-800 dark:text-indigo-200'
                    : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <input
                  type="radio"
                  name="report-reason"
                  value={opt.value}
                  checked={reason === opt.value}
                  onChange={() => setReason(opt.value)}
                  className="accent-indigo-600"
                />
                <span>{opt.label}</span>
              </label>
            ))}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Additional notes (optional)
            </label>
            <textarea
              rows={2}
              maxLength={600}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder="Share any context that helps our safety review…"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-xs resize-none focus:outline-none focus:border-indigo-500"
            />
          </div>

          {targetUserId && (
            <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={alsoBlock}
                onChange={(e) => setAlsoBlock(e.target.checked)}
                className="w-4 h-4 rounded accent-rose-600"
              />
              <span>Also block {contactName} from messaging or calling me</span>
            </label>
          )}

          {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 rounded-xl text-xs font-medium text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Flag className="w-3.5 h-3.5" />
              <span>{submitting ? 'Submitting…' : 'Submit report'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
