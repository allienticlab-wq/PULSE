import { memo, useEffect, useMemo, useState } from 'react';
import {
  BellOff,
  Layers,
  Link2,
  Lock,
  MoreVertical,
  Pin,
  Plus,
  Search,
  Timer,
  Users,
  X,
} from 'lucide-react';
import type { ConversationSummaryDTO, SearchMessageHitDTO } from '../shared/types.ts';
import { authFetch } from '../lib/firebase.ts';
import { formatConversationDate, formatMessagePreview } from '../lib/offlineQueue.ts';
import { Avatar } from './Avatar.tsx';
import { MessageTick } from './MessageBubble.tsx';
import { VerifiedBadge } from './VerifiedBadge.tsx';

type InboxFilter = 'all' | 'unread' | 'groups' | 'pinned';

interface InboxPaneProps {
  conversations: ConversationSummaryDTO[];
  loading: boolean;
  activeConversationId: number | null;
  currentUserId: number;
  typingByConversation: Record<number, number[]>;
  localDrafts: Record<number, string>;
  onSelectConversation: (conversationId: number) => void;
  onOpenNewChat: () => void;
  onOpenNewGroup: () => void;
  onOpenCommunities: () => void;
  onOpenJoinInvite: () => void;
  onTogglePinConversation: (conversationId: number, currentlyPinned: boolean) => void;
}

