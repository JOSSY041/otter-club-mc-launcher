/**
 * auth.ts — Microsoft 정품 계정 OAuth Device Code 로그인 + 오프라인 테스트 세션
 * Electron 의존 없음 (HTTP 함수 주입 → 단위 테스트 가능)
 *
 * 흐름 (Microsoft 공식 Device Code Flow):
 *   1) POST login.microsoftonline.com/consumers/oauth2/v2.0/devicecode  → user_code, verification_uri
 *   2) 사용자가 브라우저에서 코드 입력 → POST .../oauth2/v2.0/token 폴링 → MS access/refresh token
 *   3) Xbox Live user.auth.xboxlive.com/user/authenticate
 *   4) XSTS xsts.auth.xboxlive.com/xsts/authorize (RelyingParty: rp://api.minecraftservices.com/)
 *   5) Minecraft api.minecraftservices.com/authentication/login_with_xbox → MC access token
 *   6) api.minecraftservices.com/minecraft/profile → uuid, name (게임 미보유 계정은 404)
 */

import * as crypto from 'node:crypto';

export const MS_DEVICE_CODE_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode';
export const MS_TOKEN_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token';
export const XBL_AUTH_URL = 'https://user.auth.xboxlive.com/user/authenticate';
export const XSTS_AUTH_URL = 'https://xsts.auth.xboxlive.com/xsts/authorize';
export const MC_LOGIN_WITH_XBOX_URL = 'https://api.minecraftservices.com/authentication/login_with_xbox';
export const MC_PROFILE_URL = 'https://api.minecraftservices.com/minecraft/profile';
export const MICROSOFT_SCOPE = 'XboxLive.signin offline_access';

export interface HttpJsonRequest {
  url: string;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
}

export interface HttpJsonResponse {
  status: number;
  body: any;
}

export type HttpJson = (req: HttpJsonRequest) => Promise<HttpJsonResponse>;

export function createFetchHttp(timeoutMs = 20000): HttpJson {
  return async (req) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(req.url, {
        method: req.method ?? 'GET',
        headers: { 'User-Agent': 'OTTER-CLUB-Launcher/1.0.0', ...(req.headers ?? {}) },
        body: req.body,
        signal: controller.signal,
      });
      const text = await res.text();
      let body: any = text;
      try {
        body = text ? JSON.parse(text) : {};
      } catch {
        /* JSON 이 아니면 문자열 그대로 */
      }
      return { status: res.status, body };
    } finally {
      clearTimeout(timer);
    }
  };
}

export class AuthError extends Error {
  code: string;
  constructor(message: string, code = 'AUTH_ERROR') {
    super(message);
    this.name = 'AuthError';
    this.code = code;
  }
}

export interface DeviceCodeResponse {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
  message?: string;
}

export interface MsTokenResponse {
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  tokenType?: string;
}

export interface MinecraftSession {
  username: string;
  uuid: string;
  accessToken: string;
  userType: 'msa' | 'legacy' | 'offline';
  clientId?: string;
  xuid?: string;
  /** MS refresh token (Electron main 에서 safeStorage 로 암호화해 저장) */
  msRefreshToken?: string;
  expiresAt?: number;
  offline?: boolean;
}

export function isClientIdConfigured(clientId: string | undefined | null): boolean {
  const v = String(clientId ?? '').trim();
  return v.length > 0 && !/^YOUR_/i.test(v) && v !== 'YOUR_AZURE_APPLICATION_CLIENT_ID';
}

