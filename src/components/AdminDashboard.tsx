import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  BellRing,
  Check,
  CheckCircle2,
  ClipboardList,
  Download,
  Eye,
  EyeOff,
  Flag,
  Globe,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Mail,
  Megaphone,
  MessageSquare,
  Phone,
  PhoneOff,
  RefreshCw,
  Search,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sliders,
  Smartphone,
  Trash2,
  Users,
  Video,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AdminActiveCallDTO,
  AdminAuditLogDTO,
  AdminContentGroupDTO,
  AdminOverviewStatsDTO,
  AdminSafetyReportDTO,
  AdminUserRowDTO,
  AnnouncementLevel,
  PublicAppConfigDTO,
  SafetyReportSeverity,
  SmtpProviderPreset,
  SystemAnnouncementDTO,
  SystemSettingsDTO,
  TargetPlatform,
  UserProfile,
} from '../shared/types.ts';
import { authFetch } from '../lib/firebase.ts';
import { formatConversationDate } from '../lib/offlineQueue.ts';
import { triggerCsvDownload } from '../lib/adminExport.ts';
import { Avatar } from './Avatar.tsx';

type AdminSection = 'overview' | 'moderation' | 'users' | 'system' | 'smtp' | 'audit';

interface AdminDashboardProps {
  currentUser: UserProfile;
  liveReportsVersion?: number;
  onOpenReportsCountChange?: (count: number) => void;
  onMaintenanceNoticeChanged?: (notice: string) => void;
  onAppConfigChanged?: (config: PublicAppConfigDTO) => void;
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

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatUptime(sec: number): string {
  const days = Math.floor(sec / 86400);
  const hrs = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (days > 0) return `${days}d ${hrs}h`;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

function severityTone(sev: SafetyReportSeverity): string {
  switch (sev) {
    case 'critical':
      return 'bg-rose-600 text-white';
    case 'high':
      return 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300';
    case 'medium':
      return 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300';
    default:
      return 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300';
  }
}

export function AdminDashboard({
  currentUser,
  liveReportsVersion = 0,
  onOpenReportsCountChange,
  onMaintenanceNoticeChanged,
  onAppConfigChanged,
  onShowToast,
}: AdminDashboardProps) {
  const [section, setSection] = useState<AdminSection>('overview');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [stats, setStats] = useState<AdminOverviewStatsDTO | null>(null);
  const [activeCalls, setActiveCalls] = useState<AdminActiveCallDTO[]>([]);
  const [settings, setSettings] = useState<SystemSettingsDTO | null>(null);
  const [users, setUsers] = useState<AdminUserRowDTO[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userFilter, setUserFilter] = useState<'all' | 'admins' | 'suspended' | 'online' | 'warned'>('all');

  const [reports, setReports] = useState<AdminSafetyReportDTO[]>([]);
  const [reportFilter, setReportFilter] = useState<'all' | 'open' | 'resolved' | 'dismissed'>('open');
  const [severityFilter, setSeverityFilter] = useState<'all' | SafetyReportSeverity>('all');
  const [reportSearch, setReportSearch] = useState('');
  const [reportNotesDraft, setReportNotesDraft] = useState<Record<number, string>>({});

  const [contentItems, setContentItems] = useState<AdminContentGroupDTO[]>([]);
  const [announcements, setAnnouncements] = useState<SystemAnnouncementDTO[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogDTO[]>([]);
  const [auditSearch, setAuditSearch] = useState('');

  // Inline warn / suspend dialog state
  const [warnTarget, setWarnTarget] = useState<{ userId: number; name: string; reportId?: number } | null>(null);
  const [warnMessage, setWarnMessage] = useState('');
  const [suspendTarget, setSuspendTarget] = useState<{ userId: number; name: string; reportId?: number } | null>(null);
  const [suspendReason, setSuspendReason] = useState('');

  // New announcement form state
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annLevel, setAnnLevel] = useState<AnnouncementLevel>('info');
  const [annPlatform, setAnnPlatform] = useState<TargetPlatform>('all');
  const [creatingAnn, setCreatingAnn] = useState(false);

  // SMTP form state
  const [smtpProvider, setSmtpProvider] = useState<SmtpProviderPreset>('zeptomail_in');
  const [smtpHost, setSmtpHost] = useState('smtp.zeptomail.in');
  const [smtpPort, setSmtpPort] = useState(465);
  const [smtpSecure, setSmtpSecure] = useState(true);
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [showSmtpPass, setShowSmtpPass] = useState(false);
  const [smtpFromName, setSmtpFromName] = useState('Pulse Messenger');
  const [smtpFromEmail, setSmtpFromEmail] = useState('');
  const [savingSmtp, setSavingSmtp] = useState(false);
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [testEmailTo, setTestEmailTo] = useState(currentUser.email);

  // App & Android controls state
  const [appName, setAppName] = useState('Pulse');
  const [appDomain, setAppDomain] = useState('pulse.xperiserv.in');
  const [registrationOpen, setRegistrationOpen] = useState(true);
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [maintenanceNotice, setMaintenanceNotice] = useState('');
  const [callsEnabled, setCallsEnabled] = useState(true);
  const [groupsEnabled, setGroupsEnabled] = useState(true);
  const [storiesEnabled, setStoriesEnabled] = useState(true);
  const [channelsEnabled, setChannelsEnabled] = useState(true);
  const [mediaUploadsEnabled, setMediaUploadsEnabled] = useState(true);
  const [maxUploadMb, setMaxUploadMb] = useState(25);
  const [androidMinVersion, setAndroidMinVersion] = useState('1.0.0');
  const [androidDownloadUrl, setAndroidDownloadUrl] = useState('');
  const [webPushEnabled, setWebPushEnabled] = useState(true);
  const [savingSystem, setSavingSystem] = useState(false);
  const [purging, setPurging] = useState(false);
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null);

  const hydrateSettingsForm = useCallback((cfg: SystemSettingsDTO) => {
    setSettings(cfg);
    setSmtpProvider(cfg.smtpProvider);
    setSmtpHost(cfg.smtpHost);
    setSmtpPort(cfg.smtpPort);
    setSmtpSecure(cfg.smtpSecure);
    setSmtpUser(cfg.smtpUser);
    setSmtpFromName(cfg.smtpFromName);
    setSmtpFromEmail(cfg.smtpFromEmail);
    setAppName(cfg.appName);
    setAppDomain(cfg.appDomain);
    setRegistrationOpen(cfg.registrationOpen);
    setMaintenanceMode(cfg.maintenanceMode);
    setMaintenanceNotice(cfg.maintenanceNotice);
    setCallsEnabled(cfg.callsEnabled);
    setGroupsEnabled(cfg.groupsEnabled);
    setStoriesEnabled(cfg.storiesEnabled);
    setChannelsEnabled(cfg.channelsEnabled);
    setMediaUploadsEnabled(cfg.mediaUploadsEnabled);
    setMaxUploadMb(cfg.maxUploadMb);
    setAndroidMinVersion(cfg.androidMinVersion);
    setAndroidDownloadUrl(cfg.androidDownloadUrl);
    setWebPushEnabled(cfg.webPushEnabled);
  }, []);

  const loadOverviewAndSettings = useCallback(async () => {
    const [ovRes, cfgRes, callsRes] = await Promise.all([
      authFetch('/api/admin/overview'),
      authFetch('/api/admin/settings'),
      authFetch('/api/admin/calls/active'),
    ]);
    if (ovRes.ok) {
      const data = await ovRes.json();
      setStats(data.stats);
      onOpenReportsCountChange?.(data.stats?.openReports ?? 0);
    }
    if (cfgRes.ok) {
      const data = await cfgRes.json();
      if (data.settings) hydrateSettingsForm(data.settings);
    }
    if (callsRes.ok) {
      const data = await callsRes.json();
      setActiveCalls(data.calls ?? []);
    }
  }, [hydrateSettingsForm, onOpenReportsCountChange]);

  const loadUsers = useCallback(async () => {
    const params = new URLSearchParams();
    if (userSearch.trim()) params.set('q', userSearch.trim());
    params.set('filter', userFilter);
    const res = await authFetch(`/api/admin/users?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      setUsers(data.users ?? []);
    }
  }, [userFilter, userSearch]);

  const loadModeration = useCallback(async () => {
    const params = new URLSearchParams();
    params.set('status', reportFilter);
    params.set('severity', severityFilter);
    const [repRes, contentRes] = await Promise.all([
      authFetch(`/api/admin/reports?${params.toString()}`),
      authFetch('/api/admin/content'),
    ]);
    if (repRes.ok) {
      const data = await repRes.json();
      const list = (data.reports ?? []) as AdminSafetyReportDTO[];
      setReports(list);
      setReportNotesDraft((prev) => {
        const next = { ...prev };
        for (const r of list) {
          if (next[r.id] === undefined) next[r.id] = r.adminNotes || '';
        }
        return next;
      });
    }
    if (contentRes.ok) {
      const data = await contentRes.json();
      setContentItems(data.items ?? []);
    }
  }, [reportFilter, severityFilter]);

  const loadAnnouncements = useCallback(async () => {
    const res = await authFetch('/api/admin/announcements');
    if (res.ok) {
      const data = await res.json();
      setAnnouncements(data.announcements ?? []);
    }
  }, []);

  const loadAudit = useCallback(async () => {
    const res = await authFetch('/api/admin/audit');
    if (res.ok) {
      const data = await res.json();
      setAuditLogs(data.logs ?? []);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        loadOverviewAndSettings(),
        loadUsers(),
        loadModeration(),
        loadAnnouncements(),
        loadAudit(),
      ]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [loadOverviewAndSettings, loadUsers, loadModeration, loadAnnouncements, loadAudit]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Live refresh whenever a new report or report update arrives via Socket.IO
  useEffect(() => {
    if (liveReportsVersion > 0) {
      void Promise.all([loadOverviewAndSettings(), loadModeration()]);
    }
  }, [liveReportsVersion, loadOverviewAndSettings, loadModeration]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadUsers();
    }, 200);
    return () => window.clearTimeout(timer);
  }, [loadUsers]);

  useEffect(() => {
    void loadModeration();
  }, [loadModeration]);

  const filteredReports = useMemo(() => {
    const q = reportSearch.trim().toLowerCase();
    if (!q) return reports;
    return reports.filter(
      (r) =>
        r.reporterName.toLowerCase().includes(q) ||
        r.reporterEmail.toLowerCase().includes(q) ||
        r.targetName.toLowerCase().includes(q) ||
        r.targetEmail.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q) ||
        r.details.toLowerCase().includes(q) ||
        (r.messagePreview ?? '').toLowerCase().includes(q),
    );
  }, [reports, reportSearch]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (l) =>
        l.adminName.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.summary.toLowerCase().includes(q),
    );
  }, [auditLogs, auditSearch]);

  function applySmtpPreset(presetId: SmtpProviderPreset) {
    setSmtpProvider(presetId);
    const preset = SMTP_PRESETS.find((p) => p.id === presetId);
    if (preset && preset.id !== 'custom') {
      setSmtpHost(preset.host);
      setSmtpPort(preset.port);
      setSmtpSecure(preset.secure);
      if (preset.defaultUser) setSmtpUser(preset.defaultUser);
    }
  }

  async function patchSettings(payload: Record<string, unknown>, successMsg: string) {
    const res = await authFetch('/api/admin/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      onShowToast?.(data.error || 'Could not update settings.');
      return false;
    }
    if (data.settings) hydrateSettingsForm(data.settings);
    if (data.appConfig) {
      onAppConfigChanged?.(data.appConfig);
      onMaintenanceNoticeChanged?.(data.appConfig.maintenanceNotice ?? '');
    }
    onShowToast?.(successMsg);
    await Promise.all([loadOverviewAndSettings(), loadAudit()]);
    return true;
  }

  async function handleQuickToggle(field: string, value: boolean, label: string) {
    setBusyActionKey(`toggle:${field}`);
    try {
      await patchSettings({ [field]: value }, `${label} ${value ? 'enabled' : 'disabled'}.`);
    } finally {
      setBusyActionKey(null);
    }
  }

  async function handleSaveSmtp(e: React.FormEvent) {
    e.preventDefault();
    setSavingSmtp(true);
    try {
      const ok = await patchSettings(
        {
          smtpProvider,
          smtpHost: smtpHost.trim(),
          smtpPort: Number(smtpPort),
          smtpSecure,
          smtpUser: smtpUser.trim(),
          smtpFromName: smtpFromName.trim(),
          smtpFromEmail: smtpFromEmail.trim(),
          ...(smtpPass.trim() ? { smtpPass: smtpPass.trim() } : {}),
        },
        'SMTP configuration saved and encrypted.',
      );
      if (ok) setSmtpPass('');
    } finally {
      setSavingSmtp(false);
    }
  }

  async function handleTestSmtp() {
    setTestingSmtp(true);
    try {
      const res = await authFetch('/api/admin/smtp/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: testEmailTo.trim() || currentUser.email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShowToast?.(data.error || 'SMTP test failed.');
        return;
      }
      onShowToast?.(`Test email sent to ${data.sentTo}`);
      await loadAudit();
    } finally {
      setTestingSmtp(false);
    }
  }

  async function handleSaveSystem(e: React.FormEvent) {
    e.preventDefault();
    setSavingSystem(true);
    try {
      await patchSettings(
        {
          appName: appName.trim(),
          appDomain: appDomain.trim(),
          registrationOpen,
          maintenanceMode,
          maintenanceNotice,
          callsEnabled,
          groupsEnabled,
          storiesEnabled,
          channelsEnabled,
          mediaUploadsEnabled,
          maxUploadMb: Number(maxUploadMb),
          androidMinVersion: androidMinVersion.trim(),
          androidDownloadUrl: androidDownloadUrl.trim(),
          webPushEnabled,
        },
        'App & Android platform controls updated live.',
      );
    } finally {
      setSavingSystem(false);
    }
  }

  async function handleCreateAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    if (!annTitle.trim() || !annBody.trim()) return;
    setCreatingAnn(true);
    try {
      const res = await authFetch('/api/admin/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: annTitle.trim(),
          body: annBody.trim(),
          level: annLevel,
          targetPlatform: annPlatform,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShowToast?.(data.error || 'Could not publish announcement.');
        return;
      }
      setAnnTitle('');
      setAnnBody('');
      onShowToast?.('Announcement broadcast live to users.');
      await Promise.all([loadAnnouncements(), loadAudit()]);
    } finally {
      setCreatingAnn(false);
    }
  }

  async function handleToggleAnnouncement(id: number, active: boolean) {
    setBusyActionKey(`ann:${id}`);
    try {
      const res = await authFetch(`/api/admin/announcements/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active }),
      });
      if (!res.ok) {
        onShowToast?.('Failed to update announcement.');
        return;
      }
      onShowToast?.(active ? 'Announcement activated.' : 'Announcement paused.');
      await Promise.all([loadAnnouncements(), loadAudit()]);
    } finally {
      setBusyActionKey(null);
    }
  }

  async function handleDeleteAnnouncement(id: number) {
    setBusyActionKey(`ann-del:${id}`);
    try {
      const res = await authFetch(`/api/admin/announcements/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        onShowToast?.('Failed to delete announcement.');
        return;
      }
      onShowToast?.('Announcement deleted.');
      await Promise.all([loadAnnouncements(), loadAudit()]);
    } finally {
      setBusyActionKey(null);
    }
  }

  async function handleForceEndCall(callId: number) {
    setBusyActionKey(`call:${callId}`);
    try {
      const res = await authFetch(`/api/admin/calls/${callId}/end`, { method: 'POST' });
      if (!res.ok) {
        onShowToast?.('Could not end call.');
        return;
      }
      onShowToast?.(`Call #${callId} terminated.`);
      await Promise.all([loadOverviewAndSettings(), loadAudit()]);
    } finally {
      setBusyActionKey(null);
    }
  }

  async function handleUserPatch(
    userId: number,
    patch: { role?: 'admin' | 'user'; isSuspended?: boolean; suspendedReason?: string },
  ) {
    setBusyActionKey(`user:${userId}`);
    try {
      const res = await authFetch(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShowToast?.(data.error || 'Failed to update user.');
        return;
      }
      onShowToast?.('User account updated.');
      await Promise.all([loadUsers(), loadOverviewAndSettings(), loadAudit()]);
    } finally {
      setBusyActionKey(null);
    }
  }

  async function handleSubmitWarning(e: React.FormEvent) {
    e.preventDefault();
    if (!warnTarget || !warnMessage.trim()) return;
    setBusyActionKey(`warn:${warnTarget.userId}`);
    try {
      if (warnTarget.reportId) {
        const res = await authFetch(`/api/admin/reports/${warnTarget.reportId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status: 'resolved',
            warnTarget: true,
            warningMessage: warnMessage.trim(),
            adminNotes: reportNotesDraft[warnTarget.reportId] ?? '',
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          onShowToast?.(data.error || 'Could not issue warning.');
          return;
        }
        onShowToast?.(`Warning sent to ${warnTarget.name} & report resolved.`);
      } else {
        const res = await authFetch(`/api/admin/users/${warnTarget.userId}/warn`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: warnMessage.trim() }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          onShowToast?.(data.error || 'Could not issue warning.');
          return;
        }
        onShowToast?.(`Official warning sent live to ${warnTarget.name}.`);
      }
      setWarnTarget(null);
      setWarnMessage('');
      await Promise.all([loadUsers(), loadModeration(), loadOverviewAndSettings(), loadAudit()]);
    } finally {
      setBusyActionKey(null);
    }
  }

  async function handleSubmitSuspend(e: React.FormEvent) {
    e.preventDefault();
    if (!suspendTarget) return;
    setBusyActionKey(`suspend:${suspendTarget.userId}`);
    try {
      if (suspendTarget.reportId) {
        await handleReportAction(suspendTarget.reportId, {
          status: 'resolved',
          suspendTarget: true,
          suspendReason: suspendReason.trim() || 'Violated community safety policy',
        });
      } else {
        await handleUserPatch(suspendTarget.userId, {
          isSuspended: true,
          suspendedReason: suspendReason.trim() || 'Suspended by administrator',
        });
      }
      setSuspendTarget(null);
      setSuspendReason('');
    } finally {
      setBusyActionKey(null);
    }
  }

  async function handleRevokeSessions(userId: number) {
    setBusyActionKey(`revoke:${userId}`);
    try {
      const res = await authFetch(`/api/admin/users/${userId}/revoke-sessions`, { method: 'POST' });
      if (!res.ok) {
        onShowToast?.('Failed to revoke sessions.');
        return;
      }
      onShowToast?.('All active sessions revoked.');
      await Promise.all([loadUsers(), loadOverviewAndSettings(), loadAudit()]);
    } finally {
      setBusyActionKey(null);
    }
  }

  async function handleDeleteUser(userId: number, email: string) {
    setBusyActionKey(`delete:${userId}`);
    try {
      const res = await authFetch(`/api/admin/users/${userId}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShowToast?.(data.error || 'Failed to delete user.');
        return;
      }
      onShowToast?.(`Removed account ${email}.`);
      await Promise.all([loadUsers(), loadOverviewAndSettings(), loadAudit()]);
    } finally {
      setBusyActionKey(null);
    }
  }

  async function handleReportAction(
    reportId: number,
    payload: {
      status?: 'open' | 'resolved' | 'dismissed';
      severity?: SafetyReportSeverity;
      adminNotes?: string;
      suspendTarget?: boolean;
      suspendReason?: string;
      warnTarget?: boolean;
      warningMessage?: string;
      deleteReportedMessage?: boolean;
    },
  ) {
    setBusyActionKey(`report:${reportId}`);
    try {
      const res = await authFetch(`/api/admin/reports/${reportId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          adminNotes: payload.adminNotes ?? reportNotesDraft[reportId],
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onShowToast?.(data.error || 'Failed to update safety report.');
        return;
      }
      onShowToast?.(`Safety report #${reportId} updated.`);
      await Promise.all([loadModeration(), loadUsers(), loadOverviewAndSettings(), loadAudit()]);
    } finally {
      setBusyActionKey(null);
    }
  }

  async function handleDeleteContent(type: 'group' | 'channel', id: number, name: string) {
    setBusyActionKey(`content:${type}:${id}`);
    try {
      const res = await authFetch(`/api/admin/content/${type}/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        onShowToast?.('Failed to remove content.');
        return;
      }
      onShowToast?.(`Removed ${type} "${name}".`);
      await Promise.all([loadModeration(), loadOverviewAndSettings(), loadAudit()]);
    } finally {
      setBusyActionKey(null);
    }
  }

  async function handleMaintenancePurge() {
    setPurging(true);
    try {
      const res = await authFetch('/api/admin/maintenance/purge', { method: 'POST' });
      if (!res.ok) {
        onShowToast?.('Purge failed.');
        return;
      }
      onShowToast?.('Purged expired stories, messages, OTP codes, and sessions.');
      await Promise.all([loadOverviewAndSettings(), loadAudit()]);
    } finally {
      setPurging(false);
    }
  }

  function exportReportsCsv() {
    triggerCsvDownload(
      `pulse-safety-reports-${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Report ID',
        'Status',
        'Severity',
        'Reason',
        'Reporter',
        'Target User',
        'Target Strikes',
        'Reported Message',
        'Details',
        'Admin Notes',
        'Resolution Action',
        'Created At',
      ],
      filteredReports.map((r) => [
        r.id,
        r.status,
        r.severity,
        r.reason,
        `${r.reporterName} (${r.reporterEmail})`,
        `${r.targetName} (${r.targetEmail})`,
        r.targetWarningCount,
        r.messagePreview ?? '',
        r.details,
        r.adminNotes,
        r.resolutionAction,
        r.createdAt,
      ]),
    );
    onShowToast?.('Safety reports exported to CSV.');
  }

  function exportAuditCsv() {
    triggerCsvDownload(
      `pulse-audit-log-${new Date().toISOString().slice(0, 10)}.csv`,
      ['ID', 'Admin', 'Email', 'Action', 'Target', 'Summary', 'Timestamp'],
      filteredAuditLogs.map((l) => [
        l.id,
        l.adminName,
        l.adminEmail,
        l.action,
        `${l.targetType}${l.targetId ? `:${l.targetId}` : ''}`,
        l.summary,
        l.createdAt,
      ]),
    );
    onShowToast?.('Audit log exported to CSV.');
  }

  const openReportBadge = stats?.openReports ?? 0;

  const navItems: Array<{
    id: AdminSection;
    label: string;
    icon: typeof LayoutDashboard;
    badge?: number;
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'moderation', label: 'Reports & Safety', icon: ShieldAlert, badge: openReportBadge },
    { id: 'users', label: 'Users', icon: Users },
    { id: 'system', label: 'App & Android', icon: Sliders },
    { id: 'smtp', label: 'SMTP & OTP', icon: Mail },
    { id: 'audit', label: 'Audit Log', icon: ClipboardList },
  ];

  return (
    <div className="flex-1 flex flex-col bg-[#F8FAFC] dark:bg-[#090E1A] overflow-hidden">
      {/* Header */}
      <div className="shrink-0 bg-white dark:bg-[#111827] border-b border-slate-200/80 dark:border-slate-800 px-4 sm:px-6 pt-4 pb-3">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="font-display font-bold text-base sm:text-lg text-[#0F172A] dark:text-[#F8FAFC] truncate">
                  Admin Control Center
                </h1>
                {stats?.maintenanceMode && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300">
                    Maintenance ON
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {settings?.appDomain || 'pulse.xperiserv.in'} · Web &amp; Android Governance
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {openReportBadge > 0 && section !== 'moderation' && (
              <button
                type="button"
                onClick={() => setSection('moderation')}
                className="min-h-[38px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <BellRing className="w-3.5 h-3.5" />
                <span>{openReportBadge} Open {openReportBadge === 1 ? 'Report' : 'Reports'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void refreshAll()}
              disabled={refreshing}
              className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Navigation Strip (scroll-friendly on Android) */}
        <div className="max-w-6xl mx-auto mt-3 flex items-center gap-1 overflow-x-auto pb-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
                {item.badge !== undefined && item.badge > 0 && (
                  <span
                    className={`ml-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold ${
                      active ? 'bg-white/20 text-white' : 'bg-rose-600 text-white'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Content */}
      <div className="pulse-scroll flex-1 overflow-y-auto p-4 sm:p-6 pb-[calc(5.5rem+var(--safe-bottom))] lg:pb-6">
        <div className="max-w-6xl mx-auto space-y-6">
          {loading && !stats ? (
            <div className="py-20 text-center text-sm text-slate-500 dark:text-slate-400">
              Loading Pulse administration data…
            </div>
          ) : (
            <>
              {/* OVERVIEW */}
              {section === 'overview' && stats && (
                <div className="space-y-6">
                  {/* KPI Cards */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                    <KpiCard
                      label="Total Users"
                      value={String(stats.totalUsers)}
                      sub={`${stats.onlineUsers} online · ${stats.suspendedUsers} suspended`}
                      icon={<Users className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />}
                    />
                    <KpiCard
                      label="Open Safety Reports"
                      value={String(stats.openReports)}
                      sub={`${stats.totalReports} total · ${stats.warnedUsers} warned users`}
                      accent={stats.openReports > 0 ? 'rose' : 'emerald'}
                      icon={<ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400" />}
                      onClick={() => setSection('moderation')}
                    />
                    <KpiCard
                      label="Messages Sent"
                      value={stats.totalMessages.toLocaleString()}
                      sub={`${stats.messagesLast24h.toLocaleString()} in last 24h`}
                      icon={<MessageSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
                    />
                    <KpiCard
                      label="Live Calls & Media"
                      value={`${stats.activeCalls} calls`}
                      sub={`${formatBytes(stats.totalMediaBytes)} · ${stats.activeSessions} sessions`}
                      icon={<Activity className="w-4 h-4 text-sky-600 dark:text-sky-400" />}
                    />
                  </div>

                  {/* Quick App Kill-Switches + System Health */}
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h2 className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
                            Instant App Controls (Web &amp; Android)
                          </h2>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            Changes sync live to every connected Web and Android client.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSection('system')}
                          className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                        >
                          All controls →
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <QuickSwitch
                          label="Maintenance Mode"
                          description="Lock non-admin users out safely"
                          enabled={maintenanceMode}
                          danger
                          busy={busyActionKey === 'toggle:maintenanceMode'}
                          onToggle={() =>
                            void handleQuickToggle('maintenanceMode', !maintenanceMode, 'Maintenance Mode')
                          }
                        />
                        <QuickSwitch
                          label="New Registrations"
                          description="Allow new Email OTP signups"
                          enabled={registrationOpen}
                          busy={busyActionKey === 'toggle:registrationOpen'}
                          onToggle={() =>
                            void handleQuickToggle('registrationOpen', !registrationOpen, 'Registrations')
                          }
                        />
                        <QuickSwitch
                          label="Voice & Video Calls"
                          description="WebRTC calling across chats"
                          enabled={callsEnabled}
                          busy={busyActionKey === 'toggle:callsEnabled'}
                          onToggle={() =>
                            void handleQuickToggle('callsEnabled', !callsEnabled, 'Voice & Video Calls')
                          }
                        />
                        <QuickSwitch
                          label="Media Uploads"
                          description={`Photos, video & files (max ${maxUploadMb} MB)`}
                          enabled={mediaUploadsEnabled}
                          busy={busyActionKey === 'toggle:mediaUploadsEnabled'}
                          onToggle={() =>
                            void handleQuickToggle(
                              'mediaUploadsEnabled',
                              !mediaUploadsEnabled,
                              'Media Uploads',
                            )
                          }
                        />
                      </div>
                    </div>

                    <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 flex flex-col justify-between gap-4">
                      <div>
                        <h2 className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
                          System Status
                        </h2>
                        <div className="mt-3 space-y-2.5 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="text-slate-500 dark:text-slate-400">Email OTP SMTP</span>
                            <span
                              className={`font-semibold ${
                                stats.smtpConfigured
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {stats.smtpConfigured ? 'Connected' : 'Setup Needed'}
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-slate-500 dark:text-slate-400">Groups &amp; Channels</span>
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {stats.totalGroups} groups · {stats.totalChannels} channels
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-slate-500 dark:text-slate-400">Active Stories</span>
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {stats.activeStories}
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-slate-500 dark:text-slate-400">Server Uptime</span>
                            <span className="font-mono text-slate-800 dark:text-slate-200">
                              {formatUptime(stats.uptimeSec)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col gap-2">
                        <button
                          type="button"
                          onClick={() => void handleMaintenancePurge()}
                          disabled={purging}
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <HardDrive className="w-3.5 h-3.5" />
                          <span>{purging ? 'Purging expired records…' : 'Run Expired Data Cleanup'}</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Live Active Calls Monitor */}
                  <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5">
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <div className="flex items-center gap-2">
                        <Phone className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                        <h2 className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
                          Live Voice &amp; Video Calls ({activeCalls.length})
                        </h2>
                      </div>
                    </div>
                    {activeCalls.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                        No voice or video calls are active right now.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {activeCalls.map((c) => (
                          <div
                            key={c.id}
                            className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                {c.kind === 'video' ? (
                                  <Video className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                                ) : (
                                  <Phone className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                                )}
                                <p className="text-xs font-semibold text-[#0F172A] dark:text-white truncate">
                                  {c.conversationTitle}
                                </p>
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                Started by {c.initiatorName} · {c.participantCount} active · {c.status}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={busyActionKey === `call:${c.id}`}
                              onClick={() => void handleForceEndCall(c.id)}
                              className="min-h-[36px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
                            >
                              <PhoneOff className="w-3.5 h-3.5" />
                              <span>Force End</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* REPORTS & SAFETY MODERATION */}
              {section === 'moderation' && (
                <div className="space-y-6">
                  <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC]">
                          User Safety Reports Queue
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Incoming user and message reports stream here in real time. Warn users, remove abusive messages, or suspend accounts in one click.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={exportReportsCsv}
                        disabled={filteredReports.length === 0}
                        className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Export CSV</span>
                      </button>
                    </div>

                    {/* Filters */}
                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <div className="relative flex-1">
                        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={reportSearch}
                          onChange={(e) => setReportSearch(e.target.value)}
                          placeholder="Search reporter, target user, reason, or message snippet…"
                          className="w-full min-h-[40px] pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>
                      <div className="flex items-center gap-1.5 overflow-x-auto">
                        {(['open', 'all', 'resolved', 'dismissed'] as const).map((st) => (
                          <button
                            key={st}
                            type="button"
                            onClick={() => setReportFilter(st)}
                            className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold capitalize cursor-pointer ${
                              reportFilter === st
                                ? 'bg-indigo-600 text-white'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {st}
                          </button>
                        ))}
                      </div>
                      <select
                        value={severityFilter}
                        onChange={(e) => setSeverityFilter(e.target.value as 'all' | SafetyReportSeverity)}
                        className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200"
                      >
                        <option value="all">All Severities</option>
                        <option value="critical">Critical</option>
                        <option value="high">High</option>
                        <option value="medium">Medium</option>
                        <option value="low">Low</option>
                      </select>
                    </div>

                    {/* Reports List */}
                    {filteredReports.length === 0 ? (
                      <div className="py-12 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                        <CheckCircle2 className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                        <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                          No reports match this filter
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          New user reports will appear here automatically.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {filteredReports.map((r) => {
                          const isBusy = busyActionKey === `report:${r.id}`;
                          return (
                            <div
                              key={r.id}
                              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 p-4 space-y-3"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="space-y-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-xs font-bold text-slate-700 dark:text-slate-200">
                                      #{r.id}
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold uppercase ${severityTone(r.severity)}`}
                                    >
                                      {r.severity}
                                    </span>
                                    <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold capitalize bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                                      {r.reason}
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold capitalize ${
                                        r.status === 'open'
                                          ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
                                          : r.status === 'resolved'
                                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                                            : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                                      }`}
                                    >
                                      {r.status}
                                    </span>
                                    <span className="text-[11px] text-slate-400">
                                      {formatConversationDate(r.createdAt)}
                                    </span>
                                  </div>

                                  <div className="text-xs text-slate-700 dark:text-slate-200 flex flex-wrap gap-x-4 gap-y-1 pt-1">
                                    <span>
                                      <strong className="text-slate-500 dark:text-slate-400 font-medium">
                                        Reported User:
                                      </strong>{' '}
                                      {r.targetName}{' '}
                                      <span className="text-slate-400">({r.targetEmail || 'unknown'})</span>
                                    </span>
                                    <span>
                                      <strong className="text-slate-500 dark:text-slate-400 font-medium">
                                        Reporter:
                                      </strong>{' '}
                                      {r.reporterName}
                                    </span>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                    <span>Target strikes: {r.targetWarningCount}</span>
                                    <span>·</span>
                                    <span>Total reports on target: {r.targetReportCount}</span>
                                    {r.targetSuspended && (
                                      <span className="font-semibold text-rose-600 dark:text-rose-400">
                                        · Account Suspended
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <select
                                  value={r.severity}
                                  disabled={isBusy}
                                  onChange={(e) =>
                                    void handleReportAction(r.id, {
                                      severity: e.target.value as SafetyReportSeverity,
                                    })
                                  }
                                  aria-label="Report severity"
                                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200"
                                >
                                  <option value="low">Low</option>
                                  <option value="medium">Medium</option>
                                  <option value="high">High</option>
                                  <option value="critical">Critical</option>
                                </select>
                              </div>

                              {/* Reported Message Preview */}
                              {r.messagePreview && (
                                <div className="rounded-lg border border-rose-200/70 dark:border-rose-500/20 bg-rose-50/50 dark:bg-rose-950/20 px-3 py-2 text-xs">
                                  <div className="flex items-center justify-between gap-2 mb-0.5">
                                    <span className="font-semibold text-rose-700 dark:text-rose-300 inline-flex items-center gap-1">
                                      <Flag className="w-3 h-3" /> Reported Message #{r.messageId}
                                    </span>
                                    {r.messageDeleted && (
                                      <span className="text-[11px] font-semibold text-slate-500">
                                        Removed for everyone
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-slate-700 dark:text-slate-200 break-words">
                                    “{r.messagePreview}”
                                  </p>
                                </div>
                              )}

                              {r.details && (
                                <p className="text-xs text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 rounded-lg px-3 py-2">
                                  <strong className="text-slate-500 dark:text-slate-400">Reporter note:</strong>{' '}
                                  {r.details}
                                </p>
                              )}

                              {/* Admin internal notes */}
                              <div className="flex flex-col sm:flex-row gap-2">
                                <input
                                  type="text"
                                  value={reportNotesDraft[r.id] ?? ''}
                                  onChange={(e) =>
                                    setReportNotesDraft((prev) => ({ ...prev, [r.id]: e.target.value }))
                                  }
                                  placeholder="Internal admin moderation notes…"
                                  className="flex-1 min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-[#0F172A] dark:text-white"
                                />
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleReportAction(r.id, {
                                      adminNotes: reportNotesDraft[r.id] ?? '',
                                    })
                                  }
                                  className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                                >
                                  Save Note
                                </button>
                              </div>

                              {/* Action bar */}
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                {r.targetUserId && !r.targetSuspended && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setWarnTarget({
                                        userId: r.targetUserId!,
                                        name: r.targetName,
                                        reportId: r.id,
                                      });
                                      setWarnMessage(
                                        `Official safety warning regarding reported ${r.reason} activity. Further violations will lead to account suspension.`,
                                      );
                                    }}
                                    className="min-h-[36px] px-3 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                                  >
                                    <AlertTriangle className="w-3.5 h-3.5" />
                                    <span>Warn User</span>
                                  </button>
                                )}

                                {r.messageId && !r.messageDeleted && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      void handleReportAction(r.id, {
                                        deleteReportedMessage: true,
                                        status: 'resolved',
                                      })
                                    }
                                    className="min-h-[36px] px-3 rounded-lg bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    <span>Delete Message</span>
                                  </button>
                                )}

                                {r.targetUserId && !r.targetSuspended && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setSuspendTarget({
                                        userId: r.targetUserId!,
                                        name: r.targetName,
                                        reportId: r.id,
                                      });
                                      setSuspendReason(`Safety report #${r.id}: ${r.reason}`);
                                    }}
                                    className="min-h-[36px] px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                    <span>Suspend User</span>
                                  </button>
                                )}

                                {r.status === 'open' ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleReportAction(r.id, { status: 'resolved' })}
                                      className="min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                      <span>Resolve</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleReportAction(r.id, { status: 'dismissed' })}
                                      className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                                    >
                                      <XCircle className="w-3.5 h-3.5" />
                                      <span>Dismiss</span>
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleReportAction(r.id, { status: 'open' })}
                                    className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                  >
                                    Reopen Case
                                  </button>
                                )}

                                {r.resolutionAction && (
                                  <span className="ml-auto text-[11px] text-slate-500 dark:text-slate-400">
                                    Action: {r.resolutionAction}
                                    {r.resolvedByName ? ` · by ${r.resolvedByName}` : ''}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Groups & Channels Moderation */}
                  <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-3">
                    <h3 className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
                      Groups &amp; Broadcast Channels ({contentItems.length})
                    </h3>
                    {contentItems.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        No groups or channels created yet.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {contentItems.map((item) => (
                          <div
                            key={`${item.type}:${item.id}`}
                            className="py-3 flex flex-wrap items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                  {item.type}
                                </span>
                                <span className="text-xs font-semibold text-[#0F172A] dark:text-white truncate">
                                  {item.name}
                                </span>
                                {item.handle && (
                                  <span className="text-xs text-indigo-600 dark:text-indigo-400">
                                    {item.handle}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                {item.memberCount} members · Created by {item.creatorName}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={busyActionKey === `content:${item.type}:${item.id}`}
                              onClick={() => void handleDeleteContent(item.type, item.id, item.name)}
                              className="min-h-[34px] px-3 rounded-lg border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Remove</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* USERS MANAGEMENT */}
              {section === 'users' && (
                <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row gap-3">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={userSearch}
                        onChange={(e) => setUserSearch(e.target.value)}
                        placeholder="Search users by name, @username, email, or phone…"
                        className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                    <div className="flex items-center gap-1.5 overflow-x-auto">
                      {(['all', 'online', 'admins', 'warned', 'suspended'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setUserFilter(f)}
                          className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold capitalize whitespace-nowrap cursor-pointer ${
                            userFilter === f
                              ? 'bg-indigo-600 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Responsive User Cards (Mobile & Desktop clean layout) */}
                  <div className="space-y-2.5">
                    {users.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                        No users found matching your filter.
                      </p>
                    ) : (
                      users.map((u) => {
                        const isSelf = u.id === currentUser.id;
                        const isBusy =
                          busyActionKey === `user:${u.id}` ||
                          busyActionKey === `revoke:${u.id}` ||
                          busyActionKey === `delete:${u.id}`;
                        return (
                          <div
                            key={u.id}
                            className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                          >
                            <div className="flex items-start gap-3 min-w-0">
                              <Avatar name={u.displayName} src={u.avatarUrl} size="sm" online={u.online} />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-sm font-semibold text-[#0F172A] dark:text-white truncate">
                                    {u.displayName}
                                  </span>
                                  {u.username && (
                                    <span className="text-xs text-slate-500 dark:text-slate-400">
                                      @{u.username}
                                    </span>
                                  )}
                                  {u.role === 'admin' && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                                      ADMIN
                                    </span>
                                  )}
                                  {u.isSuspended && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300">
                                      SUSPENDED
                                    </span>
                                  )}
                                  {u.warningCount > 0 && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                                      {u.warningCount} {u.warningCount === 1 ? 'WARNING' : 'WARNINGS'}
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                  {u.email} · {u.messageCount} msgs · {u.activeSessionCount} sessions ·{' '}
                                  {u.reportCount} reports
                                </p>
                                {u.isSuspended && u.suspendedReason && (
                                  <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5">
                                    Suspension reason: {u.suspendedReason}
                                  </p>
                                )}
                              </div>
                            </div>

                            {!isSelf && (
                              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setWarnTarget({ userId: u.id, name: u.displayName });
                                    setWarnMessage('');
                                  }}
                                  className="min-h-[34px] px-2.5 rounded-lg border border-amber-300 dark:border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/10 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                  <span>Warn</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    u.isSuspended
                                      ? void handleUserPatch(u.id, { isSuspended: false })
                                      : (setSuspendTarget({ userId: u.id, name: u.displayName }),
                                        setSuspendReason(''))
                                  }
                                  className={`min-h-[34px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                                    u.isSuspended
                                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                      : 'border border-rose-300 dark:border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10'
                                  }`}
                                >
                                  {u.isSuspended ? (
                                    <>
                                      <ShieldCheck className="w-3.5 h-3.5" />
                                      <span>Restore</span>
                                    </>
                                  ) : (
                                    <>
                                      <Ban className="w-3.5 h-3.5" />
                                      <span>Suspend</span>
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleUserPatch(u.id, {
                                      role: u.role === 'admin' ? 'user' : 'admin',
                                    })
                                  }
                                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  {u.role === 'admin' ? (
                                    <>
                                      <ShieldOff className="w-3.5 h-3.5" />
                                      <span>Demote</span>
                                    </>
                                  ) : (
                                    <>
                                      <Shield className="w-3.5 h-3.5" />
                                      <span>Make Admin</span>
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleRevokeSessions(u.id)}
                                  title="Force sign out on all devices"
                                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <LogOut className="w-3.5 h-3.5" />
                                  <span>Kick</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleDeleteUser(u.id, u.email)}
                                  title="Delete account"
                                  className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 text-xs font-semibold cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* APP & ANDROID CONTROLS + BROADCAST ANNOUNCEMENTS */}
              {section === 'system' && (
                <div className="space-y-6">
                  <form
                    onSubmit={handleSaveSystem}
                    className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 space-y-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC]">
                          App Features, Web &amp; Android Governance
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Control every module across Web and Android in real time.
                        </p>
                      </div>
                      <button
                        type="submit"
                        disabled={savingSystem}
                        className="min-h-[40px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
                      >
                        {savingSystem ? 'Saving…' : 'Save & Sync Live'}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      <label className="space-y-1">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          App Name
                        </span>
                        <input
                          type="text"
                          value={appName}
                          onChange={(e) => setAppName(e.target.value)}
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          Primary Domain
                        </span>
                        <input
                          type="text"
                          value={appDomain}
                          onChange={(e) => setAppDomain(e.target.value)}
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          Max Upload Size (MB)
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={100}
                          value={maxUploadMb}
                          onChange={(e) => setMaxUploadMb(Number(e.target.value))}
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                        />
                      </label>
                    </div>

                    {/* Feature Toggles Grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      <QuickSwitch
                        label="Maintenance Lock"
                        description="Pause app for non-admins"
                        enabled={maintenanceMode}
                        danger
                        onToggle={() => setMaintenanceMode((v) => !v)}
                      />
                      <QuickSwitch
                        label="Open Registration"
                        description="Allow new email OTP signups"
                        enabled={registrationOpen}
                        onToggle={() => setRegistrationOpen((v) => !v)}
                      />
                      <QuickSwitch
                        label="Voice & Video Calls"
                        description="Enable WebRTC calling"
                        enabled={callsEnabled}
                        onToggle={() => setCallsEnabled((v) => !v)}
                      />
                      <QuickSwitch
                        label="Groups & Communities"
                        description="Allow creating new groups"
                        enabled={groupsEnabled}
                        onToggle={() => setGroupsEnabled((v) => !v)}
                      />
                      <QuickSwitch
                        label="Status Stories"
                        description="Allow 24h status stories"
                        enabled={storiesEnabled}
                        onToggle={() => setStoriesEnabled((v) => !v)}
                      />
                      <QuickSwitch
                        label="Broadcast Channels"
                        description="Allow creating channels"
                        enabled={channelsEnabled}
                        onToggle={() => setChannelsEnabled((v) => !v)}
                      />
                      <QuickSwitch
                        label="Media Attachments"
                        description="Allow file & image uploads"
                        enabled={mediaUploadsEnabled}
                        onToggle={() => setMediaUploadsEnabled((v) => !v)}
                      />
                      <QuickSwitch
                        label="Web & Android Notifications"
                        description="Allow push/desktop alerts"
                        enabled={webPushEnabled}
                        onToggle={() => setWebPushEnabled((v) => !v)}
                      />
                    </div>

                    {/* Maintenance Notice */}
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Global Banner / Maintenance Notice
                      </span>
                      <input
                        type="text"
                        value={maintenanceNotice}
                        onChange={(e) => setMaintenanceNotice(e.target.value)}
                        placeholder="Optional message shown to all users (e.g. Scheduled upgrade at 11 PM IST)…"
                        className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                      />
                    </label>

                    {/* Android App Distribution */}
                    <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
                      <div className="flex items-center gap-2">
                        <Smartphone className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                          Android &amp; PWA Distribution
                        </h3>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="space-y-1">
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                            Android Minimum Version
                          </span>
                          <input
                            type="text"
                            value={androidMinVersion}
                            onChange={(e) => setAndroidMinVersion(e.target.value)}
                            placeholder="1.0.0"
                            className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                            Android APK / Play Store Link (Optional HTTPS)
                          </span>
                          <input
                            type="url"
                            value={androidDownloadUrl}
                            onChange={(e) => setAndroidDownloadUrl(e.target.value)}
                            placeholder="https://pulse.xperiserv.in/downloads/pulse.apk"
                            className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                          />
                        </label>
                      </div>

                      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-[#0B1220] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                              Easy Google Play Publishing (No Coding Needed)
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400">
                              Generate a ready-to-upload Play Store <span className="font-mono">.aab</span> file in 2 minutes using PWABuilder.
                            </p>
                          </div>
                          <a
                            href="https://www.pwabuilder.com/"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold transition"
                          >
                            <span>Open PWABuilder</span>
                          </a>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {[
                            {
                              label: 'Copy Site URL',
                              value: `https://${(appDomain || 'pulse.xperiserv.in').replace(/^https?:\/\//, '')}`,
                            },
                            {
                              label: 'Copy Package ID',
                              value: 'in.xperiserv.pulse',
                            },
                            {
                              label: 'Copy Privacy Policy URL',
                              value: `https://${(appDomain || 'pulse.xperiserv.in').replace(/^https?:\/\//, '')}/privacy-policy`,
                            },
                            {
                              label: 'Copy Account Deletion URL',
                              value: `https://${(appDomain || 'pulse.xperiserv.in').replace(/^https?:\/\//, '')}/account-deletion`,
                            },
                            {
                              label: 'Copy Terms URL',
                              value: `https://${(appDomain || 'pulse.xperiserv.in').replace(/^https?:\/\//, '')}/terms`,
                            },
                          ].map((item) => (
                            <button
                              key={item.label}
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(item.value).then(() => {
                                  onShowToast?.(`Copied: ${item.value}`);
                                });
                              }}
                              className="min-h-[30px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-500 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                            >
                              {item.label}
                            </button>
                          ))}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                          <div className="rounded-lg bg-white dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-800 p-2.5">
                            <span className="font-semibold text-indigo-600 dark:text-indigo-400">1. Download .aab</span>
                            <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                              Paste your site URL on PWABuilder → click Android → Download Package.
                            </p>
                          </div>
                          <div className="rounded-lg bg-white dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-800 p-2.5">
                            <span className="font-semibold text-indigo-600 dark:text-indigo-400">2. Upload to Play</span>
                            <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                              Upload the <span className="font-mono">.aab</span> in Play Console and paste the 3 policy URLs above.
                            </p>
                          </div>
                          <div className="rounded-lg bg-white dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-800 p-2.5">
                            <span className="font-semibold text-indigo-600 dark:text-indigo-400">3. Paste Play Link</span>
                            <p className="mt-0.5 text-slate-500 dark:text-slate-400">
                              Once live, paste your Google Play link in the box above so users install with 1 tap.
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>
                  </form>

                  {/* Broadcast Announcements Center */}
                  <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 space-y-4">
                    <div className="flex items-center gap-2">
                      <Megaphone className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      <div>
                        <h3 className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
                          System Broadcast Announcements
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Push targeted notices to All Users, Web only, or Android only in real time.
                        </p>
                      </div>
                    </div>

                    <form onSubmit={handleCreateAnnouncement} className="grid grid-cols-1 md:grid-cols-4 gap-3">
                      <input
                        type="text"
                        required
                        value={annTitle}
                        onChange={(e) => setAnnTitle(e.target.value)}
                        placeholder="Announcement title"
                        className="md:col-span-2 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                      />
                      <select
                        value={annLevel}
                        onChange={(e) => setAnnLevel(e.target.value as AnnouncementLevel)}
                        className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                      >
                        <option value="info">Info Notice</option>
                        <option value="warning">Warning Alert</option>
                        <option value="critical">Critical Alert</option>
                      </select>
                      <select
                        value={annPlatform}
                        onChange={(e) => setAnnPlatform(e.target.value as TargetPlatform)}
                        className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                      >
                        <option value="all">All Platforms (Web + Android)</option>
                        <option value="web">Web Only</option>
                        <option value="android">Android Only</option>
                      </select>
                      <div className="md:col-span-3">
                        <input
                          type="text"
                          required
                          value={annBody}
                          onChange={(e) => setAnnBody(e.target.value)}
                          placeholder="Write your broadcast message…"
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={creatingAnn}
                        className="min-h-[40px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{creatingAnn ? 'Publishing…' : 'Broadcast Live'}</span>
                      </button>
                    </form>

                    {announcements.length > 0 && (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800 pt-2">
                        {announcements.map((a) => (
                          <div
                            key={a.id}
                            className="py-3 flex flex-wrap items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    a.level === 'critical'
                                      ? 'bg-rose-600 text-white'
                                      : a.level === 'warning'
                                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                                        : 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300'
                                  }`}
                                >
                                  {a.level}
                                </span>
                                <span className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                  {a.targetPlatform}
                                </span>
                                <span className="text-xs font-semibold text-[#0F172A] dark:text-white">
                                  {a.title}
                                </span>
                                {!a.active && (
                                  <span className="text-[11px] text-slate-400">(Paused)</span>
                                )}
                              </div>
                              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                                {a.body}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyActionKey === `ann:${a.id}`}
                                onClick={() => void handleToggleAnnouncement(a.id, !a.active)}
                                className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                {a.active ? 'Pause' : 'Activate'}
                              </button>
                              <button
                                type="button"
                                disabled={busyActionKey === `ann-del:${a.id}`}
                                onClick={() => void handleDeleteAnnouncement(a.id)}
                                className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* SMTP & EMAIL OTP */}
              {section === 'smtp' && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                  <form
                    onSubmit={handleSaveSmtp}
                    className="lg:col-span-2 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC]">
                          SMTP Email OTP Delivery
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Supports ZeptoMail, Zoho Mail, and custom SMTP servers. Credentials are encrypted with AES-256-GCM.
                        </p>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                          settings?.smtpPasswordConfigured
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                            : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                        }`}
                      >
                        {settings?.smtpPasswordConfigured
                          ? `Active (${settings.smtpSource})`
                          : 'Not configured'}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {SMTP_PRESETS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => applySmtpPreset(p.id)}
                          className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold cursor-pointer ${
                            smtpProvider === p.id
                              ? 'bg-indigo-600 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <label className="sm:col-span-2 space-y-1">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          SMTP Host
                        </span>
                        <input
                          type="text"
                          value={smtpHost}
                          onChange={(e) => setSmtpHost(e.target.value)}
                          placeholder="smtp.zeptomail.in"
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          Port
                        </span>
                        <input
                          type="number"
                          value={smtpPort}
                          onChange={(e) => setSmtpPort(Number(e.target.value))}
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="space-y-1">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          SMTP Username
                        </span>
                        <input
                          type="text"
                          value={smtpUser}
                          onChange={(e) => setSmtpUser(e.target.value)}
                          placeholder="emailapikey"
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          SMTP Password / API Key
                        </span>
                        <div className="relative">
                          <input
                            type={showSmtpPass ? 'text' : 'password'}
                            value={smtpPass}
                            onChange={(e) => setSmtpPass(e.target.value)}
                            placeholder={
                              settings?.smtpPasswordConfigured
                                ? 'Saved (leave blank to keep current)'
                                : 'Enter SMTP password'
                            }
                            className="w-full min-h-[40px] pl-3 pr-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                          />
                          <button
                            type="button"
                            onClick={() => setShowSmtpPass((v) => !v)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                          >
                            {showSmtpPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="space-y-1">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          Sender Name
                        </span>
                        <input
                          type="text"
                          value={smtpFromName}
                          onChange={(e) => setSmtpFromName(e.target.value)}
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                          Sender Email
                        </span>
                        <input
                          type="email"
                          value={smtpFromEmail}
                          onChange={(e) => setSmtpFromEmail(e.target.value)}
                          placeholder="info@mailsystem.xperiserv.in"
                          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                        />
                      </label>
                    </div>

                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={smtpSecure}
                        onChange={(e) => setSmtpSecure(e.target.checked)}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>Use SSL/TLS (Port 465)</span>
                    </label>

                    <div className="pt-2">
                      <button
                        type="submit"
                        disabled={savingSmtp}
                        className="min-h-[42px] px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                      >
                        <KeyRound className="w-4 h-4" />
                        <span>{savingSmtp ? 'Saving…' : 'Save SMTP Settings'}</span>
                      </button>
                    </div>
                  </form>

                  <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-5 space-y-3 h-fit">
                    <div className="flex items-center gap-2">
                      <Globe className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      <h3 className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
                        Verify Email Delivery
                      </h3>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Send a live test email through your configured SMTP credentials.
                    </p>
                    <input
                      type="email"
                      value={testEmailTo}
                      onChange={(e) => setTestEmailTo(e.target.value)}
                      placeholder="admin@domain.com"
                      className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                    />
                    <button
                      type="button"
                      disabled={testingSmtp}
                      onClick={() => void handleTestSmtp()}
                      className="w-full min-h-[40px] px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{testingSmtp ? 'Sending…' : 'Send Test Email'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* AUDIT LOG */}
              {section === 'audit' && (
                <div className="rounded-2xl bg-white dark:bg-[#111827] border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="relative flex-1 min-w-[220px]">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={auditSearch}
                        onChange={(e) => setAuditSearch(e.target.value)}
                        placeholder="Filter audit entries by admin, action, or summary…"
                        className="w-full min-h-[40px] pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={exportAuditCsv}
                      disabled={filteredAuditLogs.length === 0}
                      className="min-h-[40px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export CSV</span>
                    </button>
                  </div>

                  {filteredAuditLogs.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                      No audit entries recorded yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredAuditLogs.map((log) => (
                        <div
                          key={log.id}
                          className="py-3 flex flex-wrap items-start justify-between gap-2 text-xs"
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-indigo-700 dark:text-indigo-300">
                                {log.action}
                              </span>
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                {log.adminName}
                              </span>
                            </div>
                            <p className="text-slate-600 dark:text-slate-300">{log.summary}</p>
                          </div>
                          <span className="text-[11px] text-slate-400 shrink-0">
                            {formatConversationDate(log.createdAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Warn User Modal */}
      {warnTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setWarnTarget(null)}
        >
          <form
            onSubmit={handleSubmitWarning}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-500" />
                <h3 className="font-display font-semibold text-sm text-[#0F172A] dark:text-white">
                  Send Official Warning to {warnTarget.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setWarnTarget(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Delivered immediately as a real-time safety notice and recorded as a strike on their account.
            </p>
            <textarea
              rows={3}
              required
              value={warnMessage}
              onChange={(e) => setWarnMessage(e.target.value)}
              placeholder="Explain the policy violation and expected conduct…"
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setWarnTarget(null)}
                className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={Boolean(busyActionKey)}
                className="min-h-[38px] px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold cursor-pointer"
              >
                Send Warning
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Suspend User Modal */}
      {suspendTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={() => setSuspendTarget(null)}
        >
          <form
            onSubmit={handleSubmitSuspend}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Ban className="w-4 h-4 text-rose-500" />
                <h3 className="font-display font-semibold text-sm text-[#0F172A] dark:text-white">
                  Suspend {suspendTarget.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSuspendTarget(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Revokes all active Web &amp; Android sessions immediately and disconnects live sockets.
            </p>
            <input
              type="text"
              value={suspendReason}
              onChange={(e) => setSuspendReason(e.target.value)}
              placeholder="Reason for suspension (logged in audit trail)…"
              className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-[#0F172A] dark:text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSuspendTarget(null)}
                className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={Boolean(busyActionKey)}
                className="min-h-[38px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
              >
                Suspend Account
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  icon,
  accent,
  onClick,
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ReactNode;
  accent?: 'rose' | 'emerald';
  onClick?: () => void;
}) {
  const Wrapper = onClick ? 'button' : 'div';
  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`text-left rounded-2xl bg-white dark:bg-[#111827] border p-4 transition ${
        accent === 'rose'
          ? 'border-rose-300 dark:border-rose-500/40'
          : 'border-slate-200/80 dark:border-slate-800'
      } ${onClick ? 'hover:border-indigo-400 cursor-pointer' : ''}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
          {label}
        </span>
        {icon}
      </div>
      <div className="mt-2 font-display font-bold text-2xl text-[#0F172A] dark:text-white tabular-nums">
        {value}
      </div>
      <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">{sub}</p>
    </Wrapper>
  );
}

function QuickSwitch({
  label,
  description,
  enabled,
  danger,
  busy,
  onToggle,
}: {
  label: string;
  description: string;
  enabled: boolean;
  danger?: boolean;
  busy?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      disabled={busy}
      onClick={onToggle}
      className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 text-left hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition cursor-pointer disabled:opacity-60"
    >
      <div className="min-w-0">
        <p className="text-xs font-semibold text-[#0F172A] dark:text-white truncate">{label}</p>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{description}</p>
      </div>
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors ${
          enabled
            ? danger
              ? 'bg-rose-600'
              : 'bg-indigo-600'
            : 'bg-slate-300 dark:bg-slate-700'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
            enabled ? 'translate-x-4.5' : 'translate-x-0.5'
          }`}
        />
      </span>
    </button>
  );
}
