'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  normalizePath,
  validateManifest,
  ManifestError,
  resolveBaseUrl,
  resolveFileUrl,
  findStalePaths,
  summarizeManifest,
  isManagedPath,
  slugify,
  DEFAULT_MANAGED_DIRS
} = require('../dist/main/manifest.js');

const ROOT = path.resolve(__dirname, '..');

function rawManifest(overrides = {}) {
  return Object.assign(
    {
      name: 'OTTER CLUB',
      minecraft: { version: '1.21.1', loader: 'fabric', loaderVersion: '0.16.10' },
      server: { host: 'mc.otterclub.kr', port: 25565, name: '시참 서버' },
      files: {
        baseUrl: 'files',
        items: [{ path: 'mods/a.jar', sha256: 'a'.repeat(64), size: 10 }]
      },
      news: [{ title: '공지', body: '내용', date: '2026-12-22', pinned: false }]
    },
    overrides
  );
}

test('normalizePath: 안전한 경로만 허용', () => {
  assert.equal(normalizePath('mods\\a.jar'), 'mods/a.jar');
  assert.equal(normalizePath('./config//server.toml'), 'config/server.toml');
  assert.equal(normalizePath(' resourcepacks/pack.zip '), 'resourcepacks/pack.zip');
  for (const bad of ['', '../evil.jar', 'mods/../../evil.jar', '/etc/passwd', 'C:\\Windows\\system.ini', 'mods/./a.jar', 'mods/a.jar/', 'mods/\0a.jar']) {
    assert.throws(() => normalizePath(bad), ManifestError, `should reject: ${JSON.stringify(bad)}`);
  }
});

test('validateManifest: 기본값 채우기와 정렬', () => {
  const m = validateManifest(rawManifest());
  assert.equal(m.schemaVersion, 1);
  assert.equal(m.id, 'otter-club');
  assert.deepEqual(m.managedDirs, DEFAULT_MANAGED_DIRS);
  assert.deepEqual(m.delete, []);
  assert.equal(m.files.items[0].category, 'mod');
  assert.deepEqual(m.files.items[0].url, undefined);
});

test('validateManifest: 잘못된 형식은 ManifestError', () => {
  assert.throws(() => validateManifest(null), ManifestError);
  assert.throws(() => validateManifest([]), ManifestError);
  assert.throws(() => validateManifest(rawManifest({ name: '' })), /name/);
  assert.throws(() => validateManifest(rawManifest({ minecraft: { version: '1.21.1', loader: 'quilt', loaderVersion: '1' } })), /지원하지 않는 로더/);
  assert.throws(() => validateManifest(rawManifest({ minecraft: { version: '1.21.1', loader: 'fabric' } })), /loaderVersion/);
  assert.throws(() => validateManifest(rawManifest({ server: { host: 'x', port: 99999 } })), /port/);
  assert.throws(() => validateManifest(rawManifest({ files: { baseUrl: 'files', items: [{ path: 'mods/a.jar', sha256: 'zz'.repeat(32), size: 1 }] } })), /sha256/);
  assert.throws(
    () => validateManifest(rawManifest({ files: { baseUrl: 'files', items: [{ path: 'mods/a.jar', sha256: 'a'.repeat(64), size: 1 }, { path: 'mods/A.jar', sha256: 'b'.repeat(64), size: 1 }] } })),
    /중복 경로/
  );
  assert.throws(() => validateManifest(rawManifest({ files: { baseUrl: 'files', items: [{ path: '../x.jar', sha256: 'a'.repeat(64), size: 1 }] } })), ManifestError);
  // vanilla 는 loaderVersion 없이 가능
  const vanilla = validateManifest(rawManifest({ minecraft: { version: '1.21.1', loader: 'vanilla' } }));
  assert.equal(vanilla.minecraft.loader, 'vanilla');
});

