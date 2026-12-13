import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  Ban,
  Copy,
  CornerUpLeft,
  Flag,
  Forward,
  Info,
  Lock,
  Mic,
  MoreVertical,
  Palette,
  Paperclip,
  Pencil,
  Phone,
  PhoneCall,
  Pin,
  Search,
  SendHorizontal,
  Smile,
  Star,
  Timer,
  Trash2,
  Video,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  CallKind,
  CallSessionDTO,
  ContactCardMetadata,
  ConversationSummaryDTO,
  LocationMetadata,
  MediaAttachmentDTO,
  MessageDTO,
  MessageType,
  UserProfile,
} from '../shared/types.ts';
import {
  formatDateDivider,
  formatLastSeen,
  formatMessagePreview,
} from '../lib/offlineQueue.ts';
import {
  compressImageIfNeeded,
  formatDurationMs,
  formatFileSize,
  uploadMediaResumable,
} from '../lib/mediaUpload.ts';
import type { StickerGifItem } from '../lib/stickers.ts';
import { formatDisappearingTtl } from '../lib/e2ee.ts';
import { DEFAULT_WALLPAPER_ID, resolveThreadWallpaper } from '../lib/wallpapers.ts';
import { Avatar } from './Avatar.tsx';
import { MessageBubble, QUICK_REACTIONS } from './MessageBubble.tsx';
import {
  AttachmentMenu,
  ContactShareModal,
  LocationShareModal,
  PollBuilderModal,
  StickerGifPicker,
} from './ComposerExtras.tsx';

export interface RichMessagePayload {
  type: MessageType;
  body: string;
  replyTo: MessageDTO | null;
  uploadId?: string | null;
  attachment?: MediaAttachmentDTO | null;
  metadata?: Record<string, unknown> | null;
  mentions?: string[];
}

interface ChatThreadProps {
  conversation: ConversationSummaryDTO;
  messages: MessageDTO[];
  loadingMessages: boolean;
  hasMoreHistory: boolean;
  currentUser: UserProfile;
  typingUserIds: number[];
  socketConnected: boolean;
  queuedCount: number;
  draftText: string;
  onDraftChange: (text: string) => void;
  onSendMessage: (body: string, replyTo: MessageDTO | null, mentions?: string[]) => void;
  onSendRichMessage: (payload: RichMessagePayload) => void;
  onCreatePoll: (payload: {
    question: string;
    options: string[];
    allowMultiple: boolean;
  }) => Promise<void>;
  onVotePoll: (pollId: number, optionId: number) => void;
  onStartDmWithUser: (userId: number) => void;
  onEditMessage: (messageId: number, newBody: string) => Promise<void>;
  onDeleteForMe: (msg: MessageDTO) => void;
  onDeleteForEveryone: (msg: MessageDTO) => void;
  onForwardMessage: (msg: MessageDTO) => void;
  onToggleReaction: (msgId: number, emoji: string) => void;
  onToggleStar: (msgId: number) => void;
  onTogglePin: (msgId: number) => void;
  onTypingActivity: () => void;
  onLoadEarlier: () => void;
  onBackMobile: () => void;
  onToggleInfoDrawer: () => void;
  infoDrawerOpen: boolean;
  activeCallInThread?: CallSessionDTO | null;
  onStartCall: (conversationId: number, kind: CallKind) => void;
  onJoinCall: (call: CallSessionDTO) => void;
  isE2eeActive?: boolean;
  onOpenSafetyNumber?: () => void;
  onOpenWallpaperPicker?: () => void;
  onUnblockContact?: (userId: number) => void;
  onReportMessage?: (msg: MessageDTO) => void;
}

interface MessageFeedListProps {
  messages: MessageDTO[];
  currentUserId: number;
  isGroup: boolean;
  hasCustomWallpaper: boolean;
  highlightQuery: string;
  onReply: (msg: MessageDTO) => void;
  onForward: (msg: MessageDTO) => void;
  onEdit: (msg: MessageDTO) => void;
  onDeleteForMe: (msg: MessageDTO) => void;
  onDeleteForEveryone: (msg: MessageDTO) => void;
  onToggleReaction: (msgId: number, emoji: string) => void;
  onToggleStar: (msgId: number) => void;
  onTogglePin: (msgId: number) => void;
  onVotePoll: (pollId: number, optionId: number) => void;
  onStartDmWithUser: (userId: number) => void;
  onJumpToMessage: (msgId: number) => void;
  onReportMessage?: (msg: MessageDTO) => void;
  onOpenMobileSheet: (msg: MessageDTO) => void;
}