/** 1단계: 디바이스 코드 요청 */
export async function requestDeviceCode(clientId: string, http: HttpJson): Promise<DeviceCodeResponse> {
  if (!isClientIdConfigured(clientId)) {
    throw new AuthError(
      'Azure Client ID 가 설정되지 않았습니다. config/launcher.config.json 의 azureClientId 를 채워 주세요.',
      'NO_CLIENT_ID'
    );
  }
  const res = await http({
    url: MS_DEVICE_CODE_URL,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId.trim(), scope: MICROSOFT_SCOPE }).toString(),
  });
  if (res.status !== 200 || !res.body?.device_code) {
    const desc = res.body?.error_description || res.body?.error || `HTTP ${res.status}`;
    throw new AuthError(`Microsoft 로그인 코드 요청 실패: ${desc}`, 'DEVICE_CODE_FAILED');
  }
  return {
    deviceCode: res.body.device_code,
    userCode: res.body.user_code,
    verificationUri: res.body.verification_uri || 'https://www.microsoft.com/link',
    expiresIn: Number(res.body.expires_in) || 900,
    interval: Number(res.body.interval) || 5,
    message: res.body.message,
  };
}

export interface PollOptions {
  http: HttpJson;
  intervalMs?: number;
  expiresInMs?: number;
  sleep?: (ms: number) => Promise<void>;
  maxPolls?: number;
  onPending?: (info: { polls: number; intervalMs: number }) => void;
}

/** 2단계: 토큰 엔드포인트 폴링 (authorization_pending / slow_down 처리) */
export async function pollDeviceCodeToken(clientId: string, deviceCode: string, options: PollOptions): Promise<MsTokenResponse> {
  const http = options.http;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let intervalMs = options.intervalMs ?? 5000;
  const deadline = Date.now() + (options.expiresInMs ?? 15 * 60 * 1000);
  let polls = 0;

  while (true) {
    if (Date.now() > deadline) {
      throw new AuthError('로그인 코드가 만료되었습니다. 다시 시도해 주세요.', 'CODE_EXPIRED');
    }
    if (options.maxPolls !== undefined && polls >= options.maxPolls) {
      throw new AuthError('로그인 시간이 초과되었습니다.', 'POLL_LIMIT');
    }
    polls++;
    const res = await http({
      url: MS_TOKEN_URL,
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: clientId.trim(),
        device_code: deviceCode,
      }).toString(),
    });
    if (res.status === 200 && res.body?.access_token) {
      return {
        accessToken: res.body.access_token,
        refreshToken: res.body.refresh_token,
        expiresIn: Number(res.body.expires_in) || 3600,
        tokenType: res.body.token_type,
      };
    }
    const error = res.body?.error;
    if (error === 'authorization_pending') {
      options.onPending?.({ polls, intervalMs });
      await sleep(intervalMs);
      continue;
    }
    if (error === 'slow_down') {
      intervalMs += 5000;
      options.onPending?.({ polls, intervalMs });
      await sleep(intervalMs);
      continue;
    }
    if (error === 'expired_token') throw new AuthError('로그인 코드가 만료되었습니다. 다시 시도해 주세요.', 'CODE_EXPIRED');
    if (error === 'authorization_declined' || error === 'access_denied') {
      throw new AuthError('Microsoft 로그인이 취소되었습니다.', 'ACCESS_DENIED');
    }
    const desc = res.body?.error_description || error || `HTTP ${res.status}`;
    throw new AuthError(`Microsoft 토큰 요청 실패: ${desc}`, 'TOKEN_FAILED');
  }
}

export async function refreshMicrosoftToken(clientId: string, refreshToken: string, http: HttpJson): Promise<MsTokenResponse> {
  const res = await http({
    url: MS_TOKEN_URL,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId.trim(),
      refresh_token: refreshToken,
      scope: MICROSOFT_SCOPE,
    }).toString(),
  });
  if (res.status !== 200 || !res.body?.access_token) {
    const desc = res.body?.error_description || res.body?.error || `HTTP ${res.status}`;
    throw new AuthError(`로그인 연장 실패 (다시 로그인해 주세요): ${desc}`, 'REFRESH_FAILED');
  }
  return {
    accessToken: res.body.access_token,
    refreshToken: res.body.refresh_token || refreshToken,
    expiresIn: Number(res.body.expires_in) || 3600,
    tokenType: res.body.token_type,
  };
}

