import { BadgeCheck } from 'lucide-react';

interface VerifiedBadgeProps {
  size?: 'xs' | 'sm' | 'md';
  className?: string;
  title?: string;
}

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md', string> = {
  xs: 'w-3.5 h-3.5',
  sm: 'w-4 h-4',
  md: 'w-[18px] h-[18px]',
};

export function VerifiedBadge({
  size = 'sm',
  className = '',
  title = 'Verified account',
}: VerifiedBadgeProps) {
  return (
    <span
      title={title}
      aria-label="Verified"
      className={`inline-flex items-center justify-center shrink-0 text-indigo-600 dark:text-indigo-400 ${className}`}
    >
      <BadgeCheck className={`${SIZE_CLASSES[size]} fill-indigo-600/15 dark:fill-indigo-400/20`} />
    </span>
  );
}
