/**
 * java.ts — Minecraft 버전별 Java 요구사항 판정, 설치된 Java 자동 탐지, Adoptium 안내/다운로드
 * Electron 의존 없음 (파일 시스템/실행 함수 주입 가능 → 단위 테스트 가능)
 */

import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import { execFile } from 'node:child_process';

export interface JavaInstallation {
  /** java 실행 파일 절대 경로 (또는 PATH 의 'java') */
  path: string;
  /** 예: "21.0.2" */
  version: string;
  /** Major 버전: 8, 17, 21, 25 … */
  major: number;
  vendor?: string;
  source?: string;
}

export interface McVersionInfo {
  kind: 'release' | 'snapshot' | 'unknown';
  major: number;
  minor: number;
  patch: number;
  raw: string;
}

/** "1.21.1", "1.20.5", "26.1", "26w02a", "25w14a" 같은 MC 버전 문자열을 해석한다. */
export function parseMcVersion(raw: string): McVersionInfo {
  const v = String(raw ?? '').trim();
  const snapshot = /^(\d{2})w(\d{2})[a-z]$/i.exec(v) ?? /^(\d{2})w(\d{2})[a-z]-?.*$/i.exec(v);
  if (snapshot) {
    // 스냅샷은 연도 2자리(24w, 25w, 26w…)만 신뢰한다.
    return { kind: 'snapshot', major: 0, minor: Number(snapshot[1]), patch: Number(snapshot[2]), raw: v };
  }
  const rel = /^(\d+)\.(\d+)(?:\.(\d+))?/i.exec(v);
  if (rel) {
    return {
      kind: 'release',
      major: Number(rel[1]),
      minor: Number(rel[2]),
      patch: rel[3] ? Number(rel[3]) : 0,
      raw: v,
    };
  }
  return { kind: 'unknown', major: 0, minor: 0, patch: 0, raw: v };
}

/** a < b → 음수, a === b → 0, a > b → 양수 */
export function compareMcVersions(a: string, b: string): number {
  const va = parseMcVersion(a);
  const vb = parseMcVersion(b);
  if (va.kind === 'snapshot' && vb.kind === 'snapshot') {
    return va.minor * 100 + va.patch - (vb.minor * 100 + vb.patch);
  }
  if (va.kind === 'snapshot') return 1; // 스냅샷은 최신 취급
  if (vb.kind === 'snapshot') return -1;
  return va.major * 1_000_000 + va.minor * 1_000 + va.patch - (vb.major * 1_000_000 + vb.minor * 1_000 + vb.patch);
}

/**
 * MC 버전에 맞는 Java major 버전을 돌려준다.
 *  - 1.16 이하            → Java 8
 *  - 1.17 ~ 1.20.4        → Java 17
 *  - 1.20.5 ~ 1.21.x      → Java 21
 *  - 26.x (2026년 이후 연도형 버전) / 26w.. 스냅샷 → Java 25
 */
export function requiredJavaMajor(mcVersion: string, override?: number): number {
  if (override !== undefined && override !== null && Number.isFinite(Number(override))) {
    return Number(override);
  }
  const v = parseMcVersion(mcVersion);
  if (v.kind === 'snapshot') {
    // 26w.. 이상 스냅샷은 Java 25, 그 이전(24w/25w)은 Java 21
    return v.minor >= 26 ? 25 : 21;
  }
  if (v.kind === 'unknown') return 21;
  if (v.major >= 26) return 25; // 2026년부터의 연도형 버전 (예: 26.1)
  if (v.major === 1) {
    if (v.minor > 20) return 21; // 1.21+
    if (v.minor === 20) return v.patch >= 5 ? 21 : 17; // 1.20.5+ 는 Java 21, 1.20~1.20.4 는 Java 17
    if (v.minor >= 17) return 17; // 1.17 ~ 1.19.x
    return 8; // 1.16.5 이하
  }
  return 21;
}

/**
 * `java -version` 출력(표준 오류로 나옴)을 파싱한다.
 * 예)
 *   openjdk version "21.0.2" 2024-01-16
 *   java version "1.8.0_401"
 *   openjdk version "25" 2025-09-16
 */
export function parseJavaVersionOutput(output: string): { major: number; version: string; vendor?: string } | null {
  const text = String(output ?? '');
  const m = /version\s+"([^"]+)"/i.exec(text);
  if (!m) return null;
  const version = m[1].trim();
  const parts = version.split(/[._+-]/);
  let major = Number(parts[0]);
  if (parts[0] === '1' && parts.length > 1) major = Number(parts[1]);
  if (!Number.isFinite(major) || major <= 0) return null;
  let vendor: string | undefined;
  if (/temurin|adoptium/i.test(text)) vendor = 'Adoptium Temurin';
  else if (/zulu/i.test(text)) vendor = 'Azul Zulu';
  else if (/corretto/i.test(text)) vendor = 'Amazon Corretto';
  else if (/microsoft/i.test(text)) vendor = 'Microsoft OpenJDK';
  else if (/liberica/i.test(text)) vendor = 'BellSoft Liberica';
  else if (/graal/i.test(text)) vendor = 'GraalVM';
  else if (/openjdk/i.test(text)) vendor = 'OpenJDK';
  else if (/java\(tm\)/i.test(text)) vendor = 'Oracle Java';
  return { major, version, vendor };
}

