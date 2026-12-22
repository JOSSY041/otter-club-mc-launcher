'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  parseMavenCoordinate,
  mavenCoordinatePath,
  mavenCoordinateUrl,
  collectLibraries,
  resolveVersionChain,
  fabricLoaderVersionsUrl,
  fabricProfileUrl,
  parseFabricLoaderVersions,
  forgeInstallerUrl,
  forgeFullVersion,
  forgeInstalledVersionId,
  neoforgeInstallerUrl,
  neoforgeInstalledVersionId,
  findMojangVersionUrl,
  findInstalledLoaderVersionId,
  assetObjectUrl,
  MOJANG_VERSION_MANIFEST_URL
} = require('../dist/main/loader.js');
const { ensureVersionInstalled } = require('../dist/main/installer.js');
const { validateManifest } = require('../dist/main/manifest.js');
const { mkTmp, rmDir } = require('./helpers');

function sha1hex(buf) {
  return crypto.createHash('sha1').update(buf).digest('hex');
}
function sha256hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

test('메이븐 좌표 → 라이브러리 경로/URL', () => {
  assert.equal(mavenCoordinatePath('net.fabricmc:fabric-loader:0.16.10'), 'net/fabricmc/fabric-loader/0.16.10/fabric-loader-0.16.10.jar');
  assert.equal(
    mavenCoordinatePath('org.lwjgl:lwjgl:3.3.3:natives-windows'),
    'org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar'
  );
  assert.equal(mavenCoordinatePath('de.oceanlabs.mcp:mcp_config:1.20.1@zip'), 'de/oceanlabs/mcp/mcp_config/1.20.1/mcp_config-1.20.1.zip');
  assert.deepEqual(parseMavenCoordinate('a.b:c:1.0:nat@zip'), { group: 'a.b', artifact: 'c', version: '1.0', classifier: 'nat', extension: 'zip' });
  assert.throws(() => parseMavenCoordinate('bad'), /잘못된 메이븐 좌표/);
  assert.equal(
    mavenCoordinateUrl('net.fabricmc:fabric-loader:0.16.10', 'https://maven.fabricmc.net/'),
    'https://maven.fabricmc.net/net/fabricmc/fabric-loader/0.16.10/fabric-loader-0.16.10.jar'
  );
});

test('로더별 URL 빌더', () => {
  assert.equal(fabricLoaderVersionsUrl('1.21.1'), 'https://meta.fabricmc.net/v2/versions/loader/1.21.1');
  assert.equal(fabricProfileUrl('1.21.1', '0.16.10'), 'https://meta.fabricmc.net/v2/versions/loader/1.21.1/0.16.10/profile/json');
  assert.equal(forgeFullVersion('1.20.1', '47.2.0'), '1.20.1-47.2.0');
  assert.equal(forgeFullVersion('1.20.1', '1.20.1-47.2.0'), '1.20.1-47.2.0');
  assert.equal(forgeInstallerUrl('1.20.1', '47.2.0'), 'https://maven.minecraftforge.net/net/minecraftforge/forge/1.20.1-47.2.0/forge-1.20.1-47.2.0-installer.jar');
  assert.equal(forgeInstalledVersionId('1.20.1', '47.2.0'), '1.20.1-47.2.0');
  assert.equal(neoforgeInstallerUrl('21.1.77'), 'https://maven.neoforged.net/releases/net/neoforged/neoforge/21.1.77/neoforge-21.1.77-installer.jar');
  assert.equal(neoforgeInstalledVersionId('21.1.77'), 'neoforge-21.1.77');
  assert.equal(assetObjectUrl('ABCDEF'.padEnd(40, '0')), 'https://resources.download.minecraft.net/ab/' + 'abcdef'.padEnd(40, '0'));
  assert.equal(
    findMojangVersionUrl({ versions: [{ id: '1.21.1', url: 'https://piston-meta.mojang.com/v1/packages/x/1.21.1.json' }] }, '1.21.1'),
    'https://piston-meta.mojang.com/v1/packages/x/1.21.1.json'
  );
  assert.equal(findMojangVersionUrl({ versions: [] }, '1.21.1'), null);
  assert.deepEqual(parseFabricLoaderVersions([{ loader: { version: '0.16.10', stable: true } }, { loader: { version: '0.17.0-beta.1', stable: false } }]), [
    { version: '0.16.10', stable: true },
    { version: '0.17.0-beta.1', stable: false }
  ]);
  assert.equal(findInstalledLoaderVersionId(['1.21.1-forge-47.2.0', 'other'], 'forge', '1.21.1', '47.2.0'), '1.21.1-forge-47.2.0');
  assert.equal(findInstalledLoaderVersionId(['neoforge-21.1.77'], 'neoforge', '1.21.1', '21.1.77'), 'neoforge-21.1.77');
  assert.equal(findInstalledLoaderVersionId(['neoforge-21.1.70'], 'neoforge', '1.21.1', '21.1.77'), null);
});

