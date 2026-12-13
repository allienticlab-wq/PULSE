import { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Check,
  Download,
  ExternalLink,
  FileText,
  MapPin,
  MessageSquarePlus,
  Pause,
  Play,
  X,
} from 'lucide-react';
import type {
  ContactCardMetadata,
  LocationMetadata,
  MessageDTO,
  StickerGifMetadata,
} from '../shared/types.ts';
import {
  fetchAuthenticatedMediaUrl,
  formatDurationMs,
  formatFileSize,
} from '../lib/mediaUpload.ts';
import { findStickerOrGif } from '../lib/stickers.ts';
import { Avatar } from './Avatar.tsx';

interface RichMessageContentProps {
  message: MessageDTO;
  isOwn: boolean;
  onVotePoll: (pollId: number, optionId: number) => void;
  onStartDmWithUser?: (userId: number) => void;
}

function useAuthBlobUrl(apiUrl?: string | null) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!apiUrl) return;
    let active = true;
    setFailed(false);
    fetchAuthenticatedMediaUrl(apiUrl)
      .then((url) => {
        if (active) setBlobUrl(url);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [apiUrl]);

  return { blobUrl, failed };
}

function VoiceNotePlayer({
  url,
  durationMs,
  isOwn,
}: {
  url: string;
  durationMs: number | null;
  isOwn: boolean;
}) {
  const { blobUrl, failed } = useAuthBlobUrl(url);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentMs, setCurrentMs] = useState(0);
  const [totalMs, setTotalMs] = useState(durationMs ?? 0);

  const bars = [28, 52, 76, 40, 88, 62, 46, 94, 70, 38, 82, 58, 44, 74, 50, 34, 66, 80, 42, 30];

  function togglePlay() {
    const audio = audioRef.current;
    if (!audio || !blobUrl) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      audio.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
    }
  }

  return (
    <div className="min-w-[220px] sm:min-w-[250px] py-1">
      {blobUrl && (
        <audio
          ref={audioRef}
          src={blobUrl}
          onLoadedMetadata={(e) => {
            const dur = e.currentTarget.duration;
            if (Number.isFinite(dur) && dur > 0) setTotalMs(Math.round(dur * 1000));
          }}
          onTimeUpdate={(e) => {
            const cur = e.currentTarget.currentTime;
            const dur = e.currentTarget.duration || (totalMs / 1000) || 1;
            setCurrentMs(Math.round(cur * 1000));
            setProgress(Math.min(1, cur / dur));
          }}
          onEnded={() => {
            setPlaying(false);
            setProgress(0);
            setCurrentMs(0);
          }}
        />
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={togglePlay}
          disabled={!blobUrl || failed}
          className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
            isOwn
              ? 'bg-white/20 hover:bg-white/30 text-white'
              : 'bg-indigo-600 hover:bg-indigo-700 text-white'
          }`}
          aria-label={playing ? 'Pause voice note' : 'Play voice note'}
        >
          {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-[3px] h-7">
            {bars.map((height, idx) => {
              const filled = idx / bars.length <= progress;
              return (
                <span
                  key={idx}
                  style={{ height: `${Math.max(22, height)}%` }}
                  className={`flex-1 rounded-full transition-colors ${
                    filled
                      ? isOwn
                        ? 'bg-white'
                        : 'bg-indigo-600 dark:bg-indigo-400'
                      : isOwn
                        ? 'bg-white/35'
                        : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                />
              );
            })}
          </div>
          <div
            className={`mt-1 flex items-center justify-between text-[11px] font-mono tabular-nums ${
              isOwn ? 'text-indigo-100/80' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <span>{playing ? formatDurationMs(currentMs) : formatDurationMs(totalMs)}</span>
            <span>{failed ? 'Audio unavailable' : 'Voice note'}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function RichMessageContent({
  message,
  isOwn,
  onVotePoll,
  onStartDmWithUser,
}: RichMessageContentProps) {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const { blobUrl, failed } = useAuthBlobUrl(
    message.attachment && (message.type === 'image' || message.type === 'video')
      ? message.attachment.url
      : null,
  );

  async function handleDownloadFile() {
    if (!message.attachment) return;
    try {
      const url = await fetchAuthenticatedMediaUrl(message.attachment.url);
      const a = document.createElement('a');
      a.href = url;
      a.download = message.attachment.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      // Ignore download failure
    }
  }

  // Image attachment
  if (message.type === 'image' && message.attachment) {
    return (
      <div className="space-y-2">
        <div className="rounded-xl overflow-hidden bg-slate-900/10 dark:bg-slate-950/50 max-w-[300px]">
          {blobUrl ? (
            <button
              type="button"
              onClick={() => setLightboxOpen(true)}
              className="block w-full cursor-zoom-in"
            >
              <img
                src={blobUrl}
                alt={message.body || message.attachment.fileName}
                className="w-full max-h-72 object-cover"
              />
            </button>
          ) : (
            <div className="w-60 h-44 flex items-center justify-center text-xs opacity-70">
              {failed ? 'Unable to load image' : 'Loading photo…'}
            </div>
          )}
        </div>
        {message.body && <p className="whitespace-pre-wrap text-[15px]">{message.body}</p>}

        {lightboxOpen && blobUrl && (
          <div
            className="fixed inset-0 z-50 bg-slate-950/90 flex items-center justify-center p-4"
            onClick={() => setLightboxOpen(false)}
          >
            <button
              type="button"
              onClick={() => setLightboxOpen(false)}
              className="fixed top-4 right-4 w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
              aria-label="Close preview"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={blobUrl}
              alt={message.attachment.fileName}
              className="max-w-full max-h-[88vh] rounded-xl object-contain"
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        )}
      </div>
    );
  }

  // Video attachment
  if (message.type === 'video' && message.attachment) {
    return (
      <div className="space-y-2">
        <div className="rounded-xl overflow-hidden bg-slate-950 max-w-[320px]">
          {blobUrl ? (
            <video src={blobUrl} controls playsInline className="w-full max-h-72" />
          ) : (
            <div className="w-64 h-40 flex items-center justify-center text-xs text-slate-300">
              {failed ? 'Unable to load video' : 'Loading video…'}
            </div>
          )}
        </div>
        {message.body && <p className="whitespace-pre-wrap text-[15px]">{message.body}</p>}
      </div>
    );
  }

  // Voice Note
  if (message.type === 'audio' && message.attachment) {
    return (
      <VoiceNotePlayer
        url={message.attachment.url}
        durationMs={message.attachment.durationMs}
        isOwn={isOwn}
      />
    );
  }

  // Document / File
  if (message.type === 'file' && message.attachment) {
    return (
      <div className="space-y-2 min-w-[220px]">
        <div
          className={`p-3 rounded-xl flex items-center gap-3 ${
            isOwn ? 'bg-white/14' : 'bg-slate-100 dark:bg-slate-800/80'
          }`}
        >
          <div
            className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
              isOwn
                ? 'bg-white/20 text-white'
                : 'bg-indigo-50 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300'
            }`}
          >
            <FileText className="w-5 h-5" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium truncate">{message.attachment.fileName}</p>
            <p
              className={`text-[11px] font-mono tabular-nums ${
                isOwn ? 'text-indigo-100/80' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {formatFileSize(message.attachment.byteSize)}
            </p>
          </div>
          <button
            type="button"
            onClick={handleDownloadFile}
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 cursor-pointer ${
              isOwn
                ? 'hover:bg-white/20 text-white'
                : 'hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300'
            }`}
            aria-label="Download file"
            title="Download"
          >
            <Download className="w-4 h-4" />
          </button>
        </div>
        {message.body && <p className="whitespace-pre-wrap text-[15px]">{message.body}</p>}
      </div>
    );
  }

  // Location Card
  if (message.type === 'location' && message.metadata) {
    const loc = message.metadata as unknown as LocationMetadata;
    const lat = Number(loc.lat);
    const lng = Number(loc.lng);
    const mapHref =
      Number.isFinite(lat) && Number.isFinite(lng)
        ? `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=15/${lat}/${lng}`
        : null;

    return (
      <div className="min-w-[230px] space-y-2">
        <div
          className={`p-3 rounded-xl flex items-start gap-3 ${
            isOwn ? 'bg-white/14' : 'bg-slate-100 dark:bg-slate-800/80'
          }`}
        >
          <div
            className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
              isOwn
                ? 'bg-white/20 text-white'
                : 'bg-emerald-50 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400'
            }`}
          >
            <MapPin className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{loc.label || 'Shared location'}</p>
            <p
              className={`mt-0.5 text-[11px] font-mono tabular-nums ${
                isOwn ? 'text-indigo-100/85' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {Number.isFinite(lat) ? lat.toFixed(5) : '—'},{' '}
              {Number.isFinite(lng) ? lng.toFixed(5) : '—'}
            </p>
            {mapHref && (
              <a
                href={mapHref}
                target="_blank"
                rel="noopener noreferrer"
                className={`mt-1.5 inline-flex items-center gap-1 text-xs font-medium underline underline-offset-2 ${
                  isOwn ? 'text-white' : 'text-indigo-600 dark:text-indigo-400'
                }`}
              >
                <span>Open in Maps</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Contact Card
  if (message.type === 'contact' && message.metadata) {
    const contact = message.metadata as unknown as ContactCardMetadata;
    return (
      <div className="min-w-[230px]">
        <div
          className={`p-3 rounded-xl flex items-center gap-3 ${
            isOwn ? 'bg-white/14' : 'bg-slate-100 dark:bg-slate-800/80'
          }`}
        >
          <Avatar name={contact.displayName || 'Contact'} src={contact.avatarUrl} size="sm" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium truncate">{contact.displayName}</p>
            <p
              className={`text-xs truncate ${
                isOwn ? 'text-indigo-100/80' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {contact.username ? `@${contact.username}` : contact.phone || contact.email || 'Pulse contact'}
            </p>
          </div>
          {contact.userId && onStartDmWithUser && (
            <button
              type="button"
              onClick={() => onStartDmWithUser(contact.userId!)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer shrink-0 ${
                isOwn
                  ? 'bg-white/20 hover:bg-white/30 text-white'
                  : 'bg-indigo-600 hover:bg-indigo-700 text-white'
              }`}
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span>Chat</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  // Sticker or Animated GIF Card
  if ((message.type === 'sticker' || message.type === 'gif') && message.metadata) {
    const meta = message.metadata as unknown as StickerGifMetadata;
    const item = findStickerOrGif(meta.itemId);
    if (item?.kind === 'gif') {
      return (
        <div
          className={`w-48 h-28 rounded-xl bg-gradient-to-br ${item.bg} text-white flex flex-col items-center justify-center p-3 select-none`}
        >
          <span className={`text-3xl ${item.motionClass ?? ''}`}>{item.glyph}</span>
          <span className="mt-1.5 font-display text-xs font-bold tracking-wider">
            {item.caption}
          </span>
        </div>
      );
    }

    return (
      <div
        className="w-36 h-32 rounded-2xl flex flex-col items-center justify-center p-3 select-none border border-slate-200/80 dark:border-slate-700"
        style={{ backgroundColor: item?.bg ?? '#EEF2FF', color: item?.accent ?? '#4F46E5' }}
      >
        <span className="text-4xl">{item?.glyph ?? '✨'}</span>
        <span className="mt-2 font-display text-xs font-bold tracking-wide">
          {item?.caption ?? meta.label}
        </span>
      </div>
    );
  }

  // Interactive Poll
  if (message.type === 'poll' && message.poll) {
    const poll = message.poll;
    return (
      <div className="min-w-[250px] sm:min-w-[290px] space-y-2.5">
        <div className="flex items-start gap-2">
          <BarChart3
            className={`w-4 h-4 mt-0.5 shrink-0 ${
              isOwn ? 'text-indigo-200' : 'text-indigo-600 dark:text-indigo-400'
            }`}
          />
          <div>
            <p className="font-display font-semibold text-sm leading-snug">{poll.question}</p>
            <p
              className={`text-[11px] mt-0.5 ${
                isOwn ? 'text-indigo-100/80' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {poll.allowMultiple ? 'Select one or more' : 'Select one'} ·{' '}
              <span className="font-mono tabular-nums">
                {poll.totalVotes} {poll.totalVotes === 1 ? 'vote' : 'votes'}
              </span>
            </p>
          </div>
        </div>

        <div className="space-y-1.5">
          {poll.options.map((opt) => {
            const pct =
              poll.totalVotes > 0 ? Math.round((opt.voteCount / poll.totalVotes) * 100) : 0;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onVotePoll(poll.id, opt.id)}
                title={opt.voterNames.length > 0 ? `Voted by: ${opt.voterNames.join(', ')}` : 'Click to vote'}
                className={`relative w-full text-left px-3 py-2 rounded-xl overflow-hidden border transition-colors cursor-pointer ${
                  isOwn
                    ? opt.votedByMe
                      ? 'border-white/70 bg-white/15'
                      : 'border-white/25 bg-white/8 hover:bg-white/15'
                    : opt.votedByMe
                      ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-500/15'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#090E1A] hover:border-indigo-400'
                }`}
              >
                <div
                  style={{ width: `${pct}%` }}
                  className={`absolute inset-y-0 left-0 transition-all duration-200 ${
                    isOwn
                      ? 'bg-white/20'
                      : 'bg-indigo-500/15 dark:bg-indigo-400/20'
                  }`}
                />
                <div className="relative flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 font-medium min-w-0">
                    <span
                      className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                        opt.votedByMe
                          ? isOwn
                            ? 'bg-white text-indigo-600 border-white'
                            : 'bg-indigo-600 text-white border-indigo-600'
                          : isOwn
                            ? 'border-white/50'
                            : 'border-slate-400'
                      }`}
                    >
                      {opt.votedByMe && <Check className="w-2.5 h-2.5" />}
                    </span>
                    <span className="truncate">{opt.label}</span>
                  </span>
                  <span className="font-mono tabular-nums text-[11px] shrink-0 opacity-85">
                    {opt.voteCount} ({pct}%)
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return null;
}
