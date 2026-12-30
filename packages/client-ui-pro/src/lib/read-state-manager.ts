import type { NativeThread, NativeThreadMessage, ThreadUnreadMark } from "@agent-wechat/shared";
import { threadBadgeCount } from "./format.ts";

export type ReadStateClient = {
  thread: (accountId: string, threadId: string) => Promise<NativeThread>;
  markRead: (accountId: string, threadId: string, expectedVersion: string) => Promise<unknown>;
  markUnread: (accountId: string, threadId: string) => Promise<ThreadUnreadMark>;
};

export type ReadStateCacheAdapter = {
  getThread: (accountId: string, threadId: string) => NativeThread | undefined;
  patchThread: (accountId: string, threadId: string, patch: Partial<NativeThread>) => void;
  replaceThread: (accountId: string, thread: NativeThread) => void;
  invalidateMessages?: (accountId: string, threadId: string) => void;
};

export type ReadFence = {
  id: number;
  accountId: string;
  threadId: string;
  startedAt: number;
  settledAt: number | null;
  baselineLastMessageId: string | null;
  baselineLastMessageAtMs: number;
  previous: {
    unreadCount: number | null;
    badgeCount: number | null | undefined;
    markedUnread: boolean | null | undefined;
  };
};

export type MarkThreadReadParams = {
  client: ReadStateClient;
  cache: ReadStateCacheAdapter;
  accountId: string;
  threadId: string;
  thread?: NativeThread;
  freshlyFetched?: boolean;
  isThreadStillSeen?: () => boolean;
  onError?: (error: unknown) => void;
};

export type MarkThreadUnreadParams = {
  client: ReadStateClient;
  cache: ReadStateCacheAdapter;
  accountId: string;
  threadId: string;
  thread: NativeThread;
};

export type AutoReadEligibilityInput = {
  thread: Pick<NativeThread, "id" | "badgeCount" | "unreadCount" | "markedUnread"> | null | undefined;
  activeThreadId: string | null;
  activeNav: string;
  isWindowSeen: boolean;
  automatic: boolean;
};

const SETTLED_FENCE_TTL_MS = 15_000;
const MAX_CONFLICT_RETRIES = 2;

function fenceKey(accountId: string, threadId: string): string {
  return `${accountId}\0${threadId}`;
}

function parseTimestampMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Checks whether an error returned by `POST /threads/{thread}/read-state` is a
 * `read_state_conflict` (HTTP 409) caused by a concurrent profile write bumping `readStateVersion`.
 */
export function isReadStateConflictError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { code?: unknown; status?: unknown };
  return record.code === "read_state_conflict" || record.status === 409;
}

/**
 * Checks whether a `markRead` response explicitly reports `projection: null`
 * (e.g., an empty marked-unread thread whose remote sync failed, leaving local unread mark intact).
 */
export function isReadProjectionMissing(result: unknown): boolean {
  if (!result || typeof result !== "object") return false;
  return (result as { projection?: unknown }).projection === null;
}

/**
 * Returns true when `candidate` represents a strictly newer message than the read fence baseline.
 */
export function isMessageNewerThanFence(
  candidate: NativeThreadMessage | null | undefined,
  fence: Pick<ReadFence, "baselineLastMessageId" | "baselineLastMessageAtMs">,
): boolean {
  if (!candidate) return false;
  if (fence.baselineLastMessageId === null) return true;
  if (candidate.id === fence.baselineLastMessageId) return false;
  const candidateMs = parseTimestampMs(candidate.createdAt);
  if (candidateMs > 0 && fence.baselineLastMessageAtMs > 0 && candidateMs !== fence.baselineLastMessageAtMs) {
    return candidateMs > fence.baselineLastMessageAtMs;
  }
  if (candidateMs === fence.baselineLastMessageAtMs) {
    return candidate.id.localeCompare(fence.baselineLastMessageId, undefined, { numeric: true }) > 0;
  }
  return true;
}

/**
 * Computes the optimistic badge count when manually marking a chat unread,
 * matching `wechat-profile/src/thread_unread_mark.rs` (`MARKED` adds +1; `MARKED_EMPTY` uses max(1, unread)).
 */
export function computeOptimisticUnreadMarkBadge(thread: Pick<NativeThread, "unreadCount" | "lastMessage">): number {
  const unread = Math.max(0, thread.unreadCount ?? 0);
  return thread.lastMessage ? unread + 1 : Math.max(1, unread);
}

/**
 * Decides whether the currently active thread should be marked read.
 * - Explicit user actions (`automatic: false`) always clear both unread messages and manual `markedUnread`.
 * - Automatic events (`automatic: true`: boot auto-select, incoming SSE message, focus return)
 *   only clear when the Chats view is visible & focused AND the chat was not manually `markedUnread`.
 */