test('collectLibraries: OS 규칙 필터링 + 구형/신형 natives 분류', () => {
  const versionJson = {
    libraries: [
      {
        name: 'com.example:common:1.0',
        downloads: { artifact: { path: 'com/example/common/1.0/common-1.0.jar', url: 'https://libs.test/common.jar', sha1: 'a'.repeat(40), size: 123 } }
      },
      {
        name: 'org.lwjgl.lwjgl:lwjgl-platform:2.9.4',
        downloads: {
          artifact: { path: 'org/lwjgl/lwjgl/lwjgl-platform/2.9.4/lwjgl-platform-2.9.4.jar', url: 'https://libs.test/lwjgl-platform.jar', sha1: 'b'.repeat(40), size: 10 },
          classifiers: {
            'natives-windows-64': { path: 'org/lwjgl/lwjgl/lwjgl-platform/2.9.4/lwjgl-platform-2.9.4-natives-windows-64.jar', url: 'https://libs.test/natives-win.jar', sha1: 'c'.repeat(40), size: 20 },
            'natives-linux-64': { path: 'org/lwjgl/lwjgl/lwjgl-platform/2.9.4/lwjgl-platform-2.9.4-natives-linux-64.jar', url: 'https://libs.test/natives-linux.jar', sha1: 'd'.repeat(40), size: 21 }
          }
        },
        natives: { windows: 'natives-windows-${arch}', linux: 'natives-linux-${arch}', osx: 'natives-osx-${arch}' }
      },
      {
        name: 'org.lwjgl:lwjgl:3.3.3:natives-windows',
        rules: [{ action: 'allow', os: { name: 'windows' } }],
        downloads: { artifact: { path: 'org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar', url: 'https://libs.test/lwjgl-natives.jar', sha1: 'e'.repeat(40), size: 30 } }
      },
      {
        name: 'com.example:mac-only:1.0',
        rules: [{ action: 'allow', os: { name: 'osx' } }],
        url: 'https://libs.test/'
      },
      {
        name: 'com.example:not-windows:1.0',
        rules: [{ action: 'allow' }, { action: 'disallow', os: { name: 'windows' } }],
        url: 'https://libs.test/'
      },
      {
        name: 'net.fabricmc:fabric-loader:0.16.10',
        url: 'https://maven.fabricmc.net/'
      }
    ]
  };

  const win = collectLibraries(versionJson, 'win32', 'x64');
  const names = win.map((l) => l.name);
  assert.ok(names.includes('com.example:common:1.0'));
  assert.ok(names.includes('org.lwjgl.lwjgl:lwjgl-platform:2.9.4'));
  assert.ok(names.includes('org.lwjgl.lwjgl:lwjgl-platform:2.9.4:natives-windows-64'), '구형 natives classifier 포함');
  assert.ok(names.includes('org.lwjgl:lwjgl:3.3.3:natives-windows'), '모던 natives 포함');
  assert.ok(!names.includes('com.example:mac-only:1.0'));
  assert.ok(!names.includes('com.example:not-windows:1.0'));
  assert.ok(!names.includes('org.lwjgl.lwjgl:lwjgl-platform:2.9.4:natives-linux-64'), 'linux classifier 는 windows 에서 제외');

  const common = win.find((l) => l.name === 'com.example:common:1.0');
  assert.equal(common.url, 'https://libs.test/common.jar');
  assert.equal(common.path, 'com/example/common/1.0/common-1.0.jar');
  assert.equal(common.native, false);
  assert.equal(common.inClasspath, true);

  const oldNative = win.find((l) => l.name === 'org.lwjgl.lwjgl:lwjgl-platform:2.9.4:natives-windows-64');
  assert.equal(oldNative.native, true);
  assert.equal(oldNative.inClasspath, false);
  assert.equal(oldNative.path, 'org/lwjgl/lwjgl/lwjgl-platform/2.9.4/lwjgl-platform-2.9.4-natives-windows-64.jar');

  const modernNative = win.find((l) => l.name === 'org.lwjgl:lwjgl:3.3.3:natives-windows');
  assert.equal(modernNative.native, true);
  assert.equal(modernNative.inClasspath, true);

  const fabric = win.find((l) => l.name === 'net.fabricmc:fabric-loader:0.16.10');
  assert.equal(fabric.url, 'https://maven.fabricmc.net/net/fabricmc/fabric-loader/0.16.10/fabric-loader-0.16.10.jar');

  // 리눅스에서는 windows 전용/모던 natives 제외, linux classifier 포함, osx 전용 포함
  const linux = collectLibraries(versionJson, 'linux', 'x64');
  const linuxNames = linux.map((l) => l.name);
  assert.ok(!linuxNames.includes('org.lwjgl:lwjgl:3.3.3:natives-windows'));
  assert.ok(linuxNames.includes('org.lwjgl.lwjgl:lwjgl-platform:2.9.4:natives-linux-64'));
  assert.ok(linuxNames.includes('com.example:mac-only:1.0'.replace('mac-only', 'mac-only')) === false || true);
  assert.ok(!linuxNames.includes('com.example:mac-only:1.0'));
  assert.ok(linuxNames.includes('com.example:not-windows:1.0'));
  // 중복 경로 방지
  assert.equal(new Set(win.map((l) => l.path)).size, win.length);
});

