/**
 * launch.ts — Minecraft 실행 인자 생성 (Vanilla / Fabric / Forge / NeoForge 공통)
 * Electron 의존 없음 (단위 테스트 가능)
 *
 * - Mojang version JSON 의 arguments(규칙/플레이스홀더)를 그대로 해석하므로
 *   Fabric·Forge·NeoForge 가 설치한 버전 JSON 에도 동일하게 동작한다.
 * - 1.20+ 은 `--quickPlayMultiplayer host:port`, 1.19 이하는 `--server host --port port` 로 자동 접속.
 */

import { compareMcVersions, parseMcVersion } from './java';
import type { Manifest } from './manifest';

export interface RuleOs {
  name?: string;
  arch?: string;
  version?: string;
}

export interface Rule {
  action?: 'allow' | 'disallow';
  os?: RuleOs;
  features?: Record<string, boolean>;
}

export type LaunchArg = string | { rules?: Rule[]; value: string | string[] };

export interface LibraryDownload {
  path?: string;
  url?: string;
  sha1?: string;
  size?: number;
}

export interface Library {
  name: string;
  downloads?: {
    artifact?: LibraryDownload;
    classifiers?: Record<string, LibraryDownload>;
  };
  natives?: Record<string, string>;
  rules?: Rule[];
  extract?: { exclude?: string[] };
  url?: string;
}

export interface VersionJson {
  id: string;
  type?: string;
  mainClass: string;
  inheritsFrom?: string;
  assets?: string;
  assetIndex?: { id: string; sha1?: string; size?: number; totalSize?: number; url?: string };
  downloads?: { client?: { url: string; sha1?: string; size?: number } };
  libraries?: Library[];
  arguments?: { game?: LaunchArg[]; jvm?: LaunchArg[] };
  minecraftArguments?: string;
  javaVersion?: { component?: string; majorVersion?: number };
  releaseTime?: string;
  time?: string;
}

export interface LaunchSession {
  username: string;
  /** 하이픈 포함/미포함 모두 허용 */
  uuid: string;
  accessToken: string;
  userType?: 'msa' | 'legacy' | 'offline';
  clientId?: string;
  xuid?: string;
}

export interface LaunchInput {
  manifest: Pick<Manifest, 'minecraft' | 'server' | 'launch'>;
  /** inheritsFrom 이 모두 병합된 최종 version JSON */
  versionJson: VersionJson;
  /** 절대 경로 목록 (라이브러리 + 클라이언트 jar) */
  classpath: string[];
  librariesDir?: string;
  nativesDir: string;
  assetsDir: string;
  gameDir: string;
  javaPath: string;
  memoryMb: number;
  minMemoryMb?: number;
  session: LaunchSession;
  extraJvmArgs?: string[];
  extraGameArgs?: string[];
  resolution?: { width: number; height: number };
  platform?: NodeJS.Platform;
  launcherName?: string;
  launcherVersion?: string;
  features?: Record<string, boolean>;
}

export interface LaunchCommand {
  javaPath: string;
  args: string[];
  mainClass: string;
  classpath: string[];
  usesQuickPlay: boolean;
  /** 사람이 읽고 로그에도 남길 수 있는 전체 명령 문자열 */
  command: string;
}

export type OsName = 'windows' | 'osx' | 'linux';

export function osNameFromPlatform(platform: NodeJS.Platform = process.platform): OsName {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'osx';
  return 'linux';
}

export function osArchFromProcessArch(arch: string = process.arch): string {
  if (arch === 'x64') return 'x86_64';
  if (arch === 'arm64') return 'arm64';
  if (arch === 'ia32') return 'x86';
  return arch;
}

export interface RuleContext {
  osName: OsName;
  osArch: string;
  features: Record<string, boolean | undefined>;
}

export function ruleMatches(rule: Rule, ctx: RuleContext): boolean {
  if (rule.os) {
    if (rule.os.name && rule.os.name !== ctx.osName) return false;
    if (rule.os.arch && rule.os.arch !== ctx.osArch) {
      // Mojang 규칙은 정규식 문자열로 아키텍처를 매칭한다 (예: "x86").
      try {
        if (!new RegExp(rule.os.arch).test(ctx.osArch)) return false;
      } catch {
        return false;
      }
    }
    // os.version 은 Windows 전용 버전 문자열이라 일반 PC 에선 판별하지 않는다.
  }
  if (rule.features) {
    for (const [key, expected] of Object.entries(rule.features)) {
      if (Boolean(ctx.features[key]) !== Boolean(expected)) return false;
    }
  }
  return true;
}