export const InboxPane = memo(function InboxPane({
  conversations,
  loading,
  activeConversationId,
  currentUserId,
  typingByConversation,
  localDrafts,
  onSelectConversation,
  onOpenNewChat,
  onOpenNewGroup,
  onOpenCommunities,
  onOpenJoinInvite,
  onTogglePinConversation,
}: InboxPaneProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [messageHits, setMessageHits] = useState<SearchMessageHitDTO[]>([]);
  const [searchingMessages, setSearchingMessages] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Debounced global message search across PostgreSQL conversations
  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setMessageHits([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearchingMessages(true);
      try {
        const res = await authFetch(`/api/messages/search?q=${encodeURIComponent(q)}`);
        if (res.ok && !cancelled) {
          const data = await res.json();
          setMessageHits(data.results ?? []);
        }
      } catch {
        // Ignore transient search error
      } finally {
        if (!cancelled) setSearchingMessages(false);
      }
    }, 240);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery]);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((conv) => {
      if (filter === 'unread' && conv.unreadCount === 0) return false;
      if (filter === 'groups' && conv.type !== 'group') return false;
      if (filter === 'pinned' && !conv.pinnedAt) return false;
      if (!q) return true;
      return (
        conv.title.toLowerCase().includes(q) ||
        (conv.description?.toLowerCase().includes(q) ?? false) ||
        (conv.otherUser?.username?.toLowerCase().includes(q) ?? false) ||
        (conv.lastMessage?.body.toLowerCase().includes(q) ?? false)
      );
    });
  }, [conversations, filter, searchQuery]);

  const unreadTotal = useMemo(
    () => conversations.reduce((sum, c) => sum + c.unreadCount, 0),
    [conversations],
  );

  return (
    <aside className="w-full lg:w-[340px] xl:w-[360px] shrink-0 h-full bg-white dark:bg-[#111827] border-r border-slate-200 dark:border-slate-800 flex flex-col">
      {/* Header */}
      <div className="pt-[max(1rem,var(--safe-top))] px-4 pb-3 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="font-display text-xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
              Chats
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
            {conversations.length} {conversations.length === 1 ? 'thread' : 'threads'}
            {unreadTotal > 0 ? ` · ${unreadTotal} unread` : ''}
          </p>
        </div>

        <div className="relative flex items-center gap-1 shrink-0">
          {/* Desktop inline secondary triggers */}
          <button
            type="button"
            onClick={onOpenCommunities}
            className="hidden sm:flex min-h-[40px] min-w-[40px] rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-indigo-600 dark:hover:text-indigo-400 items-center justify-center transition-colors cursor-pointer"
            title="Communities"
            aria-label="Open communities"
          >
            <Layers className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onOpenJoinInvite}
            className="hidden sm:flex min-h-[40px] min-w-[40px] rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-indigo-600 dark:hover:text-indigo-400 items-center justify-center transition-colors cursor-pointer"
            title="Join group via invite link"
            aria-label="Join group via invite link"
          >
            <Link2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onOpenNewGroup}
            className="hidden sm:flex min-h-[40px] min-w-[40px] rounded-xl text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-indigo-600 dark:hover:text-indigo-400 items-center justify-center transition-colors cursor-pointer"
            title="New group"
            aria-label="Create new group"
          >
            <Users className="w-4 h-4" />
          </button>

          {/* Primary New Chat CTA */}
          <button
            type="button"
            onClick={onOpenNewChat}
            className="min-h-[42px] sm:min-h-[38px] px-3.5 sm:px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 active:scale-95 text-white text-xs font-semibold flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New</span>
          </button>

          {/* Clean Mobile More Menu for Groups/Communities/Invite */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="sm:hidden min-h-[42px] min-w-[42px] rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 flex items-center justify-center transition-transform cursor-pointer"
            aria-label="Groups and communities"
          >
            <MoreVertical className="w-[18px] h-[18px]" />
          </button>

          {mobileMenuOpen && (
            <>
              <div
                className="sm:hidden fixed inset-0 z-20"
                onClick={() => setMobileMenuOpen(false)}
                aria-hidden="true"
              />
              <div className="sm:hidden absolute right-0 top-12 z-30 w-52 py-1.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 shadow-2xl text-sm text-slate-700 dark:text-slate-200 animate-pulse-fade">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenNewGroup();
                  }}
                  className="w-full min-h-[44px] px-4 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-center gap-3 cursor-pointer"
                >
                  <Users className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>New group</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenCommunities();
                  }}
                  className="w-full min-h-[44px] px-4 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-center gap-3 cursor-pointer"
                >
                  <Layers className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>Communities</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenJoinInvite();
                  }}
                  className="w-full min-h-[44px] px-4 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-center gap-3 cursor-pointer"
                >
                  <Link2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>Join via invite</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Search Input */}
      <div className="px-4 pb-3 shrink-0">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search chats, groups, or messages"
            className="w-full min-h-[44px] sm:min-h-[40px] pl-10 pr-9 py-2 rounded-2xl bg-slate-100/90 dark:bg-[#090E1A] border border-transparent focus:border-indigo-500 focus:bg-white dark:focus:bg-[#090E1A] text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-slate-400 focus:outline-none transition-colors"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Segmented Filter Control */}
        <div className="mt-2.5 grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#090E1A]">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'unread', label: 'Unread' },
              { id: 'groups', label: 'Groups' },
              { id: 'pinned', label: 'Pinned' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`min-h-[36px] sm:min-h-[32px] rounded-lg text-xs font-medium transition-colors whitespace-nowrap active:scale-[0.97] cursor-pointer ${
                filter === tab.id
                  ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable List */}
      <div className="pulse-scroll flex-1 overflow-y-auto divide-y divide-slate-100/90 dark:divide-slate-800/70">
        {loading ? (
          <div className="p-4 space-y-3">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-3 py-1.5 animate-pulse">
                <div className="w-11 h-11 rounded-full bg-slate-200 dark:bg-slate-800 shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-2/5 rounded bg-slate-200 dark:bg-slate-800" />
                  <div className="h-3 w-4/5 rounded bg-slate-100 dark:bg-slate-800/60" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredConversations.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
              {searchQuery
                ? 'No matching conversations'
                : filter === 'unread'
                  ? 'All caught up'
                  : filter === 'groups'
                    ? 'No group chats yet'
                    : filter === 'pinned'
                      ? 'No pinned conversations yet'
                      : 'Start your first conversation'}
            </p>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
              {searchQuery
                ? 'Try a different name, handle, or message keyword.'
                : filter === 'groups'
                  ? 'Create a group with admin roles, polls, and invite links, or join via invite.'
                  : 'Search for someone on Pulse, start a group, or open your Saved Notes thread.'}
            </p>
            {!searchQuery && filter === 'groups' && (
              <div className="mt-4 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={onOpenNewGroup}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white text-xs font-medium cursor-pointer transition-transform"
                >
                  Create group
                </button>
                <button
                  type="button"
                  onClick={onOpenJoinInvite}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Join invite
                </button>
              </div>
            )}
            {!searchQuery && filter === 'all' && (
              <button
                type="button"
                onClick={onOpenNewChat}
                className="mt-4 min-h-[44px] px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white text-xs font-medium cursor-pointer transition-transform"
              >
                Find people on Pulse
              </button>
            )}
          </div>
        ) : (
          filteredConversations.map((conv) => {
            const isActive = conv.id === activeConversationId;
            const typingUsers = (typingByConversation[conv.id] ?? []).filter(
              (id) => id !== currentUserId,
            );
            const isTyping = typingUsers.length > 0;
            const draft = !isActive
              ? (localDrafts[conv.id] ?? conv.draftText ?? '').trim()
              : '';
            const isOwnLast = conv.lastMessage?.senderId === currentUserId;
            const isGroup = conv.type === 'group';

            const previewText = conv.lastMessage
              ? conv.lastMessage.deletedForEveryoneAt
                ? 'This message was deleted'
                : conv.lastMessage.encrypted && !conv.lastMessage.body
                  ? 'Encrypted message'
                  : conv.lastMessage.type === 'system'
                    ? `${conv.lastMessage.senderName} ${conv.lastMessage.body}`
                    : `${
                        isGroup && !isOwnLast
                          ? `${conv.lastMessage.senderName.split(' ')[0]}: `
                          : ''
                      }${formatMessagePreview(conv.lastMessage.type, conv.lastMessage.body)}`
              : '';

            return (
              <div
                key={conv.id}
                onClick={() => onSelectConversation(conv.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectConversation(conv.id);
                  }
                }}
                className={`pulse-row-item group min-h-[72px] px-4 py-3.5 flex items-center gap-3 transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-indigo-50/85 dark:bg-indigo-500/14'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 active:bg-slate-100 dark:active:bg-slate-800/80'
                }`}
              >
                <Avatar
                  name={conv.title}
                  src={conv.avatarUrl}
                  size="md"
                  online={!isGroup && conv.otherUser?.online}
                  isSelfNotes={conv.type === 'self'}
                  isGroup={isGroup}
                />

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 min-w-0">
                      <span className="font-display font-semibold text-[15px] sm:text-sm text-[#0F172A] dark:text-[#F8FAFC] truncate">
                        {conv.title}
                      </span>
                      {conv.type === 'dm' && conv.otherUser?.verified && <VerifiedBadge size="xs" />}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                      {conv.lastMessage
                        ? formatConversationDate(conv.lastMessage.createdAt)
                        : formatConversationDate(conv.lastMessageAt)}
                    </span>
                  </div>

                  <div className="mt-1 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1 min-w-0 text-[13px] sm:text-xs text-slate-500 dark:text-slate-400">
                      {isTyping ? (
                        <span className="text-indigo-600 dark:text-indigo-400 font-medium truncate">
                          Typing…
                        </span>
                      ) : draft ? (
                        <span className="truncate">
                          <span className="text-rose-600 dark:text-rose-400 font-medium">
                            Draft:{' '}
                          </span>
                          {draft}
                        </span>
                      ) : conv.lastMessage ? (
                        <>
                          {isOwnLast &&
                            conv.lastMessage.type !== 'system' &&
                            !conv.lastMessage.deletedForEveryoneAt && (
                              <span className="shrink-0 text-slate-400">
                                <MessageTick status={conv.lastMessage.status} />
                              </span>
                            )}
                          {conv.lastMessage.encrypted && !conv.lastMessage.deletedForEveryoneAt && (
                            <Lock className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          )}
                          <span className="truncate">{previewText}</span>
                        </>
                      ) : (
                        <span className="truncate text-slate-400">
                          {conv.type === 'self'
                            ? 'Private notes synced across devices'
                            : isGroup
                              ? `${conv.memberCount} members`
                              : 'No messages yet'}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {conv.disappearingTtlSec > 0 && (
                        <Timer
                          className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400"
                          aria-label="Disappearing messages enabled"
                        />
                      )}
                      {conv.mutedUntil && (
                        <BellOff
                          className="w-3.5 h-3.5 text-slate-400"
                          aria-label="Muted"
                        />
                      )}
                      {conv.pinnedAt && (
                        <Pin
                          className="w-3.5 h-3.5 text-slate-400"
                          aria-label="Pinned"
                        />
                      )}
                      {conv.unreadCount > 0 && (
                        <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-indigo-600 dark:bg-indigo-500 text-white text-[11px] font-mono font-medium tabular-nums flex items-center justify-center">
                          {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePinConversation(conv.id, Boolean(conv.pinnedAt));
                        }}
                        className="hidden sm:inline-flex opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-md text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition-opacity cursor-pointer"
                        title={conv.pinnedAt ? 'Unpin conversation' : 'Pin conversation'}
                        aria-label={conv.pinnedAt ? 'Unpin conversation' : 'Pin conversation'}
                      >
                        <Pin className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}

        {/* Global Message Search Results */}
        {searchQuery.trim().length >= 2 && (
          <div className="pt-3 pb-4 px-4">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-2">
              <span className="font-medium">Matching messages</span>
              {searchingMessages && <span>Searching…</span>}
            </div>
            {!searchingMessages && messageHits.length === 0 ? (
              <p className="text-xs text-slate-400">
                No message text matches &ldquo;{searchQuery}&rdquo;.
              </p>
            ) : (
              <div className="space-y-1">
                {messageHits.map((hit) => (
                  <button
                    key={hit.id}
                    type="button"
                    onClick={() => onSelectConversation(hit.conversationId)}
                    className="w-full min-h-[56px] text-left p-2.5 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/60 active:bg-slate-100 dark:active:bg-slate-800 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {hit.conversationTitle}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                        {formatConversationDate(hit.createdAt)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                      <span className="inline-flex items-center gap-0.5 font-medium text-slate-600 dark:text-slate-300">
                        <span>{hit.senderName}</span>
                        {hit.senderVerified && <VerifiedBadge size="xs" />}
                      </span>
                      : {hit.body}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
});
