import { app, protocol, screen, type WebContents } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { DesktopPlatform } from '../../shared/desktop-bridge.js';

export const isHeadlessSmoke = process.env.ROKBOT_HEADLESS_SMOKE === '1' || process.argv.includes('--headless-smoke');

export function desktopPlatform(): DesktopPlatform {
  if (process.platform === 'darwin') return 'darwin';
  if (process.platform === 'win32') return 'win32';
  return 'linux';
}

export function resolveAssetsRoot(): string {
  const candidates = [
    path.join(app.getAppPath(), 'assets'),
    path.join(__dirname, '..', '..', 'assets'),
    path.join(__dirname, '..', '..', '..', 'packages', 'design-tokens', 'assets'),
  ];
  return process.env.ROKBOT_ASSETS_DIR || candidates[0]!;
}

export async function resolveExistingDir(candidates: string[]): Promise<string | null> {
  for (const dir of candidates) {
    try {
      const st = await fs.stat(dir);
      if (st.isDirectory()) return dir;
    } catch {
      // try next
    }
  }
  return null;
}

export async function resolveWebDistDir(): Promise<string> {
  if (process.env.ROKBOT_WEB_DIST?.trim()) {
    return path.resolve(process.env.ROKBOT_WEB_DIST.trim());
  }
  const found = await resolveExistingDir([
    path.join(app.getAppPath(), 'web-dist'),
    path.join(__dirname, '..', 'web-dist'),
    path.join(__dirname, '..', '..', '..', 'packages', 'web-ui', 'dist'),
    path.join(__dirname, '..', '..', 'stub-web'),
  ]);
  return found ?? path.join(__dirname, '..', '..', 'stub-web');
}

export function isAllowedExternalUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getActiveDisplayWorkArea() {
  try {
    const pt = screen.getCursorScreenPoint();
    return screen.getDisplayNearestPoint(pt).workArea;
  } catch {
    return screen.getPrimaryDisplay().workArea;
  }
}

export function navigateWebContentsHistory(contents: WebContents, direction: 'back' | 'forward'): boolean {
  if (contents.isDestroyed()) return false;
  const navHist = (contents as unknown as {
    navigationHistory?: {
      canGoBack?: () => boolean;
      canGoForward?: () => boolean;
      goBack?: () => void;
      goForward?: () => void;
    };
  }).navigationHistory;

  if (direction === 'back') {
    if (navHist?.canGoBack?.()) {
      navHist.goBack?.();
      return true;
    }
    if (contents.canGoBack()) {
      contents.goBack();
      return true;
    }
    return false;
  }

  if (navHist?.canGoForward?.()) {
    navHist.goForward?.();
    return true;
  }
  if (contents.canGoForward()) {
    contents.goForward();
    return true;
  }
  return false;
}
