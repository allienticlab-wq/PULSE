import { memo, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import {
  Check,
  CheckCheck,
  Clock,
  Copy,
  CornerUpLeft,
  Flag,
  Forward,
  Lock,
  MoreHorizontal,
  Pencil,
  Pin,
  SmilePlus,
  Star,
  Timer,
  Trash2,
} from 'lucide-react';
import type { MessageDTO, MessageTickStatus } from '../shared/types.ts';
import { formatMessagePreview, formatMessageTime } from '../lib/offlineQueue.ts';
import { RichMessageContent } from './RichMessageContent.tsx';
import { VerifiedBadge } from './VerifiedBadge.tsx';

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '🙏', '🔥'];

interface MessageBubbleProps {
  message: MessageDTO;
  isOwn: boolean;
  isGroup?: boolean;
  currentUserId: number;
  highlightQuery?: string;
  onReply: (msg: MessageDTO) => void;
  onForward: (msg: MessageDTO) => void;
  onEdit: (msg: MessageDTO) => void;
  onDeleteForMe: (msg: MessageDTO) => void;
  onDeleteForEveryone: (msg: MessageDTO) => void;
  onToggleReaction: (msgId: number, emoji: string) => void;
  onToggleStar: (msgId: number) => void;
  onTogglePin: (msgId: number) => void;
  onVotePoll: (pollId: number, optionId: number) => void;
  onStartDmWithUser?: (userId: number) => void;
  onJumpToMessage?: (msgId: number) => void;
  onReportMessage?: (msg: MessageDTO) => void;
  onOpenMobileSheet?: (msg: MessageDTO) => void;
}

export const MessageTick = memo(function MessageTick({
  status,
  isOwnBubble,
}: {
  status: MessageTickStatus;
  isOwnBubble?: boolean;
}) {
  if (status === 'sending' || status === 'queued') {
    return (
      <span
        className="inline-flex items-center"
        title={status === 'queued' ? 'Queued offline' : 'Sending'}
      >
        <Clock className="w-3.5 h-3.5 opacity-70" />
      </span>
    );
  }
  if (status === 'sent') {
    return (
      <span className="inline-flex items-center" title="Sent">
        <Check className="w-3.5 h-3.5 opacity-75" />
      </span>
    );
  }
  if (status === 'delivered') {
    return (
      <span className="inline-flex items-center" title="Delivered">
        <CheckCheck className="w-3.5 h-3.5 opacity-75" />
      </span>
    );
  }
  return (
    <span className="inline-flex items-center" title="Read">
      <CheckCheck
        className={`w-3.5 h-3.5 ${
          isOwnBubble ? 'text-sky-200 dark:text-sky-200' : 'text-indigo-600 dark:text-indigo-400'
        }`}
      />
    </span>
  );
});

function renderTextWithMentionsAndSearch(
  text: string,
  isOwn: boolean,
  query?: string,
): ReactNode {
  const q = query?.trim();
  const mentionSplit = text.split(/(@[a-zA-Z0-9_.-]{2,32})/g);

  return mentionSplit.map((segment, idx) => {
    const isMention = /^@[a-zA-Z0-9_.-]{2,32}$/.test(segment);
    if (isMention) {
      return (
        <span
          key={`m-${idx}`}
          className={`font-semibold ${
            isOwn
              ? 'text-indigo-100 underline decoration-white/40 underline-offset-2'
              : 'text-indigo-600 dark:text-indigo-400'
          }`}
        >
          {segment}
        </span>
      );
    }

    if (!q) return <span key={`t-${idx}`}>{segment}</span>;

    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const parts = segment.split(new RegExp(`(${escaped})`, 'gi'));
    return (
      <span key={`t-${idx}`}>
        {parts.map((part, pIdx) =>
          part.toLowerCase() === q.toLowerCase() ? (
            <mark
              key={pIdx}
              className="bg-amber-300/80 dark:bg-amber-400/40 text-slate-950 dark:text-white rounded px-0.5"
            >
              {part}
            </mark>
          ) : (
            part
          ),
        )}
      </span>
    );
  });
}

