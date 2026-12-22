'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { loadLauncherConfig, DEFAULT_CONFIG } = require('../dist/main/config.js');
const { LauncherStore } = require('../dist/main/store.js');
const { mkTmp, rmDir } = require('./helpers');

test('loadLauncherConfig: 기본값 + 앱 config + userData 덮어쓰기 병합', () => {
  const tmp = mkTmp();
  try {
    const appPath = path.join(tmp, 'app');
    const userData = path.join(tmp, 'userdata');
    fs.mkdirSync(path.join(appPath, 'config'), { recursive: true });
    fs.mkdirSync(userData, { recursive: true });

    // 1) 파일이 전혀 없으면 기본값 + 경고
    const bare = loadLauncherConfig({ appPath: path.join(tmp, 'nothing'), userDataPath: userData });
    assert.equal(bare.config.appName, DEFAULT_CONFIG.appName);
    assert.equal(bare.config.autoUpdate, true);
    assert.equal(bare.sources.length, 0);
    assert.ok(bare.warnings.some((w) => w.includes('manifestUrl')));

    // 2) 앱 config 파일
    fs.writeFileSync(
      path.join(appPath, 'config', 'launcher.config.json'),
      JSON.stringify({ appName: 'OTTER CLUB 시즌2', theme: { primary: '#ff00aa' }, manifestUrl: 'https://example.com/manifest.json', azureClientId: 'abc-client-id', defaultRamMb: 5000 })
    );
    const loaded = loadLauncherConfig({ appPath, userDataPath: userData });
    assert.equal(loaded.config.appName, 'OTTER CLUB 시즌2');
    assert.equal(loaded.config.theme.primary, '#ff00aa');
    assert.equal(loaded.config.theme.accent, DEFAULT_CONFIG.theme.accent, 'partial theme 은 기본값과 병합');
    assert.equal(loaded.config.manifestUrl, 'https://example.com/manifest.json');
    assert.equal(loaded.config.defaultRamMb, 5120, 'RAM 은 512 단위로 반올림');
    assert.equal(loaded.sources.length, 1);
    assert.ok(!loaded.warnings.some((w) => w.includes('manifestUrl')));

    // 3) userData 덮어쓰기 우선
    fs.writeFileSync(path.join(userData, 'launcher.config.json'), JSON.stringify({ appName: '사용자 지정 이름', allowOfflineTest: false }));
    const merged = loadLauncherConfig({ appPath, userDataPath: userData });
    assert.equal(merged.config.appName, '사용자 지정 이름');
    assert.equal(merged.config.allowOfflineTest, false);
    assert.equal(merged.config.manifestUrl, 'https://example.com/manifest.json', '상위 설정 유지');
    assert.equal(merged.sources.length, 2);
  } finally {
    rmDir(tmp);
  }
});

test('LauncherStore: 설정 저장/불러오기 + safeStorage 로 refresh token 암호화 저장', () => {
  const tmp = mkTmp();
  try {
    const store = new LauncherStore(tmp);
    const settings = store.loadSettings(4096);
    assert.equal(settings.ramMb, 4096);
    assert.equal(settings.offlineMode, false);

    store.saveSettings({ ramMb: 8192, javaPath: 'C:\\Java\\bin\\java.exe', offlineMode: true, offlineName: 'TestPlayer' });
    const reloaded = new LauncherStore(tmp).loadSettings(4096);
    assert.deepEqual(reloaded, { ramMb: 8192, javaPath: 'C:\\Java\\bin\\java.exe', offlineMode: true, offlineName: 'TestPlayer' });

    const fakeSafeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (plain) => Buffer.from('ENC:' + plain, 'utf8'),
      decryptString: (buf) => buf.toString('utf8').replace(/^ENC:/, '')
    };
    const session = {
      username: 'OtterFan_KR',
      uuid: 'uuid-1234',
      accessToken: 'mc-token',
      userType: 'msa',
      msRefreshToken: 'super-secret-refresh-token'
    };
    store.saveAccount(session, fakeSafeStorage);
    const rawAccount = fs.readFileSync(path.join(tmp, 'account.json'), 'utf8');
    assert.ok(!rawAccount.includes('super-secret-refresh-token'), 'refresh token 은 평문으로 저장되지 않는다');
    const parsedRaw = JSON.parse(rawAccount);
    assert.equal(parsedRaw.session.msRefreshToken, undefined, '세션 객체에 refresh token 이 남지 않는다');
    assert.equal(Buffer.from(parsedRaw.encryptedRefreshToken, 'base64').toString('utf8'), 'ENC:super-secret-refresh-token');

    const loadedAccount = new LauncherStore(tmp).loadAccount(fakeSafeStorage);
    assert.equal(loadedAccount.session.username, 'OtterFan_KR');
    assert.equal(loadedAccount.session.msRefreshToken, 'super-secret-refresh-token');

    // 암호화가 불가능한 환경에서는 refresh token 을 저장하지 않는다
    store.saveAccount(session, undefined);
    const noEnc = store.loadAccount(undefined);
    assert.equal(noEnc.session.msRefreshToken, undefined);
    assert.equal(fs.readFileSync(path.join(tmp, 'account.json'), 'utf8').includes('super-secret'), false);

    // 로그아웃
    store.saveAccount(null, fakeSafeStorage);
    assert.equal(fs.existsSync(path.join(tmp, 'account.json')), false);
    assert.equal(new LauncherStore(tmp).loadAccount(fakeSafeStorage).session, null);
  } finally {
    rmDir(tmp);
  }
});
