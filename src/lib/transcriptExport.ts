import type {
  ContactCardMetadata,
  ConversationSummaryDTO,
  LocationMetadata,
  MessageDTO,
  UserProfile,
} from '../shared/types.ts';

export type TranscriptExportFormat = 'json' | 'txt';

export interface TranscriptExportResult {
  filename: string;
  mimeType: string;
  content: string;
  messageCount: number;
}

export interface JsonTranscriptMessage {
  id: number;
  createdAt: string;
  editedAt: string | null;
  senderId: number;
  senderName: string;
  type: MessageDTO['type'];
  body: string;
  encrypted: boolean;
  deleted: boolean;
  isForwarded: boolean;
  isPinned: boolean;
  isStarred: boolean;
  replyTo: {
    id: number;
    senderName: string;
    type: string;
    body: string;
  } | null;
  attachment: {
    fileName: string;
    mimeType: string;
    byteSize: number;
    durationMs: number | null;
  } | null;
  poll: {
    question: string;
    allowMultiple: boolean;
    totalVotes: number;
    options: Array<{ label: string; voteCount: number }>;
  } | null;
  reactions: Array<{ emoji: string; userName: string }>;
}

export interface JsonTranscriptDocument {
  schema: 'pulse.transcript.v1';
  exportedAt: string;
  exportedBy: {
    id: number;
    displayName: string;
    email: string;
    username: string | null;
  };
  conversation: {
    id: number;
    type: ConversationSummaryDTO['type'];
    title: string;
    description: string | null;
    disappearingTtlSec: number;
    memberCount: number;
    members: Array<{
      userId: number;
      displayName: string;
      username: string | null;
      role: 'owner' | 'admin' | 'member';
    }>;
  };
  messageCount: number;
  messages: JsonTranscriptMessage[];
}

export function sanitizeTranscriptFilenameSlug(title: string): string {
  const cleaned = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'conversation';
}

export function buildTranscriptFilename(
  title: string,
  format: TranscriptExportFormat,
  exportedAt: Date = new Date(),
): string {
  const slug = sanitizeTranscriptFilenameSlug(title);
  const datePart = exportedAt.toISOString().slice(0, 10);
  const ext = format === 'json' ? 'json' : 'txt';
  return `pulse-${slug}-${datePart}.${ext}`;
}

function sortMessagesChronologically(messages: MessageDTO[]): MessageDTO[] {
  return [...messages]
    .filter((m) => m.id > 0)
    .sort((a, b) => {
      const ta = new Date(a.createdAt).getTime();
      const tb = new Date(b.createdAt).getTime();
      if (ta !== tb) return ta - tb;
      return a.id - b.id;
    });
}

function formatIsoDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown date';
  return d.toISOString().slice(0, 10);
}

function formatIsoTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  return d.toISOString().slice(11, 19);
}

