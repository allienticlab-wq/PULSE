import { useState } from 'react';
import { Bookmark, Users } from 'lucide-react';
import { getInitials } from '../lib/offlineQueue.ts';

interface AvatarProps {
  name: string;
  src?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  online?: boolean;
  isSelfNotes?: boolean;
  isGroup?: boolean;
}

const SIZE_MAP = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
  xl: 'w-20 h-20 text-xl',
};

const PRESENCE_DOT_SIZE = {
  xs: 'w-2 h-2',
  sm: 'w-2.5 h-2.5',
  md: 'w-3 h-3',
  lg: 'w-3.5 h-3.5',
  xl: 'w-4 h-4',
};

export function Avatar({ name, src, size = 'md', online, isSelfNotes, isGroup }: AvatarProps) {
  const [imgError, setImgError] = useState(false);

  if (isSelfNotes) {
    return (
      <div
        className={`${SIZE_MAP[size]} shrink-0 rounded-full bg-indigo-50 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 flex items-center justify-center border border-indigo-200/70 dark:border-indigo-500/30`}
        aria-hidden="true"
      >
        <Bookmark className="w-4 h-4" />
      </div>
    );
  }

  if (isGroup && (!src || imgError)) {
    return (
      <div
        className={`${SIZE_MAP[size]} shrink-0 rounded-full bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 flex items-center justify-center border border-indigo-200/70 dark:border-indigo-500/30`}
        aria-hidden="true"
      >
        <Users className={size === 'xl' ? 'w-8 h-8' : size === 'lg' ? 'w-6 h-6' : 'w-4 h-4'} />
      </div>
    );
  }

  return (
    <div className={`relative shrink-0 ${SIZE_MAP[size]}`}>
      {src && !imgError ? (
        <img
          src={src}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full rounded-full object-cover border border-slate-200 dark:border-slate-800"
        />
      ) : (
        <div className="w-full h-full rounded-full bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-display font-semibold flex items-center justify-center border border-slate-200 dark:border-slate-700/80 select-none">
          {getInitials(name)}
        </div>
      )}
      {online && (
        <span
          title="Online"
          className={`absolute bottom-0 right-0 ${PRESENCE_DOT_SIZE[size]} rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#111827]`}
        />
      )}
    </div>
  );
}
