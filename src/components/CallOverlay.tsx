import { useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  Phone,
  PhoneOff,
  RefreshCw,
  Users,
  Video,
  VideoOff,
  Volume2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  CallSessionDTO,
  CallTransportConfigDTO,
  CallTransportMode,
  CloudflareRealtimePolicy,
  IceServerConfigDTO,
  UserProfile,
} from '../shared/types.ts';
import { CloudflareRealtimeCallManager } from '../lib/cloudflareRealtimeClient.ts';
import { authFetch } from '../lib/firebase.ts';
import { ensureSocketConnected } from '../lib/socket.ts';
import {
  formatCallTimer,
  PulseWebRTCManager,
  startSubtleRingtone,
  type NetworkQuality,
  type RemotePeerState,
} from '../lib/webrtc.ts';
import { Avatar } from './Avatar.tsx';
import { VerifiedBadge } from './VerifiedBadge.tsx';

function StreamVideo({
  stream,
  streamVersion = 0,
  muted,
  mirrored,
  className,
}: {
  stream: MediaStream | null;
  streamVersion?: number;
  muted?: boolean;
  mirrored?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);

  // Clean up srcObject only when the video element actually unmounts
  useEffect(() => {
    return () => {
      if (ref.current) {
        ref.current.srcObject = null;
      }
    };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    // Explicitly mirror muted property for Safari/WebKit autoplay compliance
    el.muted = Boolean(muted);
    el.playsInline = true;

    const tryPlay = () => {
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      if (stream && stream.getVideoTracks().some((t) => t.readyState === 'live')) {
        el.play().catch(() => {});
      }
    };

    tryPlay();

    const onReadyToPlay = () => {
      el.play().catch(() => {});
    };

    const onAddTrack = (event: MediaStreamTrackEvent) => {
      if (event.track.kind === 'video') {
        event.track.addEventListener('unmute', tryPlay);
      }
      tryPlay();
    };

    el.addEventListener('loadedmetadata', onReadyToPlay);
    el.addEventListener('loadeddata', onReadyToPlay);
    el.addEventListener('canplay', onReadyToPlay);
    stream?.addEventListener('addtrack', onAddTrack);
    stream?.addEventListener('removetrack', tryPlay);
    const tracks = stream?.getVideoTracks() ?? [];
    tracks.forEach((t) => t.addEventListener('unmute', tryPlay));

    return () => {
      el.removeEventListener('loadedmetadata', onReadyToPlay);
      el.removeEventListener('loadeddata', onReadyToPlay);
      el.removeEventListener('canplay', onReadyToPlay);
      stream?.removeEventListener('addtrack', onAddTrack);
      stream?.removeEventListener('removetrack', tryPlay);
      tracks.forEach((t) => t.removeEventListener('unmute', tryPlay));
    };
  }, [stream, streamVersion, muted]);

  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={muted}
      className={`${className ?? 'w-full h-full object-cover'} ${mirrored ? '-scale-x-100' : ''}`}
    />
  );
}

