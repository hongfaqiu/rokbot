import React, { useEffect, useRef, useState } from 'react';
import { Play, RefreshCw } from 'lucide-react';
import { bi } from '@/lib/i18n';
import { appendThumbnailWidthParam, computeConstrainedImageBox, getCachedMediaDims, isImageSrcLoaded, markImageSrcLoaded, readCachedMediaBlobUrl, setCachedMediaDims, writeCachedMediaBlob, writeCachedMediaDataUrl } from '@/lib/media-cache';
import { useViewportMediaVisible } from '@/lib/viewport-lazy';
import { loadAttachmentBlobUrlViaChunks } from '@/lib/legacy-media-fallback';
import { useSessionStore } from '@/stores/session-store';
import { api } from '@/transport';
import { VideoDurationPill } from '../AttachmentPreview';
import { uint8ArrayToBase64, buildAttachmentStreamUrl } from './helpers';

const RESOLVED_IMAGE_URL_CACHE_MAX = 240;
const RESOLVED_IMAGE_DIMS_CACHE_MAX = 1500;
const resolvedImageCache = new Map<string, string>();
const resolvedImageDimsCache = new Map<string, { w: number; h: number }>();

function setCachedImage(key: string, dataUrl: string): void {
  if (!key || !dataUrl) return;
  if (resolvedImageCache.has(key)) {
    resolvedImageCache.delete(key);
  } else if (resolvedImageCache.size >= RESOLVED_IMAGE_URL_CACHE_MAX) {
    const oldestKey = resolvedImageCache.keys().next().value;
    if (oldestKey !== undefined) resolvedImageCache.delete(oldestKey);
  }
  resolvedImageCache.set(key, dataUrl);
  if (dataUrl.startsWith('data:')) {
    void writeCachedMediaDataUrl(`img:${key}`, dataUrl);
  }
}

function setCachedImageDims(key: string, w: number, h: number): void {
  if (!key || !(w > 0) || !(h > 0)) return;
  const existing = resolvedImageDimsCache.get(key);
  if (existing && existing.w === w && existing.h === h) {
    return;
  }
  if (existing) {
    resolvedImageDimsCache.delete(key);
  } else if (resolvedImageDimsCache.size >= RESOLVED_IMAGE_DIMS_CACHE_MAX) {
    const oldestKey = resolvedImageDimsCache.keys().next().value;
    if (oldestKey !== undefined) resolvedImageDimsCache.delete(oldestKey);
  }
  resolvedImageDimsCache.set(key, { w, h });
  setCachedMediaDims(key, w, h);
}

