import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { io as createSocketClient } from 'socket.io-client';
import { createPulseServer } from '../server.ts';
import { isAllowedMimeType } from '../src/db/mediaStore.ts';
import { formatLastSeen, formatMessagePreview, getInitials } from '../src/lib/offlineQueue.ts';
import {
  enhanceSdpForResilience,
  formatCallTimer,
  prioritizeCodecList,
  selectAdaptiveMediaProfile,
} from '../src/lib/webrtc.ts';
import { formatStoryExpiry, normalizeLocale, t } from '../src/lib/i18n.ts';
import {
  computePairwiseSafetyNumber,
  decryptBackupPayload,
  decryptDirectMessage,
  encryptBackupPayload,
  encryptDirectMessage,
  formatDisappearingTtl,
  generateEphemeralIdentityKeyPair,
} from '../src/lib/e2ee.ts';
import { hashTwoStepPin, verifyTwoStepPin } from '../src/db/phase4Queries.ts';
import { hashOtpCode, sanitizeHttpUrl, verifyOtpCode } from '../src/db/adminQueries.ts';
import { decryptSecret, encryptSecret } from '../src/lib/mailer.ts';
import { extractUsernameFromQrPayload } from '../src/components/NewChatModal.tsx';
import { buildCsvDocument, escapeCsvCell } from '../src/lib/adminExport.ts';
import {
  DEFAULT_WALLPAPER_ID,
  WALLPAPER_PRESETS,
  isValidWallpaperId,
  resolveThreadWallpaper,
} from '../src/lib/wallpapers.ts';
import {
  ACCENT_THEMES,
  DEFAULT_ACCENT_THEME_ID,
  getAccentThemeById,
  isValidAccentThemeId,
} from '../src/lib/theme.ts';
import {
  buildConversationTranscript,
  buildTranscriptFilename,
  sanitizeTranscriptFilenameSlug,
} from '../src/lib/transcriptExport.ts';
import {
  computeRmsLevel,
  DEFAULT_VOICE_WAVEFORM,
  extractWaveformFromMetadata,
  normalizeBaseAudioMime,
  pickSupportedAudioMimeType,
  resampleWaveformBars,
  resolveAudioDurationSec,
  VOICE_WAVEFORM_BAR_COUNT,
} from '../src/lib/voiceRecorder.ts';
import { CallRoomAuthCache } from '../src/lib/callSignalingCache.ts';
import {
  isBlockedPrivateHostname,
  resolveIntegrationsFromSettingsAndEnv,
  sanitizeMeteredDomain,
  sanitizePublicHttpsOrigin,
  sanitizeTurnUrls,
  testIntegrationConnection,
} from '../src/lib/adminIntegrations.ts';
import {
  addCloudflareSfuTracks,
  closeCloudflareSfuTracks,
  CloudflareSessionRegistry,
  createCloudflareSfuSession,
  isValidCloudflareSessionId,
  renegotiateCloudflareSfuSession,
  resolveCallTransportConfig,
} from '../src/lib/cloudflareRealtimeServer.ts';
import {
  buildBaseIceServersConfig,
  normalizeCdnBaseUrl,
  resetIceServerCache,
  resolveIceServersConfig,
} from '../src/lib/iceConfig.ts';
import {
  buildCallPushPayload,
  buildDismissCallPushPayload,
  buildMessagePushPayload,
  normalizeVapidSubject,
  resolveVapidKeys,
  sanitizePushEndpoint,
} from '../src/lib/webPush.ts';
import type { ConversationSummaryDTO, MessageDTO, UserProfile } from '../src/shared/types.ts';

test('Pulse Server (Phases 1–5): health, readiness, security headers, and auth gates', async (t) => {
  const { httpServer, io } = createPulseServer();

  await new Promise<void>((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => resolve());
  });

  const { port } = httpServer.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    io.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  // 1. Health route responds cleanly with deployment security headers
  const healthRes = await fetch(`${baseUrl}/api/health`);
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(healthRes.headers.get('x-powered-by'), null);
  const healthJson = await healthRes.json();
  assert.equal(healthJson.ok, true);
  assert.equal(healthJson.service, 'pulse-api');
  assert.equal(healthJson.phase, 5);
  assert.equal(typeof healthJson.uptimeSec, 'number');

  // 2. Readiness probe verifies live PostgreSQL connectivity
  const readyRes = await fetch(`${baseUrl}/api/ready`);
  assert.equal(readyRes.status, 200);
  const readyJson = await readyRes.json();
  assert.equal(readyJson.ok, true);
  assert.equal(readyJson.db, 'connected');

  // 3. Protected REST routes across Phases 1–5 require verified Firebase ID token
  const protectedEndpoints = [
    { method: 'GET', path: '/api/users/me' },
    { method: 'GET', path: '/api/push/public-key' },
    { method: 'GET', path: '/api/push/subscriptions' },
    { method: 'POST', path: '/api/push/subscribe' },
    { method: 'POST', path: '/api/push/unsubscribe' },
    { method: 'DELETE', path: '/api/push/subscriptions/1' },
    { method: 'POST', path: '/api/push/test' },
    { method: 'GET', path: '/api/conversations' },
    { method: 'GET', path: '/api/messages/search?q=hello' },
    { method: 'POST', path: '/api/conversations/dm' },
    { method: 'POST', path: '/api/media/init' },
    { method: 'POST', path: '/api/groups' },
    { method: 'GET', path: '/api/communities' },
    { method: 'POST', path: '/api/communities' },
    { method: 'POST', path: '/api/polls/1/vote' },
    { method: 'POST', path: '/api/invites/samplecode/join' },
    { method: 'GET', path: '/api/calls/ice-config' },
    { method: 'GET', path: '/api/calls/history' },
    { method: 'GET', path: '/api/calls/active' },
    { method: 'POST', path: '/api/calls/start' },
    { method: 'POST', path: '/api/calls/1/join' },
    { method: 'POST', path: '/api/calls/1/decline' },
    { method: 'POST', path: '/api/calls/1/end' },
    { method: 'POST', path: '/api/calls/1/cf-realtime/sessions' },
    { method: 'POST', path: '/api/calls/1/cf-realtime/sessions/sess_12345678/tracks/new' },
    { method: 'PUT', path: '/api/calls/1/cf-realtime/sessions/sess_12345678/renegotiate' },
    { method: 'PUT', path: '/api/calls/1/cf-realtime/sessions/sess_12345678/tracks/close' },
    { method: 'GET', path: '/api/status' },
    { method: 'POST', path: '/api/status' },
    { method: 'POST', path: '/api/status/1/view' },
    { method: 'GET', path: '/api/status/1/viewers' },
    { method: 'DELETE', path: '/api/status/1' },
    { method: 'GET', path: '/api/channels' },
    { method: 'POST', path: '/api/channels' },
    { method: 'POST', path: '/api/channels/1/follow' },
    { method: 'GET', path: '/api/channels/1/posts' },
    { method: 'POST', path: '/api/channels/1/posts' },
    { method: 'POST', path: '/api/channels/posts/1/react' },
    // Phase 4: E2EE keys, two-step PIN, app lock, disappearing messages, safety & encrypted backups
    { method: 'PUT', path: '/api/keys/bundle' },
    { method: 'GET', path: '/api/keys/user/1' },
    { method: 'POST', path: '/api/security/pin' },
    { method: 'POST', path: '/api/security/pin/verify' },
    { method: 'DELETE', path: '/api/security/pin' },
    { method: 'PATCH', path: '/api/security/applock' },
    { method: 'PATCH', path: '/api/conversations/1/disappearing' },
    { method: 'GET', path: '/api/safety/blocks' },
    { method: 'POST', path: '/api/safety/blocks/1' },
    { method: 'DELETE', path: '/api/safety/blocks/1' },
    { method: 'POST', path: '/api/safety/reports' },
    { method: 'GET', path: '/api/backups/latest' },
    // Username lookup & Admin system management endpoints
    { method: 'GET', path: '/api/users/by-username/sampleuser' },
    { method: 'GET', path: '/api/admin/overview' },
    { method: 'GET', path: '/api/admin/users' },
    { method: 'PATCH', path: '/api/admin/users/1' },
    { method: 'POST', path: '/api/admin/users/1/revoke-sessions' },
    { method: 'DELETE', path: '/api/admin/users/1' },
    { method: 'GET', path: '/api/admin/settings' },
    { method: 'POST', path: '/api/admin/users/1/warn' },
    { method: 'PATCH', path: '/api/admin/settings' },
    { method: 'POST', path: '/api/admin/integrations/test' },
    { method: 'POST', path: '/api/admin/smtp/test' },
    { method: 'GET', path: '/api/admin/reports' },
    { method: 'PATCH', path: '/api/admin/reports/1' },
    { method: 'GET', path: '/api/admin/content' },
    { method: 'POST', path: '/api/admin/maintenance/purge' },
    { method: 'GET', path: '/api/admin/audit' },
    { method: 'GET', path: '/api/admin/announcements' },
    { method: 'POST', path: '/api/admin/announcements' },
    { method: 'PATCH', path: '/api/admin/announcements/1' },
    { method: 'DELETE', path: '/api/admin/announcements/1' },
    { method: 'GET', path: '/api/admin/calls/active' },
    { method: 'POST', path: '/api/admin/calls/1/end' },
  ];

  for (const ep of protectedEndpoints) {
    const res = await fetch(`${baseUrl}${ep.path}`, { method: ep.method });
    assert.equal(res.status, 401, `${ep.method} ${ep.path} must reject unauthenticated requests`);
  }

  // Public auth config returns configured domain and sanitized appConfig without leaking SMTP secrets
  const publicCfgRes = await fetch(`${baseUrl}/api/auth/public-config`);
  assert.equal(publicCfgRes.status, 200);
  const publicCfg = await publicCfgRes.json();
  assert.equal(typeof publicCfg.appDomain, 'string');
  assert.equal(publicCfg.appDomain, 'pulse.allienticlab.in');
  assert.equal(publicCfg.smtpPass, undefined);
  assert.equal(publicCfg.smtpPassEnc, undefined);
  assert.equal(typeof publicCfg.appConfig?.callsEnabled, 'boolean');
  assert.equal(typeof publicCfg.appConfig?.maintenanceMode, 'boolean');
  assert.ok(Array.isArray(publicCfg.appConfig?.announcements));

  // Public web legal & account deletion pages
  for (const legalPath of ['/privacy-policy', '/terms', '/account-deletion']) {
    const legalRes = await fetch(`${baseUrl}${legalPath}`);
    assert.equal(legalRes.status, 200, `${legalPath} must return 200`);
    assert.ok(legalRes.headers.get('content-type')?.includes('text/html'));
    const html = await legalRes.text();
    assert.ok(html.includes('Pulse'));
  }

  // Self-service account deletion endpoint rejects unauthenticated callers
  const deleteMeRes = await fetch(`${baseUrl}/api/users/me`, { method: 'DELETE' });
  assert.equal(deleteMeRes.status, 401);

  // Unknown API route returns clean JSON 404 instead of SPA HTML
  const notFoundRes = await fetch(`${baseUrl}/api/non-existent-route`);
  assert.equal(notFoundRes.status, 404);
  const notFoundJson = await notFoundRes.json();
  assert.equal(notFoundJson.error, 'API route not found.');

  // 4. Socket.IO handshake rejects unauthenticated clients
  const socketError = await new Promise<string>((resolve) => {
    const client = createSocketClient(baseUrl, {
      path: '/socket.io',
      transports: ['websocket'],
      reconnection: false,
    });
    client.on('connect_error', (err) => {
      client.disconnect();
      resolve(err.message);
    });
    client.on('connect', () => {
      client.disconnect();
      resolve('unexpected-connect');
    });
  });

  assert.equal(socketError, 'Unauthorized');
});

