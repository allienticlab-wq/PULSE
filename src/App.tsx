import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CircleDashed,
  Megaphone,
  MessageSquare,
  Moon,
  Phone,
  Settings,
  Shield,
  Sun,
  X,
} from 'lucide-react';
import { authFetch, logOut, restoreSession } from './lib/firebase.ts';
import { connectPulseSocket, disconnectPulseSocket, getPulseSocket } from './lib/socket.ts';
import { isWebPushSupported, subscribeToWebPush } from './lib/webPushClient.ts';
import {
  enqueueOfflineMessage,
  loadLocalDrafts,
  loadOfflineQueue,
  removeOfflineMessage,
  saveLocalDraft,
} from './lib/offlineQueue.ts';
import {
  applyAccentTheme,
  applyTheme,
  getAccentThemeById,
  getInitialAccentTheme,
  getInitialTheme,
  type AccentThemeId,
  type ThemeMode,
} from './lib/theme.ts';
import { t } from './lib/i18n.ts';
import {
  decryptDirectMessage,
  encryptDirectMessage,
  ensureLocalIdentityKeyPair,
  formatDisappearingTtl,
  type LocalIdentityKeyPair,
} from './lib/e2ee.ts';
import type {
  AdminSafetyReportDTO,
  CallKind,
  CallSessionDTO,
  CallTransportConfigDTO,
  ChannelSummaryDTO,
  CommunitySummaryDTO,
  ConversationSummaryDTO,
  DeviceKeyBundleDTO,
  IceServerConfigDTO,
  MessageDTO,
  PollDTO,
  PublicAppConfigDTO,
  StatusAuthorGroupDTO,
  StatusStoryDTO,
  UserProfile,
} from './shared/types.ts';
import { AuthGate } from './components/AuthGate.tsx';
import { Avatar } from './components/Avatar.tsx';
import { InboxPane } from './components/InboxPane.tsx';
import { ChatThread, type RichMessagePayload } from './components/ChatThread.tsx';
import { NewChatModal } from './components/NewChatModal.tsx';
import { ForwardModal } from './components/ForwardModal.tsx';
import {
  CommunitiesModal,
  CreateGroupModal,
  JoinInviteModal,
} from './components/GroupModals.tsx';
import { ActiveCallStudio, IncomingCallModal } from './components/CallOverlay.tsx';
import {
  AppLockScreen,
  ReportContactModal,
  SafetyNumberModal,
} from './components/SecurityOverlays.tsx';
import { OfflineIndicator } from './components/PWAInstallButton.tsx';
import { DEFAULT_WALLPAPER_ID, getWallpaperById } from './lib/wallpapers.ts';
import {
  buildConversationTranscript,
  downloadTranscriptFile,
  type TranscriptExportFormat,
} from './lib/transcriptExport.ts';
import type { SettingsSection } from './components/SettingsView.tsx';

// Code-split secondary views and drawers for faster initial load on mobile & web
const ContactDrawer = lazy(() =>
  import('./components/ContactDrawer.tsx').then((m) => ({ default: m.ContactDrawer })),
);
const CallsView = lazy(() =>
  import('./components/CallsView.tsx').then((m) => ({ default: m.CallsView })),
);
const UpdatesView = lazy(() =>
  import('./components/UpdatesView.tsx').then((m) => ({ default: m.UpdatesView })),
);
const SettingsView = lazy(() =>
  import('./components/SettingsView.tsx').then((m) => ({ default: m.SettingsView })),
);
const WallpaperPickerModal = lazy(() =>
  import('./components/WallpaperPicker.tsx').then((m) => ({ default: m.WallpaperPickerModal })),
);
const AdminDashboard = lazy(() =>
  import('./components/AdminDashboard.tsx').then((m) => ({ default: m.AdminDashboard })),
);

function TabLoadingFallback() {
  return (
    <div className="flex-1 h-full flex items-center justify-center bg-[#F8FAFC] dark:bg-[#090E1A]">
      <div className="w-7 h-7 rounded-full border-2 border-indigo-600/25 border-t-indigo-600 dark:border-indigo-400/25 dark:border-t-indigo-400 animate-spin" />
    </div>
  );
}