export const SizedStreamImage: React.FC<{
  src: string;
  alt: string;
  maxW?: number;
  maxH?: number;
  compactMaxW?: number;
  compactMaxH?: number;
  className?: string;
}> = React.memo(
  ({ src, alt, maxW = 380, maxH = 380, compactMaxW = 260, compactMaxH = 300, className = '' }) => {
    const displaySrc = appendThumbnailWidthParam(src, 720);
    const [knownDims, setKnownDims] = useState<{ w: number; h: number } | null>(() =>
      src ? resolvedImageDimsCache.get(src) ?? getCachedMediaDims(src) ?? null : null,
    );
    const [loaded, setLoaded] = useState<boolean>(() => isImageSrcLoaded(displaySrc));
    const isCompactViewport = typeof window !== 'undefined' && window.innerWidth < 640;
    const box = computeConstrainedImageBox(
      knownDims?.w,
      knownDims?.h,
      isCompactViewport ? compactMaxW : maxW,
      isCompactViewport ? compactMaxH : maxH,
    );

    useEffect(() => {
      setLoaded(isImageSrcLoaded(displaySrc));
      setKnownDims(src ? resolvedImageDimsCache.get(src) ?? getCachedMediaDims(src) ?? null : null);
    }, [displaySrc, src]);

    const handleReady = (el: HTMLImageElement) => {
      if (el.naturalWidth > 0 && el.naturalHeight > 0) {
        if (src) setCachedImageDims(src, el.naturalWidth, el.naturalHeight);
        setKnownDims((prev) =>
          prev && prev.w === el.naturalWidth && prev.h === el.naturalHeight
            ? prev
            : { w: el.naturalWidth, h: el.naturalHeight },
        );
      }
      if (displaySrc) markImageSrcLoaded(displaySrc);
      setLoaded((prev) => (prev ? prev : true));
    };

    if (box) {
      return (
        <span
          className="relative block min-w-0 bg-[var(--rok-bg-surface-2)]/40"
          style={{ width: `min(100%, ${box.width}px)` }}
        >
          <span
            className="relative block w-full"
            style={{ aspectRatio: `${box.width} / ${box.height}` }}
          >
            {!loaded && <span aria-hidden="true" className="absolute inset-0 rok-shimmer" />}
            <img
              ref={(el) => {
                if (el && el.complete && el.naturalWidth > 0) {
                  if (
                    !knownDims ||
                    knownDims.w !== el.naturalWidth ||
                    knownDims.h !== el.naturalHeight ||
                    !loaded
                  ) {
                    handleReady(el);
                  }
                }
              }}
              src={displaySrc}
              alt={alt}
              width={knownDims?.w}
              height={knownDims?.h}
              decoding="async"
              onLoad={(e) => handleReady(e.currentTarget)}
              className={`w-full h-full object-contain block transition-opacity duration-150 ${
                loaded ? 'opacity-100' : 'opacity-0'
              } ${className}`}
            />
          </span>
        </span>
      );
    }

    return (
      <span className="relative block w-fit max-w-[260px] sm:max-w-[380px] max-h-[300px] sm:max-h-[380px] min-w-0">
        {!loaded && (
          <span aria-hidden="true" className="block w-[260px] max-w-full h-[180px] rok-shimmer" />
        )}
        <img
          ref={(el) => {
            if (el && el.complete && el.naturalWidth > 0) {
              if (
                !knownDims ||
                knownDims.w !== el.naturalWidth ||
                knownDims.h !== el.naturalHeight ||
                !loaded
              ) {
                handleReady(el);
              }
            }
          }}
          src={displaySrc}
          alt={alt}
          decoding="async"
          onLoad={(e) => handleReady(e.currentTarget)}
          className={`w-auto h-auto max-w-[260px] sm:max-w-[380px] max-h-[300px] sm:max-h-[380px] object-contain block transition-opacity duration-150 ${
            loaded ? 'opacity-100' : 'opacity-0 absolute inset-0'
          } ${className}`}
        />
      </span>
    );
  },
);
SizedStreamImage.displayName = 'SizedStreamImage';

