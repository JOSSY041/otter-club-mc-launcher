/**
 * ping.ts — Minecraft Server List Ping (SLP) 클라이언트
 * TCP 소켓으로 handshake(상태 조회) → status request → JSON 응답을 읽는다.
 * Electron 의존 없음 (단위 테스트에서 로컬 모의 서버로 검증)
 */

import * as net from 'node:net';

export interface PingResult {
  online: boolean;
  host: string;
  port: number;
  latencyMs: number;
  versionName?: string;
  protocol?: number;
  playersOnline?: number;
  playersMax?: number;
  playerSample?: string[];
  /** 색상 코드(§)가 제거된 MOTD */
  motd?: string;
  /** 원본 description (채팅 컴포넌트 또는 문자열) */
  motdRaw?: unknown;
  favicon?: string;
  error?: string;
}

export interface PingOptions {
  host: string;
  port?: number;
  timeoutMs?: number;
  protocolVersion?: number;
}

export function encodeVarInt(value: number): Buffer {
  const bytes: number[] = [];
  let v = value >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    bytes.push(b);
  } while (v !== 0);
  return Buffer.from(bytes);
}

export function decodeVarInt(buf: Buffer, offset = 0): { value: number; size: number } | null {
  let value = 0;
  let shift = 0;
  let i = offset;
  while (i < buf.length) {
    const b = buf[i];
    value |= (b & 0x7f) << shift;
    i++;
    if ((b & 0x80) === 0) {
      return { value: value >>> 0, size: i - offset };
    }
    shift += 7;
    if (shift > 35) return null;
  }
  return null;
}

export function encodeString(str: string): Buffer {
  const data = Buffer.from(str, 'utf8');
  return Buffer.concat([encodeVarInt(data.length), data]);
}

export function packet(packetId: number, payload: Buffer): Buffer {
  const body = Buffer.concat([encodeVarInt(packetId), payload]);
  return Buffer.concat([encodeVarInt(body.length), body]);
}

export function buildHandshakePacket(host: string, port: number, protocolVersion = 767, nextState = 1): Buffer {
  const portBuf = Buffer.alloc(2);
  portBuf.writeUInt16BE(port & 0xffff, 0);
  const payload = Buffer.concat([
    encodeVarInt(protocolVersion),
    encodeString(host),
    portBuf,
    encodeVarInt(nextState),
  ]);
  return packet(0x00, payload);
}

export function buildStatusRequestPacket(): Buffer {
  return packet(0x00, Buffer.alloc(0));
}

/** 채팅 컴포넌트({text, extra}) 또는 문자열을 색상코드 없는 평문으로 만든다. */
export function flattenMotd(desc: unknown, depth = 0): string {
  if (desc === null || desc === undefined) return '';
  if (typeof desc === 'string') return stripLegacyCodes(desc);
  if (typeof desc === 'number' || typeof desc === 'boolean') return String(desc);
  if (typeof desc !== 'object' || depth > 20) return '';
  const obj = desc as Record<string, any>;
  let out = '';
  if (typeof obj.text === 'string') out += obj.text;
  else if (typeof obj.translate === 'string' && obj.translate.includes('%s')) out += obj.translate;
  if (Array.isArray(obj.extra)) {
    for (const e of obj.extra) out += flattenMotd(e, depth + 1);
  }
  return stripLegacyCodes(out);
}

export function stripLegacyCodes(text: string): string {
  // §x, §l, §r 등 포맷 코드 제거
  return text.replace(/§[0-9a-fk-or]/gi, '');
}

/**
 * 서버 목록 핑을 보내고 결과를 돌려준다. 실패/타임아웃 시 online:false 와 error 를 반환한다.
 */
export function pingServer(options: PingOptions): Promise<PingResult> {
  const host = String(options.host ?? '').trim();
  const port = options.port && options.port > 0 ? options.port : 25565;
  const timeoutMs = options.timeoutMs ?? 4000;
  const protocolVersion = options.protocolVersion ?? 767;
  const started = Date.now();

  return new Promise((resolve) => {
    if (!host) {
      resolve({ online: false, host, port, latencyMs: 0, error: '서버 주소가 비어 있습니다.' });
      return;
    }
    let settled = false;
    let buffer = Buffer.alloc(0);
    const socket = new net.Socket();
    const finish = (result: PingResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({ online: false, host, port, latencyMs: Date.now() - started, error: `응답 시간 초과 (${timeoutMs}ms)` });
    }, timeoutMs);

    socket.on('connect', () => {
      socket.write(Buffer.concat([buildHandshakePacket(host, port, protocolVersion, 1), buildStatusRequestPacket()]));
    });

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const len = decodeVarInt(buffer, 0);
      if (!len) return;
      if (buffer.length < len.size + len.value) return; // 아직 덜 받음
      const body = buffer.subarray(len.size, len.size + len.value);
      const packetId = decodeVarInt(body, 0);
      if (!packetId || packetId.value !== 0x00) {
        finish({ online: false, host, port, latencyMs: Date.now() - started, error: '예상과 다른 패킷 응답' });
        return;
      }
      const strLen = decodeVarInt(body, packetId.size);
      if (!strLen) {
        finish({ online: false, host, port, latencyMs: Date.now() - started, error: '응답 문자열 길이 파싱 실패' });
        return;
      }
      const jsonBuf = body.subarray(packetId.size + strLen.size, packetId.size + strLen.size + strLen.value);
      let data: any;
      try {
        data = JSON.parse(jsonBuf.toString('utf8'));
      } catch (err) {
        finish({
          online: false,
          host,
          port,
          latencyMs: Date.now() - started,
          error: `응답 JSON 파싱 실패: ${err instanceof Error ? err.message : String(err)}`,
        });
        return;
      }
      const sample = Array.isArray(data?.players?.sample)
        ? data.players.sample.map((p: any) => String(p?.name ?? '')).filter(Boolean)
        : undefined;
      finish({
        online: true,
        host,
        port,
        latencyMs: Date.now() - started,
        versionName: typeof data?.version?.name === 'string' ? data.version.name : undefined,
        protocol: typeof data?.version?.protocol === 'number' ? data.version.protocol : undefined,
        playersOnline: typeof data?.players?.online === 'number' ? data.players.online : 0,
        playersMax: typeof data?.players?.max === 'number' ? data.players.max : 0,
        playerSample: sample,
        motd: flattenMotd(data?.description),
        motdRaw: data?.description,
        favicon: typeof data?.favicon === 'string' ? data.favicon : undefined,
      });
    });

    socket.on('error', (err) => {
      finish({ online: false, host, port, latencyMs: Date.now() - started, error: err.message || String(err) });
    });

    socket.on('close', () => {
      if (!settled) {
        finish({ online: false, host, port, latencyMs: Date.now() - started, error: '연결이 응답 없이 종료되었습니다.' });
      }
    });

    socket.connect(port, host);
  });
}
