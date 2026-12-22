'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const MB = require('../admin-tool/manifest-builder.js');
const { validateManifest } = require('../dist/main/manifest.js');
const { mkTmp, rmDir, readZipEntries, nodeSha256 } = require('./helpers');

const ROOT = path.resolve(__dirname, '..');

test('SHA-256: 순수 JS 폴백이 Node crypto 와 동일한 해시를 낸다', async () => {
  const samples = [
    Buffer.from(''),
    Buffer.from('abc'),
    Buffer.from('OTTER CLUB 🦦 시참 서버'),
    Buffer.alloc(55, 0x61),
    Buffer.alloc(56, 0x62),
    Buffer.alloc(63, 0x63),
    Buffer.alloc(64, 0x64),
    Buffer.alloc(1000, 0x65),
    Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 37 + 11) & 0xff))
  ];
  for (const buf of samples) {
    const expected = nodeSha256(buf);
    assert.equal(MB.sha256BytesFallback(buf), expected, `fallback mismatch for len ${buf.length}`);
    assert.equal(await MB.sha256Hex(buf), expected, `subtle/async mismatch for len ${buf.length}`);
  }
});

test('buildFromData: 폴더명 접두사 제거, managedDirs 필터, 정크 무시, 카테고리 정렬', async () => {
  const entries = [
    { path: 'my-pack/mods/b.jar', data: Buffer.from('mod-b') },
    { path: 'my-pack/mods/a.jar', data: Buffer.from('mod-a') },
    { path: 'my-pack/config/settings.json', data: Buffer.from('{"x":1}') },
    { path: 'my-pack/resourcepacks/pack.zip', data: Buffer.from('rp') },
    { path: 'my-pack/shaderpacks/shader.zip', data: Buffer.from('sh') },
    { path: 'my-pack/mods/.DS_Store', data: Buffer.from('junk') },
    { path: 'my-pack/screenshots/shot.png', data: Buffer.from('not-managed') },
    { path: 'my-pack/mods/leftover.jar.part', data: Buffer.from('partial') }
  ];
  const { manifest, files } = await MB.buildFromData(entries, {
    name: 'OTTER CLUB 테스트',
    mcVersion: '1.21.1',
    loader: 'fabric',
    loaderVersion: '0.16.10',
    serverHost: 'mc.otterclub.kr',
    serverPort: 25565,
    notice: '공지 테스트'
  });

  assert.equal(files.length, 5);
  assert.deepEqual(files.map((f) => f.path), [
    'mods/a.jar',
    'mods/b.jar',
    'config/settings.json',
    'resourcepacks/pack.zip',
    'shaderpacks/shader.zip'
  ]);
  assert.equal(typeof manifest.updatedAt, 'string');
  assert.equal(manifest.minecraft.loader, 'fabric');
  assert.equal(manifest.minecraft.loaderVersion, '0.16.10');
  assert.equal(manifest.server.port, 25565);
  assert.equal(manifest.files.baseUrl, 'files');
  assert.equal(manifest.files.items[0].sha256, nodeSha256(Buffer.from('mod-a')));
  assert.equal(manifest.files.items[0].size, 5);
  assert.equal(manifest.files.items[0].category, 'mod');

  // 런처가 실제로 쓰는 validateManifest 를 통과해야 한다 (교차 검증)
  const normalized = validateManifest(manifest);
  assert.equal(normalized.files.items.length, 5);
  assert.equal(normalized.minecraft.version, '1.21.1');
});

