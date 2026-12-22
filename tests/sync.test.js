'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { validateManifest } = require('../dist/main/manifest.js');
const { syncManifest, sha256Hex, listManagedFiles, joinSafe } = require('../dist/main/sync.js');
const { mkTmp, rmDir, listFilesRecursive } = require('./helpers');

function makeManifest(files, baseUrl = 'https://cdn.test/files', extra = {}) {
  return validateManifest({
    name: 'OTTER CLUB 테스트',
    version: '1.0.0',
    minecraft: { version: '1.21.1', loader: 'fabric', loaderVersion: '0.16.10' },
    server: { host: 'mc.test.kr', port: 25565 },
    files: {
      baseUrl,
      items: files.map(([p, content]) => ({ path: p, sha256: sha256Hex(Buffer.from(content)), size: Buffer.byteLength(content) }))
    },
    ...extra
  });
}

/** URL → Buffer 맵 기반 가짜 fetcher (호출 기록 포함) */
function makeFetcher(filesByPath, baseUrl = 'https://cdn.test/files') {
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    const prefix = baseUrl.replace(/\/+$/, '') + '/';
    if (!url.startsWith(prefix)) throw new Error(`unexpected url: ${url}`);
    const rel = decodeURIComponent(url.slice(prefix.length));
    if (!(rel in filesByPath)) throw new Error(`404: ${rel}`);
    return Buffer.from(filesByPath[rel]);
  };
  fetcher.calls = calls;
  return fetcher;
}

test('첫 동기화: 모든 파일 다운로드 + SHA-256 검증 + 상태 파일 생성', async () => {
  const tmp = mkTmp();
  try {
    const content = {
      'mods/a.jar': 'mod-a-content',
      'mods/b.jar': 'mod-b-content',
      'config/c.toml': 'motd="hi"',
      'resourcepacks/pack.zip': 'PK\u0003\u0004fake',
      'shaderpacks/s.zip': 'shader-bytes'
    };
    const manifest = makeManifest(Object.entries(content));
    const fetcher = makeFetcher(content);
    const events = [];
    const res = await syncManifest({
      manifest,
      resolvedBaseUrl: 'https://cdn.test/files',
      gameDir: tmp,
      fetcher,
      onProgress: (ev) => events.push(ev)
    });

    assert.equal(res.failed.length, 0);
    assert.equal(res.downloaded.length, 5);
    assert.equal(res.skipped.length, 0);
    assert.equal(res.deleted.length, 0);
    assert.equal(fetcher.calls.length, 5);
    for (const [p, c] of Object.entries(content)) {
      assert.equal(fs.readFileSync(path.join(tmp, p), 'utf8'), c);
    }
    assert.ok(fs.existsSync(path.join(tmp, 'sync-state.json')));
    assert.equal(events[0].phase, 'start');
    assert.equal(events[events.length - 1].phase, 'done');
    assert.ok(events.some((e) => e.phase === 'download'));
  } finally {
    rmDir(tmp);
  }
});

test('두 번째 동기화: 변경 없으면 아무것도 다시 받지 않는다 (해시 캐시)', async () => {
  const tmp = mkTmp();
  try {
    const content = { 'mods/a.jar': 'mod-a', 'config/c.toml': 'cfg' };
    const manifest = makeManifest(Object.entries(content));
    await syncManifest({ manifest, resolvedBaseUrl: 'https://cdn.test/files', gameDir: tmp, fetcher: makeFetcher(content) });

    const fetcher2 = makeFetcher(content);
    const res2 = await syncManifest({ manifest, resolvedBaseUrl: 'https://cdn.test/files', gameDir: tmp, fetcher: fetcher2 });
    assert.equal(fetcher2.calls.length, 0, '최신 파일은 다시 다운로드하면 안 된다');
    assert.equal(res2.skipped.length, 2);
    assert.equal(res2.downloaded.length, 0);
  } finally {
    rmDir(tmp);
  }
});

