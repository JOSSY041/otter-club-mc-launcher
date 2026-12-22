/**
 * preload.ts — contextBridge 로 renderer 에 안전한 API(window.otterAPI) 노출
 */

import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_ev: IpcRendererEvent, payload: T) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api = {
  getInfo: () => ipcRenderer.invoke('app:info'),
  getConfig: () => ipcRenderer.invoke('config:get'),
  fetchManifest: () => ipcRenderer.invoke('manifest:fetch'),
  ping: (args?: { host?: string; port?: number }) => ipcRenderer.invoke('ping:server', args),
  auth: {
    status: () => ipcRenderer.invoke('auth:status'),
    start: () => ipcRenderer.invoke('auth:start'),
    offline: (username: string) => ipcRenderer.invoke('auth:offline', { username }),
    logout: () => ipcRenderer.invoke('auth:logout'),
    onDeviceCode: (cb: (info: { userCode: string; verificationUri: string; expiresIn: number; interval: number }) => void) =>
      subscribe('auth:device-code', cb),
    onChanged: (cb: (info: { session: Record<string, unknown> | null }) => void) => subscribe('auth:changed', cb),
  },
  java: {
    detect: () => ipcRenderer.invoke('java:detect'),
    download: () => ipcRenderer.invoke('java:download'),
    openAdoptium: () => ipcRenderer.invoke('java:open-adoptium'),
  },
  sync: {
    start: (opts?: { verifyAll?: boolean }) => ipcRenderer.invoke('sync:start', opts),
    onProgress: (cb: (ev: Record<string, unknown>) => void) => subscribe('sync:progress', cb),
  },
  settings: {
    save: (patch: { ramMb?: number; javaPath?: string }) => ipcRenderer.invoke('settings:save', patch),
  },
  game: {
    launch: () => ipcRenderer.invoke('game:launch'),
    openFolder: () => ipcRenderer.invoke('game:open-folder'),
    onLog: (cb: (info: { line: string }) => void) => subscribe('game:log', cb),
    onExit: (cb: (info: { code: number; error?: string }) => void) => subscribe('game:exit', cb),
  },
  updater: {
    check: () => ipcRenderer.invoke('updater:check'),
    onStatus: (cb: (info: { status: string; detail?: string }) => void) => subscribe('updater:status', cb),
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    maximize: () => ipcRenderer.invoke('window:maximize'),
    close: () => ipcRenderer.invoke('window:close'),
  },
};

contextBridge.exposeInMainWorld('otterAPI', api);
export type OtterApi = typeof api;
