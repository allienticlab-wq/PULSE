import 'webrtc-adapter';
import type { Socket } from 'socket.io-client';
import type { IceServerConfigDTO } from '../shared/types.ts';

export type NetworkQuality = 'good' | 'fair' | 'weak' | 'reconnecting';
export type BitrateTier = 'hd' | 'balanced' | 'low' | 'ultra-low';

export interface AdaptiveMediaProfile {
  tier: BitrateTier;
  quality: Exclude<NetworkQuality, 'reconnecting'>;
  videoMaxBitrateBps: number;
  videoMaxFramerate: number;
  scaleResolutionDownBy: number;
  degradationPreference: RTCDegradationPreference;
  audioMaxBitrateBps: number;
  videoPriority: 'very-low' | 'low' | 'medium' | 'high';
}

export interface NetworkSampleMetrics {
  rttMs: number | null;
  packetLossPct: number | null;
  jitterMs: number | null;
  availableOutgoingBitrateBps: number | null;
}

export interface CodecCapabilityLike {
  mimeType: string;
  clockRate?: number;
  channels?: number;
  sdpFmtpLine?: string;
}

export interface RemotePeerState {
  userId: number;
  displayName: string;
  avatarUrl: string | null;
  stream: MediaStream | null;
  audioStream: MediaStream | null;
  videoStream: MediaStream | null;
  streamVersion: number;
  muted: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
  connectionState: RTCPeerConnectionState | 'connecting';
  iceConnectionState: RTCIceConnectionState;
  reconnecting: boolean;
}

interface PeerPresencePayload {
  userId: number;
  displayName: string;
  avatarUrl: string | null;
  muted: boolean;
  videoEnabled: boolean;
  screenSharing: boolean;
}

interface SignalPayload {
  callId: number;
  fromUserId: number;
  fromDisplayName: string;
  fromAvatarUrl: string | null;
  description: RTCSessionDescriptionInit | null;
  candidate: RTCIceCandidateInit | null;
  iceRestart?: boolean;
}

interface NetworkHintPayload {
  callId: number;
  fromUserId: number;
  suggestedTier: BitrateTier;
}

export interface WebRTCManagerCallbacks {
  onPeersChanged: (peers: RemotePeerState[]) => void;
  onLocalStreamChanged: (stream: MediaStream | null) => void;
  onScreenShareChanged: (sharing: boolean) => void;
  onNetworkQualityChanged: (quality: NetworkQuality, rttMs: number | null) => void;
  onNotice: (message: string) => void;
  onFallbackRecommended?: (reason: string) => void;
}

interface PacketCounterSnapshot {
  sent: number;
  lost: number;
  received: number;
  inboundLost: number;
}

interface InternalPeerEntry {
  pc: RTCPeerConnection;
  state: RemotePeerState;
  tracks: MediaStreamTrack[];
  remoteCombinedStream: MediaStream;
  remoteAudioStream: MediaStream;
  remoteVideoStream: MediaStream;
  explicitVideoOff: boolean;
  signalQueue: Promise<void>;
  audioSender: RTCRtpSender | null;
  videoSender: RTCRtpSender | null;
  pendingCandidates: RTCIceCandidateInit[];
  makingOffer: boolean;
  ignoreOffer: boolean;
  iceRestartAttempts: number;
  disconnectGraceTimer: number | null;
  restartTimer: number | null;
  handshakeTimer: number | null;
  bitrateTier: BitrateTier;
  stableUpSamples: number;
  appliedAudioBitrate: number;
  appliedVideoBitrate: number;
  appliedScaleDown: number;
  statsSnapshot: PacketCounterSnapshot;
  remoteHintTier: BitrateTier | null;
  remoteHintExpiresAt: number;
  lastSentHintAt: number;
}

const TIER_ORDER: readonly BitrateTier[] = ['hd', 'balanced', 'low', 'ultra-low'] as const;

export const ADAPTIVE_PROFILES: Record<BitrateTier, AdaptiveMediaProfile> = {
  hd: {
    tier: 'hd',
    quality: 'good',
    videoMaxBitrateBps: 1_250_000,
    videoMaxFramerate: 24,
    scaleResolutionDownBy: 1,
    degradationPreference: 'balanced',
    audioMaxBitrateBps: 48_000,
    videoPriority: 'medium',
  },
  balanced: {
    tier: 'balanced',
    quality: 'fair',
    videoMaxBitrateBps: 550_000,
    videoMaxFramerate: 20,
    scaleResolutionDownBy: 1.5,
    degradationPreference: 'maintain-framerate',
    audioMaxBitrateBps: 32_000,
    videoPriority: 'medium',
  },
  low: {
    tier: 'low',
    quality: 'weak',
    videoMaxBitrateBps: 220_000,
    videoMaxFramerate: 15,
    scaleResolutionDownBy: 2,
    degradationPreference: 'maintain-framerate',
    audioMaxBitrateBps: 24_000,
    videoPriority: 'low',
  },
  'ultra-low': {
    tier: 'ultra-low',
    quality: 'weak',
    videoMaxBitrateBps: 110_000,
    videoMaxFramerate: 10,
    scaleResolutionDownBy: 3,
    degradationPreference: 'maintain-framerate',
    audioMaxBitrateBps: 18_000,
    videoPriority: 'very-low',
  },
};

export function formatCallTimer(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Ranks RTCRtpCodec capabilities so open-source Opus audio (with RED recovery)
 * and resilient VP8 / Constrained-Baseline H.264 video (plus RTX/RED/FEC repair)
 * are always negotiated first.
 */
export function prioritizeCodecList<T extends CodecCapabilityLike>(
  codecs: readonly T[],
  kind: 'audio' | 'video',
): T[] {
  const score = (codec: T): number => {
    const mime = codec.mimeType.toLowerCase();
    const fmtp = (codec.sdpFmtpLine ?? '').toLowerCase();

    if (kind === 'audio') {
      if (mime === 'audio/opus') return 0;
      if (mime === 'audio/red') return 1;
      if (mime === 'audio/g722') return 2;
      if (mime === 'audio/pcmu' || mime === 'audio/pcma') return 3;
      if (mime === 'audio/cn') return 8;
      if (mime === 'audio/telephone-event') return 9;
      return 5;
    }

    // Video: VP8 first (open-source, ultra-low-latency & packet-loss resilient),
    // H.264 Constrained Baseline second (broad hardware decode / iOS Safari interop),
    // keeping RTX/RED/FEC repair streams immediately behind primary codecs.
    if (mime === 'video/vp8') return 0;
    if (mime === 'video/h264') {
      if (fmtp.includes('profile-level-id=42e0') || fmtp.includes('profile-level-id=4200')) {
        return 1;
      }
      return 2;
    }
    if (mime === 'video/rtx') return 3;
    if (mime === 'video/red' || mime === 'video/ulpfec' || mime === 'video/flexfec-03') return 4;
    if (mime === 'video/vp9') return 5;
    if (mime === 'video/av1') return 6;
    return 7;
  };

  return [...codecs].sort((a, b) => score(a) - score(b));
}

function mergeFmtpParams(existingParams: string, updates: Record<string, string>): string {
  const map = new Map<string, string>();
  const parts = existingParams
    .split(';')
    .map((p) => p.trim())
    .filter(Boolean);

  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx > 0) {
      map.set(part.slice(0, eqIdx).trim(), part.slice(eqIdx + 1).trim());
    } else {
      map.set(part, '');
    }
  }

  for (const [k, v] of Object.entries(updates)) {
    map.set(k, v);
  }

  return Array.from(map.entries())
    .map(([k, v]) => (v === '' ? k : `${k}=${v}`))
    .join(';');
}

function reorderAudioSection(lines: string[], opusMaxBitrateBps: number): string[] {
  const mLine = lines[0];
  const mParts = mLine.split(' ');
  if (mParts.length <= 4) return lines;

  const header = mParts.slice(0, 3);
  const payloadTypes = mParts.slice(3);

  const codecByPt = new Map<string, string>();
  for (const line of lines) {
    const match = line.match(/^a=rtpmap:(\d+)\s+([^/\s]+)/i);
    if (match) {
      codecByPt.set(match[1], match[2].toLowerCase());
    }
  }

  const audioRank = (pt: string): number => {
    const name = codecByPt.get(pt) ?? '';
    if (name === 'opus') return 0;
    if (name === 'red') return 1;
    if (name === 'g722') return 2;
    if (name === 'pcmu' || name === 'pcma') return 3;
    if (name === 'cn') return 8;
    if (name === 'telephone-event') return 9;
    return 5;
  };

  const reordered = [...payloadTypes].sort((a, b) => audioRank(a) - audioRank(b));
  const out = [...lines];
  out[0] = [...header, ...reordered].join(' ');

  // Apply RFC 7587 Opus resilience flags (in-band FEC, DTX, mono voice, bounded VBR)
  const opusPts = payloadTypes.filter((pt) => codecByPt.get(pt) === 'opus');
  const opusTuning: Record<string, string> = {
    minptime: '10',
    useinbandfec: '1',
    usedtx: '1',
    stereo: '0',
    'sprop-stereo': '0',
    cbr: '0',
    maxaveragebitrate: String(Math.max(16_000, Math.min(64_000, Math.round(opusMaxBitrateBps)))),
  };

  for (const pt of opusPts) {
    const fmtpPrefix = `a=fmtp:${pt} `;
    const fmtpIdx = out.findIndex((l) => l.startsWith(fmtpPrefix));
    if (fmtpIdx >= 0) {
      const existing = out[fmtpIdx].slice(fmtpPrefix.length);
      out[fmtpIdx] = `${fmtpPrefix}${mergeFmtpParams(existing, opusTuning)}`;
    } else {
      const rtpmapIdx = out.findIndex((l) => l.startsWith(`a=rtpmap:${pt} `));
      const newLine = `${fmtpPrefix}${mergeFmtpParams('', opusTuning)}`;
      if (rtpmapIdx >= 0) {
        out.splice(rtpmapIdx + 1, 0, newLine);
      } else {
        out.push(newLine);
      }
    }
  }

  return out;
}