// Isolated & memoized feed list so typing in the composer causes ZERO re-renders of messages
const MessageFeedList = memo(function MessageFeedList({
  messages,
  currentUserId,
  isGroup,
  hasCustomWallpaper,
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
}: MessageFeedListProps) {
  return (
    <>
      {messages.map((msg, idx) => {
        const prev = messages[idx - 1];
        const currentDay = new Date(msg.createdAt).toDateString();
        const prevDay = prev ? new Date(prev.createdAt).toDateString() : null;
        const showDateDivider = currentDay !== prevDay;

        return (
          <div key={msg.clientMsgId || msg.id}>
            {showDateDivider && (
              <div className="my-4 flex items-center justify-center">
                <span
                  className={`text-[11px] font-medium ${
                    hasCustomWallpaper
                      ? 'px-2.5 py-0.5 rounded-lg bg-white/80 dark:bg-[#0F172A]/80 border border-slate-200/70 dark:border-slate-800/70 text-slate-600 dark:text-slate-300'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {formatDateDivider(msg.createdAt)}
                </span>
              </div>
            )}
            <MessageBubble
              message={msg}
              isOwn={msg.senderId === currentUserId}
              isGroup={isGroup}
              currentUserId={currentUserId}
              highlightQuery={highlightQuery}
              onReply={onReply}
              onForward={onForward}
              onEdit={onEdit}
              onDeleteForMe={onDeleteForMe}
              onDeleteForEveryone={onDeleteForEveryone}
              onToggleReaction={onToggleReaction}
              onToggleStar={onToggleStar}
              onTogglePin={onTogglePin}
              onVotePoll={onVotePoll}
              onStartDmWithUser={onStartDmWithUser}
              onJumpToMessage={onJumpToMessage}
              onReportMessage={onReportMessage}
              onOpenMobileSheet={onOpenMobileSheet}
            />
          </div>
        );
      })}
    </>
  );
});

export function ChatThread({
  conversation,
  messages,
  loadingMessages,
  hasMoreHistory,
  currentUser,
  typingUserIds,
  socketConnected,
  queuedCount,
  draftText,
  onDraftChange,
  onSendMessage,
  onSendRichMessage,
  onCreatePoll,
  onVotePoll,
  onStartDmWithUser,
  onEditMessage,
  onDeleteForMe,
  onDeleteForEveryone,
  onForwardMessage,
  onToggleReaction,
  onToggleStar,
  onTogglePin,
  onTypingActivity,
  onLoadEarlier,
  onBackMobile,
  onToggleInfoDrawer,
  infoDrawerOpen,
  activeCallInThread,
  onStartCall,
  onJoinCall,
  isE2eeActive,
  onOpenSafetyNumber,
  onOpenWallpaperPicker,
  onUnblockContact,
  onReportMessage,
}: ChatThreadProps) {
  // Local zero-lag composer buffer (debounced to App/localStorage so typing never re-renders the full app)
  const [composerText, setComposerText] = useState(draftText);
  const draftDebounceRef = useRef<number | null>(null);
  const lastSyncedDraftRef = useRef<string>(draftText);
  const onDraftChangeRef = useRef(onDraftChange);
  onDraftChangeRef.current = onDraftChange;

  const [replyTarget, setReplyTarget] = useState<MessageDTO | null>(null);
  const [editingMessage, setEditingMessage] = useState<MessageDTO | null>(null);
  const [editText, setEditText] = useState('');
  const [threadSearchOpen, setThreadSearchOpen] = useState(false);
  const [threadSearchQuery, setThreadSearchQuery] = useState('');
  const [activePinIndex, setActivePinIndex] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileActionMessage, setMobileActionMessage] = useState<MessageDTO | null>(null);
  const [showScrollDown, setShowScrollDown] = useState(false);

  // Phase 2 composer overlays & upload/recording states
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [stickerPickerOpen, setStickerPickerOpen] = useState(false);
  const [pollModalOpen, setPollModalOpen] = useState(false);
  const [locationModalOpen, setLocationModalOpen] = useState(false);
  const [contactModalOpen, setContactModalOpen] = useState(false);

  const [uploadState, setUploadState] = useState<{
    fileName: string;
    percent: number;
    note?: string;
  } | null>(null);
  const [composerError, setComposerError] = useState<string | null>(null);

  // Voice Note recording state
  const [recording, setRecording] = useState(false);
  const [recordingMs, setRecordingMs] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordStartRef = useRef<number>(0);
  const recordTimerRef = useRef<number | null>(null);
  const discardRecordingRef = useRef<boolean>(false);

  // @mention autocomplete
  const [mentionIndex, setMentionIndex] = useState(0);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const photoVideoInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const prevConvIdRef = useRef<number>(conversation.id);
  const prevLastMsgKeyRef = useRef<string | null>(null);
  const isNearBottomRef = useRef<boolean>(true);
  const resizeRafRef = useRef<number | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number; time: number } | null>(null);

  const isGroup = conversation.type === 'group';
  const activeWallpaper = resolveThreadWallpaper(
    conversation.chatWallpaper,
    currentUser.chatWallpaper,
  );
  const hasCustomWallpaper = activeWallpaper.id !== DEFAULT_WALLPAPER_ID;

  function stopVoiceStreams() {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
  }

  // Cleanup recorder & pending timers on unmount
  useEffect(() => {
    return () => {
      if (draftDebounceRef.current) {
        window.clearTimeout(draftDebounceRef.current);
        draftDebounceRef.current = null;
      }
      if (resizeRafRef.current) {
        window.cancelAnimationFrame(resizeRafRef.current);
      }
      discardRecordingRef.current = true;
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      stopVoiceStreams();
    };
  }, []);

  // Sync local composer buffer when switching conversations
  useEffect(() => {
    if (prevConvIdRef.current !== conversation.id) {
      if (draftDebounceRef.current) {
        window.clearTimeout(draftDebounceRef.current);
        draftDebounceRef.current = null;
      }
      setComposerText(draftText);
      lastSyncedDraftRef.current = draftText;
      setReplyTarget(null);
      setEditingMessage(null);
      setEditText('');
      setThreadSearchOpen(false);
      setThreadSearchQuery('');
      setActivePinIndex(0);
      setAttachMenuOpen(false);
      setStickerPickerOpen(false);
      setMobileMenuOpen(false);
      setMobileActionMessage(null);
      setComposerError(null);
      setShowScrollDown(false);
      prevConvIdRef.current = conversation.id;
      prevLastMsgKeyRef.current = null;
      isNearBottomRef.current = true;
    }
  }, [conversation.id, draftText]);

  // If parent loads an initial saved server draft while composer is empty & untouched, apply it
  useEffect(() => {
    if (draftText !== lastSyncedDraftRef.current) {
      if (draftText === '' && composerText === '') {
        lastSyncedDraftRef.current = '';
      } else if (!composerText && draftText) {
        setComposerText(draftText);
        lastSyncedDraftRef.current = draftText;
      }
    }
  }, [draftText, composerText]);

  const updateComposerText = useCallback((nextText: string) => {
    setComposerText(nextText);
    if (draftDebounceRef.current) {
      window.clearTimeout(draftDebounceRef.current);
    }
    draftDebounceRef.current = window.setTimeout(() => {
      draftDebounceRef.current = null;
      lastSyncedDraftRef.current = nextText;
      onDraftChangeRef.current(nextText);
    }, 360);
  }, []);

  const flushDraftNow = useCallback(() => {
    if (draftDebounceRef.current) {
      window.clearTimeout(draftDebounceRef.current);
      draftDebounceRef.current = null;
      lastSyncedDraftRef.current = composerText;
      onDraftChangeRef.current(composerText);
    }
  }, [composerText]);

  // Smooth rAF textarea auto-resize without synchronous layout thrashing
  const activeInputValue = editingMessage ? editText : composerText;
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    if (resizeRafRef.current) {
      window.cancelAnimationFrame(resizeRafRef.current);
    }
    resizeRafRef.current = window.requestAnimationFrame(() => {
      resizeRafRef.current = null;
      if (!activeInputValue) {
        if (el.style.height !== '44px') el.style.height = '44px';
        return;
      }
      el.style.height = '44px';
      const nextHeight = Math.min(Math.max(el.scrollHeight, 44), 136);
      el.style.height = `${nextHeight}px`;
    });
  }, [activeInputValue, conversation.id]);

  // Smart scroll to bottom: instant on thread open, smooth on new message (only if own message or near bottom)
  useEffect(() => {
    const lastMsg = messages[messages.length - 1];
    const lastKey = lastMsg ? `${lastMsg.clientMsgId || lastMsg.id}` : null;
    const prevKey = prevLastMsgKeyRef.current;

    if (lastKey && lastKey !== prevKey) {
      const isInitialLoad = prevKey === null;
      const isOwnLatest = lastMsg?.senderId === currentUser.id;
      if (isInitialLoad || isOwnLatest || isNearBottomRef.current) {
        bottomRef.current?.scrollIntoView({
          behavior: isInitialLoad ? 'auto' : 'smooth',
        });
      }
      prevLastMsgKeyRef.current = lastKey;
    }
  }, [messages, conversation.id, currentUser.id]);

  const handleFeedScroll = useCallback(() => {
    const el = feedRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 160;
    const shouldShow = distanceFromBottom > 280;
    setShowScrollDown((prev) => (prev === shouldShow ? prev : shouldShow));
  }, []);

  const scrollToBottom = useCallback(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    setShowScrollDown(false);
    isNearBottomRef.current = true;
  }, []);

  const pinnedList = conversation.pinnedMessages ?? [];
  const activePinned = pinnedList[activePinIndex % Math.max(pinnedList.length, 1)] ?? null;

  const displayedMessages = useMemo(() => {
    const q = threadSearchQuery.trim().toLowerCase();
    if (!q) return messages;
    return messages.filter(
      (m) =>
        !m.deletedForEveryoneAt &&
        (m.body.toLowerCase().includes(q) ||
          (m.poll?.question.toLowerCase().includes(q) ?? false)),
    );
  }, [messages, threadSearchQuery]);

  // @mention candidate matching (active in group conversations)
  const mentionMatch =
    isGroup && !editingMessage ? composerText.match(/(?:^|\s)@([a-zA-Z0-9_.-]{0,24})$/) : null;
  const mentionQuery = mentionMatch ? mentionMatch[1].toLowerCase() : null;
  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null) return [];
    return conversation.members
      .filter((m) => m.userId !== currentUser.id)
      .filter(
        (m) =>
          (m.username && m.username.toLowerCase().includes(mentionQuery)) ||
          m.displayName.toLowerCase().includes(mentionQuery),
      )
      .slice(0, 5);
  }, [mentionQuery, conversation.members, currentUser.id]);

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionQuery]);

  function insertMention(member: ConversationSummaryDTO['members'][number]) {
    const handle = member.username || member.displayName.replace(/\s+/g, '_').toLowerCase();
    const replaced = composerText.replace(/@([a-zA-Z0-9_.-]{0,24})$/, `@${handle} `);
    updateComposerText(replaced);
    composerRef.current?.focus();
  }

  function extractMentionsFromBody(body: string): string[] {
    const found = new Set<string>();
    const matches = body.match(/@([a-zA-Z0-9_.-]{2,32})/g) ?? [];
    for (const raw of matches) {
      found.add(raw.slice(1).toLowerCase());
    }
    return Array.from(found);
  }

  const jumpToMessage = useCallback((msgId: number) => {
    const el = document.getElementById(`msg-${msgId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, []);

  const handleReplyFromBubble = useCallback((target: MessageDTO) => {
    setEditingMessage(null);
    setReplyTarget(target);
    composerRef.current?.focus();
  }, []);

  const handleEditFromBubble = useCallback((target: MessageDTO) => {
    setReplyTarget(null);
    setEditingMessage(target);
    setEditText(target.body);
    composerRef.current?.focus();
  }, []);

  const handleOpenMobileSheet = useCallback((msg: MessageDTO) => {
    setMobileActionMessage(msg);
  }, []);

  async function handleFileSelected(file: File | undefined, forceDocument = false) {
    if (!file) return;
    setComposerError(null);

    try {
      let uploadBlob: Blob = file;
      let fileName = file.name;
      let mimeType = file.type || 'application/octet-stream';
      let width: number | null = null;
      let height: number | null = null;
      let note: string | undefined;

      if (!forceDocument && mimeType.startsWith('image/')) {
        const compressed = await compressImageIfNeeded(file);
        uploadBlob = compressed.blob;
        fileName = compressed.fileName;
        mimeType = compressed.mimeType;
        width = compressed.width;
        height = compressed.height;
        if (compressed.savedBytes > 1024) {
          note = `Compressed · saved ${formatFileSize(compressed.savedBytes)}`;
        }
      }

      setUploadState({ fileName, percent: 5, note });

      const attachment = await uploadMediaResumable({
        blob: uploadBlob,
        fileName,
        mimeType,
        width,
        height,
        onProgress: (percent) => {
          setUploadState((prev) => (prev ? { ...prev, percent } : null));
        },
      });

      const msgType: MessageType = forceDocument
        ? 'file'
        : mimeType.startsWith('image/')
          ? 'image'
          : mimeType.startsWith('video/')
            ? 'video'
            : mimeType.startsWith('audio/')
              ? 'audio'
              : 'file';

      const caption = composerText.trim();
      if (caption) {
        if (draftDebounceRef.current) {
          window.clearTimeout(draftDebounceRef.current);
          draftDebounceRef.current = null;
        }
        setComposerText('');
        lastSyncedDraftRef.current = '';
      }
      onSendRichMessage({
        type: msgType,
        body: caption,
        replyTo: replyTarget,
        uploadId: attachment.uploadId,
        attachment,
        mentions: extractMentionsFromBody(caption),
      });
      setReplyTarget(null);
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'Upload failed. Please try again.');
    } finally {
      setUploadState(null);
    }
  }

  async function startVoiceRecording() {
    setComposerError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setComposerError('Voice recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const chosenMime = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      discardRecordingRef.current = false;
      recordStartRef.current = Date.now();

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const durationMs = Math.max(500, Date.now() - recordStartRef.current);
        const chunks = [...audioChunksRef.current];
        const finalMime = (recorder.mimeType || chosenMime || 'audio/webm').split(';')[0];
        stopVoiceStreams();
        setRecording(false);
        setRecordingMs(0);

        if (discardRecordingRef.current || chunks.length === 0) return;

        const blob = new Blob(chunks, { type: finalMime });
        const ext = finalMime.includes('mp4') ? 'm4a' : finalMime.includes('ogg') ? 'ogg' : 'webm';
        const fileName = `voice-note-${Date.now()}.${ext}`;

        try {
          setUploadState({ fileName: 'Voice note', percent: 10 });
          const attachment = await uploadMediaResumable({
            blob,
            fileName,
            mimeType: finalMime,
            durationMs,
            onProgress: (percent) => {
              setUploadState((prev) => (prev ? { ...prev, percent } : null));
            },
          });
          onSendRichMessage({
            type: 'audio',
            body: '',
            replyTo: replyTarget,
            uploadId: attachment.uploadId,
            attachment,
          });
          setReplyTarget(null);
        } catch (err) {
          setComposerError(
            err instanceof Error ? err.message : 'Could not send voice note. Please retry.',
          );
        } finally {
          setUploadState(null);
        }
      };

      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordingMs(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingMs(Date.now() - recordStartRef.current);
      }, 200);
    } catch {
      setComposerError('Microphone permission was denied. Allow mic access to send voice notes.');
    }
  }

  function finishVoiceRecording(discard: boolean) {
    discardRecordingRef.current = discard;
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    } else {
      stopVoiceStreams();
      setRecording(false);
      setRecordingMs(0);
    }
  }

  function handleSelectStickerOrGif(item: StickerGifItem) {
    onSendRichMessage({
      type: item.kind,
      body: item.label,
      replyTo: replyTarget,
      metadata: {
        packId: item.kind === 'gif' ? 'pulse-gifs' : 'pulse-nordic',
        itemId: item.id,
        label: item.label,
        kind: item.kind,
      },
    });
    setReplyTarget(null);
  }

  function handleShareLocation(loc: LocationMetadata) {
    onSendRichMessage({
      type: 'location',
      body: loc.label,
      replyTo: replyTarget,
      metadata: { ...loc },
    });
    setReplyTarget(null);
  }

  function handleShareContact(contact: ContactCardMetadata) {
    onSendRichMessage({
      type: 'contact',
      body: contact.displayName,
      replyTo: replyTarget,
      metadata: { ...contact },
    });
    setReplyTarget(null);
  }

  async function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault();
    if (editingMessage) {
      const trimmed = editText.trim();
      if (!trimmed) return;
      await onEditMessage(editingMessage.id, trimmed);
      setEditingMessage(null);
      setEditText('');
      return;
    }

    const trimmed = composerText.trim();
    if (!trimmed) return;
    if (draftDebounceRef.current) {
      window.clearTimeout(draftDebounceRef.current);
      draftDebounceRef.current = null;
    }
    setComposerText('');
    lastSyncedDraftRef.current = '';
    const mentions = extractMentionsFromBody(trimmed);
    onSendMessage(trimmed, replyTarget, mentions);
    setReplyTarget(null);
    composerRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;

    if (mentionCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionIndex((i) => (i + 1) % mentionCandidates.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionIndex((i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length);
        return;
      }
      if (e.key === 'Tab' || e.key === 'Enter') {
        e.preventDefault();
        insertMention(mentionCandidates[mentionIndex % mentionCandidates.length]);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      // On mobile touch keyboards, Enter inserts newline naturally unless on desktop
      const isCoarsePointer =
        typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
      if (!isCoarsePointer) {
        e.preventDefault();
        handleSubmit();
      }
    } else if (e.key === 'Escape') {
      if (editingMessage) {
        setEditingMessage(null);
        setEditText('');
      } else if (replyTarget) {
        setReplyTarget(null);
      } else {
        setAttachMenuOpen(false);
        setStickerPickerOpen(false);
        setMobileMenuOpen(false);
      }
    }
  }

  // Left-edge swipe-right back gesture on mobile touchscreens
  function handleTouchStart(e: React.TouchEvent<HTMLElement>) {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    if (touch.clientX <= 28) {
      swipeStartRef.current = { x: touch.clientX, y: touch.clientY, time: Date.now() };
    } else {
      swipeStartRef.current = null;
    }
  }

  function handleTouchEnd(e: React.TouchEvent<HTMLElement>) {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || e.changedTouches.length !== 1) return;
    const touch = e.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = Math.abs(touch.clientY - start.y);
    const dt = Date.now() - start.time;
    if (dx > 72 && dy < 55 && dt < 450) {
      onBackMobile();
    }
  }

  const otherTypingIds = typingUserIds.filter((uid) => uid !== currentUser.id);
  const isTypingOther = otherTypingIds.length > 0;
  const onlineGroupCount = isGroup
    ? conversation.members.filter((m) => m.online).length
    : 0;

  let subtitle = '';
  if (conversation.type === 'self') {
    subtitle = 'Personal notes · Synced across devices';
  } else if (isGroup) {
    if (isTypingOther) {
      const typer = conversation.members.find((m) => m.userId === otherTypingIds[0]);
      subtitle = typer ? `${typer.displayName} is typing…` : 'Someone is typing…';
    } else {
      subtitle = `${conversation.memberCount} ${
        conversation.memberCount === 1 ? 'member' : 'members'
      }${onlineGroupCount > 0 ? ` · ${onlineGroupCount} online` : ''}`;
    }
  } else if (isTypingOther) {
    subtitle = 'Typing…';
  } else if (conversation.otherUser?.online) {
    subtitle = 'Online';
  } else {
    subtitle = formatLastSeen(conversation.otherUser?.lastSeenAt ?? '');
  }

  const mobileSheetIsOwn = mobileActionMessage?.senderId === currentUser.id;
  const mobileSheetIsDeleted = Boolean(mobileActionMessage?.deletedForEveryoneAt);

  return (
    <section
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className="relative flex-1 min-w-0 h-full flex flex-col bg-[#F8FAFC] dark:bg-[#090E1A] animate-pulse-thread lg:animate-none"
    >
      {/* Hidden File Inputs */}
      <input
        ref={photoVideoInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
        className="hidden"
        onChange={(e) => {
          handleFileSelected(e.target.files?.[0], false);
          e.target.value = '';
        }}
      />
      <input
        ref={docInputRef}
        type="file"
        accept=".pdf,.txt,.csv,.json,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
        className="hidden"
        onChange={(e) => {
          handleFileSelected(e.target.files?.[0], true);
          e.target.value = '';
        }}
      />

      {/* Thread Header */}
      <header className="pt-safe min-h-[56px] sm:h-16 px-2.5 sm:px-5 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md border-b border-slate-200/90 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0 z-20">
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={onBackMobile}
            className="lg:hidden min-h-[44px] min-w-[44px] -ml-1 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition-transform cursor-pointer shrink-0"
            aria-label="Back to chats"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={onToggleInfoDrawer}
            className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 text-left hover:opacity-90 active:opacity-80 transition-opacity cursor-pointer py-1"
          >
            <Avatar
              name={conversation.title}
              src={conversation.avatarUrl}
              size="sm"
              online={!isGroup && conversation.otherUser?.online}
              isSelfNotes={conversation.type === 'self'}
              isGroup={isGroup}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <h2 className="font-display font-semibold text-[15px] text-[#0F172A] dark:text-[#F8FAFC] truncate">
                  {conversation.title}
                </h2>
                {conversation.type === 'dm' && isE2eeActive && (
                  <Lock
                    className="sm:hidden w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0"
                    aria-label="End-to-end encrypted"
                  />
                )}
              </div>
              <p
                className={`text-xs truncate tabular-nums flex items-center gap-1.5 ${
                  isTypingOther
                    ? 'text-indigo-600 dark:text-indigo-400 font-medium'
                    : !isGroup && conversation.otherUser?.online
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <span className="truncate">{subtitle}</span>
                {conversation.disappearingTtlSec > 0 && (
                  <span
                    className="inline-flex items-center gap-0.5 text-indigo-600 dark:text-indigo-400 shrink-0"
                    title="Disappearing messages active"
                  >
                    · <Timer className="w-3 h-3" />
                    {formatDisappearingTtl(conversation.disappearingTtlSec)}
                  </span>
                )}
              </p>
            </div>
          </button>
        </div>

        <div className="relative flex items-center gap-0.5 sm:gap-1 shrink-0">
          {conversation.type === 'dm' && isE2eeActive && onOpenSafetyNumber && (
            <button
              type="button"
              onClick={onOpenSafetyNumber}
              className="hidden sm:flex min-h-[40px] min-w-[40px] rounded-xl items-center justify-center text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/15 transition-colors cursor-pointer"
              aria-label="Verify end-to-end encryption safety number"
              title="End-to-end encrypted · Verify safety number"
            >
              <Lock className="w-4 h-4" />
            </button>
          )}
          {conversation.type !== 'self' && (
            <>
              <button
                type="button"
                disabled={Boolean(conversation.isBlockedByMe || conversation.isBlockedByOther)}
                onClick={() => onStartCall(conversation.id, 'voice')}
                className="min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/20 dark:hover:text-indigo-300 active:scale-95 transition-all cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                aria-label={isGroup ? 'Start group voice call' : 'Start voice call'}
                title={isGroup ? 'Group voice call' : 'Voice call'}
              >
                <Phone className="w-[18px] h-[18px] sm:w-4 sm:h-4" />
              </button>
              <button
                type="button"
                disabled={Boolean(conversation.isBlockedByMe || conversation.isBlockedByOther)}
                onClick={() => onStartCall(conversation.id, 'video')}
                className="min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/20 dark:hover:text-indigo-300 active:scale-95 transition-all cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                aria-label={isGroup ? 'Start group video call' : 'Start video call'}
                title={isGroup ? 'Group video call' : 'Video call'}
              >
                <Video className="w-[18px] h-[18px] sm:w-4 sm:h-4" />
              </button>
            </>
          )}

          {/* Desktop inline secondary actions */}
          {onOpenWallpaperPicker && (
            <button
              type="button"
              onClick={onOpenWallpaperPicker}
              className={`hidden sm:flex min-h-[40px] min-w-[40px] rounded-xl items-center justify-center transition-colors cursor-pointer ${
                hasCustomWallpaper
                  ? 'text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-500/15'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
              aria-label="Choose chat wallpaper"
              title={`Chat wallpaper · ${activeWallpaper.name}`}
            >
              <Palette className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setThreadSearchOpen((v) => !v);
              if (threadSearchOpen) setThreadSearchQuery('');
            }}
            className={`hidden sm:flex min-h-[40px] min-w-[40px] rounded-xl items-center justify-center transition-colors cursor-pointer ${
              threadSearchOpen
                ? 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300'
                : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
            aria-label="Search in conversation"
            title="Search in thread"
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleInfoDrawer}
            className={`hidden sm:flex min-h-[40px] min-w-[40px] rounded-xl items-center justify-center transition-colors cursor-pointer ${
              infoDrawerOpen
                ? 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300'
                : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
            aria-label="Conversation info"
            title={isGroup ? 'Group info & members' : 'Conversation info'}
          >
            <Info className="w-4 h-4" />
          </button>

          {/* Clean Mobile Overflow Menu (keeps contact name uncluttered on phones) */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="sm:hidden min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition-transform cursor-pointer"
            aria-label="More chat options"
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
              <div className="sm:hidden absolute right-0 top-12 z-30 w-56 py-1.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 shadow-2xl text-sm text-slate-700 dark:text-slate-200 animate-pulse-fade">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setThreadSearchOpen((v) => !v);
                    if (threadSearchOpen) setThreadSearchQuery('');
                  }}
                  className="w-full min-h-[44px] px-4 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-center gap-3 cursor-pointer"
                >
                  <Search className="w-4 h-4 text-slate-400" />
                  <span>Search in chat</span>
                </button>
                {onOpenWallpaperPicker && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenWallpaperPicker();
                    }}
                    className="w-full min-h-[44px] px-4 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-center gap-3 cursor-pointer"
                  >
                    <Palette className="w-4 h-4 text-slate-400" />
                    <span>Chat wallpaper</span>
                  </button>
                )}
                {conversation.type === 'dm' && isE2eeActive && onOpenSafetyNumber && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      onOpenSafetyNumber();
                    }}
                    className="w-full min-h-[44px] px-4 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-center gap-3 text-emerald-600 dark:text-emerald-400 cursor-pointer"
                  >
                    <Lock className="w-4 h-4" />
                    <span>Verify encryption</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onToggleInfoDrawer();
                  }}
                  className="w-full min-h-[44px] px-4 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/80 flex items-center gap-3 cursor-pointer"
                >
                  <Info className="w-4 h-4 text-slate-400" />
                  <span>{isGroup ? 'Group info & members' : 'Contact info'}</span>
                </button>
              </div>
            </>
          )}
        </div>
      </header>

      {/* Live Active Call Join Banner */}
      {activeCallInThread && (
        <div className="px-4 py-2.5 bg-emerald-50 dark:bg-emerald-500/10 border-b border-emerald-200 dark:border-emerald-500/30 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <PhoneCall className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-medium text-emerald-900 dark:text-emerald-200 truncate">
                {activeCallInThread.kind === 'video' ? 'Live video call' : 'Live voice call'}
                {' · '}
                <span className="tabular-nums">
                  {activeCallInThread.participants.filter((p) => p.status === 'joined').length}{' '}
                  active
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onJoinCall(activeCallInThread)}
            className="min-h-[36px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-xs font-medium shrink-0 cursor-pointer transition-all"
          >
            Join call
          </button>
        </div>
      )}

      {/* In-Thread Search Bar */}
      {threadSearchOpen && (
        <div className="px-4 py-2 bg-white dark:bg-[#111827] border-b border-slate-200 dark:border-slate-800 flex items-center gap-2 shrink-0 animate-pulse-fade">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            autoFocus
            value={threadSearchQuery}
            onChange={(e) => setThreadSearchQuery(e.target.value)}
            placeholder="Find messages or polls in this chat…"
            className="flex-1 bg-transparent text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-slate-400 focus:outline-none"
          />
          {threadSearchQuery && (
            <span className="text-xs font-mono tabular-nums text-slate-400 shrink-0">
              {displayedMessages.length} found
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              setThreadSearchOpen(false);
              setThreadSearchQuery('');
            }}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            aria-label="Close thread search"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Pinned Message Banner */}
      {activePinned && (
        <div className="px-4 py-2 bg-white/95 dark:bg-[#111827]/95 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              jumpToMessage(activePinned.id);
              if (pinnedList.length > 1) {
                setActivePinIndex((i) => (i + 1) % pinnedList.length);
              }
            }}
            className="flex items-center gap-2.5 min-w-0 text-left flex-1 cursor-pointer"
          >
            <Pin className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <div className="min-w-0">
              <span className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                Pinned message
                {pinnedList.length > 1
                  ? ` · ${(activePinIndex % pinnedList.length) + 1} of ${pinnedList.length}`
                  : ''}
              </span>
              <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                {formatMessagePreview(activePinned.type, activePinned.body)}
              </p>
            </div>
          </button>
          <button
            type="button"
            onClick={() => onTogglePin(activePinned.id)}
            className="text-xs text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 px-2.5 py-1.5 rounded-lg cursor-pointer whitespace-nowrap"
          >
            Unpin
          </button>
        </div>
      )}

      {/* Offline / Queue Recovery Banner */}
      {(!socketConnected || queuedCount > 0) && (
        <div className="px-4 py-2 bg-amber-50 dark:bg-amber-500/10 border-b border-amber-200 dark:border-amber-500/30 flex items-center justify-center gap-2 text-xs text-amber-800 dark:text-amber-300 shrink-0">
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>
            {!socketConnected
              ? 'Reconnecting to Pulse… messages are queued locally and will send automatically.'
              : `Syncing ${queuedCount} queued ${queuedCount === 1 ? 'message' : 'messages'}…`}
          </span>
        </div>
      )}

      {/* Messages Feed */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <div
          ref={feedRef}
          onScroll={handleFeedScroll}
          className={`pulse-scroll flex-1 overflow-y-auto px-3 sm:px-6 py-4 sm:py-5 space-y-2 ${activeWallpaper.className}`}
        >
          {hasMoreHistory && !threadSearchQuery && (
            <div className="flex justify-center pb-2">
              <button
                type="button"
                onClick={onLoadEarlier}
                className="min-h-[36px] px-4 py-1.5 rounded-xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 active:scale-95 transition-transform cursor-pointer"
              >
                Load earlier messages
              </button>
            </div>
          )}

          {loadingMessages ? (
            <div className="space-y-4 py-6">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className={`flex ${i % 2 === 0 ? 'justify-end' : 'justify-start'} animate-pulse`}
                >
                  <div className="h-14 w-56 rounded-2xl bg-slate-200/80 dark:bg-slate-800/80" />
                </div>
              ))}
            </div>
          ) : displayedMessages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-6 py-12">
              <Avatar
                name={conversation.title}
                src={conversation.avatarUrl}
                size="lg"
                isSelfNotes={conversation.type === 'self'}
                isGroup={isGroup}
              />
              <h3 className="mt-4 font-display text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                {threadSearchQuery ? 'No matching messages' : conversation.title}
              </h3>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 max-w-xs leading-relaxed">
                {threadSearchQuery
                  ? `No messages in this thread matched "${threadSearchQuery}".`
                  : conversation.type === 'self'
                    ? 'Keep quick notes, files, photos, voice memos, and checklists synced across devices.'
                    : isGroup
                      ? 'Share photos, documents, voice notes, polls, and @mentions with the group.'
                      : 'Send a message, photo, voice note, poll, or location below.'}
              </p>
            </div>
          ) : (
            <MessageFeedList
              messages={displayedMessages}
              currentUserId={currentUser.id}
              isGroup={isGroup}
              hasCustomWallpaper={hasCustomWallpaper}
              highlightQuery={threadSearchQuery}
              onReply={handleReplyFromBubble}
              onForward={onForwardMessage}
              onEdit={handleEditFromBubble}
              onDeleteForMe={onDeleteForMe}
              onDeleteForEveryone={onDeleteForEveryone}
              onToggleReaction={onToggleReaction}
              onToggleStar={onToggleStar}
              onTogglePin={onTogglePin}
              onVotePoll={onVotePoll}
              onStartDmWithUser={onStartDmWithUser}
              onJumpToMessage={jumpToMessage}
              onReportMessage={onReportMessage}
              onOpenMobileSheet={handleOpenMobileSheet}
            />
          )}
          <div ref={bottomRef} />
        </div>

        {/* Floating Scroll-to-Latest Button */}
        {showScrollDown && (
          <button
            type="button"
            onClick={scrollToBottom}
            aria-label="Scroll to latest messages"
            className="absolute right-4 bottom-4 z-10 w-10 h-10 rounded-full bg-white/95 dark:bg-[#1E293B]/95 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 shadow-lg flex items-center justify-center active:scale-90 transition-transform animate-pulse-fade cursor-pointer"
          >
            <ArrowDown className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Upload Progress Bar */}
      {uploadState && (
        <div className="px-4 py-2.5 bg-white dark:bg-[#111827] border-t border-slate-200 dark:border-slate-800 space-y-1.5 shrink-0">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
              Uploading {uploadState.fileName}
              {uploadState.note ? ` · ${uploadState.note}` : ''}
            </span>
            <span className="font-mono tabular-nums text-indigo-600 dark:text-indigo-400 shrink-0">
              {uploadState.percent}%
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              style={{ width: `${uploadState.percent}%` }}
              className="h-full bg-indigo-600 dark:bg-indigo-500 transition-all duration-150"
            />
          </div>
        </div>
      )}

      {/* Composer Error Notice */}
      {composerError && (
        <div className="px-4 py-2 bg-rose-50 dark:bg-rose-500/10 border-t border-rose-200 dark:border-rose-500/30 flex items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-300 shrink-0">
          <span>{composerError}</span>
          <button
            type="button"
            onClick={() => setComposerError(null)}
            className="p-1.5 text-rose-500 hover:text-rose-700 cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Contextual Reply / Edit Bar */}
      {(replyTarget || editingMessage) && (
        <div className="px-4 py-2 bg-white dark:bg-[#111827] border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 animate-pulse-fade">
          <div className="flex items-center gap-2.5 min-w-0">
            {editingMessage ? (
              <Pencil className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
            ) : (
              <CornerUpLeft className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
            )}
            <div className="min-w-0">
              <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                {editingMessage
                  ? 'Editing message'
                  : `Replying to ${replyTarget?.senderName}`}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {editingMessage
                  ? editingMessage.body
                  : replyTarget
                    ? formatMessagePreview(replyTarget.type, replyTarget.body)
                    : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setReplyTarget(null);
              setEditingMessage(null);
              setEditText('');
            }}
            className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            aria-label="Cancel reply or edit"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Composer / Voice Recorder */}
      <div className="relative px-2.5 sm:px-5 pt-2.5 pb-[max(0.65rem,var(--safe-bottom))] bg-white/95 dark:bg-[#111827]/95 backdrop-blur-md border-t border-slate-200/90 dark:border-slate-800 shrink-0">
        {/* @mention Autocomplete Popover */}
        {mentionCandidates.length > 0 && (
          <div className="absolute bottom-full left-3 right-3 sm:left-5 sm:right-auto sm:w-72 mb-2 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 shadow-xl overflow-hidden z-30 animate-pulse-fade">
            <div className="px-3 py-1.5 text-[11px] font-medium text-slate-400 border-b border-slate-100 dark:border-slate-800">
              Mention a member
            </div>
            {mentionCandidates.map((member, idx) => (
              <button
                key={member.userId}
                type="button"
                onClick={() => insertMention(member)}
                className={`w-full min-h-[44px] px-3 py-2 flex items-center gap-2.5 text-left text-xs cursor-pointer ${
                  idx === mentionIndex % mentionCandidates.length
                    ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                }`}
              >
                <Avatar name={member.displayName} src={member.avatarUrl} size="xs" />
                <div className="min-w-0">
                  <p className="font-medium truncate">{member.displayName}</p>
                  {member.username && (
                    <p className="text-[11px] font-mono text-slate-400 truncate">
                      @{member.username}
                    </p>
                  )}
                </div>
              </button>
            ))}
          </div>
        )}

        {conversation.isBlockedByMe ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <Ban className="w-4 h-4 text-rose-500 shrink-0" />
              <span>You blocked this contact. Unblock to resume messaging or calling.</span>
            </div>
            {conversation.otherUser && onUnblockContact && (
              <button
                type="button"
                onClick={() => onUnblockContact(conversation.otherUser!.id)}
                className="min-h-[40px] px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white text-xs font-medium shrink-0 cursor-pointer transition-transform"
              >
                Unblock
              </button>
            )}
          </div>
        ) : conversation.isBlockedByOther ? (
          <div className="flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            <Ban className="w-4 h-4 shrink-0" />
            <span>You cannot send messages in this conversation.</span>
          </div>
        ) : recording ? (
          <div className="flex items-center justify-between gap-3 min-h-[44px] px-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30">
            <div className="flex items-center gap-2.5">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
              <span className="text-xs font-medium text-rose-700 dark:text-rose-300">
                Recording voice note
              </span>
              <span className="font-mono text-xs tabular-nums text-rose-600 dark:text-rose-300">
                {formatDurationMs(recordingMs)}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => finishVoiceRecording(true)}
                className="min-h-[40px] px-3 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
                aria-label="Cancel voice recording"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Cancel</span>
              </button>
              <button
                type="button"
                onClick={() => finishVoiceRecording(false)}
                className="min-h-[40px] px-3.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-transform"
                aria-label="Send voice note"
              >
                <SendHorizontal className="w-3.5 h-3.5" />
                <span>Send</span>
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="relative flex items-end gap-1.5 sm:gap-2">
            {!editingMessage && (
              <div className="relative flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setAttachMenuOpen((v) => !v);
                    setStickerPickerOpen(false);
                  }}
                  disabled={Boolean(uploadState)}
                  className={`min-h-[44px] min-w-[42px] rounded-xl flex items-center justify-center transition-all active:scale-95 cursor-pointer disabled:opacity-40 ${
                    attachMenuOpen
                      ? 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  aria-label="Attach media, file, poll, location, or contact"
                  title="Attach"
                >
                  <Paperclip className="w-[18px] h-[18px] sm:w-4 sm:h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setStickerPickerOpen((v) => !v);
                    setAttachMenuOpen(false);
                  }}
                  className={`min-h-[44px] min-w-[42px] rounded-xl flex items-center justify-center transition-all active:scale-95 cursor-pointer ${
                    stickerPickerOpen
                      ? 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  aria-label="Stickers and GIFs"
                  title="Stickers & GIFs"
                >
                  <Smile className="w-[18px] h-[18px] sm:w-4 sm:h-4" />
                </button>

                <AttachmentMenu
                  open={attachMenuOpen}
                  onClose={() => setAttachMenuOpen(false)}
                  onPickPhotoVideo={() => photoVideoInputRef.current?.click()}
                  onPickDocument={() => docInputRef.current?.click()}
                  onOpenPollModal={() => setPollModalOpen(true)}
                  onOpenLocationModal={() => setLocationModalOpen(true)}
                  onOpenContactModal={() => setContactModalOpen(true)}
                />

                <StickerGifPicker
                  open={stickerPickerOpen}
                  onClose={() => setStickerPickerOpen(false)}
                  onSelect={handleSelectStickerOrGif}
                />
              </div>
            )}

            <textarea
              ref={composerRef}
              rows={1}
              value={activeInputValue}
              onChange={(e) => {
                if (editingMessage) {
                  setEditText(e.target.value);
                } else {
                  updateComposerText(e.target.value);
                  onTypingActivity();
                }
              }}
              onBlur={flushDraftNow}
              onKeyDown={handleKeyDown}
              placeholder={
                editingMessage
                  ? 'Update your message…'
                  : isGroup
                    ? 'Message group… type @ to mention'
                    : 'Write a message…'
              }
              className="flex-1 max-h-[136px] min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-slate-100/90 dark:bg-[#090E1A] border border-transparent focus:border-indigo-500 focus:bg-white dark:focus:bg-[#090E1A] text-base sm:text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-slate-400 resize-none focus:outline-none leading-[1.45]"
            />

            {!editingMessage && !composerText.trim() ? (
              <button
                type="button"
                onClick={startVoiceRecording}
                disabled={Boolean(uploadState)}
                className="min-h-[44px] min-w-[44px] rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-indigo-600 hover:text-white dark:hover:bg-indigo-500 text-slate-600 dark:text-slate-300 flex items-center justify-center transition-all active:scale-95 shrink-0 cursor-pointer disabled:opacity-40"
                aria-label="Record voice note"
                title="Record voice note"
              >
                <Mic className="w-[18px] h-[18px] sm:w-4 sm:h-4" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={editingMessage ? !editText.trim() : !composerText.trim()}
                className="min-h-[44px] min-w-[44px] sm:px-4 rounded-2xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 disabled:opacity-40 text-white text-sm font-medium flex items-center justify-center gap-1.5 transition-all active:scale-95 shrink-0 cursor-pointer disabled:cursor-not-allowed"
                aria-label={editingMessage ? 'Save edited message' : 'Send message'}
              >
                <SendHorizontal className="w-[18px] h-[18px] sm:w-4 sm:h-4" />
                <span className="hidden sm:inline">{editingMessage ? 'Save' : 'Send'}</span>
              </button>
            )}
          </form>
        )}
      </div>

      {/* Native Mobile Bottom Action Sheet for Tapped Message */}
      {mobileActionMessage && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end">
          <div
            className="absolute inset-0 bg-slate-950/50 backdrop-blur-[2px] animate-pulse-fade"
            onClick={() => setMobileActionMessage(null)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-lg mx-auto rounded-t-3xl bg-white dark:bg-[#111827] border-t border-slate-200 dark:border-slate-800 shadow-2xl pb-[max(1rem,var(--safe-bottom))] animate-pulse-sheet">
            <div className="w-10 h-1.5 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mt-3 mb-2" />

            {/* Message Preview */}
            <div className="px-5 pb-3 border-b border-slate-100 dark:border-slate-800">
              <p className="text-xs font-medium text-indigo-600 dark:text-indigo-400">
                {mobileActionMessage.senderName}
              </p>
              <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300 truncate">
                {mobileSheetIsDeleted
                  ? 'This message was deleted'
                  : formatMessagePreview(mobileActionMessage.type, mobileActionMessage.body)}
              </p>
            </div>

            {/* Quick Reaction Bar */}
            {!mobileSheetIsDeleted && (
              <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 grid grid-cols-6 gap-1">
                {QUICK_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      onToggleReaction(mobileActionMessage.id, emoji);
                      setMobileActionMessage(null);
                    }}
                    className="h-12 rounded-2xl bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-90 text-2xl flex items-center justify-center transition-transform cursor-pointer"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}

            {/* Action Rows */}
            <div className="py-1.5 divide-y divide-slate-100/70 dark:divide-slate-800/70">
              {!mobileSheetIsDeleted && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      handleReplyFromBubble(mobileActionMessage);
                      setMobileActionMessage(null);
                    }}
                    className="w-full min-h-[48px] px-5 flex items-center gap-3.5 text-sm font-medium text-slate-800 dark:text-slate-100 active:bg-slate-100 dark:active:bg-slate-800 cursor-pointer"
                  >
                    <CornerUpLeft className="w-4 h-4 text-slate-500" />
                    <span>Reply</span>
                  </button>
                  {mobileActionMessage.type === 'text' && mobileActionMessage.body && (
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(mobileActionMessage.body).catch(() => {});
                        setMobileActionMessage(null);
                      }}
                      className="w-full min-h-[48px] px-5 flex items-center gap-3.5 text-sm font-medium text-slate-800 dark:text-slate-100 active:bg-slate-100 dark:active:bg-slate-800 cursor-pointer"
                    >
                      <Copy className="w-4 h-4 text-slate-500" />
                      <span>Copy text</span>
                    </button>
                  )}
                  {mobileActionMessage.type !== 'poll' && (
                    <button
                      type="button"
                      onClick={() => {
                        onForwardMessage(mobileActionMessage);
                        setMobileActionMessage(null);
                      }}
                      className="w-full min-h-[48px] px-5 flex items-center gap-3.5 text-sm font-medium text-slate-800 dark:text-slate-100 active:bg-slate-100 dark:active:bg-slate-800 cursor-pointer"
                    >
                      <Forward className="w-4 h-4 text-slate-500" />
                      <span>Forward</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onToggleStar(mobileActionMessage.id);
                      setMobileActionMessage(null);
                    }}
                    className="w-full min-h-[48px] px-5 flex items-center gap-3.5 text-sm font-medium text-slate-800 dark:text-slate-100 active:bg-slate-100 dark:active:bg-slate-800 cursor-pointer"
                  >
                    <Star className="w-4 h-4 text-slate-500" />
                    <span>{mobileActionMessage.isStarred ? 'Unstar message' : 'Star message'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onTogglePin(mobileActionMessage.id);
                      setMobileActionMessage(null);
                    }}
                    className="w-full min-h-[48px] px-5 flex items-center gap-3.5 text-sm font-medium text-slate-800 dark:text-slate-100 active:bg-slate-100 dark:active:bg-slate-800 cursor-pointer"
                  >
                    <Pin className="w-4 h-4 text-slate-500" />
                    <span>{mobileActionMessage.isPinned ? 'Unpin from chat' : 'Pin to chat'}</span>
                  </button>
                  {mobileSheetIsOwn &&
                    mobileActionMessage.type === 'text' &&
                    !mobileActionMessage.encrypted && (
                      <button
                        type="button"
                        onClick={() => {
                          handleEditFromBubble(mobileActionMessage);
                          setMobileActionMessage(null);
                        }}
                        className="w-full min-h-[48px] px-5 flex items-center gap-3.5 text-sm font-medium text-slate-800 dark:text-slate-100 active:bg-slate-100 dark:active:bg-slate-800 cursor-pointer"
                      >
                        <Pencil className="w-4 h-4 text-slate-500" />
                        <span>Edit message</span>
                      </button>
                    )}
                </>
              )}
              {!mobileSheetIsOwn && !mobileSheetIsDeleted && onReportMessage && (
                <button
                  type="button"
                  onClick={() => {
                    onReportMessage(mobileActionMessage);
                    setMobileActionMessage(null);
                  }}
                  className="w-full min-h-[48px] px-5 flex items-center gap-3.5 text-sm font-medium text-amber-700 dark:text-amber-300 active:bg-amber-50 dark:active:bg-amber-500/10 cursor-pointer"
                >
                  <Flag className="w-4 h-4" />
                  <span>Report message</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onDeleteForMe(mobileActionMessage);
                  setMobileActionMessage(null);
                }}
                className="w-full min-h-[48px] px-5 flex items-center gap-3.5 text-sm font-medium text-rose-600 dark:text-rose-400 active:bg-rose-50 dark:active:bg-rose-500/10 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete for me</span>
              </button>
              {mobileSheetIsOwn && !mobileSheetIsDeleted && (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteForEveryone(mobileActionMessage);
                    setMobileActionMessage(null);
                  }}
                  className="w-full min-h-[48px] px-5 flex items-center gap-3.5 text-sm font-semibold text-rose-600 dark:text-rose-400 active:bg-rose-50 dark:active:bg-rose-500/10 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Delete for everyone</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Phase 2 Composer Modals */}
      <PollBuilderModal
        open={pollModalOpen}
        onClose={() => setPollModalOpen(false)}
        onCreatePoll={onCreatePoll}
      />
      <LocationShareModal
        open={locationModalOpen}
        onClose={() => setLocationModalOpen(false)}
        onShareLocation={handleShareLocation}
      />
      <ContactShareModal
        open={contactModalOpen}
        currentUser={currentUser}
        onClose={() => setContactModalOpen(false)}
        onShareContact={handleShareContact}
      />
    </section>
  );
}
