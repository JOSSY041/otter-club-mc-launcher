/**
 * sync.ts — SHA-256 기반 모드팩 동기화 엔진 (Electron 의존 없음: 단위 테스트 가능)
 *
 * 실행 흐름:
 *   1. 매니페스트의 각 파일에 대해 로컬 SHA-256 을 계산(또는 캐시 사용)해 변경분만 다운로드
 *   2. downloads/받은 바이트는 .part 임시 파일에 쓰고 SHA-256·크기를 검증한 뒤 원자적 rename
 *   3. managedDirs(mods, config, resourcepacks, shaderpacks) 안에서 매니페스트에 없는 구버전 파일은 자동 삭제
 *   4. 결과를 sync-state.json 캐시에 기록해 다음 실행을 빠르게 함
 */

import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import {
  findStalePaths,
  isManagedPath,
  normalizePath,
  resolveFileUrl,
  type Manifest,
  type ManifestFile,
} from './manifest';

export type Fetcher = (url: string) => Promise<Uint8Array>;

export interface SyncProgressEvent {
  phase: 'start' | 'verify' | 'download' | 'delete' | 'done';
  path?: string;
  index?: number;
  total?: number;
  bytesDone?: number;
  bytesTotal?: number;
  message?: string;
}

export interface SyncOptions {
  manifest: Manifest;
  /** 절대 URL 로 해석된 files.baseUrl */
  resolvedBaseUrl: string;
  gameDir: string;
  fetcher: Fetcher;
  onProgress?: (ev: SyncProgressEvent) => void;
  /** true면 캐시를 무시하고 모든 로컬 파일을 다시 해시한다 (무결성 재검사 버튼) */
  verifyAll?: boolean;
  retries?: number;
  /** state 파일 이름 (기본 sync-state.json, 게임 폴더 기준) */
  stateFile?: string;
}

export interface SyncFailure {
  path: string;
  error: string;
}

export interface SyncResult {
  downloaded: string[];
  skipped: string[];
  deleted: string[];
  failed: SyncFailure[];
  bytesDownloaded: number;
  totalBytes: number;
  verifyAll: boolean;
}

interface StateEntry {
  sha256: string;
  size: number;
  mtimeMs: number;
}
interface SyncState {
  files: Record<string, StateEntry>;
  updatedAt: string;
  manifestVersion?: string;
}