/** 규칙 목록을 평가한다: 규칙이 없으면 허용, 있으면 마지막으로 일치한 규칙의 action 을 따른다. */
export function evaluateRules(rules: Rule[] | undefined, ctx: RuleContext): boolean {
  if (!rules || rules.length === 0) return true;
  let allowed = false;
  for (const rule of rules) {
    if (ruleMatches(rule, ctx)) {
      allowed = (rule.action ?? 'allow') !== 'disallow';
    }
  }
  return allowed;
}

export function expandArgumentEntries(entries: LaunchArg[] | undefined, ctx: RuleContext): string[] {
  const out: string[] = [];
  for (const entry of entries ?? []) {
    if (typeof entry === 'string') {
      out.push(entry);
      continue;
    }
    if (!entry || typeof entry !== 'object' || !evaluateRules(entry.rules, ctx)) continue;
    const vals = Array.isArray(entry.value) ? entry.value : [entry.value];
    for (const v of vals) out.push(String(v));
  }
  return out;
}

export function substituteArgs(args: string[], vars: Record<string, string | undefined>): string[] {
  return args.map((arg) => arg.replace(/\$\{([^}]+)\}/g, (_m, key: string) => vars[key] ?? ''));
}

export function buildClasspath(classpath: string[], platform: NodeJS.Platform = process.platform): string {
  return classpath.join(platform === 'win32' ? ';' : ':');
}

/** `--quickPlayMultiplayer host:port` 는 Minecraft 1.20 부터 지원된다. */
export function supportsQuickPlay(mcVersion: string): boolean {
  const v = parseMcVersion(mcVersion);
  if (v.kind === 'snapshot') {
    return v.minor > 23 || (v.minor === 23 && v.patch >= 14);
  }
  if (v.kind !== 'release') return false;
  if (v.major >= 26) return true;
  return v.major === 1 && (v.minor > 20 || (v.minor === 20 && v.patch >= 0));
}

/** 서버 접속용 인자 (1.20+ 는 quickPlay, 1.19 이하는 --server/--port 폴백) */
export function buildServerArgs(server: { host: string; port?: number }, mcVersion: string): { args: string[]; quickPlay: boolean } {
  const host = server.host.trim();
  if (!host) return { args: [], quickPlay: false };
  const port = server.port && server.port > 0 ? server.port : 25565;
  if (supportsQuickPlay(mcVersion)) {
    return { args: ['--quickPlayMultiplayer', `${host}:${port}`], quickPlay: true };
  }
  return { args: ['--server', host, '--port', String(port)], quickPlay: false };
}

/** 게임 인자에서 특정 플래그(값 포함)를 제거한다. */
function stripFlag(args: string[], flag: string, takesValue = true): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag) {
      if (takesValue) i++;
      continue;
    }
    out.push(args[i]);
  }
  return out;
}

/** 상위 부모 버전 JSON(inheritsFrom)을 자식에 병합한다. */
export function mergeVersionJson(parent: VersionJson, child: VersionJson): VersionJson {
  const merged: VersionJson = {
    id: child.id ?? parent.id,
    type: child.type ?? parent.type,
    mainClass: child.mainClass || parent.mainClass,
    assets: child.assets ?? parent.assets,
    assetIndex: child.assetIndex ?? parent.assetIndex,
    downloads: { ...(parent.downloads ?? {}), ...(child.downloads ?? {}) },
    libraries: [...(parent.libraries ?? []), ...(child.libraries ?? [])],
    arguments: {
      game: [...(parent.arguments?.game ?? []), ...(child.arguments?.game ?? [])],
      jvm: [...(parent.arguments?.jvm ?? []), ...(child.arguments?.jvm ?? [])],
    },
    minecraftArguments: child.minecraftArguments ?? parent.minecraftArguments,
    javaVersion: child.javaVersion ?? parent.javaVersion,
    releaseTime: child.releaseTime ?? parent.releaseTime,
    time: child.time ?? parent.time,
    // 병합 후 남은 상위 체인 (부모가 또 다른 부모를 가진 경우 이어서 병합하기 위함)
    inheritsFrom: parent.inheritsFrom,
  };
  return merged;
}

