import { useEffect, useState } from 'react';
import {
  Ban,
  Bell,
  BellOff,
  Check,
  Copy,
  Download,
  FileJson,
  FileText,
  Flag,
  Link2,
  Lock,
  LogOut,
  MessageSquarePlus,
  Pencil,
  Pin,
  RefreshCw,
  Search,
  Shield,
  ShieldOff,
  Star,
  Timer,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  ConversationSummaryDTO,
  InviteLinkDTO,
  MessageDTO,
  UserProfile,
} from '../shared/types.ts';
import { authFetch } from '../lib/firebase.ts';
import {
  formatConversationDate,
  formatLastSeen,
  formatMessagePreview,
} from '../lib/offlineQueue.ts';
import { DISAPPEARING_TTL_OPTIONS } from '../lib/e2ee.ts';
import type { TranscriptExportFormat } from '../lib/transcriptExport.ts';
import { resolveThreadWallpaper } from '../lib/wallpapers.ts';
import { Avatar } from './Avatar.tsx';
import { VerifiedBadge } from './VerifiedBadge.tsx';

interface ContactDrawerProps {
  conversation: ConversationSummaryDTO;
  messages: MessageDTO[];
  currentUserId: number;
  isE2eeActive?: boolean;
  onClose: () => void;
  onTogglePinConversation: (conversationId: number, currentlyPinned: boolean) => void;
  onToggleMuteConversation: (conversationId: number, currentlyMuted: boolean) => void;
  onJumpToMessage: (msgId: number) => void;
  onConversationUpdated: () => Promise<void>;
  onLeftGroup: (conversationId: number) => void;
  onStartDmWithUser: (userId: number) => void;
  onOpenSafetyNumber?: () => void;
  defaultWallpaper?: string;
  onOpenWallpaperPicker?: () => void;
  onChangeDisappearingTtl?: (conversationId: number, ttlSec: number) => Promise<void>;
  onExportTranscript?: (conversationId: number, format: TranscriptExportFormat) => Promise<void>;
  onToggleBlockUser?: (userId: number, currentlyBlocked: boolean) => Promise<void>;
  onOpenReportModal?: () => void;
}