/** Xbox Live 사용자 인증 */
export async function authenticateXboxLive(msAccessToken: string, http: HttpJson): Promise<{ token: string; userHash: string }> {
  const res = await http({
    url: XBL_AUTH_URL,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      Properties: {
        AuthMethod: 'RPS',
        SiteName: 'user.auth.xboxlive.com',
        RpsTicket: `d=${msAccessToken}`,
      },
      RelyingParty: 'http://auth.xboxlive.com',
      TokenType: 'JWT',
    }),
  });
  const token = res.body?.Token;
  const userHash = res.body?.DisplayClaims?.xui?.[0]?.uhs;
  if (res.status !== 200 || !token || !userHash) {
    throw new AuthError(`Xbox Live 인증 실패 (HTTP ${res.status})`, 'XBL_FAILED');
  }
  return { token, userHash };
}

/** XSTS 토큰 인증 (XErr 코드 → 한국어 안내) */
export async function authorizeXsts(xblToken: string, http: HttpJson): Promise<{ token: string; userHash: string; xuid?: string }> {
  const res = await http({
    url: XSTS_AUTH_URL,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      Properties: {
        SandboxId: 'RETAIL',
        UserTokens: [xblToken],
      },
      RelyingParty: 'rp://api.minecraftservices.com/',
      TokenType: 'JWT',
    }),
  });
  if (res.status === 401 || res.body?.XErr) {
    const xerr = String(res.body?.XErr ?? '');
    throw new AuthError(xstsErrorMessage(xerr), `XSTS_${xerr || res.status}`);
  }
  const token = res.body?.Token;
  const xui = res.body?.DisplayClaims?.xui?.[0];
  if (res.status !== 200 || !token || !xui?.uhs) {
    throw new AuthError(`XSTS 인증 실패 (HTTP ${res.status})`, 'XSTS_FAILED');
  }
  return { token, userHash: xui.uhs, xuid: typeof xui.xid === 'string' ? xui.xid : undefined };
}

export function xstsErrorMessage(code: string): string {
  switch (code) {
    case '2148916233':
      return '이 Microsoft 계정에는 Xbox 프로필이 없습니다. https://www.xbox.com 에서 무료로 프로필을 먼저 만들어 주세요.';
    case '2148916238':
      return '미성년자 계정입니다. Microsoft 가족 그룹에 추가된 뒤 시도해 주세요.';
    case '2148916235':
      return '이 지역에서는 Xbox Live 가 지원되지 않습니다.';
    case '2148916236':
    case '2148916237':
      return '성인 인증이 필요한 계정입니다. Xbox 계정 설정에서 확인해 주세요.';
    case '2148916227':
      return '이 Xbox 계정은 차단(정지) 상태입니다.';
    default:
      return `Xbox Live 인증에 실패했습니다 (XErr ${code || '알 수 없음'}).`;
  }
}

/** Minecraft 서비스 로그인 (XSTS 토큰 → MC access token) */
export async function loginWithXbox(
  xstsToken: string,
  userHash: string,
  http: HttpJson
): Promise<{ accessToken: string; expiresIn: number }> {
  const res = await http({
    url: MC_LOGIN_WITH_XBOX_URL,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ identityToken: `XBL3.0 x=${userHash};${xstsToken}` }),
  });
  if (res.status !== 200 || !res.body?.access_token) {
    throw new AuthError(`Minecraft 서비스 로그인 실패 (HTTP ${res.status})`, 'MC_LOGIN_FAILED');
  }
  return { accessToken: res.body.access_token, expiresIn: Number(res.body.expires_in) || 86400 };
}

export interface MinecraftProfile {
  id: string;
  name: string;
  skins?: Array<{ url?: string; state?: string }>;
}

/** Minecraft 프로필 조회. 404 → 게임 미보유. */
export async function fetchMinecraftProfile(accessToken: string, http: HttpJson): Promise<MinecraftProfile> {
  const res = await http({
    url: MC_PROFILE_URL,
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
  });
  if (res.status === 404) {
    throw new AuthError(
      '이 Microsoft 계정은 Minecraft: Java Edition 을 보유하고 있지 않습니다. 정품 계정으로 로그인해 주세요.',
      'NO_MINECRAFT'
    );
  }
  if (res.status !== 200 || !res.body?.id || !res.body?.name) {
    throw new AuthError(`Minecraft 프로필 조회 실패 (HTTP ${res.status})`, 'PROFILE_FAILED');
  }
  return { id: res.body.id, name: res.body.name, skins: res.body.skins };
}