function StreamAudio({
  stream,
  streamVersion = 0,
  unlockTick,
  onAutoplayBlocked,
  onPlaying,
}: {
  stream: MediaStream | null;
  streamVersion?: number;
  unlockTick: number;
  onAutoplayBlocked?: () => void;
  onPlaying?: () => void;
}) {
  const ref = useRef<HTMLAudioElement | null>(null);
  const onBlockedRef = useRef(onAutoplayBlocked);
  onBlockedRef.current = onAutoplayBlocked;
  const onPlayingRef = useRef(onPlaying);
  onPlayingRef.current = onPlaying;

  // Release audio pipeline only on component unmount
  useEffect(() => {
    return () => {
      if (ref.current) {
        ref.current.srcObject = null;
      }
    };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const tryPlay = () => {
      if (el.srcObject !== stream) {
        el.srcObject = stream;
      }
      if (stream && stream.getAudioTracks().some((t) => t.readyState === 'live')) {
        el.volume = 1;
        el.muted = false;
        el.play()
          .then(() => {
            onPlayingRef.current?.();
          })
          .catch((err: unknown) => {
            const name = err instanceof DOMException || err instanceof Error ? err.name : '';
            // Only flag autoplay-blocked on genuine NotAllowedError (ignore transient AbortError during stream updates)
            if (name === 'NotAllowedError') {
              onBlockedRef.current?.();
            }
          });
      }
    };

    tryPlay();

    const onAddTrack = (event: MediaStreamTrackEvent) => {
      if (event.track.kind === 'audio') {
        event.track.addEventListener('unmute', tryPlay);
      }
      tryPlay();
    };

    el.addEventListener('loadedmetadata', tryPlay);
    el.addEventListener('canplay', tryPlay);
    stream?.addEventListener('addtrack', onAddTrack);
    stream?.addEventListener('removetrack', tryPlay);
    const tracks = stream?.getAudioTracks() ?? [];
    tracks.forEach((t) => t.addEventListener('unmute', tryPlay));

    return () => {
      el.removeEventListener('loadedmetadata', tryPlay);
      el.removeEventListener('canplay', tryPlay);
      stream?.removeEventListener('addtrack', onAddTrack);
      stream?.removeEventListener('removetrack', tryPlay);
      tracks.forEach((t) => t.removeEventListener('unmute', tryPlay));
    };
  }, [stream, streamVersion, unlockTick]);

  // Use sr-only instead of display:none (className="hidden") so iOS Safari and Android Chrome never suspend call audio
  return <audio ref={ref} autoPlay playsInline className="sr-only" />;
}

export function IncomingCallModal({
  call,
  onAccept,
  onDecline,
}: {
  call: CallSessionDTO;
  onAccept: (call: CallSessionDTO, withVideo: boolean) => void;
  onDecline: (call: CallSessionDTO) => void;
}) {
  useEffect(() => {
    const stopRing = startSubtleRingtone();
    return () => stopRing();
  }, [call.id]);

  return (
    <div className="fixed inset-x-4 top-[max(1rem,var(--safe-top))] sm:inset-x-auto sm:right-5 sm:top-5 z-50 sm:w-[360px] rounded-2xl bg-[#0F172A] text-white border border-slate-700/80 shadow-2xl p-5">
      <div className="flex items-center gap-3.5">
        <Avatar
          name={call.conversationTitle}
          src={call.conversationAvatarUrl ?? call.initiatorAvatarUrl}
          size="md"
          isGroup={call.isGroup}
        />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-indigo-300">
            Incoming {call.isGroup ? 'group ' : ''}
            {call.kind} call
          </p>
          <h3 className="font-display font-semibold text-base truncate flex items-center gap-1.5">
            <span className="truncate">{call.conversationTitle}</span>
            {!call.isGroup && call.conversationVerified && <VerifiedBadge size="sm" />}
          </h3>
          {call.isGroup && (
            <p className="text-xs text-slate-400 truncate">Started by {call.initiatorName}</p>
          )}
        </div>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => onDecline(call)}
          className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <PhoneOff className="w-4 h-4" />
          <span>Decline</span>
        </button>
        <button
          type="button"
          onClick={() => onAccept(call, call.kind === 'video')}
          className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          {call.kind === 'video' ? <Video className="w-4 h-4" /> : <Phone className="w-4 h-4" />}
          <span>Accept</span>
        </button>
      </div>
    </div>
  );
}

interface ActiveCallStudioProps {
  call: CallSessionDTO;
  currentUser: UserProfile;
  initialVideo: boolean;
  initialIceServers?: IceServerConfigDTO[] | null;
  initialTransport?: CallTransportConfigDTO | null;
  onEndCall: () => Promise<void>;
}

