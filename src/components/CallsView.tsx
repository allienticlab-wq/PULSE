import { useState } from 'react';
import {
  Phone,
  PhoneCall,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Plus,
  Search,
  Users,
  Video,
  X,
} from 'lucide-react';
import type { CallKind, CallSessionDTO, ConversationSummaryDTO } from '../shared/types.ts';
import { formatConversationDate } from '../lib/offlineQueue.ts';
import { formatCallTimer } from '../lib/webrtc.ts';
import { Avatar } from './Avatar.tsx';
import { VerifiedBadge } from './VerifiedBadge.tsx';

type CallsFilter = 'all' | 'missed' | 'video' | 'group';

interface CallsViewProps {
  callHistory: CallSessionDTO[];
  activeCalls: CallSessionDTO[];
  conversations: ConversationSummaryDTO[];
  loading: boolean;
  onStartCall: (conversationId: number, kind: CallKind) => void;
  onJoinCall: (call: CallSessionDTO) => void;
  onOpenConversation: (conversationId: number) => void;
}

export function CallsView({
  callHistory,
  activeCalls,
  conversations,
  loading,
  onStartCall,
  onJoinCall,
  onOpenConversation,
}: CallsViewProps) {
  const [filter, setFilter] = useState<CallsFilter>('all');
  const [search, setSearch] = useState('');
  const [newCallModalOpen, setNewCallModalOpen] = useState(false);

  const callableConversations = conversations.filter((c) => c.type !== 'self');

  const filteredHistory = callHistory.filter((call) => {
    if (filter === 'missed' && call.status !== 'missed' && call.status !== 'declined') return false;
    if (filter === 'video' && call.kind !== 'video') return false;
    if (filter === 'group' && !call.isGroup) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      call.conversationTitle.toLowerCase().includes(q) ||
      call.initiatorName.toLowerCase().includes(q)
    );
  });

  const missedCount = callHistory.filter(
    (c) => c.status === 'missed' || c.status === 'declined',
  ).length;

  return (
    <div className="flex-1 min-w-0 h-full bg-[#F8FAFC] dark:bg-[#090E1A] flex flex-col overflow-hidden pb-mobile-nav lg:pb-0 animate-pulse-fade">
      {/* Header */}
      <header className="pt-[max(1.25rem,var(--safe-top))] px-4 sm:px-8 pb-4 bg-white dark:bg-[#111827] border-b border-slate-200 dark:border-slate-800 shrink-0">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
              Calls
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
              {callHistory.length} {callHistory.length === 1 ? 'record' : 'records'}
              {missedCount > 0 ? ` · ${missedCount} missed` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setNewCallModalOpen(true)}
            className="min-h-[42px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New call</span>
          </button>
        </div>

        {/* Search & Filter Row */}
        <div className="max-w-4xl mx-auto mt-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search calls by contact or group…"
              className="w-full pl-9 pr-8 py-2.5 rounded-xl bg-slate-100/80 dark:bg-[#090E1A] border border-transparent focus:border-indigo-500 focus:bg-white dark:focus:bg-[#090E1A] text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-slate-400 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#090E1A] sm:w-72 shrink-0">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'missed', label: 'Missed' },
                { id: 'video', label: 'Video' },
                { id: 'group', label: 'Group' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`min-h-[34px] rounded-lg text-xs font-medium transition-colors cursor-pointer ${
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
      </header>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto px-5 sm:px-8 py-6">
        <div className="max-w-4xl mx-auto space-y-6">
          {/* Live Ongoing Calls Banner */}
          {activeCalls.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-xs font-medium text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">
                Live now
              </h2>
              <div className="space-y-2">
                {activeCalls.map((call) => {
                  const joinedCount = call.participants.filter((p) => p.status === 'joined').length;
                  return (
                    <div
                      key={call.id}
                      className="p-4 rounded-2xl bg-white dark:bg-[#111827] border border-emerald-200 dark:border-emerald-500/30 flex items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar
                          name={call.conversationTitle}
                          src={call.conversationAvatarUrl}
                          size="md"
                          isGroup={call.isGroup}
                        />
                        <div className="min-w-0">
                          <p className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC] truncate flex items-center gap-1">
                            <span className="truncate">{call.conversationTitle}</span>
                            {!call.isGroup && call.conversationVerified && <VerifiedBadge size="xs" />}
                          </p>
                          <p className="text-xs text-emerald-600 dark:text-emerald-400 tabular-nums">
                            {call.kind === 'video' ? 'Video call' : 'Voice call'} · {joinedCount}{' '}
                            {joinedCount === 1 ? 'participant' : 'participants'} active
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onJoinCall(call)}
                        className="min-h-[40px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                      >
                        <PhoneCall className="w-3.5 h-3.5" />
                        <span>Join</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Recent Call History */}
          <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            {loading ? (
              <div className="p-5 space-y-4">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="flex items-center gap-3 animate-pulse">
                    <div className="w-11 h-11 rounded-full bg-slate-200 dark:bg-slate-800" />
                    <div className="flex-1 space-y-2">
                      <div className="h-3.5 w-1/3 rounded bg-slate-200 dark:bg-slate-800" />
                      <div className="h-3 w-1/2 rounded bg-slate-100 dark:bg-slate-800/60" />
                    </div>
                  </div>
                ))}
              </div>
            ) : filteredHistory.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 mx-auto flex items-center justify-center">
                  <Phone className="w-6 h-6" />
                </div>
                <h3 className="mt-4 font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC]">
                  {search ? 'No matching calls' : 'No call history yet'}
                </h3>
                <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-xs mx-auto leading-relaxed">
                  {search
                    ? `No recent calls matched "${search}".`
                    : 'Start a one-to-one or group voice/video call with screen sharing and automatic reconnection.'}
                </p>
                {!search && (
                  <button
                    type="button"
                    onClick={() => setNewCallModalOpen(true)}
                    className="mt-5 min-h-[42px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium cursor-pointer"
                  >
                    Start your first call
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredHistory.map((call) => {
                  const isMissed = call.status === 'missed' || call.status === 'declined';
                  const isLive = call.status === 'ringing' || call.status === 'active';
                  const StatusIcon = isMissed
                    ? PhoneMissed
                    : call.direction === 'outgoing'
                      ? PhoneOutgoing
                      : PhoneIncoming;

                  const statusLabel = isLive
                    ? 'Ongoing'
                    : call.status === 'declined'
                      ? 'Declined'
                      : call.status === 'missed'
                        ? call.direction === 'outgoing'
                          ? 'Unanswered'
                          : 'Missed'
                        : call.durationSec > 0
                          ? formatCallTimer(call.durationSec)
                          : 'Ended';

                  return (
                    <div
                      key={call.id}
                      className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenConversation(call.conversationId)}
                        className="flex items-center gap-3 min-w-0 text-left flex-1 cursor-pointer"
                      >
                        <Avatar
                          name={call.conversationTitle}
                          src={call.conversationAvatarUrl}
                          size="md"
                          isGroup={call.isGroup}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`font-display font-semibold text-sm truncate ${
                                isMissed && call.direction === 'incoming'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-[#0F172A] dark:text-[#F8FAFC]'
                              }`}
                            >
                              {call.conversationTitle}
                            </span>
                            {!call.isGroup && call.conversationVerified && (
                              <VerifiedBadge size="xs" />
                            )}
                            {call.isGroup && (
                              <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            )}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            <StatusIcon
                              className={`w-3.5 h-3.5 shrink-0 ${
                                isMissed
                                  ? 'text-rose-500'
                                  : call.direction === 'outgoing'
                                    ? 'text-indigo-500'
                                    : 'text-emerald-500'
                              }`}
                            />
                            <span>
                              {call.kind === 'video' ? 'Video' : 'Voice'} · {statusLabel} ·{' '}
                              {formatConversationDate(call.startedAt)}
                            </span>
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onStartCall(call.conversationId, 'voice')}
                          className="min-h-[40px] min-w-[40px] rounded-xl text-slate-500 dark:text-slate-400 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 hover:text-indigo-600 dark:hover:text-indigo-400 flex items-center justify-center transition-colors cursor-pointer"
                          title="Voice call"
                          aria-label={`Voice call ${call.conversationTitle}`}
                        >
                          <Phone className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onStartCall(call.conversationId, 'video')}
                          className="min-h-[40px] min-w-[40px] rounded-xl text-slate-500 dark:text-slate-400 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 hover:text-indigo-600 dark:hover:text-indigo-400 flex items-center justify-center transition-colors cursor-pointer"
                          title="Video call"
                          aria-label={`Video call ${call.conversationTitle}`}
                        >
                          <Video className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Start New Call Picker Modal */}
      {newCallModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setNewCallModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl overflow-hidden flex flex-col max-h-[82vh]"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display font-semibold text-base">Start a call</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Choose a contact or group to place a voice or video call
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNewCallModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                aria-label="Close new call dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
              {callableConversations.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Start a 1:1 chat or create a group first to place calls.
                </div>
              ) : (
                callableConversations.map((conv) => (
                  <div
                    key={conv.id}
                    className="px-5 py-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar
                        name={conv.title}
                        src={conv.avatarUrl}
                        size="sm"
                        online={conv.type !== 'group' && conv.otherUser?.online}
                        isGroup={conv.type === 'group'}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate flex items-center gap-1">
                          <span className="truncate">{conv.title}</span>
                          {conv.type === 'dm' && conv.otherUser?.verified && (
                            <VerifiedBadge size="xs" />
                          )}
                        </p>
                        <p className="text-xs text-slate-400 truncate">
                          {conv.type === 'group'
                            ? `Group · ${conv.memberCount} members`
                            : conv.otherUser?.online
                              ? 'Online'
                              : 'Direct chat'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setNewCallModalOpen(false);
                          onStartCall(conv.id, 'voice');
                        }}
                        className="min-h-[38px] min-w-[38px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white text-slate-600 dark:text-slate-300 flex items-center justify-center transition-colors cursor-pointer"
                        title="Start voice call"
                        aria-label={`Voice call ${conv.title}`}
                      >
                        <Phone className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setNewCallModalOpen(false);
                          onStartCall(conv.id, 'video');
                        }}
                        className="min-h-[38px] min-w-[38px] rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white flex items-center justify-center transition-colors cursor-pointer"
                        title="Start video call"
                        aria-label={`Video call ${conv.title}`}
                      >
                        <Video className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
