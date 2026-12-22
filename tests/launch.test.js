'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  buildLaunchCommand,
  buildServerArgs,
  supportsQuickPlay,
  mergeVersionJson,
  evaluateRules,
  ruleMatches,
  substituteArgs,
  quoteArg,
  buildClasspath
} = require('../dist/main/launch.js');
const { validateManifest } = require('../dist/main/manifest.js');

function vanilla1211() {
  return {
    id: '1.21.1',
    type: 'release',
    mainClass: 'net.minecraft.client.main.Main',
    assetIndex: { id: '17' },
    assets: '17',
    downloads: { client: { url: 'https://piston-data.mojang.com/client.jar', sha1: 'a'.repeat(40), size: 100 } },
    javaVersion: { component: 'java-runtime-delta', majorVersion: 21 },
    libraries: [],
    arguments: {
      game: [
        '--username', '${auth_player_name}',
        '--version', '${version_name}',
        '--gameDir', '${game_directory}',
        '--assetsDir', '${assets_root}',
        '--assetIndex', '${assets_index_name}',
        '--uuid', '${auth_uuid}',
        '--accessToken', '${auth_access_token}',
        '--clientId', '${clientid}',
        '--xuid', '${auth_xuid}',
        '--userType', '${user_type}',
        '--versionType', '${version_type}',
        { rules: [{ features: { is_quick_play_multiplayer: true } }], value: ['--quickPlayMultiplayer', '${quickPlayMultiplayer}'] },
        { rules: [{ features: { has_custom_resolution: true } }], value: ['--width', '${resolution_width}', '--height', '${resolution_height}'] }
      ],
      jvm: [
        { rules: [{ os: { name: 'osx' } }], value: ['-XstartOnFirstThread'] },
        { rules: [{ os: { name: 'windows' } }], value: '-Dmojang.heapdump' },
        '-Djava.library.path=${natives_directory}',
        '-Dminecraft.launcher.brand=${launcher_name}',
        '-Dminecraft.launcher.version=${launcher_version}',
        '-cp', '${classpath}'
      ]
    }
  };
}

function fabricProfile() {
  return {
    id: 'fabric-loader-0.16.10-1.21.1',
    type: 'release',
    inheritsFrom: '1.21.1',
    mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    arguments: { game: [], jvm: ['-DFabricMcEmu= net.minecraft.client.main.Main '] },
    libraries: [
      { name: 'net.fabricmc:intermediary:1.21.1', url: 'https://maven.fabricmc.net/' },
      { name: 'net.fabricmc:fabric-loader:0.16.10', url: 'https://maven.fabricmc.net/' }
    ]
  };
}

function neoforgeVersion() {
  return {
    id: 'neoforge-21.1.77',
    type: 'release',
    inheritsFrom: '1.21.1',
    mainClass: 'cpw.mods.bootstraplauncher.BootstrapLauncher',
    arguments: {
      game: ['--launchTarget', 'forgeclient', '--fml.neoForgeVersion', '21.1.77', '--fml.fmlVersion', '4.0.24', '--fml.mcVersion', '1.21.1'],
      jvm: [
        '-DignoreList=bootstraplauncher,securejarhandler',
        '-Dfml.ignoreInvalidMinecraftCertificates=true',
        '-p', '${library_directory}/cpw/mods/bootstraplauncher/2.1.2/bootstraplauncher-2.1.2.jar',
        '--add-modules', 'ALL-MODULE-PATH'
      ]
    },
    libraries: [{ name: 'net.neoforged:neoforge:21.1.77', downloads: { artifact: { path: 'net/neoforged/neoforge/21.1.77/neoforge-21.1.77.jar', url: 'https://maven.neoforged.net/releases/net/neoforged/neoforge/21.1.77/neoforge-21.1.77.jar' } } }]
  };
}

function legacyForge1122() {
  return {
    id: '1.12.2-forge-14.23.5.2860',
    type: 'release',
    mainClass: 'net.minecraft.launchwrapper.Launch',
    assetIndex: { id: '1.12' },
    minecraftArguments:
      '--username ${auth_player_name} --version ${version_name} --gameDir ${game_directory} --assetsDir ${assets_root} --assetIndex ${assets_index_name} --uuid ${auth_uuid} --accessToken ${auth_access_token} --userType ${user_type} --tweakClass net.minecraftforge.fml.common.launcher.FMLTweaker --versionType Forge',
    libraries: []
  };
}

