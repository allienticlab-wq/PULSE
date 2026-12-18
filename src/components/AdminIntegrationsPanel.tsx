import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Mail,
  Plug,
  Radio,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  AdminIntegrationProvider,
  AdminIntegrationTestResultDTO,
  CloudflareRealtimePolicy,
  IntegrationSource,
  SystemSettingsDTO,
} from '../shared/types.ts';
import { authFetch } from '../lib/firebase.ts';

interface AdminIntegrationsPanelProps {
  settings: SystemSettingsDTO | null;
  onPatchSettings: (payload: Record<string, unknown>, successMsg: string) => Promise<boolean>;
  onJumpToSmtp: () => void;
  onShowToast?: (text: string) => void;
  onAuditRefresh?: () => Promise<void>;
}

const CF_POLICY_OPTIONS: Array<{
  value: CloudflareRealtimePolicy;
  label: string;
  hint: string;
}> = [
  {
    value: 'auto',
    label: 'Auto (Recommended)',
    hint: 'Cloudflare SFU for video & group calls; P2P for 1-on-1 voice with auto-escalation.',
  },
  {
    value: 'always',
    label: 'Always SFU',
    hint: 'Route every voice and video call through Cloudflare Realtime SFU.',
  },
  {
    value: 'fallback',
    label: 'Fallback Only',
    hint: 'Start direct P2P and escalate to Cloudflare SFU only if ICE fails.',
  },
  {
    value: 'off',
    label: 'Off',
    hint: 'Disable Cloudflare SFU and use P2P + TURN relay only.',
  },
];

function SourceBadge({ source }: { source: IntegrationSource }) {
  if (source === 'database') {
    return (
      <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
        Active · Admin DB
      </span>
    );
  }
  if (source === 'env') {
    return (
      <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
        Active · Server Env
      </span>
    );
  }
  return (
    <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400">
      Not configured
    </span>
  );
}