export function javaExecutableName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'java.exe' : 'java';
}

/** 테스트/실제 환경에서 `java -version` 을 실행해 출력 문자열을 얻는다. */
export function runJavaVersion(javaExe: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(javaExe, ['-version'], { timeout: 8000, windowsHide: true }, (err, _stdout, stderr) => {
      // java -version 은 항상 stderr 로 출력되며 종료코드 0
      if (err && !stderr) reject(err);
      else resolve(`${stderr ?? ''}\n${_stdout ?? ''}`);
    });
  });
}

/** 간단한 glob(세그먼트 단위 '*') 확장. 존재하는 경로만 돌려준다. */
export function expandGlob(pattern: string): string[] {
  const normalized = pattern.replace(/\\/g, '/');
  const segs = normalized.split('/');
  const starIdx = segs.findIndex((s) => s.includes('*'));
  if (starIdx === -1) return [pattern];
  const base = segs.slice(0, starIdx).join('/') || (normalized.startsWith('/') ? '/' : '.');
  const rest = segs.slice(starIdx);
  const firstPattern = rest[0];
  const re = new RegExp('^' + firstPattern.split('*').map(escapeRegExp).join('.*') + '$', 'i');
  let entries: string[];
  try {
    entries = fs.readdirSync(base);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const ent of entries) {
    if (!re.test(ent)) continue;
    const nextPattern = [base.replace(/\/$/, ''), ent, ...rest.slice(1)].join('/');
    if (rest.length === 1) out.push(nextPattern);
    else out.push(...expandGlob(nextPattern));
  }
  return out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface CandidatePathOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  /** 런처가 자동 다운로드해 둔 runtime 폴더 (예: <userData>/runtime) */
  runtimeDir?: string;
  /** 추가로 탐색할 폴더들 (테스트용) */
  extraDirs?: string[];
}

/** 운영체제별 Java 설치 후보 경로 패턴을 만든다. */
export function candidateJavaPatterns(opts: CandidatePathOptions = {}): string[] {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const exe = javaExecutableName(platform);
  const patterns: string[] = [];

  if (env.JAVA_HOME) {
    patterns.push(path.join(env.JAVA_HOME, 'bin', exe));
  }
  if (opts.runtimeDir) {
    patterns.push(path.join(opts.runtimeDir, 'jdk-*', 'bin', exe));
    patterns.push(path.join(opts.runtimeDir, 'jdk-*', '*', 'bin', exe));
  }
  if (platform === 'win32') {
    const pf = env.ProgramFiles ?? 'C:\\Program Files';
    const pf86 = env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
    const localApp = env.LOCALAPPDATA ?? '';
    patterns.push(path.join(pf, 'Java', 'jdk-*', 'bin', exe));
    patterns.push(path.join(pf, 'Eclipse Adoptium', 'jdk-*', 'bin', exe));
    patterns.push(path.join(pf, 'AdoptOpenJDK', 'jdk-*', 'bin', exe));
    patterns.push(path.join(pf, 'Microsoft', 'jdk-*', 'bin', exe));
    patterns.push(path.join(pf, 'Zulu', 'zulu-*', 'bin', exe));
    patterns.push(path.join(pf, 'BellSoft', 'LibericaJDK-*', 'bin', exe));
    patterns.push(path.join(pf, 'Amazon Corretto', '*', 'bin', exe));
    if (localApp) {
      patterns.push(path.join(localApp, 'Programs', 'Eclipse Adoptium', 'jdk-*', 'bin', exe));
      patterns.push(path.join(localApp, 'Programs', 'Microsoft', 'jdk-*', 'bin', exe));
      patterns.push(path.join(localApp, 'Programs', 'Java', 'jdk-*', 'bin', exe));
      patterns.push(path.join(localApp, 'Programs', 'Zulu', 'zulu-*', 'bin', exe));
      // Mojang 공식 런처가 내려받은 런타임
      patterns.push(path.join(env.APPDATA ?? '', '.minecraft', 'runtime', '*', 'windows-x64', '*', 'bin', exe));
    }
    patterns.push(path.join(pf86, 'Java', 'jdk*', 'bin', exe));
    // PATH
    const pathEnv = env.PATH ?? env.Path ?? '';
    for (const dir of pathEnv.split(';')) {
      if (dir.trim()) patterns.push(path.join(dir.trim(), exe));
    }
  } else if (platform === 'darwin') {
    patterns.push('/Library/Java/JavaVirtualMachines/*/Contents/Home/bin/' + exe);
    patterns.push('/System/Library/Java/JavaVirtualMachines/*/Contents/Home/bin/' + exe);
    patterns.push(path.join(env.HOME ?? '', 'Library', 'Java', 'JavaVirtualMachines', '*', 'Contents', 'Home', 'bin', exe));
    patterns.push('/opt/homebrew/opt/openjdk*/bin/' + exe);
    patterns.push('/usr/local/opt/openjdk*/bin/' + exe);
    patterns.push('/usr/bin/' + exe);
  } else {
    patterns.push('/usr/lib/jvm/*/bin/' + exe);
    patterns.push('/usr/lib/jvm/*/jre/bin/' + exe);
    patterns.push('/usr/bin/' + exe);
    patterns.push('/opt/java/*/bin/' + exe);
  }
  for (const d of opts.extraDirs ?? []) {
    patterns.push(path.join(d, exe));
    patterns.push(path.join(d, '*', 'bin', exe));
  }
  // 중복 제거
  return Array.from(new Set(patterns));
}

