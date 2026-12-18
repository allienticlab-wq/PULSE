import { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import {
  AtSign,
  Camera,
  Check,
  Copy,
  Download,
  ImageUp,
  MessageSquarePlus,
  QrCode,
  ScanLine,
  Search,
  X,
} from 'lucide-react';
import type { UserProfile } from '../shared/types.ts';
import type { ThemeMode } from '../lib/theme.ts';
import { authFetch } from '../lib/firebase.ts';
import { Avatar } from './Avatar.tsx';
import { VerifiedBadge } from './VerifiedBadge.tsx';

type ModalTab = 'search' | 'scan' | 'myqr';

interface NewChatModalProps {
  open: boolean;
  currentUser: UserProfile;
  theme: ThemeMode;
  onClose: () => void;
  onStartChat: (targetUserId: number) => Promise<void>;
}

export function extractUsernameFromQrPayload(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Match URL query parameter ?u=<username> (e.g. https://pulse.allienticlab.in/?u=alex)
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      const parsed = new URL(trimmed);
      const u = parsed.searchParams.get('u') || parsed.searchParams.get('username');
      if (u) {
        const clean = u.replace(/^@+/, '').toLowerCase().replace(/[^a-z0-9_]/g, '');
        if (clean.length >= 2) return clean;
      }
      const pathHandle = parsed.pathname.replace(/^\/+@?/, '').split('/')[0];
      if (pathHandle && /^[a-zA-Z0-9_]{2,32}$/.test(pathHandle)) {
        return pathHandle.toLowerCase();
      }
    }
  } catch {
    // Fall through to protocol / handle parsing
  }

  // Match pulse://user/@handle or pulse://u/handle
  const protoMatch = trimmed.match(/^pulse:\/\/(?:user|u)\/@?([a-zA-Z0-9_]{2,32})/i);
  if (protoMatch?.[1]) {
    return protoMatch[1].toLowerCase();
  }

  // Match @handle or plain handle
  const cleanHandle = trimmed.replace(/^@+/, '').toLowerCase();
  if (/^[a-z0-9_]{2,32}$/.test(cleanHandle)) {
    return cleanHandle;
  }

  return null;
}