test('buildManifest: 잘못된 입력은 명확한 오류를 낸다', () => {
  assert.throws(() => MB.buildManifest({ mcVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.16.10', serverHost: 'a' }, [{ path: 'mods/../../evil.jar', sha256: 'a'.repeat(64), size: 1 }]), /안전하지 않은|절대/);
  assert.throws(() => MB.buildManifest({ mcVersion: '', loader: 'fabric', loaderVersion: '1', serverHost: 'a' }, []), /마인크래프트/);
  assert.throws(() => MB.buildManifest({ mcVersion: '1.21.1', loader: 'fabric', loaderVersion: '0.16.10', serverHost: '' }, []), /서버 주소/);
  assert.throws(() => MB.buildManifest({ mcVersion: '1.21.1', loader: 'fabric', serverHost: 'a' }, []), /로더 버전/);
  assert.throws(() => MB.buildManifest({ mcVersion: '1.21.1', loader: 'liteloader', loaderVersion: '1', serverHost: 'a' }, []), /지원하지 않는 로더/);
  assert.throws(() => MB.buildManifest({ mcVersion: '1.21.1', loader: 'vanilla', serverHost: 'a', serverPort: 70000 }, []), /포트/);
});

test('makeZip: store 방식 ZIP 구조·CRC·UTF-8 파일명이 유효하다', () => {
  const files = [
    { path: 'dist-modpack/manifest.json', data: new TextEncoder().encode('{"name":"테스트"}') },
    { path: 'dist-modpack/files/mods/모드.jar', data: new TextEncoder().encode('binary-content-123') },
    { path: 'dist-modpack/files/config/a.json', data: new Uint8Array([1, 2, 3, 4, 5]) }
  ];
  const zip = MB.makeZip(files, { date: new Date('2026-12-23T00:00:00Z') });
  assert.equal(zip[0], 0x50);
  assert.equal(zip[1], 0x4b);
  const parsed = readZipEntries(Buffer.from(zip));
  assert.equal(parsed.length, 3);
  const names = parsed.map((e) => e.name);
  assert.deepEqual(names, files.map((f) => f.path));
  for (let i = 0; i < parsed.length; i++) {
    assert.equal(parsed[i].method, 0);
    assert.ok((parsed[i].flags & 0x0800) !== 0, 'UTF-8 flag set');
    assert.equal(parsed[i].crc, MB.crc32(files[i].data));
    assert.equal(parsed[i].usize, files[i].data.length);
    assert.deepEqual(Buffer.from(parsed[i].data), Buffer.from(files[i].data));
  }
});

test('CLI: 폴더 → dist-modpack/manifest.json + files + zip 를 끝까지 만든다', () => {
  const tmp = mkTmp();
  try {
    const src = path.join(tmp, 'my-pack');
    fs.mkdirSync(path.join(src, 'mods'), { recursive: true });
    fs.mkdirSync(path.join(src, 'config'), { recursive: true });
    fs.mkdirSync(path.join(src, 'resourcepacks'), { recursive: true });
    fs.mkdirSync(path.join(src, 'screenshots'), { recursive: true });
    fs.writeFileSync(path.join(src, 'mods', 'cobblemon.jar'), Buffer.from('fake jar bytes '.repeat(50)));
    fs.writeFileSync(path.join(src, 'mods', '.DS_Store'), 'junk');
    fs.writeFileSync(path.join(src, 'config', 'server.toml'), 'motd="OTTER CLUB"');
    fs.writeFileSync(path.join(src, 'resourcepacks', 'otterpack.zip'), Buffer.from([0x50, 0x4b, 3, 4, 9, 9]));
    fs.writeFileSync(path.join(src, 'screenshots', 'ignored.png'), 'nope');

    const out = path.join(tmp, 'dist-modpack');
    const zipPath = path.join(tmp, 'dist-modpack.zip');
    const stdout = execFileSync(
      process.execPath,
      [
        path.join(ROOT, 'admin-tool', 'cli.js'),
        '--src', src,
        '--out', out,
        '--zip', zipPath,
        '--name', 'OTTER CLUB 테스트팩',
        '--mc', '1.21.1',
        '--loader', 'fabric',
        '--loader-version', '0.16.10',
        '--host', 'mc.otterclub.kr',
        '--port', '25565',
        '--notice', 'CLI 테스트 공지'
      ],
      { encoding: 'utf8' }
    );
    assert.match(stdout, /manifest\.json 생성/);
    assert.match(stdout, /ZIP 생성/);

    const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
    const validated = validateManifest(manifest);
    assert.equal(validated.name, 'OTTER CLUB 테스트팩');
    assert.equal(validated.files.items.length, 3);
    assert.equal(validated.notice, 'CLI 테스트 공지');
    const modItem = validated.files.items.find((f) => f.path === 'mods/cobblemon.jar');
    assert.ok(modItem);
    assert.equal(modItem.sha256, nodeSha256(fs.readFileSync(path.join(src, 'mods', 'cobblemon.jar'))));
    assert.equal(modItem.size, fs.statSync(path.join(src, 'mods', 'cobblemon.jar')).size);
    assert.ok(fs.existsSync(path.join(out, 'files', 'mods', 'cobblemon.jar')));
    assert.ok(fs.existsSync(path.join(out, 'README-UPLOAD.md')));
    assert.ok(!fs.existsSync(path.join(out, 'files', 'screenshots')));

    const zipEntries = readZipEntries(fs.readFileSync(zipPath));
    const zipNames = zipEntries.map((e) => e.name).sort();
    assert.deepEqual(zipNames, [
      'dist-modpack/files/config/server.toml',
      'dist-modpack/files/mods/cobblemon.jar',
      'dist-modpack/files/resourcepacks/otterpack.zip',
      'dist-modpack/manifest.json'
    ]);
    const zipManifest = JSON.parse(zipEntries.find((e) => e.name === 'dist-modpack/manifest.json').data.toString('utf8'));
    assert.equal(zipManifest.files.items.length, 3);
  } finally {
    rmDir(tmp);
  }
});

test('샘플 매니페스트 2종이 validateManifest 를 통과한다', () => {
  for (const file of ['manifest.json', 'manifest.neoforge.json']) {
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'sample-modpack', file), 'utf8'));
    const m = validateManifest(raw);
    assert.equal(m.schemaVersion, 1);
    assert.ok(m.files.items.length >= 7);
    assert.ok(m.server.host.length > 0);
  }
  const neo = validateManifest(JSON.parse(fs.readFileSync(path.join(ROOT, 'sample-modpack', 'manifest.neoforge.json'), 'utf8')));
  assert.equal(neo.minecraft.loader, 'neoforge');
  assert.equal(neo.minecraft.loaderVersion, '21.1.77');
  assert.equal(neo.server.port, 25566);
});
