import test from 'node:test';
import assert from 'node:assert/strict';
import nodeCrypto from 'node:crypto';

import {
  createAnySubAdminAssignCode,
  createBindingApprovalCode,
  createBindingRequestCode,
  createGistHubSyncCode,
  createGistUpdateCode,
  createSubAdminAssignCode,
  decodeBase64Url,
  decryptAccounts,
  encodeBase64Url,
  encryptAccounts,
  generateAesKeyBase64,
  isNewerVersion,
  parseBindingRequest,
  parseGistHubSyncCode,
  parseGistUpdateCode,
  parseShareReference,
  parseSubAdminAssignCode,
  verifyBindingApprovalCode
} from '../src/core/crypto.js';
import { parseGistState, serializeGistState } from '../src/core/gistHub.js';
import { extractDisplaySummary, extractToken, renderTemplate } from '../src/core/apiClient.js';

test('BQR1 / BQR2 / BQR2A binding handshake matches Android v1.2.2 signatures', async () => {
  const email = 'Member.Test@gmail.com';
  const deviceId = 'a1b2c3d4e5f60708';

  const bqr1 = await createBindingRequestCode(email, deviceId);
  assert.ok(bqr1.startsWith(`BQR1|member.test@gmail.com|${deviceId}|`));

  const parsedReq = await parseBindingRequest(bqr1);
  assert.ok(parsedReq);
  assert.equal(parsedReq.email, 'member.test@gmail.com');
  assert.equal(parsedReq.deviceId, deviceId);

  // Tampered BQR1 must fail
  assert.equal(await parseBindingRequest(bqr1.slice(0, -1) + '0'), null);

  // Master approval BQR2 with embedded Secret Gist Hub + API Read-Only Token (7-part)
  const bqr2WithApi = await createBindingApprovalCode({
    email: parsedReq.email,
    deviceId: parsedReq.deviceId,
    isSubAdminApprover: false,
    gistId: 'gist123456',
    gistToken: 'ghp_testgisttoken',
    apiReadOnlyToken: 'github_pat_readonly_api'
  });
  assert.equal(bqr2WithApi.split('|').length, 7);
  const verified2WithApi = await verifyBindingApprovalCode(bqr2WithApi, deviceId, email);
  assert.equal(verified2WithApi.embeddedGistId, 'gist123456');
  assert.equal(verified2WithApi.embeddedGistToken, 'ghp_testgisttoken');
  assert.equal(verified2WithApi.embeddedApiReadOnlyToken, 'github_pat_readonly_api');

  // Legacy 6-part BQR2 backward compatibility
  const bqr2 = await createBindingApprovalCode({
    email: parsedReq.email,
    deviceId: parsedReq.deviceId,
    isSubAdminApprover: false,
    gistId: 'gist123456',
    gistToken: 'ghp_testgisttoken'
  });
  assert.ok(bqr2.startsWith('BQR2|'));
  const verified2 = await verifyBindingApprovalCode(bqr2, deviceId, email);
  assert.equal(verified2.email, 'member.test@gmail.com');
  assert.equal(verified2.embeddedGistId, 'gist123456');
  assert.equal(verified2.embeddedGistToken, 'ghp_testgisttoken');
  assert.equal(verified2.embeddedApiReadOnlyToken, '');

  // Sub-admin approval BQR2A (7-part with API token & 4-part legacy)
  const bqr2a = await createBindingApprovalCode({
    email: parsedReq.email,
    deviceId: parsedReq.deviceId,
    isSubAdminApprover: true
  });
  assert.ok(bqr2a.startsWith('BQR2A|'));
  const verified2a = await verifyBindingApprovalCode(bqr2a, deviceId, email);
  assert.equal(verified2a.email, 'member.test@gmail.com');
  assert.equal(verified2a.embeddedApiReadOnlyToken, '');

  // Wrong deviceId must throw
  await assert.rejects(() => verifyBindingApprovalCode(bqr2, 'wrong_device', email));
});

test('BQRA (designated & ANY), BQRS, and BQRU protocols round-trip cleanly', async () => {
  const bqra = await createSubAdminAssignCode('Sub@Gmail.com', 'gist_abc', 'tok_xyz');
  const parsedBqra = await parseSubAdminAssignCode(bqra);
  assert.ok(parsedBqra);
  assert.equal(parsedBqra.email, 'sub@gmail.com');
  assert.equal(parsedBqra.isAnyClaim, false);

  const bqraAny = await createAnySubAdminAssignCode('CLM12345', 'gist_abc', 'tok_xyz');
  assert.ok(bqraAny.startsWith('BQRA|ANY|CLM12345|'));
  const parsedAny = await parseSubAdminAssignCode(bqraAny);
  assert.ok(parsedAny);
  assert.equal(parsedAny.isAnyClaim, true);
  assert.equal(parsedAny.claimId, 'CLM12345');

  const bqrs = await createGistHubSyncCode('gist_abc', 'tok_xyz');
  const parsedBqrs = await parseGistHubSyncCode(bqrs);
  assert.deepEqual(parsedBqrs, { gistId: 'gist_abc', gistToken: 'tok_xyz', apiReadOnlyToken: '' });

  const bqrsWithApi = await createGistHubSyncCode('gist_abc', 'tok_xyz', 'github_pat_ro_123');
  assert.equal(bqrsWithApi.split('|').length, 5);
  const parsedBqrsWithApi = await parseGistHubSyncCode(bqrsWithApi);
  assert.deepEqual(parsedBqrsWithApi, {
    gistId: 'gist_abc',
    gistToken: 'tok_xyz',
    apiReadOnlyToken: 'github_pat_ro_123'
  });

  const bqru = createGistUpdateCode('GRNT8888', 'gist_abc', 'tok_xyz');
  const parsedBqru = parseGistUpdateCode(bqru);
  assert.deepEqual(parsedBqru, { grantId: 'GRNT8888', gistId: 'gist_abc', gistToken: 'tok_xyz' });
});

