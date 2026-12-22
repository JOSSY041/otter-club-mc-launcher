'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function mkTmp(prefix = 'otter-launcher-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

function listFilesRecursive(dir, rel = '') {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    const r = rel ? `${rel}/${ent.name}` : ent.name;
    if (ent.isDirectory()) out.push(...listFilesRecursive(dir, r));
    else if (ent.isFile()) out.push(r);
  }
  return out.sort();
}

/** 아주 단순한 ZIP 리더 (store 방식 전용) — 테스트 검증용 */
function readZipEntries(buffer) {
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('ZIP EOCD 레코드를 찾을 수 없습니다.');
  const count = buffer.readUInt16LE(eocd + 10);
  let cdOff = buffer.readUInt32LE(eocd + 16);
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(cdOff) !== 0x02014b50) throw new Error('ZIP 중앙 디렉터리 시그니처 오류');
    const flags = buffer.readUInt16LE(cdOff + 8);
    const method = buffer.readUInt16LE(cdOff + 10);
    const crc = buffer.readUInt32LE(cdOff + 16);
    const csize = buffer.readUInt32LE(cdOff + 20);
    const usize = buffer.readUInt32LE(cdOff + 24);
    const nameLen = buffer.readUInt16LE(cdOff + 28);
    const extraLen = buffer.readUInt16LE(cdOff + 30);
    const commentLen = buffer.readUInt16LE(cdOff + 32);
    const localOff = buffer.readUInt32LE(cdOff + 42);
    const name = buffer.subarray(cdOff + 46, cdOff + 46 + nameLen).toString('utf8');
    if (buffer.readUInt32LE(localOff) !== 0x04034b50) throw new Error('ZIP 로컬 헤더 시그니처 오류');
    const lNameLen = buffer.readUInt16LE(localOff + 26);
    const lExtraLen = buffer.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const data = buffer.subarray(dataStart, dataStart + csize);
    entries.push({ name, flags, method, crc, csize, usize, data });
    cdOff += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Cloudflare/Node crypto 로 만든 진짜 SHA-256 (교차 검증용) */
function nodeSha256(data) {
  return require('node:crypto').createHash('sha256').update(data).digest('hex');
}

module.exports = { mkTmp, rmDir, listFilesRecursive, readZipEntries, nodeSha256 };
