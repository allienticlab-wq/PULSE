import { useState } from 'react';
import { Forward, X } from 'lucide-react';
import type { ConversationSummaryDTO, MessageDTO } from '../shared/types.ts';
import { formatMessagePreview } from '../lib/offlineQueue.ts';
import { Avatar } from './Avatar.tsx';

interface ForwardModalProps {
  message: MessageDTO | null;
  conversations: ConversationSummaryDTO[];
  onClose: () => void;
  onConfirmForward: (targetConversationId: number, message: MessageDTO) => Promise<void>;
}

export function ForwardModal({
  message,
  conversations,
  onClose,
  onConfirmForward,
}: ForwardModalProps) {
  const [sendingTo, setSendingTo] = useState<number | null>(null);

  if (!message) return null;

  async function handleSelect(convId: number) {
    if (!message) return;
    setSendingTo(convId);
    try {
      await onConfirmForward(convId, message);
      onClose();
    } finally {
      setSendingTo(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl overflow-hidden flex flex-col max-h-[80vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC]">
              Forward message
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[260px] mt-0.5">
              &ldquo;{formatMessagePreview(message.type, message.body)}&rdquo;
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            aria-label="Close forward modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
          {conversations.map((conv) => (
            <button
              key={conv.id}
              type="button"
              disabled={sendingTo === conv.id}
              onClick={() => handleSelect(conv.id)}
              className="w-full px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors text-left cursor-pointer disabled:opacity-60"
            >
              <div className="flex items-center gap-3 min-w-0">
                <Avatar
                  name={conv.title}
                  src={conv.avatarUrl}
                  size="sm"
                  online={conv.type !== 'group' && conv.otherUser?.online}
                  isSelfNotes={conv.type === 'self'}
                  isGroup={conv.type === 'group'}
                />
                <span className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] truncate">
                  {conv.title}
                </span>
              </div>
              <span className="text-xs font-medium text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1 shrink-0">
                <Forward className="w-3.5 h-3.5" />
                <span>{sendingTo === conv.id ? 'Sending…' : 'Send'}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
