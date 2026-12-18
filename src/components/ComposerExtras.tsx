import { useEffect, useState } from 'react';
import {
  BarChart3,
  FileText,
  Image as ImageIcon,
  MapPin,
  Mic,
  Plus,
  Search,
  SendHorizontal,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import type { ContactCardMetadata, LocationMetadata, UserProfile } from '../shared/types.ts';
import { authFetch } from '../lib/firebase.ts';
import { PULSE_GIFS, PULSE_STICKERS, type StickerGifItem } from '../lib/stickers.ts';
import { Avatar } from './Avatar.tsx';
import { VerifiedBadge } from './VerifiedBadge.tsx';

export function AttachmentMenu({
  open,
  onClose,
  onPickPhotoVideo,
  onPickDocument,
  onOpenVoiceRecorder,
  onOpenPollModal,
  onOpenLocationModal,
  onOpenContactModal,
}: {
  open: boolean;
  onClose: () => void;
  onPickPhotoVideo: () => void;
  onPickDocument: () => void;
  onOpenVoiceRecorder?: () => void;
  onOpenPollModal: () => void;
  onOpenLocationModal: () => void;
  onOpenContactModal: () => void;
}) {
  if (!open) return null;

  const items = [
    { label: 'Photo or video', icon: ImageIcon, action: onPickPhotoVideo },
    { label: 'Document', icon: FileText, action: onPickDocument },
    ...(onOpenVoiceRecorder
      ? [{ label: 'Voice message', icon: Mic, action: onOpenVoiceRecorder }]
      : []),
    { label: 'Create poll', icon: BarChart3, action: onOpenPollModal },
    { label: 'Share location', icon: MapPin, action: onOpenLocationModal },
    { label: 'Share contact', icon: UserRound, action: onOpenContactModal },
  ];

  return (
    <>
      <div
        className="fixed inset-0 z-20 sm:bg-transparent bg-slate-950/35 animate-pulse-fade"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="fixed inset-x-3 bottom-[calc(4.75rem+var(--safe-bottom))] sm:absolute sm:inset-x-auto sm:bottom-14 sm:left-0 z-30 sm:w-56 py-2 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 shadow-2xl animate-pulse-sheet">
        <div className="sm:hidden w-9 h-1 rounded-full bg-slate-300 dark:bg-slate-700 mx-auto mb-2" />
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => {
                onClose();
                item.action();
              }}
              className="w-full min-h-[46px] sm:min-h-[40px] px-4 sm:px-3.5 py-2.5 text-left text-sm sm:text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 active:bg-slate-100 dark:active:bg-slate-800 flex items-center gap-3 sm:gap-2.5 cursor-pointer"
            >
              <Icon className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

export function StickerGifPicker({
  open,
  onClose,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (item: StickerGifItem) => void;
}) {
  const [tab, setTab] = useState<'stickers' | 'gifs'>('stickers');
  if (!open) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-20 sm:bg-transparent bg-slate-950/35 animate-pulse-fade"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="fixed inset-x-3 bottom-[calc(4.75rem+var(--safe-bottom))] sm:absolute sm:inset-x-auto sm:bottom-14 sm:left-10 z-30 sm:w-80 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden animate-pulse-sheet">
        <div className="px-3 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
          <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-[#090E1A] flex-1">
            <button
              type="button"
              onClick={() => setTab('stickers')}
              className={`min-h-[34px] py-1 rounded-md text-xs font-medium cursor-pointer ${
                tab === 'stickers'
                  ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              Stickers
            </button>
            <button
              type="button"
              onClick={() => setTab('gifs')}
              className={`min-h-[34px] py-1 rounded-md text-xs font-medium cursor-pointer ${
                tab === 'gifs'
                  ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white shadow-xs'
                  : 'text-slate-500'
              }`}
            >
              Animated GIFs
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
            aria-label="Close sticker picker"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="pulse-scroll p-3 grid grid-cols-3 gap-2 max-h-64 overflow-y-auto">
        {tab === 'stickers'
          ? PULSE_STICKERS.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  onSelect(st);
                  onClose();
                }}
                className="p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 flex flex-col items-center justify-center hover:scale-[1.03] transition-transform cursor-pointer"
                style={{ backgroundColor: st.bg, color: st.accent }}
              >
                <span className="text-2xl">{st.glyph}</span>
                <span className="mt-1 font-display text-[10px] font-bold tracking-wide">
                  {st.caption}
                </span>
              </button>
            ))
          : PULSE_GIFS.map((gif) => (
              <button
                key={gif.id}
                type="button"
                onClick={() => {
                  onSelect(gif);
                  onClose();
                }}
                className={`col-span-3 sm:col-span-3 p-3 rounded-xl bg-gradient-to-r ${gif.bg} text-white flex items-center justify-between hover:opacity-95 transition-opacity cursor-pointer`}
              >
                <span className="font-display text-xs font-bold tracking-wider">{gif.caption}</span>
                <span className={`text-2xl ${gif.motionClass ?? ''}`}>{gif.glyph}</span>
              </button>
            ))}
      </div>
    </div>
    </>
  );
}

export function PollBuilderModal({
  open,
  onClose,
  onCreatePoll,
}: {
  open: boolean;
  onClose: () => void;
  onCreatePoll: (payload: {
    question: string;
    options: string[];
    allowMultiple: boolean;
  }) => Promise<void>;
}) {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [allowMultiple, setAllowMultiple] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanOptions = options.map((o) => o.trim()).filter(Boolean);
    if (!question.trim() || cleanOptions.length < 2) return;
    setSubmitting(true);
    try {
      await onCreatePoll({ question: question.trim(), options: cleanOptions, allowMultiple });
      setQuestion('');
      setOptions(['', '']);
      setAllowMultiple(false);
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-display font-semibold text-base">Create poll</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Question
            </label>
            <input
              type="text"
              required
              autoFocus
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Where should we meet for lunch?"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Options
            </label>
            {options.map((opt, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  required={idx < 2}
                  value={opt}
                  onChange={(e) =>
                    setOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                  }
                  placeholder={`Option ${idx + 1}`}
                  className="flex-1 px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
                />
                {options.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setOptions((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-2 text-slate-400 hover:text-rose-500 cursor-pointer"
                    aria-label="Remove option"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}

            {options.length < 6 && (
              <button
                type="button"
                onClick={() => setOptions((prev) => [...prev, ''])}
                className="text-xs font-medium text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1 hover:underline cursor-pointer pt-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add option</span>
              </button>
            )}
          </div>

          <label className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 cursor-pointer">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Allow multiple answers
            </span>
            <input
              type="checkbox"
              checked={allowMultiple}
              onChange={(e) => setAllowMultiple(e.target.checked)}
              className="w-4 h-4 accent-indigo-600 rounded"
            />
          </label>
        </div>

        <div className="px-5 py-3.5 bg-slate-50 dark:bg-[#090E1A] border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !question.trim() || options.filter((o) => o.trim()).length < 2}
            className="min-h-[40px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            <SendHorizontal className="w-3.5 h-3.5" />
            <span>{submitting ? 'Sending…' : 'Send poll'}</span>
          </button>
        </div>
      </form>
    </div>
  );
}

export function LocationShareModal({
  open,
  onClose,
  onShareLocation,
}: {
  open: boolean;
  onClose: () => void;
  onShareLocation: (loc: LocationMetadata) => void;
}) {
  const [label, setLabel] = useState('Current Location');
  const [lat, setLat] = useState('59.3293');
  const [lng, setLng] = useState('18.0686');
  const [locating, setLocating] = useState(false);
  const [geoNote, setGeoNote] = useState<string | null>(null);

  if (!open) return null;

  function handleDetectGps() {
    if (!navigator.geolocation) {
      setGeoNote('Geolocation is unavailable in this browser. Enter coordinates manually.');
      return;
    }
    setLocating(true);
    setGeoNote(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(5));
        setLng(pos.coords.longitude.toFixed(5));
        setLocating(false);
        setGeoNote('GPS coordinates detected.');
      },
      () => {
        setLocating(false);
        setGeoNote('Location permission denied. You can still share custom coordinates below.');
      },
      { timeout: 6000 },
    );
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const numLat = Number(lat);
    const numLng = Number(lng);
    if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) return;
    onShareLocation({ lat: numLat, lng: numLng, label: label.trim() || 'Shared location' });
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-display font-semibold text-base">Share location</h3>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-400 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <button
            type="button"
            onClick={handleDetectGps}
            disabled={locating}
            className="w-full min-h-[42px] px-4 rounded-xl border border-indigo-200 dark:border-indigo-500/40 bg-indigo-50/70 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-xs font-medium flex items-center justify-center gap-2 cursor-pointer"
          >
            <MapPin className="w-4 h-4" />
            <span>{locating ? 'Detecting GPS…' : 'Use my current GPS location'}</span>
          </button>

          {geoNote && <p className="text-xs text-slate-500 dark:text-slate-400">{geoNote}</p>}

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Place label
            </label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Latitude
              </label>
              <input
                type="number"
                step="any"
                required
                value={lat}
                onChange={(e) => setLat(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Longitude
              </label>
              <input
                type="number"
                step="any"
                required
                value={lng}
                onChange={(e) => setLng(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-sm font-mono tabular-nums focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-slate-50 dark:bg-[#090E1A] border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="min-h-[40px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium cursor-pointer"
          >
            Share location
          </button>
        </div>
      </form>
    </div>
  );
}

export function ContactShareModal({
  open,
  currentUser,
  onClose,
  onShareContact,
}: {
  open: boolean;
  currentUser: UserProfile;
  onClose: () => void;
  onShareContact: (contact: ContactCardMetadata) => void;
}) {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<UserProfile[]>([]);

  useEffect(() => {
    if (!open) return;
    authFetch(`/api/users/search?q=${encodeURIComponent(query.trim())}`)
      .then((r) => (r.ok ? r.json() : { users: [] }))
      .then((data) => setUsers(data.users ?? []))
      .catch(() => {});
  }, [open, query]);

  if (!open) return null;

  const list = [currentUser, ...users];

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl overflow-hidden flex flex-col max-h-[80vh]"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="font-display font-semibold text-base">Share contact card</h3>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-400 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 border-b border-slate-100 dark:border-slate-800">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search contacts…"
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-100/80 dark:bg-[#090E1A] text-sm focus:outline-none"
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
          {list.map((u) => (
            <button
              key={u.id}
              type="button"
              onClick={() => {
                onShareContact({
                  userId: u.id,
                  displayName: u.displayName,
                  username: u.username,
                  phone: u.phone,
                  email: u.email,
                  avatarUrl: u.avatarUrl,
                  verified: Boolean(u.verified),
                });
                onClose();
              }}
              className="w-full px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-left cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <Avatar name={u.displayName} src={u.avatarUrl} size="sm" />
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate flex items-center gap-1">
                    <span className="truncate">
                      {u.displayName} {u.id === currentUser.id ? '(You)' : ''}
                    </span>
                    {u.verified && <VerifiedBadge size="xs" />}
                  </p>
                  <p className="text-xs text-slate-500 truncate">
                    {u.username ? `@${u.username}` : u.email}
                  </p>
                </div>
              </div>
              <span className="text-xs font-medium text-indigo-600 dark:text-indigo-400 shrink-0">
                Share
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
