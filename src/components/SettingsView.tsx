import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Ban,
  Bell,
  BellOff,
  Check,
  CloudUpload,
  Download,
  FileJson,
  FileText,
  Globe,
  KeyRound,
  Laptop,
  Lock,
  LogOut,
  Moon,
  QrCode,
  Send,
  Shield,
  ShieldCheck,
  Smartphone,
  Star,
  Sun,
  Trash2,
  Unlock,
} from 'lucide-react';
import type {
  BlockedUserDTO,
  ConversationSummaryDTO,
  EncryptedBackupDTO,
  LinkedDeviceDTO,
  MessageDTO,
  PublicAppConfigDTO,
  PulseLocale,
  UserProfile,
} from '../shared/types.ts';
import type { AccentThemeId, ThemeMode } from '../lib/theme.ts';
import type { TranscriptExportFormat } from '../lib/transcriptExport.ts';
import { authFetch } from '../lib/firebase.ts';
import { PULSE_LOCALES, t } from '../lib/i18n.ts';
import { formatConversationDate } from '../lib/offlineQueue.ts';
import { decryptBackupPayload, encryptBackupPayload } from '../lib/e2ee.ts';
import { DEFAULT_WALLPAPER_ID, getWallpaperById } from '../lib/wallpapers.ts';
import {
  fetchWebPushStatus,
  sendTestWebPush,
  subscribeToWebPush,
  unsubscribeFromWebPush,
  type WebPushStatusDTO,
} from '../lib/webPushClient.ts';
import { Avatar } from './Avatar.tsx';
import { PRESET_AVATARS } from './AuthGate.tsx';
import { WallpaperGallery } from './WallpaperPicker.tsx';
import { AccentThemeGallery } from './AccentThemePicker.tsx';
import { VerifiedBadge } from './VerifiedBadge.tsx';

export type SettingsSection =
  | 'profile'
  | 'chats'
  | 'appearance'
  | 'security'
  | 'devices'
  | 'privacy'
  | 'starred';

interface SettingsViewProps {
  user: UserProfile;
  theme: ThemeMode;
  accentTheme: AccentThemeId;
  initialSection?: SettingsSection;
  appConfig?: PublicAppConfigDTO | null;
  localFingerprint?: string;
  conversations?: ConversationSummaryDTO[];
  activeConversationId?: number | null;
  messagesByConv?: Record<number, MessageDTO[]>;
  onToggleTheme: () => void;
  onSelectAccentTheme: (accentId: AccentThemeId) => void;
  onExportTranscript?: (conversationId: number, format: TranscriptExportFormat) => Promise<void>;
  onProfileUpdated: (user: UserProfile) => void;
  onSignOut: () => void;
  onOpenConversation: (conversationId: number) => void;
  onLockAppNow?: () => void;
  onUnblockContact?: (userId: number) => Promise<void>;
  onShowToast?: (text: string) => void;
}

