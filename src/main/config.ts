/**
 * config.ts — config/launcher.config.json 로드 + 사용자 덮어쓰기 병합
 * 방송인은 이 파일의 몇 줄만 고치면 런처 이름·테마·매니페스트 URL·Azure Client ID 를 바꿀 수 있다.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

export interface LauncherTheme {
  primary: string;
  accent: string;
  pink: string;
  background: string;
}

export interface LauncherConfig {
  appName: string;
  windowTitle: string;
  theme: LauncherTheme;
  manifestUrl: string;
  azureClientId: string;
  allowOfflineTest: boolean;
  autoUpdate: boolean;
  defaultRamMb: number;
  minRamMb: number;
  maxRamMb: number;
  discordUrl: string;
}

export const DEFAULT_CONFIG: LauncherConfig = {
  appName: 'OTTER CLUB',
  windowTitle: 'OTTER CLUB Launcher',
  theme: { primary: '#8b5cf6', accent: '#22d3ee', pink: '#f472b6', background: '#0a0612' },
  manifestUrl: 'https://raw.githubusercontent.com/YOUR_GITHUB_USERNAME/otter-club-mc-launcher/main/dist-modpack/manifest.json',
  azureClientId: 'YOUR_AZURE_APPLICATION_CLIENT_ID',
  allowOfflineTest: true,
  autoUpdate: true,
  defaultRamMb: 4096,
  minRamMb: 2048,
  maxRamMb: 16384,
  discordUrl: '',
};

function readJson(filePath: string): Record<string, any> | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export interface ConfigLoadResult {
  config: LauncherConfig;
  /** 실제로 읽은 파일 목록 */
  sources: string[];
  warnings: string[];
}

/**
 * 설정 파일 우선순위 (뒤가 우선):
 *   1. 내장 기본값
 *   2. <appPath>/config/launcher.config.json (개발 모드) 또는 <resourcesPath>/config/launcher.config.json (배포본)
 *   3. <userData>/launcher.config.json (사용자 개별 덮어쓰기, 선택)
 */
export function loadLauncherConfig(paths: { appPath: string; resourcesPath?: string; userDataPath: string }): ConfigLoadResult {
  const sources: string[] = [];
  const warnings: string[] = [];
  let merged: any = { ...DEFAULT_CONFIG, theme: { ...DEFAULT_CONFIG.theme } };

  const candidates = [
    paths.resourcesPath ? path.join(paths.resourcesPath, 'config', 'launcher.config.json') : null,
    path.join(paths.appPath, 'config', 'launcher.config.json'),
    path.join(paths.userDataPath, 'launcher.config.json'),
  ].filter((p): p is string => Boolean(p));

  for (const file of candidates) {
    const data = readJson(file);
    if (!data) continue;
    sources.push(file);
    merged = {
      ...merged,
      ...data,
      theme: { ...merged.theme, ...(data.theme && typeof data.theme === 'object' ? data.theme : {}) },
    };
  }

  const config: LauncherConfig = {
    appName: String(merged.appName || DEFAULT_CONFIG.appName),
    windowTitle: String(merged.windowTitle || DEFAULT_CONFIG.windowTitle),
    theme: {
      primary: String(merged.theme?.primary || DEFAULT_CONFIG.theme.primary),
      accent: String(merged.theme?.accent || DEFAULT_CONFIG.theme.accent),
      pink: String(merged.theme?.pink || DEFAULT_CONFIG.theme.pink),
      background: String(merged.theme?.background || DEFAULT_CONFIG.theme.background),
    },
    manifestUrl: String(merged.manifestUrl || DEFAULT_CONFIG.manifestUrl),
    azureClientId: String(merged.azureClientId || DEFAULT_CONFIG.azureClientId),
    allowOfflineTest: merged.allowOfflineTest !== false,
    autoUpdate: merged.autoUpdate !== false,
    defaultRamMb: clampRam(Number(merged.defaultRamMb) || DEFAULT_CONFIG.defaultRamMb, merged),
    minRamMb: Number(merged.minRamMb) || DEFAULT_CONFIG.minRamMb,
    maxRamMb: Number(merged.maxRamMb) || DEFAULT_CONFIG.maxRamMb,
    discordUrl: typeof merged.discordUrl === 'string' ? merged.discordUrl : '',
  };

  if (config.manifestUrl.includes('YOUR_GITHUB_USERNAME')) {
    warnings.push('manifestUrl 이 아직 예시 주소입니다. config/launcher.config.json 에서 본인 저장소 주소로 바꿔 주세요.');
  }
  if (config.azureClientId.includes('YOUR_')) {
    warnings.push('azureClientId 가 아직 예시 값입니다. Microsoft 로그인을 쓰려면 Azure Client ID 를 넣어 주세요.');
  }
  return { config, sources, warnings };
}

function clampRam(v: number, raw: any): number {
  const min = Number(raw.minRamMb) || DEFAULT_CONFIG.minRamMb;
  const max = Number(raw.maxRamMb) || DEFAULT_CONFIG.maxRamMb;
  return Math.min(max, Math.max(min, Math.round(v / 512) * 512));
}
