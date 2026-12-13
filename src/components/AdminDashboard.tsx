import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  ClipboardList,
  Eye,
  EyeOff,
  Globe,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Mail,
  MessageSquare,
  RefreshCw,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sliders,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  AdminAuditLogDTO,
  AdminContentGroupDTO,
  AdminOverviewStatsDTO,
  AdminSafetyReportDTO,
  AdminUserRowDTO,
  SmtpProviderPreset,
  SystemSettingsDTO,
  UserProfile,
} from '../shared/types.ts';
import { authFetch } from '../lib/firebase.ts';
import { formatConversationDate } from '../lib/offlineQueue.ts';
import { Avatar } from './Avatar.tsx';

type AdminSection = 'overview' | 'users' | 'smtp' | 'system' | 'moderation' | 'audit';

interface AdminDashboardProps {
  currentUser: UserProfile;
  onMaintenanceNoticeChanged?: (notice: string) => void;
  onShowToast?: (text: string) => void;
}

const SMTP_PRESETS: Array<{
  id: SmtpProviderPreset;
  label: string;
  host: string;
  port: number;
  secure: boolean;
  defaultUser?: string;
}> = [
  {
    id: 'zeptomail_in',
    label: 'ZeptoMail India',
    host: 'smtp.zeptomail.in',
    port: 465,
    secure: true,
    defaultUser: 'emailapikey',
  },
  {
    id: 'zeptomail_com',
    label: 'ZeptoMail Global',
    host: 'smtp.zeptomail.com',
    port: 465,
    secure: true,
    defaultUser: 'emailapikey',
  },
  { id: 'zoho_in', label: 'Zoho Mail (.in)', host: 'smtp.zoho.in', port: 465, secure: true },
  { id: 'zoho_com', label: 'Zoho Mail (.com)', host: 'smtp.zoho.com', port: 465, secure: true },
  { id: 'zoho_eu', label: 'Zoho Mail (.eu)', host: 'smtp.zoho.eu', port: 465, secure: true },
  { id: 'custom', label: 'Custom SMTP', host: '', port: 587, secure: false },
];

