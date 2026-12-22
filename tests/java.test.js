'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  parseMcVersion,
  compareMcVersions,
  requiredJavaMajor,
  parseJavaVersionOutput,
  pickJava,
  adoptiumDownloadUrl,
  adoptiumPlatform,
  adoptiumWebsiteUrl,
  candidateJavaPatterns,
  detectJavaInstallations,
  expandGlob,
  findJavaInDir,
  javaExecutableName
} = require('../dist/main/java.js');
const { mkTmp, rmDir } = require('./helpers');

test('parseMcVersion / compareMcVersions', () => {
  assert.deepEqual(parseMcVersion('1.21.1'), { kind: 'release', major: 1, minor: 21, patch: 1, raw: '1.21.1' });
  assert.equal(parseMcVersion('1.20').patch, 0);
  assert.equal(parseMcVersion('26.1').major, 26);
  assert.equal(parseMcVersion('25w14a').kind, 'snapshot');
  assert.equal(parseMcVersion('26w02a').minor, 26);
  assert.ok(compareMcVersions('1.21.1', '1.20.6') > 0);
  assert.ok(compareMcVersions('1.20.4', '1.20.5') < 0);
  assert.equal(compareMcVersions('1.21.1', '1.21.1'), 0);
  assert.ok(compareMcVersions('26.1', '1.21.1') > 0);
  assert.ok(compareMcVersions('26w02a', '25w14a') > 0);
});

test('requiredJavaMajor: MC 버전별 Java 8 / 17 / 21 / 25', () => {
  assert.equal(requiredJavaMajor('1.16.5'), 8);
  assert.equal(requiredJavaMajor('1.12.2'), 8);
  assert.equal(requiredJavaMajor('1.17'), 17);
  assert.equal(requiredJavaMajor('1.18.2'), 17);
  assert.equal(requiredJavaMajor('1.19.4'), 17);
  assert.equal(requiredJavaMajor('1.20'), 17);
  assert.equal(requiredJavaMajor('1.20.4'), 17);
  assert.equal(requiredJavaMajor('1.20.5'), 21);
  assert.equal(requiredJavaMajor('1.20.6'), 21);
  assert.equal(requiredJavaMajor('1.21.1'), 21);
  assert.equal(requiredJavaMajor('1.21.10'), 21);
  assert.equal(requiredJavaMajor('25w14a'), 21);
  assert.equal(requiredJavaMajor('26.1'), 25);
  assert.equal(requiredJavaMajor('26w02a'), 25);
  // 매니페스트에 javaVersion 이 있으면 우선
  assert.equal(requiredJavaMajor('1.21.1', 17), 17);
  assert.equal(requiredJavaMajor('1.16.5', 21), 21);
});

test('parseJavaVersionOutput: 여러 벤더의 java -version 파싱', () => {
  const cases = [
    ['openjdk version "21.0.2" 2024-01-16\nOpenJDK Runtime Environment Temurin-21.0.2+13 (build 21.0.2+13-LTS)\nOpenJDK 64-Bit Server VM Temurin-21.0.2+13', 21, '21.0.2', 'Adoptium Temurin'],
    ['java version "1.8.0_401"\nJava(TM) SE Runtime Environment (build 1.8.0_401-b10)', 8, '1.8.0_401', 'Oracle Java'],
    ['openjdk version "25" 2025-09-16\nOpenJDK Runtime Environment Microsoft-12345 (build 25+36)', 25, '25', 'Microsoft OpenJDK'],
    ['openjdk version "17.0.10" 2024-01-16 LTS\nOpenJDK Runtime Environment Zulu17.48+15-CA', 17, '17.0.10', 'Azul Zulu'],
    ['openjdk version "21.0.5" 2024-10-15 LTS\nOpenJDK Runtime Environment Corretto-21.0.5.11.1', 21, '21.0.5', 'Amazon Corretto']
  ];
  for (const [out, major, version, vendor] of cases) {
    const parsed = parseJavaVersionOutput(out);
    assert.equal(parsed.major, major);
    assert.equal(parsed.version, version);
    assert.equal(parsed.vendor, vendor);
  }
  assert.equal(parseJavaVersionOutput('not a java output'), null);
  assert.equal(parseJavaVersionOutput(''), null);
});

test('pickJava: 정확 일치 우선 → 이상 중 최소 → 없으면 최고 버전', () => {
  const list = [
    { path: 'j17', version: '17.0.9', major: 17 },
    { path: 'j21', version: '21.0.2', major: 21 },
    { path: 'j25', version: '25', major: 25 }
  ];
  assert.equal(pickJava(list, 21).path, 'j21');
  assert.equal(pickJava(list, 17).path, 'j17');
  // 요구 19 → 이상 중 최소인 21
  assert.equal(pickJava(list, 19).path, 'j21');
  // 요구 26 → 이상 없음 → 최고 버전 반환 (경고용)
  assert.equal(pickJava(list, 26).path, 'j25');
  assert.equal(pickJava([], 21), null);
});