export function ContactDrawer({
  conversation,
  messages,
  currentUserId,
  isE2eeActive,
  onClose,
  onTogglePinConversation,
  onToggleMuteConversation,
  onJumpToMessage,
  onConversationUpdated,
  onLeftGroup,
  onStartDmWithUser,
  onOpenSafetyNumber,
  defaultWallpaper,
  onOpenWallpaperPicker,
  onChangeDisappearingTtl,
  onExportTranscript,
  onToggleBlockUser,
  onOpenReportModal,
}: ContactDrawerProps) {
  const isGroup = conversation.type === 'group';
  const canAdmin = isGroup && (conversation.myRole === 'owner' || conversation.myRole === 'admin');

  const [editingGroup, setEditingGroup] = useState(false);
  const [groupTitle, setGroupTitle] = useState(conversation.title);
  const [groupDesc, setGroupDesc] = useState(conversation.description ?? '');
  const [savingGroup, setSavingGroup] = useState(false);

  const [invite, setInvite] = useState<InviteLinkDTO | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [rotatingInvite, setRotatingInvite] = useState(false);

  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [searchResults, setSearchResults] = useState<UserProfile[]>([]);
  const [busyMemberId, setBusyMemberId] = useState<number | null>(null);
  const [exportingFormat, setExportingFormat] = useState<TranscriptExportFormat | null>(null);
  const [actionNote, setActionNote] = useState<string | null>(null);

  useEffect(() => {
    setGroupTitle(conversation.title);
    setGroupDesc(conversation.description ?? '');
    setEditingGroup(false);
    setAddMemberOpen(false);
    setExportingFormat(null);
    setActionNote(null);
  }, [conversation.id, conversation.title, conversation.description]);

  // Load group invite link when viewing a group
  useEffect(() => {
    if (!isGroup) {
      setInvite(null);
      return;
    }
    let active = true;
    authFetch(`/api/groups/${conversation.id}/invite`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.invite) setInvite(data.invite);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [conversation.id, isGroup]);

  // Search directory for adding new members
  useEffect(() => {
    if (!addMemberOpen) return;
    let active = true;
    authFetch(`/api/users/search?q=${encodeURIComponent(memberSearch.trim())}`)
      .then((res) => (res.ok ? res.json() : { users: [] }))
      .then((data) => {
        if (!active) return;
        const existingIds = new Set(conversation.members.map((m) => m.userId));
        setSearchResults((data.users ?? []).filter((u: UserProfile) => !existingIds.has(u.id)));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [addMemberOpen, memberSearch, conversation.members]);

  async function handleSaveGroupDetails(e: React.FormEvent) {
    e.preventDefault();
    if (!groupTitle.trim()) return;
    setSavingGroup(true);
    setActionNote(null);
    try {
      const res = await authFetch(`/api/groups/${conversation.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: groupTitle.trim(), description: groupDesc.trim() }),
      });
      if (res.ok) {
        setEditingGroup(false);
        await onConversationUpdated();
      } else {
        const data = await res.json().catch(() => ({}));
        setActionNote(data.error ?? 'Could not update group details.');
      }
    } finally {
      setSavingGroup(false);
    }
  }

  async function handleCopyInvite() {
    if (!invite) return;
    const shareUrl = `${window.location.origin}/?invite=${invite.code}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      setActionNote(`Invite code: ${invite.code}`);
    }
  }

  async function handleRotateInvite() {
    setRotatingInvite(true);
    try {
      const res = await authFetch(`/api/groups/${conversation.id}/invite/rotate`, {
        method: 'POST',
      });
      if (res.ok) {
        const data = await res.json();
        setInvite(data.invite);
        setActionNote('Invite link reset. Previous links are now revoked.');
      }
    } finally {
      setRotatingInvite(false);
    }
  }

  async function handleAddMember(userId: number) {
    setBusyMemberId(userId);
    try {
      const res = await authFetch(`/api/groups/${conversation.id}/members`, {
        method: 'POST',
        body: JSON.stringify({ userIds: [userId] }),
      });
      if (res.ok) {
        await onConversationUpdated();
        setSearchResults((prev) => prev.filter((u) => u.id !== userId));
      }
    } finally {
      setBusyMemberId(null);
    }
  }

  async function handleToggleRole(userId: number, currentRole: 'owner' | 'admin' | 'member') {
    const nextRole = currentRole === 'admin' ? 'member' : 'admin';
    setBusyMemberId(userId);
    try {
      const res = await authFetch(`/api/groups/${conversation.id}/members/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role: nextRole }),
      });
      if (res.ok) {
        await onConversationUpdated();
      }
    } finally {
      setBusyMemberId(null);
    }
  }

  async function handleRemoveMember(userId: number) {
    setBusyMemberId(userId);
    try {
      const res = await authFetch(`/api/groups/${conversation.id}/members/${userId}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        if (userId === currentUserId) {
          onLeftGroup(conversation.id);
        } else {
          await onConversationUpdated();
        }
      }
    } finally {
      setBusyMemberId(null);
    }
  }

  async function handleExport(format: TranscriptExportFormat) {
    if (!onExportTranscript || exportingFormat) return;
    setExportingFormat(format);
    setActionNote(null);
    try {
      await onExportTranscript(conversation.id, format);
    } finally {
      setExportingFormat(null);
    }
  }

  const starredInThread = messages.filter((m) => m.isStarred && !m.deletedForEveryoneAt);
  const pinnedInThread = conversation.pinnedMessages ?? [];
  const isMuted = Boolean(conversation.mutedUntil);
  const isPinned = Boolean(conversation.pinnedAt);

  return (
    <aside className="w-full sm:w-[340px] shrink-0 h-full bg-white dark:bg-[#111827] border-l border-slate-200 dark:border-slate-800 flex flex-col overflow-y-auto">
      <div className="h-16 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
        <h3 className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC]">
          {conversation.type === 'self'
            ? 'Saved Notes Info'
            : isGroup
              ? 'Group Info'
              : 'Contact Info'}
        </h3>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          aria-label="Close info panel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-5 space-y-6">
        {actionNote && (
          <div className="px-3 py-2 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 text-xs text-indigo-700 dark:text-indigo-200">
            {actionNote}
          </div>
        )}

        {/* Profile / Group Header */}
        <div className="flex flex-col items-center text-center">
          <Avatar
            name={conversation.title}
            src={conversation.avatarUrl}
            size="xl"
            online={!isGroup && conversation.otherUser?.online}
            isSelfNotes={conversation.type === 'self'}
            isGroup={isGroup}
          />

          {!editingGroup ? (
            <>
              <div className="mt-3 flex items-center justify-center gap-1.5">
                <h4 className="font-display font-semibold text-lg text-[#0F172A] dark:text-[#F8FAFC]">
                  {conversation.title}
                </h4>
                {conversation.type === 'dm' && conversation.otherUser?.verified && (
                  <VerifiedBadge size="md" />
                )}
                {canAdmin && (
                  <button
                    type="button"
                    onClick={() => setEditingGroup(true)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                    aria-label="Edit group name and description"
                    title="Edit group"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {conversation.otherUser?.username && (
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                  @{conversation.otherUser.username}
                </p>
              )}
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {conversation.type === 'self'
                  ? 'Private space for your own messages'
                  : isGroup
                    ? `${conversation.memberCount} ${
                        conversation.memberCount === 1 ? 'member' : 'members'
                      } · Your role: ${conversation.myRole}`
                    : conversation.otherUser?.online
                      ? 'Online now'
                      : formatLastSeen(conversation.otherUser?.lastSeenAt ?? '')}
              </p>
              {isGroup && conversation.description && (
                <p className="mt-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {conversation.description}
                </p>
              )}
            </>
          ) : (
            <form onSubmit={handleSaveGroupDetails} className="mt-3 w-full space-y-2.5 text-left">
              <input
                type="text"
                required
                value={groupTitle}
                onChange={(e) => setGroupTitle(e.target.value)}
                placeholder="Group name"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:border-indigo-500"
              />
              <textarea
                rows={2}
                value={groupDesc}
                onChange={(e) => setGroupDesc(e.target.value)}
                placeholder="Group description"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-700 text-xs resize-none focus:outline-none focus:border-indigo-500"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingGroup(false)}
                  className="px-3 py-1.5 rounded-lg text-xs text-slate-500 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingGroup || !groupTitle.trim()}
                  className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  {savingGroup ? 'Saving…' : 'Save'}
                </button>
              </div>
            </form>
          )}
        </div>

        {/* 1:1 Contact Details */}
        {conversation.otherUser && !isGroup && (
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3 text-xs">
            <div>
              <span className="text-slate-400">About</span>
              <p className="mt-0.5 text-slate-700 dark:text-slate-200 leading-relaxed">
                {conversation.otherUser.bio || 'Available on Pulse'}
              </p>
            </div>
            {conversation.otherUser.phone && (
              <div>
                <span className="text-slate-400">Phone</span>
                <p className="mt-0.5 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                  {conversation.otherUser.phone}
                </p>
              </div>
            )}
            <div>
              <span className="text-slate-400">Email</span>
              <p className="mt-0.5 text-slate-700 dark:text-slate-200 break-all">
                {conversation.otherUser.email}
              </p>
            </div>
          </div>
        )}

        {/* Quick Thread Actions */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onTogglePinConversation(conversation.id, isPinned)}
            className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              isPinned
                ? 'bg-indigo-50 dark:bg-indigo-500/15 border-indigo-200 dark:border-indigo-500/40 text-indigo-700 dark:text-indigo-300'
                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Pin className="w-3.5 h-3.5" />
            <span>{isPinned ? 'Pinned' : 'Pin chat'}</span>
          </button>

          <button
            type="button"
            onClick={() => onToggleMuteConversation(conversation.id, isMuted)}
            className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              isMuted
                ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/40 text-amber-700 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {isMuted ? <BellOff className="w-3.5 h-3.5" /> : <Bell className="w-3.5 h-3.5" />}
            <span>{isMuted ? 'Muted' : 'Mute'}</span>
          </button>
        </div>

        {/* Privacy, E2EE & Disappearing Messages */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
          {(conversation.type === 'dm' || conversation.type === 'self') && (
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Lock
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isE2eeActive
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-400'
                  }`}
                />
                <div className="min-w-0">
                  <p className="font-medium text-slate-700 dark:text-slate-200">
                    End-to-end encryption
                  </p>
                  <p className="text-[11px] text-slate-400 truncate">
                    {isE2eeActive
                      ? 'Active · ECDH P-256 + AES-256-GCM'
                      : 'Waiting for peer device key'}
                  </p>
                </div>
              </div>
              {conversation.type === 'dm' && onOpenSafetyNumber && (
                <button
                  type="button"
                  onClick={onOpenSafetyNumber}
                  className="text-indigo-600 dark:text-indigo-400 font-medium hover:underline shrink-0 cursor-pointer"
                >
                  Verify
                </button>
              )}
            </div>
          )}

          {onOpenWallpaperPicker && (
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  aria-hidden="true"
                  className={`w-7 h-7 rounded-lg border border-slate-200 dark:border-slate-700 shrink-0 ${
                    resolveThreadWallpaper(conversation.chatWallpaper, defaultWallpaper).className
                  }`}
                />
                <div className="min-w-0">
                  <p className="font-medium text-slate-700 dark:text-slate-200">Chat wallpaper</p>
                  <p className="text-[11px] text-slate-400 truncate">
                    {resolveThreadWallpaper(conversation.chatWallpaper, defaultWallpaper).name}
                    {conversation.chatWallpaper ? ' · Custom' : ' · Default'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenWallpaperPicker}
                className="text-indigo-600 dark:text-indigo-400 font-medium hover:underline shrink-0 cursor-pointer"
              >
                Change
              </button>
            </div>
          )}

          {onChangeDisappearingTtl && (
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Timer className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <div className="min-w-0">
                  <p className="font-medium text-slate-700 dark:text-slate-200">
                    Disappearing messages
                  </p>
                  <p className="text-[11px] text-slate-400">Auto-delete new messages</p>
                </div>
              </div>
              <select
                aria-label="Disappearing message timer"
                value={conversation.disappearingTtlSec ?? 0}
                disabled={isGroup && !canAdmin}
                onChange={(e) =>
                  onChangeDisappearingTtl(conversation.id, Number(e.target.value))
                }
                className="min-h-[34px] px-2.5 rounded-lg bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:border-indigo-500 disabled:opacity-50 cursor-pointer"
              >
                {DISAPPEARING_TTL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {onExportTranscript && (
            <div className="pt-2 space-y-2.5 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <Download className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <div className="min-w-0">
                  <p className="font-medium text-slate-700 dark:text-slate-200">
                    Export transcript
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Download full history as JSON or text
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => handleExport('json')}
                  aria-label="Export conversation transcript as JSON"
                  className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-[#090E1A] hover:border-indigo-500 dark:hover:border-indigo-400 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  <FileJson className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span>{exportingFormat === 'json' ? 'Exporting…' : 'Export JSON'}</span>
                </button>
                <button
                  type="button"
                  disabled={exportingFormat !== null}
                  onClick={() => handleExport('txt')}
                  aria-label="Export conversation transcript as plain text"
                  className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-[#090E1A] hover:border-indigo-500 dark:hover:border-indigo-400 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  <FileText className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span>{exportingFormat === 'txt' ? 'Exporting…' : 'Export TXT'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Group Invite Link */}
        {isGroup && invite && (
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <Link2 className="w-3.5 h-3.5 text-indigo-500" />
                Invite link
              </span>
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                {invite.useCount} {invite.useCount === 1 ? 'join' : 'joins'}
              </span>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200/80 dark:border-slate-800">
              <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate">
                {`${window.location.origin}/?invite=${invite.code}`}
              </p>
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyInvite}
                  className="flex-1 min-h-[34px] px-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copiedInvite ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedInvite ? 'Copied' : 'Copy link'}</span>
                </button>
                {canAdmin && (
                  <button
                    type="button"
                    onClick={handleRotateInvite}
                    disabled={rotatingInvite}
                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    title="Revoke old link and generate a new one"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${rotatingInvite ? 'animate-spin' : ''}`} />
                    <span>Reset</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Group Members Roster */}
        {isGroup && (
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-200">
                Members{' '}
                <span className="font-mono tabular-nums text-slate-400">
                  ({conversation.members.length})
                </span>
              </span>
              {canAdmin && (
                <button
                  type="button"
                  onClick={() => setAddMemberOpen((v) => !v)}
                  className="text-indigo-600 dark:text-indigo-400 font-medium inline-flex items-center gap-1 hover:underline cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>{addMemberOpen ? 'Done' : 'Add'}</span>
                </button>
              )}
            </div>

            {addMemberOpen && (
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="Find people to add…"
                    className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1">
                  {searchResults.length === 0 ? (
                    <p className="text-[11px] text-slate-400 py-2 text-center">
                      No additional Pulse users found.
                    </p>
                  ) : (
                    searchResults.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        disabled={busyMemberId === u.id}
                        onClick={() => handleAddMember(u.id)}
                        className="w-full px-2 py-1.5 rounded-lg hover:bg-white dark:hover:bg-slate-800 flex items-center justify-between gap-2 text-left cursor-pointer disabled:opacity-50"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar name={u.displayName} src={u.avatarUrl} size="xs" />
                          <span className="text-xs font-medium truncate inline-flex items-center gap-1">
                            <span className="truncate">{u.displayName}</span>
                            {u.verified && <VerifiedBadge size="xs" />}
                          </span>
                        </div>
                        <span className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 shrink-0">
                          + Add
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            <div className="space-y-1">
              {conversation.members.map((member) => {
                const isSelf = member.userId === currentUserId;
                const canManageTarget =
                  canAdmin && !isSelf && member.role !== 'owner';
                return (
                  <div
                    key={member.userId}
                    className="py-2 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        name={member.displayName}
                        src={member.avatarUrl}
                        size="xs"
                        online={member.online}
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC] truncate flex items-center gap-1">
                          <span className="truncate">
                            {member.displayName} {isSelf ? '(You)' : ''}
                          </span>
                          {member.verified && <VerifiedBadge size="xs" />}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate">
                          {member.role !== 'member' ? (
                            <span className="text-indigo-600 dark:text-indigo-400 font-medium capitalize">
                              {member.role}
                            </span>
                          ) : null}
                          {member.role !== 'member' && member.username ? ' · ' : ''}
                          {member.username ? `@${member.username}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      {!isSelf && (
                        <button
                          type="button"
                          onClick={() => onStartDmWithUser(member.userId)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                          title={`Message ${member.displayName}`}
                          aria-label={`Message ${member.displayName}`}
                        >
                          <MessageSquarePlus className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canManageTarget && (
                        <>
                          <button
                            type="button"
                            disabled={busyMemberId === member.userId}
                            onClick={() => handleToggleRole(member.userId, member.role)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer disabled:opacity-40"
                            title={member.role === 'admin' ? 'Remove admin' : 'Make admin'}
                            aria-label={member.role === 'admin' ? 'Remove admin' : 'Make admin'}
                          >
                            {member.role === 'admin' ? (
                              <ShieldOff className="w-3.5 h-3.5" />
                            ) : (
                              <Shield className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={busyMemberId === member.userId}
                            onClick={() => handleRemoveMember(member.userId)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer disabled:opacity-40"
                            title={`Remove ${member.displayName}`}
                            aria-label={`Remove ${member.displayName}`}
                          >
                            <UserMinus className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Pinned Messages in Thread */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs mb-2.5">
            <span className="font-medium text-slate-700 dark:text-slate-200">
              Pinned messages
            </span>
            <span className="font-mono tabular-nums text-slate-400">{pinnedInThread.length}</span>
          </div>
          {pinnedInThread.length === 0 ? (
            <p className="text-xs text-slate-400">No messages pinned in this thread.</p>
          ) : (
            <div className="space-y-1.5">
              {pinnedInThread.map((msg) => (
                <button
                  key={msg.id}
                  type="button"
                  onClick={() => onJumpToMessage(msg.id)}
                  className="w-full text-left p-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
                >
                  <p className="text-xs text-slate-700 dark:text-slate-200 line-clamp-2">
                    {formatMessagePreview(msg.type, msg.body)}
                  </p>
                  <p className="mt-1 text-[11px] font-mono text-slate-400 tabular-nums">
                    {msg.senderName} · {formatConversationDate(msg.createdAt)}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Starred Messages in Thread */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs mb-2.5">
            <span className="font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <Star className="w-3.5 h-3.5 text-slate-400" />
              Starred in this chat
            </span>
            <span className="font-mono tabular-nums text-slate-400">{starredInThread.length}</span>
          </div>
          {starredInThread.length === 0 ? (
            <p className="text-xs text-slate-400">Star important messages to find them quickly.</p>
          ) : (
            <div className="space-y-1.5">
              {starredInThread.map((msg) => (
                <button
                  key={msg.id}
                  type="button"
                  onClick={() => onJumpToMessage(msg.id)}
                  className="w-full text-left p-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
                >
                  <p className="text-xs text-slate-700 dark:text-slate-200 line-clamp-2">
                    {formatMessagePreview(msg.type, msg.body)}
                  </p>
                  <p className="mt-1 text-[11px] font-mono text-slate-400 tabular-nums">
                    {msg.senderName} · {formatConversationDate(msg.createdAt)}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* DM Safety Actions: Block & Report */}
        {conversation.type === 'dm' && conversation.otherUser && (
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
            {onToggleBlockUser && (
              <button
                type="button"
                onClick={() =>
                  onToggleBlockUser(
                    conversation.otherUser!.id,
                    Boolean(conversation.isBlockedByMe),
                  )
                }
                className={`w-full min-h-[42px] px-4 rounded-xl border text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                  conversation.isBlockedByMe
                    ? 'border-indigo-200 dark:border-indigo-500/30 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-500/10'
                    : 'border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10'
                }`}
              >
                <Ban className="w-3.5 h-3.5" />
                <span>
                  {conversation.isBlockedByMe
                    ? `Unblock ${conversation.otherUser.displayName}`
                    : `Block ${conversation.otherUser.displayName}`}
                </span>
              </button>
            )}
            {onOpenReportModal && (
              <button
                type="button"
                onClick={onOpenReportModal}
                className="w-full min-h-[42px] px-4 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <Flag className="w-3.5 h-3.5 text-rose-500" />
                <span>Report contact</span>
              </button>
            )}
          </div>
        )}

        {/* Leave Group */}
        {isGroup && (
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              disabled={busyMemberId === currentUserId}
              onClick={() => handleRemoveMember(currentUserId)}
              className="w-full min-h-[42px] px-4 rounded-xl border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Leave group</span>
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