function formatUptime(totalSec: number): string {
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function AdminDashboard({
  currentUser,
  onMaintenanceNoticeChanged,
  onShowToast,
}: AdminDashboardProps) {
  const [section, setSection] = useState<AdminSection>('overview');

  // Overview state
  const [stats, setStats] = useState<AdminOverviewStatsDTO | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);
  const [purging, setPurging] = useState(false);

  // Users state
  const [users, setUsers] = useState<AdminUserRowDTO[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [userQuery, setUserQuery] = useState('');
  const [userFilter, setUserFilter] = useState<'all' | 'admins' | 'suspended' | 'online'>('all');
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<number | null>(null);

  // Settings & SMTP state
  const [settings, setSettings] = useState<SystemSettingsDTO | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsFeedback, setSettingsFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Editable form copies
  const [appName, setAppName] = useState('Pulse');
  const [appDomain, setAppDomain] = useState('pulse.xperiserv.in');
  const [registrationOpen, setRegistrationOpen] = useState(true);
  const [maxUploadMb, setMaxUploadMb] = useState(25);
  const [maintenanceNotice, setMaintenanceNotice] = useState('');

  const [smtpProvider, setSmtpProvider] = useState<SmtpProviderPreset>('zoho_in');
  const [smtpHost, setSmtpHost] = useState('smtp.zoho.in');
  const [smtpPort, setSmtpPort] = useState(465);
  const [smtpSecure, setSmtpSecure] = useState(true);
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPassword, setSmtpPassword] = useState('');
  const [showSmtpPassword, setShowSmtpPassword] = useState(false);
  const [clearSavedPassword, setClearSavedPassword] = useState(false);
  const [smtpFromName, setSmtpFromName] = useState('Pulse Messenger');
  const [smtpFromEmail, setSmtpFromEmail] = useState('');

  // Live SMTP test email state
  const [testEmailTo, setTestEmailTo] = useState(currentUser.email);
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [smtpTestResult, setSmtpTestResult] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Moderation state (Reports + Groups/Channels)
  const [reports, setReports] = useState<AdminSafetyReportDTO[]>([]);
  const [reportFilter, setReportFilter] = useState<'open' | 'resolved' | 'dismissed' | 'all'>('open');
  const [contentItems, setContentItems] = useState<AdminContentGroupDTO[]>([]);
  const [loadingModeration, setLoadingModeration] = useState(false);
  const [confirmDeleteContent, setConfirmDeleteContent] = useState<string | null>(null);

  // Audit logs state
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogDTO[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  const hydrateSettingsForm = useCallback((s: SystemSettingsDTO) => {
    setSettings(s);
    setAppName(s.appName);
    setAppDomain(s.appDomain);
    setRegistrationOpen(s.registrationOpen);
    setMaxUploadMb(s.maxUploadMb);
    setMaintenanceNotice(s.maintenanceNotice);
    setSmtpProvider(s.smtpProvider);
    setSmtpHost(s.smtpHost);
    setSmtpPort(s.smtpPort);
    setSmtpSecure(s.smtpSecure);
    setSmtpUser(s.smtpUser);
    setSmtpFromName(s.smtpFromName);
    setSmtpFromEmail(s.smtpFromEmail);
    setSmtpPassword('');
    setClearSavedPassword(false);
  }, []);

  const loadOverview = useCallback(async () => {
    setLoadingStats(true);
    try {
      const res = await authFetch('/api/admin/overview');
      if (res.ok) {
        const data = await res.json();
        setStats(data.stats);
      }
    } finally {
      setLoadingStats(false);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    setLoadingSettings(true);
    try {
      const res = await authFetch('/api/admin/settings');
      if (res.ok) {
        const data = await res.json();
        if (data.settings) hydrateSettingsForm(data.settings);
      }
    } finally {
      setLoadingSettings(false);
    }
  }, [hydrateSettingsForm]);

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const params = new URLSearchParams({
        q: userQuery.trim(),
        filter: userFilter,
      });
      const res = await authFetch(`/api/admin/users?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setUsers(data.users ?? []);
      }
    } finally {
      setLoadingUsers(false);
    }
  }, [userQuery, userFilter]);

  const loadModeration = useCallback(async () => {
    setLoadingModeration(true);
    try {
      const [reportsRes, contentRes] = await Promise.all([
        authFetch(`/api/admin/reports?status=${reportFilter}`),
        authFetch('/api/admin/content'),
      ]);
      if (reportsRes.ok) {
        const data = await reportsRes.json();
        setReports(data.reports ?? []);
      }
      if (contentRes.ok) {
        const data = await contentRes.json();
        setContentItems(data.items ?? []);
      }
    } finally {
      setLoadingModeration(false);
    }
  }, [reportFilter]);

  const loadAuditLogs = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const res = await authFetch('/api/admin/audit');
      if (res.ok) {
        const data = await res.json();
        setAuditLogs(data.logs ?? []);
      }
    } finally {
      setLoadingAudit(false);
    }
  }, []);

  useEffect(() => {
    if (section === 'overview') {
      loadOverview();
      loadSettings();
    } else if (section === 'smtp' || section === 'system') {
      setSettingsFeedback(null);
      setSmtpTestResult(null);
      loadSettings();
    } else if (section === 'moderation') {
      loadModeration();
    } else if (section === 'audit') {
      loadAuditLogs();
    }
  }, [section, loadOverview, loadSettings, loadModeration, loadAuditLogs]);

  useEffect(() => {
    if (section !== 'users') return;
    const timer = window.setTimeout(() => {
      loadUsers();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [section, loadUsers]);

  // Actions
  async function handlePurgeExpired() {
    setPurging(true);
    try {
      const res = await authFetch('/api/admin/maintenance/purge', { method: 'POST' });
      if (res.ok) {
        onShowToast?.('Expired stories, messages, OTPs, and sessions purged.');
        loadOverview();
      } else {
        onShowToast?.('Could not run cleanup.');
      }
    } finally {
      setPurging(false);
    }
  }

  async function handleUpdateUser(
    targetId: number,
    patch: { role?: 'admin' | 'user'; isSuspended?: boolean },
  ) {
    setBusyUserId(targetId);
    try {
      const res = await authFetch(`/api/admin/users/${targetId}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShowToast?.(data.error ?? 'Could not update user.');
      } else {
        onShowToast?.('User account updated.');
        loadUsers();
        loadOverview();
      }
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleRevokeSessions(targetId: number) {
    setBusyUserId(targetId);
    try {
      const res = await authFetch(`/api/admin/users/${targetId}/revoke-sessions`, {
        method: 'POST',
      });
      if (res.ok) {
        onShowToast?.('All active sessions revoked for user.');
        loadUsers();
        loadOverview();
      } else {
        onShowToast?.('Could not revoke user sessions.');
      }
    } finally {
      setBusyUserId(null);
    }
  }

  async function handleDeleteUser(targetId: number) {
    setBusyUserId(targetId);
    try {
      const res = await authFetch(`/api/admin/users/${targetId}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShowToast?.(data.error ?? 'Could not delete user.');
      } else {
        setConfirmDeleteUserId(null);
        onShowToast?.('User account removed.');
        loadUsers();
        loadOverview();
      }
    } finally {
      setBusyUserId(null);
    }
  }

  function handleSelectPreset(preset: (typeof SMTP_PRESETS)[number]) {
    setSmtpProvider(preset.id);
    if (preset.host) setSmtpHost(preset.host);
    setSmtpPort(preset.port);
    setSmtpSecure(preset.secure);
    if (preset.defaultUser && !smtpUser.trim()) {
      setSmtpUser(preset.defaultUser);
    }
  }

  async function handleSaveSmtp(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsFeedback(null);
    try {
      const payload: Record<string, unknown> = {
        smtpProvider,
        smtpHost: smtpHost.trim(),
        smtpPort: Number(smtpPort),
        smtpSecure,
        smtpUser: smtpUser.trim(),
        smtpFromName: smtpFromName.trim(),
        smtpFromEmail: smtpFromEmail.trim(),
      };
      if (clearSavedPassword) {
        payload.smtpPass = '__CLEAR__';
      } else if (smtpPassword.trim()) {
        payload.smtpPass = smtpPassword.trim();
      }
      const res = await authFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSettingsFeedback({ type: 'err', text: data.error ?? 'Could not save SMTP settings.' });
      } else {
        hydrateSettingsForm(data.settings);
        setSettingsFeedback({
          type: 'ok',
          text: 'SMTP configuration saved and password encrypted at rest.',
        });
        onShowToast?.('SMTP settings saved.');
      }
    } catch {
      setSettingsFeedback({ type: 'err', text: 'Network error while saving SMTP settings.' });
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleTestSmtp(e: React.FormEvent) {
    e.preventDefault();
    setTestingSmtp(true);
    setSmtpTestResult(null);
    try {
      const res = await authFetch('/api/admin/smtp/test', {
        method: 'POST',
        body: JSON.stringify({ to: testEmailTo.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSmtpTestResult({
          type: 'err',
          text: data.error ?? 'SMTP test failed. Double-check host, port, and Zoho App Password.',
        });
      } else {
        setSmtpTestResult({
          type: 'ok',
          text: `SMTP verified! Test email delivered to ${data.sentTo}.`,
        });
      }
    } catch {
      setSmtpTestResult({ type: 'err', text: 'Network error while testing SMTP connection.' });
    } finally {
      setTestingSmtp(false);
    }
  }

  async function handleSaveSystem(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    setSettingsFeedback(null);
    try {
      const res = await authFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          appName: appName.trim(),
          appDomain: appDomain.trim(),
          registrationOpen,
          maxUploadMb: Number(maxUploadMb),
          maintenanceNotice: maintenanceNotice.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSettingsFeedback({ type: 'err', text: data.error ?? 'Could not save system settings.' });
      } else {
        hydrateSettingsForm(data.settings);
        onMaintenanceNoticeChanged?.(data.settings.maintenanceNotice || '');
        setSettingsFeedback({ type: 'ok', text: 'System & domain settings saved.' });
        onShowToast?.('System settings updated.');
      }
    } catch {
      setSettingsFeedback({ type: 'err', text: 'Network error while saving system settings.' });
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleResolveReport(
    reportId: number,
    status: 'resolved' | 'dismissed',
    suspendTarget = false,
  ) {
    const res = await authFetch(`/api/admin/reports/${reportId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, suspendTarget }),
    });
    if (res.ok) {
      onShowToast?.(
        suspendTarget
          ? 'Report resolved and reported account suspended.'
          : `Report marked as ${status}.`,
      );
      loadModeration();
      loadOverview();
    } else {
      onShowToast?.('Could not update report.');
    }
  }

  async function handleDeleteContent(type: 'group' | 'channel', id: number) {
    const res = await authFetch(`/api/admin/content/${type}/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setConfirmDeleteContent(null);
      onShowToast?.(`${type === 'channel' ? 'Channel' : 'Group'} removed.`);
      loadModeration();
      loadOverview();
    } else {
      onShowToast?.('Could not remove item.');
    }
  }

  const navItems: Array<{ id: AdminSection; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'users', label: 'Users', icon: Users },
    { id: 'smtp', label: 'SMTP & Zoho', icon: Mail },
    { id: 'system', label: 'Domain & System', icon: Sliders },
    { id: 'moderation', label: 'Safety & Groups', icon: ShieldAlert },
    { id: 'audit', label: 'Audit Log', icon: ClipboardList },
  ];

  return (
    <div className="flex-1 h-full overflow-y-auto bg-[#F8FAFC] dark:bg-[#090E1A] p-4 sm:p-8 pb-24 lg:pb-8">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Top Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-indigo-600 dark:text-indigo-400">
              <Shield className="w-3.5 h-3.5" />
              <span className="font-mono">{settings?.appDomain || 'pulse.xperiserv.in'}</span>
            </div>
            <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
              System Administration
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              Manage users, Zoho SMTP Email OTP delivery, domain settings, moderation, and audit
              activity.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (section === 'overview') loadOverview();
                else if (section === 'users') loadUsers();
                else if (section === 'smtp' || section === 'system') loadSettings();
                else if (section === 'moderation') loadModeration();
                else if (section === 'audit') loadAuditLogs();
              }}
              className="min-h-[40px] px-3.5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-500 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Navigation Strip */}
        <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-x-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`min-h-[40px] px-3.5 rounded-lg text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* SECTION 1: OVERVIEW */}
        {section === 'overview' && (
          <div className="space-y-6">
            {loadingStats && !stats ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {[1, 2, 3, 4, 5, 6].map((i) => (
                  <div
                    key={i}
                    className="h-28 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 animate-pulse"
                  />
                ))}
              </div>
            ) : stats ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span>Total Users</span>
                      <Users className="w-4 h-4 text-indigo-500" />
                    </div>
                    <p className="mt-2 font-display text-3xl font-bold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
                      {stats.totalUsers}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {stats.onlineUsers} online · {stats.adminCount} admin ·{' '}
                      {stats.suspendedUsers} suspended
                    </p>
                  </div>

                  <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span>Messages Stored</span>
                      <MessageSquare className="w-4 h-4 text-indigo-500" />
                    </div>
                    <p className="mt-2 font-display text-3xl font-bold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
                      {stats.totalMessages}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      Across {stats.totalConversations} conversations
                    </p>
                  </div>

                  <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span>Groups &amp; Channels</span>
                      <Globe className="w-4 h-4 text-indigo-500" />
                    </div>
                    <p className="mt-2 font-display text-3xl font-bold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
                      {stats.totalGroups + stats.totalChannels}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {stats.totalGroups} groups · {stats.totalChannels} broadcast channels
                    </p>
                  </div>

                  <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span>Active Sessions</span>
                      <Activity className="w-4 h-4 text-emerald-500" />
                    </div>
                    <p className="mt-2 font-display text-3xl font-bold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
                      {stats.activeSessions}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {stats.activeStories} active 24h stories · Uptime {formatUptime(stats.uptimeSec)}
                    </p>
                  </div>

                  <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span>Open Safety Reports</span>
                      <ShieldAlert
                        className={`w-4 h-4 ${stats.openReports > 0 ? 'text-amber-500' : 'text-emerald-500'}`}
                      />
                    </div>
                    <p className="mt-2 font-display text-3xl font-bold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
                      {stats.openReports}
                    </p>
                    <button
                      type="button"
                      onClick={() => setSection('moderation')}
                      className="mt-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                    >
                      Review moderation queue →
                    </button>
                  </div>

                  <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span>Media Storage</span>
                      <HardDrive className="w-4 h-4 text-indigo-500" />
                    </div>
                    <p className="mt-2 font-display text-3xl font-bold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatBytes(stats.totalMediaBytes)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {stats.totalMediaFiles} uploaded files
                    </p>
                  </div>
                </div>

                {/* Operational Health & Maintenance */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 text-sm font-display font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                        <Mail className="w-4 h-4 text-indigo-500" />
                        <span>Email OTP Delivery (SMTP)</span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        {stats.smtpConfigured
                          ? `Active via ${settings?.smtpHost || 'SMTP'} (${settings?.smtpSource === 'database' ? 'Database config' : 'Environment variables'}).`
                          : 'SMTP credentials are not configured yet. Configure Zoho SMTP to deliver live 6-digit login codes.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection('smtp')}
                      className="min-h-[38px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium shrink-0 cursor-pointer"
                    >
                      {stats.smtpConfigured ? 'Manage SMTP' : 'Configure Zoho'}
                    </button>
                  </div>

                  <div className="p-5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 text-sm font-display font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                        <Trash2 className="w-4 h-4 text-slate-500" />
                        <span>Database Maintenance</span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                        Immediately remove expired 24-hour status stories, disappearing messages,
                        used OTP codes, and expired sessions.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={purging}
                      onClick={handlePurgeExpired}
                      className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-500 shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      {purging ? 'Purging…' : 'Purge expired'}
                    </button>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        )}

        {/* SECTION 2: USERS MANAGEMENT */}
        {section === 'users' && (
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <input
                type="search"
                value={userQuery}
                onChange={(e) => setUserQuery(e.target.value)}
                placeholder="Search by @username, name, or email…"
                className="flex-1 max-w-sm px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
              />
              <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#090E1A]">
                {(['all', 'admins', 'suspended', 'online'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setUserFilter(f)}
                    className={`min-h-[34px] px-3 rounded-lg text-xs font-medium capitalize transition-colors cursor-pointer ${
                      userFilter === f
                        ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white shadow-xs'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {loadingUsers ? (
              <div className="p-6 space-y-3">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="h-14 rounded-xl bg-slate-100 dark:bg-slate-800/60 animate-pulse"
                  />
                ))}
              </div>
            ) : users.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                No user accounts matched this filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-[#090E1A]/60">
                      <th className="py-3 px-4 font-medium">Account</th>
                      <th className="py-3 px-4 font-medium">Role &amp; Status</th>
                      <th className="py-3 px-4 font-medium">Activity</th>
                      <th className="py-3 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                    {users.map((u) => {
                      const isSelf = u.id === currentUser.id;
                      const busy = busyUserId === u.id;
                      return (
                        <tr
                          key={u.id}
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                        >
                          <td className="py-3.5 px-4">
                            <div className="flex items-center gap-3 min-w-[200px]">
                              <Avatar
                                name={u.displayName}
                                src={u.avatarUrl}
                                size="sm"
                                online={u.online}
                              />
                              <div className="min-w-0">
                                <p className="font-medium text-sm text-[#0F172A] dark:text-[#F8FAFC] truncate">
                                  {u.displayName}
                                  {isSelf && (
                                    <span className="ml-1.5 text-[11px] font-normal text-indigo-600 dark:text-indigo-400">
                                      (You)
                                    </span>
                                  )}
                                </p>
                                <p className="text-slate-500 dark:text-slate-400 truncate">
                                  {u.username && (
                                    <span className="font-mono text-indigo-600 dark:text-indigo-400 mr-1.5">
                                      @{u.username}
                                    </span>
                                  )}
                                  <span>{u.email}</span>
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <div className="space-y-0.5">
                              <p
                                className={`font-medium ${
                                  u.role === 'admin'
                                    ? 'text-indigo-600 dark:text-indigo-400'
                                    : 'text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {u.role === 'admin' ? 'Administrator' : 'Member'}
                              </p>
                              <p
                                className={
                                  u.isSuspended
                                    ? 'text-rose-600 dark:text-rose-400 font-medium'
                                    : u.online
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-slate-400'
                                }
                              >
                                {u.isSuspended ? 'Suspended' : u.online ? 'Online now' : 'Offline'}
                              </p>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            <p>{u.messageCount} msgs</p>
                            <p className="text-[11px] text-slate-400">
                              {u.activeSessionCount} sessions · joined{' '}
                              {formatConversationDate(u.createdAt)}
                            </p>
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isSelf || busy}
                                onClick={() =>
                                  handleUpdateUser(u.id, {
                                    role: u.role === 'admin' ? 'user' : 'admin',
                                  })
                                }
                                title={
                                  u.role === 'admin' ? 'Demote to standard member' : 'Promote to admin'
                                }
                                className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-500 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                              >
                                {u.role === 'admin' ? (
                                  <>
                                    <ShieldOff className="w-3.5 h-3.5" />
                                    <span>Demote</span>
                                  </>
                                ) : (
                                  <>
                                    <ShieldCheck className="w-3.5 h-3.5" />
                                    <span>Admin</span>
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                disabled={isSelf || busy}
                                onClick={() =>
                                  handleUpdateUser(u.id, { isSuspended: !u.isSuspended })
                                }
                                className={`min-h-[34px] px-2.5 rounded-lg border inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                  u.isSuspended
                                    ? 'border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                                    : 'border-amber-200 dark:border-amber-500/30 text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                <Ban className="w-3.5 h-3.5" />
                                <span>{u.isSuspended ? 'Reactivate' : 'Suspend'}</span>
                              </button>

                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleRevokeSessions(u.id)}
                                title="Force sign out all active sessions"
                                className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-500 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                              >
                                <LogOut className="w-3.5 h-3.5" />
                                <span>Logout</span>
                              </button>

                              {confirmDeleteUserId === u.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isSelf || busy}
                                    onClick={() => handleDeleteUser(u.id)}
                                    className="min-h-[34px] px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-medium cursor-pointer"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteUserId(null)}
                                    className="min-h-[34px] px-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isSelf || busy}
                                  onClick={() => setConfirmDeleteUserId(u.id)}
                                  title="Delete user account permanently"
                                  className="min-h-[34px] px-2 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* SECTION 3: SMTP & ZOHO CONFIGURATION */}
        {section === 'smtp' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleSaveSmtp}
              className="lg:col-span-7 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5"
            >
              <div>
                <h2 className="font-display text-lg font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Zoho &amp; Custom SMTP Configuration
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Used to deliver 6-digit Email OTP login codes. Your App Password is encrypted with
                  AES-256-GCM before storage in PostgreSQL.
                </p>
              </div>

              {settingsFeedback && (
                <div
                  className={`px-3.5 py-2.5 rounded-xl text-xs border ${
                    settingsFeedback.type === 'ok'
                      ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {settingsFeedback.text}
                </div>
              )}

              {/* Provider Presets */}
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
                  Quick provider preset
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {SMTP_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectPreset(preset)}
                      className={`min-h-[38px] px-3 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                        smtpProvider === preset.id
                          ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    SMTP Host
                  </label>
                  <input
                    type="text"
                    required
                    value={smtpHost}
                    onChange={(e) => setSmtpHost(e.target.value)}
                    placeholder="smtp.zeptomail.in"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Port
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={65535}
                    value={smtpPort}
                    onChange={(e) => setSmtpPort(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between gap-4 p-3 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 cursor-pointer">
                <div>
                  <p className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                    Use SSL / Implicit TLS
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Enable for port 465 (SSL). Turn off for port 587 (STARTTLS).
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={smtpSecure}
                  onChange={(e) => setSmtpSecure(e.target.checked)}
                  className="w-4 h-4 accent-indigo-600"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    SMTP Username
                  </label>
                  <input
                    type="text"
                    required
                    value={smtpUser}
                    onChange={(e) => setSmtpUser(e.target.value)}
                    placeholder="emailapikey or noreply@domain"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                      SMTP Password / Send Mail Token
                    </label>
                    {settings?.smtpPasswordConfigured && (
                      <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                        Encrypted &amp; saved
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={showSmtpPassword ? 'text' : 'password'}
                      value={smtpPassword}
                      onChange={(e) => {
                        setSmtpPassword(e.target.value);
                        if (e.target.value) setClearSavedPassword(false);
                      }}
                      placeholder={
                        settings?.smtpPasswordConfigured
                          ? 'Leave blank to keep saved password'
                          : 'Paste ZeptoMail token or Zoho App Password'
                      }
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSmtpPassword((v) => !v)}
                      aria-label="Toggle password visibility"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showSmtpPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                  {settings?.smtpPasswordConfigured && (
                    <label className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={clearSavedPassword}
                        onChange={(e) => {
                          setClearSavedPassword(e.target.checked);
                          if (e.target.checked) setSmtpPassword('');
                        }}
                        className="accent-rose-600"
                      />
                      <span>Clear saved SMTP password</span>
                    </label>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Sender Name
                  </label>
                  <input
                    type="text"
                    required
                    value={smtpFromName}
                    onChange={(e) => setSmtpFromName(e.target.value)}
                    placeholder="Pulse Messenger"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    From Email (verified sender domain)
                  </label>
                  <input
                    type="email"
                    required
                    value={smtpFromEmail}
                    onChange={(e) => setSmtpFromEmail(e.target.value)}
                    placeholder="info@mailsystem.xperiserv.in"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingSettings || loadingSettings}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Check className="w-4 h-4" />
                <span>{savingSettings ? 'Saving…' : 'Save SMTP Settings'}</span>
              </button>
            </form>

            {/* Right Column: Live Test Email + Zoho App Password Guide */}
            <div className="lg:col-span-5 space-y-5">
              <form
                onSubmit={handleTestSmtp}
                className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4"
              >
                <div className="flex items-center gap-2 text-sm font-display font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  <Send className="w-4 h-4 text-indigo-500" />
                  <span>Test Live SMTP Delivery</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Save your settings first, then send a real test message to verify your Zoho SMTP
                  handshake and inbox delivery.
                </p>

                {smtpTestResult && (
                  <div
                    className={`px-3.5 py-2.5 rounded-xl text-xs border ${
                      smtpTestResult.type === 'ok'
                        ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {smtpTestResult.text}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Recipient email
                  </label>
                  <input
                    type="email"
                    required
                    value={testEmailTo}
                    onChange={(e) => setTestEmailTo(e.target.value)}
                    placeholder={currentUser.email}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={testingSmtp}
                  className="w-full min-h-[42px] px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{testingSmtp ? 'Testing connection…' : 'Send Test Email'}</span>
                </button>
              </form>

              <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-3">
                <div className="flex items-center gap-2 text-sm font-display font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  <KeyRound className="w-4 h-4 text-indigo-500" />
                  <span>Zoho Mail App Password Setup</span>
                </div>
                <ol className="text-xs text-slate-600 dark:text-slate-400 space-y-2 list-decimal list-inside leading-relaxed">
                  <li>
                    Open <strong>Zoho Accounts → Security → App Passwords</strong> and generate a
                    dedicated password named <span className="font-mono">Pulse SMTP</span>.
                  </li>
                  <li>
                    Pick <strong>Zoho India</strong> (<span className="font-mono">smtp.zoho.in</span>
                    ) if your Zoho account is on <span className="font-mono">.in</span>, or{' '}
                    <strong>Zoho Global</strong> (<span className="font-mono">smtp.zoho.com</span>).
                  </li>
                  <li>
                    Ensure <strong>SMTP Access</strong> is enabled in Zoho Mail Settings and that{' '}
                    <strong>From Email</strong> matches your authenticated Zoho mailbox or verified
                    alias.
                  </li>
                </ol>
              </div>
            </div>
          </div>
        )}

        {/* SECTION 4: SYSTEM & DOMAIN SETTINGS */}
        {section === 'system' && (
          <form
            onSubmit={handleSaveSystem}
            className="max-w-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5"
          >
            <div>
              <h2 className="font-display text-lg font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Domain &amp; Platform Controls
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Configure your public Pulse domain, user sign-up policy, upload limits, and
                system-wide announcements.
              </p>
            </div>

            {settingsFeedback && (
              <div
                className={`px-3.5 py-2.5 rounded-xl text-xs border ${
                  settingsFeedback.type === 'ok'
                    ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
                }`}
              >
                {settingsFeedback.text}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Application Name
                </label>
                <input
                  type="text"
                  required
                  value={appName}
                  onChange={(e) => setAppName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Public Domain
                </label>
                <input
                  type="text"
                  required
                  value={appDomain}
                  onChange={(e) => setAppDomain(e.target.value)}
                  placeholder="pulse.xperiserv.in"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono focus:outline-none focus:border-indigo-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Max Media Upload Size (MB)
              </label>
              <input
                type="number"
                min={1}
                max={100}
                required
                value={maxUploadMb}
                onChange={(e) => setMaxUploadMb(Number(e.target.value))}
                className="w-36 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-indigo-500"
              />
            </div>

            <label className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 cursor-pointer">
              <div>
                <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                  Allow new user sign-ups
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  When disabled, only existing email accounts can receive OTP codes and sign in.
                </p>
              </div>
              <input
                type="checkbox"
                checked={registrationOpen}
                onChange={(e) => setRegistrationOpen(e.target.checked)}
                className="w-4 h-4 accent-indigo-600"
              />
            </label>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                System Announcement / Maintenance Banner (optional)
              </label>
              <input
                type="text"
                maxLength={280}
                value={maintenanceNotice}
                onChange={(e) => setMaintenanceNotice(e.target.value)}
                placeholder="Leave blank to hide banner across Pulse"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
              />
            </div>

            <button
              type="submit"
              disabled={savingSettings}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              <span>{savingSettings ? 'Saving…' : 'Save System Settings'}</span>
            </button>
          </form>
        )}

        {/* SECTION 5: SAFETY REPORTS & CONTENT MODERATION */}
        {section === 'moderation' && (
          <div className="space-y-6">
            {/* Safety Reports */}
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    Safety &amp; Abuse Reports
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Review confidential reports submitted by users and take action.
                  </p>
                </div>
                <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#090E1A]">
                  {(['open', 'resolved', 'dismissed', 'all'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setReportFilter(st)}
                      className={`min-h-[34px] px-3 rounded-lg text-xs font-medium capitalize cursor-pointer ${
                        reportFilter === st
                          ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white shadow-xs'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              {loadingModeration ? (
                <div className="p-6 text-xs text-slate-400">Loading reports…</div>
              ) : reports.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No safety reports in this queue.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {reports.map((rep) => (
                    <div
                      key={rep.id}
                      className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          <span className="font-semibold uppercase tracking-wide text-[#0F172A] dark:text-[#F8FAFC]">
                            {rep.reason}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="font-mono tabular-nums text-slate-500">
                            {formatConversationDate(rep.createdAt)}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="capitalize font-medium text-indigo-600 dark:text-indigo-400">
                            {rep.status}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300">
                          Reported user: <strong>{rep.targetName}</strong> ({rep.targetEmail}) — by{' '}
                          {rep.reporterName}
                        </p>
                        {rep.details && (
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            &ldquo;{rep.details}&rdquo;
                          </p>
                        )}
                      </div>

                      {rep.status === 'open' && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleResolveReport(rep.id, 'resolved', false)}
                            className="min-h-[36px] px-3 rounded-lg border border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Resolve</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleResolveReport(rep.id, 'resolved', true)}
                            className="min-h-[36px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>Resolve &amp; Suspend</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleResolveReport(rep.id, 'dismissed', false)}
                            className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Dismiss</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Groups & Broadcast Channels */}
            <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
              <div className="p-5 border-b border-slate-200 dark:border-slate-800">
                <h2 className="font-display text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Groups &amp; Broadcast Channels
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Oversee active group chats and public channels across Pulse.
                </p>
              </div>

              {contentItems.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No groups or broadcast channels exist yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {contentItems.map((item) => {
                    const key = `${item.type}:${item.id}`;
                    return (
                      <div
                        key={key}
                        className="p-4 sm:px-5 flex items-center justify-between gap-4"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] truncate">
                            {item.name}
                            {item.handle && (
                              <span className="ml-2 text-xs font-mono text-indigo-600 dark:text-indigo-400">
                                @{item.handle}
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            {item.type === 'channel' ? 'Broadcast Channel' : 'Group Chat'} ·{' '}
                            {item.memberCount} members · created by {item.creatorName}
                          </p>
                        </div>

                        {confirmDeleteContent === key ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleDeleteContent(item.type, item.id)}
                              className="min-h-[34px] px-3 rounded-lg bg-rose-600 text-white text-xs font-medium cursor-pointer"
                            >
                              Confirm remove
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteContent(null)}
                              className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-500 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteContent(key)}
                            className="min-h-[34px] px-3 rounded-lg border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* SECTION 6: AUDIT LOG */}
        {section === 'audit' && (
          <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            <div className="p-5 border-b border-slate-200 dark:border-slate-800">
              <h2 className="font-display text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Admin Audit Log
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Chronological record of configuration updates, SMTP tests, and moderation actions.
              </p>
            </div>
            {loadingAudit ? (
              <div className="p-6 text-xs text-slate-400">Loading audit history…</div>
            ) : auditLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No administrative actions recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-[#090E1A]/60">
                      <th className="py-3 px-4 font-medium">Time</th>
                      <th className="py-3 px-4 font-medium">Admin</th>
                      <th className="py-3 px-4 font-medium">Action</th>
                      <th className="py-3 px-4 font-medium">Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-3 px-4 whitespace-nowrap font-mono tabular-nums text-slate-500">
                          {formatConversationDate(log.createdAt)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                            {log.adminName}
                          </span>
                          <span className="block text-[11px] text-slate-400">{log.adminEmail}</span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap font-mono text-indigo-600 dark:text-indigo-400">
                          {log.action}
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                          {log.summary}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
