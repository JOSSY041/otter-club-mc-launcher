/**
 * manifest.ts — 매니페스트 스키마/검증/경로 유틸 (Electron 의존 없음: 단위 테스트 가능)
 *
 * manifest.json 한 장으로 모드팩 파일·로더·서버 주소·공지가 모두 결정된다.
 * 방송인이 관리자 툴(admin-tool)로 생성하고 GitHub Pages/Releases 에 올리면,
 * 시청자 런처가 실행할 때마다 이 매니페스트를 받아 SHA-256 을 비교한다.
 */

export type LoaderType = 'fabric' | 'forge' | 'neoforge' | 'vanilla';

export const LOADER_TYPES: LoaderType[] = ['fabric', 'forge', 'neoforge', 'vanilla'];
export const DEFAULT_MANAGED_DIRS = ['mods', 'config', 'resourcepacks', 'shaderpacks'];

export interface ManifestFile {
  /** 게임 폴더 기준 상대 경로 (예: "mods/cobblemon-1.6.1.jar"). 항상 '/' 구분자. */
  path: string;
  /** 소문자 64자리 hex SHA-256 */
  sha256: string;
  /** 바이트 크기 */
  size: number;
  /** 'mod' | 'config' | 'resourcepack' | 'shaderpack' | 'other' (선택, 없으면 경로로 추론) */
  category?: string;
  /** item 별 다운로드 URL 재정의 (선택, 없으면 baseUrl + path) */
  url?: string;
}

export interface ManifestNewsItem {
  id?: string;
  title: string;
  body?: string;
  date?: string;
  tag?: string;
  pinned?: boolean;
}

export interface ManifestServer {
  host: string;
  port?: number;
  name?: string;
  /** 서버 목록에 보여줄 짧은 소개 (선택) */
  description?: string;
}

export interface Manifest {
  schemaVersion: number;
  name: string;
  id: string;
  version?: string;
  minecraft: {
    version: string;
    loader: LoaderType;
    loaderVersion?: string;
    /** 생략 시 MC 버전으로 자동 판정 (java.ts requiredJavaMajor) */
    javaVersion?: number;
  };
  server?: ManifestServer;
  files: {
    /** manifest.json 위치 기준 상대 경로 또는 절대 http(s) URL (예: "files" 또는 GitHub raw URL) */
    baseUrl: string;
    items: ManifestFile[];
  };
  /** 구버전 파일 자동 정리 대상 최상위 폴더 (기본 mods, config, resourcepacks, shaderpacks) */
  managedDirs: string[];
  /** 명시적으로 삭제할 경로 목록 (선택). managedDirs 밖 파일도 지울 수 있다. */
  delete: string[];
  news: ManifestNewsItem[];
  notice?: string;
  launch?: {
    jvmArgs?: string[];
    gameArgs?: string[];
  };
  updatedAt?: string;
}

export class ManifestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ManifestError';
  }
}

const SHA256_RE = /^[a-f0-9]{64}$/;

/**
 * 상대 경로를 정규화하고 안전하지 않은 경로(절대경로, .., 드라이브 문자, NUL 등)를 거부한다.
 * 반환값은 항상 '/' 구분자, 선행 './' 없음.
 */
export function normalizePath(input: string): string {
  if (typeof input !== 'string' || input.trim() === '') {
    throw new ManifestError('파일 경로가 비어 있습니다.');
  }
  let p = input.replace(/\\/g, '/').trim();
  while (p.startsWith('./')) p = p.slice(2);
  p = p.replace(/\/{2,}/g, '/');
  if (p.startsWith('/')) throw new ManifestError(`절대 경로는 허용되지 않습니다: ${input}`);
  if (/^[a-zA-Z]:/.test(p)) throw new ManifestError(`드라이브 경로는 허용되지 않습니다: ${input}`);
  if (p.includes('\0')) throw new ManifestError('경로에 NUL 문자가 있습니다.');
  const segments = p.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      throw new ManifestError(`안전하지 않은 경로입니다: ${input}`);
    }
  }
  if (p.endsWith('/')) throw new ManifestError(`폴더가 아닌 파일 경로여야 합니다: ${input}`);
  return segments.join('/');
}

export function getCategory(relPath: string): string {
  const top = relPath.split('/')[0].toLowerCase();
  if (top === 'mods') return 'mod';
  if (top === 'config') return 'config';
  if (top === 'resourcepacks') return 'resourcepack';
  if (top === 'shaderpacks') return 'shaderpack';
  return 'other';
}

export function isManagedPath(relPath: string, managedDirs: string[]): boolean {
  const top = relPath.split('/')[0].toLowerCase();
  return managedDirs.some((d) => d.toLowerCase() === top);
}

function assertString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ManifestError(`manifest.json 필드 '${field}' 가 비어 있거나 문자열이 아닙니다.`);
  }
  return value.trim();
}

function normalizeManagedDir(dir: string): string {
  const d = normalizePath(dir);
  if (d.includes('/')) {
    throw new ManifestError(`managedDirs 는 최상위 폴더 이름만 허용됩니다: ${dir}`);
  }
  return d;
}