function manifestFor(version, loader, loaderVersion = '1.0.0', extra = {}) {
  return validateManifest({
    name: 'OTTER CLUB',
    minecraft: { version, loader, loaderVersion },
    server: { host: 'mc.otterclub.kr', port: 25565 },
    files: { baseUrl: 'files', items: [] },
    ...extra
  });
}

const session = {
  username: 'OtterFan_KR',
  uuid: '8f1c2d3e4a5b4c6d8e7f9a0b1c2d3e4f',
  accessToken: 'mc-access-token',
  userType: 'msa',
  clientId: 'client-id',
  xuid: '2535400000000000'
};

function baseInput(manifest, versionJson, overrides = {}) {
  return {
    manifest,
    versionJson,
    classpath: ['C:\\game\\libraries\\a.jar', 'C:\\game\\libraries\\b.jar', 'C:\\game\\versions\\1.21.1\\1.21.1.jar'],
    librariesDir: 'C:\\game\\libraries',
    nativesDir: 'C:\\game\\versions\\1.21.1\\natives',
    assetsDir: 'C:\\game\\assets',
    gameDir: 'C:\\game',
    javaPath: 'C:\\Java\\jdk-21\\bin\\javaw.exe',
    memoryMb: 4096,
    session,
    platform: 'win32',
    ...overrides
  };
}

test('supportsQuickPlay: 1.20+ 만 quickPlay 사용, 1.19 이하 폴백', () => {
  assert.equal(supportsQuickPlay('1.21.1'), true);
  assert.equal(supportsQuickPlay('1.20'), true);
  assert.equal(supportsQuickPlay('1.20.1'), true);
  assert.equal(supportsQuickPlay('1.19.4'), false);
  assert.equal(supportsQuickPlay('1.16.5'), false);
  assert.equal(supportsQuickPlay('1.12.2'), false);
  assert.equal(supportsQuickPlay('26.1'), true);
  assert.equal(supportsQuickPlay('25w14a'), true);
  assert.equal(supportsQuickPlay('23w14a'), true);
  assert.equal(supportsQuickPlay('23w13a'), false);
});

test('buildServerArgs: 버전별 서버 자동 접속 인자', () => {
  assert.deepEqual(buildServerArgs({ host: 'mc.otterclub.kr', port: 25565 }, '1.21.1'), {
    args: ['--quickPlayMultiplayer', 'mc.otterclub.kr:25565'],
    quickPlay: true
  });
  assert.deepEqual(buildServerArgs({ host: 'play.example.com', port: 25566 }, '1.20.4'), {
    args: ['--quickPlayMultiplayer', 'play.example.com:25566'],
    quickPlay: true
  });
  assert.deepEqual(buildServerArgs({ host: 'old.example.com', port: 25565 }, '1.19.4'), {
    args: ['--server', 'old.example.com', '--port', '25565'],
    quickPlay: false
  });
  assert.deepEqual(buildServerArgs({ host: 'old.example.com' }, '1.12.2').args, ['--server', 'old.example.com', '--port', '25565']);
  assert.deepEqual(buildServerArgs({ host: '  ' }, '1.21.1').args, []);
});

