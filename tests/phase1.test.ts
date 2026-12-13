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
  assert.equal(publicCfg.smtpPass, undefined);
  assert.equal(publicCfg.smtpPassEnc, undefined);
  assert.equal(typeof publicCfg.appConfig?.callsEnabled, 'boolean');
  assert.equal(typeof publicCfg.appConfig?.maintenanceMode, 'boolean');
  assert.ok(Array.isArray(publicCfg.appConfig?.announcements));

  // Android Digital Asset Links endpoint returns valid JSON array
  const assetLinksRes = await fetch(`${baseUrl}/.well-known/assetlinks.json`);
  assert.equal(assetLinksRes.status, 200);
  assert.ok(assetLinksRes.headers.get('content-type')?.includes('application/json'));
  const assetLinksJson = await assetLinksRes.json();
  assert.ok(Array.isArray(assetLinksJson));

  // Google Play Store required legal & account deletion pages
  for (const legalPath of ['/privacy-policy', '/terms', '/account-deletion']) {
    const legalRes = await fetch(`${baseUrl}${legalPath}`);
    assert.equal(legalRes.status, 200, `${legalPath} must return 200`);
    assert.ok(legalRes.headers.get('content-type')?.includes('text/html'));
    const html = await legalRes.text();
    assert.ok(html.includes('in.xperiserv.pulse'));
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
  assert.equal(extractUsernameFromQrPayload('https://pulse.xperiserv.in/?u=swayam_dev'), 'swayam_dev');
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
    sanitizeHttpUrl('https://pulse.xperiserv.in/downloads/pulse-android.apk'),
    'https://pulse.xperiserv.in/downloads/pulse-android.apk',
  );
  assert.throws(() => sanitizeHttpUrl('javascript:alert(1)'), /http:\/\/ or https:\/\//);
  assert.throws(
    () => sanitizeHttpUrl('data:text/html,<script>alert(1)</script>'),
    /http:\/\/ or https:\/\//,
  );
  assert.throws(() => sanitizeHttpUrl('not-a-url'), /http:\/\/ or https:\/\//);
  assert.equal(sanitizeHttpUrl(''), '');
});