export function sha256Hex(data: Uint8Array | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/** gameDir 안에 안전하게 머무는 절대 경로를 만든다. (경로 탈출 방지) */
export function joinSafe(gameDir: string, relPath: string): string {
  const normalized = normalizePath(relPath);
  const root = path.resolve(gameDir);
  const target = path.resolve(root, ...normalized.split('/'));
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (target !== root && !target.startsWith(rootWithSep)) {
    throw new Error(`게임 폴더 밖의 경로는 접근할 수 없습니다: ${relPath}`);
  }
  return target;
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

function sameSha(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

async function loadState(statePath: string): Promise<SyncState> {
  try {
    const raw = JSON.parse(await fsp.readFile(statePath, 'utf8'));
    if (raw && typeof raw === 'object' && raw.files && typeof raw.files === 'object') {
      return raw as SyncState;
    }
  } catch {
    /* 손상/없음 → 빈 상태 */
  }
  return { files: {}, updatedAt: new Date().toISOString() };
}

async function saveState(statePath: string, state: SyncState): Promise<void> {
  const tmp = statePath + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(state, null, 2), 'utf8');
  await fsp.rename(tmp, statePath);
}

/** 로컬 파일이 매니페스트 항목과 일치하는지 확인한다. */
async function isLocalFileUpToDate(
  item: ManifestFile,
  absolutePath: string,
  cached: StateEntry | undefined,
  verifyAll: boolean
): Promise<boolean> {
  let stat: fs.Stats;
  try {
    stat = await fsp.stat(absolutePath);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  if (stat.size !== item.size) return false;

  // 캐시 히트: 크기·mtime 이 같고 캐시된 해시가 매니페스트 해시와 같으면 재해시 생략
  if (!verifyAll && cached && cached.size === item.size && cached.mtimeMs === stat.mtimeMs && sameSha(cached.sha256, item.sha256)) {
    return true;
  }
  const actual = await sha256File(absolutePath);
  if (!sameSha(actual, item.sha256)) return false;
  cached && ((cached.sha256 = actual), (cached.size = item.size), (cached.mtimeMs = stat.mtimeMs));
  return true;
}

async function downloadOne(
  item: ManifestFile,
  absolutePath: string,
  url: string,
  fetcher: Fetcher,
  retries: number,
  onRetry?: (attempt: number, error: Error) => void
): Promise<number> {
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const data = await fetcher(url);
      const buf = Buffer.from(data);
      if (buf.length !== item.size) {
        throw new Error(`파일 크기 불일치 (${buf.length} bytes ≠ 기대값 ${item.size} bytes)`);
      }
      const hash = sha256Hex(buf);
      if (!sameSha(hash, item.sha256)) {
        throw new Error(`SHA-256 불일치 (받은 파일이 손상되었거나 매니페스트가 최신이 아닙니다: ${hash.slice(0, 12)}…)`);
      }
      await fsp.mkdir(path.dirname(absolutePath), { recursive: true });
      const partPath = absolutePath + '.part';
      await fsp.writeFile(partPath, buf);
      await fsp.rename(partPath, absolutePath);
      return buf.length;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      try {
        await fsp.unlink(absolutePath + '.part');
      } catch {
        /* ignore */
      }
      if (attempt < retries) onRetry?.(attempt, lastError);
    }
  }
  throw lastError ?? new Error('다운로드 실패');
}

/** managedDirs 하위의 모든 파일(상대 경로)을 재귀적으로 나열한다. */
export async function listManagedFiles(gameDir: string, managedDirs: string[]): Promise<string[]> {
  const result: string[] = [];
  async function walk(relDir: string): Promise<void> {
    const abs = path.join(gameDir, ...relDir.split('/'));
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const rel = `${relDir}/${ent.name}`;
      if (ent.isDirectory()) {
        await walk(rel);
      } else if (ent.isFile()) {
        result.push(rel);
      }
    }
  }
  for (const dir of managedDirs) {
    await walk(dir);
  }
  return result.sort();
}