function describeMessageBodyForText(msg: MessageDTO): string {
  if (msg.deletedForEveryoneAt) {
    return '[This message was deleted]';
  }

  const caption = msg.body?.trim() ?? '';

  switch (msg.type) {
    case 'image': {
      const name = msg.attachment?.fileName || 'image';
      return caption ? `[Photo: ${name}] ${caption}` : `[Photo: ${name}]`;
    }
    case 'video': {
      const name = msg.attachment?.fileName || 'video';
      return caption ? `[Video: ${name}] ${caption}` : `[Video: ${name}]`;
    }
    case 'audio': {
      const secs = msg.attachment?.durationMs
        ? `${Math.max(1, Math.round(msg.attachment.durationMs / 1000))}s`
        : null;
      const tag = secs ? `[Voice note (${secs})]` : '[Voice note]';
      return caption ? `${tag} ${caption}` : tag;
    }
    case 'file': {
      const name = msg.attachment?.fileName || 'file';
      return caption ? `[File: ${name}] ${caption}` : `[File: ${name}]`;
    }
    case 'sticker':
      return caption ? `[Sticker: ${caption}]` : '[Sticker]';
    case 'gif':
      return caption ? `[GIF: ${caption}]` : '[GIF]';
    case 'location': {
      const loc = (msg.metadata ?? {}) as Partial<LocationMetadata>;
      const label = loc.label || caption || 'Shared location';
      const coords =
        typeof loc.lat === 'number' && typeof loc.lng === 'number'
          ? ` (${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)})`
          : '';
      return `[Location: ${label}${coords}]`;
    }
    case 'contact': {
      const card = (msg.metadata ?? {}) as Partial<ContactCardMetadata>;
      const parts = [card.displayName || caption || 'Contact'];
      if (card.username) parts.push(`@${card.username}`);
      if (card.phone) parts.push(card.phone);
      else if (card.email) parts.push(card.email);
      return `[Contact: ${parts.join(' · ')}]`;
    }
    case 'poll': {
      const poll = msg.poll;
      if (!poll) return caption ? `[Poll: ${caption}]` : '[Poll]';
      const optionSummary = poll.options
        .map((opt) => `${opt.label} (${opt.voteCount})`)
        .join(' | ');
      return `[Poll: ${poll.question}] ${optionSummary}`;
    }
    case 'system':
      return caption || 'System event';
    default:
      return caption;
  }
}

export function buildConversationTranscriptJson(
  conversation: ConversationSummaryDTO,
  messages: MessageDTO[],
  exportedBy: UserProfile,
  exportedAt: Date = new Date(),
): TranscriptExportResult {
  const ordered = sortMessagesChronologically(messages);

  const normalizedMessages: JsonTranscriptMessage[] = ordered.map((msg) => {
    const isDeleted = Boolean(msg.deletedForEveryoneAt);
    return {
      id: msg.id,
      createdAt: msg.createdAt,
      editedAt: msg.editedAt ?? null,
      senderId: msg.senderId,
      senderName: msg.senderName,
      type: msg.type,
      body: isDeleted ? 'This message was deleted' : msg.body,
      encrypted: Boolean(msg.encrypted),
      deleted: isDeleted,
      isForwarded: Boolean(msg.isForwarded),
      isPinned: Boolean(msg.isPinned),
      isStarred: Boolean(msg.isStarred),
      replyTo:
        !isDeleted && msg.replyTo
          ? {
              id: msg.replyTo.id,
              senderName: msg.replyTo.senderName,
              type: msg.replyTo.type,
              body: msg.replyTo.deletedForEveryoneAt
                ? 'This message was deleted'
                : msg.replyTo.body,
            }
          : null,
      attachment:
        !isDeleted && msg.attachment
          ? {
              fileName: msg.attachment.fileName,
              mimeType: msg.attachment.mimeType,
              byteSize: msg.attachment.byteSize,
              durationMs: msg.attachment.durationMs ?? null,
            }
          : null,
      poll:
        !isDeleted && msg.poll
          ? {
              question: msg.poll.question,
              allowMultiple: msg.poll.allowMultiple,
              totalVotes: msg.poll.totalVotes,
              options: msg.poll.options.map((opt) => ({
                label: opt.label,
                voteCount: opt.voteCount,
              })),
            }
          : null,
      reactions: isDeleted
        ? []
        : msg.reactions.map((rx) => ({
            emoji: rx.emoji,
            userName: rx.userName,
          })),
    };
  });

  const payload: JsonTranscriptDocument = {
    schema: 'pulse.transcript.v1',
    exportedAt: exportedAt.toISOString(),
    exportedBy: {
      id: exportedBy.id,
      displayName: exportedBy.displayName,
      email: exportedBy.email,
      username: exportedBy.username ?? null,
    },
    conversation: {
      id: conversation.id,
      type: conversation.type,
      title: conversation.title,
      description: conversation.description ?? null,
      disappearingTtlSec: conversation.disappearingTtlSec ?? 0,
      memberCount: conversation.memberCount,
      members: conversation.members.map((m) => ({
        userId: m.userId,
        displayName: m.displayName,
        username: m.username ?? null,
        role: m.role,
      })),
    },
    messageCount: normalizedMessages.length,
    messages: normalizedMessages,
  };

  return {
    filename: buildTranscriptFilename(conversation.title, 'json', exportedAt),
    mimeType: 'application/json;charset=utf-8',
    content: JSON.stringify(payload, null, 2),
    messageCount: normalizedMessages.length,
  };
}