export function shouldAutoMarkActiveThreadRead(input: AutoReadEligibilityInput): boolean {
  const { thread, activeThreadId, activeNav, isWindowSeen, automatic } = input;
  if (!thread || !activeThreadId || thread.id !== activeThreadId) return false;
  if (threadBadgeCount(thread) <= 0) return false;
  if (!automatic) return true;
  if (activeNav !== "chats" || !isWindowSeen) return false;
  if (thread.markedUnread === true) return false;
  return true;
}

export class ThreadReadManager {
  private readonly now: () => number;
  private readonly settledFenceTtlMs: number;
  private nextFenceId = 1;
  private fences = new Map<string, ReadFence>();
  private inFlight = new Map<string, { fenceId: number; baselineLastMessageId: string | null; promise: Promise<boolean> }>();

  constructor(options?: { now?: () => number; settledFenceTtlMs?: number }) {
    this.now = options?.now ?? (() => Date.now());
    this.settledFenceTtlMs = options?.settledFenceTtlMs ?? SETTLED_FENCE_TTL_MS;
  }

  /** Clears fences for one account (or all accounts when omitted). */
  clearAccount(accountId?: string): void {
    if (!accountId) {
      this.fences.clear();
      this.inFlight.clear();
      return;
    }
    const prefix = `${accountId}\0`;
    for (const key of this.fences.keys()) {
      if (key.startsWith(prefix)) this.fences.delete(key);
    }
    for (const key of this.inFlight.keys()) {
      if (key.startsWith(prefix)) this.inFlight.delete(key);
    }
  }

  /** Removes any read fence for one thread (e.g. manual mark-unread or remote unread mark event). */
  clearFence(accountId: string, threadId: string): void {
    const key = fenceKey(accountId, threadId);
    this.fences.delete(key);
    this.inFlight.delete(key);
  }

  /** Inspect active fence (primarily for tests & diagnostics). */
  getFence(accountId: string, threadId: string): ReadFence | undefined {
    return this.fences.get(fenceKey(accountId, threadId));
  }

  /**
   * Filters fetched threads against active/recently-settled optimistic read fences so stale
   * in-flight `/threads` queries or SSE snapshots never cause the red badge to flicker back.
   */
  applyFences(accountId: string, threads: NativeThread[], fetchStartedAt: number): NativeThread[] {
    if (this.fences.size === 0 || threads.length === 0) return threads;
    const currentNow = this.now();
    let changed = false;
    const result = threads.map((thread) => {
      const key = fenceKey(accountId, thread.id);
      const fence = this.fences.get(key);
      if (!fence) return thread;
      if (fence.settledAt !== null && fetchStartedAt > fence.settledAt) {
        if (currentNow - fence.settledAt > this.settledFenceTtlMs) {
          this.fences.delete(key);
        }
        return thread;
      }
      if (threadBadgeCount(thread) <= 0) {
        return thread;
      }
      if (isMessageNewerThanFence(thread.lastMessage, fence)) {
        return thread;
      }
      changed = true;
      return {
        ...thread,
        unreadCount: 0,
        badgeCount: 0,
        markedUnread: false,
      };
    });
    return changed ? result : threads;
  }

