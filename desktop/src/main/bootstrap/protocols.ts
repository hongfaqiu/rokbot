import { app, BrowserWindow, nativeImage, protocol } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { handleCanvasProtocolRequest, mimeTypeForPath } from '../canvas-protocol.js';
import { serveAttachmentViaRpcChunks } from '../legacy-media-stream.js';
import { resolveIconAsset } from '../tray-menu.js';
import { DiskAssetCache, isCacheableAssetUrl, isImmutableAttachmentStreamUrl, isImmutableVersionedAvatarUrl } from '../asset-cache.js';
import { DiskMediaRangeCache } from '../media-range-cache.js';
import { enforceAuxiliaryWindowSkipTaskbar } from '../window-state.js';
import type { DesktopMainRuntime } from './runtime.js';
import { isAllowedExternalUrl } from './helpers.js';

export function registerRokbotProtocols(rt: DesktopMainRuntime): void {
  protocol.handle('rokbot-app', async (request) => {
      const u = new URL(request.url);
      const relRaw = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
      const safeRel = path.posix.normalize(relRaw);
      if (safeRel.startsWith('..') || path.posix.isAbsolute(safeRel)) {
        return new Response('Forbidden', { status: 403 });
      }
      let target = path.resolve(rt.webDistDir, safeRel);
      const relCheck = path.relative(rt.webDistDir, target);
      if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
        return new Response('Forbidden', { status: 403 });
      }
      try {
        const buf = await fs.readFile(target);
        return new Response(buf, {
          status: 200,
          headers: { 'Content-Type': mimeTypeForPath(target) },
        });
      } catch {
        if (!path.extname(safeRel)) {
          try {
            target = path.join(rt.webDistDir, 'index.html');
            const buf = await fs.readFile(target);
            return new Response(buf, {
              status: 200,
              headers: { 'Content-Type': 'text/html; charset=utf-8' },
            });
          } catch {
            // ignore
          }
        }
        return new Response('Not found', { status: 404 });
      }
    });

  const assetCache = new DiskAssetCache(path.join(rt.userDataDir, 'asset-cache'));

  const mediaRangeCache = new DiskMediaRangeCache(path.join(rt.userDataDir, 'media-range-cache'));

  const parseContentRangeStartAndTotal = (headers: Headers): { start: number; totalSize: number } | null => {
      const cr = headers.get('content-range');
      if (cr) {
        const m = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(cr.trim());
        if (m) {
          return { start: Number(m[1]), totalSize: Number(m[3]) };
        }
      }
      const cl = Number(headers.get('content-length') || 0);
      if (Number.isFinite(cl) && cl > 0) {
        return { start: 0, totalSize: cl };
      }
      return null;
    };

  protocol.handle('rokbot-host', async (request) => {
      const resolved = await rt.hostBridge.resolveAssetRequest(request.url);
      if (!resolved) {
        return new Response('Unauthorized', { status: 401 });
      }
      let targetParsed: URL | null = null;
      try {
        targetParsed = new URL(resolved.targetUrl);
      } catch {
        targetParsed = null;
      }
      let accountKey = 'active';
      try {
        accountKey = new URL(request.url).hostname || 'active';
      } catch {
        accountKey = 'active';
      }
      const headers = new Headers();
      headers.set('Authorization', `Bearer ${resolved.token}`);
      headers.set('x-sand-slim-avatars', '1');
      for (const reqHeader of [
        'accept',
        'range',
        'if-range',
        'if-none-match',
        'if-modified-since',
        'content-type',
        'x-codeium-csrf-token',
        'cookie',
      ]) {
        const val = request.headers.get(reqHeader);
        if (val) headers.set(reqHeader, val);
      }

      const canCache = Boolean(targetParsed && isCacheableAssetUrl(targetParsed, request.method));
      const isMediaStream = Boolean(targetParsed && isImmutableAttachmentStreamUrl(targetParsed));
      const immutable = Boolean(
        targetParsed && (isImmutableVersionedAvatarUrl(targetParsed) || isMediaStream),
      );
      const reqRange = request.headers.get('range');

      if (canCache && targetParsed && !reqRange) {
        const hit = await assetCache.get(accountKey, targetParsed);
        if (hit) {
          if (!immutable && assetCache.shouldRevalidate(accountKey, targetParsed)) {
            const bgHeaders = new Headers(headers);
            if (hit.meta.etag) bgHeaders.set('If-None-Match', hit.meta.etag);
            if (hit.meta.lastModified) bgHeaders.set('If-Modified-Since', hit.meta.lastModified);
            void fetch(resolved.targetUrl, { method: 'GET', headers: bgHeaders })
              .then(async (bgRes) => {
                if (bgRes.status !== 200) return;
                const ct = bgRes.headers.get('content-type') || '';
                if (!ct.toLowerCase().startsWith('image/')) return;
                const buf = Buffer.from(await bgRes.arrayBuffer());
                await assetCache.put(accountKey, targetParsed!, buf, {
                  contentType: ct,
                  etag: bgRes.headers.get('etag') || undefined,
                  lastModified: bgRes.headers.get('last-modified') || undefined,
                  immutable: false,
                });
              })
              .catch(() => undefined);
          }
          return assetCache.toResponse(hit, immutable);
        }
      }

      if (isMediaStream && targetParsed && (request.method === 'GET' || request.method === 'HEAD')) {
        const rangeHit = await mediaRangeCache.serveCachedRange(
          accountKey,
          targetParsed,
          request.method,
          reqRange,
        );
        if (rangeHit) return rangeHit;
      }

      const fetchInit: RequestInit & { duplex?: 'half' } = {
        method: request.method,
        headers,
      };
      if (request.method !== 'GET' && request.method !== 'HEAD' && request.body) {
        fetchInit.body = request.body;
        fetchInit.duplex = 'half';
      }
      const upstream = await fetch(resolved.targetUrl, fetchInit);

      // Legacy Host fallback: older Hosts lack /local/attachments/stream (404/405/501)
      // and only expose readAttachmentChunk RPC. Translate Range/HEAD/GET transparently.
      if (upstream.status === 404 || upstream.status === 405 || upstream.status === 501) {
        try {
          if (targetParsed && targetParsed.pathname.endsWith('/local/attachments/stream')) {
            const agentId = targetParsed.searchParams.get('agentId') ?? '';
            const rawPath = targetParsed.searchParams.get('path') ?? '';
            if (agentId && rawPath) {
              const chunkResp = await serveAttachmentViaRpcChunks({
                rpc: (m, a) => rt.hostBridge.rpc(m, a),
                cacheKey: targetParsed.origin,
                agentId,
                rawPath,
                method: request.method,
                rangeHeader: reqRange,
              });
              if ((chunkResp.status === 200 || chunkResp.status === 206) && chunkResp.body) {
                const rangeInfo = parseContentRangeStartAndTotal(chunkResp.headers);
                const ct = chunkResp.headers.get('content-type') || 'application/octet-stream';
                if (rangeInfo) {
                  const teed = mediaRangeCache.teeStreamToCache(
                    accountKey,
                    targetParsed,
                    { totalSize: rangeInfo.totalSize, contentType: ct },
                    rangeInfo.start,
                    chunkResp.body,
                  );
                  return new Response(teed, {
                    status: chunkResp.status,
                    statusText: chunkResp.statusText,
                    headers: chunkResp.headers,
                  });
                }
              }
              return chunkResp;
            }
          }
        } catch {
          // fall through to original upstream response
        }
      }

      const respHeaders = new Headers();
      for (const resHeader of [
        'content-type',
        'content-length',
        'content-range',
        'accept-ranges',
        'content-disposition',
        'cache-control',
        'etag',
        'last-modified',
      ]) {
        const val = upstream.headers.get(resHeader);
        if (val) respHeaders.set(resHeader, val);
      }

      const resCt = (upstream.headers.get('content-type') || '').toLowerCase();
      const resLen = Number(upstream.headers.get('content-length') || 0);
      if (
        canCache &&
        targetParsed &&
        upstream.status === 200 &&
        !reqRange &&
        resCt.startsWith('image/') &&
        (resLen === 0 || resLen <= 32 * 1024 * 1024)
      ) {
        const buf = Buffer.from(await upstream.arrayBuffer());
        void assetCache.put(accountKey, targetParsed, buf, {
          contentType: upstream.headers.get('content-type') || 'image/png',
          etag: upstream.headers.get('etag') || undefined,
          lastModified: upstream.headers.get('last-modified') || undefined,
          immutable,
        });
        if (immutable) {
          respHeaders.set('cache-control', 'public, max-age=31536000, immutable');
        }
        respHeaders.set('content-length', String(buf.length));
        return new Response(new Uint8Array(buf), {
          status: 200,
          statusText: upstream.statusText,
          headers: respHeaders,
        });
      }

      if (
        isMediaStream &&
        targetParsed &&
        upstream.body &&
        (upstream.status === 200 || upstream.status === 206) &&
        (resCt.startsWith('video/') || resCt.startsWith('audio/') || reqRange)
      ) {
        const rangeInfo = parseContentRangeStartAndTotal(upstream.headers);
        if (rangeInfo) {
          const teed = mediaRangeCache.teeStreamToCache(
            accountKey,
            targetParsed,
            { totalSize: rangeInfo.totalSize, contentType: resCt || 'application/octet-stream' },
            rangeInfo.start,
            upstream.body,
          );
          return new Response(teed, {
            status: upstream.status,
            statusText: upstream.statusText,
            headers: respHeaders,
          });
        }
      }

      return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: respHeaders,
      });
    });

  protocol.handle('rokbot-canvas', async (request) =>
      handleCanvasProtocolRequest(request.url, {
        hostBridge: rt.hostBridge,
        localCanvasesDir: path.join(rt.userDataDir, 'canvases'),
      }),
    );

  rt.preloadPath = path.join(__dirname, '..', 'preload', 'index.cjs');

  rt.windowIcon = nativeImage.createFromPath(
      resolveIconAsset(rt.assetsDir, process.platform === 'darwin' ? 'rokbot-icon-mac-256.png' : 'rokbot-icon-256.png'),
    );

  if (process.platform === 'darwin' && !rt.windowIcon.isEmpty()) {
      app.dock?.setIcon(rt.windowIcon);
    }

  rt.isAllowedMainAppNavigation = (rawUrl: string): boolean => {
      if (rawUrl.startsWith('rokbot-app://') || rawUrl.startsWith('rokbot-canvas://')) {
        return true;
      }
      const devUrl = process.env.ROKBOT_WEB_URL?.trim();
      if (devUrl && isAllowedExternalUrl(devUrl)) {
        try {
          return new URL(rawUrl).origin === new URL(devUrl).origin;
        } catch {
          return false;
        }
      }
      return false;
    };

  rt.attachAuxiliarySkipTaskbarGuards = (win: BrowserWindow) => {
      enforceAuxiliaryWindowSkipTaskbar(win);
      win.on('show', () => enforceAuxiliaryWindowSkipTaskbar(win));
      win.on('focus', () => enforceAuxiliaryWindowSkipTaskbar(win));
    };
}