test('news: pinned 우선 + 날짜 내림차순', () => {
  const m = validateManifest(
    rawManifest({
      news: [
        { title: '오래된 공지', date: '2026-12-01' },
        { title: '고정 공지', date: '2026-11-01', pinned: true, body: '중요' },
        { title: '최신 공지', date: '2026-12-20', tag: '업데이트' }
      ]
    })
  );
  assert.deepEqual(m.news.map((n) => n.title), ['고정 공지', '최신 공지', '오래된 공지']);
  assert.equal(m.news[0].pinned, true);
});

test('resolveBaseUrl / resolveFileUrl: 상대·절대·인코딩', () => {
  const base = 'https://user.github.io/repo/dist-modpack/manifest.json';
  assert.equal(resolveBaseUrl(base, 'files'), 'https://user.github.io/repo/dist-modpack/files');
  assert.equal(resolveBaseUrl(base, './files/'), 'https://user.github.io/repo/dist-modpack/files');
  assert.equal(resolveBaseUrl(base, 'https://cdn.example.com/pack/files/'), 'https://cdn.example.com/pack/files');

  const resolved = resolveBaseUrl(base, 'files');
  assert.equal(resolveFileUrl({ path: 'mods/a b.jar' }, resolved), 'https://user.github.io/repo/dist-modpack/files/mods/a%20b.jar');
  assert.equal(
    resolveFileUrl({ path: 'mods/a.jar', url: 'https://cdn.example.com/x/a.jar' }, resolved),
    'https://cdn.example.com/x/a.jar'
  );
  // GitHub raw 주소
  const rawBase = 'https://raw.githubusercontent.com/me/pack/main/dist-modpack/manifest.json';
  assert.equal(resolveBaseUrl(rawBase, 'files'), 'https://raw.githubusercontent.com/me/pack/main/dist-modpack/files');
});

test('findStalePaths / isManagedPath: 구버전 파일 삭제 대상 계산', () => {
  const m = validateManifest(
    rawManifest({
      files: {
        baseUrl: 'files',
        items: [
          { path: 'mods/keep.jar', sha256: 'a'.repeat(64), size: 1 },
          { path: 'config/new.toml', sha256: 'b'.repeat(64), size: 1 }
        ]
      },
      delete: ['options.txt']
    })
  );
  assert.equal(isManagedPath('mods/keep.jar', m.managedDirs), true);
  assert.equal(isManagedPath('saves/world/level.dat', m.managedDirs), false);

  const local = ['mods/keep.jar', 'mods/old-1.5.jar', 'mods/sub/nested-old.jar', 'config/new.toml', 'config/old.json', 'saves/world/level.dat', 'options.txt'];
  const stale = findStalePaths(m, local);
  assert.deepEqual(stale, ['config/old.json', 'mods/old-1.5.jar', 'mods/sub/nested-old.jar', 'options.txt']);
  // 매니페스트에 있는 파일은 delete 목록에 있어도 삭제하지 않는다
  const m2 = validateManifest(rawManifest({ delete: ['mods/a.jar'] }));
  assert.deepEqual(findStalePaths(m2, ['mods/a.jar']), []);
});

test('summarizeManifest / slugify', () => {
  const m = validateManifest(
    rawManifest({
      files: {
        baseUrl: 'files',
        items: [
          { path: 'mods/a.jar', sha256: 'a'.repeat(64), size: 100 },
          { path: 'mods/b.jar', sha256: 'b'.repeat(64), size: 200 },
          { path: 'config/c.json', sha256: 'c'.repeat(64), size: 50 }
        ]
      }
    })
  );
  const s = summarizeManifest(m);
  assert.equal(s.fileCount, 3);
  assert.equal(s.totalBytes, 350);
  assert.equal(s.modCount, 2);
  assert.deepEqual(s.byCategory, { mod: 2, config: 1 });
  assert.equal(slugify('OTTER CLUB 코블몬!'), 'otter-club-코블몬');
  assert.equal(slugify('   '), 'otter-club-pack');
});

test('샘플 매니페스트 파일이 실제로 존재하고 유효하다', () => {
  for (const f of ['manifest.json', 'manifest.neoforge.json']) {
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'sample-modpack', f), 'utf8'));
    assert.doesNotThrow(() => validateManifest(raw));
  }
});