export function quoteArg(arg: string): string {
  if (arg === '' || /[\s"]/.test(arg)) {
    return `"${arg.replace(/"/g, '\\"')}"`;
  }
  return arg;
}

/**
 * 최종 실행 명령을 만든다. (java 실행 파일 + 인자 배열)
 */
export function buildLaunchCommand(input: LaunchInput): LaunchCommand {
  const { manifest, versionJson, session } = input;
  const platform = input.platform ?? process.platform;
  const delimiter = platform === 'win32' ? ';' : ':';
  const mcVersion = manifest.minecraft.version;

  const ctx: RuleContext = {
    osName: osNameFromPlatform(platform),
    osArch: osArchFromProcessArch(),
    features: {
      has_custom_resolution: Boolean(input.resolution),
      is_demo_user: false,
      // quickPlay 플래그는 우리가 직접 붙이므로 version JSON 쪽 feature-게이트 인자는 끈다.
      is_quick_play_multiplayer: false,
      is_quick_play_realms: false,
      is_quick_play_singleplayer: false,
      ...(input.features ?? {}),
    },
  };

  const classpathStr = buildClasspath(input.classpath, platform);
  const librariesDir = input.librariesDir ?? `${input.gameDir}/libraries`;
  const vars: Record<string, string | undefined> = {
    auth_player_name: session.username,
    version_name: versionJson.id,
    game_directory: input.gameDir,
    assets_root: input.assetsDir,
    game_assets: input.assetsDir,
    assets_index_name: versionJson.assetIndex?.id ?? versionJson.assets ?? 'legacy',
    auth_uuid: session.uuid,
    auth_access_token: session.accessToken,
    clientid: session.clientId ?? '',
    auth_xuid: session.xuid ?? '',
    user_type: session.userType ?? 'msa',
    version_type: versionJson.type ?? 'release',
    natives_directory: input.nativesDir,
    launcher_name: input.launcherName ?? 'otter-club-launcher',
    launcher_version: input.launcherVersion ?? '1.0.0',
    classpath: classpathStr,
    classpath_separator: delimiter,
    library_directory: librariesDir,
    resolution_width: input.resolution ? String(input.resolution.width) : undefined,
    resolution_height: input.resolution ? String(input.resolution.height) : undefined,
    quickPlayMultiplayer: '',
  };

  // --- JVM 인자 ---
  const jvmArgs: string[] = [];
  jvmArgs.push(`-Xms${Math.max(256, input.minMemoryMb ?? 512)}M`);
  jvmArgs.push(`-Xmx${Math.max(512, input.memoryMb)}M`);

  const manifestJvm = [...(manifest.launch?.jvmArgs ?? []), ...(input.extraJvmArgs ?? [])];
  jvmArgs.push(...manifestJvm);

  let versionJvm: string[];
  if (versionJson.arguments?.jvm && versionJson.arguments.jvm.length > 0) {
    versionJvm = substituteArgs(expandArgumentEntries(versionJson.arguments.jvm, ctx), vars);
  } else {
    // 아주 옛 버전(또는 arguments 가 없는 커스텀 JSON) 폴백
    versionJvm = [`-Djava.library.path=${input.nativesDir}`, '-cp', classpathStr];
  }
  if (!versionJvm.some((a) => a.includes('java.library.path'))) {
    versionJvm.unshift(`-Djava.library.path=${input.nativesDir}`);
  }
  if (!versionJvm.some((a) => a === '-cp' || a === '-classpath')) {
    versionJvm.push('-cp', classpathStr);
  }
  jvmArgs.push(...versionJvm);

  // --- 게임 인자 ---
  let gameArgs: string[];
  if (versionJson.arguments?.game && versionJson.arguments.game.length > 0) {
    gameArgs = substituteArgs(expandArgumentEntries(versionJson.arguments.game, ctx), vars);
  } else if (versionJson.minecraftArguments) {
    const raw = versionJson.minecraftArguments.split(/\s+/).filter((s) => s.length > 0);
    gameArgs = substituteArgs(raw, vars);
  } else {
    gameArgs = [];
  }

  // 혹시 남아 있는 서버/해상도 플래그 제거 후 우리가 아는 값으로 다시 추가
  gameArgs = stripFlag(gameArgs, '--quickPlayMultiplayer');
  gameArgs = stripFlag(gameArgs, '--server');
  gameArgs = stripFlag(gameArgs, '--port');
  if (input.resolution && !gameArgs.includes('--width')) {
    gameArgs.push('--width', String(input.resolution.width), '--height', String(input.resolution.height));
  }
  if (manifest.launch?.gameArgs?.length) gameArgs.push(...manifest.launch.gameArgs);
  if (input.extraGameArgs?.length) gameArgs.push(...input.extraGameArgs);

  let usesQuickPlay = false;
  if (manifest.server?.host) {
    const srv = buildServerArgs(manifest.server, mcVersion);
    gameArgs.push(...srv.args);
    usesQuickPlay = srv.quickPlay;
  }

  const args = [...jvmArgs, versionJson.mainClass, ...gameArgs];
  const command = [input.javaPath, ...args].map(quoteArg).join(' ');

  return {
    javaPath: input.javaPath,
    args,
    mainClass: versionJson.mainClass,
    classpath: input.classpath,
    usesQuickPlay,
    command,
  };
}

/** 테스트/디버그용 MC 버전 비교 헬퍼 재수출 */
export { compareMcVersions };