async function pruneEmptyDirs(gameDir: string, dirs: string[]): Promise<void> {
  async function prune(abs: string): Promise<boolean> {
    let entries: fs.Dirent[];
    try {
      entries = await fsp.readdir(abs, { withFileTypes: true });
    } catch {
      return false;
    }
    let remaining = entries.length;
    for (const ent of entries) {
      if (ent.isDirectory()) {
        const removed = await prune(path.join(abs, ent.name));
        if (removed) remaining--;
      }
    }
    if (remaining === 0) {
      try {
        await fsp.rmdir(abs);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
  for (const d of dirs) {
    await prune(path.join(gameDir, ...normalizePath(d).split('/')));
  }
}

/**
 * 매니페스트와 게임 폴더를 동기화한다.
 * 다운로드 실패는 failed 에 기록하고 나머지 파일은 계속 진행한다.
 */
export async function syncManifest(options: SyncOptions): Promise<SyncResult> {
  const { manifest, resolvedBaseUrl, gameDir, fetcher, onProgress } = options;
  const verifyAll = Boolean(options.verifyAll);
  const retries = Math.max(1, options.retries ?? 2);
  const statePath = path.join(gameDir, options.stateFile ?? 'sync-state.json');
  const items = manifest.files.items;
  const totalBytes = items.reduce((sum, f) => sum + f.size, 0);

  await fsp.mkdir(gameDir, { recursive: true });
  const state = await loadState(statePath);
  const nextState: SyncState = { files: {}, updatedAt: new Date().toISOString(), manifestVersion: manifest.version };

  const result: SyncResult = {
    downloaded: [],
    skipped: [],
    deleted: [],
    failed: [],
    bytesDownloaded: 0,
    totalBytes,
    verifyAll,
  };

  onProgress?.({ phase: 'start', total: items.length, bytesTotal: totalBytes });

  // 1) 각 파일 검사/다운로드
  let bytesDone = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    let absolutePath: string;
    try {
      absolutePath = joinSafe(gameDir, item.path);
    } catch (err) {
      result.failed.push({ path: item.path, error: err instanceof Error ? err.message : String(err) });
      continue;
    }

    onProgress?.({ phase: 'verify', path: item.path, index: i, total: items.length, bytesDone, bytesTotal: totalBytes });

    try {
      const cached = state.files[item.path];
      const upToDate = await isLocalFileUpToDate(item, absolutePath, cached, verifyAll);
      if (upToDate) {
        const stat = await fsp.stat(absolutePath);
        nextState.files[item.path] = { sha256: item.sha256, size: item.size, mtimeMs: stat.mtimeMs };
        result.skipped.push(item.path);
        bytesDone += item.size;
        onProgress?.({ phase: 'verify', path: item.path, index: i + 1, total: items.length, bytesDone, bytesTotal: totalBytes });
        continue;
      }

      onProgress?.({ phase: 'download', path: item.path, index: i, total: items.length, bytesDone, bytesTotal: totalBytes });
      const url = resolveFileUrl(item, resolvedBaseUrl);
      const bytes = await downloadOne(item, absolutePath, url, fetcher, retries);
      const stat = await fsp.stat(absolutePath);
      nextState.files[item.path] = { sha256: item.sha256, size: item.size, mtimeMs: stat.mtimeMs };
      result.downloaded.push(item.path);
      result.bytesDownloaded += bytes;
      bytesDone += item.size;
      onProgress?.({ phase: 'download', path: item.path, index: i + 1, total: items.length, bytesDone, bytesTotal: totalBytes });
    } catch (err) {
      result.failed.push({ path: item.path, error: err instanceof Error ? err.message : String(err) });
      // 실패한 파일은 캐시에 남기지 않는다 (기존 파일이 있었다면 그 상태 유지)
      if (state.files[item.path]) nextState.files[item.path] = state.files[item.path];
      bytesDone += item.size;
    }
  }

  // 2) 구버전 파일 자동 정리
  const localFiles = await listManagedFiles(gameDir, manifest.managedDirs);
  const stale = findStalePaths(manifest, localFiles);
  // managedDirs 밖의 명시적 delete 항목 포함 (이미 localFiles 에 없을 수도 있음)
  for (const dp of stale) {
    let abs: string;
    try {
      abs = joinSafe(gameDir, dp);
    } catch {
      continue;
    }
    try {
      await fsp.unlink(abs);
      result.deleted.push(dp);
      onProgress?.({ phase: 'delete', path: dp, message: `구버전 파일 삭제: ${dp}` });
    } catch (err: any) {
      if (err && err.code !== 'ENOENT') {
        result.failed.push({ path: dp, error: `삭제 실패: ${err.message ?? String(err)}` });
      }
    }
  }
  // 남아 있는 .part 임시 파일 정리
  const leftoverParts = (await listManagedFiles(gameDir, manifest.managedDirs)).filter((f) => f.endsWith('.part'));
  for (const part of leftoverParts) {
    try {
      await fsp.unlink(joinSafe(gameDir, part));
    } catch {
      /* ignore */
    }
  }
  await pruneEmptyDirs(gameDir, manifest.managedDirs);

  // 3) 성공한 항목만 상태 파일에 기록 (삭제된 파일은 제거)
  for (const item of items) {
    if (!nextState.files[item.path]) {
      try {
        const abs = joinSafe(gameDir, item.path);
        const stat = await fsp.stat(abs);
        if (stat.isFile()) nextState.files[item.path] = { sha256: item.sha256, size: item.size, mtimeMs: stat.mtimeMs };
      } catch {
        /* ignore */
      }
    }
  }
  await saveState(statePath, nextState);

  onProgress?.({
    phase: 'done',
    index: items.length,
    total: items.length,
    bytesDone: totalBytes,
    bytesTotal: totalBytes,
    message: `완료: 다운로드 ${result.downloaded.length} · 최신 ${result.skipped.length} · 삭제 ${result.deleted.length} · 실패 ${result.failed.length}`,
  });

  return result;
}

/** 게임 폴더의 managed 파일 중 매니페스트에 없는 파일을 세기만 한다 (UI 미리보기용). */
export async function countStaleFiles(manifest: Manifest, gameDir: string): Promise<number> {
  const local = await listManagedFiles(gameDir, manifest.managedDirs);
  return findStalePaths(manifest, local).filter((p) => isManagedPath(p, manifest.managedDirs)).length;
}

export { fileExists };