export function SettingsView({
  user,
  theme,
  accentTheme,
  initialSection = 'profile',
  appConfig: _appConfig,
  localFingerprint,
  conversations = [],
  activeConversationId = null,
  messagesByConv = {},
  onToggleTheme,
  onSelectAccentTheme,
  onExportTranscript,
  onProfileUpdated,
  onSignOut,
  onOpenConversation,
  onLockAppNow,
  onUnblockContact,
  onShowToast,
}: SettingsViewProps) {
  const [section, setSection] = useState<SettingsSection>(initialSection);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  // Chat transcript export state
  const [exportConvId, setExportConvId] = useState<number | ''>(() => {
    if (activeConversationId && conversations.some((c) => c.id === activeConversationId)) {
      return activeConversationId;
    }
    return conversations[0]?.id ?? '';
  });
  const [exportBusyKey, setExportBusyKey] = useState<string | null>(null);

  useEffect(() => {
    if (conversations.length === 0) {
      setExportConvId('');
      return;
    }
    if (exportConvId === '' || !conversations.some((c) => c.id === exportConvId)) {
      const preferred =
        activeConversationId && conversations.some((c) => c.id === activeConversationId)
          ? activeConversationId
          : conversations[0].id;
      setExportConvId(preferred);
    }
  }, [conversations, activeConversationId, exportConvId]);

  // Profile state
  const [displayName, setDisplayName] = useState(user.displayName);
  const [username, setUsername] = useState(user.username ?? '');
  const [phone, setPhone] = useState(user.phone ?? '');
  const [bio, setBio] = useState(user.bio);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(user.avatarUrl);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  // Privacy & Preferences state
  const [showLastSeen, setShowLastSeen] = useState(user.showLastSeen);
  const [showReadReceipts, setShowReadReceipts] = useState(user.showReadReceipts);
  const [locale, setLocale] = useState<PulseLocale>((user.locale as PulseLocale) || 'en');
  const [defaultWallpaper, setDefaultWallpaper] = useState<string>(
    user.chatWallpaper ?? DEFAULT_WALLPAPER_ID,
  );
  const [savingWallpaper, setSavingWallpaper] = useState(false);
  const [savingPrivacy, setSavingPrivacy] = useState(false);
  const [notifPermission, setNotifPermission] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );
  const [pushStatus, setPushStatus] = useState<WebPushStatusDTO | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushTestBusy, setPushTestBusy] = useState(false);
  const [pushNotice, setPushNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [pushMessagesEnabled, setPushMessagesEnabled] = useState<boolean>(
    user.pushMessagesEnabled !== false,
  );
  const [pushGroupsEnabled, setPushGroupsEnabled] = useState<boolean>(
    user.pushGroupsEnabled !== false,
  );
  const [pushCallsEnabled, setPushCallsEnabled] = useState<boolean>(
    user.pushCallsEnabled !== false,
  );
  const [pushShowPreviews, setPushShowPreviews] = useState<boolean>(
    user.pushShowPreviews !== false,
  );

  useEffect(() => {
    setPushMessagesEnabled(user.pushMessagesEnabled !== false);
    setPushGroupsEnabled(user.pushGroupsEnabled !== false);
    setPushCallsEnabled(user.pushCallsEnabled !== false);
    setPushShowPreviews(user.pushShowPreviews !== false);
  }, [
    user.pushMessagesEnabled,
    user.pushGroupsEnabled,
    user.pushCallsEnabled,
    user.pushShowPreviews,
  ]);

  // Linked devices & QR state
  const [devices, setDevices] = useState<LinkedDeviceDTO[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [qrUrl, setQrUrl] = useState('');
  const [profileQrUrl, setProfileQrUrl] = useState('');
  const [newDeviceName, setNewDeviceName] = useState('');
  const [linkingDevice, setLinkingDevice] = useState(false);

  // Starred messages state
  const [starred, setStarred] = useState<MessageDTO[]>([]);
  const [loadingStarred, setLoadingStarred] = useState(false);

  // Phase 4 Security, Two-Step PIN, App Lock, Encrypted Backup & Blocked Users state
  const [pinInput, setPinInput] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [pinHint, setPinHint] = useState(user.twoStepHint ?? '');
  const [enableLockOnSet, setEnableLockOnSet] = useState(true);
  const [disablePinInput, setDisablePinInput] = useState('');
  const [showDisablePin, setShowDisablePin] = useState(false);
  const [savingPin, setSavingPin] = useState(false);
  const [securityNotice, setSecurityNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  const [latestBackup, setLatestBackup] = useState<EncryptedBackupDTO | null>(null);
  const [loadingBackup, setLoadingBackup] = useState(false);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [verifyPassphrase, setVerifyPassphrase] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupNotice, setBackupNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  const [blockedUsers, setBlockedUsers] = useState<BlockedUserDTO[]>([]);
  const [loadingBlocked, setLoadingBlocked] = useState(false);

  // Google Play compliant self-service account deletion
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState<string | null>(null);

  useEffect(() => {
    setDisplayName(user.displayName);
    setUsername(user.username ?? '');
    setPhone(user.phone ?? '');
    setBio(user.bio);
    setAvatarUrl(user.avatarUrl);
    setShowLastSeen(user.showLastSeen);
    setShowReadReceipts(user.showReadReceipts);
    setLocale((user.locale as PulseLocale) || 'en');
    setDefaultWallpaper(user.chatWallpaper ?? DEFAULT_WALLPAPER_ID);
    setPinHint(user.twoStepHint ?? '');
  }, [user]);

  useEffect(() => {
    if (section === 'profile' && user.username) {
      const profilePayload = `${window.location.origin}/?u=${encodeURIComponent(user.username)}`;
      QRCode.toDataURL(profilePayload, {
        width: 176,
        margin: 2,
        color: {
          dark: theme === 'dark' ? '#F8FAFC' : '#0F172A',
          light: '#00000000',
        },
      })
        .then(setProfileQrUrl)
        .catch(() => setProfileQrUrl(''));
    } else if (section === 'devices') {
      loadDevices();
      const payload = `pulse://link?uid=${encodeURIComponent(user.uid)}&ts=${Date.now()}`;
      QRCode.toDataURL(payload, {
        width: 196,
        margin: 2,
        color: {
          dark: theme === 'dark' ? '#F8FAFC' : '#0F172A',
          light: '#00000000',
        },
      })
        .then(setQrUrl)
        .catch(() => setQrUrl(''));
    } else if (section === 'starred') {
      loadStarred();
    } else if (section === 'security') {
      loadSecurityData();
    } else if (section === 'privacy') {
      void loadPushStatus();
    }
  }, [section, theme, user.uid, user.username]);

  async function loadPushStatus() {
    const status = await fetchWebPushStatus();
    setPushStatus(status);
    setNotifPermission(status.permission);
  }

  async function loadSecurityData() {
    setLoadingBackup(true);
    setLoadingBlocked(true);
    try {
      const [backupRes, blocksRes] = await Promise.all([
        authFetch('/api/backups/latest'),
        authFetch('/api/safety/blocks'),
      ]);
      if (backupRes.ok) {
        const data = await backupRes.json();
        setLatestBackup(data.backup ?? null);
      }
      if (blocksRes.ok) {
        const data = await blocksRes.json();
        setBlockedUsers(data.blocked ?? []);
      }
    } finally {
      setLoadingBackup(false);
      setLoadingBlocked(false);
    }
  }

  async function loadDevices() {
    setLoadingDevices(true);
    try {
      const res = await authFetch('/api/devices');
      if (res.ok) {
        const data = await res.json();
        setDevices(data.devices ?? []);
      }
    } finally {
      setLoadingDevices(false);
    }
  }

  async function loadStarred() {
    setLoadingStarred(true);
    try {
      const res = await authFetch('/api/messages/starred');
      if (res.ok) {
        const data = await res.json();
        setStarred(data.messages ?? []);
      }
    } finally {
      setLoadingStarred(false);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    setProfileNotice(null);
    try {
      const res = await authFetch('/api/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: displayName.trim(),
          username: username.trim() || null,
          phone: phone.trim() || null,
          bio: bio.trim(),
          avatarUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setProfileNotice({ type: 'err', text: data.error ?? 'Could not save changes.' });
      } else {
        onProfileUpdated(data.user);
        setProfileNotice({ type: 'ok', text: 'Profile updated.' });
      }
    } catch {
      setProfileNotice({ type: 'err', text: 'Network error while updating profile.' });
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleTogglePrivacy(field: 'showLastSeen' | 'showReadReceipts', nextVal: boolean) {
    if (field === 'showLastSeen') setShowLastSeen(nextVal);
    if (field === 'showReadReceipts') setShowReadReceipts(nextVal);
    setSavingPrivacy(true);
    try {
      const res = await authFetch('/api/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ [field]: nextVal }),
      });
      if (res.ok) {
        const data = await res.json();
        onProfileUpdated(data.user);
      }
    } finally {
      setSavingPrivacy(false);
    }
  }

  async function handleSelectDefaultWallpaper(wallpaperId: string) {
    setDefaultWallpaper(wallpaperId);
    setSavingWallpaper(true);
    try {
      const res = await authFetch('/api/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ chatWallpaper: wallpaperId }),
      });
      if (res.ok) {
        const data = await res.json();
        onProfileUpdated(data.user);
        onShowToast?.(`Default wallpaper set to ${getWallpaperById(wallpaperId).name}.`);
      } else {
        setDefaultWallpaper(user.chatWallpaper ?? DEFAULT_WALLPAPER_ID);
        onShowToast?.('Could not save chat wallpaper.');
      }
    } catch {
      setDefaultWallpaper(user.chatWallpaper ?? DEFAULT_WALLPAPER_ID);
      onShowToast?.('Network error saving wallpaper.');
    } finally {
      setSavingWallpaper(false);
    }
  }

  async function handleLocaleChange(nextLocale: PulseLocale) {
    setLocale(nextLocale);
    setSavingPrivacy(true);
    try {
      const res = await authFetch('/api/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ locale: nextLocale }),
      });
      if (res.ok) {
        const data = await res.json();
        onProfileUpdated(data.user);
      }
    } finally {
      setSavingPrivacy(false);
    }
  }

  async function handleEnableNotifications() {
    setPushBusy(true);
    setPushNotice(null);
    try {
      const res = await subscribeToWebPush({ promptIfNeeded: true });
      await loadPushStatus();
      if (res.ok) {
        setPushNotice({
          type: 'ok',
          text: 'Background notifications enabled on this device.',
        });
        onShowToast?.('Push alerts enabled on this device.');
      } else {
        setPushNotice({
          type: 'err',
          text: res.error || 'Could not enable background notifications.',
        });
      }
    } finally {
      setPushBusy(false);
    }
  }

  async function handleDisableNotifications() {
    setPushBusy(true);
    setPushNotice(null);
    try {
      await unsubscribeFromWebPush();
      await loadPushStatus();
      setPushNotice({
        type: 'ok',
        text: 'Background alerts turned off for this device.',
      });
    } finally {
      setPushBusy(false);
    }
  }

  async function handleSendTestPush() {
    setPushTestBusy(true);
    setPushNotice(null);
    try {
      const res = await sendTestWebPush();
      if (res.ok) {
        setPushNotice({
          type: 'ok',
          text: `Test notification sent to ${res.sent} ${res.sent === 1 ? 'device' : 'devices'}.`,
        });
      } else {
        setPushNotice({
          type: 'err',
          text: res.error || 'Could not deliver the test alert.',
        });
      }
    } finally {
      setPushTestBusy(false);
    }
  }

  async function handleTogglePushPref(
    field:
      | 'pushMessagesEnabled'
      | 'pushGroupsEnabled'
      | 'pushCallsEnabled'
      | 'pushShowPreviews',
    nextVal: boolean,
  ) {
    const prevVal =
      field === 'pushMessagesEnabled'
        ? pushMessagesEnabled
        : field === 'pushGroupsEnabled'
          ? pushGroupsEnabled
          : field === 'pushCallsEnabled'
            ? pushCallsEnabled
            : pushShowPreviews;

    if (field === 'pushMessagesEnabled') setPushMessagesEnabled(nextVal);
    if (field === 'pushGroupsEnabled') setPushGroupsEnabled(nextVal);
    if (field === 'pushCallsEnabled') setPushCallsEnabled(nextVal);
    if (field === 'pushShowPreviews') setPushShowPreviews(nextVal);

    setSavingPrivacy(true);
    try {
      const res = await authFetch('/api/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ [field]: nextVal }),
      });
      if (res.ok) {
        const data = await res.json();
        onProfileUpdated(data.user);
      } else {
        if (field === 'pushMessagesEnabled') setPushMessagesEnabled(prevVal);
        if (field === 'pushGroupsEnabled') setPushGroupsEnabled(prevVal);
        if (field === 'pushCallsEnabled') setPushCallsEnabled(prevVal);
        if (field === 'pushShowPreviews') setPushShowPreviews(prevVal);
        onShowToast?.('Could not save notification preference.');
      }
    } catch {
      if (field === 'pushMessagesEnabled') setPushMessagesEnabled(prevVal);
      if (field === 'pushGroupsEnabled') setPushGroupsEnabled(prevVal);
      if (field === 'pushCallsEnabled') setPushCallsEnabled(prevVal);
      if (field === 'pushShowPreviews') setPushShowPreviews(prevVal);
      onShowToast?.('Network error saving notification preference.');
    } finally {
      setSavingPrivacy(false);
    }
  }

  async function handleLinkDevice(e: React.FormEvent) {
    e.preventDefault();
    const label = newDeviceName.trim() || 'Pulse Web Browser';
    setLinkingDevice(true);
    try {
      const res = await authFetch('/api/devices/link', {
        method: 'POST',
        body: JSON.stringify({ deviceName: label, platform: 'web' }),
      });
      if (res.ok) {
        const data = await res.json();
        setDevices((prev) => [data.device, ...prev]);
        setNewDeviceName('');
      }
    } finally {
      setLinkingDevice(false);
    }
  }

  async function handleUnlinkDevice(deviceId: number) {
    const res = await authFetch(`/api/devices/${deviceId}`, { method: 'DELETE' });
    if (res.ok) {
      setDevices((prev) => prev.filter((d) => d.id !== deviceId));
    }
  }

  async function handleSaveTwoStepPin(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = pinInput.replace(/\D/g, '');
    if (cleaned.length !== 6) {
      setSecurityNotice({ type: 'err', text: 'Enter a 6-digit numeric PIN.' });
      return;
    }
    if (cleaned !== pinConfirm.replace(/\D/g, '')) {
      setSecurityNotice({ type: 'err', text: 'PIN confirmation does not match.' });
      return;
    }
    setSavingPin(true);
    setSecurityNotice(null);
    try {
      const res = await authFetch('/api/security/pin', {
        method: 'POST',
        body: JSON.stringify({
          pin: cleaned,
          hint: pinHint.trim() || null,
          enableAppLock: enableLockOnSet,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSecurityNotice({ type: 'err', text: data.error ?? 'Could not save PIN.' });
      } else {
        onProfileUpdated(data.user);
        setPinInput('');
        setPinConfirm('');
        setSecurityNotice({
          type: 'ok',
          text: 'Two-Step Verification PIN saved and hashed securely.',
        });
      }
    } finally {
      setSavingPin(false);
    }
  }

  async function handleDisableTwoStepPin(e: React.FormEvent) {
    e.preventDefault();
    setSavingPin(true);
    setSecurityNotice(null);
    try {
      const res = await authFetch('/api/security/pin', {
        method: 'DELETE',
        body: JSON.stringify({ pin: disablePinInput.replace(/\D/g, '') }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSecurityNotice({ type: 'err', text: data.error ?? 'Incorrect PIN.' });
      } else {
        onProfileUpdated(data.user);
        setDisablePinInput('');
        setShowDisablePin(false);
        setSecurityNotice({ type: 'ok', text: 'Two-Step Verification and App Lock disabled.' });
      }
    } finally {
      setSavingPin(false);
    }
  }

  async function handleUpdateAppLock(patch: {
    appLockEnabled?: boolean;
    appLockTimeoutMin?: number;
  }) {
    setSavingPin(true);
    setSecurityNotice(null);
    try {
      const res = await authFetch('/api/security/applock', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) {
        setSecurityNotice({ type: 'err', text: data.error ?? 'Could not update App Lock.' });
      } else {
        onProfileUpdated(data.user);
      }
    } finally {
      setSavingPin(false);
    }
  }

  async function handleCreateEncryptedBackup(e: React.FormEvent) {
    e.preventDefault();
    if (backupPassphrase.length < 8) {
      setBackupNotice({ type: 'err', text: 'Use a passphrase of at least 8 characters.' });
      return;
    }
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const snapshotThreads = conversations.map((conv) => ({
        id: conv.id,
        title: conv.title,
        type: conv.type,
        disappearingTtlSec: conv.disappearingTtlSec,
        messages: (messagesByConv[conv.id] ?? [])
          .filter((m) => !m.deletedForEveryoneAt)
          .map((m) => ({
            id: m.id,
            senderName: m.senderName,
            type: m.type,
            body: m.body,
            createdAt: m.createdAt,
          })),
      }));
      const totalMessages = snapshotThreads.reduce((sum, tItem) => sum + tItem.messages.length, 0);
      const encrypted = await encryptBackupPayload(backupPassphrase, {
        version: 1,
        exportedAt: new Date().toISOString(),
        account: user.email,
        threads: snapshotThreads,
      });

      const res = await authFetch('/api/backups', {
        method: 'POST',
        body: JSON.stringify({
          ...encrypted,
          messageCount: totalMessages,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBackupNotice({ type: 'err', text: data.error ?? 'Could not upload encrypted backup.' });
      } else {
        setLatestBackup(data.backup);
        setBackupPassphrase('');
        setBackupNotice({
          type: 'ok',
          text: `Encrypted backup saved (${snapshotThreads.length} threads, ${totalMessages} messages).`,
        });
      }
    } catch (err) {
      setBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Encryption failed.',
      });
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleVerifyBackupPassphrase(e: React.FormEvent) {
    e.preventDefault();
    if (!latestBackup || !verifyPassphrase) return;
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const decoded = await decryptBackupPayload<{
        exportedAt: string;
        threads: Array<{ id: number; messages: unknown[] }>;
      }>(verifyPassphrase, latestBackup);
      const msgTotal = decoded.threads.reduce((sum, th) => sum + th.messages.length, 0);
      setBackupNotice({
        type: 'ok',
        text: `Passphrase verified locally — decrypted ${decoded.threads.length} threads and ${msgTotal} messages.`,
      });
      setVerifyPassphrase('');
    } catch (err) {
      setBackupNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Incorrect passphrase.',
      });
    } finally {
      setBackupBusy(false);
    }
  }

  function handleDownloadEncryptedBackup() {
    if (!latestBackup) return;
    const blob = new Blob([JSON.stringify(latestBackup, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pulse-encrypted-backup-${new Date().toISOString().slice(0, 10)}.pulsebackup`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleDeleteBackup() {
    const res = await authFetch('/api/backups', { method: 'DELETE' });
    if (res.ok) {
      setLatestBackup(null);
      setBackupNotice({ type: 'ok', text: 'Cloud backup deleted.' });
    }
  }

  async function handleExportChatTranscript(conversationId: number, format: TranscriptExportFormat) {
    if (!onExportTranscript || exportBusyKey) return;
    const key = `${conversationId}:${format}`;
    setExportBusyKey(key);
    try {
      await onExportTranscript(conversationId, format);
    } finally {
      setExportBusyKey(null);
    }
  }

  async function handleUnblockInSettings(targetUserId: number) {
    if (onUnblockContact) {
      await onUnblockContact(targetUserId);
    } else {
      await authFetch(`/api/safety/blocks/${targetUserId}`, { method: 'DELETE' });
    }
    setBlockedUsers((prev) => prev.filter((b) => b.userId !== targetUserId));
    onShowToast?.('Contact unblocked.');
  }

  return (
    <div className="pulse-scroll flex-1 h-full overflow-y-auto bg-[#F8FAFC] dark:bg-[#090E1A] px-4 pt-[max(1rem,var(--safe-top))] sm:p-8 pb-[calc(5.5rem+var(--safe-bottom))] lg:pb-8 animate-pulse-fade">
      <div className="max-w-4xl mx-auto">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
              {t(locale, 'settings.title')}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Manage your Pulse profile, linked web devices, privacy, language, and appearance.
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span>{theme === 'dark' ? 'Switch to light' : 'Switch to dark'}</span>
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign out</span>
            </button>
          </div>
        </div>

        {/* Section Tabs */}
        <div className="mt-6 flex items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-[#111827] border border-slate-200 dark:border-slate-800 overflow-x-auto">
          {(
            [
              { id: 'profile', label: 'Profile' },
              { id: 'chats', label: 'Chats' },
              { id: 'appearance', label: 'Appearance' },
              { id: 'security', label: 'Security & Backup' },
              { id: 'devices', label: 'Linked devices' },
              { id: 'privacy', label: 'Privacy' },
              { id: 'starred', label: 'Starred messages' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              className={`min-h-[38px] px-4 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                section === tab.id
                  ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Content Surface */}
        <div className="mt-6 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-6">
          {section === 'chats' && (
            <div className="space-y-8 max-w-2xl">
              {/* 1. Conversation Transcript Export */}
              <div className="space-y-4">
                <div>
                  <h3 className="font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC]">
                    Export conversation transcript
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    Download the complete decrypted history of any chat as a structured JSON file or
                    a readable plain-text transcript.
                  </p>
                </div>

                {conversations.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                    Start a conversation first to export its transcript.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                      <div className="flex-1 min-w-0">
                        <label
                          htmlFor="export-conversation-select"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                        >
                          Select conversation
                        </label>
                        <select
                          id="export-conversation-select"
                          value={exportConvId}
                          onChange={(e) => setExportConvId(Number(e.target.value))}
                          className="w-full min-h-[42px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:border-indigo-500 cursor-pointer"
                        >
                          {conversations.map((conv) => (
                            <option key={conv.id} value={conv.id}>
                              {conv.title}
                              {conv.type === 'group'
                                ? ` · Group (${conv.memberCount})`
                                : conv.type === 'self'
                                  ? ' · Saved Notes'
                                  : ''}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={
                            !onExportTranscript ||
                            exportConvId === '' ||
                            exportBusyKey !== null
                          }
                          onClick={() =>
                            typeof exportConvId === 'number' &&
                            handleExportChatTranscript(exportConvId, 'json')
                          }
                          className="min-h-[42px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                        >
                          <FileJson className="w-4 h-4 shrink-0" />
                          <span>
                            {exportBusyKey === `${exportConvId}:json` ? 'Exporting…' : 'Export JSON'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={
                            !onExportTranscript ||
                            exportConvId === '' ||
                            exportBusyKey !== null
                          }
                          onClick={() =>
                            typeof exportConvId === 'number' &&
                            handleExportChatTranscript(exportConvId, 'txt')
                          }
                          className="min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] hover:border-indigo-500 dark:hover:border-indigo-400 text-[#0F172A] dark:text-[#F8FAFC] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                        >
                          <FileText className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                          <span>
                            {exportBusyKey === `${exportConvId}:txt` ? 'Exporting…' : 'Export TXT'}
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Direct Quick-Export Conversation Roster */}
                    <div className="pt-2 divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                      {conversations.map((conv) => {
                        const jsonBusy = exportBusyKey === `${conv.id}:json`;
                        const txtBusy = exportBusyKey === `${conv.id}:txt`;
                        return (
                          <div
                            key={conv.id}
                            className="py-3 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <Avatar
                                name={conv.title}
                                src={conv.avatarUrl}
                                size="sm"
                                isSelfNotes={conv.type === 'self'}
                                isGroup={conv.type === 'group'}
                              />
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] truncate">
                                  {conv.title}
                                </p>
                                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                                  {conv.type === 'group'
                                    ? `${conv.memberCount} members`
                                    : conv.type === 'self'
                                      ? 'Saved Notes'
                                      : 'Direct chat'}
                                  {conv.lastMessageAt
                                    ? ` · Updated ${formatConversationDate(conv.lastMessageAt)}`
                                    : ''}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={!onExportTranscript || exportBusyKey !== null}
                                onClick={() => handleExportChatTranscript(conv.id, 'json')}
                                aria-label={`Export ${conv.title} as JSON`}
                                className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-500 dark:hover:border-indigo-400 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                              >
                                <FileJson className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                                <span>{jsonBusy ? '…' : 'JSON'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={!onExportTranscript || exportBusyKey !== null}
                                onClick={() => handleExportChatTranscript(conv.id, 'txt')}
                                aria-label={`Export ${conv.title} as plain text`}
                                className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-500 dark:hover:border-indigo-400 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                              >
                                <FileText className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                                <span>{txtBusy ? '…' : 'TXT'}</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>

              {/* 2. Core Chat Preferences */}
              <div className="pt-6 border-t border-slate-100 dark:border-slate-800 space-y-4">
                <h3 className="font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC]">
                  Chat preferences
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  <div className="py-3.5 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                        Read receipts
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Let contacts know when you have read incoming direct messages.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={showReadReceipts}
                      disabled={savingPrivacy}
                      onClick={() => handleTogglePrivacy('showReadReceipts', !showReadReceipts)}
                      className={`w-12 h-7 rounded-full p-1 transition-colors cursor-pointer shrink-0 ${
                        showReadReceipts
                          ? 'bg-indigo-600 dark:bg-indigo-500'
                          : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                          showReadReceipts ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="py-3.5 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                        Theme, accent color &amp; wallpaper
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Default wallpaper: {getWallpaperById(defaultWallpaper).name}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection('appearance')}
                      className="min-h-[36px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Customize
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
          {section === 'appearance' && (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h3 className="font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC]">
                    Theme mode
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Accent palettes and wallpapers automatically adapt contrast between light and dark modes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="min-h-[40px] px-4 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-2 self-start sm:self-auto cursor-pointer whitespace-nowrap"
                >
                  {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                  <span>{theme === 'dark' ? 'Dark mode · Switch to light' : 'Light mode · Switch to dark'}</span>
                </button>
              </div>

              <div className="pb-6 border-b border-slate-100 dark:border-slate-800">
                <AccentThemeGallery
                  selectedId={accentTheme}
                  onSelect={onSelectAccentTheme}
                />
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC]">
                      Default chat wallpaper
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Choose a custom pattern or solid gradient applied to all threads unless overridden per chat.
                    </p>
                  </div>
                  {savingWallpaper && (
                    <span className="text-xs text-indigo-600 dark:text-indigo-400 shrink-0">
                      Saving…
                    </span>
                  )}
                </div>

                <WallpaperGallery
                  selectedId={defaultWallpaper}
                  onSelect={handleSelectDefaultWallpaper}
                  previewContactName={user.displayName}
                  disabled={savingWallpaper}
                />
              </div>
            </div>
          )}

          {section === 'profile' && (
            <form onSubmit={handleSaveProfile} className="space-y-5 max-w-xl">
              <div className="flex items-center gap-4">
                <Avatar name={displayName || user.displayName} src={avatarUrl} size="xl" />
                <div>
                  <div className="flex items-center gap-1.5">
                    <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                      {displayName || user.displayName}
                    </p>
                    {user.verified && <VerifiedBadge size="sm" />}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Pick a studio portrait or use your initials
                  </p>
                  <div className="mt-2.5 flex items-center gap-2">
                    {PRESET_AVATARS.map((url, idx) => (
                      <button
                        key={url}
                        type="button"
                        onClick={() => setAvatarUrl(url)}
                        className={`rounded-full p-0.5 border-2 cursor-pointer ${
                          avatarUrl === url
                            ? 'border-indigo-600 dark:border-indigo-400'
                            : 'border-transparent'
                        }`}
                      >
                        <img
                          src={url}
                          alt={`Studio avatar ${idx + 1}`}
                          referrerPolicy="no-referrer"
                          className="w-9 h-9 rounded-full object-cover"
                        />
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setAvatarUrl(null)}
                      className={`min-h-[36px] px-3 rounded-full text-xs border cursor-pointer ${
                        avatarUrl === null
                          ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-500'
                      }`}
                    >
                      Initials
                    </button>
                  </div>
                </div>
              </div>

              {profileNotice && (
                <div
                  className={`px-3.5 py-2.5 rounded-xl text-xs border ${
                    profileNotice.type === 'ok'
                      ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {profileNotice.text}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Display name
                </label>
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Username
                  </label>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Phone number
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+1 415 555 0142"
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
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
                />
              </div>

              <button
                type="submit"
                disabled={savingProfile}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 text-white text-sm font-medium inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Check className="w-4 h-4" />
                <span>{savingProfile ? 'Saving…' : 'Save profile'}</span>
              </button>

              {user.username && (
                <div className="pt-6 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row items-start sm:items-center gap-5">
                  <div className="p-3 rounded-2xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 shrink-0">
                    {profileQrUrl ? (
                      <img
                        src={profileQrUrl}
                        alt={`Pulse ID QR for @${user.username}`}
                        className="w-32 h-32 rounded-lg"
                      />
                    ) : (
                      <div className="w-32 h-32 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
                    )}
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-sm font-display font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                      <QrCode className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      <span>Your Pulse ID QR</span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      Share your handle <span className="font-mono text-indigo-600 dark:text-indigo-400">@{user.username}</span> or let contacts scan this QR code in New Chat → Scan QR.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard
                          ?.writeText(`${window.location.origin}/?u=${encodeURIComponent(user.username!)}`)
                          .then(() => onShowToast?.('Pulse profile link copied.'))
                          .catch(() => {});
                      }}
                      className="min-h-[38px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-500 cursor-pointer"
                    >
                      Copy profile QR link
                    </button>
                  </div>
                </div>
              )}
            </form>
          )}

          {section === 'security' && (
            <div className="space-y-8 max-w-2xl">
              {/* 1. End-to-End Encryption Device Key */}
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 text-sm font-display font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  <span>End-to-End Encryption Identity</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Your private encryption key is generated and stored locally in this browser. Direct
                  messages are encrypted with ECDH P-256 + HKDF-SHA256 + AES-256-GCM before leaving
                  your device.
                </p>
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] uppercase tracking-wider text-slate-400 font-medium">
                      Device key fingerprint
                    </p>
                    <p className="mt-1 font-mono text-xs tabular-nums text-[#0F172A] dark:text-[#F8FAFC] break-all">
                      {localFingerprint || 'Initializing keypair…'}
                    </p>
                  </div>
                  <KeyRound className="w-4 h-4 text-indigo-500 shrink-0" />
                </div>
              </div>

              {/* 2. Two-Step Verification & App Lock */}
              <div className="pt-6 border-t border-slate-100 dark:border-slate-800 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm font-display font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    <Lock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    <span>Two-Step Verification &amp; App Lock</span>
                  </div>
                  {user.twoStepEnabled && (
                    <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      PIN Active
                    </span>
                  )}
                </div>

                {securityNotice && (
                  <div
                    className={`px-3.5 py-2.5 rounded-xl text-xs border ${
                      securityNotice.type === 'ok'
                        ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {securityNotice.text}
                  </div>
                )}

                {!user.twoStepEnabled ? (
                  <form onSubmit={handleSaveTwoStepPin} className="space-y-3">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Protect Pulse with a 6-digit PIN hashed on the server. Required to enable App
                      Lock.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        value={pinInput}
                        onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="Create 6-digit PIN"
                        className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-indigo-500"
                      />
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        value={pinConfirm}
                        onChange={(e) =>
                          setPinConfirm(e.target.value.replace(/\D/g, '').slice(0, 6))
                        }
                        placeholder="Confirm 6-digit PIN"
                        className="px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                    <input
                      type="text"
                      maxLength={60}
                      value={pinHint}
                      onChange={(e) => setPinHint(e.target.value)}
                      placeholder="Optional PIN hint (e.g. Childhood street)"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
                    />
                    <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={enableLockOnSet}
                        onChange={(e) => setEnableLockOnSet(e.target.checked)}
                        className="w-4 h-4 rounded accent-indigo-600"
                      />
                      <span>Turn on App Lock automatically after saving PIN</span>
                    </label>
                    <button
                      type="submit"
                      disabled={savingPin || pinInput.length !== 6 || pinConfirm.length !== 6}
                      className="min-h-[42px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                    >
                      {savingPin ? 'Saving…' : 'Enable Two-Step PIN'}
                    </button>
                  </form>
                ) : (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-4 py-2">
                      <div>
                        <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                          App Lock screen
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          Require your 6-digit PIN on launch and after inactivity.
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={Boolean(user.appLockEnabled)}
                        disabled={savingPin}
                        onClick={() =>
                          handleUpdateAppLock({ appLockEnabled: !user.appLockEnabled })
                        }
                        className={`w-12 h-7 rounded-full p-1 transition-colors cursor-pointer shrink-0 ${
                          user.appLockEnabled
                            ? 'bg-indigo-600 dark:bg-indigo-500'
                            : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <span
                          className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                            user.appLockEnabled ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                        <span>Auto-lock after</span>
                        <select
                          aria-label="App Lock auto-lock timeout"
                          value={user.appLockTimeoutMin ?? 5}
                          disabled={savingPin}
                          onChange={(e) =>
                            handleUpdateAppLock({ appLockTimeoutMin: Number(e.target.value) })
                          }
                          className="min-h-[36px] px-2.5 rounded-lg bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                        >
                          <option value={1}>1 minute</option>
                          <option value={5}>5 minutes</option>
                          <option value={15}>15 minutes</option>
                          <option value={30}>30 minutes</option>
                        </select>
                      </div>

                      <div className="flex items-center gap-2">
                        {onLockAppNow && (
                          <button
                            type="button"
                            onClick={onLockAppNow}
                            className="min-h-[38px] px-3.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Lock className="w-3.5 h-3.5" />
                            <span>Lock Pulse now</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowDisablePin((v) => !v)}
                          className="min-h-[38px] px-3 rounded-xl border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-medium cursor-pointer"
                        >
                          Disable PIN
                        </button>
                      </div>
                    </div>

                    {showDisablePin && (
                      <form
                        onSubmit={handleDisableTwoStepPin}
                        className="p-3.5 rounded-xl bg-rose-50/60 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
                      >
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={6}
                          required
                          value={disablePinInput}
                          onChange={(e) =>
                            setDisablePinInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                          }
                          placeholder="Enter current 6-digit PIN"
                          className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-[#090E1A] border border-slate-200 dark:border-slate-700 text-xs font-mono tabular-nums"
                        />
                        <button
                          type="submit"
                          disabled={savingPin || disablePinInput.length !== 6}
                          className="min-h-[38px] px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                        >
                          Confirm disable
                        </button>
                      </form>
                    )}
                  </div>
                )}
              </div>

              {/* 3. Zero-Knowledge Encrypted Backup */}
              <div className="pt-6 border-t border-slate-100 dark:border-slate-800 space-y-4">
                <div className="flex items-center gap-2 text-sm font-display font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  <CloudUpload className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>Encrypted Cloud Backup</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Encrypt your chats locally with PBKDF2-SHA256 + AES-256-GCM before uploading.
                  Pulse never receives your passphrase and cannot read your backup.
                </p>

                {backupNotice && (
                  <div
                    className={`px-3.5 py-2.5 rounded-xl text-xs border ${
                      backupNotice.type === 'ok'
                        ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {backupNotice.text}
                  </div>
                )}

                <form onSubmit={handleCreateEncryptedBackup} className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="password"
                    minLength={8}
                    required
                    value={backupPassphrase}
                    onChange={(e) => setBackupPassphrase(e.target.value)}
                    placeholder="Backup passphrase (min. 8 characters)"
                    className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-xs focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="submit"
                    disabled={backupBusy || backupPassphrase.length < 8}
                    className="min-h-[42px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    {backupBusy ? 'Encrypting…' : 'Encrypt & Back Up'}
                  </button>
                </form>

                {loadingBackup ? (
                  <p className="text-xs text-slate-400">Checking latest backup…</p>
                ) : latestBackup ? (
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <p className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                          Latest encrypted snapshot
                        </p>
                        <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                          Saved {formatConversationDate(latestBackup.createdAt)} ·{' '}
                          {latestBackup.messageCount} messages
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={handleDownloadEncryptedBackup}
                          className="min-h-[34px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleDeleteBackup}
                          className="min-h-[34px] px-2.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 text-xs inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>

                    <form onSubmit={handleVerifyBackupPassphrase} className="flex gap-2">
                      <input
                        type="password"
                        value={verifyPassphrase}
                        onChange={(e) => setVerifyPassphrase(e.target.value)}
                        placeholder="Enter passphrase to test local decryption"
                        className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:border-indigo-500"
                      />
                      <button
                        type="submit"
                        disabled={backupBusy || !verifyPassphrase}
                        className="min-h-[36px] px-3.5 rounded-lg border border-indigo-200 dark:border-indigo-500/40 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Unlock className="w-3.5 h-3.5" />
                        <span>Verify restore</span>
                      </button>
                    </form>
                  </div>
                ) : (
                  <p className="text-xs text-slate-400">No encrypted backup saved yet.</p>
                )}

                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Need a readable copy of an individual conversation?{' '}
                  <button
                    type="button"
                    onClick={() => setSection('chats')}
                    className="text-indigo-600 dark:text-indigo-400 font-medium hover:underline cursor-pointer"
                  >
                    Export JSON or text transcript in Chats
                  </button>
                  .
                </p>
              </div>

              {/* 4. Blocked Contacts */}
              <div className="pt-6 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between text-sm font-display font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  <div className="flex items-center gap-2">
                    <Ban className="w-4 h-4 text-rose-500" />
                    <span>Blocked Contacts</span>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-400">
                    {blockedUsers.length}
                  </span>
                </div>
                {loadingBlocked ? (
                  <p className="text-xs text-slate-400">Loading blocked contacts…</p>
                ) : blockedUsers.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    You have not blocked anyone. Blocked contacts cannot message or call you.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                    {blockedUsers.map((b) => (
                      <div key={b.userId} className="py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar name={b.displayName} src={b.avatarUrl} size="sm" />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] truncate flex items-center gap-1">
                              <span className="truncate">{b.displayName}</span>
                              {b.verified && <VerifiedBadge size="xs" />}
                            </p>
                            {b.username && (
                              <p className="text-xs font-mono text-slate-400 truncate">
                                @{b.username}
                              </p>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleUnblockInSettings(b.userId)}
                          className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 cursor-pointer"
                        >
                          Unblock
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 5. Privacy Policy, Terms & Account Deletion (Google Play Compliance) */}
              <div className="pt-6 border-t border-slate-100 dark:border-slate-800 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-display font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    <Shield className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    <span>Legal &amp; Account Deletion</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs font-medium">
                    <a
                      href="/privacy-policy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      Privacy Policy
                    </a>
                    <a
                      href="/terms"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      Terms &amp; Safety
                    </a>
                    <a
                      href="/account-deletion"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      Deletion Info
                    </a>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/60 dark:bg-rose-500/10 space-y-3">
                  <div>
                    <p className="text-xs font-semibold text-rose-800 dark:text-rose-200">
                      Permanently Delete My Account
                    </p>
                    <p className="mt-0.5 text-xs text-rose-700/90 dark:text-rose-300/80 leading-relaxed">
                      Immediately deletes your profile, active sessions, linked devices, E2EE keys,
                      and encrypted backups. Type <span className="font-mono font-semibold">DELETE</span> to confirm.
                    </p>
                  </div>
                  {deleteAccountError && (
                    <p className="text-xs font-medium text-rose-700 dark:text-rose-300">
                      {deleteAccountError}
                    </p>
                  )}
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={deleteConfirmText}
                      onChange={(e) => {
                        setDeleteConfirmText(e.target.value);
                        setDeleteAccountError(null);
                      }}
                      placeholder="Type DELETE to confirm"
                      className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-[#090E1A] border border-rose-200 dark:border-rose-500/40 text-xs text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:border-rose-500"
                    />
                    <button
                      type="button"
                      disabled={deletingAccount || deleteConfirmText.trim() !== 'DELETE'}
                      onClick={async () => {
                        setDeletingAccount(true);
                        setDeleteAccountError(null);
                        try {
                          const res = await authFetch('/api/users/me', {
                            method: 'DELETE',
                            body: JSON.stringify({ confirm: 'DELETE' }),
                          });
                          const data = await res.json().catch(() => ({}));
                          if (!res.ok) {
                            throw new Error(data.error || 'Could not delete account.');
                          }
                          onShowToast?.('Your account has been permanently deleted.');
                          onSignOut();
                        } catch (err) {
                          setDeleteAccountError(
                            err instanceof Error ? err.message : 'Could not delete account.',
                          );
                        } finally {
                          setDeletingAccount(false);
                        }
                      }}
                      className="min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{deletingAccount ? 'Deleting…' : 'Delete My Account'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {section === 'devices' && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
              <div className="md:col-span-5 flex flex-col items-center p-5 rounded-2xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-center">
                <div className="flex items-center gap-2 text-xs font-medium text-indigo-600 dark:text-indigo-400">
                  <QrCode className="w-4 h-4" />
                  <span>QR Web-to-Phone Pairing</span>
                </div>
                {qrUrl ? (
                  <img src={qrUrl} alt="Pulse pairing QR code" className="mt-4 w-44 h-44" />
                ) : (
                  <div className="mt-4 w-44 h-44 bg-slate-200 dark:bg-slate-800 rounded-xl animate-pulse" />
                )}
                <p className="mt-3 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Scan this QR from your mobile Pulse app to authorize a companion web session.
                </p>
              </div>

              <div className="md:col-span-7 space-y-5">
                <div>
                  <h3 className="font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC]">
                    Active sessions
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Register or revoke companion devices connected to your account.
                  </p>
                </div>

                <form onSubmit={handleLinkDevice} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newDeviceName}
                    onChange={(e) => setNewDeviceName(e.target.value)}
                    placeholder="e.g. MacBook Pro · Chrome"
                    className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="submit"
                    disabled={linkingDevice}
                    className="min-h-[42px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium whitespace-nowrap cursor-pointer disabled:opacity-60"
                  >
                    {linkingDevice ? 'Linking…' : 'Link device'}
                  </button>
                </form>

                {loadingDevices ? (
                  <p className="text-xs text-slate-400">Loading devices…</p>
                ) : devices.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No companion devices linked yet. Link this browser or scan the QR code to add
                    one.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                    {devices.map((dev) => (
                      <div key={dev.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0">
                            {dev.platform === 'ios' || dev.platform === 'android' ? (
                              <Smartphone className="w-4 h-4" />
                            ) : (
                              <Laptop className="w-4 h-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] truncate">
                              {dev.deviceName}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                              {dev.platform} · Active {formatConversationDate(dev.lastActiveAt)}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleUnlinkDevice(dev.id)}
                          className="min-h-[36px] px-2.5 rounded-lg text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Unlink</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {section === 'privacy' && (
            <div className="space-y-5 max-w-xl">
              <div className="flex items-center gap-2 text-sm font-display font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                <Shield className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span>Visibility &amp; Receipts</span>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                <div className="py-4 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                      Online &amp; Last Seen
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Let contacts see when you are online or when you were last active.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showLastSeen}
                    disabled={savingPrivacy}
                    onClick={() => handleTogglePrivacy('showLastSeen', !showLastSeen)}
                    className={`w-12 h-7 rounded-full p-1 transition-colors cursor-pointer shrink-0 ${
                      showLastSeen
                        ? 'bg-indigo-600 dark:bg-indigo-500'
                        : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                        showLastSeen ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="py-4 flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                      Read receipts
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Send read ticks when you open incoming one-to-one messages.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={showReadReceipts}
                    disabled={savingPrivacy}
                    onClick={() => handleTogglePrivacy('showReadReceipts', !showReadReceipts)}
                    className={`w-12 h-7 rounded-full p-1 transition-colors cursor-pointer shrink-0 ${
                      showReadReceipts
                        ? 'bg-indigo-600 dark:bg-indigo-500'
                        : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                        showReadReceipts ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Language Selector */}
                <div className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                      <Globe className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      <span>{t(locale, 'settings.language')}</span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {t(locale, 'settings.languageHint')}
                    </p>
                  </div>
                  <select
                    aria-label={t(locale, 'settings.language')}
                    value={locale}
                    disabled={savingPrivacy}
                    onChange={(e) => handleLocaleChange(e.target.value as PulseLocale)}
                    className="min-h-[40px] px-3 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC] focus:outline-none focus:border-indigo-500 cursor-pointer shrink-0"
                  >
                    {PULSE_LOCALES.map((opt) => (
                      <option key={opt.code} value={opt.code}>
                        {opt.nativeName} ({opt.label})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Background Web Push Notifications */}
                <div className="py-4 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-1.5 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                        <Bell className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                        <span>{t(locale, 'settings.notifications')}</span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {pushStatus && !pushStatus.serverEnabled
                          ? 'Background push notifications are currently disabled by your administrator.'
                          : notifPermission === 'denied'
                            ? 'Notifications are blocked in your browser site settings.'
                            : notifPermission === 'unsupported'
                              ? 'This browser does not support background Web Push alerts.'
                              : pushStatus?.subscribedOnDevice
                                ? `Active on this device · ${pushStatus.subscriptionCount} ${pushStatus.subscriptionCount === 1 ? 'device' : 'devices'} connected`
                                : 'Get instant alerts for chats and calls even when Pulse is closed.'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      {pushStatus?.subscribedOnDevice && notifPermission === 'granted' ? (
                        <>
                          <button
                            type="button"
                            disabled={pushTestBusy || pushBusy || !pushStatus.serverEnabled}
                            onClick={handleSendTestPush}
                            className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>{pushTestBusy ? 'Sending…' : 'Send test'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={pushBusy}
                            onClick={handleDisableNotifications}
                            className="min-h-[36px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-rose-300 dark:hover:border-rose-800 hover:text-rose-600 dark:hover:text-rose-400 text-xs font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <BellOff className="w-3.5 h-3.5" />
                            <span>{pushBusy ? 'Turning off…' : 'Turn off'}</span>
                          </button>
                        </>
                      ) : notifPermission === 'denied' ? (
                        <span className="text-xs text-slate-400">Blocked in browser</span>
                      ) : notifPermission === 'unsupported' ? (
                        <span className="text-xs text-slate-400">Unavailable</span>
                      ) : (
                        <button
                          type="button"
                          disabled={pushBusy || (pushStatus !== null && !pushStatus.serverEnabled)}
                          onClick={handleEnableNotifications}
                          className="min-h-[38px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                        >
                          {pushBusy ? 'Enabling…' : 'Enable alerts'}
                        </button>
                      )}
                    </div>
                  </div>

                  {pushNotice && (
                    <p
                      className={`text-xs px-3 py-2 rounded-lg border ${
                        pushNotice.type === 'ok'
                          ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900/50 text-emerald-700 dark:text-emerald-300'
                          : 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900/50 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {pushNotice.text}
                    </p>
                  )}

                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80 pl-1 border-l-2 border-slate-100 dark:border-slate-800 ml-1">
                    {(
                      [
                        {
                          key: 'pushMessagesEnabled',
                          label: 'Direct messages',
                          hint: 'Notify when you receive a new 1-on-1 message.',
                          value: pushMessagesEnabled,
                        },
                        {
                          key: 'pushGroupsEnabled',
                          label: 'Group messages',
                          hint: 'Muted groups stay quiet unless someone @mentions you.',
                          value: pushGroupsEnabled,
                        },
                        {
                          key: 'pushCallsEnabled',
                          label: 'Incoming calls',
                          hint: 'Ring for voice and video calls with Answer and Decline actions.',
                          value: pushCallsEnabled,
                        },
                        {
                          key: 'pushShowPreviews',
                          label: 'Show message previews',
                          hint: 'Display sender and snippet on lock screens. Encrypted messages never expose text.',
                          value: pushShowPreviews,
                        },
                      ] as const
                    ).map((item) => (
                      <div
                        key={item.key}
                        className="py-3 pl-3 flex items-center justify-between gap-4"
                      >
                        <div>
                          <div className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                            {item.label}
                          </div>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {item.hint}
                          </p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-label={item.label}
                          aria-checked={item.value}
                          disabled={savingPrivacy}
                          onClick={() => void handleTogglePushPref(item.key, !item.value)}
                          className={`w-10 h-5.5 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 disabled:opacity-60 ${
                            item.value ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                          }`}
                        >
                          <span
                            className={`block w-4.5 h-4.5 rounded-full bg-white transition-transform ${
                              item.value ? 'translate-x-4.5' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {section === 'starred' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-display font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  <Star className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>Starred messages</span>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-400">
                  {starred.length} saved
                </span>
              </div>

              {loadingStarred ? (
                <p className="text-xs text-slate-400">Loading starred messages…</p>
              ) : starred.length === 0 ? (
                <p className="text-sm text-slate-500 dark:text-slate-400 py-4">
                  Star any message inside a chat to bookmark it here for quick lookup.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {starred.map((msg) => (
                    <button
                      key={msg.id}
                      type="button"
                      onClick={() => onOpenConversation(msg.conversationId)}
                      className="w-full py-3.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 px-2 rounded-xl transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {msg.senderName}
                        </span>
                        <span className="font-mono tabular-nums">
                          {formatConversationDate(msg.createdAt)}
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-[#0F172A] dark:text-[#F8FAFC] line-clamp-2">
                        {msg.deletedForEveryoneAt ? 'This message was deleted' : msg.body}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