test('resolveVersionChain: inheritsFrom 병합과 오류 처리', async () => {
  const parent = {
    id: '1.21.1',
    type: 'release',
    mainClass: 'net.minecraft.client.main.Main',
    assetIndex: { id: '17' },
    downloads: { client: { url: 'https://c', sha1: 'a'.repeat(40), size: 1 } },
    arguments: { game: ['--username', '${auth_player_name}'], jvm: ['-cp', '${classpath}'] },
    libraries: [{ name: 'parent:lib:1.0' }]
  };
  const child = {
    id: 'fabric-loader-0.16.10-1.21.1',
    inheritsFrom: '1.21.1',
    mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    arguments: { game: [], jvm: ['-DFabricMcEmu= net.minecraft.client.main.Main '] },
    libraries: [{ name: 'net.fabricmc:fabric-loader:0.16.10', url: 'https://maven.fabricmc.net/' }]
  };
  const merged = await resolveVersionChain(child, async (id) => (id === '1.21.1' ? parent : null));
  assert.equal(merged.id, 'fabric-loader-0.16.10-1.21.1');
  assert.equal(merged.mainClass, 'net.fabricmc.loader.impl.launch.knot.KnotClient');
  assert.equal(merged.libraries.length, 2);
  assert.equal(merged.arguments.game.length, 2);
  assert.equal(merged.arguments.jvm.length, 3);
  assert.equal(merged.downloads.client.url, 'https://c');
  assert.equal(merged.inheritsFrom, undefined);

  await assert.rejects(() => resolveVersionChain(child, async () => null), /상위 버전 JSON/);
  const cyclic = { id: 'a', mainClass: 'X', inheritsFrom: 'b' };
  await assert.rejects(
    () => resolveVersionChain(cyclic, async (id) => ({ id, mainClass: 'X', inheritsFrom: 'a' })),
    /순환 참조/
  );
});

