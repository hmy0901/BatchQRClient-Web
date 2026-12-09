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
import { normalizePrivateApiConfig, parseGistState, serializeGistState } from '../src/core/gistHub.js';
import {
  extractDisplaySummary,
  extractToken,
  renderTemplate,
  submitQrForProfile,
  testProfileLogin
} from '../src/core/apiClient.js';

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

  // Master approval BQR2 unified 8-part format (Android v1.2.4+ & Web v1.2.5+ standard)
  const bqr2Unified = await createBindingApprovalCode({
    email: parsedReq.email,
    deviceId: parsedReq.deviceId,
    isSubAdminApprover: false,
    gistId: 'gist123456',
    gistToken: 'ghp_testgisttoken',
    configRepo: 'hmy0901/BatchQRClient',
    apiReadOnlyToken: 'github_pat_readonly_api'
  });
  assert.equal(bqr2Unified.split('|').length, 8);
  const verifiedUnified = await verifyBindingApprovalCode(bqr2Unified, deviceId, email);
  assert.equal(verifiedUnified.embeddedGistId, 'gist123456');
  assert.equal(verifiedUnified.embeddedGistToken, 'ghp_testgisttoken');
  assert.equal(verifiedUnified.embeddedConfigRepo, 'hmy0901/BatchQRClient');
  assert.equal(verifiedUnified.embeddedApiReadOnlyToken, 'github_pat_readonly_api');

  // Legacy 7-part Web BQR2 backward compatibility (missing configRepo field)
  const bqr2Parts = bqr2Unified.split('|');
  const legacy7PartBqr2 = [
    bqr2Parts[0], bqr2Parts[1], bqr2Parts[2], bqr2Parts[3],
    bqr2Parts[4], bqr2Parts[5], bqr2Parts[7]
  ].join('|');
  assert.equal(legacy7PartBqr2.split('|').length, 7);
  const verified7 = await verifyBindingApprovalCode(legacy7PartBqr2, deviceId, email);
  assert.equal(verified7.embeddedConfigRepo, 'hmy0901/BatchQRClient');
  assert.equal(verified7.embeddedApiReadOnlyToken, 'github_pat_readonly_api');

  // Legacy 6-part BQR2 backward compatibility
  const bqr2 = await createBindingApprovalCode({
    email: parsedReq.email,
    deviceId: parsedReq.deviceId,
    isSubAdminApprover: false,
    gistId: 'gist123456',
    gistToken: 'ghp_testgisttoken'
  });
  assert.ok(bqr2.startsWith('BQR2|'));
  assert.equal(bqr2.split('|').length, 6);
  const verified2 = await verifyBindingApprovalCode(bqr2, deviceId, email);
  assert.equal(verified2.email, 'member.test@gmail.com');
  assert.equal(verified2.embeddedGistId, 'gist123456');
  assert.equal(verified2.embeddedGistToken, 'ghp_testgisttoken');
  assert.equal(verified2.embeddedApiReadOnlyToken, '');

  // Sub-admin approval BQR2A (8-part with repo+token & 4-part legacy)
  const bqr2a = await createBindingApprovalCode({
    email: parsedReq.email,
    deviceId: parsedReq.deviceId,
    isSubAdminApprover: true
  });
  assert.ok(bqr2a.startsWith('BQR2A|'));
  assert.equal(bqr2a.split('|').length, 4);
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
  assert.deepEqual(parsedBqrs, {
    gistId: 'gist_abc',
    gistToken: 'tok_xyz',
    configRepo: '',
    apiReadOnlyToken: ''
  });

  // Unified 6-part BQRS (Android v1.2.4+ & Web v1.2.5+)
  const bqrsUnified = await createGistHubSyncCode('gist_abc', 'tok_xyz', 'github_pat_ro_123', 'hmy0901/BatchQRClient');
  assert.equal(bqrsUnified.split('|').length, 6);
  const parsedBqrsUnified = await parseGistHubSyncCode(bqrsUnified);
  assert.deepEqual(parsedBqrsUnified, {
    gistId: 'gist_abc',
    gistToken: 'tok_xyz',
    configRepo: 'hmy0901/BatchQRClient',
    apiReadOnlyToken: 'github_pat_ro_123'
  });

  // Legacy 5-part Web BQRS backward compatibility
  const bqrsParts = bqrsUnified.split('|');
  const legacy5PartBqrs = [bqrsParts[0], bqrsParts[1], bqrsParts[2], bqrsParts[3], bqrsParts[5]].join('|');
  assert.equal(legacy5PartBqrs.split('|').length, 5);
  const parsedBqrs5 = await parseGistHubSyncCode(legacy5PartBqrs);
  assert.deepEqual(parsedBqrs5, {
    gistId: 'gist_abc',
    gistToken: 'tok_xyz',
    configRepo: 'hmy0901/BatchQRClient',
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

test('normalizePrivateApiConfig converts object submitExtraHeaders and preserves local delay/timeout', () => {
  const base = {
    loginUrl: '',
    submitUrl: '',
    autoLoginIfNoToken: true,
    timeoutSeconds: 25,
    accountRequestDelayMs: 800
  };
  const remote = {
    loginUrl: 'https://example.test/login',
    loginMethod: 'post',
    submitUrl: 'https://example.test/submit',
    submitMethod: 'post',
    submitExtraHeaders: {
      'User-Agent': 'CustomUA/1.0',
      'X-Custom': 'yes'
    },
    timeoutSeconds: 99,
    accountRequestDelayMs: 0
  };
  const normalized = normalizePrivateApiConfig(remote, base);
  assert.equal(normalized.loginUrl, 'https://example.test/login');
  assert.equal(normalized.loginMethod, 'POST');
  assert.equal(normalized.submitUrl, 'https://example.test/submit');
  assert.equal(normalized.submitExtraHeaders, 'User-Agent: CustomUA/1.0\nX-Custom: yes');
  // Local user settings must remain untouched
  assert.equal(normalized.autoLoginIfNoToken, true);
  assert.equal(normalized.timeoutSeconds, 25);
  assert.equal(normalized.accountRequestDelayMs, 800);
});

test('submitQrForProfile and testProfileLogin return responseHeaders and enforce incognito credentials omit', async () => {
  const origFetch = globalThis.fetch;
  const captured = [];
  globalThis.fetch = async (url, init) => {
    captured.push({ url, init });
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({
        ok: true,
        status: 200,
        statusText: 'OK',
        finalUrl: 'https://example.test/final',
        headers: { 'content-type': 'text/html', 'x-test-header': 'isolated' },
        body: '<span id="LabelNote">簽到完成</span>'
      })
    };
  };

  try {
    const profile = { id: 'p1', label: 'A', username: 'u1', password: 'pw1', cachedToken: '' };
    const apiConfig = {
      loginUrl: 'https://example.test/login',
      loginMethod: 'POST',
      loginContentType: 'application/x-www-form-urlencoded',
      loginBodyTemplate: 'u={{username}}&p={{password}}',
      loginTokenField: '',
      submitUrl: 'https://example.test/submit',
      submitMethod: 'POST',
      submitContentType: 'application/x-www-form-urlencoded',
      submitBodyTemplate: 'u={{username}}&qr={{qr}}',
      submitExtraHeaders: '',
      autoLoginIfNoToken: false,
      timeoutSeconds: 10,
      accountRequestDelayMs: 0
    };
    const pwaSettings = { corsProxyUrl: 'https://proxy.example.test', corsProxySecret: '' };

    const loginRes = await testProfileLogin(profile, apiConfig, pwaSettings);
    assert.equal(loginRes.success, true);
    assert.equal(loginRes.httpCode, 200);
    assert.equal(loginRes.responseHeaders['x-test-header'], 'isolated');

    const submitRes = await submitQrForProfile({
      profile,
      qrContent: 'QR_ABC',
      apiConfig,
      pwaSettings
    });
    assert.equal(submitRes.status, 'SUCCESS');
    assert.equal(submitRes.httpCode, 200);
    assert.equal(submitRes.summaryText, '簽到完成');
    assert.equal(submitRes.responseHeaders['x-test-header'], 'isolated');
    assert.equal(submitRes.finalUrl, 'https://example.test/final');
    assert.equal(captured.length, 2);
    assert.equal(captured[0].init.credentials, 'omit');
    assert.equal(captured[1].init.credentials, 'omit');
  } finally {
    globalThis.fetch = origFetch;
  }
});