export function NewChatModal({
  open,
  currentUser,
  theme,
  onClose,
  onStartChat,
}: NewChatModalProps) {
  const [tab, setTab] = useState<ModalTab>('search');
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [startingId, setStartingId] = useState<number | null>(null);

  // QR Scanner state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [manualInput, setManualInput] = useState('');
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const [scannedUser, setScannedUser] = useState<UserProfile | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);

  // My QR ID state
  const [myQrDataUrl, setMyQrDataUrl] = useState('');
  const [copiedField, setCopiedField] = useState<'handle' | 'link' | null>(null);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  const lookupUsername = useCallback(
    async (rawPayload: string) => {
      const handle = extractUsernameFromQrPayload(rawPayload);
      if (!handle) {
        setScanStatus('Could not find a valid Pulse @username in that QR code.');
        return;
      }
      if (currentUser.username && handle === currentUser.username.toLowerCase()) {
        setScanStatus(`@${handle} is your own Pulse ID.`);
        return;
      }

      setLookupBusy(true);
      setScanStatus(null);
      try {
        const res = await authFetch(`/api/users/by-username/${encodeURIComponent(handle)}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.user) {
          setScanStatus(data.error ?? `No user found with @${handle}.`);
          setScannedUser(null);
          return;
        }
        stopCamera();
        setScannedUser(data.user as UserProfile);
      } catch {
        setScanStatus('Network error while looking up username.');
      } finally {
        setLookupBusy(false);
      }
    },
    [currentUser.username, stopCamera],
  );

  // Reset state when modal closes
  useEffect(() => {
    if (!open) {
      stopCamera();
      setScannedUser(null);
      setScanStatus(null);
      setCameraError(null);
      setManualInput('');
    }
  }, [open, stopCamera]);

  // Live username / name search
  useEffect(() => {
    if (!open || tab !== 'search') return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await authFetch(`/api/users/search?q=${encodeURIComponent(query.trim())}`);
        if (res.ok && !cancelled) {
          const data = await res.json();
          setUsers(data.users ?? []);
        }
      } catch {
        // Ignore transient failure
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 160);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, tab, query]);

  // Generate My Pulse ID QR
  const myProfileLink = currentUser.username
    ? `${window.location.origin}/?u=${encodeURIComponent(currentUser.username)}`
    : window.location.origin;

  useEffect(() => {
    if (!open || tab !== 'myqr' || !currentUser.username) return;
    QRCode.toDataURL(myProfileLink, {
      width: 240,
      margin: 2,
      color: {
        dark: theme === 'dark' ? '#F8FAFC' : '#0F172A',
        light: '#00000000',
      },
    })
      .then(setMyQrDataUrl)
      .catch(() => setMyQrDataUrl(''));
  }, [open, tab, currentUser.username, myProfileLink, theme]);

  // Stop camera if user switches away from scan tab
  useEffect(() => {
    if (tab !== 'scan') {
      stopCamera();
    }
  }, [tab, stopCamera]);

  // Cleanup camera on unmount
  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  async function startCameraScanner() {
    setCameraError(null);
    setScanStatus(null);
    setScannedUser(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Camera access is unavailable in this browser. Upload a QR image or paste a @username below.',
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);

      // Attach stream once video element mounts
      window.requestAnimationFrame(() => {
        const video = videoRef.current;
        if (!video || !streamRef.current) return;
        video.srcObject = streamRef.current;
        video
          .play()
          .then(() => {
            const scanFrame = () => {
              const v = videoRef.current;
              const canvas = canvasRef.current;
              if (!v || !canvas || !streamRef.current) return;
              if (v.readyState === v.HAVE_ENOUGH_DATA && v.videoWidth > 0) {
                canvas.width = v.videoWidth;
                canvas.height = v.videoHeight;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (ctx) {
                  ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
                  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
                  const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
                    inversionAttempts: 'dontInvert',
                  });
                  if (decoded?.data) {
                    lookupUsername(decoded.data);
                    return;
                  }
                }
              }
              rafRef.current = window.requestAnimationFrame(scanFrame);
            };
            rafRef.current = window.requestAnimationFrame(scanFrame);
          })
          .catch(() => {
            setCameraError('Could not start video preview. Try uploading a QR screenshot instead.');
            stopCamera();
          });
      });
    } catch {
      setCameraError(
        'Camera permission was denied or no camera was detected. You can upload a QR image instead.',
      );
      stopCamera();
    }
  }

  function handleUploadQrImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setCameraError(null);
    setScanStatus(null);
    setScannedUser(null);

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const maxDim = 900;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        canvas.width = Math.max(1, Math.floor(img.width * scale));
        canvas.height = Math.max(1, Math.floor(img.height * scale));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          setScanStatus('Unable to read image in this browser.');
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(imageData.data, imageData.width, imageData.height);
        if (!decoded?.data) {
          setScanStatus('No Pulse QR code detected in that image. Try a clearer screenshot.');
          return;
        }
        lookupUsername(decoded.data);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setScanStatus('Could not load that image file.');
    };
    img.src = objectUrl;
  }

  async function handleManualLookup(e: React.FormEvent) {
    e.preventDefault();
    if (!manualInput.trim()) return;
    await lookupUsername(manualInput);
  }

  async function handleSelectUser(userId: number) {
    setStartingId(userId);
    try {
      await onStartChat(userId);
      onClose();
    } finally {
      setStartingId(null);
    }
  }

  async function handleCopy(text: string, field: 'handle' | 'link') {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // Ignore clipboard restriction
    }
  }

  function handleDownloadQr() {
    if (!currentUser.username) return;
    QRCode.toDataURL(myProfileLink, {
      width: 512,
      margin: 3,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((url) => {
        const a = document.createElement('a');
        a.href = url;
        a.download = `pulse-id-${currentUser.username}.png`;
        a.click();
      })
      .catch(() => {});
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-t-3xl sm:rounded-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h3 className="font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC]">
              Find people on Pulse
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Search by @username or scan their Pulse ID QR code
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3-Tab Switcher */}
        <div className="px-4 pt-3 pb-2 border-b border-slate-100 dark:border-slate-800">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#090E1A]">
            {(
              [
                { id: 'search', label: 'Search @id', icon: AtSign },
                { id: 'scan', label: 'Scan QR', icon: ScanLine },
                { id: 'myqr', label: 'My QR ID', icon: QrCode },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`min-h-[38px] px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    active
                      ? 'bg-white dark:bg-[#1E293B] text-[#0F172A] dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Tab 1: Search by @username */}
        {tab === 'search' && (
          <>
            <div className="p-4 border-b border-slate-100 dark:border-slate-800">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search by @username, name, or email…"
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-100/80 dark:bg-[#090E1A] border border-transparent focus:border-indigo-500 text-sm text-[#0F172A] dark:text-[#F8FAFC] placeholder:text-slate-400 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
              {loading ? (
                <div className="p-5 space-y-3">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="flex items-center gap-3 animate-pulse">
                      <div className="w-10 h-10 rounded-full bg-slate-200 dark:bg-slate-800" />
                      <div className="flex-1 space-y-1.5">
                        <div className="h-3.5 w-1/3 rounded bg-slate-200 dark:bg-slate-800" />
                        <div className="h-3 w-1/2 rounded bg-slate-100 dark:bg-slate-800/60" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : users.length === 0 ? (
                <div className="px-6 py-10 text-center">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                    {query ? `No Pulse user matched "${query}"` : 'No other accounts registered yet'}
                  </p>
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Try searching by their exact <span className="font-mono">@username</span> or
                    switch to <strong>Scan QR</strong> to add them directly.
                  </p>
                </div>
              ) : (
                users.map((person) => (
                  <button
                    key={person.id}
                    type="button"
                    disabled={startingId === person.id}
                    onClick={() => handleSelectUser(person.id)}
                    className="w-full px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors text-left cursor-pointer disabled:opacity-60"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar
                        name={person.displayName}
                        src={person.avatarUrl}
                        size="sm"
                        online={person.online}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC] truncate flex items-center gap-1">
                          <span className="truncate">{person.displayName}</span>
                          {person.verified && <VerifiedBadge size="xs" />}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {person.username ? (
                            <span className="font-mono text-indigo-600 dark:text-indigo-400">
                              @{person.username}
                            </span>
                          ) : (
                            person.email
                          )}
                          {person.online ? ' · Online' : ''}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1 shrink-0">
                      <MessageSquarePlus className="w-4 h-4" />
                      <span>{startingId === person.id ? 'Opening…' : 'Chat'}</span>
                    </span>
                  </button>
                ))
              )}
            </div>
          </>
        )}

        {/* Tab 2: Live Camera QR Scanner + QR Image Upload */}
        {tab === 'scan' && (
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {scannedUser ? (
              <div className="p-5 rounded-2xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-center space-y-3">
                <div className="flex justify-center">
                  <Avatar
                    name={scannedUser.displayName}
                    src={scannedUser.avatarUrl}
                    size="xl"
                    online={scannedUser.online}
                  />
                </div>
                <div>
                  <h4 className="font-display font-semibold text-base text-[#0F172A] dark:text-[#F8FAFC] inline-flex items-center justify-center gap-1.5">
                    <span>{scannedUser.displayName}</span>
                    {scannedUser.verified && <VerifiedBadge size="sm" />}
                  </h4>
                  {scannedUser.username && (
                    <p className="text-xs font-mono text-indigo-600 dark:text-indigo-400 mt-0.5">
                      @{scannedUser.username}
                    </p>
                  )}
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5">
                    {scannedUser.bio}
                  </p>
                </div>
                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setScannedUser(null)}
                    className="flex-1 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
                  >
                    Scan another
                  </button>
                  <button
                    type="button"
                    disabled={startingId === scannedUser.id}
                    onClick={() => handleSelectUser(scannedUser.id)}
                    className="flex-1 min-h-[42px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <MessageSquarePlus className="w-4 h-4" />
                    <span>{startingId === scannedUser.id ? 'Opening…' : 'Start chat'}</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Camera Viewport */}
                <div className="relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-200 dark:border-slate-800 aspect-[4/3] flex flex-col items-center justify-center">
                  {cameraActive ? (
                    <>
                      <video
                        ref={videoRef}
                        playsInline
                        muted
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                        <div className="w-48 h-48 rounded-2xl border-2 border-indigo-400/90 shadow-[0_0_0_9999px_rgba(9,14,26,0.45)]" />
                      </div>
                      <button
                        type="button"
                        onClick={stopCamera}
                        className="absolute bottom-3 right-3 px-3 py-1.5 rounded-lg bg-slate-900/80 text-white text-xs font-medium cursor-pointer"
                      >
                        Stop camera
                      </button>
                    </>
                  ) : (
                    <div className="p-6 text-center space-y-3">
                      <div className="w-12 h-12 mx-auto rounded-2xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center">
                        <Camera className="w-6 h-6" />
                      </div>
                      <div>
                        <p className="text-sm font-medium text-white">Scan a Pulse ID QR code</p>
                        <p className="text-xs text-slate-400 mt-1">
                          Point your camera at another user&apos;s QR code or upload a screenshot.
                        </p>
                      </div>
                      <div className="flex items-center justify-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={startCameraScanner}
                          className="min-h-[40px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Camera className="w-3.5 h-3.5" />
                          <span>Open camera</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="min-h-[40px] px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <ImageUp className="w-3.5 h-3.5" />
                          <span>Upload QR</span>
                        </button>
                      </div>
                    </div>
                  )}
                  <canvas ref={canvasRef} className="hidden" />
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleUploadQrImage}
                    className="hidden"
                  />
                </div>

                {(cameraError || scanStatus) && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-800 dark:text-amber-200">
                    {cameraError || scanStatus}
                  </div>
                )}

                {/* Instant Handle / Link Lookup Fallback */}
                <form onSubmit={handleManualLookup} className="space-y-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Or enter @username / Pulse QR link directly
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={manualInput}
                      onChange={(e) => setManualInput(e.target.value)}
                      placeholder="@username or https://pulse.allienticlab.in/?u=…"
                      className="flex-1 px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-xs font-mono focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="submit"
                      disabled={lookupBusy || !manualInput.trim()}
                      className="min-h-[40px] px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium cursor-pointer disabled:opacity-50"
                    >
                      {lookupBusy ? 'Finding…' : 'Find'}
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        )}

        {/* Tab 3: My Pulse ID QR Card */}
        {tab === 'myqr' && (
          <div className="flex-1 overflow-y-auto p-6 flex flex-col items-center text-center space-y-4">
            <div className="flex items-center gap-3">
              <Avatar name={currentUser.displayName} src={currentUser.avatarUrl} size="md" />
              <div className="text-left">
                <p className="font-display font-semibold text-sm text-[#0F172A] dark:text-[#F8FAFC] flex items-center gap-1">
                  <span>{currentUser.displayName}</span>
                  {currentUser.verified && <VerifiedBadge size="xs" />}
                </p>
                <p className="text-xs font-mono text-indigo-600 dark:text-indigo-400">
                  {currentUser.username ? `@${currentUser.username}` : 'No @username set'}
                </p>
              </div>
            </div>

            {currentUser.username ? (
              <>
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800">
                  {myQrDataUrl ? (
                    <img
                      src={myQrDataUrl}
                      alt={`Pulse QR ID for @${currentUser.username}`}
                      className="w-52 h-52 rounded-lg"
                    />
                  ) : (
                    <div className="w-52 h-52 rounded-lg bg-slate-200 dark:bg-slate-800 animate-pulse" />
                  )}
                </div>

                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs leading-relaxed">
                  Anyone on Pulse can scan this QR code or open your link to start a direct chat
                  with you instantly.
                </p>

                <div className="w-full grid grid-cols-3 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleCopy(`@${currentUser.username}`, 'handle')}
                    className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-500 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {copiedField === 'handle' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedField === 'handle' ? 'Copied' : 'Copy @id'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleCopy(myProfileLink, 'link')}
                    className="min-h-[40px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-500 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {copiedField === 'link' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedField === 'link' ? 'Copied' : 'Copy link'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadQr}
                    className="min-h-[40px] px-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Save PNG</span>
                  </button>
                </div>
              </>
            ) : (
              <div className="p-5 rounded-2xl bg-slate-50 dark:bg-[#090E1A] border border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                Set a unique <span className="font-mono">@username</span> in{' '}
                <strong>Settings → Profile</strong> to generate your shareable Pulse ID QR code.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