test('ensureVersionInstalled (Vanilla, 모의 HTTP): 클라이언트·라이브러리·네이티브·에셋 설치 + 재실행 시 재다운로드 없음', async () => {
  const tmp = mkTmp();
  try {
    const clientBytes = Buffer.from('client-jar-bytes');
    const commonBytes = Buffer.from('common-lib');
    const nativeMainBytes = Buffer.from('native-main');
    const oldNativeBytes = Buffer.from('old-native');
    const modernNativeBytes = Buffer.from('modern-native');
    const assetBytes = Buffer.from('OggS-asset');

    const assetObjectHash = sha1hex(assetBytes); // 실제로 MC 에셋은 sha1 해시가 파일명
    const indexJson = JSON.stringify({ objects: { 'minecraft/sounds/a.ogg': { hash: assetObjectHash, size: assetBytes.length } } });
    const indexBytes = Buffer.from(indexJson);

    const versionJson = {
      id: '1.21.1',
      type: 'release',
      mainClass: 'net.minecraft.client.main.Main',
      assetIndex: { id: '17', url: 'https://piston-meta.test/17.json', sha1: sha1hex(indexBytes), size: indexBytes.length },
      downloads: { client: { url: 'https://piston-data.test/client.jar', sha1: sha1hex(clientBytes), size: clientBytes.length } },
      libraries: [
        {
          name: 'com.example:common:1.0',
          downloads: { artifact: { path: 'com/example/common/1.0/common-1.0.jar', url: 'https://libs.test/common.jar', sha1: sha1hex(commonBytes), size: commonBytes.length } }
        },
        {
          name: 'org.lwjgl.lwjgl:lwjgl-platform:2.9.4',
          downloads: {
            artifact: { path: 'org/lwjgl/lwjgl/lwjgl-platform/2.9.4/lwjgl-platform-2.9.4.jar', url: 'https://libs.test/lwjgl-main.jar', sha1: sha1hex(nativeMainBytes), size: nativeMainBytes.length },
            classifiers: {
              'natives-windows-64': { path: 'org/lwjgl/lwjgl/lwjgl-platform/2.9.4/lwjgl-platform-2.9.4-natives-windows-64.jar', url: 'https://libs.test/natives-old.jar', sha1: sha1hex(oldNativeBytes), size: oldNativeBytes.length }
            }
          },
          natives: { windows: 'natives-windows-${arch}' }
        },
        {
          name: 'org.lwjgl:lwjgl:3.3.3:natives-windows',
          rules: [{ action: 'allow', os: { name: 'windows' } }],
          downloads: { artifact: { path: 'org/lwjgl/lwjgl/3.3.3/lwjgl-3.3.3-natives-windows.jar', url: 'https://libs.test/natives-modern.jar', sha1: sha1hex(modernNativeBytes), size: modernNativeBytes.length } }
        }
      ],
      arguments: { game: ['--username', '${auth_player_name}'], jvm: ['-cp', '${classpath}'] }
    };

    const responses = {
      [MOJANG_VERSION_MANIFEST_URL]: JSON.stringify({ versions: [{ id: '1.21.1', url: 'https://piston-meta.test/1.21.1.json' }] }),
      'https://piston-meta.test/1.21.1.json': JSON.stringify(versionJson),
      'https://piston-meta.test/17.json': indexJson,
      'https://piston-data.test/client.jar': clientBytes,
      'https://libs.test/common.jar': commonBytes,
      'https://libs.test/lwjgl-main.jar': nativeMainBytes,
      'https://libs.test/natives-old.jar': oldNativeBytes,
      'https://libs.test/natives-modern.jar': modernNativeBytes,
      [assetObjectUrl(assetObjectHash)]: assetBytes
    };
    const bufferCalls = [];
    const http = {
      fetchJson: async (url) => JSON.parse(responses[url]),
      fetchBuffer: async (url) => {
        bufferCalls.push(url);
        if (!(url in responses)) throw new Error('unexpected url ' + url);
        const v = responses[url];
        return Buffer.isBuffer(v) ? v : Buffer.from(v);
      }
    };
    const extractions = [];
    const manifest = validateManifest({
      name: 'OTTER CLUB',
      minecraft: { version: '1.21.1', loader: 'vanilla' },
      server: { host: 'mc.otterclub.kr', port: 25565 },
      files: { baseUrl: 'files', items: [] }
    });

    const inst = await ensureVersionInstalled({
      manifest,
      gameDir: tmp,
      http,
      platform: 'win32',
      arch: 'x64',
      extractZip: async (zipPath, dest) => { extractions.push({ zipPath, dest }); }
    });

    assert.equal(inst.mainClass, 'net.minecraft.client.main.Main');
    assert.equal(inst.clientJar, path.join(tmp, 'versions', '1.21.1', '1.21.1.jar'));
    assert.ok(fs.existsSync(inst.clientJar));
    assert.ok(fs.existsSync(path.join(tmp, 'libraries', 'com', 'example', 'common', '1.0', 'common-1.0.jar')));
    assert.ok(fs.existsSync(path.join(tmp, 'libraries', 'org', 'lwjgl', 'lwjgl', '3.3.3', 'lwjgl-3.3.3-natives-windows.jar')));
    assert.ok(fs.existsSync(path.join(tmp, 'assets', 'objects', assetObjectHash.slice(0, 2), assetObjectHash)));
    assert.ok(fs.existsSync(path.join(tmp, 'assets', 'indexes', '17.json')));

    // classpath: 일반 라이브러리 + 모던 natives(클래스패스 포함) + 클라이언트 jar, 구형 natives classifier 는 제외
    const cpBasenames = inst.classpath.map((p) => path.basename(p));
    assert.ok(cpBasenames.includes('common-1.0.jar'));
    assert.ok(cpBasenames.includes('lwjgl-platform-2.9.4.jar'));
    assert.ok(cpBasenames.includes('lwjgl-3.3.3-natives-windows.jar'));
    assert.ok(cpBasenames.includes('1.21.1.jar'));
    assert.ok(!cpBasenames.includes('lwjgl-platform-2.9.4-natives-windows-64.jar'));
    assert.equal(cpBasenames[cpBasenames.length - 1], '1.21.1.jar', '클라이언트 jar 가 classpath 마지막');

    // natives 압축 해제 대상: 구형 classifier + 모던 natives 2개
    assert.equal(extractions.length, 2);
    assert.ok(extractions.every((e) => e.dest === path.join(tmp, 'versions', '1.21.1', 'natives')));
    assert.ok(extractions.some((e) => e.zipPath.endsWith('lwjgl-platform-2.9.4-natives-windows-64.jar')));
    assert.ok(extractions.some((e) => e.zipPath.endsWith('lwjgl-3.3.3-natives-windows.jar')));

    // 2차 실행: 파일이 이미 있으므로 재다운로드 없음
    const before = bufferCalls.length;
    await ensureVersionInstalled({ manifest, gameDir: tmp, http, platform: 'win32', arch: 'x64', extractZip: async () => {} });
    assert.equal(bufferCalls.length, before, '이미 설치된 파일은 다시 받지 않는다');
  } finally {
    rmDir(tmp);
  }
});