/**
 * 외부에서 받은(또는 파일에서 읽은) JSON 을 검증하고 기본값을 채워 정규화된 Manifest 로 반환한다.
 * 형식이 잘못되면 ManifestError 를 던진다.
 */
export function validateManifest(raw: unknown): Manifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ManifestError('manifest.json 최상위가 객체가 아닙니다.');
  }
  const obj = raw as Record<string, any>;

  const name = assertString(obj.name, 'name');
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : slugify(name);

  const mc = obj.minecraft;
  if (!mc || typeof mc !== 'object') throw new ManifestError("manifest.json 에 'minecraft' 설정이 없습니다.");
  const version = assertString(mc.version, 'minecraft.version');
  const loader = String(mc.loader ?? '').toLowerCase() as LoaderType;
  if (!LOADER_TYPES.includes(loader)) {
    throw new ManifestError(
      `지원하지 않는 로더입니다: '${String(mc.loader)}' (가능: ${LOADER_TYPES.join(', ')})`
    );
  }
  const loaderVersion =
    mc.loaderVersion !== undefined && mc.loaderVersion !== null && String(mc.loaderVersion).trim() !== ''
      ? String(mc.loaderVersion).trim()
      : undefined;
  if ((loader === 'fabric' || loader === 'forge' || loader === 'neoforge') && !loaderVersion) {
    throw new ManifestError(`loader='${loader}' 에는 'minecraft.loaderVersion' 이 필요합니다.`);
  }
  let javaVersion: number | undefined;
  if (mc.javaVersion !== undefined && mc.javaVersion !== null && mc.javaVersion !== '') {
    javaVersion = Number(mc.javaVersion);
    if (!Number.isInteger(javaVersion) || javaVersion < 8 || javaVersion > 99) {
      throw new ManifestError(`minecraft.javaVersion 값이 올바르지 않습니다: ${String(mc.javaVersion)}`);
    }
  }

  let server: ManifestServer | undefined;
  if (obj.server && typeof obj.server === 'object') {
    const host = assertString(obj.server.host, 'server.host');
    const port = obj.server.port === undefined || obj.server.port === null ? 25565 : Number(obj.server.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new ManifestError(`server.port 값이 올바르지 않습니다: ${String(obj.server.port)}`);
    }
    server = {
      host,
      port,
      name: typeof obj.server.name === 'string' && obj.server.name.trim() ? obj.server.name.trim() : name,
      description: typeof obj.server.description === 'string' ? obj.server.description : undefined,
    };
  }

  const rawFiles = obj.files ?? {};
  const baseUrl = typeof rawFiles.baseUrl === 'string' && rawFiles.baseUrl.trim() ? rawFiles.baseUrl.trim() : 'files';
  const rawItems = Array.isArray(rawFiles.items) ? rawFiles.items : [];
  const items: ManifestFile[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < rawItems.length; i++) {
    const it = rawItems[i];
    if (!it || typeof it !== 'object') throw new ManifestError(`files.items[${i}] 가 객체가 아닙니다.`);
    const p = normalizePath(String(it.path ?? ''));
    const key = p.toLowerCase();
    if (seen.has(key)) throw new ManifestError(`files.items 에 중복 경로가 있습니다: ${p}`);
    seen.add(key);
    const sha = String(it.sha256 ?? '').toLowerCase();
    if (!SHA256_RE.test(sha)) {
      throw new ManifestError(`files.items[${i}] (${p}) 의 sha256 이 64자리 hex 가 아닙니다.`);
    }
    const size = Number(it.size);
    if (!Number.isFinite(size) || size < 0) {
      throw new ManifestError(`files.items[${i}] (${p}) 의 size 가 올바르지 않습니다.`);
    }
    let url: string | undefined;
    const rawUrl = typeof it.url === 'string' ? it.url.trim() : '';
    if (rawUrl) {
      if (!/^https?:\/\//i.test(rawUrl)) throw new ManifestError(`files.items[${i}] 의 url 은 http(s) 여야 합니다.`);
      url = rawUrl;
    }
    items.push({
      path: p,
      sha256: sha,
      size: Math.floor(size),
      category: typeof it.category === 'string' && it.category ? it.category : getCategory(p),
      url,
    });
  }

  const managedDirs = Array.isArray(obj.managedDirs) && obj.managedDirs.length > 0
    ? obj.managedDirs.map((d: unknown) => normalizeManagedDir(String(d)))
    : [...DEFAULT_MANAGED_DIRS];

  const deleteList: string[] = [];
  if (Array.isArray(obj.delete)) {
    for (const d of obj.delete) {
      const p = normalizePath(String(d));
      if (!deleteList.includes(p)) deleteList.push(p);
    }
  }

  const news: ManifestNewsItem[] = [];
  if (Array.isArray(obj.news)) {
    for (const n of obj.news) {
      if (!n || typeof n !== 'object' || typeof n.title !== 'string' || !n.title.trim()) continue;
      news.push({
        id: typeof n.id === 'string' ? n.id : undefined,
        title: n.title.trim(),
        body: typeof n.body === 'string' ? n.body : undefined,
        date: typeof n.date === 'string' ? n.date : undefined,
        tag: typeof n.tag === 'string' ? n.tag : undefined,
        pinned: Boolean(n.pinned),
      });
    }
  }
  // 고정(pinned) 공지가 먼저, 그 다음 최신 날짜 순
  news.sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return String(b.date ?? '').localeCompare(String(a.date ?? ''));
  });

  const launchRaw = obj.launch && typeof obj.launch === 'object' ? obj.launch : {};
  const jvmArgsRaw = Array.isArray(launchRaw.jvmArgs) ? launchRaw.jvmArgs : Array.isArray(obj.jvmArgs) ? obj.jvmArgs : [];
  const gameArgsRaw = Array.isArray(launchRaw.gameArgs) ? launchRaw.gameArgs : Array.isArray(obj.gameArgs) ? obj.gameArgs : [];

  return {
    schemaVersion: Number(obj.schemaVersion) || 1,
    name,
    id,
    version: typeof obj.version === 'string' ? obj.version : undefined,
    minecraft: { version, loader, loaderVersion, javaVersion },
    server,
    files: { baseUrl, items },
    managedDirs,
    delete: deleteList,
    news,
    notice: typeof obj.notice === 'string' && obj.notice.trim() ? obj.notice.trim() : undefined,
    launch: {
      jvmArgs: jvmArgsRaw.map(String).filter((s: string) => s.length > 0),
      gameArgs: gameArgsRaw.map(String).filter((s: string) => s.length > 0),
    },
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
  };
}