export const MessageBubble = memo(function MessageBubble({
  message,
  isOwn,
  isGroup,
  currentUserId,
  highlightQuery,
  onReply,
  onForward,
  onEdit,
  onDeleteForMe,
  onDeleteForEveryone,
  onToggleReaction,
  onToggleStar,
  onTogglePin,
  onVotePoll,
  onStartDmWithUser,
  onJumpToMessage,
  onReportMessage,
  onOpenMobileSheet,
}: MessageBubbleProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const isDeleted = Boolean(message.deletedForEveryoneAt);
  const isOptimistic = message.id < 0;
  const isRichType = message.type !== 'text';

  const groupedReactions = useMemo(() => {
    return message.reactions.reduce<
      Array<{ emoji: string; count: number; reactedByMe: boolean; names: string[] }>
    >((acc, rx) => {
      const existing = acc.find((item) => item.emoji === rx.emoji);
      if (existing) {
        existing.count += 1;
        existing.names.push(rx.userName);
        if (rx.userId === currentUserId) existing.reactedByMe = true;
      } else {
        acc.push({
          emoji: rx.emoji,
          count: 1,
          reactedByMe: rx.userId === currentUserId,
          names: [rx.userName],
        });
      }
      return acc;
    }, []);
  }, [message.reactions, currentUserId]);

  const renderedText = useMemo(() => {
    if (isDeleted || isRichType) return null;
    return renderTextWithMentionsAndSearch(message.body, isOwn, highlightQuery);
  }, [isDeleted, isRichType, message.body, isOwn, highlightQuery]);

  if (message.type === 'system') {
    return (
      <div id={`msg-${message.id}`} className="pulse-msg-item my-2.5 flex items-center justify-center px-4">
        <p className="text-xs text-slate-500 dark:text-slate-400 text-center">
          <span className="font-medium text-slate-600 dark:text-slate-300">
            {message.senderName}
          </span>{' '}
          {message.body}
        </p>
      </div>
    );
  }

  function handleBubbleClick(e: MouseEvent<HTMLDivElement>) {
    if (isOptimistic || !onOpenMobileSheet) return;
    // Only open native mobile sheet on narrow viewports or touch-primary screens
    const isMobileViewport =
      typeof window !== 'undefined' &&
      (window.innerWidth < 640 || window.matchMedia('(pointer: coarse)').matches);
    if (!isMobileViewport) return;

    // Ignore clicks on interactive controls inside the bubble (buttons, links, video/audio, images)
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, a, audio, video, input, img')) return;
    if (window.getSelection()?.toString()) return;

    onOpenMobileSheet(message);
  }

  function handleCopyText() {
    if (!message.body) return;
    navigator.clipboard?.writeText(message.body).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
    setMenuOpen(false);
  }

  return (
    <div
      id={`msg-${message.id}`}
      className={`pulse-msg-item group flex flex-col ${isOwn ? 'items-end' : 'items-start'} max-w-full`}
      onMouseLeave={() => {
        if (menuOpen) setMenuOpen(false);
        if (pickerOpen) setPickerOpen(false);
      }}
    >
      <div
        className={`relative flex items-center gap-1.5 max-w-[86%] sm:max-w-[74%] lg:max-w-[66%] ${
          isOwn ? 'flex-row-reverse' : 'flex-row'
        }`}
      >
        {/* Main Bubble */}
        <div
          onClick={handleBubbleClick}
          className={`relative px-3.5 py-2.5 rounded-2xl text-[15px] leading-[1.46] break-words transition-transform duration-150 active:scale-[0.99] sm:active:scale-100 ${
            isOwn
              ? 'bg-indigo-600 dark:bg-indigo-500 text-white rounded-br-md shadow-xs shadow-indigo-600/10'
              : 'bg-white dark:bg-[#111827] text-[#0F172A] dark:text-[#F8FAFC] border border-slate-200/90 dark:border-slate-800 rounded-bl-md'
          }`}
        >
          {/* Group Sender Name */}
          {isGroup && !isOwn && (
            <p className="mb-1 text-xs font-display font-semibold text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1">
              <span>{message.senderName}</span>
              {message.senderVerified && <VerifiedBadge size="xs" />}
            </p>
          )}

          {/* Forwarded Kicker */}
          {message.isForwarded && !isDeleted && (
            <div
              className={`mb-1 flex items-center gap-1 text-[11px] font-medium ${
                isOwn ? 'text-indigo-100/85' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Forward className="w-3 h-3" />
              <span>Forwarded</span>
            </div>
          )}

          {/* Reply Preview Inset */}
          {message.replyTo && !isDeleted && (
            <button
              type="button"
              onClick={() => onJumpToMessage?.(message.replyTo!.id)}
              className={`mb-2 w-full text-left px-2.5 py-1.5 rounded-xl text-xs transition-opacity hover:opacity-90 cursor-pointer ${
                isOwn
                  ? 'bg-white/14 text-indigo-50'
                  : 'bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200'
              }`}
            >
              <div className="font-medium truncate flex items-center gap-1">
                <CornerUpLeft className="w-3 h-3 shrink-0 opacity-75" />
                <span className="truncate">{message.replyTo.senderName}</span>
                {message.replyTo.senderVerified && <VerifiedBadge size="xs" />}
              </div>
              <p className="truncate opacity-80 mt-0.5">
                {message.replyTo.deletedForEveryoneAt
                  ? 'Deleted message'
                  : formatMessagePreview(message.replyTo.type, message.replyTo.body)}
              </p>
            </button>
          )}

          {/* Message Body */}
          {isDeleted ? (
            <p
              className={`italic text-sm ${
                isOwn ? 'text-indigo-100/80' : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              This message was deleted
            </p>
          ) : isRichType ? (
            <RichMessageContent
              message={message}
              isOwn={isOwn}
              onVotePoll={onVotePoll}
              onStartDmWithUser={onStartDmWithUser}
            />
          ) : (
            <p className="whitespace-pre-wrap">{renderedText}</p>
          )}

          {/* Quiet Unboxed Footer Metadata */}
          <div
            className={`mt-1 flex items-center justify-end gap-1.5 text-[11px] font-mono tabular-nums ${
              isOwn ? 'text-indigo-100/80' : 'text-slate-400 dark:text-slate-500'
            }`}
          >
            {message.encrypted && !isDeleted && (
              <span title="End-to-end encrypted" className="inline-flex items-center">
                <Lock className="w-2.5 h-2.5" />
              </span>
            )}
            {message.expiresAt && !isDeleted && (
              <span title="Disappearing message" className="inline-flex items-center">
                <Timer className="w-3 h-3" />
              </span>
            )}
            {message.isPinned && !isDeleted && (
              <span title="Pinned" className="inline-flex items-center">
                <Pin className="w-3 h-3" />
              </span>
            )}
            {message.isStarred && !isDeleted && (
              <span title="Starred" className="inline-flex items-center">
                <Star className="w-3 h-3 fill-current" />
              </span>
            )}
            {message.editedAt && !isDeleted && <span>Edited ·</span>}
            <span>{formatMessageTime(message.createdAt)}</span>
            {isOwn && !isDeleted && <MessageTick status={message.status} isOwnBubble />}
          </div>
        </div>

        {/* Desktop Hover Action Bar (mobile uses native bottom sheet on tap) */}
        {!isOptimistic && (
          <div
            className={`relative hidden sm:flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150 ${
              menuOpen || pickerOpen ? 'opacity-100' : ''
            }`}
          >
            {!isDeleted && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setPickerOpen((v) => !v);
                    setMenuOpen(false);
                  }}
                  className="min-h-[34px] min-w-[34px] rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
                  aria-label="React to message"
                  title="React"
                >
                  <SmilePlus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onReply(message)}
                  className="min-h-[34px] min-w-[34px] rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
                  aria-label="Reply to message"
                  title="Reply"
                >
                  <CornerUpLeft className="w-4 h-4" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setMenuOpen((v) => !v);
                setPickerOpen(false);
              }}
              className="min-h-[34px] min-w-[34px] rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
              aria-label="More message actions"
              title="More actions"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {/* Quick Emoji Reaction Picker */}
            {pickerOpen && !isDeleted && (
              <div
                className={`absolute bottom-10 ${
                  isOwn ? 'right-0' : 'left-0'
                } z-30 flex items-center gap-1 px-2 py-1.5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 shadow-lg animate-pulse-fade`}
              >
                {QUICK_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      onToggleReaction(message.id, emoji);
                      setPickerOpen(false);
                    }}
                    className="w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-base flex items-center justify-center transition-transform hover:scale-110 cursor-pointer"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}

            {/* Full Action Dropdown */}
            {menuOpen && (
              <div
                className={`absolute bottom-10 ${
                  isOwn ? 'right-0' : 'left-0'
                } z-30 w-48 py-1.5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 shadow-lg text-xs text-slate-700 dark:text-slate-200 animate-pulse-fade`}
              >
                {!isDeleted && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onReply(message);
                        setMenuOpen(false);
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-center gap-2.5 cursor-pointer"
                    >
                      <CornerUpLeft className="w-3.5 h-3.5 text-slate-400" />
                      <span>Reply</span>
                    </button>
                    {message.type === 'text' && message.body && (
                      <button
                        type="button"
                        onClick={handleCopyText}
                        className="w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-center gap-2.5 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5 text-slate-400" />
                        <span>{copied ? 'Copied' : 'Copy text'}</span>
                      </button>
                    )}
                    {message.type !== 'poll' && (
                      <button
                        type="button"
                        onClick={() => {
                          onForward(message);
                          setMenuOpen(false);
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-center gap-2.5 cursor-pointer"
                      >
                        <Forward className="w-3.5 h-3.5 text-slate-400" />
                        <span>Forward</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onToggleStar(message.id);
                        setMenuOpen(false);
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-center gap-2.5 cursor-pointer"
                    >
                      <Star className="w-3.5 h-3.5 text-slate-400" />
                      <span>{message.isStarred ? 'Unstar message' : 'Star message'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onTogglePin(message.id);
                        setMenuOpen(false);
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-center gap-2.5 cursor-pointer"
                    >
                      <Pin className="w-3.5 h-3.5 text-slate-400" />
                      <span>{message.isPinned ? 'Unpin from chat' : 'Pin to chat'}</span>
                    </button>
                    {isOwn && message.type === 'text' && !message.encrypted && (
                      <button
                        type="button"
                        onClick={() => {
                          onEdit(message);
                          setMenuOpen(false);
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-center gap-2.5 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5 text-slate-400" />
                        <span>Edit message</span>
                      </button>
                    )}
                    <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                  </>
                )}
                {!isOwn && !isDeleted && onReportMessage && (
                  <button
                    type="button"
                    onClick={() => {
                      onReportMessage(message);
                      setMenuOpen(false);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-amber-50 dark:hover:bg-amber-500/10 flex items-center gap-2.5 text-amber-700 dark:text-amber-300 cursor-pointer"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span>Report message</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onDeleteForMe(message);
                    setMenuOpen(false);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-center gap-2.5 text-rose-600 dark:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete for me</span>
                </button>
                {isOwn && !isDeleted && (
                  <button
                    type="button"
                    onClick={() => {
                      onDeleteForEveryone(message);
                      setMenuOpen(false);
                    }}
                    className="w-full px-3 py-2 text-left hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center gap-2.5 text-rose-600 dark:text-rose-400 font-medium cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete for everyone</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Reactions Row */}
      {groupedReactions.length > 0 && !isDeleted && (
        <div
          className={`mt-1 flex flex-wrap items-center gap-1 ${
            isOwn ? 'justify-end' : 'justify-start'
          }`}
        >
          {groupedReactions.map((rx) => (
            <button
              key={rx.emoji}
              type="button"
              title={rx.names.join(', ')}
              onClick={() => onToggleReaction(message.id, rx.emoji)}
              className={`min-h-[26px] px-2 py-0.5 rounded-lg text-xs flex items-center gap-1 border transition-colors active:scale-95 cursor-pointer ${
                rx.reactedByMe
                  ? 'bg-indigo-50 dark:bg-indigo-500/20 border-indigo-200 dark:border-indigo-500/40 text-indigo-700 dark:text-indigo-200'
                  : 'bg-white dark:bg-[#111827] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <span>{rx.emoji}</span>
              <span className="font-mono text-[11px] tabular-nums">{rx.count}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
});