test('규칙 평가: OS 이름 / disallow / feature', () => {
  const win = { osName: 'windows', osArch: 'x86_64', features: { has_custom_resolution: false } };
  const mac = { osName: 'osx', osArch: 'arm64', features: {} };
  assert.equal(ruleMatches({ os: { name: 'windows' } }, win), true);
  assert.equal(ruleMatches({ os: { name: 'osx' } }, win), false);
  assert.equal(ruleMatches({ os: { name: 'windows' } }, mac), false);
  assert.equal(ruleMatches({ features: { has_custom_resolution: true } }, win), false);
  assert.equal(ruleMatches({ features: { has_custom_resolution: false } }, win), true);
  // 규칙이 있으면 기본은 불허, 마지막으로 일치한 규칙의 action 을 따른다 (Mojang 표준)
  assert.equal(evaluateRules([{ action: 'allow', os: { name: 'windows' } }], win), true);
  assert.equal(evaluateRules([{ action: 'allow', os: { name: 'windows' } }], mac), false);
  assert.equal(evaluateRules([{ action: 'allow' }, { action: 'disallow', os: { name: 'osx' } }], win), true);
  assert.equal(evaluateRules([{ action: 'allow' }, { action: 'disallow', os: { name: 'osx' } }], mac), false);
  assert.equal(evaluateRules([{ action: 'disallow', os: { name: 'osx' } }], win), false, 'disallow 규칙만 있고 일치하지 않으면 기본 불허');
  assert.equal(evaluateRules([], win), true);
  assert.equal(evaluateRules(undefined, win), true);
});

test('replaceArgs / quoteArg / buildClasspath', () => {
  assert.deepEqual(substituteArgs(['--uuid', '${auth_uuid}', '${missing}'], { auth_uuid: 'abc' }), ['--uuid', 'abc', '']);
  assert.equal(quoteArg('C:\\Program Files\\Java\\java.exe'), '"C:\\Program Files\\Java\\java.exe"');
  assert.equal(quoteArg('--quickPlayMultiplayer'), '--quickPlayMultiplayer');
  assert.equal(quoteArg(''), '""');
  assert.equal(buildClasspath(['a.jar', 'b.jar'], 'win32'), 'a.jar;b.jar');
  assert.equal(buildClasspath(['a.jar', 'b.jar'], 'linux'), 'a.jar:b.jar');
});

test('Vanilla 1.21.1 (Windows): 플레이스홀더·메모리·quickPlay 단 한 번', () => {
  const manifest = manifestFor('1.21.1', 'vanilla', undefined, { launch: { jvmArgs: ['-XX:+UseG1GC'], gameArgs: ['--demoCheck'] } });
  const cmd = buildLaunchCommand(
    baseInput(manifest, vanilla1211(), {
      javaPath: 'C:\\Program Files\\Java\\jdk-21\\bin\\javaw.exe',
      launcherName: 'otter-club-launcher',
      launcherVersion: '1.0.0'
    })
  );

  assert.equal(cmd.mainClass, 'net.minecraft.client.main.Main');
  assert.equal(cmd.usesQuickPlay, true);
  assert.equal(cmd.args[0], '-Xms512M');
  assert.equal(cmd.args[1], '-Xmx4096M');
  assert.ok(cmd.args.includes('-XX:+UseG1GC'), 'manifest jvmArgs included');
  assert.ok(cmd.args.includes('-Dmojang.heapdump'), 'windows rule jvm arg included');
  assert.ok(!cmd.args.includes('-XstartOnFirstThread'), 'osx rule excluded');
  assert.equal(cmd.args[cmd.args.indexOf('-cp') + 1], 'C:\\game\\libraries\\a.jar;C:\\game\\libraries\\b.jar;C:\\game\\versions\\1.21.1\\1.21.1.jar');
  assert.ok(cmd.args.includes('C:\\game\\versions\\1.21.1\\natives') || cmd.args.includes('-Djava.library.path=C:\\game\\versions\\1.21.1\\natives'));
  assert.ok(cmd.args.includes('-Dminecraft.launcher.brand=otter-club-launcher'));

  // mainClass 는 jvm 인자 뒤, 게임 인자 앞
  const mcIdx = cmd.args.indexOf('net.minecraft.client.main.Main');
  assert.ok(mcIdx > cmd.args.indexOf('-cp'));
  assert.ok(cmd.args.indexOf('--username') > mcIdx);
  assert.equal(cmd.args[cmd.args.indexOf('--username') + 1], 'OtterFan_KR');
  assert.equal(cmd.args[cmd.args.indexOf('--accessToken') + 1], 'mc-access-token');
  assert.equal(cmd.args[cmd.args.indexOf('--uuid') + 1], session.uuid);
  assert.equal(cmd.args[cmd.args.indexOf('--userType') + 1], 'msa');
  assert.equal(cmd.args[cmd.args.indexOf('--clientId') + 1], 'client-id');
  assert.equal(cmd.args[cmd.args.indexOf('--xuid') + 1], '2535400000000000');
  assert.equal(cmd.args[cmd.args.indexOf('--versionType') + 1], 'release');

  // quickPlay 정확히 1번, 폴백 --server 없음
  assert.equal(cmd.args.filter((a) => a === '--quickPlayMultiplayer').length, 1);
  assert.equal(cmd.args[cmd.args.indexOf('--quickPlayMultiplayer') + 1], 'mc.otterclub.kr:25565');
  assert.ok(!cmd.args.includes('--server'));
  assert.ok(!cmd.args.includes('--width'));
  assert.ok(cmd.args.includes('--demoCheck'));
  assert.match(cmd.command, /--quickPlayMultiplayer mc\.otterclub\.kr:25565$/);
  assert.match(cmd.command, /^"C:\\Program Files\\Java\\jdk-21\\bin\\javaw\.exe" -Xms512M -Xmx4096M/);
});