const AttachmentImageInner: React.FC<{
  agentId: string;
  path?: string;
  src?: string;
  name: string;
  width?: number;
  height?: number;
  onClick: (resolvedSrc: string) => void;
  onContextMenu?: (e: React.MouseEvent, resolvedSrc: string) => void;
}> = ({ agentId, path, src, name, width, height, onClick, onContextMenu }) => {
  const lang = useSessionStore((s) => s.lang);
  const containerRef = useRef<HTMLDivElement | HTMLButtonElement | null>(null);
  const onClickRef = useRef(onClick);
  onClickRef.current = onClick;
  const onContextMenuRef = useRef(onContextMenu);
  onContextMenuRef.current = onContextMenu;
  const cacheKey = path ? `${agentId}:${path}` : '';
  const dimKey = cacheKey || src || '';
  const directDataOrBlob = src && /^(?:data:|blob:)/i.test(src) ? src : '';
  const fullStreamUrl = path
    ? api.transport.assetUrl(
        `/local/attachments/stream?agentId=${encodeURIComponent(agentId)}&path=${encodeURIComponent(path)}`,
      )
    : src
      ? api.transport.assetUrl(src)
      : '';
  const thumbStreamUrl = path ? appendThumbnailWidthParam(fullStreamUrl, 720) : fullStreamUrl;
  const preferDesktopStream = Boolean(thumbStreamUrl && thumbStreamUrl.startsWith('rokbot-host://'));
  const hasImmediateSrc = Boolean(
    directDataOrBlob ||
      preferDesktopStream ||
      (cacheKey && resolvedImageCache.has(cacheKey)) ||
      (!path && src),
  );
  const [retryTick, setRetryTick] = useState(0);
  const isTouchDevice =
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches);
  const inViewport = useViewportMediaVisible(containerRef, hasImmediateSrc || retryTick > 0, {
    rootMargin: isTouchDevice ? '250px 0px' : '500px 0px',
    settleMs: isTouchDevice ? 140 : 30,
  });
  const initialDataUrl =
    directDataOrBlob ||
    (cacheKey ? (resolvedImageCache.get(cacheKey) ?? '') : '') ||
    (preferDesktopStream ? thumbStreamUrl : '') ||
    (!path && src ? api.transport.assetUrl(src) : '');
  const initialDims =
    width && height && width > 0 && height > 0
      ? { w: width, h: height }
      : dimKey
        ? resolvedImageDimsCache.get(dimKey) ?? getCachedMediaDims(dimKey) ?? null
        : null;
  const [dataUrl, setDataUrl] = useState<string>(() => initialDataUrl);
  const [knownDims, setKnownDims] = useState<{ w: number; h: number } | null>(() => initialDims);
  const [loaded, setLoaded] = useState<boolean>(() =>
    Boolean(initialDataUrl && isImageSrcLoaded(initialDataUrl)),
  );
  const [loadFailed, setLoadFailed] = useState(false);
  const triedRpcRef = useRef(false);
  const triedStreamRef = useRef(preferDesktopStream);
  const triedChunkRef = useRef(false);
  const isCompactViewport = typeof window !== 'undefined' && window.innerWidth < 640;
  const placeholderBox = computeConstrainedImageBox(
    knownDims?.w,
    knownDims?.h,
    isCompactViewport ? 300 : 360,
    isCompactViewport ? 340 : 380,
  );

  useEffect(() => {
    const applyNextUrl = (nextUrl: string) => {
      setDataUrl((prev) => {
        if (prev !== nextUrl) {
          setLoaded(isImageSrcLoaded(nextUrl));
        }
        return nextUrl;
      });
      setLoadFailed(false);
    };

    if (directDataOrBlob) {
      applyNextUrl(directDataOrBlob);
      return;
    }
    if (!path) {
      if (src) {
        applyNextUrl(api.transport.assetUrl(src));
      }
      return;
    }
    const cached = resolvedImageCache.get(cacheKey);
    if (cached && retryTick === 0) {
      applyNextUrl(cached);
      return;
    }
    if (!inViewport && !hasImmediateSrc && retryTick === 0) {
      return;
    }
    if (preferDesktopStream && retryTick === 0) {
      triedStreamRef.current = true;
      triedRpcRef.current = false;
      triedChunkRef.current = false;
      applyNextUrl(thumbStreamUrl);
      return;
    }
    let cancelled = false;
    triedRpcRef.current = true;
    triedStreamRef.current = false;
    triedChunkRef.current = false;
    setLoadFailed(false);
    void (async () => {
      if (retryTick === 0 && cacheKey) {
        const persistedUrl = await readCachedMediaBlobUrl(`img:${cacheKey}`);
        if (!cancelled && persistedUrl) {
          setCachedImage(cacheKey, persistedUrl);
          applyNextUrl(persistedUrl);
          return;
        }
      }
      const candidates: string[] = [path];
      if (/^file:/i.test(path)) {
        const stripped = path.replace(/^file:\/\//i, '').replace(/^file:/i, '');
        if (stripped && stripped !== path) candidates.push(stripped);
      } else if (path.startsWith('/')) {
        candidates.push(`file://${path}`);
      }

      for (const candidate of candidates) {
        try {
          const res = await api.readAttachmentImage(candidate, agentId);
          if (cancelled) return;
          if (res?.dataUrl) {
            setCachedImage(cacheKey, res.dataUrl);
            applyNextUrl(res.dataUrl);
            return;
          }
        } catch {
          // Try next path candidate / legacy fallback
        }
      }

      // Legacy Host fallback: POST /connect/attachment for file: URLs
      const fileCandidate = /^file:/i.test(path) ? path : path.startsWith('/') ? `file://${path}` : '';
      if (fileCandidate) {
        try {
          const connectRes = await api.transport.request<{ dataUrl?: string }>({
            method: 'POST',
            path: '/connect/attachment',
            body: { url: fileCandidate },
          });
          if (cancelled) return;
          const connectDataUrl = connectRes?.data?.dataUrl;
          if (connectDataUrl) {
            setCachedImage(cacheKey, connectDataUrl);
            applyNextUrl(connectDataUrl);
            return;
          }
        } catch {
          // Continue to stream/chunk fallback
        }
      }

      if (cancelled) return;
      triedStreamRef.current = true;
      const fallback = src
        ? api.transport.assetUrl(src)
        : api.transport.assetUrl(
            `/local/attachments/stream?agentId=${encodeURIComponent(agentId)}&path=${encodeURIComponent(path)}`,
          );
      if (fallback) {
        applyNextUrl(fallback);
      } else {
        setLoadFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    agentId,
    cacheKey,
    directDataOrBlob,
    hasImmediateSrc,
    inViewport,
    path,
    preferDesktopStream,
    retryTick,
    src,
    thumbStreamUrl,
  ]);

  const handleImageError = () => {
    if (!path) {
      setLoadFailed(true);
      return;
    }
    if (!triedRpcRef.current) {
      triedRpcRef.current = true;
      void api
        .readAttachmentImage(path, agentId)
        .then((res) => {
          if (res?.dataUrl) {
            setCachedImage(cacheKey, res.dataUrl);
            setLoaded(false);
            setDataUrl(res.dataUrl);
            setLoadFailed(false);
            return;
          }
          setLoadFailed(true);
        })
        .catch(() => setLoadFailed(true));
      return;
    }
    if (!triedStreamRef.current) {
      triedStreamRef.current = true;
      const streamFallback = src
        ? api.transport.assetUrl(src)
        : api.transport.assetUrl(
            `/local/attachments/stream?agentId=${encodeURIComponent(agentId)}&path=${encodeURIComponent(path)}`,
          );
      if (streamFallback && streamFallback !== dataUrl) {
        setLoaded(false);
        setDataUrl(streamFallback);
        return;
      }
    }
    if (!triedChunkRef.current) {
      triedChunkRef.current = true;
      void api
        .readAttachmentChunk(agentId, path, 0, 8 * 1024 * 1024)
        .then((chunk) => {
          if (chunk?.bytesBase64 && chunk.totalSize <= 8 * 1024 * 1024) {
            const mime = chunk.mime || 'image/png';
            const assembled = `data:${mime};base64,${chunk.bytesBase64}`;
            setCachedImage(cacheKey, assembled);
            setLoaded(false);
            setDataUrl(assembled);
            setLoadFailed(false);
            return;
          }
          setLoadFailed(true);
        })
        .catch(() => setLoadFailed(true));
      return;
    }
    setLoadFailed(true);
  };

  if (loadFailed) {
    return (
      <div
        data-testid="attachment-image-error"
        className="w-full max-w-[220px] min-w-0 h-[120px] rounded-[14px] border border-[var(--rok-border-subtle)] bg-[var(--rok-bg-surface-2)] flex flex-col items-center justify-center gap-2 text-xs text-[var(--rok-text-muted)]"
      >
        <span className="truncate max-w-[180px]">{bi('图片加载失败', 'Failed to load image', lang)}</span>
        <button
          type="button"
          data-testid="attachment-image-retry"
          onClick={() => {
            if (cacheKey) resolvedImageCache.delete(cacheKey);
            triedRpcRef.current = false;
            triedStreamRef.current = false;
            triedChunkRef.current = false;
            setDataUrl('');
            setLoadFailed(false);
            setLoaded(false);
            setRetryTick((t) => t + 1);
          }}
          className="h-7 px-3 rounded-full bg-[var(--rok-bg-card)] border border-[var(--rok-border)] text-[var(--rok-text-primary)] font-semibold inline-flex items-center gap-1 cursor-pointer"
        >
          <RefreshCw className="w-3 h-3" />
          <span>{bi('重试', 'Retry', lang)}</span>
        </button>
      </div>
    );
  }

  if (!dataUrl) {
    return (
      <div
        ref={(el) => {
          containerRef.current = el;
        }}
        data-testid="attachment-image-loading"
        aria-busy="true"
        aria-label={bi('图片加载中', 'Loading image', lang)}
        style={
          placeholderBox
            ? {
                width: `min(100%, ${placeholderBox.width}px)`,
              }
            : undefined
        }
        className={`${
          placeholderBox ? 'relative block ' : 'w-[240px] max-w-full h-[180px] rok-shimmer '
        }min-w-0 rounded-[14px] overflow-hidden border border-[var(--rok-border-subtle)]`}
      >
        {placeholderBox && (
          <div
            aria-hidden="true"
            className="relative w-full rok-shimmer"
            style={{ aspectRatio: `${placeholderBox.width} / ${placeholderBox.height}` }}
          />
        )}
      </div>
    );
  }

  const openFullSrc =
    preferDesktopStream && dataUrl === thumbStreamUrl && fullStreamUrl ? fullStreamUrl : dataUrl;

  const handleImageReady = (el: HTMLImageElement) => {
    if (el.naturalWidth > 0 && el.naturalHeight > 0) {
      if (dimKey) setCachedImageDims(dimKey, el.naturalWidth, el.naturalHeight);
      setKnownDims((prev) =>
        prev && prev.w === el.naturalWidth && prev.h === el.naturalHeight
          ? prev
          : { w: el.naturalWidth, h: el.naturalHeight },
      );
    }
    if (dataUrl) markImageSrcLoaded(dataUrl);
    setLoaded((prev) => (prev ? prev : true));
  };

  if (placeholderBox) {
    return (
      <button
        ref={(el) => {
          containerRef.current = el;
        }}
        type="button"
        onClick={() => onClickRef.current(openFullSrc)}
        onContextMenu={(e) => {
          if (!onContextMenuRef.current) return;
          e.preventDefault();
          e.stopPropagation();
          onContextMenuRef.current(e, openFullSrc);
        }}
        style={{ width: `min(100%, ${placeholderBox.width}px)` }}
        className="group/img relative block max-w-[min(100%,300px)] sm:max-w-[min(100%,360px)] min-w-0 rounded-[14px] overflow-hidden border border-[var(--rok-border-subtle)] shadow-xs cursor-zoom-in focus:outline-none bg-white dark:bg-[var(--rok-bg-card)]"
      >
        <div
          className="relative w-full"
          style={{ aspectRatio: `${placeholderBox.width} / ${placeholderBox.height}` }}
        >
          {!loaded && <div aria-hidden="true" className="absolute inset-0 rok-shimmer" />}
          <img
            key={retryTick}
            ref={(el) => {
              if (el && el.complete && el.naturalWidth > 0) {
                if (
                  !knownDims ||
                  knownDims.w !== el.naturalWidth ||
                  knownDims.h !== el.naturalHeight ||
                  !loaded
                ) {
                  handleImageReady(el);
                }
              }
            }}
            src={dataUrl}
            alt={name}
            width={knownDims?.w}
            height={knownDims?.h}
            decoding="async"
            onLoad={(e) => handleImageReady(e.currentTarget)}
            onError={handleImageError}
            className={`w-full h-full max-w-full object-contain block transition-opacity duration-150 group-hover/img:scale-[1.01] ${
              loaded ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </div>
      </button>
    );
  }

  return (
    <button
      ref={(el) => {
        containerRef.current = el;
      }}
      type="button"
      onClick={() => onClickRef.current(openFullSrc)}
      onContextMenu={(e) => {
        if (!onContextMenuRef.current) return;
        e.preventDefault();
        e.stopPropagation();
        onContextMenuRef.current(e, openFullSrc);
      }}
      className="group/img relative block w-fit max-w-[min(100%,300px)] sm:max-w-[min(100%,360px)] max-h-[340px] sm:max-h-[380px] min-w-0 rounded-[14px] overflow-hidden border border-[var(--rok-border-subtle)] shadow-xs cursor-zoom-in focus:outline-none bg-white dark:bg-[var(--rok-bg-card)]"
    >
      {!loaded && (
        <div aria-hidden="true" className="w-[240px] max-w-full h-[180px] min-w-0 rok-shimmer" />
      )}
      <img
        key={retryTick}
        ref={(el) => {
          if (el && el.complete && el.naturalWidth > 0) {
            if (
              !knownDims ||
              knownDims.w !== el.naturalWidth ||
              knownDims.h !== el.naturalHeight ||
              !loaded
            ) {
              handleImageReady(el);
            }
          }
        }}
        src={dataUrl}
        alt={name}
        decoding="async"
        onLoad={(e) => handleImageReady(e.currentTarget)}
        onError={handleImageError}
        className={`w-auto h-auto max-w-full max-h-[340px] sm:max-h-[380px] min-w-0 min-h-0 object-contain block transition-opacity duration-150 group-hover/img:scale-[1.01] ${
          loaded ? 'opacity-100' : 'opacity-0 absolute inset-0'
        }`}
      />
    </button>
  );
};

export const AttachmentImage = React.memo(
  AttachmentImageInner,
  (prev, next) =>
    prev.agentId === next.agentId &&
    prev.path === next.path &&
    prev.src === next.src &&
    prev.name === next.name &&
    prev.width === next.width &&
    prev.height === next.height,
);
AttachmentImage.displayName = 'AttachmentImage';

export const VideoPosterTile: React.FC<{
  src: string;
  posterUrl?: string;
  durationMs?: number;
  name: string;
  agentId?: string;
  path?: string;
  onOpen: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}> = ({ src, posterUrl, durationMs, name, agentId, path, onOpen, onContextMenu }) => {
  const tileRef = useRef<HTMLButtonElement | null>(null);
  const inViewport = useViewportMediaVisible(tileRef, Boolean(posterUrl), {
    rootMargin: '200px 0px',
    settleMs: 80,
  });
  const [durationSec, setDurationSec] = useState<number | undefined>(
    durationMs && durationMs > 0 ? durationMs / 1000 : undefined,
  );
  const [fallbackSrc, setFallbackSrc] = useState<string | null>(null);
  const [fallbackTried, setFallbackTried] = useState(false);
  const [cachedPosterUrl, setCachedPosterUrl] = useState<string | null>(null);
  const posterCacheKey = agentId && path ? `poster:${agentId}:${path}` : '';

  useEffect(() => {
    if (posterUrl || !posterCacheKey) return;
    let cancelled = false;
    void readCachedMediaBlobUrl(posterCacheKey).then((hit) => {
      if (!cancelled && hit) setCachedPosterUrl(hit);
    });
    return () => {
      cancelled = true;
    };
  }, [posterCacheKey, posterUrl]);

  const effectivePosterUrl = posterUrl || cachedPosterUrl || undefined;
  const effectiveSrc = fallbackSrc ?? src;
  const videoSrc =
    !effectivePosterUrl && !effectiveSrc.startsWith('blob:') && !effectiveSrc.includes('#')
      ? `${effectiveSrc}#t=0.1`
      : effectiveSrc;

  return (
    <button
      ref={tileRef}
      type="button"
      data-testid="video-attachment-card"
      onClick={onOpen}
      onContextMenu={
        onContextMenu
          ? (e) => {
              e.preventDefault();
              e.stopPropagation();
              onContextMenu(e);
            }
          : undefined
      }
      aria-label={name}
      className="group/vid relative rounded-[16px] overflow-hidden border border-[var(--rok-border)] bg-black/95 w-[240px] sm:w-[300px] h-[170px] sm:h-[200px] shadow-xs cursor-pointer block focus:outline-none"
    >
      {effectivePosterUrl ? (
        <img
          src={effectivePosterUrl}
          alt={name}
          loading="lazy"
          decoding="async"
          className="w-full h-full object-cover"
        />
      ) : !inViewport ? (
        <div aria-hidden="true" className="w-full h-full bg-black/90" />
      ) : (
        <video
          preload="metadata"
          muted
          playsInline
          src={videoSrc}
          onError={() => {
            if (fallbackTried || !agentId || !path) return;
            setFallbackTried(true);
            void loadAttachmentBlobUrlViaChunks(agentId, path).then((blobUrl) => {
              if (blobUrl) setFallbackSrc(blobUrl);
            });
          }}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setDurationSec(d);
          }}
          onLoadedData={(e) => {
            if (!posterCacheKey || effectivePosterUrl) return;
            const v = e.currentTarget;
            if (v.videoWidth <= 0 || v.videoHeight <= 0) return;
            try {
              const scale = Math.min(1, 480 / Math.max(v.videoWidth, v.videoHeight));
              const cw = Math.max(1, Math.round(v.videoWidth * scale));
              const ch = Math.max(1, Math.round(v.videoHeight * scale));
              const canvas = document.createElement('canvas');
              canvas.width = cw;
              canvas.height = ch;
              const ctx = canvas.getContext('2d');
              if (!ctx) return;
              ctx.drawImage(v, 0, 0, cw, ch);
              canvas.toBlob(
                (blob) => {
                  if (blob && blob.size > 0) {
                    void writeCachedMediaBlob(posterCacheKey, blob, 'image/jpeg');
                  }
                },
                'image/jpeg',
                0.78,
              );
            } catch {
              // ignore tainted canvas / unsupported capture
            }
          }}
          className="w-full h-full object-cover pointer-events-none"
        />
      )}
      <div className="absolute inset-0 bg-black/20 group-hover/vid:bg-black/30 transition flex items-center justify-center">
        <span className="w-11 h-11 rounded-full bg-black/65 text-white flex items-center justify-center shadow-md group-hover/vid:scale-105 transition-transform">
          <Play className="w-5 h-5 fill-current ml-0.5" />
        </span>
      </div>
      <VideoDurationPill
        durationSec={durationSec}
        className="absolute bottom-2 right-2"
      />
    </button>
  );
};
