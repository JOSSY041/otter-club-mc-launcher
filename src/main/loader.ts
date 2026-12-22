/**
 * loader.ts — 멀티 로더(Fabric / Forge / NeoForge / Vanilla) 설치를 위한 순수 유틸
 * Electron 의존 없음 (단위 테스트 가능)
 *
 * 실제 다운로드/실행은 installer.ts 가 맡고, 여기서는
 *  - Mojang / Fabric Meta / Forge Maven / NeoForge Maven URL
 *  - 메이븐 좌표 → 라이브러리 경로
 *  - version JSON 의 libraries 필터링·네이티브 분류
 *  - inheritsFrom 체인 병합
 * 을 담당한다.
 */

import {
  evaluateRules,
  mergeVersionJson,
  osArchFromProcessArch,
  osNameFromPlatform,
  type Library,
  type RuleContext,
  type VersionJson,
} from './launch';

export const MOJANG_VERSION_MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
export const MOJANG_RESOURCES_URL = 'https://resources.download.minecraft.net';
export const MOJANG_LIBRARIES_URL = 'https://libraries.minecraft.net';
export const FABRIC_META_BASE = 'https://meta.fabricmc.net/v2';
export const FORGE_MAVEN = 'https://maven.minecraftforge.net';
export const NEOFORGE_MAVEN = 'https://maven.neoforged.net/releases';

export interface MavenCoordinate {
  group: string;
  artifact: string;
  version: string;
  classifier?: string;
  extension: string;
}

/** "net.fabricmc:fabric-loader:0.16.10" 또는 "group:artifact:ver:classifier@zip" 파싱 */
export function parseMavenCoordinate(name: string): MavenCoordinate {
  const [coordPart, extPart] = name.split('@');
  const parts = coordPart.split(':');
  if (parts.length < 3) {
    throw new Error(`잘못된 메이븐 좌표: ${name}`);
  }
  const [group, artifact, version, classifier] = parts;
  return {
    group,
    artifact,
    version,
    classifier: classifier || undefined,
    extension: extPart || 'jar',
  };
}

/** 메이븐 좌표를 라이브러리 폴더 기준 상대 경로로 바꾼다. */
export function mavenCoordinatePath(name: string): string {
  const c = parseMavenCoordinate(name);
  const groupPath = c.group.split('.').join('/');
  const file = `${c.artifact}-${c.version}${c.classifier ? '-' + c.classifier : ''}.${c.extension}`;
  return `${groupPath}/${c.artifact}/${c.version}/${file}`;
}

export function mavenCoordinateUrl(name: string, repositoryUrl: string = MOJANG_LIBRARIES_URL): string {
  return `${repositoryUrl.replace(/\/+$/, '')}/${mavenCoordinatePath(name)}`;
}

export interface CollectedLibrary {
  name: string;
  /** libraries 폴더 기준 상대 경로 */
  path: string;
  url: string;
  sha1?: string;
  size?: number;
  /** 네이티브 jar 여부 (natives 폴더로 압축 해제 대상) */
  native: boolean;
  /** 클래스패스에 포함할지 (구형 natives 전용 classifier 는 제외) */
  inClasspath: boolean;
  extractExclude?: string[];
}

function downloadUrlFor(lib: Library, relPath: string, explicitUrl?: string): string {
  if (explicitUrl) return explicitUrl;
  const repo = lib.url ?? `${MOJANG_LIBRARIES_URL}/`;
  return `${repo.replace(/\/+$/, '')}/${relPath}`;
}

export function isNativeLibrary(lib: Library): boolean {
  // 모던(1.19+) 네이티브 라이브러리는 이름에 classifier(:natives-windows 등)가 붙어 라이브러리 목록에 직접 들어온다.
  // 구형(lib.natives 매핑)의 주 아티팩트는 일반 클래스패스 라이브러리이므로 native 로 취급하지 않는다.
  return /:natives-[^:]+$/.test(lib.name);
}

/**
 * version JSON 의 libraries 를 현재 OS/아치에 맞게 필터링하고 다운로드 정보를 계산한다.
 */
export function collectLibraries(
  versionJson: Pick<VersionJson, 'libraries'>,
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): CollectedLibrary[] {
  const osName = osNameFromPlatform(platform);
  const osArch = osArchFromProcessArch(arch);
  const ctx: RuleContext = { osName, osArch, features: {} };
  const out: CollectedLibrary[] = [];
  const seen = new Set<string>();

  const push = (entry: CollectedLibrary) => {
    const key = entry.path.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(entry);
  };

  for (const lib of versionJson.libraries ?? []) {
    if (!evaluateRules(lib.rules, ctx)) continue;

    // 1) 주 아티팩트
    const artifact = lib.downloads?.artifact;
    if (artifact || !lib.natives) {
      let relPath: string;
      try {
        relPath = artifact?.path || mavenCoordinatePath(lib.name);
      } catch {
        continue;
      }
      const native = isNativeLibrary(lib);
      push({
        name: lib.name,
        path: relPath,
        url: downloadUrlFor(lib, relPath, artifact?.url),
        sha1: artifact?.sha1,
        size: artifact?.size,
        native,
        inClasspath: true,
        extractExclude: lib.extract?.exclude,
      });
    }

    // 2) 구형 버전의 natives classifier (예: lwjgl-platform-2.9.4-nightly-20150209-natives-windows.jar)
    if (lib.natives && lib.downloads?.classifiers) {
      const classifierTemplate = lib.natives[osName];
      if (!classifierTemplate) continue;
      const bits = osArch === 'x86' ? '32' : osArch === 'arm64' ? 'arm64' : '64';
      const classifier = classifierTemplate.replace('${arch}', bits);
      const dl = lib.downloads.classifiers[classifier];
      if (!dl) continue;
      const relPath = dl.path || mavenCoordinatePath(`${lib.name}:${classifier}`);
      push({
        name: `${lib.name}:${classifier}`,
        path: relPath,
        url: downloadUrlFor(lib, relPath, dl.url),
        sha1: dl.sha1,
        size: dl.size,
        native: true,
        inClasspath: false,
      });
    }
  }
  return out;
}

