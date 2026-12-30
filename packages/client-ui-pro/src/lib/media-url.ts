import type { NativeWeChatClient } from "@agent-wechat/shared";
import { tryDesktopProxyUrl } from "./tauri-bridge.ts";

export type MediaLinkContext = {
  client: NativeWeChatClient;
  desktopConnectionId?: string;
  mediaStreamBaseUrl?: string;
};

const MAX_OBJECT_URLS = 400;
const MAX_CONCURRENCY = 8;

type CacheEntry = {
  url: string;
  touched: number;
};

const objectUrlCache = new Map<string, CacheEntry>();
const failedCache = new Map<string, number>();
const inflight = new Map<string, Promise<string | null>>();

let activeFetches = 0;
const waitQueue: Array<() => void> = [];

function acquireSlot(): Promise<void> {
  if (activeFetches < MAX_CONCURRENCY) {
    activeFetches += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waitQueue.push(() => {
      activeFetches += 1;
      resolve();
    });
  });
}

function releaseSlot(): void {
  activeFetches = Math.max(0, activeFetches - 1);
  const next = waitQueue.shift();
  if (next) next();
}

function evictIfNeeded(): void {
  if (objectUrlCache.size <= MAX_OBJECT_URLS) return;
  const entries = [...objectUrlCache.entries()].sort((a, b) => a[1].touched - b[1].touched);
  const removeCount = Math.max(1, objectUrlCache.size - Math.floor(MAX_OBJECT_URLS * 0.8));
  for (let i = 0; i < removeCount; i += 1) {
    const [key, entry] = entries[i];
    URL.revokeObjectURL(entry.url);
    objectUrlCache.delete(key);
  }
}

export function clearMediaObjectUrls(): void {
  for (const entry of objectUrlCache.values()) {
    URL.revokeObjectURL(entry.url);
  }
  objectUrlCache.clear();
  failedCache.clear();
}

export function clearMediaCacheEntry(cacheKey: string): void {
  const existing = objectUrlCache.get(cacheKey);
  if (existing) {
    URL.revokeObjectURL(existing.url);
    objectUrlCache.delete(cacheKey);
  }
  failedCache.delete(cacheKey);
}

export function buildAvatarPath(accountId: string, username: string): string {
  return `/v1/accounts/${encodeURIComponent(accountId)}/avatars/${encodeURIComponent(username)}`;
}

export function buildOwnAvatarPath(accountId: string): string {
  return `/v1/accounts/${encodeURIComponent(accountId)}/profile/avatar`;
}

export function buildMessageImagePath(accountId: string, messageId: string, quality: "best" | "original" | "standard" | "thumbnail" = "thumbnail"): string {
  return `/v1/accounts/${encodeURIComponent(accountId)}/messages/${encodeURIComponent(messageId)}/image?quality=${quality}`;
}

export function buildAssetContentPath(accountId: string, assetId: string, representation: "original" | "preview" = "original"): string {
  return `/v1/accounts/${encodeURIComponent(accountId)}/media/${encodeURIComponent(assetId)}/content?representation=${representation}`;
}

/**
 * Returns a direct loopback `media_stream` URL when running in Tauri desktop,
 * bypassing IPC chunking, Blob copies, and IndexedDB thrashing.
 */
export function resolveDirectMediaUrl(ctx: MediaLinkContext, hubPath: string, rev?: number): string | null {
  return tryDesktopProxyUrl(ctx.desktopConnectionId, hubPath, ctx.mediaStreamBaseUrl, rev);
}

/**
 * Loads an image URL for `<img src>`:
 * - Desktop (Tauri): immediately returns the loopback HTTP proxy URL.
 * - Browser (direct `wx-dev`): fetches with concurrency=8 and caches an object URL in memory.
 */
export async function resolveImageSrc(
  ctx: MediaLinkContext,
  cacheKey: string,
  hubPath: string,
  fetcher: () => Promise<{ bytes: Uint8Array; contentType: string }>,
  options?: { rev?: number; onError?: (error: unknown) => void },
): Promise<string | null> {
  const direct = resolveDirectMediaUrl(ctx, hubPath, options?.rev);
  if (direct) return direct;

  const cached = objectUrlCache.get(cacheKey);
  if (cached) {
    cached.touched = Date.now();
    return cached.url;
  }

  const failedAt = failedCache.get(cacheKey);
  if (failedAt && Date.now() - failedAt < 30_000) {
    return null;
  }

  const existing = inflight.get(cacheKey);
  if (existing) return existing;

  const promise = (async () => {
    await acquireSlot();
    try {
      const result = await fetcher();
      const copy = new Uint8Array(result.bytes.byteLength);
      copy.set(result.bytes);
      const blob = new Blob([copy], { type: result.contentType || "image/jpeg" });
      const url = URL.createObjectURL(blob);
      objectUrlCache.set(cacheKey, { url, touched: Date.now() });
      evictIfNeeded();
      return url;
    } catch (error) {
      failedCache.set(cacheKey, Date.now());
      options?.onError?.(error);
      return null;
    } finally {
      releaseSlot();
      inflight.delete(cacheKey);
    }
  })();

  inflight.set(cacheKey, promise);
  return promise;
}

/**
 * Resolves a streamable URL for `<video>` or `<audio>`:
 * - Desktop (Tauri): direct loopback `media_stream` proxy URL.
 * - Browser: short-lived media ticket URL from `POST /media-tickets`.
 */
export async function resolveStreamableAssetUrl(
  ctx: MediaLinkContext,
  accountId: string,
  assetId: string,
  representation: "original" | "preview" = "original",
): Promise<string | null> {
  const hubPath = buildAssetContentPath(accountId, assetId, representation);
  const direct = resolveDirectMediaUrl(ctx, hubPath);
  if (direct) return direct;
  try {
    const ticket = await ctx.client.createMediaTicket(accountId, {
      kind: "asset",
      assetId,
      representation,
    });
    return ctx.client.mediaTicketUrl(ticket.url);
  } catch {
    return null;
  }
}
