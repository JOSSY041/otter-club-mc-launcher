/**
 * installer.ts — 멀티 로더 자동 설치 오케스트레이터 (Node/Electron main 용)
 *
 * manifest.minecraft.{version, loader, loaderVersion} 만 보고
 *  - Vanilla / Fabric  : Mojang + Fabric Meta 에서 version JSON·라이브러리·에셋 다운로드
 *  - Forge / NeoForge  : 공식 installer.jar 를 내려받아 `--installClient` 로 무인 설치 후 version JSON 사용
 * 을 처리하고, 실행에 필요한 classpath / natives / assets 경로를 돌려준다.
 */

import * as fsp from 'node:fs/promises';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import extract from 'extract-zip';
import type { Manifest } from './manifest';
import {
  MOJANG_VERSION_MANIFEST_URL,
  assetObjectUrl,
  collectLibraries,
  fabricProfileUrl,
  findInstalledLoaderVersionId,
  findMojangVersionUrl,
  forgeInstalledVersionId,
  forgeInstallerUrl,
  neoforgeInstalledVersionId,
  neoforgeInstallerUrl,
  resolveVersionChain,
} from './loader';
import type { VersionJson } from './launch';

export interface HttpHelper {
  fetchJson(url: string): Promise<any>;
  fetchBuffer(url: string): Promise<Uint8Array>;
}

