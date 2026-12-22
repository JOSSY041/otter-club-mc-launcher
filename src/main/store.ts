/**
 * store.ts — 런처 설정/계정 저장소 (userData 폴더)
 * - 설정: settings.json
 * - 계정: account.json (MS refresh token 은 safeStorage 로 암호화)
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import type { MinecraftSession } from './auth';

export interface LauncherSettings {
  ramMb: number;
  javaPath?: string;
  offlineMode: boolean;
  offlineName: string;
}

export interface StoredAccount {
  session: MinecraftSession | null;
  /** safeStorage 로 암호화된 MS refresh token (base64) */
  encryptedRefreshToken?: string;
}

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export class LauncherStore {
  private settingsPath: string;
  private accountPath: string;

  constructor(private dir: string) {
    this.settingsPath = path.join(dir, 'settings.json');
    this.accountPath = path.join(dir, 'account.json');
  }

  loadSettings(defaultRamMb: number): LauncherSettings {
    try {
      const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'));
      return {
        ramMb: Number(raw.ramMb) || defaultRamMb,
        javaPath: typeof raw.javaPath === 'string' ? raw.javaPath : undefined,
        offlineMode: Boolean(raw.offlineMode),
        offlineName: typeof raw.offlineName === 'string' && raw.offlineName ? raw.offlineName : 'TestPlayer',
      };
    } catch {
      return { ramMb: defaultRamMb, offlineMode: false, offlineName: 'TestPlayer' };
    }
  }

  saveSettings(settings: LauncherSettings): void {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(this.settingsPath, JSON.stringify(settings, null, 2), 'utf8');
  }

  loadAccount(safeStorage?: SafeStorageLike): StoredAccount {
    try {
      const raw = JSON.parse(fs.readFileSync(this.accountPath, 'utf8'));
      let encryptedRefreshToken: string | undefined =
        typeof raw.encryptedRefreshToken === 'string' ? raw.encryptedRefreshToken : undefined;
      if (encryptedRefreshToken && safeStorage?.isEncryptionAvailable()) {
        try {
          const decrypted = safeStorage.decryptString(Buffer.from(encryptedRefreshToken, 'base64'));
          if (raw.session) raw.session.msRefreshToken = decrypted;
        } catch {
          encryptedRefreshToken = undefined;
        }
      }
      if (raw.session && typeof raw.session === 'object' && raw.session.username) {
        return { session: raw.session as MinecraftSession, encryptedRefreshToken };
      }
    } catch {
      /* 없음/손상 */
    }
    return { session: null };
  }

  saveAccount(session: MinecraftSession | null, safeStorage?: SafeStorageLike): void {
    fs.mkdirSync(this.dir, { recursive: true });
    if (!session) {
      fs.rmSync(this.accountPath, { force: true });
      return;
    }
    const clone: MinecraftSession = { ...session };
    let encryptedRefreshToken: string | undefined;
    if (clone.msRefreshToken && safeStorage?.isEncryptionAvailable()) {
      encryptedRefreshToken = safeStorage.encryptString(clone.msRefreshToken).toString('base64');
      delete clone.msRefreshToken;
    } else if (clone.msRefreshToken) {
      // 암호화 불가 플랫폼(리눅스 키링 없음 등)에서는 refresh token 을 저장하지 않는다.
      delete clone.msRefreshToken;
    }
    fs.writeFileSync(this.accountPath, JSON.stringify({ session: clone, encryptedRefreshToken }, null, 2), 'utf8');
  }
}
