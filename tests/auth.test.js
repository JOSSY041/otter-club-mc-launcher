'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  offlineUuid,
  createOfflineSession,
  validateOfflineUsername,
  isClientIdConfigured,
  requestDeviceCode,
  pollDeviceCodeToken,
  loginWithDeviceCode,
  loginWithRefreshToken,
  authenticateXboxLive,
  authorizeXsts,
  xstsErrorMessage,
  AuthError,
  MS_DEVICE_CODE_URL,
  MS_TOKEN_URL,
  XBL_AUTH_URL,
  XSTS_AUTH_URL,
  MC_LOGIN_WITH_XBOX_URL,
  MC_PROFILE_URL
} = require('../dist/main/auth.js');

const CLIENT_ID = '11111111-2222-3333-4444-555555555555';

function json(status, body) {
  return { status, body };
}

/** 전체 Microsoft → Xbox → Minecraft 체인을 흉내내는 가짜 HTTP 라우터 */
function makeRouter(overrides = {}) {
  const calls = [];
  let tokenCalls = 0;
  const routes = {
    [MS_DEVICE_CODE_URL]: (req) =>
      json(200, { device_code: 'dev-code-123', user_code: 'ABCD-EFGH', verification_uri: 'https://www.microsoft.com/link', expires_in: 900, interval: 5, message: 'enter code' }),
    [MS_TOKEN_URL]: (req) => {
      tokenCalls++;
      if (overrides.token) return overrides.token(req, tokenCalls);
      const params = new URLSearchParams(req.body);
      if (params.get('grant_type') === 'refresh_token') {
        return json(200, { access_token: 'ms-access-refreshed', refresh_token: 'ms-refresh-2', expires_in: 3600 });
      }
      if (tokenCalls === 1) return json(400, { error: 'authorization_pending' });
      if (tokenCalls === 2) return json(400, { error: 'slow_down' });
      return json(200, { access_token: 'ms-access-token', refresh_token: 'ms-refresh-token', expires_in: 3600, token_type: 'Bearer' });
    },
    [XBL_AUTH_URL]: (req) => {
      const body = JSON.parse(req.body);
      if (!body.Properties.RpsTicket.startsWith('d=')) return json(401, {});
      return json(200, { Token: 'xbl-token', DisplayClaims: { xui: [{ uhs: 'user-hash-123' }] } });
    },
    [XSTS_AUTH_URL]: () => json(200, { Token: 'xsts-token', DisplayClaims: { xui: [{ uhs: 'user-hash-123', xid: '2535400000000001' }] } }),
    [MC_LOGIN_WITH_XBOX_URL]: (req) => {
      const body = JSON.parse(req.body);
      if (body.identityToken !== 'XBL3.0 x=user-hash-123;xsts-token') return json(403, {});
      return json(200, { access_token: 'mc-access-token', expires_in: 86400 });
    },
    [MC_PROFILE_URL]: (req) => {
      if (req.headers.Authorization !== 'Bearer mc-access-token') return json(401, {});
      return json(200, { id: '8f1c2d3e4a5b4c6d8e7f9a0b1c2d3e4f', name: 'OtterFan_KR', skins: [] });
    }
  };
  const http = async (req) => {
    calls.push(req);
    const handler = overrides.routes && overrides.routes[req.url] ? overrides.routes[req.url] : routes[req.url];
    if (!handler) throw new Error(`unexpected request: ${req.method} ${req.url}`);
    return handler(req);
  };
  http.calls = calls;
  http.tokenCalls = () => tokenCalls;
  return http;
}

test('오프라인 세션: Java UUID.nameUUIDFromBytes(OfflinePlayer:name) 와 동일한 v3 UUID', () => {
  // Java 표준 오프라인 UUID (알려진 값)
  assert.equal(offlineUuid('Notch'), 'b50ad385-829d-3141-a216-7e7d7539ba7f');
  assert.equal(offlineUuid('TestPlayer'), 'bb77495a-a740-3169-a238-69654c8bd2c1');
  assert.equal(offlineUuid('TestPlayer'), offlineUuid('TestPlayer'));
  assert.notEqual(offlineUuid('TestPlayer'), offlineUuid('TestPlayer2'));

  const s = createOfflineSession('TestPlayer');
  assert.equal(s.username, 'TestPlayer');
  assert.equal(s.uuid, 'bb77495a-a740-3169-a238-69654c8bd2c1');
  assert.equal(s.accessToken, '0');
  assert.equal(s.userType, 'offline');
  assert.equal(s.offline, true);

  assert.throws(() => validateOfflineUsername('ab'), /3~16/);
  assert.throws(() => validateOfflineUsername('한글닉네임'), /3~16/);
  assert.throws(() => validateOfflineUsername('bad name'), /3~16/);
  assert.throws(() => validateOfflineUsername('a'.repeat(17)), /3~16/);
  assert.equal(validateOfflineUsername('  Valid_Name  '), 'Valid_Name');
});

