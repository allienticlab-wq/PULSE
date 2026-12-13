import { ArrowRight, CircleDashed, Phone } from 'lucide-react';

interface PhasePreviewViewProps {
  tab: 'status' | 'calls';
  onReturnToChats: () => void;
}

export function PhasePreviewView({ tab, onReturnToChats }: PhasePreviewViewProps) {
  const isStatus = tab === 'status';

  return (
    <div className="flex-1 h-full bg-[#F8FAFC] dark:bg-[#090E1A] flex items-center justify-center p-6 pb-24 lg:pb-6">
      <div className="max-w-md w-full bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center">
        <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 mx-auto flex items-center justify-center">
          {isStatus ? <CircleDashed className="w-6 h-6" /> : <Phone className="w-6 h-6" />}
        </div>

        <p className="mt-4 text-xs font-medium text-indigo-600 dark:text-indigo-400">
          {isStatus ? 'Scheduled for Phase 5' : 'Scheduled for Phase 3'}
        </p>
        <h2 className="mt-1.5 font-display text-xl font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
          {isStatus ? '24-hour Status stories' : 'Voice & video calls'}
        </h2>
        <p className="mt-2.5 text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
          {isStatus
            ? 'Photo, video, and text stories with automatic 24-hour expiration and live viewer lists will be unlocked in Phase 5 alongside broadcast Channels.'
            : 'Encrypted WebRTC voice and video calls, group SFU rooms, screen sharing, and call history with weak-network reconnection arrive in Phase 3.'}
        </p>

        <button
          type="button"
          onClick={onReturnToChats}
          className="mt-6 min-h-[44px] px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-600 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
        >
          <span>Return to active chats</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