export function createNodeHttp(timeoutMs = 45000): HttpHelper {
  const get = async (url: string): Promise<Response> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'OTTER-CLUB-Launcher/1.0.0' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} — ${url}`);
      return res;
    } finally {
      clearTimeout(timer);
    }
  };
  return {
    async fetchJson(url: string) {
      const res = await get(url);
      return res.json();
    },
    async fetchBuffer(url: string) {
      const res = await get(url);
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

export interface InstallOptions {
  manifest: Manifest;
  /** 인스턴스 게임 폴더 (versions/, libraries/, assets/ 가 여기 생긴다) */
  gameDir: string;
  http?: HttpHelper;
  javaPath?: string;
  onLog?: (line: string) => void;
  platform?: NodeJS.Platform;
  arch?: string;
  /** Forge/NeoForge installer 실행 (테스트에서 주입 가능) */
  runInstaller?: (javaPath: string, installerJar: string, gameDir: string, onLog?: (l: string) => void) => Promise<void>;
  /** zip 압축 해제 (기본 extract-zip) */
  extractZip?: (zipPath: string, destDir: string) => Promise<void>;
}

export interface InstalledInstance {
  versionJson: VersionJson;
  classpath: string[];
  librariesDir: string;
  nativesDir: string;
  assetsDir: string;
  clientJar: string;
  mainClass: string;
}

function log(opts: { onLog?: (line: string) => void }, line: string): void {
  opts.onLog?.(line);
}

async function exists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

function sha1(data: Uint8Array): string {
  return crypto.createHash('sha1').update(data).digest('hex');
}

async function downloadFile(
  url: string,
  dest: string,
  opts: { http: HttpHelper; sha1?: string; size?: number; onLog?: (l: string) => void; label?: string }
): Promise<void> {
  const { http, onLog } = opts;
  if (await exists(dest)) {
    const stat = await fsp.stat(dest);
    if ((opts.size === undefined || stat.size === opts.size) && stat.size > 0) return;
  }
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const data = await http.fetchBuffer(url);
  if (opts.sha1 && sha1(data).toLowerCase() !== opts.sha1.toLowerCase()) {
    throw new Error(`SHA-1 불일치: ${opts.label ?? url}`);
  }
  if (opts.size !== undefined && data.byteLength !== opts.size) {
    throw new Error(`크기 불일치: ${opts.label ?? url} (${data.byteLength} ≠ ${opts.size})`);
  }
  const tmp = dest + '.part';
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, dest);
  onLog?.(`[설치] ${opts.label ?? path.basename(dest)} (${(data.byteLength / 1024 / 1024).toFixed(1)} MB)`);
}

/** Forge / NeoForge installer.jar 를 무인 설치 모드로 실행한다. */
export function runJavaInstaller(
  javaPath: string,
  installerJar: string,
  gameDir: string,
  onLog?: (l: string) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    log({ onLog }, `[설치] 로더 installer 실행: ${path.basename(installerJar)}`);
    const child = spawn(javaPath, ['-Djava.awt.headless=true', '-jar', installerJar, '--installClient', gameDir], {
      cwd: gameDir,
      windowsHide: true,
    });
    let stderr = '';
    child.stdout?.on('data', (d) => onLog?.(String(d).trimEnd()));
    child.stderr?.on('data', (d) => {
      stderr += String(d);
      onLog?.(String(d).trimEnd());
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`로더 installer 가 실패했습니다 (종료 코드 ${code}): ${stderr.slice(-500)}`));
    });
  });
}

async function listDirs(dir: string): Promise<string[]> {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
}

/**
 * manifest 의 mc/loader 설정에 맞는 버전을 설치(또는 재사용)하고 실행 준비물 경로를 돌려준다.
 */
export async function ensureVersionInstalled(opts: InstallOptions): Promise<InstalledInstance> {
  const { manifest, gameDir } = opts;
  const http = opts.http ?? createNodeHttp();
  const platform = opts.platform ?? process.platform;
  const arch = opts.arch ?? process.arch;
  const extractZip = opts.extractZip ?? ((zipPath: string, destDir: string) => extract(zipPath, { dir: path.resolve(destDir) }));
  const runInstaller = opts.runInstaller ?? runJavaInstaller;
  const { version: mcVersion, loader, loaderVersion } = manifest.minecraft;

  const versionsDir = path.join(gameDir, 'versions');
  const librariesDir = path.join(gameDir, 'libraries');
  const assetsDir = path.join(gameDir, 'assets');
  await fsp.mkdir(versionsDir, { recursive: true });
  await fsp.mkdir(librariesDir, { recursive: true });

  const mojangManifest = await http.fetchJson(MOJANG_VERSION_MANIFEST_URL);
  const fetchMojangVersion = async (id: string): Promise<VersionJson | null> => {
    const url = findMojangVersionUrl(mojangManifest, id);
    if (!url) return null;
    return (await http.fetchJson(url)) as VersionJson;
  };

  let versionJson: VersionJson;

  if (loader === 'vanilla') {
    log(opts, `[설치] Vanilla ${mcVersion} 버전 정보 확인`);
    const base = await fetchMojangVersion(mcVersion);
    if (!base) throw new Error(`Mojang 버전 목록에 ${mcVersion} 이(가) 없습니다.`);
    versionJson = base;
  } else if (loader === 'fabric') {
    log(opts, `[설치] Fabric ${loaderVersion} (MC ${mcVersion}) 프로필 확인`);
    const profileUrl = fabricProfileUrl(mcVersion, loaderVersion ?? '');
    const profile = (await http.fetchJson(profileUrl)) as VersionJson;
    versionJson = await resolveVersionChain(profile, fetchMojangVersion);
  } else {
    // forge / neoforge — installer 로 무인 설치
    const expectedId =
      loader === 'forge' ? forgeInstalledVersionId(mcVersion, loaderVersion ?? '') : neoforgeInstalledVersionId(loaderVersion ?? '');
    let installedId = (await listDirs(versionsDir)).includes(expectedId) ? expectedId : null;
    if (!installedId) {
      const dirs = await listDirs(versionsDir);
      installedId = findInstalledLoaderVersionId(dirs, loader, mcVersion, loaderVersion ?? '');
    }
    if (!installedId) {
      if (!opts.javaPath) throw new Error(`${loader} 설치에는 Java 실행 파일이 필요합니다.`);
      const installerUrl =
        loader === 'forge' ? forgeInstallerUrl(mcVersion, loaderVersion ?? '') : neoforgeInstallerUrl(loaderVersion ?? '');
      const installerJar = path.join(gameDir, 'installers', path.basename(new URL(installerUrl).pathname));
      await downloadFile(installerUrl, installerJar, {
        http,
        onLog: opts.onLog,
        label: `${loader} installer`,
      });
      await runInstaller(opts.javaPath, installerJar, gameDir, opts.onLog);
      installedId = findInstalledLoaderVersionId(await listDirs(versionsDir), loader, mcVersion, loaderVersion ?? '');
      if (!installedId) throw new Error(`${loader} installer 실행 후 버전 폴더를 찾지 못했습니다.`);
    }
    const jsonPath = path.join(versionsDir, installedId, `${installedId}.json`);
    const raw = JSON.parse(await fsp.readFile(jsonPath, 'utf8')) as VersionJson;
    versionJson = await resolveVersionChain(raw, fetchMojangVersion);
  }

  // --- 클라이언트 jar ---
  const clientJar = path.join(versionsDir, mcVersion, `${mcVersion}.jar`);
  const clientDl = versionJson.downloads?.client;
  if (clientDl?.url) {
    await downloadFile(clientDl.url, clientJar, {
      http,
      sha1: clientDl.sha1,
      size: clientDl.size,
      onLog: opts.onLog,
      label: `Minecraft ${mcVersion} 클라이언트`,
    });
  } else if (!(await exists(clientJar))) {
    throw new Error(`클라이언트 jar 다운로드 정보가 없습니다: ${mcVersion}`);
  }

  // --- 라이브러리 ---
  const libs = collectLibraries(versionJson, platform, arch);
  const nativesDir = path.join(versionsDir, versionJson.id, 'natives');
  await fsp.mkdir(nativesDir, { recursive: true });
  const classpath: string[] = [];
  let done = 0;
  for (const lib of libs) {
    const abs = path.join(librariesDir, ...lib.path.split('/'));
    await downloadFile(lib.url, abs, {
      http,
      sha1: lib.sha1,
      size: lib.size,
      onLog: opts.onLog,
      label: lib.name,
    });
    if (lib.native) {
      try {
        await extractZip(abs, nativesDir);
      } catch (err) {
        log(opts, `[경고] 네이티브 압축 해제 실패(${lib.name}): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (lib.inClasspath) classpath.push(abs);
    done++;
    if (done % 25 === 0) log(opts, `[설치] 라이브러리 ${done}/${libs.length} 준비`);
  }
  classpath.push(clientJar);

  // --- 에셋 (사운드/언어) ---
  if (versionJson.assetIndex?.url) {
    const indexId = versionJson.assetIndex.id;
    const indexFile = path.join(assetsDir, 'indexes', `${indexId}.json`);
    await downloadFile(versionJson.assetIndex.url, indexFile, {
      http,
      sha1: versionJson.assetIndex.sha1,
      size: versionJson.assetIndex.size,
      onLog: opts.onLog,
      label: `에셋 인덱스 ${indexId}`,
    });
    try {
      const index = JSON.parse(await fsp.readFile(indexFile, 'utf8')) as {
        objects?: Record<string, { hash: string; size: number }>;
      };
      const objects = Object.values(index.objects ?? {});
      log(opts, `[설치] 에셋 ${objects.length}개 확인`);
      let missing = 0;
      for (const obj of objects) {
        const dest = path.join(assetsDir, 'objects', obj.hash.slice(0, 2), obj.hash);
        if (!(await exists(dest))) missing++;
      }
      if (missing > 0) log(opts, `[설치] 에셋 ${missing}개 다운로드 중…`);
      let cursor = 0;
      const worker = async (): Promise<void> => {
        while (cursor < objects.length) {
          const obj = objects[cursor++];
          const dest = path.join(assetsDir, 'objects', obj.hash.slice(0, 2), obj.hash);
          if (await exists(dest)) continue;
          await downloadFile(assetObjectUrl(obj.hash), dest, {
            http,
            sha1: obj.hash,
            size: obj.size,
            label: `asset ${obj.hash.slice(0, 8)}`,
          });
        }
      };
      await Promise.all(Array.from({ length: 8 }, () => worker().catch((err) => log(opts, `[경고] 에셋 다운로드 실패: ${String(err)}`))));
    } catch (err) {
      log(opts, `[경고] 에셋 인덱스 처리 실패: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return {
    versionJson,
    classpath,
    librariesDir,
    nativesDir,
    assetsDir,
    clientJar,
    mainClass: versionJson.mainClass,
  };
}