/** MS access token → 완전한 Minecraft 세션 (Xbox Live → XSTS → MC 로그인 → 프로필) */
export async function completeMicrosoftLogin(
  msAccessToken: string,
  clientId: string,
  http: HttpJson,
  msRefreshToken?: string
): Promise<MinecraftSession> {
  const xbl = await authenticateXboxLive(msAccessToken, http);
  const xsts = await authorizeXsts(xbl.token, http);
  const mc = await loginWithXbox(xsts.token, xsts.userHash, http);
  const profile = await fetchMinecraftProfile(mc.accessToken, http);
  return {
    username: profile.name,
    uuid: profile.id,
    accessToken: mc.accessToken,
    userType: 'msa',
    clientId,
    xuid: xsts.xuid,
    msRefreshToken,
    expiresAt: Date.now() + mc.expiresIn * 1000,
  };
}

export interface DeviceLoginOptions {
  http: HttpJson;
  /** 사용자에게 코드가 표시되면 호출 (User Code, 링크) */
  onDeviceCode?: (info: DeviceCodeResponse) => void;
  sleep?: (ms: number) => Promise<void>;
  intervalMs?: number;
  expiresInMs?: number;
  maxPolls?: number;
  onPending?: (info: { polls: number; intervalMs: number }) => void;
}

/** 디바이스 코드 로그인 전체 플로우 (요청 → 표시 → 폴링 → Xbox/MC 체인) */
export async function loginWithDeviceCode(clientId: string, options: DeviceLoginOptions): Promise<MinecraftSession> {
  const code = await requestDeviceCode(clientId, options.http);
  options.onDeviceCode?.(code);
  const token = await pollDeviceCodeToken(clientId, code.deviceCode, {
    http: options.http,
    intervalMs: options.intervalMs ?? code.interval * 1000,
    expiresInMs: options.expiresInMs ?? code.expiresIn * 1000,
    sleep: options.sleep,
    maxPolls: options.maxPolls,
    onPending: options.onPending,
  });
  return completeMicrosoftLogin(token.accessToken, clientId, options.http, token.refreshToken);
}

/** 저장된 MS refresh token 으로 세션 갱신 */
export async function loginWithRefreshToken(clientId: string, refreshToken: string, http: HttpJson): Promise<MinecraftSession> {
  const token = await refreshMicrosoftToken(clientId, refreshToken, http);
  return completeMicrosoftLogin(token.accessToken, clientId, http, token.refreshToken);
}

// ---------- 오프라인(개발자/테스트 전용) 세션 ----------

/** Java 의 UUID.nameUUIDFromBytes(("OfflinePlayer:" + name)) 와 동일한 v3 UUID 를 만든다. */
export function offlineUuid(username: string): string {
  const hash = crypto.createHash('md5').update(`OfflinePlayer:${username}`, 'utf8').digest();
  hash[6] = (hash[6] & 0x0f) | 0x30; // version 3
  hash[8] = (hash[8] & 0x3f) | 0x80; // variant RFC 4122
  const hex = hash.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function validateOfflineUsername(username: string): string {
  const name = String(username ?? '').trim();
  if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) {
    throw new AuthError('오프라인 이름은 영문/숫자/밑줄 3~16자여야 합니다.', 'BAD_USERNAME');
  }
  return name;
}

/**
 * 개발자/테스트용 오프라인 세션.
 * 정품 서버(online-mode=true)에는 접속할 수 없으므로 방송인 서버가 offline 모드일 때만 사용한다.
 */
export function createOfflineSession(username: string): MinecraftSession {
  const name = validateOfflineUsername(username);
  return {
    username: name,
    uuid: offlineUuid(name),
    accessToken: '0',
    userType: 'offline',
    offline: true,
  };
}