function reorderVideoSection(lines: string[]): string[] {
  const mLine = lines[0];
  const mParts = mLine.split(' ');
  if (mParts.length <= 4) return lines;

  const header = mParts.slice(0, 3);
  const payloadTypes = mParts.slice(3);

  const codecByPt = new Map<string, string>();
  const fmtpByPt = new Map<string, string>();
  const rtxByPrimaryPt = new Map<string, string[]>();

  for (const line of lines) {
    const rtpmap = line.match(/^a=rtpmap:(\d+)\s+([^/\s]+)/i);
    if (rtpmap) {
      codecByPt.set(rtpmap[1], rtpmap[2].toLowerCase());
      continue;
    }
    const fmtp = line.match(/^a=fmtp:(\d+)\s+(.+)$/i);
    if (fmtp) {
      fmtpByPt.set(fmtp[1], fmtp[2].toLowerCase());
    }
  }

  const rtxPts = new Set<string>();
  for (const pt of payloadTypes) {
    if (codecByPt.get(pt) === 'rtx') {
      const aptMatch = (fmtpByPt.get(pt) ?? '').match(/(?:^|;|\s)apt=(\d+)/);
      if (aptMatch) {
        const primary = aptMatch[1];
        const list = rtxByPrimaryPt.get(primary) ?? [];
        list.push(pt);
        rtxByPrimaryPt.set(primary, list);
        rtxPts.add(pt);
      }
    }
  }

  const primaryRank = (pt: string): number => {
    const name = codecByPt.get(pt) ?? '';
    const fmtp = fmtpByPt.get(pt) ?? '';
    if (name === 'vp8') return 0;
    if (name === 'h264') {
      if (fmtp.includes('profile-level-id=42e0') || fmtp.includes('profile-level-id=4200')) {
        return 1;
      }
      return 2;
    }
    if (name === 'red' || name === 'ulpfec' || name === 'flexfec-03') return 3;
    if (name === 'vp9') return 4;
    if (name === 'av1') return 5;
    return 6;
  };

  const primaries = payloadTypes.filter((pt) => !rtxPts.has(pt));
  primaries.sort((a, b) => primaryRank(a) - primaryRank(b));

  const reordered: string[] = [];
  const placed = new Set<string>();
  for (const pt of primaries) {
    reordered.push(pt);
    placed.add(pt);
    const matchingRtx = rtxByPrimaryPt.get(pt);
    if (matchingRtx) {
      for (const rtxPt of matchingRtx) {
        if (!placed.has(rtxPt)) {
          reordered.push(rtxPt);
          placed.add(rtxPt);
        }
      }
    }
  }
  // Preserve any unassociated RTX payloads safely at the end
  for (const pt of payloadTypes) {
    if (!placed.has(pt)) {
      reordered.push(pt);
      placed.add(pt);
    }
  }

  const out = [...lines];
  out[0] = [...header, ...reordered].join(' ');
  return out;
}

/**
 * Enhances an SDP offer/answer so Opus audio (with in-band FEC + DTX) and
 * VP8 / Constrained-Baseline H.264 video (with paired RTX/FEC repair streams)
 * are prioritized across all browsers and mobile WebViews.
 */
export function enhanceSdpForResilience(
  sdp: string,
  options: { opusMaxBitrateBps?: number } = {},
): string {
  if (!sdp || !sdp.includes('m=')) return sdp;
  const opusMaxBitrateBps = options.opusMaxBitrateBps ?? 40_000;

  const hasTrailingNewline = sdp.endsWith('\n');
  const rawLines = sdp.replace(/\r\n/g, '\n').split('\n');
  if (hasTrailingNewline && rawLines[rawLines.length - 1] === '') {
    rawLines.pop();
  }

  const sections: string[][] = [];
  let current: string[] = [];

  for (const line of rawLines) {
    if (line.startsWith('m=')) {
      sections.push(current);
      current = [line];
    } else {
      current.push(line);
    }
  }
  sections.push(current);

  const rebuilt = sections.map((sec, idx) => {
    if (idx === 0 || sec.length === 0) return sec;
    if (sec[0].startsWith('m=audio ')) {
      return reorderAudioSection(sec, opusMaxBitrateBps);
    }
    if (sec[0].startsWith('m=video ')) {
      return reorderVideoSection(sec);
    }
    return sec;
  });

  return `${rebuilt.flat().join('\r\n')}${hasTrailingNewline ? '\r\n' : ''}`;
}

/**
 * Multi-metric adaptive bitrate controller with instant downgrade on network stress
 * and hysteresis (2 consecutive clean samples) before stepping quality back up.
 */
export function selectAdaptiveMediaProfile(
  metrics: NetworkSampleMetrics,
  currentTier: BitrateTier,
  stableUpSamples: number,
  ceilingTier: BitrateTier | null = null,
): { profile: AdaptiveMediaProfile; nextTier: BitrateTier; nextStableUpSamples: number } {
  let targetRank = 0; // 0 = hd, 1 = balanced, 2 = low, 3 = ultra-low

  if (metrics.rttMs !== null) {
    if (metrics.rttMs > 480) targetRank = Math.max(targetRank, 3);
    else if (metrics.rttMs > 280) targetRank = Math.max(targetRank, 2);
    else if (metrics.rttMs > 150) targetRank = Math.max(targetRank, 1);
  }

  if (metrics.packetLossPct !== null) {
    if (metrics.packetLossPct >= 10) targetRank = Math.max(targetRank, 3);
    else if (metrics.packetLossPct >= 5) targetRank = Math.max(targetRank, 2);
    else if (metrics.packetLossPct >= 2) targetRank = Math.max(targetRank, 1);
  }

  if (metrics.jitterMs !== null) {
    if (metrics.jitterMs > 80) targetRank = Math.max(targetRank, 3);
    else if (metrics.jitterMs > 45) targetRank = Math.max(targetRank, 2);
    else if (metrics.jitterMs > 25) targetRank = Math.max(targetRank, 1);
  }

  if (
    metrics.availableOutgoingBitrateBps !== null &&
    metrics.availableOutgoingBitrateBps > 0
  ) {
    if (metrics.availableOutgoingBitrateBps < 180_000) targetRank = Math.max(targetRank, 3);
    else if (metrics.availableOutgoingBitrateBps < 420_000) targetRank = Math.max(targetRank, 2);
    else if (metrics.availableOutgoingBitrateBps < 900_000) targetRank = Math.max(targetRank, 1);
  }

  if (ceilingTier) {
    const ceilingRank = TIER_ORDER.indexOf(ceilingTier);
    if (ceilingRank >= 0) {
      targetRank = Math.max(targetRank, ceilingRank);
    }
  }

  const currentRank = Math.max(0, TIER_ORDER.indexOf(currentTier));
  let nextRank = currentRank;
  let nextStableUpSamples = 0;

  if (targetRank > currentRank) {
    // Immediate step-down protects Opus voice & prevents frozen video frames
    nextRank = targetRank;
    nextStableUpSamples = 0;
  } else if (targetRank < currentRank) {
    // Require 2 consecutive healthy intervals before ramping up one tier at a time
    if (stableUpSamples + 1 >= 2) {
      nextRank = Math.max(targetRank, currentRank - 1);
      nextStableUpSamples = 0;
    } else {
      nextRank = currentRank;
      nextStableUpSamples = stableUpSamples + 1;
    }
  }

  const nextTier = TIER_ORDER[nextRank];
  return {
    profile: ADAPTIVE_PROFILES[nextTier],
    nextTier,
    nextStableUpSamples,
  };
}

const VOICE_AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  channelCount: { ideal: 1 },
  sampleRate: { ideal: 48000 },
};

const ADAPTIVE_VIDEO_CONSTRAINTS: MediaTrackConstraints = {
  width: { ideal: 640, max: 1280 },
  height: { ideal: 360, max: 720 },
  frameRate: { ideal: 20, max: 30 },
  facingMode: 'user',
};

export class PulseWebRTCManager {
  private readonly callId: number;
  private readonly currentUserId: number;
  private readonly socket: Socket;
  private iceServers: RTCIceServer[];
  private readonly callbacks: WebRTCManagerCallbacks;

  private peers = new Map<number, InternalPeerEntry>();
  private localStream: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  private cameraVideoTrack: MediaStreamTrack | null = null;
  private muted = false;
  private videoEnabled = false;
  private screenSharing = false;
  private destroyed = false;
  private fallbackRecommendedNotified = false;
  private statsTimer: number | null = null;

  constructor(opts: {
    callId: number;
    currentUserId: number;
    socket: Socket;
    iceServers: IceServerConfigDTO[];
    callbacks: WebRTCManagerCallbacks;
  }) {
    this.callId = opts.callId;
    this.currentUserId = opts.currentUserId;
    this.socket = opts.socket;
    this.iceServers = opts.iceServers as RTCIceServer[];
    this.callbacks = opts.callbacks;
  }