test('매니페스트 업데이트: 변경 파일만 다운로드, 새 파일 추가, 구버전 파일 자동 삭제', async () => {
  const tmp = mkTmp();
  try {
    const v1 = {
      'mods/a.jar': 'mod-a-v1',
      'mods/b.jar': 'mod-b-v1 (구버전)',
      'config/old.toml': 'old-config',
      'config/keep.toml': 'keep-config',
      'resourcepacks/old-pack.zip': 'old-pack'
    };
    const m1 = makeManifest(Object.entries(v1));
    await syncManifest({ manifest: m1, resolvedBaseUrl: 'https://cdn.test/files', gameDir: tmp, fetcher: makeFetcher(v1) });

    // 사용자가 손으로 넣은(매니페스트에 없는) 관리 폴더 밖 파일은 건드리면 안 된다
    fs.mkdirSync(path.join(tmp, 'saves', 'world'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'saves', 'world', 'level.dat'), 'my-world');
    fs.writeFileSync(path.join(tmp, 'options.txt'), 'fov:90');

    const v2 = {
      'mods/a.jar': 'mod-a-v2-업데이트됨',
      'mods/c.jar': 'mod-c-new',
      'config/keep.toml': 'keep-config',
      'config/new.toml': 'new-config',
      'shaderpacks/new-shader.zip': 'shader-new'
    };
    const m2 = makeManifest(Object.entries(v2), 'https://cdn.test/files', { delete: ['options.txt'] });
    const fetcher2 = makeFetcher(v2);
    const res = await syncManifest({ manifest: m2, resolvedBaseUrl: 'https://cdn.test/files', gameDir: tmp, fetcher: fetcher2 });

    assert.equal(res.failed.length, 0);
    assert.deepEqual(res.downloaded.sort(), ['config/new.toml', 'mods/a.jar', 'mods/c.jar', 'shaderpacks/new-shader.zip']);
    assert.deepEqual(res.skipped, ['config/keep.toml']);
    // 구버전 삭제: mods/b.jar, config/old.toml, resourcepacks/old-pack.zip + 명시적 delete options.txt
    assert.deepEqual(res.deleted.sort(), ['config/old.toml', 'mods/b.jar', 'options.txt', 'resourcepacks/old-pack.zip']);
    assert.equal(fetcher2.calls.length, 4, '바뀐 4개만 다운로드');

    assert.equal(fs.readFileSync(path.join(tmp, 'mods', 'a.jar'), 'utf8'), 'mod-a-v2-업데이트됨');
    assert.equal(fs.readFileSync(path.join(tmp, 'mods', 'c.jar'), 'utf8'), 'mod-c-new');
    assert.ok(!fs.existsSync(path.join(tmp, 'mods', 'b.jar')));
    assert.ok(!fs.existsSync(path.join(tmp, 'config', 'old.toml')));
    assert.ok(!fs.existsSync(path.join(tmp, 'resourcepacks', 'old-pack.zip')));
    assert.ok(!fs.existsSync(path.join(tmp, 'options.txt')));
    // 빈 폴더 정리 (resourcepacks 는 비었으니 사라져야 함)
    assert.ok(!fs.existsSync(path.join(tmp, 'resourcepacks')));
    // 사용자 데이터 보존
    assert.equal(fs.readFileSync(path.join(tmp, 'saves', 'world', 'level.dat'), 'utf8'), 'my-world');
    assert.equal(fs.readFileSync(path.join(tmp, 'config', 'keep.toml'), 'utf8'), 'keep-config');
  } finally {
    rmDir(tmp);
  }
});

