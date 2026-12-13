import type { MessageType } from '../shared/types.ts';

export interface QueuedOutboundMessage {
  clientMsgId: string;
  conversationId: number;
  type?: MessageType;
  body: string;
  metadata?: Record<string, unknown> | null;
  mentions?: string[];
  uploadId?: string | null;
  replyToId: number | null;
  forwardedFromId: number | null;
  isForwarded: boolean;
  createdAt: string;
}

const QUEUE_KEY = 'pulse_offline_outbox_v1';
const DRAFTS_KEY = 'pulse_drafts_v1';

export function loadOfflineQueue(): QueuedOutboundMessage[] {
  try {
    const raw = window.localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(items: QueuedOutboundMessage[]): void {
  try {
    window.localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  } catch {
    // Ignore quota errors
  }
}

export function enqueueOfflineMessage(item: QueuedOutboundMessage): QueuedOutboundMessage[] {
  const current = loadOfflineQueue();
  if (current.some((m) => m.clientMsgId === item.clientMsgId)) return current;
  const next = [...current, item];
  saveOfflineQueue(next);
  return next;
}

export function removeOfflineMessage(clientMsgId: string): QueuedOutboundMessage[] {
  const next = loadOfflineQueue().filter((m) => m.clientMsgId !== clientMsgId);
  saveOfflineQueue(next);
  return next;
}

export function loadLocalDrafts(): Record<number, string> {
  try {
    const raw = window.localStorage.getItem(DRAFTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

export function saveLocalDraft(conversationId: number, text: string): void {
  try {
    const drafts = loadLocalDrafts();
    if (!text) {
      delete drafts[conversationId];
    } else {
      drafts[conversationId] = text;
    }
    window.localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
  } catch {
    // Ignore storage errors
  }
}

export function formatMessageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function formatConversationDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) return formatMessageTime(iso);

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  if (isYesterday) return 'Yesterday';

  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function formatDateDivider(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

export function formatLastSeen(iso: string): string {
  if (!iso) return 'Last seen hidden';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Offline';
  const diffMin = Math.floor((Date.now() - date.getTime()) / 60000);
  if (diffMin < 1) return 'Last seen just now';
  if (diffMin < 60) return `Last seen ${diffMin}m ago`;
  return `Last seen ${formatConversationDate(iso)} at ${formatMessageTime(iso)}`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'P';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatMessagePreview(type: string, body: string): string {
  const trimmed = body?.trim() ?? '';
  switch (type) {
    case 'image':
      return trimmed ? `Photo · ${trimmed}` : 'Photo';
    case 'video':
      return trimmed ? `Video · ${trimmed}` : 'Video';
    case 'audio':
      return 'Voice note';
    case 'file':
      return trimmed ? `Document · ${trimmed}` : 'Document';
    case 'location':
      return trimmed ? `Location · ${trimmed}` : 'Shared location';
    case 'contact':
      return trimmed ? `Contact · ${trimmed}` : 'Shared contact';
    case 'sticker':
      return trimmed ? `Sticker · ${trimmed}` : 'Sticker';
    case 'gif':
      return trimmed ? `GIF · ${trimmed}` : 'GIF';
    case 'poll':
      return trimmed ? `Poll · ${trimmed}` : 'Poll';
    default:
      return trimmed || 'Message';
  }
}
