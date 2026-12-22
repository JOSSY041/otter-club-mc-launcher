/**
 * main.ts — OTTER CLUB Launcher Electron 메인 프로세스
 * 창 생성, IPC 핸들러, 매니페스트 동기화, Java 준비, 로더 설치, 게임 실행, 자동 업데이트
 */

import { app, BrowserWindow, ipcMain, shell, safeStorage } from 'electron';
import * as path from 'node:path';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import { spawn, type ChildProcess } from 'node:child_process';
import { autoUpdater } from 'electron-updater';
import extract from 'extract-zip';

import { loadLauncherConfig, type LauncherConfig } from './config';
import { validateManifest, resolveBaseUrl, summarizeManifest, ManifestError, type Manifest } from './manifest';
import { syncManifest } from './sync';
import {
  adoptiumDownloadUrl,
  adoptiumPlatform,
  adoptiumWebsiteUrl,
  detectJavaInstallations,
  findJavaInDir,
  pickJava,
  requiredJavaMajor,
  type JavaInstallation,
} from './java';
import { buildLaunchCommand } from './launch';
import { createNodeHttp, ensureVersionInstalled } from './installer';
import { pingServer } from './ping';
import {
  AuthError,
  createFetchHttp,
  createOfflineSession,
  isClientIdConfigured,
  loginWithDeviceCode,
  loginWithRefreshToken,
  type MinecraftSession,
} from './auth';
import { LauncherStore, type LauncherSettings } from './store';

let mainWindow: BrowserWindow | null = null;
let config: LauncherConfig;
let store: LauncherStore;
let settings: LauncherSettings;
let account: MinecraftSession | null = null;
let cachedManifest: Manifest | null = null;
let cachedManifestUrl = '';
let cachedResolvedBase = '';
let loginInProgress = false;
let gameProcess: ChildProcess | null = null;
const logBuffer: string[] = [];
const MAX_LOG_LINES = 2000;

function pushLog(line: string): void {
  const text = String(line ?? '').replace(/\r?\n$/, '');
  if (!text) return;
  const stamped = `[${new Date().toLocaleTimeString('ko-KR', { hour12: false })}] ${text}`;
  logBuffer.push(stamped);
  if (logBuffer.length > MAX_LOG_LINES) logBuffer.splice(0, logBuffer.length - MAX_LOG_LINES);
  mainWindow?.webContents.send('game:log', { line: stamped });
}

function getGameDir(manifest: Manifest): string {
  const safeId = manifest.id.replace(/[^a-zA-Z0-9가-힣._-]/g, '_') || 'default';
  return path.join(app.getPath('userData'), 'instances', safeId);
}

function getRuntimeDir(): string {
  return path.join(app.getPath('userData'), 'runtime');
}

function publicSession(session: MinecraftSession | null): Record<string, unknown> | null {
  if (!session) return null;
  return {
    username: session.username,
    uuid: session.uuid,
    userType: session.userType,
    offline: Boolean(session.offline),
    xuid: session.xuid,
    expiresAt: session.expiresAt,
  };
}