test('Pulse media MIME allowlist blocks active content and allows expected media', () => {
  assert.equal(isAllowedMimeType('image/jpeg'), true);
  assert.equal(isAllowedMimeType('image/png'), true);
  assert.equal(isAllowedMimeType('video/mp4'), true);
  assert.equal(isAllowedMimeType('audio/webm;codecs=opus'), true);
  assert.equal(isAllowedMimeType('application/pdf'), true);
  assert.equal(isAllowedMimeType('image/svg+xml'), false);
  assert.equal(isAllowedMimeType('text/html'), false);
  assert.equal(isAllowedMimeType('application/javascript'), false);
});

test('Pulse client helpers: initials, previews, call timer, i18n, and story expiry', () => {
  assert.equal(getInitials('Maya Lindqvist'), 'ML');
  assert.equal(getInitials('Pulse'), 'PU');
  assert.equal(getInitials(''), 'P');
  assert.equal(formatLastSeen(''), 'Last seen hidden');
  assert.equal(formatLastSeen(new Date().toISOString()), 'Last seen just now');
  assert.equal(formatMessagePreview('image', ''), 'Photo');
  assert.equal(formatMessagePreview('audio', ''), 'Voice note');
  assert.equal(formatMessagePreview('poll', 'Lunch spot?'), 'Poll · Lunch spot?');
  assert.equal(formatCallTimer(0), '00:00');
  assert.equal(formatCallTimer(134), '02:14');
  assert.equal(formatCallTimer(3665), '1:01:05');
  assert.equal(normalizeLocale('ja'), 'ja');
  assert.equal(normalizeLocale('unknown'), 'en');
  assert.equal(t('es', 'nav.calls'), 'Llamadas');
  assert.equal(t('fr', 'nav.settings'), 'Paramètres');
  assert.equal(formatStoryExpiry(new Date(Date.now() - 1000).toISOString()), 'Expired');
  assert.match(formatStoryExpiry(new Date(Date.now() + 3 * 3600_000 + 60_000).toISOString()), /^3h left$/);
  assert.equal(formatDisappearingTtl(0), 'Off');
  assert.equal(formatDisappearingTtl(86400), '24 hours');
});