test('Vanilla 1.21.1: 해상도 옵션을 주면 has_custom_resolution 규칙이 적용된다', () => {
  const manifest = manifestFor('1.21.1', 'vanilla');
  const cmd = buildLaunchCommand(baseInput(manifest, vanilla1211(), { resolution: { width: 1280, height: 720 } }));
  assert.equal(cmd.args[cmd.args.indexOf('--width') + 1], '1280');
  assert.equal(cmd.args[cmd.args.indexOf('--height') + 1], '720');
});

test('Vanilla 1.19.4: --server / --port 폴백 사용', () => {
  const manifest = manifestFor('1.19.4', 'vanilla');
  const v = vanilla1211();
  v.id = '1.19.4';
  const cmd = buildLaunchCommand(baseInput(manifest, v, { platform: 'linux', javaPath: '/usr/bin/java' }));
  assert.equal(cmd.usesQuickPlay, false);
  assert.ok(!cmd.args.includes('--quickPlayMultiplayer'));
  assert.equal(cmd.args[cmd.args.indexOf('--server') + 1], 'mc.otterclub.kr');
  assert.equal(cmd.args[cmd.args.indexOf('--port') + 1], '25565');
  // 리눅스에서는 ':' 클래스패스 구분자 + windows 전용 jvm 인자 제외
  assert.ok(!cmd.args.includes('-Dmojang.heapdump'));
  assert.equal(cmd.args[cmd.args.indexOf('-cp') + 1], 'C:\\game\\libraries\\a.jar:C:\\game\\libraries\\b.jar:C:\\game\\versions\\1.21.1\\1.21.1.jar');
});

test('Fabric 1.21.1: inheritsFrom 병합 후 KnotClient + Fabric JVM 인자 + quickPlay', () => {
  const merged = mergeVersionJson(vanilla1211(), fabricProfile());
  assert.equal(merged.id, 'fabric-loader-0.16.10-1.21.1');
  assert.equal(merged.mainClass, 'net.fabricmc.loader.impl.launch.knot.KnotClient');
  assert.equal(merged.libraries.length, 2);
  assert.equal(merged.arguments.game.length, vanilla1211().arguments.game.length);
  assert.ok(merged.arguments.jvm.some((a) => typeof a === 'string' && a.includes('FabricMcEmu')));
  assert.equal(merged.assetIndex.id, '17');

  const manifest = manifestFor('1.21.1', 'fabric', '0.16.10');
  const cmd = buildLaunchCommand(
    baseInput(manifest, merged, {
      classpath: ['C:\\game\\libraries\\fabric-loader.jar', 'C:\\game\\libraries\\minecraft.jar']
    })
  );
  assert.equal(cmd.mainClass, 'net.fabricmc.loader.impl.launch.knot.KnotClient');
  assert.ok(cmd.args.includes('-DFabricMcEmu= net.minecraft.client.main.Main '));
  assert.ok(cmd.args.includes('--username'));
  assert.equal(cmd.args.filter((a) => a === '--username').length, 1);
  assert.equal(cmd.args[cmd.args.indexOf('--quickPlayMultiplayer') + 1], 'mc.otterclub.kr:25565');
  assert.equal(cmd.usesQuickPlay, true);
});