export function slugify(input: string): string {
  const s = input
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'otter-club-pack';
}

/**
 * manifest.json URL 을 기준으로 files.baseUrl 을 절대 URL 로 해석한다.
 * - baseUrl 이 http(s) 절대 URL 이면 그대로 사용
 * - 상대 경로면 manifest.json 이 있는 폴더 기준으로 해석 (예: manifest.json → https://user.github.io/repo/dist-modpack/manifest.json, baseUrl "files" → https://user.github.io/repo/dist-modpack/files)
 */
export function resolveBaseUrl(manifestUrl: string, baseUrl: string): string {
  if (/^https?:\/\//i.test(baseUrl)) return baseUrl.replace(/\/+$/, '');
  const base = manifestUrl.endsWith('/') ? manifestUrl : manifestUrl.replace(/[^/]*$/, '');
  return new URL(baseUrl.replace(/^\.?\//, ''), base).toString().replace(/\/+$/, '');
}

/** 개별 파일의 다운로드 URL 을 만든다. */
export function resolveFileUrl(item: ManifestFile, resolvedBaseUrl: string): string {
  if (item.url) return item.url;
  const encoded = item.path.split('/').map(encodeURIComponent).join('/');
  return `${resolvedBaseUrl.replace(/\/+$/, '')}/${encoded}`;
}

/**
 * 로컬에 있는 파일 목록과 매니페스트를 비교해 "지워야 할 경로"를 계산한다.
 * - managedDirs 하위에 있으면서 매니페스트에 없는 파일 → 삭제
 * - manifest.delete 에 명시된 파일 → 매니페스트에 없으면 삭제 (managedDirs 밖도 가능)
 * - 매니페스트에 있는 파일은 절대 삭제하지 않는다.
 */
export function findStalePaths(
  manifest: Pick<Manifest, 'files' | 'managedDirs' | 'delete'>,
  localPaths: string[]
): string[] {
  const wanted = new Set(manifest.files.items.map((f) => f.path.toLowerCase()));
  const stale = new Set<string>();
  for (const lp of localPaths) {
    const p = normalizePath(lp);
    if (!wanted.has(p.toLowerCase()) && isManagedPath(p, manifest.managedDirs)) {
      stale.add(p);
    }
  }
  for (const dp of manifest.delete) {
    if (!wanted.has(dp.toLowerCase())) stale.add(dp);
  }
  return Array.from(stale).sort();
}

/** 파일 개수/용량 요약 (UI 표시용) */
export function summarizeManifest(manifest: Manifest): {
  fileCount: number;
  totalBytes: number;
  modCount: number;
  byCategory: Record<string, number>;
} {
  const byCategory: Record<string, number> = {};
  let totalBytes = 0;
  let modCount = 0;
  for (const f of manifest.files.items) {
    const cat = f.category || getCategory(f.path);
    byCategory[cat] = (byCategory[cat] || 0) + 1;
    totalBytes += f.size;
    if (cat === 'mod') modCount++;
  }
  return { fileCount: manifest.files.items.length, totalBytes, modCount, byCategory };
}

/** manifest 를 파일에 저장하기 좋은 보기 좋은 JSON 문자열로 만든다. */
export function stringifyManifest(manifest: Manifest): string {
  return JSON.stringify(manifest, null, 2) + '\n';
}