test('Pulse Phase 4 E2EE: ECDH+HKDF+AES-GCM round-trip, Safety Numbers, encrypted backup, and scrypt PIN', async () => {
  const alice = await generateEphemeralIdentityKeyPair('dev-alice');
  const bob = await generateEphemeralIdentityKeyPair('dev-bob');
  const eve = await generateEphemeralIdentityKeyPair('dev-eve');

  // 1. Direct message encryption & decryption (both recipient and sender can decrypt; Eve & wrong conv fail)
  const secretText = 'Meet at the Stockholm pier at 18:30 — Nordic Ink 🔐';
  const ciphertext = await encryptDirectMessage({
    plaintext: secretText,
    conversationId: 42,
    myPrivateJwk: alice.privateJwk,
    myPublicJwk: alice.publicJwk,
    peerPublicJwk: bob.publicJwk,
  });

  assert.ok(!ciphertext.includes('Stockholm'), 'Ciphertext must never expose plaintext');

  const bobDecrypted = await decryptDirectMessage({
    ciphertext,
    conversationId: 42,
    myPrivateJwk: bob.privateJwk,
    myPublicJwk: bob.publicJwk,
  });
  assert.equal(bobDecrypted, secretText);

  const aliceDecrypted = await decryptDirectMessage({
    ciphertext,
    conversationId: 42,
    myPrivateJwk: alice.privateJwk,
    myPublicJwk: alice.publicJwk,
  });
  assert.equal(aliceDecrypted, secretText);

  const eveDecrypted = await decryptDirectMessage({
    ciphertext,
    conversationId: 42,
    myPrivateJwk: eve.privateJwk,
    myPublicJwk: eve.publicJwk,
  });
  assert.equal(eveDecrypted, null);

  const wrongConvDecrypted = await decryptDirectMessage({
    ciphertext,
    conversationId: 99,
    myPrivateJwk: bob.privateJwk,
    myPublicJwk: bob.publicJwk,
  });
  assert.equal(wrongConvDecrypted, null);

  // 2. Pairwise 60-digit Safety Number is order-independent and formatted as 12 groups of 5 digits
  const safetyAB = await computePairwiseSafetyNumber(alice.publicJwk, bob.publicJwk);
  const safetyBA = await computePairwiseSafetyNumber(bob.publicJwk, alice.publicJwk);
  assert.equal(safetyAB, safetyBA);
  assert.match(safetyAB, /^(\d{5} ){11}\d{5}$/);

  // 3. Zero-knowledge PBKDF2 + AES-GCM encrypted backup round-trip and wrong-passphrase rejection
  const sampleBackup = {
    version: 1,
    exportedAt: new Date().toISOString(),
    conversations: [{ id: 42, title: 'Bob', messages: ['hello'] }],
  };
  const encryptedBackup = await encryptBackupPayload('correct-horse-battery', sampleBackup);
  assert.ok(!encryptedBackup.ciphertext.includes('hello'));
  const restoredBackup = await decryptBackupPayload<typeof sampleBackup>(
    'correct-horse-battery',
    encryptedBackup,
  );
  assert.deepEqual(restoredBackup, sampleBackup);

  await assert.rejects(
    () => decryptBackupPayload('wrong-passphrase-123', encryptedBackup),
    /Incorrect backup passphrase/,
  );

  // 4. Server-side scrypt two-step PIN hashing & timing-safe verification
  const pinHash = hashTwoStepPin('482910');
  assert.ok(!pinHash.includes('482910'));
  assert.equal(verifyTwoStepPin('482910', pinHash), true);
  assert.equal(verifyTwoStepPin('000000', pinHash), false);
});

test('Pulse chat wallpapers: preset allowlist, patterns, gradients, and per-thread override resolution', () => {
  const patterns = WALLPAPER_PRESETS.filter((p) => p.category === 'pattern');
  const gradients = WALLPAPER_PRESETS.filter((p) => p.category === 'gradient');
  assert.ok(patterns.length >= 6, 'Expected curated pattern wallpapers');
  assert.ok(gradients.length >= 6, 'Expected curated solid gradient wallpapers');

  assert.equal(isValidWallpaperId('pattern-topo'), true);
  assert.equal(isValidWallpaperId('gradient-fjord'), true);
  assert.equal(isValidWallpaperId('url(javascript:alert(1))'), false);
  assert.equal(isValidWallpaperId(null), false);

  // Per-thread override takes precedence over user default
  assert.equal(resolveThreadWallpaper('pattern-doodle', 'gradient-fjord').id, 'pattern-doodle');
  // Falls back to user default when per-thread override is null
  assert.equal(resolveThreadWallpaper(null, 'gradient-aurora').id, 'gradient-aurora');
  // Falls back safely to default canvas on invalid input
  assert.equal(resolveThreadWallpaper('invalid-id', 'also-invalid').id, DEFAULT_WALLPAPER_ID);
});

test('Pulse Email OTP crypto, SMTP secret encryption, and QR ID payload parsing', () => {
  // 1. Email OTP scrypt hashing & timing-safe verification
  const otpHash = hashOtpCode('739104');
  assert.ok(!otpHash.includes('739104'));
  assert.equal(verifyOtpCode('739104', otpHash), true);
  assert.equal(verifyOtpCode('111111', otpHash), false);

  // 2. AES-256-GCM encryption for Zoho SMTP App Password at rest
  const appPassword = 'zoho-app-pass-example-1234';
  const encrypted = encryptSecret(appPassword);
  assert.ok(encrypted.length > 20);
  assert.ok(!encrypted.includes('zoho-app-pass'));
  assert.equal(decryptSecret(encrypted), appPassword);
  assert.equal(decryptSecret(''), '');

  // 3. Pulse ID QR & @username parser supports URLs, deep links, and raw handles
  assert.equal(extractUsernameFromQrPayload('https://pulse.allienticlab.in/?u=swayam_dev'), 'swayam_dev');
  assert.equal(extractUsernameFromQrPayload('pulse://user/@nordic_ink'), 'nordic_ink');
  assert.equal(extractUsernameFromQrPayload('@Alex_42'), 'alex_42');
  assert.equal(extractUsernameFromQrPayload('maya_l'), 'maya_l');
  assert.equal(extractUsernameFromQrPayload('invalid handle with spaces!'), null);
});

test('Pulse WebRTC signaling: Opus + VP8/H.264 codec prioritization, SDP resilience tuning, and ABR hysteresis', () => {
  // 1. Audio transceiver capability ranking prefers Opus -> RED -> G.722 -> PCMU -> CN/DTMF
  const rankedAudio = prioritizeCodecList(
    [
      { mimeType: 'audio/PCMU', clockRate: 8000 },
      { mimeType: 'audio/telephone-event', clockRate: 8000 },
      { mimeType: 'audio/red', clockRate: 48000 },
      { mimeType: 'audio/opus', clockRate: 48000, channels: 2 },
      { mimeType: 'audio/G722', clockRate: 8000 },
    ],
    'audio',
  );
  assert.deepEqual(
    rankedAudio.map((c) => c.mimeType),
    ['audio/opus', 'audio/red', 'audio/G722', 'audio/PCMU', 'audio/telephone-event'],
  );

  // 2. Video transceiver capability ranking prefers VP8 -> H.264 Constrained Baseline -> H.264 High -> RTX/FEC -> VP9 -> AV1
  const rankedVideo = prioritizeCodecList(
    [
      { mimeType: 'video/AV1', clockRate: 90000 },
      { mimeType: 'video/VP9', clockRate: 90000 },
      { mimeType: 'video/H264', clockRate: 90000, sdpFmtpLine: 'profile-level-id=64001f' },
      { mimeType: 'video/rtx', clockRate: 90000 },
      { mimeType: 'video/H264', clockRate: 90000, sdpFmtpLine: 'profile-level-id=42e01f' },
      { mimeType: 'video/VP8', clockRate: 90000 },
    ],
    'video',
  );
  assert.deepEqual(
    rankedVideo.map((c) => c.mimeType),
    ['video/VP8', 'video/H264', 'video/H264', 'video/rtx', 'video/VP9', 'video/AV1'],
  );
  assert.equal(rankedVideo[1].sdpFmtpLine, 'profile-level-id=42e01f');

  // 3. SDP resilience reorders m=audio (Opus first with FEC/DTX/mono/maxaveragebitrate) & m=video (VP8+RTX -> H.264 CB+RTX -> VP9/AV1)
  const sampleSdp = [
    'v=0',
    'o=- 12345 2 IN IP4 127.0.0.1',
    's=-',
    'm=audio 9 UDP/TLS/RTP/SAVPF 0 111 63 126',
    'a=rtpmap:0 PCMU/8000',
    'a=rtpmap:111 opus/48000/2',
    'a=fmtp:111 minptime=10;useinbandfec=0',
    'a=rtpmap:63 red/48000/2',
    'a=rtpmap:126 telephone-event/8000',
    'm=video 9 UDP/TLS/RTP/SAVPF 98 99 102 103 96 97 100 101',
    'a=rtpmap:98 VP9/90000',
    'a=rtpmap:99 rtx/90000',
    'a=fmtp:99 apt=98',
    'a=rtpmap:102 H264/90000',
    'a=fmtp:102 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f',
    'a=rtpmap:103 rtx/90000',
    'a=fmtp:103 apt=102',
    'a=rtpmap:96 VP8/90000',
    'a=rtpmap:97 rtx/90000',
    'a=fmtp:97 apt=96',
    'a=rtpmap:100 AV1/90000',
    'a=rtpmap:101 rtx/90000',
    'a=fmtp:101 apt=100',
    '',
  ].join('\r\n');

  const enhanced = enhanceSdpForResilience(sampleSdp, { opusMaxBitrateBps: 24_000 });
  assert.ok(enhanced.includes('m=audio 9 UDP/TLS/RTP/SAVPF 111 63 0 126\r\n'));
  assert.ok(enhanced.includes('useinbandfec=1'));
  assert.ok(enhanced.includes('usedtx=1'));
  assert.ok(enhanced.includes('stereo=0'));
  assert.ok(enhanced.includes('maxaveragebitrate=24000'));
  assert.ok(enhanced.includes('m=video 9 UDP/TLS/RTP/SAVPF 96 97 102 103 98 99 100 101\r\n'));

  // 4. Adaptive bitrate controller downgrades immediately on poor network and uses 2-sample hysteresis to recover gradually
  const drop = selectAdaptiveMediaProfile(
    { rttMs: 520, packetLossPct: 12, jitterMs: 90, availableOutgoingBitrateBps: 140_000 },
    'hd',
    0,
  );
  assert.equal(drop.nextTier, 'ultra-low');
  assert.equal(drop.profile.videoMaxBitrateBps, 110_000);
  assert.equal(drop.profile.scaleResolutionDownBy, 3);
  assert.equal(drop.profile.audioMaxBitrateBps, 18_000);

  // First healthy sample holds current tier (hysteresis prevents flapping)
  const hold = selectAdaptiveMediaProfile(
    { rttMs: 45, packetLossPct: 0.2, jitterMs: 6, availableOutgoingBitrateBps: 2_000_000 },
    drop.nextTier,
    drop.nextStableUpSamples,
  );
  assert.equal(hold.nextTier, 'ultra-low');
  assert.equal(hold.nextStableUpSamples, 1);

  // Second consecutive healthy sample steps up by ONE tier (ultra-low -> low)
  const stepUp = selectAdaptiveMediaProfile(
    { rttMs: 42, packetLossPct: 0.1, jitterMs: 5, availableOutgoingBitrateBps: 2_000_000 },
    hold.nextTier,
    hold.nextStableUpSamples,
  );
  assert.equal(stepUp.nextTier, 'low');
  assert.equal(stepUp.nextStableUpSamples, 0);

  // Receiver congestion hint caps tier even when local uplink looks healthy
  const capped = selectAdaptiveMediaProfile(
    { rttMs: 40, packetLossPct: 0, jitterMs: 4, availableOutgoingBitrateBps: 2_500_000 },
    'hd',
    0,
    'low',
  );
  assert.equal(capped.nextTier, 'low');
});