export function ActiveCallStudio({
  call,
  currentUser,
  initialVideo,
  initialIceServers,
  initialTransport,
  onEndCall,
}: ActiveCallStudioProps) {
  const [minimized, setMinimized] = useState(false);
  const [muted, setMuted] = useState(false);
  const [videoEnabled, setVideoEnabled] = useState(initialVideo);
  const [screenSharing, setScreenSharing] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [localStreamVersion, setLocalStreamVersion] = useState(0);
  const [remotePeers, setRemotePeers] = useState<RemotePeerState[]>([]);
  const [networkQuality, setNetworkQuality] = useState<NetworkQuality>('good');
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [audioUnlockTick, setAudioUnlockTick] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [ending, setEnding] = useState(false);
  const [bootRetryTick, setBootRetryTick] = useState(0);
  const [activeTransport, setActiveTransport] = useState<CallTransportMode>(() =>
    initialTransport?.mode === 'cloudflare-sfu' && initialTransport.cfRealtimeAvailable
      ? 'cloudflare-sfu'
      : 'p2p',
  );

  const managerRef = useRef<PulseWebRTCManager | CloudflareRealtimeCallManager | null>(null);
  const initialVideoRef = useRef(initialVideo);
  const videoEnabledRef = useRef(videoEnabled);
  videoEnabledRef.current = videoEnabled;
  const activeTransportRef = useRef<CallTransportMode>(activeTransport);
  activeTransportRef.current = activeTransport;
  const initialIceServersRef = useRef(initialIceServers);
  initialIceServersRef.current = initialIceServers;
  const cfRealtimeAvailableRef = useRef<boolean>(initialTransport?.cfRealtimeAvailable ?? false);
  const cfRealtimePolicyRef = useRef<CloudflareRealtimePolicy>(initialTransport?.policy ?? 'auto');
  const sfuFailedRef = useRef<boolean>(false);
  const upgradingTransportRef = useRef<boolean>(false);
  const lastBootTransportRef = useRef<CallTransportMode>(activeTransport);

  // Elapsed timer while connected or waiting
  useEffect(() => {
    const baseMs = call.connectedAt
      ? new Date(call.connectedAt).getTime()
      : new Date(call.startedAt).getTime();

    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - baseMs) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [call.connectedAt, call.startedAt]);

  // Listen for coordinated room-wide P2P -> Cloudflare Realtime SFU escalation
  useEffect(() => {
    let active = true;
    let boundSocket: Awaited<ReturnType<typeof ensureSocketConnected>> | null = null;

    const onUseSfu = (payload: { callId: number; reason?: string }) => {
      if (!active || payload.callId !== call.id) return;
      if (activeTransportRef.current === 'cloudflare-sfu' || sfuFailedRef.current) return;
      initialVideoRef.current = videoEnabledRef.current;
      cfRealtimeAvailableRef.current = true;
      upgradingTransportRef.current = true;
      setNotice('Switching to Cloudflare Edge for a smoother connection…');
      setActiveTransport('cloudflare-sfu');
    };

    ensureSocketConnected(8000)
      .then((sock) => {
        if (!active) return;
        boundSocket = sock;
        sock.on('call:use_sfu', onUseSfu);
      })
      .catch(() => {});

    return () => {
      active = false;
      boundSocket?.off('call:use_sfu', onUseSfu);
    };
  }, [call.id]);

  // Initialize WebRTC Peer Manager (direct P2P or Cloudflare Realtime SFU)
  useEffect(() => {
    let active = true;

    async function boot() {
      let socket;
      try {
        socket = await ensureSocketConnected(8000);
      } catch (err) {
        if (active) {
          setNotice(
            err instanceof Error
              ? err.message
              : 'Signaling connection unavailable — tap Reconnect to retry.',
          );
        }
        return;
      }
      if (!active || !socket) return;

      let iceServers: IceServerConfigDTO[] =
        Array.isArray(initialIceServersRef.current) && initialIceServersRef.current.length > 0
          ? initialIceServersRef.current
          : [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];

      if (!initialIceServersRef.current || initialIceServersRef.current.length === 0) {
        try {
          const res = await authFetch('/api/calls/ice-config');
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
              iceServers = data.iceServers;
              initialIceServersRef.current = data.iceServers;
            }
            if (typeof data.cfRealtimeAvailable === 'boolean') {
              cfRealtimeAvailableRef.current = data.cfRealtimeAvailable;
            }
            if (typeof data.cfRealtimePolicy === 'string') {
              cfRealtimePolicyRef.current = data.cfRealtimePolicy as CloudflareRealtimePolicy;
            }
          }
        } catch {
          // Fallback STUN already set
        }
      }

      if (!active || !socket) return;

      const sharedCallbacks = {
        onPeersChanged: (peers: RemotePeerState[]) => {
          if (active) setRemotePeers(peers);
        },
        onLocalStreamChanged: (stream: MediaStream | null) => {
          if (active) {
            setLocalStream(stream);
            setLocalStreamVersion((v) => v + 1);
          }
        },
        onScreenShareChanged: (sharing: boolean) => {
          if (active) setScreenSharing(sharing);
        },
        onNetworkQualityChanged: (quality: NetworkQuality, rtt: number | null) => {
          if (active) {
            setNetworkQuality(quality);
            setRttMs(rtt);
          }
        },
        onNotice: (msg: string) => {
          if (active) setNotice(msg);
        },
      };

      const mgr =
        activeTransport === 'cloudflare-sfu'
          ? new CloudflareRealtimeCallManager({
              callId: call.id,
              currentUserId: currentUser.id,
              socket,
              iceServers,
              callbacks: {
                ...sharedCallbacks,
                onSfuFailed: () => {
                  if (!active) return;
                  sfuFailedRef.current = true;
                  initialVideoRef.current = videoEnabledRef.current;
                  setNotice('Cloudflare Edge unavailable — using direct peer connection.');
                  setActiveTransport('p2p');
                },
              },
            })
          : new PulseWebRTCManager({
              callId: call.id,
              currentUserId: currentUser.id,
              socket,
              iceServers,
              callbacks: {
                ...sharedCallbacks,
                onFallbackRecommended: (reason) => {
                  if (
                    !active ||
                    !cfRealtimeAvailableRef.current ||
                    cfRealtimePolicyRef.current === 'off' ||
                    sfuFailedRef.current ||
                    activeTransportRef.current === 'cloudflare-sfu'
                  ) {
                    return;
                  }
                  initialVideoRef.current = videoEnabledRef.current;
                  upgradingTransportRef.current = true;
                  setNotice('Direct connection stalled — switching to Cloudflare Edge…');
                  socket.emit('call:upgrade_sfu', { callId: call.id, reason });
                  setActiveTransport('cloudflare-sfu');
                },
              },
            });

      if (lastBootTransportRef.current !== activeTransport) {
        lastBootTransportRef.current = activeTransport;
        // Brief settle delay so previous media tracks release camera/mic cleanly on Windows/mobile
        await new Promise((r) => window.setTimeout(r, 150));
        if (!active) {
          mgr.destroy();
          return;
        }
      }

      managerRef.current = mgr;
      const ready = await mgr.start(initialVideoRef.current);
      if (active) {
        setMuted(!ready.audioReady);
        setVideoEnabled(ready.videoReady);
      }
    }

    boot();

    return () => {
      active = false;
      const mgr = managerRef.current;
      managerRef.current = null;
      if (mgr instanceof PulseWebRTCManager) {
        mgr.destroy({ silentRoomLeave: upgradingTransportRef.current });
      } else {
        mgr?.destroy();
      }
      upgradingTransportRef.current = false;
    };
  }, [call.id, currentUser.id, activeTransport, bootRetryTick]);

  async function handleToggleMute() {
    const next = !muted;
    const actual = await managerRef.current?.setMuted(next);
    if (typeof actual === 'boolean') {
      setMuted(actual);
    } else {
      setMuted(next);
    }
  }

  async function handleToggleVideo() {
    const next = !videoEnabled;
    const actual = await managerRef.current?.toggleVideo(next);
    if (typeof actual === 'boolean') setVideoEnabled(actual);
  }

  async function handleToggleScreenShare() {
    if (screenSharing) {
      await managerRef.current?.stopScreenShare();
    } else {
      await managerRef.current?.startScreenShare();
    }
  }

  function handleUnlockAudio() {
    setAudioBlocked(false);
    setAudioUnlockTick((v) => v + 1);
  }

  async function handleHangup() {
    if (ending) return;
    setEnding(true);
    managerRef.current?.destroy();
    managerRef.current = null;
    await onEndCall();
  }

  const joinedParticipantCount = Math.max(
    remotePeers.length + 1,
    call.participants.filter((p) => p.status === 'joined').length,
  );
  const screenSharePeer = remotePeers.find((p) => p.screenSharing);
  const isPeerConnected = (peer: RemotePeerState) =>
    peer.iceConnectionState === 'connected' ||
    peer.iceConnectionState === 'completed' ||
    peer.connectionState === 'connected';
  const hasRemoteVideo = (peer: RemotePeerState) => {
    const source = peer.videoStream ?? peer.stream;
    const videoTracks = source?.getVideoTracks().filter((t) => t.readyState === 'live') ?? [];
    if (videoTracks.length === 0) return false;
    if (peer.videoEnabled || peer.screenSharing) return true;
    return videoTracks.some((t) => !t.muted);
  };

  const anyPeerConnected = remotePeers.some(isPeerConnected);
  const networkLabel =
    networkQuality === 'reconnecting'
      ? 'Reconnecting…'
      : networkQuality === 'weak'
        ? `Weak network${rttMs ? ` · ${rttMs}ms` : ''}`
        : networkQuality === 'fair'
          ? `Fair${rttMs ? ` · ${rttMs}ms` : ''}`
          : rttMs !== null
            ? `HD · ${rttMs}ms`
            : anyPeerConnected
              ? 'Connected'
              : call.status === 'active' || remotePeers.length > 0
                ? 'Connecting…'
                : 'Ringing…';

  const totalTiles = remotePeers.length + 1;
  const gridColsClass =
    totalTiles <= 1
      ? 'grid-cols-1 max-w-2xl'
      : totalTiles === 2
        ? 'grid-cols-1 md:grid-cols-2 max-w-5xl'
        : totalTiles <= 4
          ? 'grid-cols-1 sm:grid-cols-2 max-w-5xl'
          : 'grid-cols-2 lg:grid-cols-3 max-w-6xl';

  useEffect(() => {
    if (anyPeerConnected && networkQuality === 'good' && notice) {
      const lower = notice.toLowerCase();
      const isPermissionOrHardwareWarning =
        lower.includes('permission') ||
        lower.includes('microphone') ||
        lower.includes('camera') ||
        lower.includes('headset') ||
        lower.includes('read-only') ||
        lower.includes('unavailable');
      if (!isPermissionOrHardwareWarning) {
        setNotice(null);
      }
    }
  }, [anyPeerConnected, networkQuality, notice]);

  const anyPeerConnecting = remotePeers.some((p) => !isPeerConnected(p));
  const showReconnectButton =
    networkQuality === 'weak' ||
    networkQuality === 'reconnecting' ||
    !managerRef.current ||
    (anyPeerConnecting && elapsedSec >= 4) ||
    Boolean(notice);

  const handleManualReconnect = async () => {
    setNotice('Refreshing ICE / TURN credentials and reconnecting…');
    let freshIceServers: IceServerConfigDTO[] | undefined;
    try {
      const res = await authFetch('/api/calls/ice-config?refresh=1');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          freshIceServers = data.iceServers;
          initialIceServersRef.current = data.iceServers;
        }
      }
    } catch {
      // Proceed with existing ICE servers if refresh fetch failed
    }

    if (!managerRef.current) {
      setBootRetryTick((n) => n + 1);
    } else {
      managerRef.current.triggerIceRestartAll(freshIceServers);
    }
  };

  const isPeerVerified = (userId: number) =>
    Boolean(call.participants.find((p) => p.userId === userId)?.verified);

  return (
    <>
      {/* Persistent audio elements stay mounted across minimized/expanded toggles so call audio never drops */}
      {remotePeers.map((peer) => (
        <StreamAudio
          key={peer.userId}
          stream={peer.audioStream ?? peer.stream}
          streamVersion={peer.streamVersion}
          unlockTick={audioUnlockTick}
          onAutoplayBlocked={() => setAudioBlocked(true)}
          onPlaying={() => setAudioBlocked(false)}
        />
      ))}

      {minimized ? (
        <div className="fixed bottom-20 lg:bottom-5 right-4 z-50 w-[310px] rounded-2xl bg-[#0F172A] text-white border border-slate-700 shadow-2xl px-4 py-3 flex flex-col gap-2">
          {audioBlocked && (
            <button
              type="button"
              onClick={handleUnlockAudio}
              className="w-full px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>Tap to enable call audio</span>
            </button>
          )}
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setMinimized(false)}
              className="flex items-center gap-2.5 min-w-0 text-left flex-1 cursor-pointer"
            >
              <Avatar
                name={call.conversationTitle}
                src={call.conversationAvatarUrl}
                size="sm"
                isGroup={call.isGroup}
              />
              <div className="min-w-0">
                <p className="text-xs font-display font-semibold truncate flex items-center gap-1">
                  <span className="truncate">{call.conversationTitle}</span>
                  {!call.isGroup && call.conversationVerified && <VerifiedBadge size="xs" />}
                </p>
                <p className="text-[11px] font-mono tabular-nums text-emerald-400">
                  {formatCallTimer(elapsedSec)} · {networkLabel}
                </p>
              </div>
            </button>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={handleToggleMute}
                className={`w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer ${
                  muted ? 'bg-rose-500/20 text-rose-300' : 'bg-slate-800 hover:bg-slate-700 text-white'
                }`}
                aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
              >
                {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => setMinimized(false)}
                className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 text-white flex items-center justify-center cursor-pointer"
                aria-label="Expand call"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleHangup}
                className="w-9 h-9 rounded-xl bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center cursor-pointer"
                aria-label="End call"
              >
                <PhoneOff className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="fixed inset-0 z-50 h-[var(--app-height,100dvh)] bg-[#090E1A] text-[#F8FAFC] flex flex-col">

      {/* Top Call Bar */}
      <header className="min-h-16 pt-[var(--safe-top)] px-4 sm:px-6 border-b border-slate-800/80 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <Avatar
            name={call.conversationTitle}
            src={call.conversationAvatarUrl}
            size="sm"
            isGroup={call.isGroup}
          />
          <div className="min-w-0">
            <h2 className="font-display font-semibold text-sm sm:text-base truncate flex items-center gap-1.5">
              <span className="truncate">{call.conversationTitle}</span>
              {!call.isGroup && call.conversationVerified && <VerifiedBadge size="sm" />}
            </h2>
            <div className="flex items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
              <span>{formatCallTimer(elapsedSec)}</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                <Users className="w-3.5 h-3.5" />
                {joinedParticipantCount}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {activeTransport === 'cloudflare-sfu' && (
            <div
              className="px-2.5 py-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 text-indigo-200 text-[11px] font-mono tracking-tight hidden md:inline-flex items-center"
              title="Routed through Cloudflare Realtime Edge SFU"
            >
              Edge SFU
            </div>
          )}

          <div
            className={`px-3 py-1.5 rounded-xl border text-xs font-mono tabular-nums inline-flex items-center gap-1.5 ${
              networkQuality === 'reconnecting' || networkQuality === 'weak'
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                : 'bg-slate-800/80 border-slate-700 text-slate-300'
            }`}
          >
            {networkQuality === 'reconnecting' || networkQuality === 'weak' ? (
              <WifiOff className="w-3.5 h-3.5" />
            ) : (
              <Wifi className="w-3.5 h-3.5 text-emerald-400" />
            )}
            <span className="hidden sm:inline">{networkLabel}</span>
          </div>

          {showReconnectButton && (
            <button
              type="button"
              onClick={handleManualReconnect}
              className="min-h-[38px] px-3 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              title="Reconnect call media"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Reconnect</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setMinimized(true)}
            className="min-h-[40px] min-w-[40px] rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
            title="Minimize to chat"
            aria-label="Minimize call"
          >
            <Minimize2 className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Audio Autoplay Unlock Banner (iOS Safari / strict Chrome) */}
      {audioBlocked && (
        <button
          type="button"
          onClick={handleUnlockAudio}
          className="w-full px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
        >
          <Volume2 className="w-4 h-4" />
          <span>Browser muted call speaker — tap here to enable call audio</span>
        </button>
      )}

      {/* Active Self Screen Share Banner */}
      {screenSharing && (
        <div className="px-4 py-2 bg-emerald-500/15 border-b border-emerald-500/30 flex items-center justify-center gap-3 text-xs text-emerald-200">
          <span>You are sharing your screen</span>
          <button
            type="button"
            onClick={handleToggleScreenShare}
            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer"
          >
            Stop sharing
          </button>
        </div>
      )}

      {/* Notice / Reconnection Banner */}
      {(notice || networkQuality === 'reconnecting') && (
        <div className="px-4 py-2 bg-amber-500/15 border-b border-amber-500/30 flex items-center justify-center gap-2 text-center text-xs text-amber-200">
          <span>
            {networkQuality === 'reconnecting'
              ? 'Connection interrupted — reconnecting media…'
              : notice}
          </span>
          {notice && networkQuality !== 'reconnecting' && (
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="p-0.5 rounded hover:bg-amber-500/20 text-amber-200 cursor-pointer"
              aria-label="Dismiss notice"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Main Stage */}
      <main className="flex-1 overflow-y-auto p-4 sm:p-6 flex items-center justify-center">
        {screenSharePeer ? (
          <div className="w-full max-w-6xl h-full flex flex-col lg:flex-row gap-4">
            {/* Screen Share Spotlight */}
            <div className="flex-1 min-h-[300px] rounded-2xl bg-[#111827] border border-slate-800 overflow-hidden relative flex items-center justify-center">
              <StreamVideo
                stream={screenSharePeer.videoStream ?? screenSharePeer.stream}
                streamVersion={screenSharePeer.streamVersion}
                muted
                className="w-full h-full object-contain bg-black"
              />
              <div className="absolute bottom-3 left-3 px-3 py-1.5 rounded-xl bg-slate-950/75 text-xs font-medium">
                {screenSharePeer.displayName} is sharing screen
              </div>
            </div>

            {/* Side Participants Strip */}
            <div className="lg:w-64 flex lg:flex-col gap-3 overflow-x-auto lg:overflow-y-auto shrink-0">
              {remotePeers.map((peer) => (
                <div
                  key={peer.userId}
                  className="w-44 lg:w-full h-32 rounded-2xl bg-[#111827] border border-slate-800 overflow-hidden relative flex flex-col items-center justify-center shrink-0"
                >
                  <Avatar name={peer.displayName} src={peer.avatarUrl} size="md" />
                  <p className="mt-2 text-xs font-medium truncate max-w-[90%] inline-flex items-center gap-1">
                    <span className="truncate">{peer.displayName}</span>
                    {isPeerVerified(peer.userId) && <VerifiedBadge size="xs" />}
                  </p>
                </div>
              ))}
              <div className="w-44 lg:w-full h-32 rounded-2xl bg-[#111827] border border-slate-800 overflow-hidden relative flex flex-col items-center justify-center shrink-0">
                {videoEnabled && localStream ? (
                  <StreamVideo
                    stream={localStream}
                    streamVersion={localStreamVersion}
                    muted
                    mirrored
                  />
                ) : (
                  <Avatar name={currentUser.displayName} src={currentUser.avatarUrl} size="md" />
                )}
                <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-lg bg-slate-950/75 text-[11px]">
                  You
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div className={`w-full mx-auto grid ${gridColsClass} gap-4`}>
            {/* Waiting state when no remote peer has joined yet */}
            {remotePeers.length === 0 && (
              <div className="aspect-video min-h-[260px] rounded-2xl bg-[#111827] border border-slate-800 flex flex-col items-center justify-center p-6 text-center">
                <Avatar
                  name={call.conversationTitle}
                  src={call.conversationAvatarUrl}
                  size="xl"
                  isGroup={call.isGroup}
                />
                <h3 className="mt-4 font-display font-semibold text-lg inline-flex items-center justify-center gap-1.5">
                  <span>{call.conversationTitle}</span>
                  {!call.isGroup && call.conversationVerified && <VerifiedBadge size="sm" />}
                </h3>
                <p className="mt-1 text-xs text-slate-400">
                  {call.status === 'active'
                    ? 'Connecting media…'
                    : call.isGroup
                      ? 'Waiting for group members to join…'
                      : 'Ringing… waiting for answer'}
                </p>
              </div>
            )}

            {/* Remote Peer Tiles */}
            {remotePeers.map((peer) => (
              <div
                key={peer.userId}
                className="aspect-video min-h-[240px] rounded-2xl bg-[#111827] border border-slate-800 overflow-hidden relative flex flex-col items-center justify-center"
              >
                {hasRemoteVideo(peer) ? (
                  <StreamVideo
                    stream={peer.videoStream ?? peer.stream}
                    streamVersion={peer.streamVersion}
                    muted
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center p-6">
                    <Avatar name={peer.displayName} src={peer.avatarUrl} size="xl" />
                    <p className="mt-3 font-display font-semibold text-base inline-flex items-center gap-1">
                      <span>{peer.displayName}</span>
                      {isPeerVerified(peer.userId) && <VerifiedBadge size="xs" />}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {peer.reconnecting
                        ? 'Reconnecting…'
                        : isPeerConnected(peer)
                          ? 'Voice connected'
                          : 'Connecting audio…'}
                    </p>
                  </div>
                )}

                <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
                  <span className="px-2.5 py-1 rounded-lg bg-slate-950/75 text-xs font-medium truncate inline-flex items-center gap-1 max-w-[80%]">
                    <span className="truncate">{peer.displayName}</span>
                    {isPeerVerified(peer.userId) && <VerifiedBadge size="xs" />}
                  </span>
                  {peer.muted && (
                    <span className="p-1.5 rounded-lg bg-rose-600/85 text-white" title="Muted">
                      <MicOff className="w-3.5 h-3.5" />
                    </span>
                  )}
                </div>
              </div>
            ))}

            {/* Local Self Tile */}
            <div className="aspect-video min-h-[240px] rounded-2xl bg-[#111827] border border-indigo-500/30 overflow-hidden relative flex flex-col items-center justify-center">
              {(videoEnabled || screenSharing) && localStream ? (
                <StreamVideo
                  stream={localStream}
                  streamVersion={localStreamVersion}
                  muted
                  mirrored={!screenSharing}
                  className={screenSharing ? 'w-full h-full object-contain bg-black' : 'w-full h-full object-cover'}
                />
              ) : (
                <div className="flex flex-col items-center justify-center p-6">
                  <Avatar name={currentUser.displayName} src={currentUser.avatarUrl} size="xl" />
                  <p className="mt-3 font-display font-semibold text-base inline-flex items-center gap-1">
                    <span>{currentUser.displayName} (You)</span>
                    {currentUser.verified && <VerifiedBadge size="xs" />}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {muted ? 'Microphone muted' : 'Camera off'}
                  </p>
                </div>
              )}

              <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between gap-2">
                <span className="px-2.5 py-1 rounded-lg bg-slate-950/75 text-xs font-medium inline-flex items-center gap-1">
                  <span>You {screenSharing ? '· Sharing screen' : ''}</span>
                  {currentUser.verified && <VerifiedBadge size="xs" />}
                </span>
                {muted && (
                  <span className="p-1.5 rounded-lg bg-rose-600/85 text-white" title="Muted">
                    <MicOff className="w-3.5 h-3.5" />
                  </span>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Bottom Control Dock */}
      <footer className="px-4 pt-4 pb-[max(1.25rem,var(--safe-bottom))] border-t border-slate-800/80 flex items-center justify-center gap-3 shrink-0">
        <button
          type="button"
          onClick={handleToggleMute}
          className={`min-h-[48px] min-w-[48px] px-4 rounded-2xl text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            muted
              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
              : 'bg-slate-800 hover:bg-slate-700 text-white'
          }`}
          aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
        >
          {muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          <span className="hidden sm:inline">{muted ? 'Unmute' : 'Mute'}</span>
        </button>

        <button
          type="button"
          onClick={handleToggleVideo}
          className={`min-h-[48px] min-w-[48px] px-4 rounded-2xl text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            videoEnabled
              ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
          }`}
          aria-label={videoEnabled ? 'Turn camera off' : 'Turn camera on'}
        >
          {videoEnabled ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
          <span className="hidden sm:inline">{videoEnabled ? 'Camera on' : 'Camera'}</span>
        </button>

        <button
          type="button"
          onClick={handleToggleScreenShare}
          className={`min-h-[48px] min-w-[48px] px-4 rounded-2xl text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            screenSharing
              ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
          }`}
          aria-label={screenSharing ? 'Stop screen sharing' : 'Share screen'}
        >
          {screenSharing ? <MonitorOff className="w-5 h-5" /> : <MonitorUp className="w-5 h-5" />}
          <span className="hidden sm:inline">{screenSharing ? 'Stop share' : 'Share screen'}</span>
        </button>

        <button
          type="button"
          onClick={handleHangup}
          disabled={ending}
          className="min-h-[48px] px-6 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
          aria-label="End call"
        >
          <PhoneOff className="w-5 h-5" />
          <span>{call.isGroup ? 'Leave' : 'End'}</span>
        </button>
      </footer>
        </div>
      )}
    </>
  );
}