export function buildConversationTranscriptText(
  conversation: ConversationSummaryDTO,
  messages: MessageDTO[],
  exportedBy: UserProfile,
  exportedAt: Date = new Date(),
): TranscriptExportResult {
  const ordered = sortMessagesChronologically(messages);
  const typeLabel =
    conversation.type === 'group'
      ? 'Group'
      : conversation.type === 'self'
        ? 'Saved Notes'
        : 'Direct Message';

  const participantNames =
    conversation.members.length > 0
      ? conversation.members.map((m) => m.displayName).join(', ')
      : conversation.title;

  const lines: string[] = [
    'Pulse Conversation Transcript',
    `Conversation: ${conversation.title} (${typeLabel})`,
    `Participants: ${participantNames}`,
    `Exported by: ${exportedBy.displayName}${exportedBy.username ? ` (@${exportedBy.username})` : ''}`,
    `Exported at: ${exportedAt.toISOString().replace('T', ' ').slice(0, 19)} UTC`,
    `Messages: ${ordered.length}`,
    '------------------------------------------------------------',
  ];

  if (ordered.length === 0) {
    lines.push('', '(No messages in this conversation yet.)');
  } else {
    let currentDay = '';
    for (const msg of ordered) {
      const day = formatIsoDay(msg.createdAt);
      if (day !== currentDay) {
        currentDay = day;
        lines.push('', `--- ${day} ---`);
      }

      const time = formatIsoTime(msg.createdAt);
      const body = describeMessageBodyForText(msg).replace(/\r\n/g, '\n');

      if (msg.type === 'system') {
        lines.push(`[${time}] * ${msg.senderName} ${body}`);
        continue;
      }

      const flags: string[] = [];
      if (msg.isForwarded && !msg.deletedForEveryoneAt) flags.push('forwarded');
      if (msg.editedAt && !msg.deletedForEveryoneAt) flags.push('edited');
      if (msg.isPinned && !msg.deletedForEveryoneAt) flags.push('pinned');
      const flagSuffix = flags.length > 0 ? ` (${flags.join(', ')})` : '';

      const replyPrefix =
        !msg.deletedForEveryoneAt && msg.replyTo
          ? `(Replying to ${msg.replyTo.senderName}: "${(msg.replyTo.deletedForEveryoneAt ? 'Deleted message' : msg.replyTo.body).replace(/\s+/g, ' ').slice(0, 64)}") `
          : '';

      const reactionSuffix =
        !msg.deletedForEveryoneAt && msg.reactions.length > 0
          ? `  [${msg.reactions.map((rx) => `${rx.emoji} ${rx.userName}`).join(', ')}]`
          : '';

      lines.push(`[${time}] ${msg.senderName}: ${replyPrefix}${body}${flagSuffix}${reactionSuffix}`);
    }
  }

  lines.push('');

  return {
    filename: buildTranscriptFilename(conversation.title, 'txt', exportedAt),
    mimeType: 'text/plain;charset=utf-8',
    content: lines.join('\n'),
    messageCount: ordered.length,
  };
}

export function buildConversationTranscript(
  format: TranscriptExportFormat,
  conversation: ConversationSummaryDTO,
  messages: MessageDTO[],
  exportedBy: UserProfile,
  exportedAt: Date = new Date(),
): TranscriptExportResult {
  if (format === 'json') {
    return buildConversationTranscriptJson(conversation, messages, exportedBy, exportedAt);
  }
  return buildConversationTranscriptText(conversation, messages, exportedBy, exportedAt);
}

export function downloadTranscriptFile(result: TranscriptExportResult): void {
  const blob = new Blob([result.content], { type: result.mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = result.filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