test('Admin security helpers: CSV formula neutralization and HTTP URL sanitization', () => {
  // Neutralize spreadsheet formula prefixes (=, +, -, @, tab, CR)
  assert.equal(escapeCsvCell('=HYPERLINK("http://evil")'), '"\'=HYPERLINK(""http://evil"")"');
  assert.equal(escapeCsvCell('+SUM(A1:A2)'), '"\'+SUM(A1:A2)"');
  assert.equal(escapeCsvCell('-1+1'), '"\'-1+1"');
  assert.equal(escapeCsvCell('@evil'), '"\'@evil"');
  assert.equal(escapeCsvCell('normal text'), '"normal text"');
  const csv = buildCsvDocument(['ID', 'Note'], [[1, '=cmd|"/C calc"!A0']]);
  assert.ok(csv.includes('"\'=cmd|""/C calc""!A0"'));

  // Only allow safe http/https URLs for Android distribution downloads (rejects invalid schemes)
  assert.equal(
    sanitizeHttpUrl('https://pulse.allienticlab.in/downloads/pulse-android.apk'),
    'https://pulse.allienticlab.in/downloads/pulse-android.apk',
  );
  assert.throws(() => sanitizeHttpUrl('javascript:alert(1)'), /http:\/\/ or https:\/\//);
  assert.throws(
    () => sanitizeHttpUrl('data:text/html,<script>alert(1)</script>'),
    /http:\/\/ or https:\/\//,
  );
  assert.throws(() => sanitizeHttpUrl('not-a-url'), /http:\/\/ or https:\/\//);
  assert.equal(sanitizeHttpUrl(''), '');
});

test('Pulse accent color themes: curated presets beyond Nordic Ink, validation, and fallback', () => {
  assert.equal(DEFAULT_ACCENT_THEME_ID, 'nordic-ink');
  assert.ok(ACCENT_THEMES.length >= 6, 'Should provide multiple curated accent themes beyond Nordic Ink');
  assert.equal(ACCENT_THEMES[0].id, 'nordic-ink');
  assert.equal(ACCENT_THEMES[0].isDefault, true);

  for (const preset of ACCENT_THEMES) {
    assert.equal(isValidAccentThemeId(preset.id), true);
    assert.match(preset.themeColorLight, /^#[0-9A-Fa-f]{6}$/);
    assert.match(preset.themeColorDark, /^#[0-9A-Fa-f]{6}$/);
    assert.equal(getAccentThemeById(preset.id).id, preset.id);
  }

  assert.equal(isValidAccentThemeId('fjord-teal'), true);
  assert.equal(isValidAccentThemeId('invalid-theme'), false);
  assert.equal(isValidAccentThemeId(null), false);
  assert.equal(getAccentThemeById('invalid-theme').id, DEFAULT_ACCENT_THEME_ID);
  assert.equal(getAccentThemeById(undefined).id, DEFAULT_ACCENT_THEME_ID);
});

test('Pulse transcript export: JSON and plain text formatting, sanitization, and message types', () => {
  const exportedAt = new Date('2026-12-13T18:30:00.000Z');
  assert.equal(sanitizeTranscriptFilenameSlug('Maya Lindqvist / Design!'), 'maya-lindqvist-design');
  assert.equal(sanitizeTranscriptFilenameSlug('   '), 'conversation');
  assert.equal(
    buildTranscriptFilename('Maya Lindqvist', 'json', exportedAt),
    'pulse-maya-lindqvist-2026-12-13.json',
  );
  assert.equal(
    buildTranscriptFilename('Maya Lindqvist', 'txt', exportedAt),
    'pulse-maya-lindqvist-2026-12-13.txt',
  );

  const exporter: UserProfile = {
    id: 1,
    uid: 'uid-alex',
    email: 'alex@example.com',
    displayName: 'Alex Mercer',
    username: 'alex',
    phone: null,
    bio: '',
    avatarUrl: null,
    showLastSeen: true,
    showReadReceipts: true,
    locale: 'en',
    onboarded: true,
    lastSeenAt: exportedAt.toISOString(),
  };

  const conversation: ConversationSummaryDTO = {
    id: 77,
    type: 'dm',
    title: 'Maya Lindqvist',
    description: '',
    avatarUrl: null,
    communityId: null,
    disappearingTtlSec: 0,
    chatWallpaper: null,
    myRole: 'member',
    memberCount: 2,
    members: [
      {
        userId: 1,
        displayName: 'Alex Mercer',
        username: 'alex',
        avatarUrl: null,
        role: 'member',
        online: true,
        joinedAt: exportedAt.toISOString(),
      },
      {
        userId: 2,
        displayName: 'Maya Lindqvist',
        username: 'maya',
        avatarUrl: null,
        role: 'member',
        online: false,
        joinedAt: exportedAt.toISOString(),
      },
    ],
    pinnedAt: null,
    mutedUntil: null,
    draftText: '',
    unreadCount: 0,
    lastMessage: null,
    lastMessageAt: '2026-12-13T18:05:00.000Z',
    otherUser: null,
    pinnedMessages: [],
  };

  const messages: MessageDTO[] = [
    // Unsent optimistic message (negative ID) should be excluded
    {
      id: -1,
      conversationId: 77,
      senderId: 1,
      senderName: 'Alex Mercer',
      senderAvatarUrl: null,
      clientMsgId: 'tmp-1',
      type: 'text',
      body: 'Unsent draft',
      metadata: null,
      mentions: [],
      attachment: null,
      poll: null,
      replyToId: null,
      forwardedFromId: null,
      editedAt: null,
      deletedForEveryoneAt: null,
      status: 'sending',
      isForwarded: false,
      isPinned: false,
      isStarred: false,
      replyTo: null,
      reactions: [],
      createdAt: '2026-12-13T18:10:00.000Z',
    },
    // Out-of-order timestamps to confirm chronological sorting
    {
      id: 12,
      conversationId: 77,
      senderId: 1,
      senderName: 'Alex Mercer',
      senderAvatarUrl: null,
      clientMsgId: 'c-12',
      type: 'image',
      body: 'Deck draft',
      metadata: null,
      mentions: [],
      poll: null,
      replyToId: 11,
      forwardedFromId: null,
      deletedForEveryoneAt: null,
      status: 'read',
      isForwarded: false,
      isPinned: false,
      isStarred: true,
      replyTo: {
        id: 11,
        senderId: 2,
        senderName: 'Maya Lindqvist',
        type: 'text',
        body: 'Ready for review?',
        deletedForEveryoneAt: null,
      },
      attachment: {
        id: 1,
        uploadId: 'att-1',
        fileName: 'wireframe.png',
        mimeType: 'image/png',
        byteSize: 24500,
        width: 1200,
        height: 800,
        durationMs: null,
        status: 'ready',
        url: '/api/media/att-1',
      },
      reactions: [{ emoji: '🔥', userId: 2, userName: 'Maya Lindqvist' }],
      editedAt: '2026-12-13T18:03:00.000Z',
      createdAt: '2026-12-13T18:02:00.000Z',
    },
    {
      id: 11,
      conversationId: 77,
      senderId: 2,
      senderName: 'Maya Lindqvist',
      senderAvatarUrl: null,
      clientMsgId: 'c-11',
      type: 'text',
      body: 'Ready for review?',
      encrypted: true,
      metadata: null,
      mentions: [],
      attachment: null,
      poll: null,
      replyToId: null,
      forwardedFromId: null,
      editedAt: null,
      deletedForEveryoneAt: null,
      status: 'read',
      isForwarded: false,
      isPinned: false,
      isStarred: false,
      replyTo: null,
      reactions: [],
      createdAt: '2026-12-13T18:00:00.000Z',
    },
    {
      id: 13,
      conversationId: 77,
      senderId: 2,
      senderName: 'Maya Lindqvist',
      senderAvatarUrl: null,
      clientMsgId: 'c-13',
      type: 'text',
      body: 'Secret removed',
      metadata: null,
      mentions: [],
      attachment: null,
      poll: null,
      replyToId: null,
      forwardedFromId: null,
      editedAt: null,
      status: 'read',
      isForwarded: false,
      isPinned: false,
      isStarred: false,
      replyTo: null,
      reactions: [],
      deletedForEveryoneAt: '2026-12-13T18:04:00.000Z',
      createdAt: '2026-12-13T18:03:30.000Z',
    },
  ];

  const jsonExport = buildConversationTranscript('json', conversation, messages, exporter, exportedAt);
  assert.equal(jsonExport.messageCount, 3);
  assert.equal(jsonExport.filename, 'pulse-maya-lindqvist-2026-12-13.json');
  const parsed = JSON.parse(jsonExport.content);
  assert.equal(parsed.schema, 'pulse.transcript.v1');
  assert.equal(parsed.conversation.title, 'Maya Lindqvist');
  assert.deepEqual(
    parsed.messages.map((m: { id: number }) => m.id),
    [11, 12, 13],
  );
  assert.equal(parsed.messages[1].attachment.fileName, 'wireframe.png');
  assert.equal(parsed.messages[2].deleted, true);
  assert.equal(parsed.messages[2].body, 'This message was deleted');

  const txtExport = buildConversationTranscript('txt', conversation, messages, exporter, exportedAt);
  assert.equal(txtExport.messageCount, 3);
  assert.equal(txtExport.filename, 'pulse-maya-lindqvist-2026-12-13.txt');
  assert.ok(txtExport.content.includes('Conversation: Maya Lindqvist (Direct Message)'));
  assert.ok(txtExport.content.includes('--- 2026-12-13 ---'));
  assert.ok(txtExport.content.includes('[18:00:00] Maya Lindqvist: Ready for review?'));
  assert.ok(txtExport.content.includes('[Photo: wireframe.png] Deck draft'));
  assert.ok(txtExport.content.includes('(edited)'));
  assert.ok(txtExport.content.includes('[🔥 Maya Lindqvist]'));
  assert.ok(txtExport.content.includes('[This message was deleted]'));
  assert.ok(!txtExport.content.includes('Unsent draft'));
  assert.ok(!txtExport.content.includes('Secret removed'));
});

test('Pulse voice recorder: MIME selection, RMS metering, waveform resampling, and WebM duration fallback', () => {
  // 1. Picks highest-priority supported audio format and falls back cleanly
  const opusWebm = pickSupportedAudioMimeType((mime) => mime === 'audio/webm;codecs=opus');
  assert.equal(opusWebm.mimeType, 'audio/webm;codecs=opus');
  assert.equal(opusWebm.baseMimeType, 'audio/webm');
  assert.equal(opusWebm.extension, 'webm');

  const safariMp4 = pickSupportedAudioMimeType((mime) => mime === 'audio/mp4');
  assert.equal(safariMp4.mimeType, 'audio/mp4');
  assert.equal(safariMp4.extension, 'm4a');

  const fallback = pickSupportedAudioMimeType(() => false);
  assert.equal(fallback.mimeType, '');
  assert.equal(fallback.baseMimeType, 'audio/webm');

  // 2. Normalizes codec-parameterized MIME strings for server upload validation
  assert.deepEqual(normalizeBaseAudioMime('audio/webm;codecs=opus'), {
    baseMimeType: 'audio/webm',
    extension: 'webm',
  });
  assert.deepEqual(normalizeBaseAudioMime('audio/mp4; codecs=mp4a.40.2'), {
    baseMimeType: 'audio/mp4',
    extension: 'm4a',
  });
  assert.deepEqual(normalizeBaseAudioMime('audio/ogg;codecs=opus'), {
    baseMimeType: 'audio/ogg',
    extension: 'ogg',
  });
  assert.equal(isAllowedMimeType('audio/webm'), true);
  assert.equal(isAllowedMimeType('audio/mp4'), true);
  assert.equal(isAllowedMimeType('audio/ogg'), true);

  // 3. Perceptual RMS amplitude returns floor for silence and strong signal for loud audio
  const silence = new Uint8Array(64).fill(128);
  assert.equal(computeRmsLevel(silence), 0.08);
  const loud = new Uint8Array(64).map((_, i) => (i % 2 === 0 ? 255 : 0));
  assert.ok(computeRmsLevel(loud) > 0.9, 'Expected loud waveform to approach peak amplitude');

  // 4. Waveform resampling produces fixed bar count clamped to [14..100]
  const resampled = resampleWaveformBars([0.02, 0.3, 0.85, 1.5, 0.4, 0.1], VOICE_WAVEFORM_BAR_COUNT);
  assert.equal(resampled.length, VOICE_WAVEFORM_BAR_COUNT);
  for (const bar of resampled) {
    assert.ok(bar >= 14 && bar <= 100, `Bar height ${bar} out of bounds`);
  }
  assert.deepEqual(resampleWaveformBars([], 12).length, 12);

  // 5. Guards against Chrome MediaRecorder WebM Infinity / NaN duration bugs
  assert.equal(resolveAudioDurationSec(Number.POSITIVE_INFINITY, 6400), 6.4);
  assert.equal(resolveAudioDurationSec(Number.NaN, 3250), 3.25);
  assert.equal(resolveAudioDurationSec(0, 5000), 5);
  assert.equal(resolveAudioDurationSec(12.5, 5000), 12.5);
  assert.equal(resolveAudioDurationSec(Number.POSITIVE_INFINITY, null), 0);

  // 6. Persisted metadata waveform extraction validates & clamps values cleanly
  assert.deepEqual(extractWaveformFromMetadata({ waveform: [5, 45.6, 120, 62] }), [14, 46, 100, 62]);
  assert.deepEqual(extractWaveformFromMetadata(null), [...DEFAULT_VOICE_WAVEFORM]);
  assert.deepEqual(extractWaveformFromMetadata({ waveform: [50] }), [...DEFAULT_VOICE_WAVEFORM]);
});

test('Pulse low-latency call signaling cache & global CDN ICE/TURN config', async () => {
  // 1. In-memory CallRoomAuthCache validates active call peers synchronously with TTL & invalidation
  const cache = new CallRoomAuthCache({ ttlMs: 5000, maxRooms: 2 });
  cache.setRoomMembers(101, [10, 20], 1000);
  assert.equal(cache.isParticipantCached(101, 10, 1500), true);
  assert.equal(cache.areBothParticipantsCached(101, 10, 20, 1500), true);
  assert.equal(cache.areBothParticipantsCached(101, 10, 99, 1500), false);
  // Expires cleanly after TTL
  assert.equal(cache.isParticipantCached(101, 10, 7000), false);

  cache.grantParticipant(202, 5, 10_000);
  cache.grantParticipant(202, 6, 10_000);
  assert.equal(cache.areBothParticipantsCached(202, 5, 6, 10_500), true);
  cache.invalidateCall(202);
  assert.equal(cache.areBothParticipantsCached(202, 5, 6, 10_500), false);

  // 2. CDN base URL normalization allows only safe HTTPS origins
  assert.equal(normalizeCdnBaseUrl('https://cdn.pulse.example.com/'), 'https://cdn.pulse.example.com');
  assert.equal(normalizeCdnBaseUrl('http://insecure.example.com'), '');
  assert.equal(normalizeCdnBaseUrl('javascript:alert(1)'), '');
  assert.equal(normalizeCdnBaseUrl(''), '');

  // 3. Cloudflare Calls Global Anycast TURN CDN resolution & caching
  resetIceServerCache();
  let fetchCalls = 0;
  const mockCloudflareFetch = (async (input: string | URL | Request) => {
    fetchCalls += 1;
    const url = String(input);
    assert.ok(url.startsWith('https://rtc.live.cloudflare.com/v1/turn/keys/cf-key-123/'));
    return new Response(
      JSON.stringify({
        iceServers: {
          urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:5349?transport=tcp'],
          username: 'cf-temp-user',
          credential: 'cf-temp-cred',
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  const cfEnv = {
    CLOUDFLARE_TURN_KEY_ID: 'cf-key-123',
    CLOUDFLARE_TURN_API_TOKEN: 'cf-secret-token',
  };
  const first = await resolveIceServersConfig({ env: cfEnv, fetchImpl: mockCloudflareFetch });
  const second = await resolveIceServersConfig({ env: cfEnv, fetchImpl: mockCloudflareFetch });
  assert.equal(fetchCalls, 1, 'Cloudflare TURN credentials should be cached across rapid calls');
  assert.equal(first.length, 2);
  assert.equal(second[1].username, 'cf-temp-user');

  // 4. Self-hosted HMAC TURN credentials
  const { servers: customServers, hasCustomTurn } = buildBaseIceServersConfig(
    {
      TURN_URLS: 'turn:turn.example.com:3478,turns:turn.example.com:5349',
      TURN_SECRET: 'super-secret-turn-key',
    },
    1_700_000_000,
  );
  assert.equal(hasCustomTurn, true);
  assert.equal(customServers.length, 2);
  assert.ok(customServers[1].username?.endsWith(':pulse'));
  assert.ok(Boolean(customServers[1].credential));

  resetIceServerCache();
});

test('Pulse Cloudflare Realtime SFU: smart transport policy, session ownership isolation, and REST proxy', async () => {
  // 1. Unconfigured credentials always stay on direct P2P cleanly
  const unconfigured = resolveCallTransportConfig({
    kind: 'video',
    isGroup: true,
    participantCount: 4,
    env: {},
  });
  assert.deepEqual(unconfigured, {
    mode: 'p2p',
    cfRealtimeAvailable: false,
    policy: 'auto',
  });

  // 2. 'auto' policy uses Cloudflare Realtime SFU only when required (video or group/3+ participants),
  //    keeping 1-on-1 voice calls on lightweight direct P2P (with auto-fallback available)
  const autoEnv = {
    CLOUDFLARE_REALTIME_APP_ID: 'cf-app-999',
    CLOUDFLARE_REALTIME_APP_TOKEN: 'cf-secret-xyz',
    CLOUDFLARE_REALTIME_MODE: 'auto',
  };
  assert.equal(
    resolveCallTransportConfig({ kind: 'voice', isGroup: false, participantCount: 2, env: autoEnv })
      .mode,
    'p2p',
  );
  assert.equal(
    resolveCallTransportConfig({ kind: 'video', isGroup: false, participantCount: 2, env: autoEnv })
      .mode,
    'cloudflare-sfu',
  );
  assert.equal(
    resolveCallTransportConfig({ kind: 'voice', isGroup: true, participantCount: 3, env: autoEnv })
      .mode,
    'cloudflare-sfu',
  );

  // 3. 'always', 'fallback', and 'off' modes behave as expected
  assert.equal(
    resolveCallTransportConfig({
      kind: 'voice',
      isGroup: false,
      participantCount: 2,
      env: { ...autoEnv, CLOUDFLARE_REALTIME_MODE: 'always' },
    }).mode,
    'cloudflare-sfu',
  );
  assert.equal(
    resolveCallTransportConfig({
      kind: 'video',
      isGroup: true,
      participantCount: 5,
      env: { ...autoEnv, CLOUDFLARE_REALTIME_MODE: 'fallback' },
    }).mode,
    'p2p',
  );
  assert.deepEqual(
    resolveCallTransportConfig({
      kind: 'video',
      isGroup: true,
      participantCount: 5,
      env: { ...autoEnv, CLOUDFLARE_REALTIME_MODE: 'off' },
    }),
    { mode: 'p2p', cfRealtimeAvailable: false, policy: 'off' },
  );

  // 4. Session ID validation and ownership/call isolation registry
  assert.equal(isValidCloudflareSessionId('cf_sess_1234567890'), true);
  assert.equal(isValidCloudflareSessionId('../etc/passwd'), false);
  assert.equal(isValidCloudflareSessionId('short'), false);

  const registry = new CloudflareSessionRegistry({ ttlMs: 10_000, maxSessions: 10 });
  registry.register('sess_alice_001', 55, 10, 1000);
  registry.register('sess_bob_002', 55, 20, 1000);
  registry.register('sess_other_003', 99, 30, 1000);

  assert.equal(registry.isOwnedBy('sess_alice_001', 55, 10, 2000), true);
  assert.equal(registry.isOwnedBy('sess_alice_001', 55, 20, 2000), false);
  assert.equal(registry.isOwnedBy('sess_alice_001', 99, 10, 2000), false);
  assert.equal(registry.belongsToCall('sess_bob_002', 55, 2000), true);
  assert.equal(registry.belongsToCall('sess_other_003', 55, 2000), false);
  assert.equal(registry.isOwnedBy('sess_alice_001', 55, 10, 15_000), false); // expired

  registry.invalidateCall(55);
  assert.equal(registry.belongsToCall('sess_bob_002', 55, 2000), false);
  assert.equal(registry.isOwnedBy('sess_other_003', 99, 30, 2000), true);

  // 5. Cloudflare Realtime SFU REST helpers target rtc.live.cloudflare.com with Bearer token
  const requests: Array<{ url: string; method: string; auth: string | null }> = [];
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    requests.push({
      url,
      method: init?.method ?? 'GET',
      auth: headers.get('Authorization'),
    });
    if (url.endsWith('/sessions/new')) {
      return new Response(JSON.stringify({ sessionId: 'cf_session_abcdef12' }), { status: 201 });
    }
    if (url.endsWith('/tracks/new')) {
      return new Response(
        JSON.stringify({
          requiresImmediateRenegotiation: true,
          sessionDescription: { type: 'answer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n' },
          tracks: [{ mid: '0', trackName: 'u10-audio-1' }],
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({}), { status: 200 });
  }) as unknown as typeof fetch;

  const creds = {
    appId: 'cf-app-999',
    appToken: 'cf-secret-xyz',
    policy: 'auto' as const,
  };
  const created = await createCloudflareSfuSession(creds, undefined, mockFetch);
  assert.equal(created.sessionId, 'cf_session_abcdef12');

  const added = await addCloudflareSfuTracks(
    creds,
    created.sessionId,
    {
      tracks: [{ location: 'local', mid: '0', trackName: 'u10-audio-1' }],
    },
    mockFetch,
  );
  assert.equal(added.requiresImmediateRenegotiation, true);

  await renegotiateCloudflareSfuSession(
    creds,
    created.sessionId,
    { type: 'answer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n' },
    mockFetch,
  );
  await closeCloudflareSfuTracks(
    creds,
    created.sessionId,
    { tracks: [{ mid: '0' }], force: true },
    mockFetch,
  );

  assert.deepEqual(
    requests.map((r) => `${r.method} ${r.url}`),
    [
      'POST https://rtc.live.cloudflare.com/v1/apps/cf-app-999/sessions/new',
      'POST https://rtc.live.cloudflare.com/v1/apps/cf-app-999/sessions/cf_session_abcdef12/tracks/new',
      'PUT https://rtc.live.cloudflare.com/v1/apps/cf-app-999/sessions/cf_session_abcdef12/renegotiate',
      'PUT https://rtc.live.cloudflare.com/v1/apps/cf-app-999/sessions/cf_session_abcdef12/tracks/close',
    ],
  );
  for (const r of requests) {
    assert.equal(r.auth, 'Bearer cf-secret-xyz');
  }
});

test('Pulse Admin API Integrations Hub: SSRF/URL sanitization, DB+env secret precedence, and live tester', async () => {
  // 1. Private / local hostnames and IPv4/IPv6 ranges are strictly blocked
  assert.equal(isBlockedPrivateHostname('localhost'), true);
  assert.equal(isBlockedPrivateHostname('127.0.0.1'), true);
  assert.equal(isBlockedPrivateHostname('169.254.169.254'), true);
  assert.equal(isBlockedPrivateHostname('10.0.0.5'), true);
  assert.equal(isBlockedPrivateHostname('192.168.1.10'), true);
  assert.equal(isBlockedPrivateHostname('172.16.0.1'), true);
  assert.equal(isBlockedPrivateHostname('fd00::1'), true);
  assert.equal(isBlockedPrivateHostname('cdn.pulse.example.com'), false);

  // 2. Public HTTPS CDN origin, Metered domain, and TURN URI sanitization
  assert.equal(
    sanitizePublicHttpsOrigin('https://cdn.pulse.example.com/assets/'),
    'https://cdn.pulse.example.com/assets',
  );
  assert.throws(() => sanitizePublicHttpsOrigin('http://cdn.pulse.example.com'), /https:\/\//);
  assert.throws(() => sanitizePublicHttpsOrigin('https://169.254.169.254/latest'), /public hostname/);
  assert.throws(() => sanitizePublicHttpsOrigin('https://user:pass@cdn.pulse.example.com'), /credentials/);

  assert.equal(sanitizeMeteredDomain('MyApp.Metered.Live'), 'myapp.metered.live');
  assert.throws(() => sanitizeMeteredDomain('127.0.0.1'), /public hostname/);

  assert.equal(
    sanitizeTurnUrls('turn:turn.example.com:3478, turns:turn.example.com:5349?transport=tcp'),
    'turn:turn.example.com:3478,turns:turn.example.com:5349?transport=tcp',
  );
  assert.throws(() => sanitizeTurnUrls('https://not-turn.example.com'), /Invalid TURN\/STUN URL/);

  // 3. Encrypted DB settings override process.env while never returning plaintext secrets in summary
  const encryptedToken = encryptSecret('db-secret-cf-token');
  const { effectiveEnv, summary } = resolveIntegrationsFromSettingsAndEnv(
    {
      cfRealtimeAppId: 'db-app-id',
      cfRealtimeAppTokenEnc: encryptedToken,
      cfRealtimeMode: 'always',
      cdnBaseUrl: 'https://cdn.pulse.example.com',
    },
    {
      CLOUDFLARE_REALTIME_APP_ID: 'env-app-id',
      CLOUDFLARE_REALTIME_APP_TOKEN: 'env-secret',
      CLOUDFLARE_TURN_KEY_ID: 'env-turn-id',
      CLOUDFLARE_TURN_API_TOKEN: 'env-turn-token',
    },
  );
  assert.equal(effectiveEnv['CLOUDFLARE_REALTIME_APP_ID'], 'db-app-id');
  assert.equal(effectiveEnv['CLOUDFLARE_REALTIME_APP_TOKEN'], 'db-secret-cf-token');
  assert.equal(effectiveEnv['CLOUDFLARE_REALTIME_MODE'], 'always');
  assert.equal(summary.cfRealtimeSource, 'database');
  assert.equal(summary.cfRealtimeTokenConfigured, true);
  assert.equal(summary.cfTurnSource, 'env');
  assert.equal(summary.cdnSource, 'database');
  assert.ok(!JSON.stringify(summary).includes('db-secret-cf-token'));
  assert.ok(!JSON.stringify(summary).includes('env-turn-token'));

  // 4. Connection tester verifies Cloudflare SFU, Cloudflare TURN, custom TURN, and CDN with mocked fetch
  const mockTesterFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/sessions/new')) {
      return new Response(JSON.stringify({ sessionId: 'cf_test_session_123456' }), { status: 201 });
    }
    if (url.includes('/generate-ice-servers')) {
      return new Response(
        JSON.stringify({
          iceServers: [{ urls: ['turn:turn.cloudflare.com:3478?transport=udp'] }],
        }),
        { status: 200 },
      );
    }
    return new Response(null, { status: 200 });
  }) as unknown as typeof fetch;

  const sfRes = await testIntegrationConnection('cloudflare_realtime', effectiveEnv, mockTesterFetch);
  assert.equal(sfRes.ok, true);
  assert.ok(sfRes.message.includes('connected'));

  const turnRes = await testIntegrationConnection('cloudflare_turn', effectiveEnv, mockTesterFetch);
  assert.equal(turnRes.ok, true);
  assert.ok(turnRes.details?.includes('1 Anycast'));

  const cdnRes = await testIntegrationConnection('cdn', effectiveEnv, mockTesterFetch);
  assert.equal(cdnRes.ok, true);
  assert.ok(cdnRes.message.includes('HTTP 200'));
});

test('Pulse ICE/TURN cache invalidates on credential changes, supports forceRefresh, and avoids long stale fallback locks', async () => {
  resetIceServerCache();
  let cfCalls = 0;
  let shouldFailCf = false;

  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (shouldFailCf) {
      return new Response(JSON.stringify({ error: 'temporary outage' }), { status: 503 });
    }
    cfCalls += 1;
    const keyTag = url.includes('key-B') ? 'user-B' : 'user-A';
    return new Response(
      JSON.stringify({
        iceServers: {
          urls: ['turn:turn.cloudflare.com:3478?transport=udp'],
          username: keyTag,
          credential: `cred-${cfCalls}`,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as unknown as typeof fetch;

  // 1. Different credentials immediately miss previous cache without waiting for TTL
  const resA = await resolveIceServersConfig({
    env: { CLOUDFLARE_TURN_KEY_ID: 'key-A', CLOUDFLARE_TURN_API_TOKEN: 'tok-A' },
    fetchImpl: mockFetch,
  });
  assert.equal(resA[1].username, 'user-A');
  assert.equal(cfCalls, 1);

  const resB = await resolveIceServersConfig({
    env: { CLOUDFLARE_TURN_KEY_ID: 'key-B', CLOUDFLARE_TURN_API_TOKEN: 'tok-B' },
    fetchImpl: mockFetch,
  });
  assert.equal(resB[1].username, 'user-B');
  assert.equal(cfCalls, 2);

  // 2. forceRefresh bypasses valid cache immediately (e.g. manual ICE restart)
  const resBRefreshed = await resolveIceServersConfig({
    env: { CLOUDFLARE_TURN_KEY_ID: 'key-B', CLOUDFLARE_TURN_API_TOKEN: 'tok-B' },
    fetchImpl: mockFetch,
    forceRefresh: true,
  });
  assert.equal(resBRefreshed[1].credential, 'cred-3');
  assert.equal(cfCalls, 3);

  // 3. Transient failure falls back cleanly and recovers immediately on forceRefresh
  resetIceServerCache();
  shouldFailCf = true;
  const degraded = await resolveIceServersConfig({
    env: { CLOUDFLARE_TURN_KEY_ID: 'key-A', CLOUDFLARE_TURN_API_TOKEN: 'tok-A' },
    fetchImpl: mockFetch,
  });
  assert.ok(
    degraded.some((s) => JSON.stringify(s.urls).includes('openrelay')),
    'Degraded mode should provide fallback OpenRelay servers',
  );

  shouldFailCf = false;
  const recovered = await resolveIceServersConfig({
    env: { CLOUDFLARE_TURN_KEY_ID: 'key-A', CLOUDFLARE_TURN_API_TOKEN: 'tok-A' },
    fetchImpl: mockFetch,
    forceRefresh: true,
  });
  assert.equal(recovered[1].username, 'user-A');
  resetIceServerCache();
});

test('Pulse Web Push: endpoint SSRF validation, VAPID key resolution, and privacy-safe payloads', async () => {
  // 1. Push endpoint validation: allow HTTPS public push services, block HTTP/local/metadata/credentials
  assert.equal(
    sanitizePushEndpoint('https://fcm.googleapis.com/fcm/send/abc123'),
    'https://fcm.googleapis.com/fcm/send/abc123',
  );
  assert.throws(() => sanitizePushEndpoint('http://fcm.googleapis.com/fcm/send/abc'), /https:\/\//);
  assert.throws(() => sanitizePushEndpoint('https://localhost/push'), /not allowed/);
  assert.throws(() => sanitizePushEndpoint('https://127.0.0.1/push'), /not allowed/);
  assert.throws(() => sanitizePushEndpoint('https://169.254.169.254/latest/meta-data'), /not allowed/);
  assert.throws(() => sanitizePushEndpoint('https://user:pass@fcm.googleapis.com/push'), /credentials/);
  assert.throws(() => sanitizePushEndpoint('https://fcm.googleapis.com/push#frag'), /fragments/);

  // 2. VAPID subject normalization
  assert.equal(
    normalizeVapidSubject('', 'pulse.allienticlab.in'),
    'mailto:support@pulse.allienticlab.in',
  );
  assert.equal(
    normalizeVapidSubject('https://pulse.allienticlab.in', 'pulse.allienticlab.in'),
    'https://pulse.allienticlab.in',
  );

  // 3. VAPID key auto-generation encrypts private key at rest, then DB & env priorities work
  const captured: {
    record: { vapidPublicKey: string; vapidPrivateKeyEnc: string; vapidSubject: string } | null;
  } = { record: null };
  const generated = await resolveVapidKeys({
    appDomain: 'pulse.allienticlab.in',
    env: {},
    persist: async (rec) => {
      captured.record = rec;
    },
  });
  assert.equal(generated.source, 'generated');
  assert.ok(generated.publicKey.length > 40);
  assert.ok(generated.privateKey.length > 20);
  assert.ok(captured.record !== null);
  const persisted = captured.record;
  assert.ok(!persisted.vapidPrivateKeyEnc.includes(generated.privateKey));

  const fromDb = await resolveVapidKeys({
    dbPublicKey: persisted.vapidPublicKey,
    dbPrivateKeyEnc: persisted.vapidPrivateKeyEnc,
    dbSubject: persisted.vapidSubject,
    appDomain: 'pulse.allienticlab.in',
    env: {},
  });
  assert.equal(fromDb.source, 'database');
  assert.equal(fromDb.publicKey, generated.publicKey);
  assert.equal(fromDb.privateKey, generated.privateKey);

  const fromEnv = await resolveVapidKeys({
    dbPublicKey: persisted.vapidPublicKey,
    dbPrivateKeyEnc: persisted.vapidPrivateKeyEnc,
    appDomain: 'pulse.allienticlab.in',
    env: {
      VAPID_PUBLIC_KEY: 'env-pub-key',
      VAPID_PRIVATE_KEY: 'env-priv-key',
      VAPID_SUBJECT: 'mailto:ops@pulse.allienticlab.in',
    },
  });
  assert.equal(fromEnv.source, 'env');
  assert.equal(fromEnv.publicKey, 'env-pub-key');
  assert.equal(fromEnv.subject, 'mailto:ops@pulse.allienticlab.in');

  // 4. Message push payloads honor privacy toggle, never expose ciphertext, and truncate long bodies
  const dmShown = buildMessagePushPayload({
    conversationId: 12,
    isGroup: false,
    senderName: 'Maya',
    type: 'text',
    body: 'A'.repeat(200),
    encrypted: false,
    showPreviews: true,
  });
  assert.equal(dmShown.title, 'Maya');
  assert.equal(dmShown.url, '/?conv=12');
  assert.equal(dmShown.tag, 'conv-12');
  assert.ok(dmShown.body.length <= 140);
  assert.ok(dmShown.body.endsWith('…'));

  const dmHidden = buildMessagePushPayload({
    conversationId: 12,
    isGroup: false,
    senderName: 'Maya',
    type: 'text',
    body: 'Top secret message',
    encrypted: false,
    showPreviews: false,
  });
  assert.equal(dmHidden.body, 'New message');

  const dmEncrypted = buildMessagePushPayload({
    conversationId: 12,
    isGroup: false,
    senderName: 'Maya',
    type: 'text',
    body: '{"iv":"abc","ct":"supersecret"}',
    encrypted: true,
    showPreviews: true,
  });
  assert.equal(dmEncrypted.body, 'Encrypted message');

  const groupMention = buildMessagePushPayload({
    conversationId: 34,
    conversationTitle: 'Design Ops',
    isGroup: true,
    senderName: 'Alex',
    type: 'image',
    body: '',
    encrypted: false,
    mentioned: true,
    showPreviews: true,
  });
  assert.equal(groupMention.title, 'Design Ops');
  assert.equal(groupMention.body, 'Alex mentioned you: Sent a photo');

  // 5. Call & call-dismiss payloads
  const callPayload = buildCallPushPayload({
    callId: 99,
    conversationId: 12,
    isGroup: false,
    callerName: 'Maya',
    kind: 'video',
  });
  assert.equal(callPayload.tag, 'call-99');
  assert.equal(callPayload.url, '/?call=99');
  assert.equal(callPayload.body, 'Incoming video call');
  assert.equal(callPayload.requireInteraction, true);

  const dismissPayload = buildDismissCallPushPayload(99);
  assert.equal(dismissPayload.type, 'call_dismiss');
  assert.equal(dismissPayload.tag, 'call-99');
});

