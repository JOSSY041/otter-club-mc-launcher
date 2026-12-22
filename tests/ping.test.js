'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

const {
  encodeVarInt,
  decodeVarInt,
  encodeString,
  packet,
  buildHandshakePacket,
  buildStatusRequestPacket,
  flattenMotd,
  pingServer
} = require('../dist/main/ping.js');

/** SLP 프로토콜을 흉내내는 로컬 모의 서버 */
function startMockSlp(responseJson, opts = {}) {
  return new Promise((resolve) => {
    const sockets = new Set();
    const received = [];
    const server = net.createServer((socket) => {
      sockets.add(socket);
      socket.on('close', () => sockets.delete(socket));
      let buf = Buffer.alloc(0);
      let replied = false;
      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        if (replied) return;
        const len = decodeVarInt(buf, 0);
        if (!len || buf.length < len.size + len.value) return;
        const after = len.size + len.value;
        const len2 = decodeVarInt(buf, after);
        if (!len2 || buf.length < after + len2.size + len2.value) return;
        replied = true;
        received.push(buf);
        if (opts.noResponse) return; // 타임아웃 테스트
        setTimeout(() => {
          if (opts.garbage) {
            socket.write(Buffer.from([0x05, 0x00, 0x03, 0x7b, 0x7d, 0x7d]));
            return;
          }
          const json = JSON.stringify(responseJson);
          socket.write(packet(0x00, encodeString(json)));
        }, opts.delayMs || 0);
      });
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        port: server.address().port,
        received,
        close: () => new Promise((r) => { for (const s of sockets) s.destroy(); server.close(() => r()); })
      });
    });
  });
}

test('VarInt 인코딩/디코딩 왕복', () => {
  for (const v of [0, 1, 127, 128, 255, 25565, 2097151, 2147483647]) {
    const enc = encodeVarInt(v);
    const dec = decodeVarInt(enc, 0);
    assert.equal(dec.value, v);
    assert.equal(dec.size, enc.length);
  }
  assert.equal(decodeVarInt(Buffer.from([0x80]), 0), null, '잘린 VarInt → null');
  assert.equal(decodeVarInt(Buffer.from([0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), 0), null, '너무 긴 VarInt → null');
});

test('패킷 구조: handshake + status request', () => {
  const hs = buildHandshakePacket('mc.otterclub.kr', 25565, 767, 1);
  const len = decodeVarInt(hs, 0);
  assert.equal(len.size + len.value, hs.length, '프레임 길이와 실제 길이가 일치');
  const body = hs.subarray(len.size);
  const pid = decodeVarInt(body, 0);
  assert.equal(pid.value, 0);
  const proto = decodeVarInt(body, pid.size);
  assert.equal(proto.value, 767);
  const hostLen = decodeVarInt(body, pid.size + proto.size);
  const hostStart = pid.size + proto.size + hostLen.size;
  assert.equal(body.subarray(hostStart, hostStart + hostLen.value).toString('utf8'), 'mc.otterclub.kr');
  const portOff = hostStart + hostLen.value;
  assert.equal(body.readUInt16BE(portOff), 25565);
  assert.equal(body[portOff + 2], 1); // next state = status

  const req = buildStatusRequestPacket();
  assert.deepEqual(Array.from(req), [0x01, 0x00]);
});

test('flattenMotd: 문자열/컴포넌트/중첩 extra + 색상코드 제거', () => {
  assert.equal(flattenMotd('§d🦦 수달 서버 §7- 시참'), '🦦 수달 서버 - 시참');
  assert.equal(flattenMotd({ text: '§aHello', extra: [{ text: ' §bWorld' }, { text: '!', extra: [{ text: ' §r(OTTER)' }] }] }), 'Hello World! (OTTER)');
  assert.equal(flattenMotd(null), '');
  assert.equal(flattenMotd(42), '42');
});

test('pingServer: 온라인 서버 응답 파싱 (인원·MOTD·버전·샘플)', async () => {
  const mock = await startMockSlp({
    version: { name: 'Fabric 1.21.1', protocol: 767 },
    players: { max: 30, online: 12, sample: [{ name: 'OtterFan_KR', id: '1' }, { name: 'Sudal_Lover', id: '2' }] },
    description: { text: '§d🦦 수달과 함께하는 시참 서버', extra: [{ text: ' §7— 매일 밤 10시 오픈!' }] },
    favicon: 'data:image/png;base64,AAAA'
  });
  try {
    const res = await pingServer({ host: '127.0.0.1', port: mock.port, timeoutMs: 2000 });
    assert.equal(res.online, true);
    assert.equal(res.versionName, 'Fabric 1.21.1');
    assert.equal(res.protocol, 767);
    assert.equal(res.playersOnline, 12);
    assert.equal(res.playersMax, 30);
    assert.deepEqual(res.playerSample, ['OtterFan_KR', 'Sudal_Lover']);
    assert.equal(res.motd, '🦦 수달과 함께하는 시참 서버 — 매일 밤 10시 오픈!');
    assert.equal(res.favicon, 'data:image/png;base64,AAAA');
    assert.ok(res.latencyMs >= 0 && res.latencyMs < 2000);
    assert.ok(mock.received.length >= 1, '서버가 클라이언트 패킷을 받음');
  } finally {
    await mock.close();
  }
});

test('pingServer: MOTD 가 문자열이어도 파싱', async () => {
  const mock = await startMockSlp({
    version: { name: '1.20.4', protocol: 765 },
    players: { max: 10, online: 0 },
    description: '§6OTTER CLUB §f시참 서버'
  });
  try {
    const res = await pingServer({ host: '127.0.0.1', port: mock.port, timeoutMs: 2000 });
    assert.equal(res.online, true);
    assert.equal(res.motd, 'OTTER CLUB 시참 서버');
    assert.equal(res.playersOnline, 0);
    assert.equal(res.playersMax, 10);
    assert.deepEqual(res.playerSample, undefined);
  } finally {
    await mock.close();
  }
});

test('pingServer: 응답 없는 서버 → 타임아웃 online:false', async () => {
  const mock = await startMockSlp({}, { noResponse: true });
  try {
    const started = Date.now();
    const res = await pingServer({ host: '127.0.0.1', port: mock.port, timeoutMs: 300 });
    assert.equal(res.online, false);
    assert.match(res.error, /시간 초과/);
    assert.ok(Date.now() - started < 1500);
  } finally {
    await mock.close();
  }
});

test('pingServer: 닫힌 포트 → 연결 오류 online:false', async () => {
  const mock = await startMockSlp({});
  const port = mock.port;
  await mock.close();
  const res = await pingServer({ host: '127.0.0.1', port, timeoutMs: 1500 });
  assert.equal(res.online, false);
  assert.ok(typeof res.error === 'string' && res.error.length > 0);
});

test('pingServer: 깨진 응답 → online:false (크래시 없음)', async () => {
  const mock = await startMockSlp({}, { garbage: true });
  try {
    const res = await pingServer({ host: '127.0.0.1', port: mock.port, timeoutMs: 1500 });
    assert.equal(res.online, false);
    assert.ok(res.error);
  } finally {
    await mock.close();
  }
});