type NavTab = 'chats' | 'status' | 'calls' | 'settings' | 'admin';

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => getInitialTheme());
  const [accentTheme, setAccentTheme] = useState<AccentThemeId>(() => getInitialAccentTheme());
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [maintenanceNotice, setMaintenanceNotice] = useState<string>('');
  const [syncError, setSyncError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<NavTab>('chats');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('profile');
  const [wallpaperModalOpen, setWallpaperModalOpen] = useState(false);
  const [conversations, setConversations] = useState<ConversationSummaryDTO[]>([]);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [activeConvId, setActiveConvId] = useState<number | null>(null);

  const [messagesByConv, setMessagesByConv] = useState<Record<number, MessageDTO[]>>({});
  const [hasMoreByConv, setHasMoreByConv] = useState<Record<number, boolean>>({});
  const [loadingMessages, setLoadingMessages] = useState(false);

  const [socketConnected, setSocketConnected] = useState(false);
  const [queuedCount, setQueuedCount] = useState(() => loadOfflineQueue().length);
  const [typingByConv, setTypingByConv] = useState<Record<number, number[]>>({});
  const [localDrafts, setLocalDrafts] = useState<Record<number, string>>(() => loadLocalDrafts());

  const [infoDrawerOpen, setInfoDrawerOpen] = useState(false);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [createGroupCommunityId, setCreateGroupCommunityId] = useState<number | null>(null);
  const [joinInviteOpen, setJoinInviteOpen] = useState(false);
  const [initialInviteCode, setInitialInviteCode] = useState<string | undefined>(undefined);
  const [communitiesOpen, setCommunitiesOpen] = useState(false);
  const [communities, setCommunities] = useState<CommunitySummaryDTO[]>([]);
  const [forwardingMessage, setForwardingMessage] = useState<MessageDTO | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Phase 3 Voice & Video Calls state
  const [callHistory, setCallHistory] = useState<CallSessionDTO[]>([]);
  const [activeCalls, setActiveCalls] = useState<CallSessionDTO[]>([]);
  const [loadingCalls, setLoadingCalls] = useState(false);
  const [incomingCall, setIncomingCall] = useState<CallSessionDTO | null>(null);
  const [activeCallSession, setActiveCallSession] = useState<{
    call: CallSessionDTO;
    initialVideo: boolean;
    iceServers?: IceServerConfigDTO[] | null;
    callTransport?: CallTransportConfigDTO | null;
  } | null>(null);

  // Phase 5 24-Hour Status Stories & Broadcast Channels state
  const [myStories, setMyStories] = useState<StatusStoryDTO[]>([]);
  const [contactStatusGroups, setContactStatusGroups] = useState<StatusAuthorGroupDTO[]>([]);
  const [channels, setChannels] = useState<ChannelSummaryDTO[]>([]);
  const [loadingUpdates, setLoadingUpdates] = useState(false);

  // Phase 4 E2EE, App Lock, Safety Numbers & Safety Reports state
  const [localKeyPair, setLocalKeyPair] = useState<LocalIdentityKeyPair | null>(null);
  const [peerKeyBundles, setPeerKeyBundles] = useState<Record<number, DeviceKeyBundleDTO[]>>({});
  const [isAppLocked, setIsAppLocked] = useState(false);
  const [safetyModalOpen, setSafetyModalOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<{
    targetUserId: number | null;
    conversationId: number;
    contactName: string;
    messageId?: number | null;
    messagePreview?: string | null;
  } | null>(null);

  // Admin real-time platform governance, announcements & warnings state
  const [appConfig, setAppConfig] = useState<PublicAppConfigDTO | null>(null);
  const [openReportsCount, setOpenReportsCount] = useState(0);
  const [liveReportsVersion, setLiveReportsVersion] = useState(0);
  const [dismissedAnnouncementIds, setDismissedAnnouncementIds] = useState<number[]>([]);
  const [activeAdminWarning, setActiveAdminWarning] = useState<{
    message: string;
    warningCount: number;
  } | null>(null);

  const activeConvIdRef = useRef<number | null>(null);
  activeConvIdRef.current = activeConvId;

  const profileRef = useRef<UserProfile | null>(null);
  profileRef.current = profile;

  const conversationsRef = useRef<ConversationSummaryDTO[]>([]);
  conversationsRef.current = conversations;

  const messagesByConvRef = useRef<Record<number, MessageDTO[]>>({});
  messagesByConvRef.current = messagesByConv;

  const localKeyPairRef = useRef<LocalIdentityKeyPair | null>(null);
  localKeyPairRef.current = localKeyPair;

  const peerKeyBundlesRef = useRef<Record<number, DeviceKeyBundleDTO[]>>({});
  peerKeyBundlesRef.current = peerKeyBundles;

  const activeCallSessionRef = useRef<{
    call: CallSessionDTO;
    initialVideo: boolean;
    iceServers?: IceServerConfigDTO[] | null;
    callTransport?: CallTransportConfigDTO | null;
  } | null>(null);
  activeCallSessionRef.current = activeCallSession;

  const typingTimersRef = useRef<Record<string, number>>({});
  const draftSyncTimerRef = useRef<Record<number, number>>({});
  const draftAbortRef = useRef<Record<number, AbortController>>({});
  const draftSeqRef = useRef<Record<number, number>>({});
  const draftTouchedRef = useRef<Set<number>>(new Set());
  const fetchConvTimerRef = useRef<number | null>(null);
  const selfTypingTimerRef = useRef<number | null>(null);
  const selfTypingActiveRef = useRef<boolean>(false);

  const showToast = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => {
      setToast((prev) => (prev === text ? null : prev));
    }, 2800);
  }, []);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    applyAccentTheme(accentTheme);
  }, [accentTheme]);

  // Sync root height with visualViewport so mobile virtual keyboards keep header & composer pinned cleanly
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let rafId: number | null = null;
    const syncHeight = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        const h = window.visualViewport?.height ?? window.innerHeight;
        document.documentElement.style.setProperty('--app-height', `${Math.round(h)}px`);
      });
    };
    syncHeight();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncHeight);
    window.addEventListener('resize', syncHeight, { passive: true });
    window.addEventListener('orientationchange', syncHeight, { passive: true });
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      vv?.removeEventListener('resize', syncHeight);
      window.removeEventListener('resize', syncHeight);
      window.removeEventListener('orientationchange', syncHeight);
    };
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const handleSelectAccentTheme = useCallback(
    (nextAccent: AccentThemeId) => {
      setAccentTheme(nextAccent);
      showToast(`Accent theme set to ${getAccentThemeById(nextAccent).name}.`);
    },
    [showToast],
  );

  const handleOpenAppearanceSettings = useCallback(() => {
    setSettingsSection('appearance');
    setActiveTab('settings');
  }, []);

  const fetchConversations = useCallback(async () => {
    try {
      const res = await authFetch('/api/conversations');
      if (!res.ok) return;
      const data = await res.json();
      const items: ConversationSummaryDTO[] = data.conversations ?? [];
      setConversations(items);
      // Merge server drafts ONLY on conversations not locally edited/cleared in this session
      setLocalDrafts((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const c of items) {
          if (c.draftText && next[c.id] === undefined && !draftTouchedRef.current.has(c.id)) {
            next[c.id] = c.draftText;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    } catch {
      // Transient fetch failure handled gracefully
    }
  }, []);

  const scheduleFetchConversations = useCallback(() => {
    if (fetchConvTimerRef.current !== null) {
      window.clearTimeout(fetchConvTimerRef.current);
    }
    fetchConvTimerRef.current = window.setTimeout(() => {
      fetchConvTimerRef.current = null;
      fetchConversations();
    }, 180);
  }, [fetchConversations]);

  const fetchCommunities = useCallback(async () => {
    try {
      const res = await authFetch('/api/communities');
      if (!res.ok) return;
      const data = await res.json();
      setCommunities(data.communities ?? []);
    } catch {
      // Transient fetch failure handled gracefully
    }
  }, []);

  const fetchCallsData = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoadingCalls(true);
    try {
      const [historyRes, activeRes] = await Promise.all([
        authFetch('/api/calls/history?limit=60'),
        authFetch('/api/calls/active'),
      ]);
      if (historyRes.ok) {
        const data = await historyRes.json();
        setCallHistory(data.calls ?? []);
      }
      if (activeRes.ok) {
        const data = await activeRes.json();
        setActiveCalls(data.calls ?? []);
      }
    } catch {
      // Transient fetch failure handled gracefully
    } finally {
      if (showSpinner) setLoadingCalls(false);
    }
  }, []);

  const fetchStatusFeed = useCallback(async () => {
    try {
      const res = await authFetch('/api/status');
      if (!res.ok) return;
      const data = await res.json();
      setMyStories(data.myStories ?? []);
      setContactStatusGroups(data.contactGroups ?? []);
    } catch {
      // Transient fetch failure handled gracefully
    }
  }, []);

  const fetchChannels = useCallback(async () => {
    try {
      const res = await authFetch('/api/channels');
      if (!res.ok) return;
      const data = await res.json();
      setChannels(data.channels ?? []);
    } catch {
      // Transient fetch failure handled gracefully
    }
  }, []);

  const fetchUpdatesData = useCallback(
    async (showSpinner = false) => {
      if (showSpinner) setLoadingUpdates(true);
      try {
        await Promise.all([fetchStatusFeed(), fetchChannels()]);
      } finally {
        if (showSpinner) setLoadingUpdates(false);
      }
    },
    [fetchStatusFeed, fetchChannels],
  );

  const decryptSingleMessage = useCallback(async (msg: MessageDTO): Promise<MessageDTO> => {
    if (!msg.encrypted || !msg.ciphertext || msg.deletedForEveryoneAt) return msg;
    const kp = localKeyPairRef.current;
    if (!kp) return { ...msg, body: msg.body || 'Decrypting…' };
    const plain = await decryptDirectMessage({
      ciphertext: msg.ciphertext,
      conversationId: msg.conversationId,
      myPrivateJwk: kp.privateJwk,
      myPublicJwk: kp.publicJwk,
    });
    return {
      ...msg,
      body: plain ?? 'Encrypted on another device',
    };
  }, []);

  const fetchPeerKeyBundle = useCallback(async (targetUserId: number) => {
    try {
      const res = await authFetch(`/api/keys/user/${targetUserId}`);
      if (!res.ok) return;
      const data = await res.json();
      setPeerKeyBundles((prev) => ({ ...prev, [targetUserId]: data.bundles ?? [] }));
    } catch {
      // Ignore transient lookup failure
    }
  }, []);

  const fetchMessages = useCallback(
    async (convId: number, beforeId?: number) => {
      if (!beforeId) setLoadingMessages(true);
      try {
        const params = new URLSearchParams({ limit: '50' });
        if (beforeId) params.set('beforeId', String(beforeId));
        const res = await authFetch(`/api/conversations/${convId}/messages?${params.toString()}`);
        if (!res.ok) return;
        const data = await res.json();
        const rawIncoming: MessageDTO[] = data.messages ?? [];
        const incoming = await Promise.all(rawIncoming.map((m) => decryptSingleMessage(m)));
        setHasMoreByConv((prev) => ({ ...prev, [convId]: incoming.length >= 50 }));
        setMessagesByConv((prev) => {
          const existing = prev[convId] ?? [];
          if (beforeId) {
            const existingIds = new Set(existing.map((m) => m.id));
            const older = incoming.filter((m) => !existingIds.has(m.id));
            return { ...prev, [convId]: [...older, ...existing] };
          }
          // Preserve any locally queued/optimistic messages not yet confirmed
          const confirmedClientIds = new Set(incoming.map((m) => m.clientMsgId));
          const pendingOptimistic = existing.filter(
            (m) => m.id < 0 && !confirmedClientIds.has(m.clientMsgId),
          );
          return { ...prev, [convId]: [...incoming, ...pendingOptimistic] };
        });
      } finally {
        if (!beforeId) setLoadingMessages(false);
      }
    },
    [decryptSingleMessage],
  );

  const handleExportConversationTranscript = useCallback(
    async (conversationId: number, format: TranscriptExportFormat) => {
      const currentUser = profileRef.current;
      const conversation = conversationsRef.current.find((c) => c.id === conversationId);
      if (!currentUser || !conversation) {
        showToast('Conversation could not be found for export.');
        return;
      }

      // Fetch full paginated history from the server and decrypt E2EE messages locally;
      // fall back to in-memory decrypted history if offline.
      const collectedById = new Map<number, MessageDTO>();
      let fetchedAny = false;
      try {
        let beforeId: number | undefined;
        const maxPages = 50;
        for (let page = 0; page < maxPages; page += 1) {
          const params = new URLSearchParams({ limit: '100' });
          if (beforeId) params.set('beforeId', String(beforeId));
          const res = await authFetch(
            `/api/conversations/${conversationId}/messages?${params.toString()}`,
          );
          if (!res.ok) break;
          const data = await res.json();
          const rawBatch: MessageDTO[] = data.messages ?? [];
          fetchedAny = true;
          if (rawBatch.length === 0) break;

          const decryptedBatch = await Promise.all(rawBatch.map((m) => decryptSingleMessage(m)));
          for (const msg of decryptedBatch) {
            if (msg.id > 0) collectedById.set(msg.id, msg);
          }

          if (rawBatch.length < 100) break;
          const oldestId = rawBatch.reduce((minId, m) => (m.id < minId ? m.id : minId), rawBatch[0].id);
          if (beforeId !== undefined && oldestId >= beforeId) break;
          beforeId = oldestId;
        }
      } catch {
        // Offline or transient network error — fall back to cached messages below
      }

      const finalMessages = fetchedAny
        ? Array.from(collectedById.values())
        : (messagesByConvRef.current[conversationId] ?? []);

      const result = buildConversationTranscript(format, conversation, finalMessages, currentUser);
      downloadTranscriptFile(result);
      const formatLabel = format === 'json' ? 'JSON' : 'text';
      showToast(
        `Exported ${result.messageCount} ${result.messageCount === 1 ? 'message' : 'messages'} as ${formatLabel}.`,
      );
    },
    [decryptSingleMessage, showToast],
  );

  // Flush any offline-queued messages whenever Socket.IO connects
  const flushOfflineQueue = useCallback(() => {
    const socket = getPulseSocket();
    if (!socket?.connected) return;
    const queued = loadOfflineQueue();
    if (queued.length === 0) return;

    for (const item of queued) {
      socket.emit(
        'message:send',
        {
          clientMsgId: item.clientMsgId,
          conversationId: item.conversationId,
          type: item.type ?? 'text',
          body: item.body,
          metadata: item.metadata ?? null,
          mentions: item.mentions ?? [],
          uploadId: item.uploadId ?? null,
          replyToId: item.replyToId,
          forwardedFromId: item.forwardedFromId,
          isForwarded: item.isForwarded,
        },
        (ack?: { ok: boolean; message?: MessageDTO }) => {
          if (ack?.ok && ack.message) {
            const remaining = removeOfflineMessage(item.clientMsgId);
            setQueuedCount(remaining.length);
            const confirmed = ack.message;
            setMessagesByConv((prev) => {
              const list = prev[confirmed.conversationId] ?? [];
              const idx = list.findIndex(
                (m) => m.clientMsgId === confirmed.clientMsgId || m.id === confirmed.id,
              );
              if (idx >= 0) {
                const copy = [...list];
                copy[idx] = confirmed;
                return { ...prev, [confirmed.conversationId]: copy };
              }
              return { ...prev, [confirmed.conversationId]: [...list, confirmed] };
            });
          }
        },
      );
    }
  }, []);

  const loadSignedInWorkspace = useCallback(
    async (user: UserProfile, notice?: string, initialConfig?: PublicAppConfigDTO) => {
      setSyncError(null);
      setProfile(user);
      if (initialConfig) {
        setAppConfig(initialConfig);
        setMaintenanceNotice(initialConfig.maintenanceNotice || '');
      } else if (typeof notice === 'string') {
        setMaintenanceNotice(notice);
      }
      if (user.appLockEnabled && user.twoStepEnabled) {
        setIsAppLocked(true);
      }
      setLoadingConversations(true);
      try {
        const tasks: Array<Promise<unknown>> = [
          fetchConversations(),
          fetchCommunities(),
          fetchCallsData(true),
          fetchUpdatesData(true),
        ];
        if (!initialConfig) {
          tasks.push(
            fetch('/api/auth/public-config')
              .then((r) => (r.ok ? r.json() : null))
              .then((data) => {
                if (data?.appConfig) {
                  setAppConfig(data.appConfig);
                  setMaintenanceNotice(data.appConfig.maintenanceNotice || '');
                }
              })
              .catch(() => {}),
          );
        }
        if (user.role === 'admin') {
          tasks.push(
            authFetch('/api/admin/overview')
              .then((r) => (r.ok ? r.json() : null))
              .then((data) => {
                if (typeof data?.stats?.openReports === 'number') {
                  setOpenReportsCount(data.stats.openReports);
                }
              })
              .catch(() => {}),
          );
        }
        await Promise.all(tasks);
      } catch {
        setSyncError('Connection issue while loading your workspace.');
      } finally {
        setLoadingConversations(false);
      }
    },
    [fetchConversations, fetchCommunities, fetchCallsData, fetchUpdatesData],
  );

  // Restore server-backed Email OTP session on app boot
  useEffect(() => {
    let active = true;
    restoreSession()
      .then(async (session) => {
        if (!active) return;
        if (!session?.user) {
          setProfile(null);
          setAuthReady(true);
          return;
        }
        setAuthReady(true);
        await loadSignedInWorkspace(session.user, session.maintenanceNotice, session.appConfig);
      })
      .catch(() => {
        if (active) setAuthReady(true);
      });
    return () => {
      active = false;
    };
  }, [loadSignedInWorkspace]);

  // Phase 4: Initialize device ECDH P-256 identity keypair and publish public JWK
  useEffect(() => {
    if (!profile?.id) return;
    let active = true;
    ensureLocalIdentityKeyPair(profile.id)
      .then(async (kp) => {
        if (!active) return;
        setLocalKeyPair(kp);
        localKeyPairRef.current = kp;
        await authFetch('/api/keys/bundle', {
          method: 'PUT',
          body: JSON.stringify({
            deviceId: kp.deviceId,
            deviceLabel: 'Pulse Web',
            identityPublicKeyJwk: JSON.stringify(kp.publicJwk),
            fingerprint: kp.fingerprint,
          }),
        }).catch(() => {});
        // Decrypt any messages that arrived before keypair initialization completed
        if (activeConvIdRef.current) {
          fetchMessages(activeConvIdRef.current);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [profile?.id, fetchMessages]);

  // Phase 4: Inactivity auto-lock timer when App Lock is enabled
  useEffect(() => {
    if (!profile?.appLockEnabled || !profile?.twoStepEnabled || isAppLocked) return;
    const timeoutMs = Math.max(1, profile.appLockTimeoutMin ?? 5) * 60 * 1000;
    let timer = window.setTimeout(() => setIsAppLocked(true), timeoutMs);

    const resetTimer = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIsAppLocked(true), timeoutMs);
    };

    window.addEventListener('pointerdown', resetTimer, { passive: true });
    window.addEventListener('keydown', resetTimer, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointerdown', resetTimer);
      window.removeEventListener('keydown', resetTimer);
    };
  }, [profile?.appLockEnabled, profile?.twoStepEnabled, profile?.appLockTimeoutMin, isAppLocked]);

  // Handle ?invite=CODE and ?u=USERNAME QR deep links once signed in and onboarded
  useEffect(() => {
    if (!profile?.onboarded || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('invite');
    const targetUsername = params.get('u');

    if (code) {
      setInitialInviteCode(code);
      setJoinInviteOpen(true);
      params.delete('invite');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
      return;
    }

    if (targetUsername) {
      params.delete('u');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
      const cleaned = targetUsername.replace(/^@+/, '').toLowerCase();
      if (!cleaned || cleaned === profile.username?.toLowerCase()) return;

      authFetch(`/api/users/by-username/${encodeURIComponent(cleaned)}`)
        .then((res) => (res.ok ? res.json() : null))
        .then(async (data) => {
          if (data?.user?.id) {
            const dmRes = await authFetch('/api/conversations/dm', {
              method: 'POST',
              body: JSON.stringify({ targetUserId: data.user.id }),
            });
            if (dmRes.ok) {
              const dmData = await dmRes.json();
              await fetchConversations();
              setActiveTab('chats');
              setActiveConvId(dmData.conversationId);
              showToast(`Opened chat with @${cleaned}`);
            }
          } else {
            showToast(`No user found for @${cleaned}`);
          }
        })
        .catch(() => {});
      return;
    }

    const convParam = params.get('conv');
    if (convParam) {
      const convId = Number(convParam);
      params.delete('conv');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
      if (Number.isInteger(convId) && convId > 0) {
        setActiveTab('chats');
        setActiveConvId(convId);
      }
      return;
    }

    const callParam = params.get('call');
    if (callParam) {
      const callId = Number(callParam);
      params.delete('call');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
      if (Number.isInteger(callId) && callId > 0) {
        setActiveTab('calls');
        authFetch('/api/calls/active')
          .then((res) => (res.ok ? res.json() : null))
          .then((data: { calls?: CallSessionDTO[] } | null) => {
            const match = data?.calls?.find((c) => c.id === callId);
            if (match && !activeCallSessionRef.current) {
              setIncomingCall(match);
            }
          })
          .catch(() => {});
      }
    }
  }, [profile?.onboarded, profile?.username, fetchConversations, showToast]);

  // Silently keep push subscription registered when notification permission is already granted
  useEffect(() => {
    if (!profile?.onboarded) return;
    if (!isWebPushSupported() || Notification.permission !== 'granted') return;
    void subscribeToWebPush({ promptIfNeeded: false }).catch(() => {});
  }, [profile?.onboarded, profile?.id]);

  // Route clicks from background push notifications when Pulse is already open
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: string;
        conversationId?: number | null;
        callId?: number | null;
        action?: string;
      } | null;
      if (!data || data.type !== 'pulse:notification_click') return;

      if (data.callId && data.callId > 0) {
        setActiveTab('calls');
        authFetch('/api/calls/active')
          .then((res) => (res.ok ? res.json() : null))
          .then((json: { calls?: CallSessionDTO[] } | null) => {
            const match = json?.calls?.find((c) => c.id === data.callId);
            if (match && !activeCallSessionRef.current) {
              setIncomingCall(match);
            }
          })
          .catch(() => {});
        return;
      }

      if (data.conversationId && data.conversationId > 0) {
        setActiveTab('chats');
        setActiveConvId(data.conversationId);
        void fetchConversations();
      }
    };

    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onSwMessage);
    };
  }, [fetchConversations]);

  // Select first conversation automatically on wide desktop viewports
  useEffect(() => {
    if (
      activeConvId === null &&
      conversations.length > 0 &&
      typeof window !== 'undefined' &&
      window.innerWidth >= 1024
    ) {
      setActiveConvId(conversations[0].id);
    }
  }, [conversations, activeConvId]);

  // Socket.IO connection & real-time event bindings
  useEffect(() => {
    if (!profile?.onboarded) return;
    let mounted = true;
    let cleanupListeners: (() => void) | null = null;

    connectPulseSocket()
      .then((socket) => {
        if (!mounted) return;

        const onConnect = () => {
          setSocketConnected(true);
          flushOfflineQueue();
          void fetchCallsData(true);
          if (activeConvIdRef.current) {
            socket.emit('conversation:join', { conversationId: activeConvIdRef.current });
            socket.emit('message:read', { conversationId: activeConvIdRef.current });
          }
        };

        const onDisconnect = () => {
          setSocketConnected(false);
        };

        const onMessageNew = async (rawIncoming: MessageDTO) => {
          const incoming = await decryptSingleMessage(rawIncoming);
          setMessagesByConv((prev) => {
            const list = prev[incoming.conversationId] ?? [];
            const existingIdx = list.findIndex(
              (m) => m.id === incoming.id || m.clientMsgId === incoming.clientMsgId,
            );
            if (existingIdx >= 0) {
              const next = [...list];
              next[existingIdx] = incoming;
              return { ...prev, [incoming.conversationId]: next };
            }
            return { ...prev, [incoming.conversationId]: [...list, incoming] };
          });

          if (
            activeConvIdRef.current === incoming.conversationId &&
            incoming.senderId !== profileRef.current?.id
          ) {
            socket.emit('message:read', { conversationId: incoming.conversationId });
          }
          scheduleFetchConversations();
        };

        const onMessageUpdated = async (rawUpdated: MessageDTO) => {
          const updated = await decryptSingleMessage(rawUpdated);
          setMessagesByConv((prev) => {
            const list = prev[updated.conversationId];
            if (!list) return prev;
            return {
              ...prev,
              [updated.conversationId]: list.map((m) => (m.id === updated.id ? updated : m)),
            };
          });
          scheduleFetchConversations();
        };

        const onMessageDelivered = (payload: {
          conversationId: number;
          messageIds: number[];
        }) => {
          const idSet = new Set(payload.messageIds);
          setMessagesByConv((prev) => {
            const list = prev[payload.conversationId];
            if (!list) return prev;
            return {
              ...prev,
              [payload.conversationId]: list.map((m) =>
                idSet.has(m.id) && m.status === 'sent' ? { ...m, status: 'delivered' } : m,
              ),
            };
          });
          scheduleFetchConversations();
        };

        const onMessageRead = (payload: { conversationId: number; messageIds: number[] }) => {
          const idSet = new Set(payload.messageIds);
          setMessagesByConv((prev) => {
            const list = prev[payload.conversationId];
            if (!list) return prev;
            return {
              ...prev,
              [payload.conversationId]: list.map((m) =>
                idSet.has(m.id) ? { ...m, status: 'read' } : m,
              ),
            };
          });
          scheduleFetchConversations();
        };

        const onReactions = (payload: {
          conversationId: number;
          messageId: number;
          reactions: MessageDTO['reactions'];
        }) => {
          setMessagesByConv((prev) => {
            const list = prev[payload.conversationId];
            if (!list) return prev;
            return {
              ...prev,
              [payload.conversationId]: list.map((m) =>
                m.id === payload.messageId ? { ...m, reactions: payload.reactions } : m,
              ),
            };
          });
        };

        const onPins = (payload: { conversationId: number; pinnedMessages: MessageDTO[] }) => {
          const pinnedIds = new Set(payload.pinnedMessages.map((p) => p.id));
          setConversations((prev) =>
            prev.map((c) =>
              c.id === payload.conversationId
                ? { ...c, pinnedMessages: payload.pinnedMessages }
                : c,
            ),
          );
          setMessagesByConv((prev) => {
            const list = prev[payload.conversationId];
            if (!list) return prev;
            return {
              ...prev,
              [payload.conversationId]: list.map((m) => ({
                ...m,
                isPinned: pinnedIds.has(m.id),
              })),
            };
          });
        };

        const onTypingUpdate = (payload: {
          conversationId: number;
          userId: number;
          isTyping: boolean;
        }) => {
          const key = `${payload.conversationId}:${payload.userId}`;
          if (typingTimersRef.current[key]) {
            window.clearTimeout(typingTimersRef.current[key]);
          }

          setTypingByConv((prev) => {
            const current = new Set(prev[payload.conversationId] ?? []);
            if (payload.isTyping) {
              current.add(payload.userId);
            } else {
              current.delete(payload.userId);
            }
            return { ...prev, [payload.conversationId]: Array.from(current) };
          });

          if (payload.isTyping) {
            typingTimersRef.current[key] = window.setTimeout(() => {
              setTypingByConv((prev) => {
                const current = new Set(prev[payload.conversationId] ?? []);
                current.delete(payload.userId);
                return { ...prev, [payload.conversationId]: Array.from(current) };
              });
            }, 3500);
          }
        };

        const onPresence = (payload: { userId: number; online: boolean; lastSeenAt: string }) => {
          setConversations((prev) =>
            prev.map((conv) => {
              const updatedOther =
                conv.otherUser && conv.otherUser.id === payload.userId
                  ? {
                      ...conv.otherUser,
                      online: payload.online,
                      lastSeenAt: payload.lastSeenAt,
                    }
                  : conv.otherUser;
              const updatedMembers = conv.members.some((m) => m.userId === payload.userId)
                ? conv.members.map((m) =>
                    m.userId === payload.userId ? { ...m, online: payload.online } : m,
                  )
                : conv.members;
              return {
                ...conv,
                otherUser: updatedOther,
                members: updatedMembers,
              };
            }),
          );
        };

        const onPollUpdated = (payload: {
          conversationId: number;
          messageId: number;
          poll: PollDTO;
        }) => {
          setMessagesByConv((prev) => {
            const list = prev[payload.conversationId];
            if (!list) return prev;
            return {
              ...prev,
              [payload.conversationId]: list.map((m) =>
                m.id === payload.messageId ? { ...m, poll: payload.poll } : m,
              ),
            };
          });
        };

        const onCallIncoming = (call: CallSessionDTO) => {
          setActiveCalls((prev) => {
            const exists = prev.some((c) => c.id === call.id);
            return exists ? prev.map((c) => (c.id === call.id ? call : c)) : [call, ...prev];
          });
          if (!activeCallSessionRef.current) {
            setIncomingCall(call);
          }
        };

        const onCallUpdated = (call: CallSessionDTO) => {
          const isLive = call.status === 'ringing' || call.status === 'active';
          setActiveCalls((prev) => {
            if (!isLive) return prev.filter((c) => c.id !== call.id);
            const exists = prev.some((c) => c.id === call.id);
            return exists ? prev.map((c) => (c.id === call.id ? call : c)) : [call, ...prev];
          });
          setActiveCallSession((prev) =>
            prev && prev.call.id === call.id ? { ...prev, call } : prev,
          );
          setIncomingCall((prev) => (prev && prev.id === call.id ? call : prev));
        };

        const onCallEnded = (call: CallSessionDTO) => {
          setActiveCalls((prev) => prev.filter((c) => c.id !== call.id));
          setIncomingCall((prev) => (prev && prev.id === call.id ? null : prev));
          setActiveCallSession((prev) => {
            if (prev && prev.call.id === call.id) {
              showToast(
                call.status === 'declined'
                  ? 'Call declined.'
                  : call.status === 'missed'
                    ? 'No answer.'
                    : 'Call ended.',
              );
              return null;
            }
            return prev;
          });
          fetchCallsData();
          fetchConversations();
        };

        const onKeysUpdated = (payload: { userId?: number }) => {
          if (payload?.userId) {
            fetchPeerKeyBundle(payload.userId);
          }
        };

        const onSystemConfigUpdated = (cfg: PublicAppConfigDTO) => {
          if (!cfg) return;
          setAppConfig(cfg);
          setMaintenanceNotice(cfg.maintenanceNotice || '');
        };

        const onAdminReportNew = (report: AdminSafetyReportDTO) => {
          setOpenReportsCount((c) => c + 1);
          setLiveReportsVersion((v) => v + 1);
          showToast(
            `New safety report #${report.id} (${report.reason}) against ${report.targetName}.`,
          );
        };

        const onAdminReportsRefresh = () => {
          setLiveReportsVersion((v) => v + 1);
          if (profileRef.current?.role === 'admin') {
            authFetch('/api/admin/overview')
              .then((r) => (r.ok ? r.json() : null))
              .then((data) => {
                if (typeof data?.stats?.openReports === 'number') {
                  setOpenReportsCount(data.stats.openReports);
                }
              })
              .catch(() => {});
          }
        };

        const onAdminWarning = (payload: { message?: string; warningCount?: number }) => {
          if (payload?.message) {
            setActiveAdminWarning({
              message: payload.message,
              warningCount: payload.warningCount ?? 1,
            });
          }
        };

        const onProfileUpdated = (updated: Partial<UserProfile> & { id?: number }) => {
          if (!updated?.id) return;
          if (profileRef.current?.id === updated.id) {
            setProfile((prev) => (prev ? { ...prev, ...updated } : prev));
          }
        };

        const onUserVerified = (payload: { userId?: number; verified?: boolean }) => {
          const targetId = payload?.userId;
          if (typeof targetId !== 'number' || typeof payload.verified !== 'boolean') return;
          const nextVerified = payload.verified;

          setProfile((prev) =>
            prev && prev.id === targetId ? { ...prev, verified: nextVerified } : prev,
          );

          setConversations((prev) =>
            prev.map((c) => {
              const otherMatch = c.otherUser?.id === targetId;
              const memberMatch = c.members.some((m) => m.userId === targetId);
              if (!otherMatch && !memberMatch) return c;
              return {
                ...c,
                otherUser:
                  otherMatch && c.otherUser
                    ? { ...c.otherUser, verified: nextVerified }
                    : c.otherUser,
                members: memberMatch
                  ? c.members.map((m) =>
                      m.userId === targetId ? { ...m, verified: nextVerified } : m,
                    )
                  : c.members,
              };
            }),
          );

          setMessagesByConv((prev) => {
            let changed = false;
            const next: Record<number, MessageDTO[]> = {};
            for (const [cid, list] of Object.entries(prev)) {
              let listChanged = false;
              const updatedList = list.map((m) => {
                const senderMatch = m.senderId === targetId;
                const replyMatch = m.replyTo?.senderId === targetId;
                if (!senderMatch && !replyMatch) return m;
                listChanged = true;
                return {
                  ...m,
                  senderVerified: senderMatch ? nextVerified : m.senderVerified,
                  replyTo:
                    replyMatch && m.replyTo
                      ? { ...m.replyTo, senderVerified: nextVerified }
                      : m.replyTo,
                };
              });
              if (listChanged) changed = true;
              next[Number(cid)] = listChanged ? updatedList : list;
            }
            return changed ? next : prev;
          });

          const patchCall = (c: CallSessionDTO): CallSessionDTO => {
            const pMatch = c.participants.some((p) => p.userId === targetId);
            const initMatch = c.initiatorId === targetId;
            if (!pMatch && !initMatch) return c;
            return {
              ...c,
              initiatorVerified: initMatch ? nextVerified : c.initiatorVerified,
              conversationVerified:
                !c.isGroup && pMatch && targetId !== profileRef.current?.id
                  ? nextVerified
                  : c.conversationVerified,
              participants: pMatch
                ? c.participants.map((p) =>
                    p.userId === targetId ? { ...p, verified: nextVerified } : p,
                  )
                : c.participants,
            };
          };

          setCallHistory((prev) => prev.map(patchCall));
          setActiveCalls((prev) => prev.map(patchCall));
          setActiveCallSession((prev) =>
            prev ? { ...prev, call: patchCall(prev.call) } : prev,
          );
          setIncomingCall((prev) => (prev ? patchCall(prev) : prev));

          setMyStories((prev) =>
            prev.map((s) =>
              s.userId === targetId ? { ...s, authorVerified: nextVerified } : s,
            ),
          );

          setContactStatusGroups((prev) =>
            prev.map((g) =>
              g.userId === targetId
                ? {
                    ...g,
                    verified: nextVerified,
                    stories: g.stories.map((s) => ({ ...s, authorVerified: nextVerified })),
                  }
                : g,
            ),
          );
        };

        const onMessageDeletedByAdmin = (payload: {
          conversationId?: number;
          messageId?: number;
          deletedForEveryoneAt?: string;
        }) => {
          if (!payload?.conversationId || !payload?.messageId) return;
          setMessagesByConv((prev) => {
            const list = prev[payload.conversationId!];
            if (!list) return prev;
            return {
              ...prev,
              [payload.conversationId!]: list.map((m) =>
                m.id === payload.messageId
                  ? {
                      ...m,
                      body: '',
                      deletedForEveryoneAt: payload.deletedForEveryoneAt ?? new Date().toISOString(),
                    }
                  : m,
              ),
            };
          });
        };

        socket.on('connect', onConnect);
        socket.on('disconnect', onDisconnect);
        socket.on('message:new', onMessageNew);
        socket.on('message:updated', onMessageUpdated);
        socket.on('message:deleted', onMessageDeletedByAdmin);
        socket.on('message:delivered', onMessageDelivered);
        socket.on('message:read', onMessageRead);
        socket.on('message:reactions', onReactions);
        socket.on('conversation:pins', onPins);
        socket.on('typing:update', onTypingUpdate);
        socket.on('presence:update', onPresence);
        socket.on('poll:updated', onPollUpdated);
        socket.on('conversations:refresh', scheduleFetchConversations);
        socket.on('call:incoming', onCallIncoming);
        socket.on('call:updated', onCallUpdated);
        socket.on('call:ended', onCallEnded);
        socket.on('status:updated', fetchStatusFeed);
        socket.on('status:viewed', fetchStatusFeed);
        socket.on('channels:refresh', fetchChannels);
        socket.on('keys:updated', onKeysUpdated);
        socket.on('system:config_updated', onSystemConfigUpdated);
        socket.on('admin:report_new', onAdminReportNew);
        socket.on('admin:reports_refresh', onAdminReportsRefresh);
        socket.on('admin:warning', onAdminWarning);
        socket.on('profile:updated', onProfileUpdated);
        socket.on('user:verified', onUserVerified);

        cleanupListeners = () => {
          socket.off('connect', onConnect);
          socket.off('disconnect', onDisconnect);
          socket.off('message:new', onMessageNew);
          socket.off('message:updated', onMessageUpdated);
          socket.off('message:deleted', onMessageDeletedByAdmin);
          socket.off('message:delivered', onMessageDelivered);
          socket.off('message:read', onMessageRead);
          socket.off('message:reactions', onReactions);
          socket.off('conversation:pins', onPins);
          socket.off('typing:update', onTypingUpdate);
          socket.off('presence:update', onPresence);
          socket.off('poll:updated', onPollUpdated);
          socket.off('conversations:refresh', scheduleFetchConversations);
          socket.off('call:incoming', onCallIncoming);
          socket.off('call:updated', onCallUpdated);
          socket.off('call:ended', onCallEnded);
          socket.off('status:updated', fetchStatusFeed);
          socket.off('status:viewed', fetchStatusFeed);
          socket.off('channels:refresh', fetchChannels);
          socket.off('keys:updated', onKeysUpdated);
          socket.off('system:config_updated', onSystemConfigUpdated);
          socket.off('admin:report_new', onAdminReportNew);
          socket.off('admin:reports_refresh', onAdminReportsRefresh);
          socket.off('admin:warning', onAdminWarning);
          socket.off('profile:updated', onProfileUpdated);
          socket.off('user:verified', onUserVerified);
        };

        if (socket.connected) onConnect();
      })
      .catch(() => {
        setSocketConnected(false);
      });

    return () => {
      mounted = false;
      cleanupListeners?.();
    };
  }, [
    profile?.onboarded,
    fetchConversations,
    scheduleFetchConversations,
    fetchCallsData,
    fetchStatusFeed,
    fetchChannels,
    fetchPeerKeyBundle,
    decryptSingleMessage,
    flushOfflineQueue,
    showToast,
  ]);

  // Load messages, fetch peer E2EE keys, and mark read whenever active conversation changes
  useEffect(() => {
    if (!activeConvId || !profile?.onboarded) return;
    fetchMessages(activeConvId);
    const activeConv = conversationsRef.current.find((c) => c.id === activeConvId);
    if (activeConv?.type === 'dm' && activeConv.otherUser?.id) {
      fetchPeerKeyBundle(activeConv.otherUser.id);
    }
    const socket = getPulseSocket();
    if (socket?.connected) {
      socket.emit('conversation:join', { conversationId: activeConvId });
      socket.emit('message:read', { conversationId: activeConvId });
    } else {
      authFetch(`/api/conversations/${activeConvId}/read`, { method: 'POST' }).catch(() => {});
    }
    setConversations((prev) =>
      prev.map((c) => (c.id === activeConvId ? { ...c, unreadCount: 0 } : c)),
    );
  }, [activeConvId, profile?.onboarded, fetchMessages, fetchPeerKeyBundle]);

  // Handlers
  function clearDraftImmediately(convId: number) {
    draftSeqRef.current[convId] = (draftSeqRef.current[convId] ?? 0) + 1;
    draftTouchedRef.current.add(convId);

    if (draftSyncTimerRef.current[convId]) {
      window.clearTimeout(draftSyncTimerRef.current[convId]);
      delete draftSyncTimerRef.current[convId];
    }
    if (draftAbortRef.current[convId]) {
      draftAbortRef.current[convId].abort();
      delete draftAbortRef.current[convId];
    }

    setLocalDrafts((prev) => (prev[convId] === '' ? prev : { ...prev, [convId]: '' }));
    saveLocalDraft(convId, '');
  }

  function handleDraftChange(convId: number, text: string) {
    const seq = (draftSeqRef.current[convId] ?? 0) + 1;
    draftSeqRef.current[convId] = seq;
    draftTouchedRef.current.add(convId);

    setLocalDrafts((prev) => ({ ...prev, [convId]: text }));
    saveLocalDraft(convId, text);

    if (draftSyncTimerRef.current[convId]) {
      window.clearTimeout(draftSyncTimerRef.current[convId]);
    }
    if (draftAbortRef.current[convId]) {
      draftAbortRef.current[convId].abort();
      delete draftAbortRef.current[convId];
    }

    draftSyncTimerRef.current[convId] = window.setTimeout(() => {
      delete draftSyncTimerRef.current[convId];
      if (draftSeqRef.current[convId] !== seq) return;
      const controller = new AbortController();
      draftAbortRef.current[convId] = controller;
      authFetch(`/api/conversations/${convId}/member`, {
        method: 'PATCH',
        body: JSON.stringify({ draftText: text }),
        signal: controller.signal,
      })
        .catch(() => {})
        .finally(() => {
          if (draftAbortRef.current[convId] === controller) {
            delete draftAbortRef.current[convId];
          }
        });
    }, 750);
  }

  function handleTypingActivity() {
    if (!activeConvId) return;
    const socket = getPulseSocket();
    if (!socket?.connected) return;

    if (!selfTypingActiveRef.current) {
      selfTypingActiveRef.current = true;
      socket.emit('typing:start', { conversationId: activeConvId });
    }
    if (selfTypingTimerRef.current) {
      window.clearTimeout(selfTypingTimerRef.current);
    }
    selfTypingTimerRef.current = window.setTimeout(() => {
      selfTypingActiveRef.current = false;
      socket.emit('typing:stop', { conversationId: activeConvId });
    }, 2000);
  }

  async function handleSendRichMessage(payload: RichMessagePayload) {
    if (!activeConvId || !profile) return;
    const convId = activeConvId;
    const activeConv = conversationsRef.current.find((c) => c.id === convId) ?? null;
    if (activeConv?.isBlockedByMe || activeConv?.isBlockedByOther) {
      showToast('Messaging is disabled while this contact is blocked.');
      return;
    }

    const clientMsgId = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    // Immediately clear draft & abort any pending draft sync so sent text NEVER bounces back into the composer
    if (payload.type === 'text' || payload.body.trim().length > 0) {
      clearDraftImmediately(convId);
    }

    if (selfTypingTimerRef.current) {
      window.clearTimeout(selfTypingTimerRef.current);
      selfTypingTimerRef.current = null;
    }
    if (selfTypingActiveRef.current) {
      selfTypingActiveRef.current = false;
      getPulseSocket()?.emit('typing:stop', { conversationId: convId });
    }

    // Phase 4: Transparent Web Crypto E2EE for 1:1 DMs and Saved Notes text messages
    let encrypted = false;
    let ciphertext: string | null = null;
    const myKeyPair = localKeyPairRef.current;
    if (payload.type === 'text' && myKeyPair && activeConv) {
      try {
        let peerPublicJwk: JsonWebKey | null = null;
        if (activeConv.type === 'self') {
          peerPublicJwk = myKeyPair.publicJwk;
        } else if (activeConv.type === 'dm' && activeConv.otherUser?.id) {
          const peerBundles = peerKeyBundlesRef.current[activeConv.otherUser.id];
          const primaryBundle = peerBundles?.[0];
          if (primaryBundle?.identityPublicKeyJwk) {
            peerPublicJwk = JSON.parse(primaryBundle.identityPublicKeyJwk) as JsonWebKey;
          }
        }
        if (peerPublicJwk) {
          ciphertext = await encryptDirectMessage({
            plaintext: payload.body,
            conversationId: convId,
            myPrivateJwk: myKeyPair.privateJwk,
            myPublicJwk: myKeyPair.publicJwk,
            peerPublicJwk,
          });
          encrypted = true;
        }
      } catch {
        encrypted = false;
        ciphertext = null;
      }
    }

    const socket = getPulseSocket();
    const isOnline = Boolean(socket?.connected);

    const optimistic: MessageDTO = {
      id: -Date.now(),
      clientMsgId,
      conversationId: convId,
      senderId: profile.id,
      senderName: profile.displayName,
      senderAvatarUrl: profile.avatarUrl,
      type: payload.type,
      body: payload.body,
      encrypted,
      ciphertext,
      expiresAt:
        activeConv && activeConv.disappearingTtlSec > 0
          ? new Date(Date.now() + activeConv.disappearingTtlSec * 1000).toISOString()
          : null,
      metadata: payload.metadata ?? null,
      mentions: payload.mentions ?? [],
      attachment: payload.attachment ?? null,
      poll: null,
      replyToId: payload.replyTo?.id ?? null,
      replyTo: payload.replyTo
        ? {
            id: payload.replyTo.id,
            senderId: payload.replyTo.senderId,
            senderName: payload.replyTo.senderName,
            type: payload.replyTo.type,
            body: payload.replyTo.body,
            deletedForEveryoneAt: payload.replyTo.deletedForEveryoneAt,
          }
        : null,
      forwardedFromId: null,
      isForwarded: false,
      editedAt: null,
      deletedForEveryoneAt: null,
      createdAt: nowIso,
      status: isOnline ? 'sending' : 'queued',
      reactions: [],
      isStarred: false,
      isPinned: false,
    };

    setMessagesByConv((prev) => ({
      ...prev,
      [convId]: [...(prev[convId] ?? []), optimistic],
    }));

    // Optimistically update inbox preview & clear server draft preview for instant responsiveness
    setConversations((prev) =>
      prev.map((c) =>
        c.id === convId
          ? {
              ...c,
              draftText: '',
              lastMessageAt: nowIso,
              lastMessage: {
                id: optimistic.id,
                senderId: profile.id,
                senderName: profile.displayName,
                type: optimistic.type,
                body: optimistic.body,
                encrypted: optimistic.encrypted,
                createdAt: nowIso,
                status: optimistic.status,
                deletedForEveryoneAt: null,
              },
            }
          : c,
      ),
    );

    if (!isOnline || !socket) {
      const nextQueue = enqueueOfflineMessage({
        clientMsgId,
        conversationId: convId,
        type: payload.type,
        body: payload.body,
        metadata: payload.metadata ?? null,
        mentions: payload.mentions ?? [],
        uploadId: payload.uploadId ?? null,
        replyToId: payload.replyTo?.id ?? null,
        forwardedFromId: null,
        isForwarded: false,
        createdAt: nowIso,
      });
      setQueuedCount(nextQueue.length);
      return;
    }

    socket.emit(
      'message:send',
      {
        clientMsgId,
        conversationId: convId,
        type: payload.type,
        body: encrypted ? '' : payload.body,
        encrypted,
        ciphertext,
        metadata: payload.metadata ?? null,
        mentions: payload.mentions ?? [],
        uploadId: payload.uploadId ?? null,
        replyToId: payload.replyTo?.id ?? null,
      },
      async (ack?: { ok: boolean; message?: MessageDTO; error?: string }) => {
        if (ack?.ok && ack.message) {
          const confirmed = await decryptSingleMessage(ack.message);
          setMessagesByConv((prev) => {
            const list = prev[convId] ?? [];
            const idx = list.findIndex(
              (m) => m.clientMsgId === confirmed.clientMsgId || m.id === confirmed.id,
            );
            if (idx >= 0) {
              const copy = [...list];
              copy[idx] = confirmed;
              return { ...prev, [convId]: copy };
            }
            return { ...prev, [convId]: [...list, confirmed] };
          });
          scheduleFetchConversations();
        } else {
          if (ack?.error && (ack.error.includes('blocked') || ack.error.includes('cannot send'))) {
            setMessagesByConv((prev) => ({
              ...prev,
              [convId]: (prev[convId] ?? []).filter((m) => m.clientMsgId !== clientMsgId),
            }));
            showToast(ack.error);
            return;
          }
          const nextQueue = enqueueOfflineMessage({
            clientMsgId,
            conversationId: convId,
            type: payload.type,
            body: payload.body,
            metadata: payload.metadata ?? null,
            mentions: payload.mentions ?? [],
            uploadId: payload.uploadId ?? null,
            replyToId: payload.replyTo?.id ?? null,
            forwardedFromId: null,
            isForwarded: false,
            createdAt: nowIso,
          });
          setQueuedCount(nextQueue.length);
          showToast(ack?.error ?? 'Message queued — will retry automatically.');
        }
      },
    );
  }

  function handleSendMessage(body: string, replyTo: MessageDTO | null, mentions?: string[]) {
    handleSendRichMessage({
      type: 'text',
      body,
      replyTo,
      mentions: mentions ?? [],
    });
  }

  async function handleCreatePoll(payload: {
    question: string;
    options: string[];
    allowMultiple: boolean;
  }) {
    if (!activeConvId) return;
    const res = await authFetch(`/api/conversations/${activeConvId}/polls`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json();
      const msg: MessageDTO = data.message;
      setMessagesByConv((prev) => {
        const list = prev[msg.conversationId] ?? [];
        if (list.some((m) => m.id === msg.id)) return prev;
        return { ...prev, [msg.conversationId]: [...list, msg] };
      });
      fetchConversations();
    } else {
      showToast('Could not create poll.');
    }
  }

  async function handleVotePoll(pollId: number, optionId: number) {
    const res = await authFetch(`/api/polls/${pollId}/vote`, {
      method: 'POST',
      body: JSON.stringify({ optionId }),
    });
    if (res.ok) {
      const data = await res.json();
      setMessagesByConv((prev) => {
        const list = prev[data.conversationId];
        if (!list) return prev;
        return {
          ...prev,
          [data.conversationId]: list.map((m) =>
            m.id === data.messageId ? { ...m, poll: data.poll } : m,
          ),
        };
      });
    }
  }

  async function handleEditMessage(messageId: number, newBody: string) {
    const res = await authFetch(`/api/messages/${messageId}`, {
      method: 'PATCH',
      body: JSON.stringify({ body: newBody }),
    });
    if (res.ok) {
      const data = await res.json();
      const updated: MessageDTO = data.message;
      setMessagesByConv((prev) => ({
        ...prev,
        [updated.conversationId]: (prev[updated.conversationId] ?? []).map((m) =>
          m.id === updated.id ? updated : m,
        ),
      }));
    } else {
      showToast('Could not edit that message.');
    }
  }

  async function handleDeleteForMe(msg: MessageDTO) {
    const res = await authFetch(`/api/messages/${msg.id}?scope=me`, { method: 'DELETE' });
    if (res.ok) {
      setMessagesByConv((prev) => ({
        ...prev,
        [msg.conversationId]: (prev[msg.conversationId] ?? []).filter((m) => m.id !== msg.id),
      }));
      fetchConversations();
    }
  }

  async function handleDeleteForEveryone(msg: MessageDTO) {
    const res = await authFetch(`/api/messages/${msg.id}?scope=everyone`, { method: 'DELETE' });
    if (res.ok) {
      const data = await res.json();
      const updated: MessageDTO = data.message;
      setMessagesByConv((prev) => ({
        ...prev,
        [msg.conversationId]: (prev[msg.conversationId] ?? []).map((m) =>
          m.id === updated.id ? updated : m,
        ),
      }));
      fetchConversations();
    }
  }

  async function handleConfirmForward(targetConversationId: number, msg: MessageDTO) {
    const clientMsgId = crypto.randomUUID();
    const res = await authFetch(`/api/conversations/${targetConversationId}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        clientMsgId,
        type: msg.type === 'poll' || msg.type === 'system' ? 'text' : msg.type,
        body: msg.body,
        metadata: msg.metadata ?? null,
        forwardedFromId: msg.id,
        isForwarded: true,
      }),
    });
    if (res.ok) {
      showToast('Message forwarded.');
      setActiveConvId(targetConversationId);
      fetchConversations();
    }
  }

  async function handleToggleReaction(msgId: number, emoji: string) {
    const res = await authFetch(`/api/messages/${msgId}/react`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    });
    if (res.ok && activeConvId) {
      const data = await res.json();
      setMessagesByConv((prev) => ({
        ...prev,
        [activeConvId]: (prev[activeConvId] ?? []).map((m) =>
          m.id === msgId ? { ...m, reactions: data.reactions } : m,
        ),
      }));
    }
  }

  async function handleToggleStar(msgId: number) {
    const res = await authFetch(`/api/messages/${msgId}/star`, { method: 'POST' });
    if (res.ok && activeConvId) {
      const data = await res.json();
      setMessagesByConv((prev) => ({
        ...prev,
        [activeConvId]: (prev[activeConvId] ?? []).map((m) =>
          m.id === msgId ? { ...m, isStarred: data.isStarred } : m,
        ),
      }));
      showToast(data.isStarred ? 'Message starred.' : 'Removed from starred.');
    }
  }

  async function handleTogglePinMessage(msgId: number) {
    if (!activeConvId) return;
    const res = await authFetch(`/api/messages/${msgId}/pin`, {
      method: 'POST',
      body: JSON.stringify({ conversationId: activeConvId }),
    });
    if (res.ok) {
      const data = await res.json();
      const pinnedIds = new Set<number>(
        (data.pinnedMessages as MessageDTO[]).map((m) => m.id),
      );
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConvId ? { ...c, pinnedMessages: data.pinnedMessages } : c,
        ),
      );
      setMessagesByConv((prev) => ({
        ...prev,
        [activeConvId]: (prev[activeConvId] ?? []).map((m) => ({
          ...m,
          isPinned: pinnedIds.has(m.id),
        })),
      }));
    }
  }

  async function handleTogglePinConversation(convId: number, currentlyPinned: boolean) {
    const res = await authFetch(`/api/conversations/${convId}/member`, {
      method: 'PATCH',
      body: JSON.stringify({ pinned: !currentlyPinned }),
    });
    if (res.ok) {
      fetchConversations();
    }
  }

  async function handleToggleMuteConversation(convId: number, currentlyMuted: boolean) {
    const mutedUntil = currentlyMuted
      ? null
      : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const res = await authFetch(`/api/conversations/${convId}/member`, {
      method: 'PATCH',
      body: JSON.stringify({ mutedUntil }),
    });
    if (res.ok) {
      fetchConversations();
      showToast(currentlyMuted ? 'Notifications unmuted.' : 'Muted for 7 days.');
    }
  }

  async function handleStartDmChat(targetUserId: number) {
    const res = await authFetch('/api/conversations/dm', {
      method: 'POST',
      body: JSON.stringify({ targetUserId }),
    });
    if (res.ok) {
      const data = await res.json();
      await fetchConversations();
      setActiveTab('chats');
      setActiveConvId(data.conversationId);
    }
  }

  async function handleStartCall(conversationId: number, kind: CallKind) {
    if (activeCallSessionRef.current) {
      showToast('End your current call before starting a new one.');
      return;
    }
    try {
      const res = await authFetch('/api/calls/start', {
        method: 'POST',
        body: JSON.stringify({ conversationId, kind }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error ?? 'Could not start call.');
        return;
      }
      const started: CallSessionDTO = data.call;
      setIncomingCall(null);
      setActiveCallSession({
        call: started,
        initialVideo: kind === 'video',
        iceServers: Array.isArray(data.iceServers) ? data.iceServers : null,
        callTransport: data.callTransport ?? null,
      });
      fetchCallsData();
    } catch {
      showToast('Network error starting call.');
    }
  }

  async function handleJoinCall(call: CallSessionDTO, withVideo?: boolean) {
    if (activeCallSessionRef.current && activeCallSessionRef.current.call.id !== call.id) {
      showToast('End your current call before joining another.');
      return;
    }
    const wantVideo = withVideo ?? call.kind === 'video';
    try {
      const res = await authFetch(`/api/calls/${call.id}/join`, {
        method: 'POST',
        body: JSON.stringify({ videoEnabled: wantVideo }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error ?? 'Could not join call.');
        setIncomingCall(null);
        fetchCallsData();
        return;
      }
      setIncomingCall(null);
      setActiveCallSession({
        call: data.call,
        initialVideo: wantVideo,
        iceServers: Array.isArray(data.iceServers) ? data.iceServers : null,
        callTransport: data.callTransport ?? null,
      });
      fetchCallsData();
    } catch {
      showToast('Network error joining call.');
    }
  }

  async function handleDeclineCall(call: CallSessionDTO) {
    setIncomingCall((prev) => (prev && prev.id === call.id ? null : prev));
    try {
      await authFetch(`/api/calls/${call.id}/decline`, { method: 'POST' });
      fetchCallsData();
    } catch {
      // Ignore transient failure
    }
  }

  async function handleEndActiveCall() {
    const current = activeCallSessionRef.current;
    if (!current) return;
    setActiveCallSession(null);
    try {
      await authFetch(`/api/calls/${current.call.id}/end`, { method: 'POST' });
      fetchCallsData();
      fetchConversations();
    } catch {
      // Ignore transient failure
    }
  }

  async function handleChangeDisappearingTtl(conversationId: number, ttlSec: number) {
    const res = await authFetch(`/api/conversations/${conversationId}/disappearing`, {
      method: 'PATCH',
      body: JSON.stringify({ ttlSec }),
    });
    if (res.ok) {
      await fetchConversations();
      showToast(
        ttlSec === 0
          ? 'Disappearing messages turned off.'
          : `Disappearing messages set to ${formatDisappearingTtl(ttlSec)}.`,
      );
    } else {
      const data = await res.json().catch(() => ({}));
      showToast(data.error ?? 'Could not update disappearing timer.');
    }
  }

  async function handleSetThreadWallpaper(conversationId: number, wallpaperId: string | null) {
    setConversations((prev) =>
      prev.map((c) => (c.id === conversationId ? { ...c, chatWallpaper: wallpaperId } : c)),
    );
    try {
      const res = await authFetch(`/api/conversations/${conversationId}/member`, {
        method: 'PATCH',
        body: JSON.stringify({ chatWallpaper: wallpaperId }),
      });
      if (res.ok) {
        showToast(
          wallpaperId
            ? `Wallpaper set to ${getWallpaperById(wallpaperId).name}.`
            : 'Chat wallpaper reset to default.',
        );
      } else {
        await fetchConversations();
        showToast('Could not save chat wallpaper.');
      }
    } catch {
      await fetchConversations();
      showToast('Network error saving chat wallpaper.');
    }
  }

  async function handleSetDefaultWallpaper(wallpaperId: string) {
    setProfile((prev) => (prev ? { ...prev, chatWallpaper: wallpaperId } : prev));
    try {
      const res = await authFetch('/api/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ chatWallpaper: wallpaperId }),
      });
      if (res.ok) {
        const data = await res.json();
        setProfile(data.user);
        showToast(`Default wallpaper set to ${getWallpaperById(wallpaperId).name}.`);
      } else {
        showToast('Could not update default wallpaper.');
      }
    } catch {
      showToast('Network error updating default wallpaper.');
    }
  }

  async function handleToggleBlockUser(targetUserId: number, currentlyBlocked: boolean) {
    const res = await authFetch(`/api/safety/blocks/${targetUserId}`, {
      method: currentlyBlocked ? 'DELETE' : 'POST',
    });
    if (res.ok) {
      await fetchConversations();
      showToast(currentlyBlocked ? 'Contact unblocked.' : 'Contact blocked.');
    } else {
      const data = await res.json().catch(() => ({}));
      showToast(data.error ?? 'Could not update block status.');
    }
  }

  async function handleSignOut() {
    for (const timer of Object.values(draftSyncTimerRef.current)) {
      window.clearTimeout(timer);
    }
    draftSyncTimerRef.current = {};
    for (const ctrl of Object.values(draftAbortRef.current)) {
      ctrl.abort();
    }
    draftAbortRef.current = {};
    draftTouchedRef.current.clear();
    if (fetchConvTimerRef.current !== null) {
      window.clearTimeout(fetchConvTimerRef.current);
      fetchConvTimerRef.current = null;
    }
    setIsAppLocked(false);
    disconnectPulseSocket();
    await logOut();
    setProfile(null);
    setConversations([]);
    setMessagesByConv({});
    setActiveConvId(null);
    setCallHistory([]);
    setActiveCalls([]);
    setIncomingCall(null);
    setActiveCallSession(null);
    setMyStories([]);
    setContactStatusGroups([]);
    setChannels([]);
    setLocalKeyPair(null);
    setPeerKeyBundles({});
    setSocketConnected(false);
    setActiveTab('chats');
  }

  const handleSelectConversation = useCallback((id: number) => {
    setActiveConvId(id);
    setInfoDrawerOpen(false);
  }, []);

  const handleOpenNewChat = useCallback(() => setNewChatOpen(true), []);
  const handleOpenNewGroup = useCallback(() => {
    setCreateGroupCommunityId(null);
    setCreateGroupOpen(true);
  }, []);
  const handleOpenCommunities = useCallback(() => {
    fetchCommunities();
    setCommunitiesOpen(true);
  }, [fetchCommunities]);
  const handleOpenJoinInvite = useCallback(() => {
    setInitialInviteCode(undefined);
    setJoinInviteOpen(true);
  }, []);

  // Loading gate
  if (!authReady) {
    return (
      <div className="h-[var(--app-height)] bg-[#F8FAFC] dark:bg-[#090E1A] flex items-center justify-center">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white font-display font-bold flex items-center justify-center">
            P
          </div>
          <span className="font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC]">
            Loading Pulse…
          </span>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <AuthGate
        mode="signin"
        userProfile={null}
        theme={theme}
        onToggleTheme={toggleTheme}
        onAuthenticated={(user) => {
          setAuthReady(true);
          loadSignedInWorkspace(user);
        }}
        onOnboardingComplete={setProfile}
      />
    );
  }

  if (!profile.onboarded) {
    return (
      <AuthGate
        mode="onboarding"
        userProfile={profile}
        theme={theme}
        onToggleTheme={toggleTheme}
        onAuthenticated={(user) => loadSignedInWorkspace(user)}
        onOnboardingComplete={(updated) => {
          setProfile(updated);
          fetchConversations();
        }}
      />
    );
  }

  const activeConversation = conversations.find((c) => c.id === activeConvId) ?? null;
  const activeMessages = activeConvId ? (messagesByConv[activeConvId] ?? []) : [];
  const activeTypingUsers = activeConvId !== null ? (typingByConv[activeConvId] ?? []) : [];
  const unreadTotal = conversations.reduce((sum, c) => sum + c.unreadCount, 0);
  const unseenStatusTotal = contactStatusGroups.reduce((sum, g) => sum + g.unseenCount, 0);

  const activePeerBundle =
    activeConversation?.type === 'dm' && activeConversation.otherUser?.id
      ? (peerKeyBundles[activeConversation.otherUser.id]?.[0] ?? null)
      : null;
  let activePeerPublicJwk: JsonWebKey | null = null;
  if (activePeerBundle?.identityPublicKeyJwk) {
    try {
      activePeerPublicJwk = JSON.parse(activePeerBundle.identityPublicKeyJwk) as JsonWebKey;
    } catch {
      activePeerPublicJwk = null;
    }
  }
  const activeConvE2eeReady = Boolean(
    localKeyPair &&
      (activeConversation?.type === 'self' ||
        (activeConversation?.type === 'dm' && activePeerPublicJwk)),
  );

  const mobileShowingThread = activeTab === 'chats' && activeConvId !== null;

  return (
    <div className="h-[var(--app-height)] w-full overflow-hidden bg-[#F8FAFC] dark:bg-[#090E1A] text-[#0F172A] dark:text-[#F8FAFC] flex flex-col lg:flex-row">
      {/* Desktop Left Navigation Rail */}
      <nav
        aria-label="Primary navigation"
        className="hidden lg:flex w-[70px] shrink-0 h-full bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800 flex-col items-center justify-between py-4"
      >
        <div className="flex flex-col items-center gap-4">
          <button
            type="button"
            onClick={() => setActiveTab('chats')}
            className="w-10 h-10 rounded-xl bg-indigo-600 dark:bg-indigo-500 text-white font-display font-bold text-lg flex items-center justify-center cursor-pointer"
            title="Pulse"
          >
            P
          </button>

          <div className="mt-2 flex flex-col items-center gap-1.5">
            {(
              [
                { id: 'chats', label: t(profile.locale, 'nav.chats'), icon: MessageSquare, badge: unreadTotal },
                { id: 'status', label: t(profile.locale, 'nav.updates'), icon: CircleDashed, badge: unseenStatusTotal },
                { id: 'calls', label: t(profile.locale, 'nav.calls'), icon: Phone, badge: activeCalls.length },
                { id: 'settings', label: t(profile.locale, 'nav.settings'), icon: Settings, badge: 0 },
                ...(profile.role === 'admin'
                  ? [{ id: 'admin' as const, label: 'Admin', icon: Shield, badge: openReportsCount }]
                  : []),
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  title={item.label}
                  aria-label={item.label}
                  className={`relative w-11 h-11 rounded-xl flex items-center justify-center transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  {item.badge > 0 && (
                    <span
                      className={`absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full text-white text-[10px] font-mono tabular-nums flex items-center justify-center ${
                        item.id === 'admin' ? 'bg-rose-600' : 'bg-indigo-600'
                      }`}
                    >
                      {item.badge > 9 ? '9+' : item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label="Toggle theme"
            className="w-10 h-10 rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            title={profile.displayName}
            className="rounded-full cursor-pointer"
          >
            <Avatar name={profile.displayName} src={profile.avatarUrl} size="sm" />
          </button>
        </div>
      </nav>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        {maintenanceNotice && (
          <div className="shrink-0 bg-amber-50 dark:bg-amber-500/10 border-b border-amber-200 dark:border-amber-500/25 px-4 py-1.5 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{maintenanceNotice}</span>
          </div>
        )}
        {/* System Broadcast Announcements */}
        {(appConfig?.announcements ?? [])
          .filter(
            (a) =>
              a.active &&
              !dismissedAnnouncementIds.includes(a.id) &&
              a.targetPlatform !== 'android',
          )
          .slice(0, 2)
          .map((ann) => (
            <div
              key={ann.id}
              className={`shrink-0 border-b px-4 py-2 text-xs flex items-center justify-between gap-3 ${
                ann.level === 'critical'
                  ? 'bg-rose-600 text-white border-rose-700'
                  : ann.level === 'warning'
                    ? 'bg-amber-50 dark:bg-amber-500/15 text-amber-900 dark:text-amber-200 border-amber-200 dark:border-amber-500/30'
                    : 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-900 dark:text-indigo-200 border-indigo-200 dark:border-indigo-500/30'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Megaphone className="w-3.5 h-3.5 shrink-0" />
                <span className="font-semibold shrink-0">{ann.title}:</span>
                <span className="truncate">{ann.body}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setDismissedAnnouncementIds((prev) => [...prev, ann.id])}
                  aria-label="Dismiss announcement"
                  className="p-1 rounded-lg hover:bg-black/10 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        <div className="flex-1 min-w-0 min-h-0 flex overflow-hidden">
        {syncError && (
          <div className="fixed top-4 right-4 z-50 px-4 py-2.5 rounded-xl bg-rose-600 text-white text-xs shadow-lg">
            {syncError}
          </div>
        )}

        {activeTab === 'chats' && (
          <>
            {/* Conversation List Pane */}
            <div
              className={`${
                mobileShowingThread ? 'hidden lg:flex' : 'flex'
              } w-full lg:w-auto h-full pb-mobile-nav lg:pb-0`}
            >
              <InboxPane
                conversations={conversations}
                loading={loadingConversations}
                activeConversationId={activeConvId}
                currentUserId={profile.id}
                typingByConversation={typingByConv}
                localDrafts={localDrafts}
                onSelectConversation={handleSelectConversation}
                onOpenNewChat={handleOpenNewChat}
                onOpenNewGroup={handleOpenNewGroup}
                onOpenCommunities={handleOpenCommunities}
                onOpenJoinInvite={handleOpenJoinInvite}
                onTogglePinConversation={handleTogglePinConversation}
              />
            </div>

            {/* Active Thread Pane */}
            <div
              className={`${
                mobileShowingThread ? 'flex' : 'hidden lg:flex'
              } flex-1 min-w-0 h-full`}
            >
              {activeConversation ? (
                <>
                  <ChatThread
                    conversation={activeConversation}
                    messages={activeMessages}
                    loadingMessages={loadingMessages}
                    hasMoreHistory={Boolean(hasMoreByConv[activeConversation.id])}
                    currentUser={profile}
                    typingUserIds={activeTypingUsers}
                    socketConnected={socketConnected}
                    queuedCount={queuedCount}
                    draftText={localDrafts[activeConversation.id] ?? ''}
                    onDraftChange={(text) => handleDraftChange(activeConversation.id, text)}
                    onSendMessage={handleSendMessage}
                    onSendRichMessage={handleSendRichMessage}
                    onCreatePoll={handleCreatePoll}
                    onVotePoll={handleVotePoll}
                    onStartDmWithUser={handleStartDmChat}
                    onEditMessage={handleEditMessage}
                    onDeleteForMe={handleDeleteForMe}
                    onDeleteForEveryone={handleDeleteForEveryone}
                    onForwardMessage={setForwardingMessage}
                    onToggleReaction={handleToggleReaction}
                    onToggleStar={handleToggleStar}
                    onTogglePin={handleTogglePinMessage}
                    onTypingActivity={handleTypingActivity}
                    onLoadEarlier={() => {
                      const oldest = activeMessages.find((m) => m.id > 0);
                      if (oldest) fetchMessages(activeConversation.id, oldest.id);
                    }}
                    onBackMobile={() => setActiveConvId(null)}
                    onToggleInfoDrawer={() => setInfoDrawerOpen((v) => !v)}
                    infoDrawerOpen={infoDrawerOpen}
                    activeCallInThread={
                      activeCalls.find(
                        (c) =>
                          c.conversationId === activeConversation.id &&
                          activeCallSession?.call.id !== c.id,
                      ) ?? null
                    }
                    onStartCall={handleStartCall}
                    onJoinCall={(c) => handleJoinCall(c)}
                    isE2eeActive={activeConvE2eeReady}
                    onOpenSafetyNumber={() => setSafetyModalOpen(true)}
                    onOpenWallpaperPicker={() => setWallpaperModalOpen(true)}
                    accentTheme={accentTheme}
                    onSelectAccentTheme={handleSelectAccentTheme}
                    onOpenAppearanceSettings={handleOpenAppearanceSettings}
                    onUnblockContact={(uid) => handleToggleBlockUser(uid, true)}
                    onReportMessage={(msg) =>
                      setReportTarget({
                        targetUserId: msg.senderId,
                        conversationId: activeConversation.id,
                        contactName: msg.senderName || activeConversation.title,
                        messageId: msg.id > 0 ? msg.id : null,
                        messagePreview: (msg.body || `[${msg.type}]`).slice(0, 220),
                      })
                    }
                  />

                  {infoDrawerOpen && (
                    <div
                      className="fixed inset-0 z-40 lg:static lg:inset-auto flex justify-end bg-slate-950/45 lg:bg-transparent animate-pulse-fade lg:animate-none"
                      onClick={(e) => {
                        if (e.target === e.currentTarget) setInfoDrawerOpen(false);
                      }}
                    >
                      <Suspense fallback={<TabLoadingFallback />}>
                        <ContactDrawer
                          conversation={activeConversation}
                          messages={activeMessages}
                          currentUserId={profile.id}
                          isE2eeActive={activeConvE2eeReady}
                          onClose={() => setInfoDrawerOpen(false)}
                          onTogglePinConversation={handleTogglePinConversation}
                          onToggleMuteConversation={handleToggleMuteConversation}
                          onJumpToMessage={(msgId) => {
                            setInfoDrawerOpen(false);
                            document
                              .getElementById(`msg-${msgId}`)
                              ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                          }}
                          onConversationUpdated={fetchConversations}
                          onLeftGroup={(leftId) => {
                            setInfoDrawerOpen(false);
                            if (activeConvId === leftId) setActiveConvId(null);
                            fetchConversations();
                            showToast('Left group.');
                          }}
                          onStartDmWithUser={handleStartDmChat}
                          onOpenSafetyNumber={() => setSafetyModalOpen(true)}
                          defaultWallpaper={profile.chatWallpaper ?? DEFAULT_WALLPAPER_ID}
                          onOpenWallpaperPicker={() => setWallpaperModalOpen(true)}
                          onChangeDisappearingTtl={handleChangeDisappearingTtl}
                          onExportTranscript={handleExportConversationTranscript}
                          onToggleBlockUser={handleToggleBlockUser}
                          onOpenReportModal={() =>
                            setReportTarget({
                              targetUserId: activeConversation.otherUser?.id ?? null,
                              conversationId: activeConversation.id,
                              contactName: activeConversation.title,
                              messageId: null,
                              messagePreview: null,
                            })
                          }
                        />
                      </Suspense>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
                  <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center font-display font-bold text-xl">
                    P
                  </div>
                  <h2 className="mt-4 font-display text-xl font-semibold">
                    Select a conversation
                  </h2>
                  <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400 max-w-sm">
                    Pick a chat or group from your inbox, share media and polls, or start a new
                    conversation.
                  </p>
                  <div className="mt-5 flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setNewChatOpen(true)}
                      className="min-h-[44px] px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium cursor-pointer"
                    >
                      New chat
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCreateGroupCommunityId(null);
                        setCreateGroupOpen(true);
                      }}
                      className="min-h-[44px] px-5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium cursor-pointer"
                    >
                      New group
                    </button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === 'status' && (
          <Suspense fallback={<TabLoadingFallback />}>
            <UpdatesView
              currentUser={profile}
              myStories={myStories}
              contactStatusGroups={contactStatusGroups}
              channels={channels}
              loading={loadingUpdates}
              onRefreshStatus={fetchStatusFeed}
              onRefreshChannels={fetchChannels}
              onShowToast={showToast}
            />
          </Suspense>
        )}

        {activeTab === 'calls' && (
          <Suspense fallback={<TabLoadingFallback />}>
            <CallsView
              callHistory={callHistory}
              activeCalls={activeCalls.filter((c) => activeCallSession?.call.id !== c.id)}
              conversations={conversations}
              loading={loadingCalls}
              onStartCall={handleStartCall}
              onJoinCall={(c) => handleJoinCall(c)}
              onOpenConversation={(convId) => {
                setActiveTab('chats');
                setActiveConvId(convId);
              }}
            />
          </Suspense>
        )}

        {activeTab === 'settings' && (
          <Suspense fallback={<TabLoadingFallback />}>
            <SettingsView
              user={profile}
              theme={theme}
              accentTheme={accentTheme}
              initialSection={settingsSection}
              appConfig={appConfig}
              localFingerprint={localKeyPair?.fingerprint}
              conversations={conversations}
              activeConversationId={activeConvId}
              messagesByConv={messagesByConv}
              onToggleTheme={toggleTheme}
              onSelectAccentTheme={handleSelectAccentTheme}
              onExportTranscript={handleExportConversationTranscript}
              onProfileUpdated={setProfile}
              onSignOut={handleSignOut}
              onOpenConversation={(convId) => {
                setActiveTab('chats');
                setActiveConvId(convId);
              }}
              onLockAppNow={() => setIsAppLocked(true)}
              onUnblockContact={(uid) => handleToggleBlockUser(uid, true)}
              onShowToast={showToast}
            />
          </Suspense>
        )}
        {activeTab === 'admin' && profile.role === 'admin' && (
          <Suspense fallback={<TabLoadingFallback />}>
            <AdminDashboard
              currentUser={profile}
              liveReportsVersion={liveReportsVersion}
              onOpenReportsCountChange={setOpenReportsCount}
              onMaintenanceNoticeChanged={setMaintenanceNotice}
              onAppConfigChanged={setAppConfig}
              onShowToast={showToast}
            />
          </Suspense>
        )}
        </div>
      </div>

      {/* Mobile Fixed Bottom Navigation Bar (hidden when inside an active thread) */}
      {!mobileShowingThread && (
        <nav
          aria-label="Mobile navigation"
          className={`lg:hidden fixed bottom-0 left-0 right-0 z-30 min-h-[64px] pb-safe bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md border-t border-slate-200/90 dark:border-slate-800 shadow-[0_-1px_12px_rgba(15,23,42,0.05)] grid items-center ${
            profile.role === 'admin' ? 'grid-cols-5' : 'grid-cols-4'
          }`}
        >
          {(
            [
              { id: 'chats', label: t(profile.locale, 'nav.chats'), icon: MessageSquare, badge: unreadTotal },
              { id: 'status', label: t(profile.locale, 'nav.updates'), icon: CircleDashed, badge: unseenStatusTotal },
              { id: 'calls', label: t(profile.locale, 'nav.calls'), icon: Phone, badge: activeCalls.length },
              { id: 'settings', label: t(profile.locale, 'nav.settings'), icon: Settings, badge: 0 },
              ...(profile.role === 'admin'
                ? [{ id: 'admin' as const, label: 'Admin', icon: Shield, badge: openReportsCount }]
                : []),
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative min-h-[56px] py-1.5 flex flex-col items-center justify-center gap-0.5 transition-all active:scale-95 cursor-pointer ${
                  isActive
                    ? 'text-indigo-600 dark:text-indigo-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <div
                  className={`relative px-3.5 py-1 rounded-full transition-colors ${
                    isActive ? 'bg-indigo-100/80 dark:bg-indigo-500/20' : ''
                  }`}
                >
                  <Icon className="w-[20px] h-[20px]" />
                  {tab.badge > 0 && (
                    <span
                      className={`absolute -top-0.5 right-1 min-w-[16px] h-4 px-1 rounded-full text-white text-[10px] font-mono tabular-nums flex items-center justify-center ${
                        tab.id === 'admin' ? 'bg-rose-600' : 'bg-indigo-600'
                      }`}
                    >
                      {tab.badge > 9 ? '9+' : tab.badge}
                    </span>
                  )}
                </div>
                <span className={`text-[11px] tracking-tight ${isActive ? 'font-semibold' : 'font-medium'}`}>
                  {tab.label}
                </span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Modals */}
      <NewChatModal
        open={newChatOpen}
        currentUser={profile}
        theme={theme}
        onClose={() => setNewChatOpen(false)}
        onStartChat={handleStartDmChat}
      />

      <ForwardModal
        message={forwardingMessage}
        conversations={conversations}
        onClose={() => setForwardingMessage(null)}
        onConfirmForward={handleConfirmForward}
      />

      <CreateGroupModal
        open={createGroupOpen}
        communities={communities}
        defaultCommunityId={createGroupCommunityId}
        onClose={() => setCreateGroupOpen(false)}
        onGroupCreated={async (conversationId) => {
          await Promise.all([fetchConversations(), fetchCommunities()]);
          setActiveTab('chats');
          setActiveConvId(conversationId);
          showToast('Group created.');
        }}
      />

      <JoinInviteModal
        open={joinInviteOpen}
        initialCode={initialInviteCode}
        onClose={() => setJoinInviteOpen(false)}
        onJoined={async (conversationId) => {
          await fetchConversations();
          setActiveTab('chats');
          setActiveConvId(conversationId);
          showToast('Joined group.');
        }}
      />

      <CommunitiesModal
        open={communitiesOpen}
        communities={communities}
        onClose={() => setCommunitiesOpen(false)}
        onRefreshCommunities={async () => {
          await Promise.all([fetchCommunities(), fetchConversations()]);
        }}
        onOpenGroup={async (conversationId) => {
          await fetchConversations();
          setActiveTab('chats');
          setActiveConvId(conversationId);
        }}
        onCreateGroupInCommunity={(communityId) => {
          setCreateGroupCommunityId(communityId);
          setCreateGroupOpen(true);
        }}
      />

      {/* Phase 3 Incoming & Active Call Overlays */}
      {incomingCall && !activeCallSession && (
        <IncomingCallModal
          call={incomingCall}
          onAccept={(c, withVideo) => handleJoinCall(c, withVideo)}
          onDecline={handleDeclineCall}
        />
      )}

      {activeCallSession && (
        <ActiveCallStudio
          call={activeCallSession.call}
          currentUser={profile}
          initialVideo={activeCallSession.initialVideo}
          initialIceServers={activeCallSession.iceServers}
          initialTransport={activeCallSession.callTransport}
          onEndCall={handleEndActiveCall}
        />
      )}

      {/* Phase 4 Security & Privacy Overlays */}
      {activeConversation && activeConversation.type === 'dm' && (
        <SafetyNumberModal
          open={safetyModalOpen}
          contactName={activeConversation.title}
          myPublicJwk={localKeyPair?.publicJwk ?? null}
          peerPublicJwk={activePeerPublicJwk}
          myFingerprint={localKeyPair?.fingerprint ?? ''}
          peerFingerprint={activePeerBundle?.fingerprint ?? null}
          theme={theme}
          onClose={() => setSafetyModalOpen(false)}
        />
      )}

      {reportTarget && (
        <ReportContactModal
          open={true}
          targetUserId={reportTarget.targetUserId}
          conversationId={reportTarget.conversationId}
          contactName={reportTarget.contactName}
          messageId={reportTarget.messageId ?? null}
          messagePreview={reportTarget.messagePreview ?? null}
          onClose={() => setReportTarget(null)}
          onReported={(blocked) => {
            fetchConversations();
            showToast(
              blocked
                ? 'Report sent to Admin and contact blocked.'
                : 'Report delivered directly to the Admin safety queue.',
            );
          }}
        />
      )}

      {/* Official Admin Warning Notice Modal */}
      {activeAdminWarning && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111827] border border-amber-300 dark:border-amber-500/40 p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-2.5 text-amber-600 dark:text-amber-400">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h3 className="font-display font-bold text-base text-[#0F172A] dark:text-white">
                Official Safety Warning (#{activeAdminWarning.warningCount})
              </h3>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              {activeAdminWarning.message}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Please follow Pulse community safety guidelines. Repeated violations may lead to account suspension.
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setActiveAdminWarning(null)}
                className="min-h-[40px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
              >
                I Understand
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Global Maintenance Mode Overlay for Non-Admin Users */}
      {appConfig?.maintenanceMode && profile.role !== 'admin' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#090E1A]/95 p-6 text-center">
          <div className="w-full max-w-md rounded-2xl bg-[#111827] border border-slate-800 p-7 space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-400 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="font-display font-bold text-xl text-white">
              Scheduled Maintenance
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              {appConfig.maintenanceNotice ||
                'Pulse is currently undergoing maintenance by the system administrator. Please check back shortly.'}
            </p>
            <button
              type="button"
              onClick={handleSignOut}
              className="min-h-[42px] px-5 rounded-xl border border-slate-700 text-xs font-semibold text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      )}

      {/* Chat Wallpaper Picker Modal */}
      {activeConversation && wallpaperModalOpen && (
        <Suspense fallback={null}>
          <WallpaperPickerModal
            open={wallpaperModalOpen}
            conversationTitle={activeConversation.title}
            currentThreadWallpaper={activeConversation.chatWallpaper ?? null}
            defaultWallpaper={profile.chatWallpaper ?? DEFAULT_WALLPAPER_ID}
            onClose={() => setWallpaperModalOpen(false)}
            onApplyForThread={(wallpaperId) =>
              handleSetThreadWallpaper(activeConversation.id, wallpaperId)
            }
            onApplyForAll={(wallpaperId) => handleSetDefaultWallpaper(wallpaperId)}
          />
        </Suspense>
      )}

      {isAppLocked && profile && (
        <AppLockScreen
          user={profile}
          onUnlock={() => setIsAppLocked(false)}
          onSignOut={handleSignOut}
        />
      )}

      <OfflineIndicator />

      {/* Lightweight Action Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