test('NeoForge 1.21.1: BootstrapLauncher + forgeclient launchTarget + library_directory 치환', () => {
  const merged = mergeVersionJson(vanilla1211(), neoforgeVersion());
  assert.equal(merged.mainClass, 'cpw.mods.bootstraplauncher.BootstrapLauncher');
  const manifest = manifestFor('1.21.1', 'neoforge', '21.1.77');
  const cmd = buildLaunchCommand(
    baseInput(manifest, merged, {
      classpath: ['C:\\game\\libraries\\neoforge-21.1.77.jar', 'C:\\game\\libraries\\minecraft.jar']
    })
  );
  assert.equal(cmd.mainClass, 'cpw.mods.bootstraplauncher.BootstrapLauncher');
  assert.equal(cmd.args[cmd.args.indexOf('--launchTarget') + 1], 'forgeclient');
  assert.equal(cmd.args[cmd.args.indexOf('--fml.neoForgeVersion') + 1], '21.1.77');
  assert.equal(cmd.args[cmd.args.indexOf('--fml.mcVersion') + 1], '1.21.1');
  assert.ok(cmd.args.includes('-Dfml.ignoreInvalidMinecraftCertificates=true'));
  assert.ok(cmd.args.includes('C:\\game\\libraries/cpw/mods/bootstraplauncher/2.1.2/bootstraplauncher-2.1.2.jar'), 'library_directory substituted');
  assert.equal(cmd.args.filter((a) => a === '--quickPlayMultiplayer').length, 1);
  assert.equal(cmd.args[cmd.args.indexOf('--quickPlayMultiplayer') + 1], 'mc.otterclub.kr:25565');
});

test('Forge 1.12.2 (legacy): minecraftArguments + tweakClass + --server/--port 폴백', () => {
  const manifest = manifestFor('1.12.2', 'forge', '14.23.5.2860', { server: { host: 'legacy.otterclub.kr', port: 25567 } });
  const cmd = buildLaunchCommand(
    baseInput(manifest, legacyForge1122(), {
      classpath: ['C:\\game\\libraries\\forge.jar', 'C:\\game\\libraries\\minecraft.jar']
    })
  );
  assert.equal(cmd.mainClass, 'net.minecraft.launchwrapper.Launch');
  assert.equal(cmd.usesQuickPlay, false);
  assert.ok(cmd.args.includes('--tweakClass'));
  assert.equal(cmd.args[cmd.args.indexOf('--tweakClass') + 1], 'net.minecraftforge.fml.common.launcher.FMLTweaker');
  assert.equal(cmd.args[cmd.args.indexOf('--username') + 1], 'OtterFan_KR');
  assert.equal(cmd.args[cmd.args.indexOf('--server') + 1], 'legacy.otterclub.kr');
  assert.equal(cmd.args[cmd.args.indexOf('--port') + 1], '25567');
  // 레거시 JVM 인자 기본값(-Djava.library.path, -cp)이 자동으로 들어간다
  assert.ok(cmd.args.includes('-Djava.library.path=C:\\game\\versions\\1.21.1\\natives'));
  assert.equal(cmd.args[cmd.args.indexOf('-cp') + 1], 'C:\\game\\libraries\\forge.jar;C:\\game\\libraries\\minecraft.jar');
  assert.ok(!cmd.args.includes('--quickPlayMultiplayer'));
});

test('서버 미설정 매니페스트: 서버 인자 없음', () => {
  const manifest = validateManifest({
    name: 'OTTER CLUB 로컬',
    minecraft: { version: '1.21.1', loader: 'vanilla' },
    files: { baseUrl: 'files', items: [] }
  });
  const cmd = buildLaunchCommand(baseInput(manifest, vanilla1211()));
  assert.equal(cmd.usesQuickPlay, false);
  assert.ok(!cmd.args.includes('--quickPlayMultiplayer'));
  assert.ok(!cmd.args.includes('--server'));
});
