import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  AtSign,
  Check,
  KeyRound,
  Mail,
  Moon,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sun,
  Zap,
} from 'lucide-react';
import { authFetch, requestEmailOtp, verifyEmailOtp } from '../lib/firebase.ts';
import type { ThemeMode } from '../lib/theme.ts';
import type { UserProfile } from '../shared/types.ts';
import { Avatar } from './Avatar.tsx';

const HERO_GLASS_IMAGE = '/src/assets/images/pulse_nordic_glass_1797103421046.jpg';
export const PRESET_AVATARS = [
  '/src/assets/images/avatar_profile_nordic_1_1797103420658.jpg',
  '/src/assets/images/avatar_profile_nordic_2_1797103421823.jpg',
  '/src/assets/images/avatar_profile_nordic_3_1797103420620.jpg',
];

interface PublicConfig {
  appName: string;
  appDomain: string;
  registrationOpen: boolean;
  maintenanceNotice: string;
  smtpConfigured: boolean;
}

interface AuthGateProps {
  mode: 'signin' | 'onboarding';
  userProfile: UserProfile | null;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onAuthenticated: (user: UserProfile) => void;
  onOnboardingComplete: (updated: UserProfile) => void;
}

export function AuthGate({
  mode,
  userProfile,
  theme,
  onToggleTheme,
  onAuthenticated,
  onOnboardingComplete,
}: AuthGateProps) {
  const [publicConfig, setPublicConfig] = useState<PublicConfig>({
    appName: 'Pulse',
    appDomain: 'pulse.allienticlab.in',
    registrationOpen: true,
    maintenanceNotice: '',
    smtpConfigured: false,
  });

  // Email OTP state
  const [step, setStep] = useState<'email' | 'otp'>('email');
  const [email, setEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [devPreviewOtp, setDevPreviewOtp] = useState<string | null>(null);
  const [deliveredViaSmtp, setDeliveredViaSmtp] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Onboarding form state
  const [displayName, setDisplayName] = useState(userProfile?.displayName ?? '');
  const [username, setUsername] = useState(userProfile?.username ?? '');
  const [phone, setPhone] = useState(userProfile?.phone ?? '');
  const [bio, setBio] = useState(userProfile?.bio ?? 'Available on Pulse');
  const [selectedAvatar, setSelectedAvatar] = useState<string | null>(
    userProfile?.avatarUrl ?? null,
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch('/api/auth/public-config', { credentials: 'include' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          setPublicConfig({
            appName: data.appName || 'Pulse',
            appDomain: data.appDomain || 'pulse.allienticlab.in',
            registrationOpen: data.registrationOpen !== false,
            maintenanceNotice: data.maintenanceNotice || '',
            smtpConfigured: Boolean(data.smtpConfigured),
          });
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (userProfile) {
      setDisplayName(userProfile.displayName);
      setUsername(userProfile.username ?? '');
      setPhone(userProfile.phone ?? '');
      setBio(userProfile.bio);
      setSelectedAvatar(userProfile.avatarUrl);
    }
  }, [userProfile]);

  async function handleRequestOtp(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = email.trim().toLowerCase();
    if (!cleaned || !cleaned.includes('@')) {
      setAuthError('Please enter a valid email address.');
      return;
    }
    setAuthError(null);
    setAuthLoading(true);
    try {
      const result = await requestEmailOtp(cleaned);
      if (!result.ok) {
        setAuthError(result.error ?? 'Could not send verification code.');
        return;
      }
      setEmail(cleaned);
      setDeliveredViaSmtp(Boolean(result.deliveredViaSmtp));
      setDevPreviewOtp(result.devPreviewOtp ?? null);
      setOtpCode('');
      setStep('otp');
      setResendCooldown(60);
    } catch {
      setAuthError('Network error while requesting verification code.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleResendOtp() {
    if (resendCooldown > 0 || authLoading) return;
    setAuthError(null);
    setAuthLoading(true);
    try {
      const result = await requestEmailOtp(email);
      if (!result.ok) {
        setAuthError(result.error ?? 'Could not resend verification code.');
        return;
      }
      setDeliveredViaSmtp(Boolean(result.deliveredViaSmtp));
      setDevPreviewOtp(result.devPreviewOtp ?? null);
      setResendCooldown(60);
    } catch {
      setAuthError('Network error while resending code.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    const cleanedCode = otpCode.replace(/\D/g, '').slice(0, 6);
    if (cleanedCode.length !== 6) {
      setAuthError('Please enter the 6-digit verification code.');
      return;
    }
    setAuthError(null);
    setAuthLoading(true);
    try {
      const result = await verifyEmailOtp(email, cleanedCode);
      if (!result.ok || !result.user) {
        setAuthError(result.error ?? 'Invalid or expired verification code.');
        return;
      }
      onAuthenticated(result.user);
    } catch {
      setAuthError('Network error while verifying code.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleSaveOnboarding(e: React.FormEvent) {
    e.preventDefault();
    if (!displayName.trim()) {
      setAuthError('Please enter your display name.');
      return;
    }
    setAuthError(null);
    setSaving(true);
    try {
      const cleanedUsername = username
        .trim()
        .replace(/^@+/, '')
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '');

      const res = await authFetch('/api/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: displayName.trim(),
          username: cleanedUsername || null,
          phone: phone.trim() || null,
          bio: bio.trim() || 'Available on Pulse',
          avatarUrl: selectedAvatar,
          onboarded: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error ?? 'Could not save profile.');
        return;
      }
      onOnboardingComplete(data.user);
    } catch {
      setAuthError('Network error while saving profile.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#090E1A] text-[#0F172A] dark:text-[#F8FAFC] flex flex-col">
      {/* Optional System Maintenance Notice */}
      {publicConfig.maintenanceNotice && (
        <div className="bg-amber-50 dark:bg-amber-500/10 border-b border-amber-200 dark:border-amber-500/25 px-4 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{publicConfig.maintenanceNotice}</span>
        </div>
      )}

      {/* Minimal Top Bar */}
      <header className="w-full max-w-7xl mx-auto px-6 py-5 flex items-center justify-between gap-8">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <div className="w-8 h-8 rounded-lg bg-indigo-600 dark:bg-indigo-500 text-white flex items-center justify-center font-display font-bold text-base">
            P
          </div>
          <span className="font-display font-bold text-lg tracking-tight">
            {publicConfig.appName}
          </span>
          <span className="hidden sm:inline text-xs font-mono text-slate-400 dark:text-slate-500">
            {publicConfig.appDomain}
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleTheme}
          className="min-h-[40px] min-w-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white flex items-center gap-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          aria-label="Toggle color theme"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
        </button>
      </header>

      {/* Main Split Grid */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-6 pb-10 pt-2 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left Visual Column */}
        <div className="hidden lg:flex lg:col-span-6 relative rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-900">
          <img
            src={HERO_GLASS_IMAGE}
            alt="Nordic frosted glass architecture"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#090E1A]/92 via-[#090E1A]/40 to-transparent flex flex-col justify-end p-10 text-white">
            <h1 className="font-display text-3xl xl:text-4xl font-semibold tracking-tight leading-tight max-w-md">
              Instant conversations, engineered for quiet clarity.
            </h1>
            <p className="mt-3 text-sm text-slate-200/90 max-w-md leading-relaxed">
              Passwordless Email OTP sign-in, instant @username and QR ID discovery, end-to-end
              encrypted messaging, and real-time voice &amp; video calls.
            </p>
            <div className="mt-6 flex items-center gap-5 text-xs text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-indigo-400" /> Real-time WebSockets
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-indigo-400" /> Email OTP Verified
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5 text-indigo-400" /> QR Contact Discovery
              </span>
            </div>
          </div>
        </div>

        {/* Right Action Column */}
        <div className="lg:col-span-6 flex items-center justify-center">
          <div className="w-full max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-8">
            {mode === 'signin' ? (
              <>
                <div className="mb-6">
                  <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                    {step === 'email' ? 'Passwordless Email OTP' : 'Check your inbox'}
                  </p>
                  <h2 className="mt-1.5 font-display text-2xl font-semibold tracking-tight">
                    {step === 'email'
                      ? `Sign in to ${publicConfig.appName}`
                      : 'Enter verification code'}
                  </h2>
                  <p className="mt-2 text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                    {step === 'email'
                      ? 'Enter your email address and we will send a 6-digit one-time verification code.'
                      : deliveredViaSmtp
                        ? `We sent a 6-digit verification code to ${email}. It expires in 10 minutes.`
                        : `Enter the 6-digit verification code for ${email}.`}
                  </p>
                </div>

                {authError && (
                  <div
                    role="alert"
                    className="mb-5 px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300"
                  >
                    {authError}
                  </div>
                )}

                {step === 'email' ? (
                  <form onSubmit={handleRequestOtp} className="space-y-4">
                    <div>
                      <label
                        htmlFor="pulse-email-input"
                        className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                      >
                        Email address
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="pulse-email-input"
                          type="email"
                          autoComplete="email"
                          autoFocus
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="you@allienticlab.in"
                          className="w-full pl-10 pr-3.5 py-3 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-slate-400 focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                    </div>

                    {!publicConfig.registrationOpen && (
                      <p className="text-xs text-amber-600 dark:text-amber-400">
                        New account registration is currently closed. Existing members can still
                        sign in.
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={authLoading || !email.trim()}
                      className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      <span>{authLoading ? 'Sending code…' : 'Send verification code'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyOtp} className="space-y-4">
                    {devPreviewOtp && (
                      <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-amber-800 dark:text-amber-200">
                            SMTP not configured yet (preview code)
                          </span>
                          <button
                            type="button"
                            onClick={() => setOtpCode(devPreviewOtp)}
                            className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                          >
                            Fill code
                          </button>
                        </div>
                        <p className="font-mono text-xl font-bold tracking-[0.25em] tabular-nums text-[#0F172A] dark:text-white">
                          {devPreviewOtp}
                        </p>
                        <p className="text-[11px] text-amber-700/90 dark:text-amber-300/80">
                          Configure Zoho SMTP in the Admin Dashboard after signing in to deliver
                          codes by email.
                        </p>
                      </div>
                    )}

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label
                          htmlFor="pulse-otp-input"
                          className="text-xs font-medium text-slate-600 dark:text-slate-400"
                        >
                          6-digit verification code
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setStep('email');
                            setAuthError(null);
                            setDevPreviewOtp(null);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                        >
                          <ArrowLeft className="w-3 h-3" />
                          <span>Change email</span>
                        </button>
                      </div>
                      <div className="relative">
                        <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="pulse-otp-input"
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          autoFocus
                          maxLength={6}
                          required
                          value={otpCode}
                          onChange={(e) =>
                            setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                          }
                          placeholder="000000"
                          className="w-full pl-10 pr-4 py-3 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-lg font-mono tabular-nums tracking-[0.28em] text-center text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-slate-300 dark:placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={authLoading || otpCode.length !== 6}
                      className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      <span>{authLoading ? 'Verifying…' : 'Verify & continue'}</span>
                    </button>

                    <div className="flex items-center justify-between pt-1 text-xs">
                      <span className="text-slate-500 dark:text-slate-400 truncate max-w-[200px]">
                        {email}
                      </span>
                      <button
                        type="button"
                        disabled={resendCooldown > 0 || authLoading}
                        onClick={handleResendOtp}
                        className="inline-flex items-center gap-1 font-medium text-indigo-600 dark:text-indigo-400 disabled:text-slate-400 cursor-pointer disabled:cursor-default tabular-nums"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>
                          {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend code'}
                        </span>
                      </button>
                    </div>
                  </form>
                )}

                <div className="mt-8 pt-6 border-t border-slate-100 dark:border-slate-800/80 text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between">
                  <span className="font-mono">{publicConfig.appDomain}</span>
                  <span>Email OTP · E2EE Ready</span>
                </div>
              </>
            ) : (
              <form onSubmit={handleSaveOnboarding} className="space-y-5">
                <div>
                  <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                    Finish setting up your profile
                  </p>
                  <h2 className="mt-1 font-display text-2xl font-semibold tracking-tight">
                    How people find you on Pulse
                  </h2>
                </div>

                {authError && (
                  <div
                    role="alert"
                    className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-xs text-rose-700 dark:text-rose-300"
                  >
                    {authError}
                  </div>
                )}

                {/* Avatar preview & studio portrait selector */}
                <div className="flex items-center gap-4">
                  <Avatar name={displayName || 'Pulse'} src={selectedAvatar} size="lg" />
                  <div className="flex-1">
                    <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                      Profile photo
                    </p>
                    <div className="flex items-center gap-2">
                      {PRESET_AVATARS.map((url, idx) => (
                        <button
                          key={url}
                          type="button"
                          onClick={() => setSelectedAvatar(url)}
                          className={`relative rounded-full p-0.5 border-2 transition-colors cursor-pointer ${
                            selectedAvatar === url
                              ? 'border-indigo-600 dark:border-indigo-400'
                              : 'border-transparent'
                          }`}
                          title={`Select portrait ${idx + 1}`}
                        >
                          <img
                            src={url}
                            alt={`Studio portrait ${idx + 1}`}
                            referrerPolicy="no-referrer"
                            className="w-9 h-9 rounded-full object-cover"
                          />
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setSelectedAvatar(null)}
                        className={`min-h-[36px] px-2.5 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                          selectedAvatar === null
                            ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-500'
                        }`}
                      >
                        Initials
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Display name
                  </label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Your full name"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Username (for search &amp; QR ID)
                    </label>
                    <div className="relative">
                      <AtSign className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        required
                        value={username}
                        onChange={(e) =>
                          setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))
                        }
                        placeholder="your_handle"
                        className="w-full pl-8 pr-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                      Phone number (optional)
                    </label>
                    <input
                      type="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    About
                  </label>
                  <input
                    type="text"
                    maxLength={140}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="Available on Pulse"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={saving}
                  className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>{saving ? 'Entering Pulse…' : 'Enter Pulse'}</span>
                </button>
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