function TestResultBanner({ result }: { result?: AdminIntegrationTestResultDTO }) {
  if (!result) return null;
  return (
    <div
      className={`rounded-xl px-3.5 py-2.5 text-xs border flex items-start gap-2 ${
        result.ok
          ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
          : 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-500/30 text-rose-800 dark:text-rose-200'
      }`}
    >
      {result.ok ? (
        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
      ) : (
        <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">{result.message}</span>
          <span className="font-mono text-[11px] opacity-80">{result.latencyMs} ms</span>
        </div>
        {result.details && <p className="text-[11px] opacity-90 mt-0.5 break-words">{result.details}</p>}
      </div>
    </div>
  );
}

export function AdminIntegrationsPanel({
  settings,
  onPatchSettings,
  onJumpToSmtp,
  onShowToast,
  onAuditRefresh,
}: AdminIntegrationsPanelProps) {
  // Cloudflare Realtime SFU
  const [cfAppId, setCfAppId] = useState('');
  const [cfAppToken, setCfAppToken] = useState('');
  const [cfMode, setCfMode] = useState<CloudflareRealtimePolicy>('auto');
  const [showCfToken, setShowCfToken] = useState(false);

  // Cloudflare Global TURN
  const [cfTurnKeyId, setCfTurnKeyId] = useState('');
  const [cfTurnToken, setCfTurnToken] = useState('');
  const [showCfTurnToken, setShowCfTurnToken] = useState(false);

  // Metered Global TURN
  const [meteredDomain, setMeteredDomain] = useState('');
  const [meteredApiKey, setMeteredApiKey] = useState('');
  const [showMeteredKey, setShowMeteredKey] = useState(false);

  // Custom / Self-Hosted TURN
  const [turnUrls, setTurnUrls] = useState('');
  const [turnSecret, setTurnSecret] = useState('');
  const [turnUsername, setTurnUsername] = useState('');
  const [turnCredential, setTurnCredential] = useState('');
  const [showTurnSecret, setShowTurnSecret] = useState(false);
  const [showTurnCred, setShowTurnCred] = useState(false);

  // Static Asset CDN
  const [cdnBaseUrl, setCdnBaseUrl] = useState('');

  // Saving & Testing state
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [testingKey, setTestingKey] = useState<AdminIntegrationProvider | 'all' | null>(null);
  const [testResults, setTestResults] = useState<
    Partial<Record<AdminIntegrationProvider, AdminIntegrationTestResultDTO>>
  >({});

  useEffect(() => {
    if (!settings) return;
    setCfAppId(settings.cfRealtimeAppId);
    setCfMode(settings.cfRealtimeMode);
    setCfTurnKeyId(settings.cfTurnKeyId);
    setMeteredDomain(settings.meteredDomain);
    setTurnUrls(settings.turnUrls);
    setTurnUsername(settings.turnUsername);
    setCdnBaseUrl(settings.cdnBaseUrl);
  }, [settings]);

  async function runTest(provider: AdminIntegrationProvider): Promise<AdminIntegrationTestResultDTO | null> {
    setTestingKey(provider);
    try {
      const res = await authFetch('/api/admin/integrations/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<AdminIntegrationTestResultDTO> & {
        error?: string;
      };
      if (!res.ok) {
        const failed: AdminIntegrationTestResultDTO = {
          ok: false,
          provider,
          latencyMs: 1,
          message: data.error || 'Connection test failed.',
        };
        setTestResults((prev) => ({ ...prev, [provider]: failed }));
        onShowToast?.(failed.message);
        return failed;
      }
      const typed = data as AdminIntegrationTestResultDTO;
      setTestResults((prev) => ({ ...prev, [provider]: typed }));
      onShowToast?.(typed.ok ? `${typed.message} (${typed.latencyMs}ms)` : typed.message);
      await onAuditRefresh?.();
      return typed;
    } finally {
      setTestingKey(null);
    }
  }

  async function handleTestAllConfigured() {
    if (!settings) return;
    const providers: AdminIntegrationProvider[] = [];
    if (settings.cfRealtimeSource !== 'unconfigured') providers.push('cloudflare_realtime');
    if (settings.cfTurnSource !== 'unconfigured') providers.push('cloudflare_turn');
    if (settings.meteredSource !== 'unconfigured') providers.push('metered_turn');
    if (settings.customTurnSource !== 'unconfigured') providers.push('custom_turn');
    if (settings.cdnSource !== 'unconfigured') providers.push('cdn');

    if (providers.length === 0) {
      onShowToast?.('Configure at least one API integration first.');
      return;
    }

    setTestingKey('all');
    let passCount = 0;
    try {
      for (const p of providers) {
        const res = await authFetch('/api/admin/integrations/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: p }),
        });
        const data = (await res.json().catch(() => null)) as AdminIntegrationTestResultDTO | null;
        if (data && typeof data.ok === 'boolean') {
          setTestResults((prev) => ({ ...prev, [p]: data }));
          if (data.ok) passCount += 1;
        }
      }
      onShowToast?.(`Verified ${passCount} of ${providers.length} configured API integrations.`);
      await onAuditRefresh?.();
    } finally {
      setTestingKey(null);
    }
  }

  async function handleSaveCfRealtime(e: React.FormEvent) {
    e.preventDefault();
    setSavingKey('cloudflare_realtime');
    try {
      const ok = await onPatchSettings(
        {
          cfRealtimeAppId: cfAppId.trim(),
          cfRealtimeMode: cfMode,
          ...(cfAppToken.trim() ? { cfRealtimeAppToken: cfAppToken.trim() } : {}),
        },
        'Cloudflare Realtime SFU saved and active immediately.',
      );
      if (ok) setCfAppToken('');
    } finally {
      setSavingKey(null);
    }
  }

  async function handleSaveCfTurn(e: React.FormEvent) {
    e.preventDefault();
    setSavingKey('cloudflare_turn');
    try {
      const ok = await onPatchSettings(
        {
          cfTurnKeyId: cfTurnKeyId.trim(),
          ...(cfTurnToken.trim() ? { cfTurnApiToken: cfTurnToken.trim() } : {}),
        },
        'Cloudflare Global TURN saved and active immediately.',
      );
      if (ok) setCfTurnToken('');
    } finally {
      setSavingKey(null);
    }
  }

  async function handleSaveMetered(e: React.FormEvent) {
    e.preventDefault();
    setSavingKey('metered_turn');
    try {
      const ok = await onPatchSettings(
        {
          meteredDomain: meteredDomain.trim(),
          ...(meteredApiKey.trim() ? { meteredApiKey: meteredApiKey.trim() } : {}),
        },
        'Metered TURN CDN saved and active immediately.',
      );
      if (ok) setMeteredApiKey('');
    } finally {
      setSavingKey(null);
    }
  }

  async function handleSaveCustomTurn(e: React.FormEvent) {
    e.preventDefault();
    setSavingKey('custom_turn');
    try {
      const ok = await onPatchSettings(
        {
          turnUrls: turnUrls.trim(),
          turnUsername: turnUsername.trim(),
          ...(turnSecret.trim() ? { turnSecret: turnSecret.trim() } : {}),
          ...(turnCredential.trim() ? { turnCredential: turnCredential.trim() } : {}),
        },
        'Custom TURN relay saved and active immediately.',
      );
      if (ok) {
        setTurnSecret('');
        setTurnCredential('');
      }
    } finally {
      setSavingKey(null);
    }
  }

  async function handleSaveCdn(e: React.FormEvent) {
    e.preventDefault();
    setSavingKey('cdn');
    try {
      await onPatchSettings(
        { cdnBaseUrl: cdnBaseUrl.trim() },
        'Static Asset CDN origin saved.',
      );
    } finally {
      setSavingKey(null);
    }
  }

  async function handleClearSecret(field: string, label: string) {
    setSavingKey(`clear:${field}`);
    try {
      await onPatchSettings({ [field]: '__CLEAR__' }, `${label} cleared from database.`);
    } finally {
      setSavingKey(null);
    }
  }

  const configuredCount = useMemoCount(settings);

  return (
    <div className="space-y-6">
      {/* Unified API Hub Header & Summary Strip */}
      <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Plug className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC]">
                API Integrations Hub
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Configure, encrypt, and live-test every real-time call, TURN relay, CDN, and email API directly from Admin with zero restart.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={testingKey !== null}
            onClick={() => void handleTestAllConfigured()}
            className="min-h-[38px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${testingKey === 'all' ? 'animate-spin' : ''}`} />
            <span>
              {testingKey === 'all'
                ? 'Testing APIs…'
                : `Test All Active (${configuredCount}/5)`}
            </span>
          </button>
        </div>

        {/* 6-Integration Status Matrix */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          <StatusTile
            icon={<Radio className="w-3.5 h-3.5 text-indigo-500" />}
            name="Cloudflare Realtime SFU"
            detail={
              settings?.cfRealtimeSource !== 'unconfigured'
                ? `Policy: ${settings?.cfRealtimeMode ?? 'auto'}`
                : 'Video & group call SFU'
            }
            source={settings?.cfRealtimeSource ?? 'unconfigured'}
          />
          <StatusTile
            icon={<Zap className="w-3.5 h-3.5 text-amber-500" />}
            name="Cloudflare Global TURN"
            detail="300+ PoP Anycast relay"
            source={settings?.cfTurnSource ?? 'unconfigured'}
          />
          <StatusTile
            icon={<Cloud className="w-3.5 h-3.5 text-sky-500" />}
            name="Metered TURN CDN"
            detail={settings?.meteredDomain || 'Managed TURN fallback'}
            source={settings?.meteredSource ?? 'unconfigured'}
          />
          <StatusTile
            icon={<Server className="w-3.5 h-3.5 text-slate-500" />}
            name="Custom TURN (coturn)"
            detail="Self-hosted relay URIs"
            source={settings?.customTurnSource ?? 'unconfigured'}
          />
          <StatusTile
            icon={<Globe className="w-3.5 h-3.5 text-emerald-500" />}
            name="Static Asset CDN"
            detail={settings?.cdnBaseUrl || 'HTTPS edge origin'}
            source={settings?.cdnSource ?? 'unconfigured'}
          />
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2.5 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A] dark:text-white">
                <Mail className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <span className="truncate">Email OTP &amp; SMTP</span>
              </div>
              <button
                type="button"
                onClick={onJumpToSmtp}
                className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline mt-0.5 cursor-pointer"
              >
                Manage in SMTP &amp; OTP →
              </button>
            </div>
            <SourceBadge source={settings?.smtpSource ?? 'unconfigured'} />
          </div>
        </div>
      </div>

      {/* Primary Real-Time Media APIs (2-Column Grid) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Cloudflare Realtime SFU */}
        <form
          onSubmit={handleSaveCfRealtime}
          className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 space-y-4 flex flex-col justify-between"
        >
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <Radio className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
                    Cloudflare Realtime SFU
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Global edge switchboard for smooth video calls, multi-party calls, and P2P fallback.
                  </p>
                </div>
              </div>
              <SourceBadge source={settings?.cfRealtimeSource ?? 'unconfigured'} />
            </div>

            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Realtime App ID
                </span>
                <input
                  type="text"
                  value={cfAppId}
                  onChange={(e) => setCfAppId(e.target.value)}
                  placeholder="e.g. a1b2c3d4e5f60718293a4b5c6d7e8f90"
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-[#0F172A] dark:text-white"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Realtime API Token
                  </span>
                  {settings?.cfRealtimeSource === 'database' && settings.cfRealtimeTokenConfigured && (
                    <button
                      type="button"
                      disabled={savingKey !== null}
                      onClick={() =>
                        void handleClearSecret('cfRealtimeAppToken', 'Cloudflare Realtime token')
                      }
                      className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" /> Clear saved secret
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showCfToken ? 'text' : 'password'}
                    value={cfAppToken}
                    onChange={(e) => setCfAppToken(e.target.value)}
                    placeholder={
                      settings?.cfRealtimeTokenConfigured
                        ? 'Encrypted token active (leave blank to keep current)'
                        : 'Paste Cloudflare Realtime API Token'
                    }
                    className="w-full min-h-[40px] pl-3 pr-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-[#0F172A] dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCfToken((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showCfToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Routing Policy
                </span>
                <select
                  value={cfMode}
                  onChange={(e) => setCfMode(e.target.value as CloudflareRealtimePolicy)}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-medium text-[#0F172A] dark:text-white"
                >
                  {CF_POLICY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {CF_POLICY_OPTIONS.find((o) => o.value === cfMode)?.hint}
                </p>
              </label>
            </div>

            <TestResultBanner result={testResults.cloudflare_realtime} />
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={savingKey === 'cloudflare_realtime'}
              className="min-h-[38px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{savingKey === 'cloudflare_realtime' ? 'Saving…' : 'Save Realtime SFU'}</span>
            </button>
            <button
              type="button"
              disabled={testingKey !== null}
              onClick={() => void runTest('cloudflare_realtime')}
              className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>
                {testingKey === 'cloudflare_realtime' ? 'Testing…' : 'Test Connection'}
              </span>
            </button>
          </div>
        </form>

        {/* 2. Cloudflare Global Anycast TURN CDN */}
        <form
          onSubmit={handleSaveCfTurn}
          className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 space-y-4 flex flex-col justify-between"
        >
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <Zap className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
                    Cloudflare Global TURN CDN
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Generates short-lived Anycast ICE credentials across 300+ edge PoPs to bypass strict firewalls and eliminate relay lag.
                  </p>
                </div>
              </div>
              <SourceBadge source={settings?.cfTurnSource ?? 'unconfigured'} />
            </div>

            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  TURN Token ID
                </span>
                <input
                  type="text"
                  value={cfTurnKeyId}
                  onChange={(e) => setCfTurnKeyId(e.target.value)}
                  placeholder="e.g. 0123456789abcdef0123456789abcdef"
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-[#0F172A] dark:text-white"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    TURN API Token
                  </span>
                  {settings?.cfTurnSource === 'database' && settings.cfTurnTokenConfigured && (
                    <button
                      type="button"
                      disabled={savingKey !== null}
                      onClick={() =>
                        void handleClearSecret('cfTurnApiToken', 'Cloudflare TURN API token')
                      }
                      className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" /> Clear saved secret
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showCfTurnToken ? 'text' : 'password'}
                    value={cfTurnToken}
                    onChange={(e) => setCfTurnToken(e.target.value)}
                    placeholder={
                      settings?.cfTurnTokenConfigured
                        ? 'Encrypted token active (leave blank to keep current)'
                        : 'Paste Cloudflare TURN API Token'
                    }
                    className="w-full min-h-[40px] pl-3 pr-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-[#0F172A] dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCfTurnToken((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showCfTurnToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>
            </div>

            <TestResultBanner result={testResults.cloudflare_turn} />
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={savingKey === 'cloudflare_turn'}
              className="min-h-[38px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{savingKey === 'cloudflare_turn' ? 'Saving…' : 'Save Cloudflare TURN'}</span>
            </button>
            <button
              type="button"
              disabled={testingKey !== null}
              onClick={() => void runTest('cloudflare_turn')}
              className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{testingKey === 'cloudflare_turn' ? 'Testing…' : 'Test Connection'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* Secondary TURN Fallbacks & Static Asset CDN */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 3. Metered Global TURN CDN */}
        <form
          onSubmit={handleSaveMetered}
          className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 space-y-4 flex flex-col justify-between"
        >
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-sky-50 dark:bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                  <Cloud className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
                    Metered.ca Global TURN CDN
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Optional secondary global TURN network automatically used if Cloudflare TURN is not configured.
                  </p>
                </div>
              </div>
              <SourceBadge source={settings?.meteredSource ?? 'unconfigured'} />
            </div>

            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Metered App Domain
                </span>
                <input
                  type="text"
                  value={meteredDomain}
                  onChange={(e) => setMeteredDomain(e.target.value)}
                  placeholder="yourapp.metered.live"
                  className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-[#0F172A] dark:text-white"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Metered API Key
                  </span>
                  {settings?.meteredSource === 'database' && settings.meteredApiKeyConfigured && (
                    <button
                      type="button"
                      disabled={savingKey !== null}
                      onClick={() => void handleClearSecret('meteredApiKey', 'Metered API key')}
                      className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" /> Clear saved secret
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    type={showMeteredKey ? 'text' : 'password'}
                    value={meteredApiKey}
                    onChange={(e) => setMeteredApiKey(e.target.value)}
                    placeholder={
                      settings?.meteredApiKeyConfigured
                        ? 'Encrypted key active (leave blank to keep current)'
                        : 'Paste Metered API Key'
                    }
                    className="w-full min-h-[40px] pl-3 pr-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-[#0F172A] dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowMeteredKey((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showMeteredKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>
            </div>

            <TestResultBanner result={testResults.metered_turn} />
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={savingKey === 'metered_turn'}
              className="min-h-[38px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{savingKey === 'metered_turn' ? 'Saving…' : 'Save Metered TURN'}</span>
            </button>
            <button
              type="button"
              disabled={testingKey !== null}
              onClick={() => void runTest('metered_turn')}
              className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{testingKey === 'metered_turn' ? 'Testing…' : 'Test Connection'}</span>
            </button>
          </div>
        </form>

        {/* 4. Static Asset CDN Origin */}
        <form
          onSubmit={handleSaveCdn}
          className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 space-y-4 flex flex-col justify-between"
        >
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <Globe className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
                    Static Asset CDN Origin
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Public HTTPS CDN edge origin (Cloudflare, BunnyCDN, or CloudFront) for caching web bundles and media assets.
                  </p>
                </div>
              </div>
              <SourceBadge source={settings?.cdnSource ?? 'unconfigured'} />
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                CDN Base URL (HTTPS only)
              </span>
              <input
                type="url"
                value={cdnBaseUrl}
                onChange={(e) => setCdnBaseUrl(e.target.value)}
                placeholder="https://cdn.pulse.allienticlab.in"
                className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-[#0F172A] dark:text-white"
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Private IP ranges and local addresses are automatically blocked.
              </p>
            </label>

            <TestResultBanner result={testResults.cdn} />
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={savingKey === 'cdn'}
              className="min-h-[38px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{savingKey === 'cdn' ? 'Saving…' : 'Save CDN Origin'}</span>
            </button>
            <button
              type="button"
              disabled={testingKey !== null}
              onClick={() => void runTest('cdn')}
              className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{testingKey === 'cdn' ? 'Checking…' : 'Test Reachability'}</span>
            </button>
          </div>
        </form>
      </div>

      {/* 5. Custom / Self-Hosted TURN (coturn) */}
      <form
        onSubmit={handleSaveCustomTurn}
        className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center shrink-0">
              <Server className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
                Custom / Self-Hosted TURN Relay (coturn)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Supports comma-separated <code className="font-mono">turn:</code> / <code className="font-mono">turns:</code> URIs with HMAC-SHA1 ephemeral shared secret or static credentials.
              </p>
            </div>
          </div>
          <SourceBadge source={settings?.customTurnSource ?? 'unconfigured'} />
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            TURN / STUN URIs (comma-separated)
          </span>
          <input
            type="text"
            value={turnUrls}
            onChange={(e) => setTurnUrls(e.target.value)}
            placeholder="turn:turn.example.com:3478,turns:turn.example.com:5349?transport=tcp"
            className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-[#0F172A] dark:text-white"
          />
        </label>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className="block space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                HMAC Shared Secret (Recommended)
              </span>
              {settings?.customTurnSource === 'database' && settings.turnSecretConfigured && (
                <button
                  type="button"
                  disabled={savingKey !== null}
                  onClick={() => void handleClearSecret('turnSecret', 'TURN shared secret')}
                  className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="relative">
              <input
                type={showTurnSecret ? 'text' : 'password'}
                value={turnSecret}
                onChange={(e) => setTurnSecret(e.target.value)}
                placeholder={
                  settings?.turnSecretConfigured
                    ? 'Saved (leave blank to keep)'
                    : 'coturn static-auth-secret'
                }
                className="w-full min-h-[40px] pl-3 pr-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-[#0F172A] dark:text-white"
              />
              <button
                type="button"
                onClick={() => setShowTurnSecret((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                {showTurnSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Static Username (Optional)
            </span>
            <input
              type="text"
              value={turnUsername}
              onChange={(e) => setTurnUsername(e.target.value)}
              placeholder="Used when HMAC secret is blank"
              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-[#0F172A] dark:text-white"
            />
          </label>

          <label className="block space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Static Credential (Optional)
              </span>
              {settings?.customTurnSource === 'database' && settings.turnCredentialConfigured && (
                <button
                  type="button"
                  disabled={savingKey !== null}
                  onClick={() => void handleClearSecret('turnCredential', 'TURN static credential')}
                  className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="relative">
              <input
                type={showTurnCred ? 'text' : 'password'}
                value={turnCredential}
                onChange={(e) => setTurnCredential(e.target.value)}
                placeholder={
                  settings?.turnCredentialConfigured
                    ? 'Saved (leave blank to keep)'
                    : 'Static password'
                }
                className="w-full min-h-[40px] pl-3 pr-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-[#0F172A] dark:text-white"
              />
              <button
                type="button"
                onClick={() => setShowTurnCred((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                {showTurnCred ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </label>
        </div>

        <TestResultBanner result={testResults.custom_turn} />

        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={savingKey === 'custom_turn'}
            className="min-h-[38px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>{savingKey === 'custom_turn' ? 'Saving…' : 'Save Custom TURN'}</span>
          </button>
          <button
            type="button"
            disabled={testingKey !== null}
            onClick={() => void runTest('custom_turn')}
            className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{testingKey === 'custom_turn' ? 'Validating…' : 'Validate Config'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}

function StatusTile({
  icon,
  name,
  detail,
  source,
}: {
  icon: React.ReactNode;
  name: string;
  detail: string;
  source: IntegrationSource;
}) {
  return (
    <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-3 py-2.5 flex items-center justify-between gap-2">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A] dark:text-white">
          <span className="shrink-0">{icon}</span>
          <span className="truncate">{name}</span>
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">{detail}</p>
      </div>
      <div className="shrink-0">
        <SourceBadge source={source} />
      </div>
    </div>
  );
}

function useMemoCount(settings: SystemSettingsDTO | null): number {
  if (!settings) return 0;
  let total = 0;
  if (settings.cfRealtimeSource !== 'unconfigured') total += 1;
  if (settings.cfTurnSource !== 'unconfigured') total += 1;
  if (settings.meteredSource !== 'unconfigured') total += 1;
  if (settings.customTurnSource !== 'unconfigured') total += 1;
  if (settings.cdnSource !== 'unconfigured') total += 1;
  return total;
}