/**
 * inheritsFrom 체인이 있는 version JSON 을 부모→자식 순으로 병합한다.
 * fetchParent 는 부모 버전 JSON 을 돌려줘야 한다 (없으면 null).
 */
export async function resolveVersionChain(
  versionJson: VersionJson,
  fetchParent: (versionId: string) => Promise<VersionJson | null>
): Promise<VersionJson> {
  let current: VersionJson = versionJson;
  const visited = new Set<string>([versionJson.id]);
  while (current.inheritsFrom) {
    const parentId = current.inheritsFrom;
    if (visited.has(parentId)) throw new Error(`inheritsFrom 순환 참조: ${parentId}`);
    visited.add(parentId);
    const parent = await fetchParent(parentId);
    if (!parent) throw new Error(`상위 버전 JSON 을 찾을 수 없습니다: ${parentId}`);
    current = mergeVersionJson(parent, current);
  }
  return current;
}

// ---------- 로더별 URL ----------

export function fabricLoaderVersionsUrl(mcVersion: string): string {
  return `${FABRIC_META_BASE}/versions/loader/${encodeURIComponent(mcVersion)}`;
}

export function fabricProfileUrl(mcVersion: string, loaderVersion: string): string {
  return `${FABRIC_META_BASE}/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`;
}

/** Fabric Meta 응답([{loader:{version, stable}, ...}])에서 로더 버전 목록을 뽑는다. */
export function parseFabricLoaderVersions(data: unknown): Array<{ version: string; stable: boolean }> {
  if (!Array.isArray(data)) return [];
  const out: Array<{ version: string; stable: boolean }> = [];
  for (const item of data) {
    const v = (item as any)?.loader?.version;
    if (typeof v === 'string') out.push({ version: v, stable: Boolean((item as any)?.loader?.stable) });
  }
  return out;
}

/** Forge 버전 표기에서 MC 버전 접두사를 정리한다 (예: mc="1.20.1", forge="47.2.0" 또는 "1.20.1-47.2.0"). */
export function forgeFullVersion(mcVersion: string, loaderVersion: string): string {
  return loaderVersion.startsWith(mcVersion + '-') ? loaderVersion : `${mcVersion}-${loaderVersion}`;
}

export function forgeInstallerUrl(mcVersion: string, loaderVersion: string): string {
  const full = forgeFullVersion(mcVersion, loaderVersion);
  return `${FORGE_MAVEN}/net/minecraftforge/forge/${full}/forge-${full}-installer.jar`;
}

export function forgeInstalledVersionId(mcVersion: string, loaderVersion: string): string {
  return forgeFullVersion(mcVersion, loaderVersion);
}

export function neoforgeInstallerUrl(loaderVersion: string): string {
  return `${NEOFORGE_MAVEN}/net/neoforged/neoforge/${encodeURIComponent(loaderVersion)}/neoforge-${encodeURIComponent(loaderVersion)}-installer.jar`;
}

export function neoforgeInstalledVersionId(loaderVersion: string): string {
  return `neoforge-${loaderVersion}`;
}

/** Mojang version_manifest_v2.json 에서 특정 버전의 버전 JSON URL 을 찾는다. */
export function findMojangVersionUrl(manifest: unknown, versionId: string): string | null {
  const versions = (manifest as any)?.versions;
  if (!Array.isArray(versions)) return null;
  const hit = versions.find((v: any) => v && v.id === versionId);
  return hit && typeof hit.url === 'string' ? hit.url : null;
}

/** 설치된 versions 폴더 목록에서 로더에 맞는 버전 폴더 id 를 찾는다. */
export function findInstalledLoaderVersionId(
  versionsDirNames: string[],
  loader: 'forge' | 'neoforge',
  mcVersion: string,
  loaderVersion: string
): string | null {
  const expected = loader === 'forge' ? forgeInstalledVersionId(mcVersion, loaderVersion) : neoforgeInstalledVersionId(loaderVersion);
  if (versionsDirNames.includes(expected)) return expected;
  // 정확한 폴더가 없으면 패턴 매칭 (예: forge-47.2.0, 1.20.1-forge-47.2.0)
  const normalized = loaderVersion.replace(/^.*-(?=\d)/, '');
  const candidates = versionsDirNames.filter((n) => {
    const lower = n.toLowerCase();
    if (loader === 'forge') return lower.includes('forge') && (lower.endsWith(loaderVersion.toLowerCase()) || lower.endsWith(normalized.toLowerCase()));
    return lower.startsWith('neoforge') && lower.includes(loaderVersion.toLowerCase());
  });
  return candidates.length > 0 ? candidates.sort().reverse()[0] : null;
}

export function assetObjectUrl(hash: string): string {
  const h = hash.toLowerCase();
  return `${MOJANG_RESOURCES_URL}/${h.slice(0, 2)}/${h}`;
}