test('isClientIdConfigured: 예시 placeholder 는 미설정으로 취급', () => {
  assert.equal(isClientIdConfigured(''), false);
  assert.equal(isClientIdConfigured('YOUR_AZURE_APPLICATION_CLIENT_ID'), false);
  assert.equal(isClientIdConfigured('YOUR_ANYTHING'), false);
  assert.equal(isClientIdConfigured(CLIENT_ID), true);
});

test('requestDeviceCode: Client ID 없으면 안내 오류, 있으면 디바이스 코드 요청', async () => {
  const http = makeRouter();
  await assert.rejects(() => requestDeviceCode('YOUR_AZURE_APPLICATION_CLIENT_ID', http), (err) => err instanceof AuthError && err.code === 'NO_CLIENT_ID');

  const code = await requestDeviceCode(CLIENT_ID, http);
  assert.equal(code.deviceCode, 'dev-code-123');
  assert.equal(code.userCode, 'ABCD-EFGH');
  assert.equal(code.verificationUri, 'https://www.microsoft.com/link');
  assert.equal(code.interval, 5);
  const req = http.calls[0];
  assert.equal(req.method, 'POST');
  assert.equal(req.headers['Content-Type'], 'application/x-www-form-urlencoded');
  const body = new URLSearchParams(req.body);
  assert.equal(body.get('client_id'), CLIENT_ID);
  assert.match(body.get('scope'), /XboxLive\.signin/);
  assert.match(body.get('scope'), /offline_access/);
});

test('pollDeviceCodeToken: authorization_pending → slow_down → 성공 (인터벌 증가)', async () => {
  const http = makeRouter();
  const sleeps = [];
  const pending = [];
  const token = await pollDeviceCodeToken(CLIENT_ID, 'dev-code-123', {
    http,
    intervalMs: 5000,
    sleep: async (ms) => { sleeps.push(ms); },
    maxPolls: 10,
    onPending: (info) => pending.push(info)
  });
  assert.equal(token.accessToken, 'ms-access-token');
  assert.equal(token.refreshToken, 'ms-refresh-token');
  assert.equal(http.tokenCalls(), 3);
  assert.deepEqual(sleeps, [5000, 10000], 'slow_down 후 인터벌 +5초');
  assert.equal(pending.length, 2);
  const body = new URLSearchParams(http.calls[1].body);
  assert.equal(body.get('grant_type'), 'urn:ietf:params:oauth:grant-type:device_code');
  assert.equal(body.get('device_code'), 'dev-code-123');
});

test('pollDeviceCodeToken: expired_token / access_denied 오류 처리', async () => {
  const expired = makeRouter({ token: () => json(400, { error: 'expired_token' }) });
  await assert.rejects(() => pollDeviceCodeToken(CLIENT_ID, 'dev', { http: expired, sleep: async () => {} }), (err) => err.code === 'CODE_EXPIRED');

  const denied = makeRouter({ token: () => json(400, { error: 'access_denied' }) });
  await assert.rejects(() => pollDeviceCodeToken(CLIENT_ID, 'dev', { http: denied, sleep: async () => {} }), (err) => err.code === 'ACCESS_DENIED');

  const unknown = makeRouter({ token: () => json(400, { error: 'invalid_grant', error_description: 'bad' }) });
  await assert.rejects(() => pollDeviceCodeToken(CLIENT_ID, 'dev', { http: unknown, sleep: async () => {} }), (err) => err.code === 'TOKEN_FAILED');
});