async function fetchManifest(force = true): Promise<{ manifest: Manifest; manifestUrl: string; resolvedBaseUrl: string }> {
  if (!force && cachedManifest) return { manifest: cachedManifest, manifestUrl: cachedManifestUrl, resolvedBaseUrl: cachedResolvedBase };
  const baseUrl = config.manifestUrl;
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new ManifestError(`manifestUrl 이 올바른 http(s) 주소가 아닙니다: ${baseUrl}`);
  }
  const sep = baseUrl.includes('?') ? '&' : '?';
  const url = `${baseUrl}${sep}t=${Date.now()}`;
  let res: Response;
  try {
    res = await fetch(url, { headers: { 'User-Agent': 'OTTER-CLUB-Launcher/1.0.0', 'Cache-Control': 'no-cache' } });
  } catch (err) {
    throw new ManifestError(`매니페스트 서버에 연결할 수 없습니다: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!res.ok) {
    throw new ManifestError(`매니페스트를 불러오지 못했습니다 (HTTP ${res.status}). GitHub Pages/저장소 주소를 확인해 주세요.`);
  }
  const raw = await res.json();
  const manifest = validateManifest(raw);
  cachedManifest = manifest;
  cachedManifestUrl = baseUrl;
  cachedResolvedBase = resolveBaseUrl(baseUrl, manifest.files.baseUrl);
  return { manifest, manifestUrl: cachedManifestUrl, resolvedBaseUrl: cachedResolvedBase };
}

async function detectJavas(): Promise<{ requiredMajor: number; installations: JavaInstallation[]; selected: JavaInstallation | null }> {
  const manifest = cachedManifest ?? (await fetchManifest()).manifest;
  const requiredMajor = requiredJavaMajor(manifest.minecraft.version, manifest.minecraft.javaVersion);
  const installations = await detectJavaInstallations({ runtimeDir: getRuntimeDir() });
  let selected = pickJava(installations, requiredMajor);
  if (settings.javaPath) {
    const manual: JavaInstallation | undefined = installations.find(
      (j) => j.path.toLowerCase() === (settings.javaPath ?? '').toLowerCase()
    );
    if (manual) selected = manual;
  }
  return { requiredMajor, installations, selected };
}

async function downloadJava(major: number): Promise<{ path: string; major: number }> {
  const runtimeDir = getRuntimeDir();
  const targetDir = path.join(runtimeDir, `jdk-${major}`);
  const existing = findJavaInDir(targetDir, process.platform);
  if (existing) return { path: existing, major };

  const { os, arch } = adoptiumPlatform();
  const url = adoptiumDownloadUrl(major, os, arch);
  pushLog(`[Java] Adoptium Java ${major} 다운로드 시작: ${url}`);
  const data = await createNodeHttp(180000).fetchBuffer(url);
  await fsp.mkdir(targetDir, { recursive: true });
  const zipPath = path.join(runtimeDir, `jdk-${major}.zip`);
  await fsp.writeFile(zipPath, Buffer.from(data));
  pushLog(`[Java] 압축 해제 중 (${(data.byteLength / 1024 / 1024).toFixed(1)} MB)`);
  await extract(zipPath, { dir: path.resolve(targetDir) });
  await fsp.rm(zipPath, { force: true });
  const exe = findJavaInDir(targetDir, process.platform);
  if (!exe) throw new Error('Java 압축을 풀었지만 실행 파일(java)을 찾지 못했습니다.');
  pushLog(`[Java] 준비 완료: ${exe}`);
  return { path: exe, major };
}

function setupAutoUpdater(): void {
  if (!config.autoUpdate || !app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  const send = (status: string, detail?: string) => mainWindow?.webContents.send('updater:status', { status, detail });
  autoUpdater.on('checking-for-update', () => send('checking'));
  autoUpdater.on('update-available', (info) => send('available', info?.version));
  autoUpdater.on('update-not-available', () => send('not-available'));
  autoUpdater.on('download-progress', (p) => send('downloading', `${Math.round(p.percent)}%`));
  autoUpdater.on('update-downloaded', (info) => send('downloaded', info?.version));
  autoUpdater.on('error', (err) => send('error', err?.message ?? String(err)));
  autoUpdater.checkForUpdatesAndNotify().catch((err) => send('error', err?.message ?? String(err)));
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1240,
    height: 800,
    minWidth: 1040,
    minHeight: 700,
    frame: false,
    backgroundColor: config.theme.background,
    title: config.windowTitle,
    icon: path.join(app.getAppPath(), 'build', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  const indexHtml = path.join(app.getAppPath(), 'src', 'renderer', 'index.html');
  mainWindow.loadFile(indexHtml).catch((err) => pushLog(`[오류] 화면 로드 실패: ${String(err)}`));
}

function registerIpc(): void {
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    isPackaged: app.isPackaged,
    platform: process.platform,
    arch: process.arch,
    config,
    hasClientId: isClientIdConfigured(config.azureClientId),
    userDataPath: app.getPath('userData'),
    logs: logBuffer.slice(-200),
    settings,
  }));

  ipcMain.handle('config:get', () => config);

  ipcMain.handle('settings:save', (_ev, patch: Partial<LauncherSettings>) => {
    if (patch && Number.isFinite(Number(patch.ramMb))) {
      const min = config.minRamMb;
      const max = config.maxRamMb;
      settings.ramMb = Math.min(max, Math.max(min, Math.round(Number(patch.ramMb))));
    }
    if (patch && typeof patch.javaPath === 'string') {
      settings.javaPath = patch.javaPath.trim() || undefined;
    }
    store.saveSettings(settings);
    return { ok: true, settings };
  });

  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle('window:close', () => mainWindow?.close());

  ipcMain.handle('manifest:fetch', async () => {
    const { manifest, manifestUrl, resolvedBaseUrl } = await fetchManifest(true);
    return { manifest, manifestUrl, resolvedBaseUrl, summary: summarizeManifest(manifest) };
  });

  ipcMain.handle('ping:server', async (_ev, args?: { host?: string; port?: number }) => {
    const manifest = cachedManifest ?? (await fetchManifest()).manifest;
    const host = args?.host ?? manifest.server?.host;
    const port = args?.port ?? manifest.server?.port ?? 25565;
    if (!host) return { online: false, host: '', port, latencyMs: 0, error: '매니페스트에 서버 주소가 없습니다.' };
    return pingServer({ host, port, timeoutMs: 4000 });
  });

  ipcMain.handle('auth:status', () => ({
    session: publicSession(account),
    hasClientId: isClientIdConfigured(config.azureClientId),
    allowOfflineTest: config.allowOfflineTest,
    offlineMode: settings.offlineMode,
    offlineName: settings.offlineName,
  }));

  ipcMain.handle('auth:start', async () => {
    if (loginInProgress) throw new AuthError('이미 로그인이 진행 중입니다.', 'LOGIN_IN_PROGRESS');
    loginInProgress = true;
    try {
      const session = await loginWithDeviceCode(config.azureClientId, {
        http: createFetchHttp(),
        onDeviceCode: (info) => {
          mainWindow?.webContents.send('auth:device-code', {
            userCode: info.userCode,
            verificationUri: info.verificationUri,
            expiresIn: info.expiresIn,
            interval: info.interval,
          });
        },
      });
      account = session;
      settings.offlineMode = false;
      store.saveSettings(settings);
      store.saveAccount(session, safeStorage);
      mainWindow?.webContents.send('auth:changed', { session: publicSession(session) });
      return { session: publicSession(session) };
    } finally {
      loginInProgress = false;
    }
  });

  ipcMain.handle('auth:offline', (_ev, payload: { username: string }) => {
    if (!config.allowOfflineTest) throw new AuthError('오프라인 테스트 모드가 비활성화되어 있습니다.', 'OFFLINE_DISABLED');
    const session = createOfflineSession(payload?.username ?? settings.offlineName);
    account = session;
    settings.offlineMode = true;
    settings.offlineName = session.username;
    store.saveSettings(settings);
    mainWindow?.webContents.send('auth:changed', { session: publicSession(session) });
    return { session: publicSession(session) };
  });

  ipcMain.handle('auth:logout', () => {
    account = null;
    settings.offlineMode = false;
    store.saveSettings(settings);
    store.saveAccount(null);
    mainWindow?.webContents.send('auth:changed', { session: null });
    return { ok: true };
  });

  ipcMain.handle('java:detect', async () => detectJavas());

  ipcMain.handle('java:download', async () => {
    const manifest = cachedManifest ?? (await fetchManifest()).manifest;
    const major = requiredJavaMajor(manifest.minecraft.version, manifest.minecraft.javaVersion);
    return downloadJava(major);
  });

  ipcMain.handle('java:open-adoptium', async () => {
    const manifest = cachedManifest ?? (await fetchManifest()).manifest;
    const major = requiredJavaMajor(manifest.minecraft.version, manifest.minecraft.javaVersion);
    await shell.openExternal(adoptiumWebsiteUrl(major));
    return { ok: true };
  });

  ipcMain.handle('sync:start', async (_ev, payload?: { verifyAll?: boolean }) => {
    const { manifest, resolvedBaseUrl } = await fetchManifest(true);
    const gameDir = getGameDir(manifest);
    const http = createNodeHttp();
    const result = await syncManifest({
      manifest,
      resolvedBaseUrl,
      gameDir,
      fetcher: (url) => http.fetchBuffer(url),
      verifyAll: Boolean(payload?.verifyAll),
      onProgress: (ev) => mainWindow?.webContents.send('sync:progress', ev),
    });
    for (const p of result.downloaded) pushLog(`[동기화] 다운로드 ${p}`);
    for (const p of result.deleted) pushLog(`[동기화] 구버전 삭제 ${p}`);
    for (const f of result.failed) pushLog(`[동기화] 실패 ${f.path}: ${f.error}`);
    return result;
  });

  ipcMain.handle('game:open-folder', async () => {
    const manifest = cachedManifest ?? (await fetchManifest()).manifest;
    const dir = getGameDir(manifest);
    await fsp.mkdir(dir, { recursive: true });
    await shell.openPath(dir);
    return { ok: true, dir };
  });

  ipcMain.handle('game:launch', async () => {
    if (gameProcess) {
      return { ok: false, code: 'ALREADY_RUNNING', message: '게임이 이미 실행 중입니다.' };
    }
    try {
      pushLog('[런처] 게임 실행 준비를 시작합니다.');
      const { manifest, resolvedBaseUrl } = await fetchManifest(true);
      const gameDir = getGameDir(manifest);
      await fsp.mkdir(gameDir, { recursive: true });

      // 1) 계정 세션
      let session: MinecraftSession;
      if (settings.offlineMode) {
        session = createOfflineSession(settings.offlineName);
      } else if (account && !account.offline) {
        session = account;
        if (account.expiresAt && Date.now() > account.expiresAt - 60_000 && account.msRefreshToken && isClientIdConfigured(config.azureClientId)) {
          pushLog('[인증] 로그인 연장 중…');
          try {
            session = await loginWithRefreshToken(config.azureClientId, account.msRefreshToken, createFetchHttp());
            account = session;
            store.saveAccount(session, safeStorage);
          } catch (err) {
            pushLog(`[인증] 로그인 연장 실패: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      } else {
        return { ok: false, code: 'LOGIN_REQUIRED', message: '먼저 Microsoft 계정으로 로그인해 주세요.' };
      }

      // 2) 모드팩 파일 동기화 (SHA-256 해시 비교 + 구버전 정리)
      const http = createNodeHttp();
      pushLog('[동기화] 모드팩 파일 검사 중…');
      const syncResult = await syncManifest({
        manifest,
        resolvedBaseUrl,
        gameDir,
        fetcher: (url) => http.fetchBuffer(url),
        onProgress: (ev) => mainWindow?.webContents.send('sync:progress', ev),
      });
      pushLog(
        `[동기화] 다운로드 ${syncResult.downloaded.length} · 최신 ${syncResult.skipped.length} · 삭제 ${syncResult.deleted.length} · 실패 ${syncResult.failed.length}`
      );
      if (syncResult.failed.length > 0) {
        return {
          ok: false,
          code: 'SYNC_FAILED',
          message: `모드팩 파일 ${syncResult.failed.length}개를 내려받지 못했습니다: ${syncResult.failed[0].path} (${syncResult.failed[0].error})`,
        };
      }

      // 3) Java 선택
      const requiredMajor = requiredJavaMajor(manifest.minecraft.version, manifest.minecraft.javaVersion);
      const installations = await detectJavaInstallations({ runtimeDir: getRuntimeDir() });
      let selected = pickJava(installations, requiredMajor);
      if (settings.javaPath) {
        const manual = installations.find((j) => j.path.toLowerCase() === settings.javaPath!.toLowerCase());
        if (manual) selected = manual;
      }
      if (!selected) {
        return {
          ok: false,
          code: 'JAVA_REQUIRED',
          requiredMajor,
          message: `Java ${requiredMajor} 이(가) 필요합니다. 자동 다운로드하거나 Adoptium 에서 설치해 주세요.`,
          adoptiumUrl: adoptiumWebsiteUrl(requiredMajor),
        };
      }
      if (selected.major !== requiredMajor) {
        pushLog(`[경고] 이 버전은 Java ${requiredMajor} 이 권장되지만 Java ${selected.major} 을(를) 사용합니다.`);
      }
      pushLog(`[Java] 사용: ${selected.path} (${selected.version})`);

      // 4) 로더/버전 자동 설치
      mainWindow?.webContents.send('sync:progress', { phase: 'verify', message: '게임 버전/로더 확인 중…' });
      const instance = await ensureVersionInstalled({
        manifest,
        gameDir,
        http,
        javaPath: selected.path,
        onLog: pushLog,
      });

      // 5) 실행 인자 생성
      const command = buildLaunchCommand({
        manifest,
        versionJson: instance.versionJson,
        classpath: instance.classpath,
        librariesDir: instance.librariesDir,
        nativesDir: instance.nativesDir,
        assetsDir: instance.assetsDir,
        gameDir,
        javaPath: selected.path,
        memoryMb: settings.ramMb,
        session,
        launcherName: 'otter-club-launcher',
        launcherVersion: app.getVersion(),
      });
      pushLog(`[런처] 실행 명령: ${command.command}`);

      // 6) 게임 프로세스 시작
      const child = spawn(command.javaPath, command.args, { cwd: gameDir, windowsHide: false });
      gameProcess = child;
      child.stdout?.on('data', (d) => {
        for (const line of String(d).split(/\r?\n/)) if (line) pushLog(`[게임] ${line}`);
      });
      child.stderr?.on('data', (d) => {
        for (const line of String(d).split(/\r?\n/)) if (line) pushLog(`[게임] ${line}`);
      });
      child.on('error', (err) => {
        pushLog(`[오류] 게임 프로세스 시작 실패: ${err.message}`);
        gameProcess = null;
        mainWindow?.webContents.send('game:exit', { code: -1, error: err.message });
      });
      child.on('exit', (code) => {
        pushLog(`[런처] 게임 종료 (코드 ${code ?? 'unknown'})`);
        gameProcess = null;
        mainWindow?.webContents.send('game:exit', { code: code ?? -1 });
      });

      return { ok: true, command: command.command, usesQuickPlay: command.usesQuickPlay, pid: child.pid };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      pushLog(`[오류] 게임 실행 실패: ${message}`);
      return { ok: false, code: 'LAUNCH_FAILED', message };
    }
  });

  ipcMain.handle('updater:check', async () => {
    if (!config.autoUpdate) return { ok: false, message: '자동 업데이트가 설정에서 꺼져 있습니다.' };
    if (!app.isPackaged) return { ok: false, message: '개발 모드에서는 자동 업데이트를 확인하지 않습니다.' };
    try {
      await autoUpdater.checkForUpdatesAndNotify();
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    config = loadLauncherConfig({
      appPath: app.getAppPath(),
      resourcesPath: process.resourcesPath,
      userDataPath: app.getPath('userData'),
    }).config;
    store = new LauncherStore(app.getPath('userData'));
    settings = store.loadSettings(config.defaultRamMb);
    const stored = store.loadAccount(safeStorage);
    account = stored.session;
    if (settings.offlineMode) {
      // 이전 실행에서 오프라인 테스트 모드를 켜 두었으면 그 계정으로 복원
      try {
        account = createOfflineSession(settings.offlineName);
      } catch {
        settings.offlineMode = false;
        store.saveSettings(settings);
      }
    }
    registerIpc();
    createWindow();
    setupAutoUpdater();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    if (gameProcess && !gameProcess.killed) {
      try {
        gameProcess.kill();
      } catch {
        /* ignore */
      }
    }
  });
}

// 테스트/디버그용 내보내기 (Electron 밖에서 import 되지 않도록 함수만 노출)
export { fetchManifest };