  /**
   * Optimistically clears a thread's unread badge synchronously (in the same tick, < 1 frame),
   * then reliably persists `POST /threads/{thread}/read-state` with a fresh `readStateVersion`
   * and automatic retry on 409 `read_state_conflict`. Rolls back gracefully on terminal error.
   */
  markThreadRead(params: MarkThreadReadParams): Promise<boolean> {
    const { client, cache, accountId, threadId, freshlyFetched = false, isThreadStillSeen, onError } = params;
    const target = params.thread ?? cache.getThread(accountId, threadId);
    if (!target || threadBadgeCount(target) <= 0) {
      return Promise.resolve(false);
    }

    const key = fenceKey(accountId, threadId);
    const baselineLastMessageId = target.lastMessage?.id ?? null;
    const baselineLastMessageAtMs = parseTimestampMs(target.lastMessage?.createdAt);

    // Deduplicate concurrent clicks/calls targeting the exact same message boundary.
    const existingFlight = this.inFlight.get(key);
    if (existingFlight && existingFlight.baselineLastMessageId === baselineLastMessageId) {
      const activeFence = this.fences.get(key);
      if (activeFence && activeFence.id === existingFlight.fenceId) {
        cache.patchThread(accountId, threadId, { unreadCount: 0, badgeCount: 0, markedUnread: false });
        return existingFlight.promise;
      }
    }

    const fence: ReadFence = {
      id: this.nextFenceId++,
      accountId,
      threadId,
      startedAt: this.now(),
      settledAt: null,
      baselineLastMessageId,
      baselineLastMessageAtMs,
      previous: {
        unreadCount: target.unreadCount,
        badgeCount: target.badgeCount,
        markedUnread: target.markedUnread,
      },
    };
    this.fences.set(key, fence);

    // Synchronous optimistic update: clears row badge, left rail badge & Dock badge immediately!
    cache.patchThread(accountId, threadId, { unreadCount: 0, badgeCount: 0, markedUnread: false });

    const run = async (): Promise<boolean> => {
      if (existingFlight) {
        await existingFlight.promise.catch(() => {});
      }
      const isCurrentFence = () => this.fences.get(key)?.id === fence.id;
      if (!isCurrentFence()) return false;

      let lastError: unknown = null;
      for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt += 1) {
        if (!isCurrentFence()) return false;
        try {
          const fresh = attempt === 0 && freshlyFetched && target.readStateVersion ? target : await client.thread(accountId, threadId);
          if (!isCurrentFence()) return false;

          if (threadBadgeCount(fresh) <= 0) {
            fence.settledAt = this.now();
            cache.replaceThread(accountId, fresh);
            return true;
          }

          if (!fresh.readStateVersion) {
            fence.settledAt = this.now();
            return false;
          }

          // On retry (or if a brand-new message arrived during the initial fetch):
          // never silently mark an unseen newer message as read if user already left this chat.
          if (isMessageNewerThanFence(fresh.lastMessage, fence)) {
            if (isThreadStillSeen && !isThreadStillSeen()) {
              this.fences.delete(key);
              cache.replaceThread(accountId, fresh);
              return false;
            }
            cache.invalidateMessages?.(accountId, threadId);
            fence.baselineLastMessageId = fresh.lastMessage?.id ?? null;
            fence.baselineLastMessageAtMs = parseTimestampMs(fresh.lastMessage?.createdAt);
          }

          const result = await client.markRead(accountId, threadId, fresh.readStateVersion);
          if (!isCurrentFence()) return false;

          if (isReadProjectionMissing(result)) {
            throw new Error("未能清除未读状态");
          }

          fence.settledAt = this.now();
          const postRead = await client.thread(accountId, threadId).catch(() => null);
          if (isCurrentFence() && postRead) {
            const guarded = this.applyFences(accountId, [postRead], this.now())[0];
            cache.replaceThread(accountId, guarded);
          }
          return true;
        } catch (error) {
          if (!isCurrentFence()) return false;
          lastError = error;
          if (isReadStateConflictError(error) && attempt < MAX_CONFLICT_RETRIES) {
            continue;
          }
          break;
        }
      }

      if (!isCurrentFence()) return false;
      this.fences.delete(key);
      const serverTruth = await client.thread(accountId, threadId).catch(() => null);
      if (this.fences.has(key)) return false;
      if (serverTruth) {
        cache.replaceThread(accountId, serverTruth);
      } else {
        cache.patchThread(accountId, threadId, {
          unreadCount: fence.previous.unreadCount,
          badgeCount: fence.previous.badgeCount,
          markedUnread: fence.previous.markedUnread,
        });
      }
      onError?.(lastError);
      return false;
    };

    const promise = run().finally(() => {
      const current = this.inFlight.get(key);
      if (current && current.fenceId === fence.id) {
        this.inFlight.delete(key);
      }
    });

    this.inFlight.set(key, {
      fenceId: fence.id,
      baselineLastMessageId,
      promise,
    });
    return promise;
  }

  /**
   * Manually marks a thread unread, clearing any active read fence, applying an immediate
   * optimistic badge update, and saving the fresh `readStateVersion` returned by the daemon.
   */
  async markThreadUnread(params: MarkThreadUnreadParams): Promise<ThreadUnreadMark> {
    const { client, cache, accountId, threadId, thread } = params;
    this.clearFence(accountId, threadId);

    const previous = {
      unreadCount: thread.unreadCount,
      badgeCount: thread.badgeCount,
      markedUnread: thread.markedUnread,
      readStateVersion: thread.readStateVersion,
    };
    const optimisticBadge = computeOptimisticUnreadMarkBadge(thread);
    cache.patchThread(accountId, threadId, {
      markedUnread: true,
      badgeCount: optimisticBadge,
    });

    try {
      const result = await client.markUnread(accountId, threadId);
      // If user clicked the thread to read it while markUnread was in-flight, respect the newer read fence.
      if (!this.fences.has(fenceKey(accountId, threadId))) {
        cache.patchThread(accountId, threadId, {
          markedUnread: result.markedUnread,
          badgeCount: optimisticBadge,
          readStateVersion: result.readStateVersion,
        });
        const fresh = await client.thread(accountId, threadId).catch(() => null);
        if (fresh && !this.fences.has(fenceKey(accountId, threadId))) {
          cache.replaceThread(accountId, fresh);
        }
      }
      return result;
    } catch (error) {
      if (!this.fences.has(fenceKey(accountId, threadId))) {
        cache.patchThread(accountId, threadId, previous);
      }
      throw error;
    }
  }
}

export const threadReadManager = new ThreadReadManager();