test('loginWithDeviceCode: 전체 체인 (디바이스 코드 → XBL → XSTS → MC → 프로필)', async () => {
  const http = makeRouter();
  const seenCodes = [];
  const session = await loginWithDeviceCode(CLIENT_ID, {
    http,
    sleep: async () => {},
    onDeviceCode: (c) => seenCodes.push(c.userCode)
  });

  assert.deepEqual(seenCodes, ['ABCD-EFGH']);
  assert.equal(session.username, 'OtterFan_KR');
  assert.equal(session.uuid, '8f1c2d3e4a5b4c6d8e7f9a0b1c2d3e4f');
  assert.equal(session.accessToken, 'mc-access-token');
  assert.equal(session.userType, 'msa');
  assert.equal(session.clientId, CLIENT_ID);
  assert.equal(session.xuid, '2535400000000001');
  assert.equal(session.msRefreshToken, 'ms-refresh-token');
  assert.ok(session.expiresAt > Date.now());
  assert.equal(session.offline, undefined);

  // 요청 순서 검증: devicecode → token×3 → xbl → xsts → mc → profile
  const urls = http.calls.map((c) => c.url);
  assert.equal(urls.filter((u) => u === MS_DEVICE_CODE_URL).length, 1);
  assert.equal(urls.filter((u) => u === MS_TOKEN_URL).length, 3);
  assert.equal(urls.indexOf(XBL_AUTH_URL) > urls.lastIndexOf(MS_TOKEN_URL), true);
  assert.equal(urls.indexOf(XSTS_AUTH_URL) > urls.indexOf(XBL_AUTH_URL), true);
  assert.equal(urls.indexOf(MC_LOGIN_WITH_XBOX_URL) > urls.indexOf(XSTS_AUTH_URL), true);
  assert.equal(urls.indexOf(MC_PROFILE_URL) > urls.indexOf(MC_LOGIN_WITH_XBOX_URL), true);

  const xblReq = http.calls.find((c) => c.url === XBL_AUTH_URL);
  const xblBody = JSON.parse(xblReq.body);
  assert.equal(xblBody.Properties.RpsTicket, 'd=ms-access-token');
  assert.equal(xblBody.Properties.AuthMethod, 'RPS');
  assert.equal(xblBody.RelyingParty, 'http://auth.xboxlive.com');
  const xstsReq = http.calls.find((c) => c.url === XSTS_AUTH_URL);
  const xstsBody = JSON.parse(xstsReq.body);
  assert.equal(xstsBody.RelyingParty, 'rp://api.minecraftservices.com/');
  assert.deepEqual(xstsBody.Properties.UserTokens, ['xbl-token']);
  assert.equal(xstsBody.Properties.SandboxId, 'RETAIL');
});

test('loginWithRefreshToken: 저장된 refresh token 으로 세션 연장', async () => {
  const http = makeRouter({
    routes: {
      [MC_LOGIN_WITH_XBOX_URL]: () => json(200, { access_token: 'mc-access-token', expires_in: 86400 })
    }
  });
  const session = await loginWithRefreshToken(CLIENT_ID, 'ms-refresh-old', http);
  assert.equal(session.username, 'OtterFan_KR');
  assert.equal(session.msRefreshToken, 'ms-refresh-2');
  assert.equal(session.accessToken, 'mc-access-token');
  const tokenReq = http.calls.find((c) => c.url === MS_TOKEN_URL);
  const body = new URLSearchParams(tokenReq.body);
  assert.equal(body.get('grant_type'), 'refresh_token');
  assert.equal(body.get('refresh_token'), 'ms-refresh-old');
});

test('XSTS XErr 코드 → 한국어 안내 메시지', async () => {
  assert.match(xstsErrorMessage('2148916233'), /Xbox 프로필/);
  assert.match(xstsErrorMessage('2148916238'), /가족 그룹/);
  assert.match(xstsErrorMessage('2148916235'), /지역/);
  assert.match(xstsErrorMessage('999'), /XErr 999/);

  const http = makeRouter({
    routes: {
      [XSTS_AUTH_URL]: () => json(401, { XErr: 2148916233, Message: '' })
    }
  });
  const xbl = await authenticateXboxLive('ms-access-token', http);
  await assert.rejects(() => authorizeXsts(xbl.token, http), (err) => err instanceof AuthError && err.code === 'XSTS_2148916233' && /Xbox 프로필/.test(err.message));
});

test('Minecraft 미보유 계정(프로필 404)은 NO_MINECRAFT 오류', async () => {
  const http = makeRouter({
    routes: {
      [MC_PROFILE_URL]: () => json(404, { error: 'NOT_FOUND', errorMessage: 'The account owns no profile.' })
    }
  });
  await assert.rejects(
    () => loginWithDeviceCode(CLIENT_ID, { http, sleep: async () => {} }),
    (err) => err instanceof AuthError && err.code === 'NO_MINECRAFT' && /보유하고 있지 않습니다/.test(err.message)
  );
});