export interface DetectOptions extends CandidatePathOptions {
  /** java 실행 파일 → `java -version` 출력. 기본 runJavaVersion */
  runVersion?: (javaExe: string) => Promise<string>;
}

/** 후보 경로를 모두 검사해 실제로 실행 가능한 Java 설치 목록을 돌려준다. */
export async function detectJavaInstallations(opts: DetectOptions = {}): Promise<JavaInstallation[]> {
  const platform = opts.platform ?? process.platform;
  const patterns = candidateJavaPatterns(opts);
  const runVersion = opts.runVersion ?? runJavaVersion;
  const seen = new Set<string>();
  const candidates: { path: string; source: string }[] = [];

  for (const pattern of patterns) {
    if (pattern.includes('*')) {
      for (const p of expandGlob(pattern)) {
        candidates.push({ path: p, source: 'scan' });
      }
    } else {
      candidates.push({ path: pattern, source: pattern === 'java' || pattern.endsWith(path.sep + 'java') || pattern.endsWith(path.sep + 'java.exe') ? 'path' : 'env' });
    }
  }
  // PATH 의 'java' 도 시도 (execFile 이 PATH 에서 찾음)
  candidates.push({ path: 'java', source: 'path' });

  const results: JavaInstallation[] = [];
  for (const cand of candidates) {
    const key = cand.path.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    // 'java' 가 아닌 절대 경로 후보는 존재 여부 먼저 확인
    if (cand.path !== 'java') {
      try {
        await fsp.access(cand.path);
      } catch {
        continue;
      }
    }
    try {
      const output = await runVersion(cand.path);
      const parsed = parseJavaVersionOutput(output);
      if (!parsed) continue;
      results.push({
        path: cand.path,
        version: parsed.version,
        major: parsed.major,
        vendor: parsed.vendor,
        source: cand.source,
      });
    } catch {
      /* 실행 불가 → 건너뜀 */
    }
  }
  // 중복 경로(대소문자/심볼릭) 제거 후 major 내림차순
  results.sort((a, b) => b.major - a.major || a.path.localeCompare(b.path));
  return results;
}

/** 요구 major 와 정확히 일치하는 설치를 우선 선택하고, 없으면 요구 이상 중 가장 낮은 버전 → 가장 높은 버전 순. */
export function pickJava(installations: JavaInstallation[], requiredMajor: number): JavaInstallation | null {
  if (installations.length === 0) return null;
  const exact = installations.filter((j) => j.major === requiredMajor);
  if (exact.length > 0) return exact[0];
  const higher = installations.filter((j) => j.major > requiredMajor).sort((a, b) => a.major - b.major);
  if (higher.length > 0) return higher[0];
  // 요구보다 낮은 것밖에 없으면 가장 높은 것 (사용자에게 경고와 함께)
  return [...installations].sort((a, b) => b.major - a.major)[0];
}

export type AdoptiumOs = 'windows' | 'mac' | 'linux';
export type AdoptiumArch = 'x64' | 'aarch64';

export function adoptiumPlatform(platform: NodeJS.Platform = process.platform, arch: string = process.arch): { os: AdoptiumOs; arch: AdoptiumArch } {
  const os: AdoptiumOs = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'mac' : 'linux';
  const a: AdoptiumArch = arch === 'arm64' ? 'aarch64' : 'x64';
  return { os, arch: a };
}

/** Adoptium 공식 API 다운로드 URL (리다이렉트되어 실제 zip 을 준다). */
export function adoptiumDownloadUrl(major: number, os: AdoptiumOs, arch: AdoptiumArch): string {
  return `https://api.adoptium.net/v3/binary/latest/${major}/ga/${os}/${arch}/jdk/hotspot/normal/eclipse`;
}

export function adoptiumWebsiteUrl(major: number): string {
  return `https://adoptium.net/temurin/releases/?version=${major}&os=windows&arch=x64&package=jdk`;
}

/** 압축 해제된 폴더에서 java 실행 파일을 찾는다 (Adoptium zip 은 jdk-21.0.x+13/ 폴더 하나를 포함). */
export function findJavaInDir(rootDir: string, platform: NodeJS.Platform = process.platform): string | null {
  const exe = javaExecutableName(platform);
  const direct = path.join(rootDir, 'bin', exe);
  if (fs.existsSync(direct)) return direct;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const cand = path.join(rootDir, ent.name, 'bin', exe);
    if (fs.existsSync(cand)) return cand;
  }
  return null;
}