  private describeMediaError(err: unknown, context: 'mic' | 'camera' | 'screen'): string {
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      return 'Calls require an HTTPS connection to access microphone, camera, or screen sharing.';
    }
    const name = err instanceof DOMException || err instanceof Error ? err.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      if (context === 'screen') {
        return 'Screen sharing was cancelled or blocked by browser permissions.';
      }
      return context === 'camera'
        ? 'Camera/microphone permission denied — allow access in your browser address bar.'
        : 'Microphone permission denied — allow access in your browser address bar.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return context === 'camera'
        ? 'No camera or microphone found on this device.'
        : 'No microphone found on this device.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'Microphone or camera is currently in use by another app or tab.';
    }
    if (name === 'NotSupportedError' || name === 'TypeError') {
      return context === 'screen'
        ? 'Screen sharing is not supported on this mobile browser or device.'
        : 'Media capture is not supported in this browser.';
    }
    return context === 'screen'
      ? 'Could not start screen sharing. Check browser permissions and try again.'
      : 'Could not access microphone/camera — joined in listen-only mode.';
  }

  private async acquireAudioStream(): Promise<MediaStream> {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: VOICE_AUDIO_CONSTRAINTS });
    } catch {
      return await navigator.mediaDevices.getUserMedia({ audio: true });
    }
  }

  private async acquireCameraStream(): Promise<MediaStream> {
    try {
      return await navigator.mediaDevices.getUserMedia({ video: ADAPTIVE_VIDEO_CONSTRAINTS });
    } catch {
      return await navigator.mediaDevices.getUserMedia({ video: true });
    }
  }

  async start(initialVideo: boolean): Promise<{ audioReady: boolean; videoReady: boolean }> {
    let audioReady = false;
    let videoReady = false;

    // Bind socket listeners immediately BEFORE getUserMedia so incoming signals during
    // a browser permission prompt are never dropped.
    this.bindSocketListeners();

    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: VOICE_AUDIO_CONSTRAINTS,
            video: initialVideo ? ADAPTIVE_VIDEO_CONSTRAINTS : false,
          });
        } catch (firstErr) {
          const errName = firstErr instanceof Error ? firstErr.name : '';
          if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
            throw firstErr;
          }
          if (errName === 'NotReadableError' || errName === 'TrackStartError') {
            // Brief pause in case a previous stream/tab just released the hardware device
            await new Promise((r) => window.setTimeout(r, 280));
          }
          // Retry with unconstrained defaults for older USB webcams or strict mobile drivers
          stream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: initialVideo,
          });
        }
        this.localStream = stream;
        audioReady = stream.getAudioTracks().length > 0;
        videoReady = stream.getVideoTracks().length > 0;
        this.cameraVideoTrack = stream.getVideoTracks()[0] ?? null;
        this.applyTrackContentHints(stream);
      } catch (err) {
        // Fallback to audio-only if camera failed
        if (initialVideo) {
          try {
            const audioOnly = await this.acquireAudioStream();
            this.localStream = audioOnly;
            audioReady = audioOnly.getAudioTracks().length > 0;
            this.applyTrackContentHints(audioOnly);
            this.callbacks.onNotice('Camera unavailable — joined with microphone only.');
          } catch (audioErr) {
            this.callbacks.onNotice(this.describeMediaError(audioErr, 'camera'));
          }
        } else {
          this.callbacks.onNotice(this.describeMediaError(err, 'mic'));
        }
      }
    } else {
      this.callbacks.onNotice(this.describeMediaError(new Error('Unsupported'), 'mic'));
    }

    if (this.destroyed) {
      this.unbindSocketListeners();
      this.localStream?.getTracks().forEach((t) => t.stop());
      this.localStream = null;
      return { audioReady: false, videoReady: false };
    }

    this.muted = !audioReady;
    this.videoEnabled = videoReady;
    this.callbacks.onLocalStreamChanged(this.getActiveOutboundStream());

    // Bind acquired local tracks to any peer that already signaled while permission prompt was open
    for (const entry of this.peers.values()) {
      const needsRenegotiation = await this.bindLocalTracksToTransceivers(entry);
      if (needsRenegotiation && entry.pc.signalingState === 'stable') {
        void this.enqueuePeerOp(entry, () => this.createAndSendOfferUnlocked(entry, false));
      }
    }

    this.emitJoinRoom();

    this.statsTimer = window.setInterval(() => {
      this.pollNetworkStatsAndAdapt();
    }, 2000);

    return { audioReady, videoReady };
  }

  private lastJoinAckAt = 0;

  private emitJoinRoom() {
    if (this.destroyed) return;
    this.socket.emit(
      'call:join_room',
      {
        callId: this.callId,
        muted: this.muted,
        videoEnabled: this.videoEnabled,
        screenSharing: this.screenSharing,
      },
      (ack?: { ok?: boolean; peers?: PeerPresencePayload[]; error?: string }) => {
        if (this.destroyed) return;
        if (ack?.ok && Array.isArray(ack.peers) && ack.peers.length > 0) {
          this.lastJoinAckAt = Date.now();
          void this.processRoomPeers(ack.peers);
        } else if (ack && ack.ok === false && ack.error) {
          this.callbacks.onNotice(`Call signaling error: ${ack.error}`);
        }
      },
    );
  }

  private enqueuePeerOp(entry: InternalPeerEntry, op: () => Promise<void>): Promise<void> {
    const next = entry.signalQueue
      .catch(() => {})
      .then(async () => {
        if (this.destroyed || entry.pc.signalingState === 'closed') return;
        await op();
      });
    entry.signalQueue = next;
    return next;
  }

  private applyTrackContentHints(stream: MediaStream, isScreen = false) {
    for (const track of stream.getTracks()) {
      try {
        if ('contentHint' in track) {
          if (track.kind === 'audio') {
            track.contentHint = 'speech';
          } else if (track.kind === 'video') {
            track.contentHint = isScreen ? 'detail' : 'motion';
          }
        }
      } catch {
        // Ignore unsupported contentHint
      }
    }
  }

  private bindSocketListeners() {
    this.socket.on('call:room_peers', this.handleRoomPeers);
    this.socket.on('call:peer_ready', this.handlePeerReady);
    this.socket.on('call:peer_left', this.handlePeerLeft);
    this.socket.on('call:signal', this.handleSignal);
    this.socket.on('call:media_state', this.handleRemoteMediaState);
    this.socket.on('call:network_hint', this.handleRemoteNetworkHint);
    this.socket.on('connect', this.handleSocketReconnected);
  }

  private unbindSocketListeners() {
    this.socket.off('call:room_peers', this.handleRoomPeers);
    this.socket.off('call:peer_ready', this.handlePeerReady);
    this.socket.off('call:peer_left', this.handlePeerLeft);
    this.socket.off('call:signal', this.handleSignal);
    this.socket.off('call:media_state', this.handleRemoteMediaState);
    this.socket.off('call:network_hint', this.handleRemoteNetworkHint);
    this.socket.off('connect', this.handleSocketReconnected);
  }

  private handleSocketReconnected = () => {
    if (this.destroyed) return;
    this.emitJoinRoom();
    for (const entry of this.peers.values()) {
      if (
        entry.pc.iceConnectionState === 'disconnected' ||
        entry.pc.iceConnectionState === 'failed'
      ) {
        void this.createAndSendOffer(entry, true);
      }
    }
  };

  private handleRoomPeers = async (payload: {
    callId: number;
    peers: PeerPresencePayload[];
  }) => {
    if (this.destroyed || payload.callId !== this.callId) return;
    // Skip duplicate event emitted immediately after the call:join_room ack delivered the exact same roster
    if (Date.now() - this.lastJoinAckAt < 750) return;
    await this.processRoomPeers(payload.peers);
  };

  private async processRoomPeers(peers: PeerPresencePayload[]) {
    for (const peer of peers) {
      if (peer.userId === this.currentUserId) continue;
      const entry = this.getOrCreatePeer(peer.userId, peer, true);
      // Only initiate an offer when ICE has not already started checking/connected
      const iceState = entry.pc.iceConnectionState;
      const needsOffer =
        this.currentUserId > peer.userId &&
        entry.pc.signalingState === 'stable' &&
        !entry.makingOffer &&
        (iceState === 'new' || iceState === 'failed' || iceState === 'disconnected');
      if (needsOffer) {
        const shouldRestart = iceState === 'failed' || iceState === 'disconnected';
        await this.enqueuePeerOp(entry, () =>
          this.createAndSendOfferUnlocked(entry, shouldRestart),
        );
      }
    }
  }

  private handlePeerReady = async (payload: PeerPresencePayload & { callId: number }) => {
    if (this.destroyed || payload.callId !== this.callId || payload.userId === this.currentUserId) {
      return;
    }

    // If an existing peer entry was already closed/failed when the remote peer rejoined, reset it cleanly
    const prev = this.peers.get(payload.userId);
    if (
      prev &&
      (prev.pc.connectionState === 'closed' ||
        prev.pc.iceConnectionState === 'closed' ||
        prev.pc.iceConnectionState === 'failed')
    ) {
      this.removePeer(payload.userId);
    }

    const entry = this.getOrCreatePeer(payload.userId, payload, true);

    if (this.currentUserId > payload.userId) {
      await this.enqueuePeerOp(entry, async () => {
        if (entry.pc.signalingState !== 'stable' || entry.makingOffer) return;
        // Remote peer just freshly joined (or rejoined) the room, so send offer (with ICE restart if already negotiated)
        const shouldRestart = Boolean(entry.pc.remoteDescription);
        await this.createAndSendOfferUnlocked(entry, shouldRestart);
      });
    }
  };

  private handlePeerLeft = (payload: { callId: number; userId: number }) => {
    if (payload.callId !== this.callId) return;
    this.removePeer(payload.userId);
  };

  private handleRemoteMediaState = (payload: {
    callId: number;
    userId: number;
    muted?: boolean;
    videoEnabled?: boolean;
    screenSharing?: boolean;
  }) => {
    if (payload.callId !== this.callId) return;
    const entry = this.peers.get(payload.userId);
    if (!entry) return;
    if (payload.muted !== undefined) entry.state.muted = payload.muted;
    if (payload.videoEnabled !== undefined) {
      entry.state.videoEnabled = payload.videoEnabled;
      entry.explicitVideoOff = !payload.videoEnabled && !entry.state.screenSharing;
    }
    if (payload.screenSharing !== undefined) {
      entry.state.screenSharing = payload.screenSharing;
      if (payload.screenSharing) {
        entry.explicitVideoOff = false;
      }
    }
    this.emitPeers();
  };

  private handleRemoteNetworkHint = (payload: NetworkHintPayload) => {
    if (this.destroyed || payload.callId !== this.callId) return;
    const entry = this.peers.get(payload.fromUserId);
    if (!entry) return;
    if (!TIER_ORDER.includes(payload.suggestedTier)) return;

    entry.remoteHintTier = payload.suggestedTier;
    entry.remoteHintExpiresAt = Date.now() + 8000;

    const currentIdx = TIER_ORDER.indexOf(entry.bitrateTier);
    const hintIdx = TIER_ORDER.indexOf(payload.suggestedTier);
    if (hintIdx > currentIdx) {
      entry.bitrateTier = payload.suggestedTier;
      entry.stableUpSamples = 0;
      this.applyAdaptiveProfileToPeer(entry, ADAPTIVE_PROFILES[payload.suggestedTier]);
    }
  };

  private handleSignal = (payload: SignalPayload) => {
    if (
      this.destroyed ||
      payload.callId !== this.callId ||
      payload.fromUserId === this.currentUserId
    ) {
      return;
    }

    // Pass authoritativeMediaState=false so incoming SDP/ICE signals NEVER overwrite
    // the peer's live videoEnabled / screenSharing / muted presence flags.
    const entry = this.getOrCreatePeer(
      payload.fromUserId,
      {
        userId: payload.fromUserId,
        displayName: payload.fromDisplayName,
        avatarUrl: payload.fromAvatarUrl,
        muted: false,
        videoEnabled: false,
        screenSharing: false,
      },
      false,
    );

    // Strictly serialize all SDP descriptions and ICE candidates per peer to prevent
    // concurrent setRemoteDescription / createAnswer / addIceCandidate state races.
    void this.enqueuePeerOp(entry, () => this.processSignalUnlocked(entry, payload));
  };

  private async processSignalUnlocked(entry: InternalPeerEntry, payload: SignalPayload) {
    const pc = entry.pc;
    const polite = this.currentUserId < payload.fromUserId;

    try {
      if (payload.description) {
        const readyForOffer =
          !entry.makingOffer && (pc.signalingState === 'stable' || entry.ignoreOffer);
        const offerCollision = payload.description.type === 'offer' && !readyForOffer;

        entry.ignoreOffer = !polite && offerCollision;
        if (entry.ignoreOffer) return;

        // Ignore stale answers when we are already stable
        if (payload.description.type === 'answer' && pc.signalingState !== 'have-local-offer') {
          return;
        }

        if (offerCollision && pc.signalingState !== 'stable') {
          await pc.setLocalDescription({ type: 'rollback' });
        }

        await pc.setRemoteDescription(new RTCSessionDescription(payload.description));
        entry.ignoreOffer = false;
        await this.flushPendingCandidates(entry);

        if (payload.description.type === 'offer') {
          await this.bindLocalTracksToTransceivers(entry);
          this.applyCodecPreferences(pc);
          const rawAnswer = await pc.createAnswer();
          const profile = ADAPTIVE_PROFILES[entry.bitrateTier];
          const tunedAnswer: RTCSessionDescriptionInit = {
            type: rawAnswer.type,
            sdp: rawAnswer.sdp
              ? enhanceSdpForResilience(rawAnswer.sdp, {
                  opusMaxBitrateBps: profile.audioMaxBitrateBps,
                })
              : rawAnswer.sdp,
          };
          try {
            await pc.setLocalDescription(tunedAnswer);
          } catch {
            await pc.setLocalDescription(rawAnswer);
          }
          if (pc.localDescription) {
            this.socket.emit('call:signal', {
              callId: this.callId,
              targetUserId: payload.fromUserId,
              description: {
                type: pc.localDescription.type,
                sdp: pc.localDescription.sdp,
              },
            });
          }
        }
      } else if (payload.candidate) {
        // Per W3C Perfect Negotiation, discard candidates associated with an ignored glare offer
        if (entry.ignoreOffer) return;
        if (pc.remoteDescription && pc.remoteDescription.type) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
          } catch {
            // Ignore late or duplicate ICE candidate
          }
        } else {
          entry.pendingCandidates.push(payload.candidate);
        }
      }
    } catch (err) {
      console.warn('WebRTC signaling error:', err);
      if (!this.destroyed && (pc.iceConnectionState === 'failed' || pc.signalingState !== 'stable')) {
        this.scheduleIceRestart(entry);
      }
    }
  }

  private async flushPendingCandidates(entry: InternalPeerEntry) {
    if (entry.pendingCandidates.length === 0) return;
    const queued = entry.pendingCandidates.splice(0, entry.pendingCandidates.length);
    for (const cand of queued) {
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Ignore invalid/stale buffered candidate
      }
    }
  }

  /**
   * Configures W3C transceiver codec preferences to prioritize Opus (audio)
   * and VP8 -> H.264 Constrained Baseline (video) using only codecs supported
   * by BOTH sender and receiver so Safari/Firefox/Chrome negotiation never rejects.
   */
  private applyCodecPreferences(pc: RTCPeerConnection) {
    if (
      typeof RTCRtpSender === 'undefined' ||
      typeof RTCRtpSender.getCapabilities !== 'function'
    ) {
      return;
    }

    const intersectSendRecv = (kind: 'audio' | 'video'): RTCRtpCodec[] | null => {
      const sendCaps = RTCRtpSender.getCapabilities(kind)?.codecs ?? [];
      if (sendCaps.length === 0) return null;
      const recvCaps =
        typeof RTCRtpReceiver !== 'undefined' && typeof RTCRtpReceiver.getCapabilities === 'function'
          ? (RTCRtpReceiver.getCapabilities(kind)?.codecs ?? [])
          : sendCaps;
      const recvKeys = new Set(
        recvCaps.map((c) => `${c.mimeType.toLowerCase()}|${(c.sdpFmtpLine ?? '').toLowerCase()}`),
      );
      const common = sendCaps.filter((c) =>
        recvKeys.has(`${c.mimeType.toLowerCase()}|${(c.sdpFmtpLine ?? '').toLowerCase()}`),
      );
      const pool = common.length > 0 ? common : sendCaps;
      return prioritizeCodecList(pool, kind);
    };

    const preferredAudio = intersectSendRecv('audio');
    const preferredVideo = intersectSendRecv('video');

    for (const transceiver of pc.getTransceivers()) {
      if (typeof transceiver.setCodecPreferences !== 'function') continue;
      if (transceiver.currentDirection === 'stopped') continue;
      const kind = transceiver.sender.track?.kind ?? transceiver.receiver.track?.kind;
      try {
        if (kind === 'audio' && preferredAudio && preferredAudio.length > 0) {
          transceiver.setCodecPreferences(preferredAudio);
        } else if (kind === 'video' && preferredVideo && preferredVideo.length > 0) {
          transceiver.setCodecPreferences(preferredVideo);
        }
      } catch {
        // Some browser builds restrict setCodecPreferences on certain transceiver states; SDP fallback handles it
      }
    }
  }

  private getActiveAudioTrack(): MediaStreamTrack | null {
    return this.localStream?.getAudioTracks().find((t) => t.readyState !== 'ended') ?? null;
  }

  private getActiveVideoTrack(): MediaStreamTrack | null {
    if (this.screenSharing) {
      return this.screenStream?.getVideoTracks().find((t) => t.readyState !== 'ended') ?? null;
    }
    if (!this.videoEnabled) return null;
    return this.localStream?.getVideoTracks().find((t) => t.readyState !== 'ended') ?? null;
  }

  /**
   * Ensures both audio and video Unified-Plan transceivers are `sendrecv` and bound
   * to the active local tracks. Returns true if SDP renegotiation is needed to activate
   * sending on a previously `recvonly`/`inactive` or newly added transceiver.
   */
  private async bindLocalTracksToTransceivers(entry: InternalPeerEntry): Promise<boolean> {
    const pc = entry.pc;
    const profile = ADAPTIVE_PROFILES[entry.bitrateTier];
    const audioTrack = this.getActiveAudioTrack();
    const videoTrack = this.getActiveVideoTrack();
    let needsRenegotiation = false;

    let audioTransceiver = pc
      .getTransceivers()
      .find(
        (t) =>
          t.currentDirection !== 'stopped' &&
          (t.receiver.track?.kind === 'audio' || t.sender.track?.kind === 'audio'),
      );
    let videoTransceiver = pc
      .getTransceivers()
      .find(
        (t) =>
          t.currentDirection !== 'stopped' &&
          (t.receiver.track?.kind === 'video' || t.sender.track?.kind === 'video'),
      );

    if (!audioTransceiver) {
      audioTransceiver = pc.addTransceiver(audioTrack ?? 'audio', { direction: 'sendrecv' });
      if (audioTrack) needsRenegotiation = true;
    } else {
      try {
        if (audioTransceiver.direction !== 'sendrecv') {
          audioTransceiver.direction = 'sendrecv';
        }
      } catch {
        // Ignore if transceiver direction is immutable
      }
      if (
        audioTrack &&
        audioTransceiver.currentDirection !== null &&
        audioTransceiver.currentDirection !== 'sendrecv' &&
        audioTransceiver.currentDirection !== 'sendonly'
      ) {
        needsRenegotiation = true;
      }
    }

    if (!videoTransceiver) {
      videoTransceiver = pc.addTransceiver(videoTrack ?? 'video', { direction: 'sendrecv' });
      if (videoTrack) needsRenegotiation = true;
    } else {
      try {
        if (videoTransceiver.direction !== 'sendrecv') {
          videoTransceiver.direction = 'sendrecv';
        }
      } catch {
        // Ignore if transceiver direction is immutable
      }
      if (
        videoTrack &&
        videoTransceiver.currentDirection !== null &&
        videoTransceiver.currentDirection !== 'sendrecv' &&
        videoTransceiver.currentDirection !== 'sendonly'
      ) {
        needsRenegotiation = true;
      }
    }

    entry.audioSender = audioTransceiver.sender;
    entry.videoSender = videoTransceiver.sender;

    const outbound = this.getActiveOutboundStream();
    const hadNoAudioTrack = entry.audioSender.track === null;
    const hadNoVideoTrack = entry.videoSender.track === null;

    if (entry.audioSender.track !== audioTrack) {
      await entry.audioSender.replaceTrack(audioTrack).catch(() => {});
      if (audioTrack && outbound && typeof entry.audioSender.setStreams === 'function') {
        try {
          entry.audioSender.setStreams(outbound);
        } catch {
          // Ignore unsupported setStreams
        }
      }
      if (hadNoAudioTrack && audioTrack && pc.remoteDescription) {
        needsRenegotiation = true;
      }
    }
    if (entry.videoSender.track !== videoTrack) {
      await entry.videoSender.replaceTrack(videoTrack).catch(() => {});
      if (videoTrack && outbound && typeof entry.videoSender.setStreams === 'function') {
        try {
          entry.videoSender.setStreams(outbound);
        } catch {
          // Ignore unsupported setStreams
        }
      }
      if (hadNoVideoTrack && videoTrack && pc.remoteDescription) {
        needsRenegotiation = true;
      }
    }
    // Only tune RTP sender parameters once ICE has connected (pre-negotiation setParameters can fail on mobile Safari/Chrome)
    if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
      if (audioTrack) {
        void this.configureSenderParameters(entry.audioSender, 'audio', profile);
      }
      if (videoTrack) {
        void this.configureSenderParameters(entry.videoSender, 'video', profile);
      }
    }
    return needsRenegotiation;
  }

  private syncPeerRemoteStreams(entry: InternalPeerEntry) {
    const live = entry.tracks.filter((t) => t.readyState !== 'ended');
    entry.tracks = live;

    const syncStream = (target: MediaStream, desired: MediaStreamTrack[]) => {
      const desiredIds = new Set(desired.map((t) => t.id));
      for (const existing of target.getTracks()) {
        if (!desiredIds.has(existing.id) || existing.readyState === 'ended') {
          target.removeTrack(existing);
        }
      }
      const existingIds = new Set(target.getTracks().map((t) => t.id));
      for (const track of desired) {
        if (!existingIds.has(track.id)) {
          target.addTrack(track);
        }
      }
    };

    const liveAudio = live.filter((t) => t.kind === 'audio');
    const liveVideo = live.filter((t) => t.kind === 'video');

    syncStream(entry.remoteCombinedStream, live);
    syncStream(entry.remoteAudioStream, liveAudio);
    syncStream(entry.remoteVideoStream, liveVideo);

    entry.state.stream = live.length > 0 ? entry.remoteCombinedStream : null;
    entry.state.audioStream = liveAudio.length > 0 ? entry.remoteAudioStream : null;
    entry.state.videoStream = liveVideo.length > 0 ? entry.remoteVideoStream : null;
    entry.state.streamVersion += 1;
    this.emitPeers();
  }

  private getOrCreatePeer(
    userId: number,
    meta: PeerPresencePayload,
    authoritativeMediaState = false,
  ): InternalPeerEntry {
    const existing = this.peers.get(userId);
    if (existing) {
      let changed = false;
      if (meta.displayName && existing.state.displayName !== meta.displayName) {
        existing.state.displayName = meta.displayName;
        changed = true;
      }
      if (meta.avatarUrl !== undefined && existing.state.avatarUrl !== meta.avatarUrl) {
        existing.state.avatarUrl = meta.avatarUrl ?? existing.state.avatarUrl;
        changed = true;
      }
      if (authoritativeMediaState) {
        existing.state.muted = meta.muted;
        existing.state.videoEnabled = meta.videoEnabled;
        existing.state.screenSharing = meta.screenSharing;
        existing.explicitVideoOff = !meta.videoEnabled && !meta.screenSharing;
        changed = true;
      }
      if (changed) {
        this.emitPeers();
      }
      return existing;
    }

    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceCandidatePoolSize: 8,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    });

    // Start on voice-first balanced profile (550 kbps video / high-priority Opus voice)
    // and ramp smoothly up to HD once RTT & packet loss prove healthy.
    const initialProfile = ADAPTIVE_PROFILES.balanced;
    const isOfferer = this.currentUserId > userId;
    const remoteCombinedStream = new MediaStream();
    const remoteAudioStream = new MediaStream();
    const remoteVideoStream = new MediaStream();

    const entry: InternalPeerEntry = {
      pc,
      state: {
        userId,
        displayName: meta.displayName,
        avatarUrl: meta.avatarUrl,
        stream: null,
        audioStream: null,
        videoStream: null,
        streamVersion: 0,
        muted: meta.muted,
        videoEnabled: meta.videoEnabled,
        screenSharing: meta.screenSharing,
        connectionState: 'connecting',
        iceConnectionState: 'new',
        reconnecting: false,
      },
      tracks: [],
      remoteCombinedStream,
      remoteAudioStream,
      remoteVideoStream,
      explicitVideoOff: authoritativeMediaState
        ? !meta.videoEnabled && !meta.screenSharing
        : false,
      signalQueue: Promise.resolve(),
      audioSender: null,
      videoSender: null,
      pendingCandidates: [],
      makingOffer: false,
      ignoreOffer: false,
      iceRestartAttempts: 0,
      disconnectGraceTimer: null,
      restartTimer: null,
      handshakeTimer: null,
      bitrateTier: initialProfile.tier,
      stableUpSamples: 0,
      appliedAudioBitrate: initialProfile.audioMaxBitrateBps,
      appliedVideoBitrate: initialProfile.videoMaxBitrateBps,
      appliedScaleDown: initialProfile.scaleResolutionDownBy,
      statsSnapshot: { sent: 0, lost: 0, received: 0, inboundLost: 0 },
      remoteHintTier: null,
      remoteHintExpiresAt: 0,
      lastSentHintAt: 0,
    };

    // Offerer pre-allocates both audio & video sendrecv transceivers directly with any active tracks
    // (no un-awaited replaceTrack race before createOffer). Answerer binds on setRemoteDescription.
    if (isOfferer) {
      const outbound = this.getActiveOutboundStream() ?? new MediaStream();
      const audioTrack = this.getActiveAudioTrack();
      const videoTrack = this.getActiveVideoTrack();

      const audioTransceiver = pc.addTransceiver(audioTrack ?? 'audio', {
        direction: 'sendrecv',
        streams: [outbound],
      });
      const videoTransceiver = pc.addTransceiver(videoTrack ?? 'video', {
        direction: 'sendrecv',
        streams: [outbound],
      });
      entry.audioSender = audioTransceiver.sender;
      entry.videoSender = videoTransceiver.sender;

      this.applyCodecPreferences(pc);
    }

    pc.onicecandidate = (event) => {
      // Skip empty end-of-candidates strings that older Safari rejects in addIceCandidate
      if (event.candidate && event.candidate.candidate && !this.destroyed) {
        this.socket.emit('call:signal', {
          callId: this.callId,
          targetUserId: userId,
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (event) => {
      const incomingTrack = event.track;
      entry.tracks = entry.tracks.filter(
        (t) => t.id !== incomingTrack.id && t.readyState !== 'ended',
      );
      entry.tracks.push(incomingTrack);

      // Keep inbound voice jitter buffer tight so audio never drifts into multi-second lag
      if (incomingTrack.kind === 'audio' && event.receiver) {
        const rx = event.receiver as RTCRtpReceiver & {
          playoutDelayHint?: number;
          jitterBufferTarget?: number;
        };
        try {
          if ('playoutDelayHint' in rx) rx.playoutDelayHint = 0.06;
          if ('jitterBufferTarget' in rx) rx.jitterBufferTarget = 60;
        } catch {
          // Ignore unsupported browser hint
        }
      }

      if (incomingTrack.kind === 'video' && !incomingTrack.muted && !entry.explicitVideoOff) {
        entry.state.videoEnabled = true;
      }

      incomingTrack.onunmute = () => {
        if (incomingTrack.kind === 'video' && !entry.explicitVideoOff) {
          entry.state.videoEnabled = true;
        }
        this.syncPeerRemoteStreams(entry);
      };

      incomingTrack.onmute = () => {
        this.emitPeers();
      };

      incomingTrack.onended = () => {
        entry.tracks = entry.tracks.filter((t) => t.id !== incomingTrack.id);
        this.syncPeerRemoteStreams(entry);
      };

      this.syncPeerRemoteStreams(entry);
    };

    pc.oniceconnectionstatechange = () => {
      const iceState = pc.iceConnectionState;
      entry.state.iceConnectionState = iceState;
      if (iceState === 'connected' || iceState === 'completed') {
        entry.iceRestartAttempts = 0;
        entry.state.reconnecting = false;
        if (entry.state.connectionState === 'connecting' || entry.state.connectionState === 'new') {
          entry.state.connectionState = 'connected';
        }
        if (entry.disconnectGraceTimer) {
          window.clearTimeout(entry.disconnectGraceTimer);
          entry.disconnectGraceTimer = null;
        }
        if (entry.restartTimer) {
          window.clearTimeout(entry.restartTimer);
          entry.restartTimer = null;
        }
        if (entry.handshakeTimer) {
          window.clearTimeout(entry.handshakeTimer);
          entry.handshakeTimer = null;
        }
        // Apply initial resilient RTP sender parameters now that transport is negotiated
        const activeProfile = ADAPTIVE_PROFILES[entry.bitrateTier];
        if (entry.audioSender?.track) {
          void this.configureSenderParameters(entry.audioSender, 'audio', activeProfile);
        }
        if (entry.videoSender?.track) {
          void this.configureSenderParameters(entry.videoSender, 'video', activeProfile);
        }
        this.callbacks.onNetworkQualityChanged(activeProfile.quality, null);
        this.emitPeers();
      } else if (iceState === 'disconnected') {
        // Give transient Wi-Fi/4G micro-drops 2.5s to self-heal before triggering ICE restart
        if (!entry.disconnectGraceTimer) {
          entry.disconnectGraceTimer = window.setTimeout(() => {
            entry.disconnectGraceTimer = null;
            if (
              !this.destroyed &&
              (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed')
            ) {
              entry.state.reconnecting = true;
              this.callbacks.onNetworkQualityChanged('reconnecting', null);
              this.emitPeers();
              this.scheduleIceRestart(entry);
            }
          }, 2500);
        }
      } else if (iceState === 'failed') {
        if (entry.disconnectGraceTimer) {
          window.clearTimeout(entry.disconnectGraceTimer);
          entry.disconnectGraceTimer = null;
        }
        entry.state.reconnecting = true;
        this.callbacks.onNetworkQualityChanged('reconnecting', null);
        this.emitPeers();
        this.scheduleIceRestart(entry);
      } else {
        this.emitPeers();
      }
    };

    pc.onconnectionstatechange = () => {
      entry.state.connectionState = pc.connectionState;
      if (pc.connectionState === 'connected') {
        entry.state.reconnecting = false;
        if (entry.handshakeTimer) {
          window.clearTimeout(entry.handshakeTimer);
          entry.handshakeTimer = null;
        }
      } else if (pc.connectionState === 'failed') {
        entry.state.reconnecting = true;
        this.scheduleIceRestart(entry);
      }
      this.emitPeers();
    };

    // Periodic handshake watchdog: retries up to 4 times every 4.5s until ICE connects
    let handshakeRetries = 0;
    const scheduleHandshakeWatchdog = () => {
      entry.handshakeTimer = window.setTimeout(() => {
        entry.handshakeTimer = null;
        if (this.destroyed) return;
        const connected =
          pc.iceConnectionState === 'connected' ||
          pc.iceConnectionState === 'completed' ||
          pc.connectionState === 'connected';
        if (connected) return;

        handshakeRetries += 1;
        if (handshakeRetries === 2) {
          this.recommendFallbackOnce('Direct peer media handshake stalled');
        }
        if (isOfferer) {
          void this.createAndSendOffer(entry, true);
        } else if (pc.remoteDescription === null) {
          this.emitJoinRoom();
        } else if (handshakeRetries >= 2) {
          void this.createAndSendOffer(entry, true);
        }

        if (handshakeRetries < 4) {
          scheduleHandshakeWatchdog();
        } else {
          this.callbacks.onNotice(
            'Media connection is taking longer than expected — tap Reconnect or try switching Wi-Fi/cellular.',
          );
        }
      }, 4500);
    };
    scheduleHandshakeWatchdog();

    this.peers.set(userId, entry);
    this.emitPeers();
    return entry;
  }

  private async configureSenderParameters(
    sender: RTCRtpSender,
    kind: string,
    profile: AdaptiveMediaProfile,
  ) {
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      const enc = params.encodings[0] as RTCRtpEncodingParameters & {
        networkPriority?: 'very-low' | 'low' | 'medium' | 'high';
      };

      if (kind === 'audio') {
        enc.maxBitrate = profile.audioMaxBitrateBps;
        enc.priority = 'high';
        enc.networkPriority = 'high';
      } else if (kind === 'video') {
        enc.maxBitrate = profile.videoMaxBitrateBps;
        enc.maxFramerate = this.screenSharing
          ? Math.min(20, profile.videoMaxFramerate)
          : profile.videoMaxFramerate;
        enc.scaleResolutionDownBy = this.screenSharing
          ? Math.min(1.5, profile.scaleResolutionDownBy)
          : profile.scaleResolutionDownBy;
        enc.priority = profile.videoPriority;
        enc.networkPriority = profile.videoPriority;
        params.degradationPreference = this.screenSharing
          ? 'maintain-resolution'
          : profile.degradationPreference;
      }
      await sender.setParameters(params);
    } catch {
      // Fallback: retry with core maxBitrate only for stricter mobile browser WebRTC stacks
      try {
        const minimal = sender.getParameters();
        if (!minimal.encodings || minimal.encodings.length === 0) {
          minimal.encodings = [{}];
        }
        minimal.encodings[0].maxBitrate =
          kind === 'audio' ? profile.audioMaxBitrateBps : profile.videoMaxBitrateBps;
        await sender.setParameters(minimal);
      } catch {
        // Safely ignore if sender is closed or unsupported
      }
    }
  }

  private applyAdaptiveProfileToPeer(entry: InternalPeerEntry, profile: AdaptiveMediaProfile) {
    const needsAudioUpdate = entry.appliedAudioBitrate !== profile.audioMaxBitrateBps;
    const needsVideoUpdate =
      entry.appliedVideoBitrate !== profile.videoMaxBitrateBps ||
      entry.appliedScaleDown !== profile.scaleResolutionDownBy;

    if (!needsAudioUpdate && !needsVideoUpdate) return;

    for (const sender of entry.pc.getSenders()) {
      if (sender.track?.kind === 'audio' && needsAudioUpdate) {
        this.configureSenderParameters(sender, 'audio', profile);
      } else if (sender.track?.kind === 'video' && needsVideoUpdate) {
        this.configureSenderParameters(sender, 'video', profile);
      }
    }

    entry.appliedAudioBitrate = profile.audioMaxBitrateBps;
    entry.appliedVideoBitrate = profile.videoMaxBitrateBps;
    entry.appliedScaleDown = profile.scaleResolutionDownBy;
  }

  private getActiveOutboundStream(): MediaStream | null {
    if (!this.localStream && !this.screenStream) return null;
    const composed = new MediaStream();
    const audioTrack = this.localStream?.getAudioTracks()[0];
    if (audioTrack) composed.addTrack(audioTrack);
    const videoTrack = this.screenSharing
      ? this.screenStream?.getVideoTracks()[0]
      : this.localStream?.getVideoTracks()[0];
    if (videoTrack) composed.addTrack(videoTrack);
    return composed;
  }

  private createAndSendOffer(entry: InternalPeerEntry, iceRestart: boolean): Promise<void> {
    return this.enqueuePeerOp(entry, () => this.createAndSendOfferUnlocked(entry, iceRestart));
  }

  private async createAndSendOfferUnlocked(entry: InternalPeerEntry, iceRestart: boolean) {
    if (this.destroyed || entry.makingOffer || entry.pc.signalingState === 'closed') return;
    try {
      entry.makingOffer = true;
      this.applyCodecPreferences(entry.pc);
      // Unified Plan transceivers are already added; avoid legacy offerToReceive* flags that can conflict on Safari
      const rawOffer = await entry.pc.createOffer({
        iceRestart,
      });
      if (this.destroyed) return;

      const profile = ADAPTIVE_PROFILES[entry.bitrateTier];
      const tunedOffer: RTCSessionDescriptionInit = {
        type: rawOffer.type,
        sdp: rawOffer.sdp
          ? enhanceSdpForResilience(rawOffer.sdp, {
              opusMaxBitrateBps: profile.audioMaxBitrateBps,
            })
          : rawOffer.sdp,
      };
      try {
        await entry.pc.setLocalDescription(tunedOffer);
      } catch {
        await entry.pc.setLocalDescription(rawOffer);
      }

      if (entry.pc.localDescription) {
        this.socket.emit('call:signal', {
          callId: this.callId,
          targetUserId: entry.state.userId,
          description: {
            type: entry.pc.localDescription.type,
            sdp: entry.pc.localDescription.sdp,
          },
          iceRestart,
        });
      }
    } catch (err) {
      console.warn('WebRTC createAndSendOffer error:', err);
    } finally {
      entry.makingOffer = false;
    }
  }

  private recommendFallbackOnce(reason: string) {
    if (this.destroyed || this.fallbackRecommendedNotified) return;
    this.fallbackRecommendedNotified = true;
    this.callbacks.onFallbackRecommended?.(reason);
  }

  private scheduleIceRestart(entry: InternalPeerEntry) {
    if (this.destroyed || entry.restartTimer) return;
    if (entry.iceRestartAttempts >= 2) {
      this.recommendFallbackOnce('Direct peer ICE failed behind NAT/firewall');
    }
    if (entry.iceRestartAttempts >= 5) {
      this.callbacks.onNotice(
        'Direct peer media connection failed (firewall or strict mobile NAT). Tap Reconnect or switch networks.',
      );
      return;
    }
    const isOfferer = this.currentUserId > entry.state.userId;
    const baseDelay = isOfferer ? 800 : 2800;
    const delayMs = Math.min(8000, baseDelay * 2 ** entry.iceRestartAttempts);
    entry.iceRestartAttempts += 1;
    entry.restartTimer = window.setTimeout(() => {
      entry.restartTimer = null;
      if (
        !this.destroyed &&
        (entry.pc.iceConnectionState === 'disconnected' ||
          entry.pc.iceConnectionState === 'failed')
      ) {
        void this.createAndSendOffer(entry, true);
      }
    }, delayMs);
  }

  updateIceServers(iceServers: IceServerConfigDTO[]) {
    if (this.destroyed || !Array.isArray(iceServers) || iceServers.length === 0) return;
    this.iceServers = iceServers as RTCIceServer[];
    for (const entry of this.peers.values()) {
      try {
        entry.pc.setConfiguration({
          iceServers: this.iceServers,
          iceCandidatePoolSize: 8,
          bundlePolicy: 'max-bundle',
          rtcpMuxPolicy: 'require',
        });
      } catch {
        // Older browsers may reject live setConfiguration; triggerIceRestartAll handles renegotiation
      }
    }
  }

  triggerIceRestartAll(freshIceServers?: IceServerConfigDTO[]) {
    if (freshIceServers && freshIceServers.length > 0) {
      this.updateIceServers(freshIceServers);
    }
    this.emitJoinRoom();
    for (const entry of this.peers.values()) {
      entry.iceRestartAttempts = 0;
      entry.state.reconnecting = true;
      void this.createAndSendOffer(entry, true);
    }
    this.emitPeers();
  }

  async setMuted(nextMuted: boolean): Promise<boolean> {
    if (!nextMuted) {
      let audioTrack = this.getActiveAudioTrack();
      if (
        !audioTrack &&
        typeof navigator !== 'undefined' &&
        typeof navigator.mediaDevices?.getUserMedia === 'function'
      ) {
        try {
          const micStream = await this.acquireAudioStream();
          this.applyTrackContentHints(micStream, false);
          audioTrack = micStream.getAudioTracks()[0] ?? null;
          if (audioTrack) {
            if (!this.localStream) {
              this.localStream = new MediaStream([audioTrack]);
            } else {
              this.localStream
                .getAudioTracks()
                .forEach((old) => this.localStream?.removeTrack(old));
              this.localStream.addTrack(audioTrack);
            }
            await this.replaceAudioTrackOnAllPeers(audioTrack);
            this.callbacks.onLocalStreamChanged(this.getActiveOutboundStream());
          }
        } catch (err) {
          this.callbacks.onNotice(this.describeMediaError(err, 'mic'));
          this.muted = true;
          return true;
        }
      }
    }

    this.muted = nextMuted;
    this.localStream?.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    this.socket.emit('call:media_state', {
      callId: this.callId,
      muted: this.muted,
    });
    return this.muted;
  }

  private async replaceAudioTrackOnAllPeers(track: MediaStreamTrack | null) {
    const tasks: Promise<void>[] = [];
    for (const entry of this.peers.values()) {
      tasks.push(
        this.enqueuePeerOp(entry, async () => {
          const profile = ADAPTIVE_PROFILES[entry.bitrateTier];
          let needsRenegotiation = false;
          if (!entry.audioSender) {
            needsRenegotiation = await this.bindLocalTracksToTransceivers(entry);
          } else {
            const transceiver = entry.pc
              .getTransceivers()
              .find((t) => t.sender === entry.audioSender);
            if (transceiver && track) {
              try {
                if (transceiver.direction !== 'sendrecv') transceiver.direction = 'sendrecv';
              } catch {
                // Ignore immutable direction
              }
              if (
                transceiver.currentDirection !== null &&
                transceiver.currentDirection !== 'sendrecv' &&
                transceiver.currentDirection !== 'sendonly'
              ) {
                needsRenegotiation = true;
              }
            }
          }
          if (entry.audioSender) {
            await entry.audioSender.replaceTrack(track).catch(() => {});
            if (
              track &&
              (entry.pc.iceConnectionState === 'connected' ||
                entry.pc.iceConnectionState === 'completed')
            ) {
              void this.configureSenderParameters(entry.audioSender, 'audio', profile);
            }
          }
          if (needsRenegotiation) {
            await this.createAndSendOfferUnlocked(entry, false);
          }
        }),
      );
    }
    await Promise.all(tasks);
  }

  async toggleVideo(enable: boolean): Promise<boolean> {
    if (this.screenSharing && enable) {
      await this.stopScreenShare();
    }

    if (enable) {
      let track = this.cameraVideoTrack;
      if (!track || track.readyState === 'ended') {
        try {
          const camStream = await this.acquireCameraStream();
          this.applyTrackContentHints(camStream, false);
          track = camStream.getVideoTracks()[0] ?? null;
          this.cameraVideoTrack = track;
          if (track) {
            if (!this.localStream) {
              this.localStream = new MediaStream([track]);
            } else {
              this.localStream
                .getVideoTracks()
                .forEach((old) => this.localStream?.removeTrack(old));
              this.localStream.addTrack(track);
            }
          }
        } catch (err) {
          this.callbacks.onNotice(this.describeMediaError(err, 'camera'));
          return false;
        }
      }
      if (track) {
        track.enabled = true;
        this.videoEnabled = true;
        await this.replaceOrAddVideoTrack(track);
      }
    } else {
      this.localStream?.getVideoTracks().forEach((t) => {
        t.enabled = false;
      });
      this.videoEnabled = false;
      if (!this.screenSharing) {
        await this.replaceOrAddVideoTrack(null);
      }
    }

    this.callbacks.onLocalStreamChanged(this.getActiveOutboundStream());
    this.socket.emit('call:media_state', {
      callId: this.callId,
      videoEnabled: this.videoEnabled,
    });
    return this.videoEnabled;
  }

  async startScreenShare(): Promise<boolean> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getDisplayMedia !== 'function'
    ) {
      this.callbacks.onNotice(
        'Screen sharing requires a desktop browser (Chrome, Edge, Firefox, or Safari). Mobile browsers restrict display capture.',
      );
      return false;
    }

    try {
      let displayStream: MediaStream;
      try {
        displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: {
            width: { ideal: 1920, max: 1920 },
            height: { ideal: 1080, max: 1080 },
            frameRate: { ideal: 24, max: 30 },
          },
          audio: false,
        });
      } catch (firstErr) {
        const name = firstErr instanceof Error ? firstErr.name : '';
        if (name === 'NotAllowedError' || name === 'AbortError' || name === 'PermissionDeniedError') {
          throw firstErr;
        }
        displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      }

      this.applyTrackContentHints(displayStream, true);
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) {
        this.callbacks.onNotice('No screen video track was selected.');
        return false;
      }

      this.screenStream?.getTracks().forEach((t) => t.stop());
      this.screenStream = displayStream;
      this.screenSharing = true;

      screenTrack.onended = () => {
        this.stopScreenShare();
      };

      await this.replaceOrAddVideoTrack(screenTrack);
      this.callbacks.onScreenShareChanged(true);
      this.callbacks.onLocalStreamChanged(this.getActiveOutboundStream());
      this.socket.emit('call:media_state', {
        callId: this.callId,
        screenSharing: true,
        videoEnabled: true,
      });
      return true;
    } catch (err) {
      this.callbacks.onNotice(this.describeMediaError(err, 'screen'));
      return false;
    }
  }

  async stopScreenShare(): Promise<void> {
    if (!this.screenSharing) return;
    this.screenStream?.getTracks().forEach((t) => t.stop());
    this.screenStream = null;
    this.screenSharing = false;

    const fallbackTrack =
      this.videoEnabled && this.cameraVideoTrack && this.cameraVideoTrack.readyState !== 'ended'
        ? this.cameraVideoTrack
        : null;

    await this.replaceOrAddVideoTrack(fallbackTrack);
    this.callbacks.onScreenShareChanged(false);
    this.callbacks.onLocalStreamChanged(this.getActiveOutboundStream());
    this.socket.emit('call:media_state', {
      callId: this.callId,
      screenSharing: false,
      videoEnabled: this.videoEnabled,
    });
  }

  private async replaceOrAddVideoTrack(track: MediaStreamTrack | null) {
    const tasks: Promise<void>[] = [];
    for (const entry of this.peers.values()) {
      tasks.push(
        this.enqueuePeerOp(entry, async () => {
          const profile = ADAPTIVE_PROFILES[entry.bitrateTier];
          let existingTransceiver = entry.videoSender
            ? entry.pc.getTransceivers().find((t) => t.sender === entry.videoSender)
            : undefined;

          if (!existingTransceiver) {
            existingTransceiver = entry.pc
              .getTransceivers()
              .find(
                (t) =>
                  t.currentDirection !== 'stopped' &&
                  (t.receiver.track?.kind === 'video' || t.sender.track?.kind === 'video'),
              );
            if (existingTransceiver) {
              entry.videoSender = existingTransceiver.sender;
            }
          }

          if (entry.videoSender) {
            let needsRenegotiation = false;
            const hadNoTrack = entry.videoSender.track === null;
            if (existingTransceiver && track) {
              try {
                if (existingTransceiver.direction !== 'sendrecv') {
                  existingTransceiver.direction = 'sendrecv';
                }
              } catch {
                // Ignore immutable direction
              }
              if (
                existingTransceiver.currentDirection !== null &&
                existingTransceiver.currentDirection !== 'sendrecv' &&
                existingTransceiver.currentDirection !== 'sendonly'
              ) {
                needsRenegotiation = true;
              }
            }
            await entry.videoSender.replaceTrack(track).catch(() => {});
            if (track) {
              const outbound = this.getActiveOutboundStream();
              if (outbound && typeof entry.videoSender.setStreams === 'function') {
                try {
                  entry.videoSender.setStreams(outbound);
                } catch {
                  // Ignore unsupported setStreams
                }
              }
              // When upgrading from voice-only (null track -> live video track), renegotiate
              // so browsers that omitted video SSRC on an empty transceiver immediately transmit video.
              if (hadNoTrack && entry.pc.remoteDescription) {
                needsRenegotiation = true;
              }
            }
            if (
              track &&
              (entry.pc.iceConnectionState === 'connected' ||
                entry.pc.iceConnectionState === 'completed')
            ) {
              void this.configureSenderParameters(entry.videoSender, 'video', profile);
            }
            if (needsRenegotiation) {
              await this.createAndSendOfferUnlocked(entry, false);
            }
          } else if (track) {
            const outbound = this.getActiveOutboundStream() ?? new MediaStream([track]);
            const added = entry.pc.addTransceiver(track, {
              direction: 'sendrecv',
              streams: [outbound],
            });
            entry.videoSender = added.sender;
            this.applyCodecPreferences(entry.pc);
            await this.createAndSendOfferUnlocked(entry, false);
          }
        }),
      );
    }
    await Promise.all(tasks);
  }

  private async pollNetworkStatsAndAdapt() {
    if (this.destroyed || this.peers.size === 0) return;

    let worstRttMs: number | null = null;
    let worstQualityRank = 0; // 0 = good, 1 = fair, 2 = weak
    let anyReconnecting = false;
    const now = Date.now();

    for (const entry of this.peers.values()) {
      if (entry.state.reconnecting) {
        anyReconnecting = true;
        continue;
      }
      try {
        const stats = await entry.pc.getStats();
        let peerRttMs: number | null = null;
        let availableOutBps: number | null = null;
        let maxJitterMs: number | null = null;
        let totalPacketsSent = 0;
        let totalRemoteLost = 0;
        let totalInboundReceived = 0;
        let totalInboundLost = 0;
        let hasRemoteLostReport = false;
        let hasInboundReport = false;

        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded') {
            if (typeof report.currentRoundTripTime === 'number') {
              const ms = Math.round(report.currentRoundTripTime * 1000);
              if (peerRttMs === null || ms > peerRttMs) {
                peerRttMs = ms;
              }
            }
            if (
              typeof report.availableOutgoingBitrate === 'number' &&
              report.availableOutgoingBitrate > 0
            ) {
              if (
                availableOutBps === null ||
                report.availableOutgoingBitrate < availableOutBps
              ) {
                availableOutBps = report.availableOutgoingBitrate;
              }
            }
          } else if (report.type === 'outbound-rtp') {
            if (typeof report.packetsSent === 'number') {
              totalPacketsSent += report.packetsSent;
            }
          } else if (report.type === 'remote-inbound-rtp') {
            hasRemoteLostReport = true;
            if (typeof report.packetsLost === 'number' && report.packetsLost > 0) {
              totalRemoteLost += report.packetsLost;
            }
            if (typeof report.jitter === 'number') {
              const jMs = Math.round(report.jitter * 1000);
              if (maxJitterMs === null || jMs > maxJitterMs) maxJitterMs = jMs;
            }
            if (typeof report.roundTripTime === 'number') {
              const ms = Math.round(report.roundTripTime * 1000);
              if (peerRttMs === null || ms > peerRttMs) peerRttMs = ms;
            }
          } else if (report.type === 'inbound-rtp') {
            hasInboundReport = true;
            if (typeof report.packetsReceived === 'number') {
              totalInboundReceived += report.packetsReceived;
            }
            if (typeof report.packetsLost === 'number' && report.packetsLost > 0) {
              totalInboundLost += report.packetsLost;
            }
            if (typeof report.jitter === 'number') {
              const jMs = Math.round(report.jitter * 1000);
              if (maxJitterMs === null || jMs > maxJitterMs) maxJitterMs = jMs;
            }
          }
        });

        // Compute interval packet-loss percentages from cumulative RTP counters
        let outboundLossPct: number | null = null;
        if (hasRemoteLostReport && totalPacketsSent > entry.statsSnapshot.sent) {
          const deltaSent = totalPacketsSent - entry.statsSnapshot.sent;
          const deltaLost = Math.max(0, totalRemoteLost - entry.statsSnapshot.lost);
          const denom = deltaSent + deltaLost;
          if (denom >= 10) {
            outboundLossPct = (deltaLost / denom) * 100;
          }
        }

        let inboundLossPct: number | null = null;
        if (hasInboundReport && totalInboundReceived > entry.statsSnapshot.received) {
          const deltaRecv = totalInboundReceived - entry.statsSnapshot.received;
          const deltaInLost = Math.max(0, totalInboundLost - entry.statsSnapshot.inboundLost);
          const denom = deltaRecv + deltaInLost;
          if (denom >= 10) {
            inboundLossPct = (deltaInLost / denom) * 100;
          }
        }

        entry.statsSnapshot = {
          sent: totalPacketsSent,
          lost: totalRemoteLost,
          received: totalInboundReceived,
          inboundLost: totalInboundLost,
        };

        // Receiver-driven congestion hint: notify remote sender if our downlink is dropping packets
        if (
          inboundLossPct !== null &&
          inboundLossPct >= 6 &&
          now - entry.lastSentHintAt >= 4000
        ) {
          entry.lastSentHintAt = now;
          this.socket.emit('call:network_hint', {
            callId: this.callId,
            targetUserId: entry.state.userId,
            suggestedTier: inboundLossPct >= 12 ? 'ultra-low' : 'low',
          });
        }

        const worstLossPct =
          outboundLossPct !== null && inboundLossPct !== null
            ? Math.max(outboundLossPct, inboundLossPct)
            : (outboundLossPct ?? inboundLossPct);

        const activeCeiling =
          entry.remoteHintTier && now < entry.remoteHintExpiresAt ? entry.remoteHintTier : null;
        if (entry.remoteHintTier && now >= entry.remoteHintExpiresAt) {
          entry.remoteHintTier = null;
        }

        const decision = selectAdaptiveMediaProfile(
          {
            rttMs: peerRttMs,
            packetLossPct: worstLossPct,
            jitterMs: maxJitterMs,
            availableOutgoingBitrateBps: availableOutBps,
          },
          entry.bitrateTier,
          entry.stableUpSamples,
          activeCeiling,
        );

        entry.bitrateTier = decision.nextTier;
        entry.stableUpSamples = decision.nextStableUpSamples;
        this.applyAdaptiveProfileToPeer(entry, decision.profile);

        if (peerRttMs !== null && (worstRttMs === null || peerRttMs > worstRttMs)) {
          worstRttMs = peerRttMs;
        }
        const qRank =
          decision.profile.quality === 'weak'
            ? 2
            : decision.profile.quality === 'fair'
              ? 1
              : 0;
        if (qRank > worstQualityRank) worstQualityRank = qRank;
      } catch {
        // Ignore transient stats error
      }
    }

    if (anyReconnecting) {
      this.callbacks.onNetworkQualityChanged('reconnecting', worstRttMs);
    } else if (worstQualityRank >= 2) {
      this.callbacks.onNetworkQualityChanged('weak', worstRttMs);
    } else if (worstQualityRank === 1) {
      this.callbacks.onNetworkQualityChanged('fair', worstRttMs);
    } else {
      this.callbacks.onNetworkQualityChanged('good', worstRttMs);
    }
  }

  private removePeer(userId: number) {
    const entry = this.peers.get(userId);
    if (!entry) return;
    if (entry.disconnectGraceTimer) window.clearTimeout(entry.disconnectGraceTimer);
    if (entry.restartTimer) window.clearTimeout(entry.restartTimer);
    if (entry.handshakeTimer) window.clearTimeout(entry.handshakeTimer);
    entry.pc.close();
    this.peers.delete(userId);
    this.emitPeers();
  }

  private emitPeers() {
    this.callbacks.onPeersChanged(
      Array.from(this.peers.values()).map((e) => ({ ...e.state })),
    );
  }

  destroy(opts?: { silentRoomLeave?: boolean }) {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.statsTimer) {
      window.clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    this.unbindSocketListeners();
    this.socket.emit('call:leave_room', {
      callId: this.callId,
      silent: Boolean(opts?.silentRoomLeave),
    });
    for (const entry of this.peers.values()) {
      if (entry.disconnectGraceTimer) window.clearTimeout(entry.disconnectGraceTimer);
      if (entry.restartTimer) window.clearTimeout(entry.restartTimer);
      if (entry.handshakeTimer) window.clearTimeout(entry.handshakeTimer);
      entry.pc.close();
    }
    this.peers.clear();
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.screenStream?.getTracks().forEach((t) => t.stop());
    this.localStream = null;
    this.screenStream = null;
    this.cameraVideoTrack = null;
  }
}

export function startSubtleRingtone(): () => void {
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') {
    return () => {};
  }
  let ctx: AudioContext | null = null;
  let timer: number | null = null;

  const playChime = () => {
    try {
      if (!ctx) ctx = new AudioContext();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now); // C5
      osc.frequency.setValueAtTime(659.25, now + 0.18); // E5
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.06, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.58);
    } catch {
      // Browser autoplay policy may suppress tone until user interaction
    }
  };

  playChime();
  timer = window.setInterval(playChime, 2400);

  return () => {
    if (timer) window.clearInterval(timer);
    ctx?.close().catch(() => {});
  };
}