test('Adoptium URL / 플랫폼 매핑', () => {
  assert.equal(adoptiumDownloadUrl(21, 'windows', 'x64'), 'https://api.adoptium.net/v3/binary/latest/21/ga/windows/x64/jdk/hotspot/normal/eclipse');
  assert.equal(adoptiumDownloadUrl(17, 'linux', 'aarch64'), 'https://api.adoptium.net/v3/binary/latest/17/ga/linux/aarch64/jdk/hotspot/normal/eclipse');
  assert.deepEqual(adoptiumPlatform('win32', 'x64'), { os: 'windows', arch: 'x64' });
  assert.deepEqual(adoptiumPlatform('darwin', 'arm64'), { os: 'mac', arch: 'aarch64' });
  assert.deepEqual(adoptiumPlatform('linux', 'x64'), { os: 'linux', arch: 'x64' });
  assert.match(adoptiumWebsiteUrl(21), /adoptium\.net.*version=21/);
  assert.equal(javaExecutableName('win32'), 'java.exe');
  assert.equal(javaExecutableName('linux'), 'java');
});

test('detectJavaInstallations: 후보 폴더 스캔 + 가짜 버전 실행으로 필터링', async () => {
  const tmp = mkTmp();
  try {
    const jdk21 = path.join(tmp, 'Eclipse Adoptium', 'jdk-21.0.5+11', 'bin');
    const jdk17 = path.join(tmp, 'Java', 'jdk-17.0.12', 'bin');
    const broken = path.join(tmp, 'Broken', 'jdk-99', 'bin');
    fs.mkdirSync(jdk21, { recursive: true });
    fs.mkdirSync(jdk17, { recursive: true });
    fs.mkdirSync(broken, { recursive: true });
    const exe = javaExecutableName(process.platform);
    fs.writeFileSync(path.join(jdk21, exe), '');
    fs.writeFileSync(path.join(jdk17, exe), '');
    fs.writeFileSync(path.join(broken, exe), '');

    const fakeRun = async (javaExe) => {
      if (javaExe.includes('jdk-21')) return 'openjdk version "21.0.5" 2024-10-15 LTS\nOpenJDK Runtime Environment Temurin-21.0.5+11';
      if (javaExe.includes('jdk-17')) return 'openjdk version "17.0.12" 2024-07-16\nOpenJDK Runtime Environment Temurin-17.0.12+7';
      if (javaExe.includes('jdk-99')) throw new Error('exec format error');
      throw new Error('not found');
    };

    const found = await detectJavaInstallations({
      env: { PATH: '', ProgramFiles: tmp, HOME: tmp },
      platform: process.platform,
      runtimeDir: undefined,
      extraDirs: [path.join(tmp, 'Eclipse Adoptium'), path.join(tmp, 'Java'), path.join(tmp, 'Broken')],
      runVersion: fakeRun
    });
    const majors = found.map((j) => j.major).sort((a, b) => a - b);
    assert.deepEqual(majors, [17, 21]);
    assert.ok(found.some((j) => j.major === 21 && j.vendor === 'Adoptium Temurin'));
    assert.equal(pickJava(found, 21).major, 21);
    assert.equal(pickJava(found, 17).major, 17);
  } finally {
    rmDir(tmp);
  }
});

test('candidateJavaPatterns / expandGlob / findJavaInDir', () => {
  const tmp = mkTmp();
  try {
    const exe = javaExecutableName(process.platform);
    const nested = path.join(tmp, 'jdk-21.0.9+2', 'bin');
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(nested, exe), 'binary');

    const patterns = candidateJavaPatterns({ platform: process.platform, env: { HOME: tmp }, runtimeDir: tmp });
    assert.ok(patterns.some((p) => p.includes('jdk-*')));
    const expanded = expandGlob(path.join(tmp, 'jdk-*', 'bin', exe));
    assert.deepEqual(expanded.map((p) => path.normalize(p)), [path.normalize(path.join(nested, exe))]);

    // 압축 해제 직후(jdk-21.0.9+2 폴더 하나만 있는 경우)와 바로 bin 이 있는 경우 모두 감지
    assert.equal(findJavaInDir(tmp, process.platform), path.join(nested, exe));
    const flat = path.join(tmp, 'flat');
    fs.mkdirSync(path.join(flat, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(flat, 'bin', exe), 'binary');
    assert.equal(findJavaInDir(flat, process.platform), path.join(flat, 'bin', exe));
    assert.equal(findJavaInDir(path.join(tmp, 'does-not-exist'), process.platform), null);
  } finally {
    rmDir(tmp);
  }
});