test('로컬 파일이 손상되면 다음 실행에서 자동 복구한다', async () => {
  const tmp = mkTmp();
  try {
    const content = { 'mods/a.jar': 'correct-content-1234' };
    const manifest = makeManifest(Object.entries(content));
    const base = { manifest, resolvedBaseUrl: 'https://cdn.test/files', gameDir: tmp };
    await syncManifest({ ...base, fetcher: makeFetcher(content) });

    // 같은 크기로 파일 내용을 몰래 바꾸고 mtime 도 원래대로 되돌려 캐시가 속도록 한다
    const file = path.join(tmp, 'mods', 'a.jar');
    const before = fs.statSync(file);
    fs.writeFileSync(file, 'CORRUPTED-CONTENT-99'); // 같은 길이 (19)
    fs.utimesSync(file, before.atime, before.mtime);

    const fetcher2 = makeFetcher(content);
    const res = await syncManifest({ ...base, fetcher: fetcher2 });
    assert.equal(res.downloaded.length, 1);
    assert.equal(fs.readFileSync(file, 'utf8'), 'correct-content-1234');

    // verifyAll(무결성 재검사) 은 캐시를 무시하고 다시 해시한다
    const fetcher3 = makeFetcher(content);
    const res3 = await syncManifest({ ...base, fetcher: fetcher3, verifyAll: true });
    assert.equal(res3.skipped.length, 1);
    assert.equal(res3.verifyAll, true);
  } finally {
    rmDir(tmp);
  }
});

test('다운로드 파일의 SHA-256 불일치 → 실패 기록, 기존 파일 유지, .part 정리', async () => {
  const tmp = mkTmp();
  try {
    const manifest = makeManifest([
      ['mods/good.jar', 'good-content'],
      ['mods/bad.jar', 'expected-content']
    ]);
    const fetcher = makeFetcher({
      'mods/good.jar': 'good-content',
      'mods/bad.jar': 'TAMPERED-CONTENT' // 크기는 같지만 해시가 다름 (16 bytes)
    });
    const res = await syncManifest({ manifest, resolvedBaseUrl: 'https://cdn.test/files', gameDir: tmp, fetcher, retries: 1 });

    assert.equal(res.downloaded.length, 1);
    assert.equal(res.failed.length, 1);
    assert.equal(res.failed[0].path, 'mods/bad.jar');
    assert.match(res.failed[0].error, /SHA-256/);
    assert.ok(fs.existsSync(path.join(tmp, 'mods', 'good.jar')));
    assert.ok(!fs.existsSync(path.join(tmp, 'mods', 'bad.jar')));
    assert.ok(!fs.existsSync(path.join(tmp, 'mods', 'bad.jar.part')));
  } finally {
    rmDir(tmp);
  }
});

test('재시도(retries): 첫 요청 실패 후 두 번째에 성공하면 다운로드 완료', async () => {
  const tmp = mkTmp();
  try {
    const manifest = makeManifest([['mods/a.jar', 'ok-data']]);
    let attempts = 0;
    const fetcher = async () => {
      attempts++;
      if (attempts === 1) throw new Error('network hiccup');
      return Buffer.from('ok-data');
    };
    const res = await syncManifest({ manifest, resolvedBaseUrl: 'https://cdn.test/files', gameDir: tmp, fetcher, retries: 2 });
    assert.equal(attempts, 2);
    assert.equal(res.downloaded.length, 1);
    assert.equal(res.failed.length, 0);
  } finally {
    rmDir(tmp);
  }
});

test('joinSafe / listManagedFiles: 경로 탈출 차단', async () => {
  const tmp = mkTmp();
  try {
    assert.equal(joinSafe(tmp, 'mods/a.jar'), path.join(tmp, 'mods', 'a.jar'));
    assert.throws(() => joinSafe(tmp, '../outside.jar'));
    assert.throws(() => joinSafe(tmp, '/etc/passwd'));
    fs.mkdirSync(path.join(tmp, 'mods', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'mods', 'sub', 'x.jar'), 'x');
    fs.writeFileSync(path.join(tmp, 'other.txt'), 'o');
    const files = await listManagedFiles(tmp, ['mods', 'config']);
    assert.deepEqual(files, ['mods/sub/x.jar']);
  } finally {
    rmDir(tmp);
  }
});