test('AES-256-GCM encryption is bit-for-bit interoperable with Android AccountShareManager', async () => {
  const keyBase64 = generateAesKeyBase64();
  const accounts = [
    { label: '測試帳號一', username: 'D1234567', password: 'P@ssw0rd!#中文' },
    { label: '測試帳號二', username: 'D7654321', password: 'AnotherSecret99' }
  ];

  // Encrypt with Web Crypto API
  const ciphertext = await encryptAccounts(accounts, keyBase64);

  // Decrypt with Node native OpenSSL AES-256-GCM (identical binary layout to Android javax.crypto AES/GCM/NoPadding)
  const keyBuf = Buffer.from(decodeBase64Url(keyBase64));
  const combined = Buffer.from(decodeBase64Url(ciphertext));
  const iv = combined.subarray(0, 12);
  const tag = combined.subarray(combined.length - 16);
  const enc = combined.subarray(12, combined.length - 16);

  const decipher = nodeCrypto.createDecipheriv('aes-256-gcm', keyBuf, iv);
  decipher.setAuthTag(tag);
  const decryptedByNative = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  assert.deepEqual(JSON.parse(decryptedByNative), accounts);

  // Reverse direction: encrypt via Node OpenSSL (mimicking Android) -> decrypt via Web Crypto API
  const iv2 = nodeCrypto.randomBytes(12);
  const cipher = nodeCrypto.createCipheriv('aes-256-gcm', keyBuf, iv2);
  const enc2 = Buffer.concat([cipher.update(JSON.stringify(accounts), 'utf8'), cipher.final()]);
  const tag2 = cipher.getAuthTag();
  const androidStyleCiphertext = encodeBase64Url(Buffer.concat([iv2, enc2, tag2]));

  const decryptedByWebCrypto = await decryptAccounts(androidStyleCiphertext, keyBase64);
  assert.deepEqual(decryptedByWebCrypto, accounts);
});

test('Share link parser handles PWA ?id=, Android batchqr://, and raw SH codes', () => {
  assert.deepEqual(parseShareReference('SH1A2B3C4D'), {
    shareId: 'SH1A2B3C4D',
    gistId: '',
    gistToken: ''
  });
  assert.deepEqual(parseShareReference('請開啟 batchqr://import?id=shdeadbeef 領取'), {
    shareId: 'SHDEADBEEF',
    gistId: '',
    gistToken: ''
  });
  assert.deepEqual(
    parseShareReference('https://hmy0901.github.io/BatchQRClient-Web/?id=SHCAFEBABE&g=gid1&t=gtok1'),
    { shareId: 'SHCAFEBABE', gistId: 'gid1', gistToken: 'gtok1' }
  );
});

test('Secret Gist batchqr_state.json schema round-trips identically to Android', () => {
  const sample = {
    latestVersion: 'v1.2.2',
    latestDirectUrl: 'https://example.com/app.apk',
    latestBrowserDownloadUrl: 'https://github.com/hmy0901/BatchQRClient/releases/latest',
    latestSyncedAt: 1765300000000,
    apiConfig: null,
    subAdmins: {
      'sub@gmail.com': {
        email: 'sub@gmail.com',
        active: true,
        canIssueUpdate: true,
        dailyQuota: 5,
        usedToday: 1,
        lastResetDate: '2026-12-09',
        codeTtlSeconds: 60,
        codeMaxUses: 10,
        claimed: true,
        deviceId: 'dev999'
      }
    },
    pendingClaims: {},
    grants: {
      ABCD1234: {
        grantId: 'ABCD1234',
        issuedBy: '@hmy0901',
        version: 'v1.2.2',
        downloadUrl: 'https://example.com/app.apk',
        fallbackUrl: '',
        exp: 1765400000000,
        maxUses: 3,
        scannedEmails: ['user1@gmail.com'],
        revoked: false,
        createdAt: 1765300000000
      }
    },
    accountShares: {
      SH11223344: {
        shareId: 'SH11223344',
        sharedByEmail: 'owner@gmail.com',
        ciphertext: 'abc',
        encryptionKey: 'def',
        exp: 0,
        maxUses: 2,
        claimedBy: ['friend@gmail.com'],
        targetEmail: '',
        revoked: false,
        createdAt: 1765300000000,
        accountCount: 1
      }
    }
  };
  const serialized = serializeGistState(sample);
  const parsed = parseGistState(serialized);
  assert.deepEqual(parsed, sample);
});

test('HTML LabelNote extraction, form template encoding, and version comparison match Android ApiClient', () => {
  const html = '<html><body><span id="LabelNote" style="color:red">打卡成功！<br/>時間：09:05</span></body></html>';
  assert.equal(extractDisplaySummary(html, 'text/html'), '打卡成功！\n時間：09:05');

  const body = renderTemplate(
    'username={{username}}&password={{password}}&token={{qr}}&ndt=',
    { username: 'D123', password: 'a+b&c=d', qr: 'QR 123' },
    'application/x-www-form-urlencoded'
  );
  assert.equal(body, 'username=D123&password=a%2Bb%26c%3Dd&token=QR+123&ndt=');

  assert.equal(
    extractToken('{"data":{"accessToken":"tok_999"}}', {}, 'data.accessToken'),
    'tok_999'
  );
  assert.equal(isNewerVersion('v1.2.3', '1.2.2'), true);
  assert.equal(isNewerVersion('v1.2.2', '1.2.2'), false);
});
