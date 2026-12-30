import type { NativeOperation } from "@agent-wechat/shared";

export type AvatarRefreshClient = {
  refreshAvatar(accountId: string, username: string, options?: { roomId?: string }): Promise<NativeOperation>;
  operation(accountId: string, operationId: string, signal?: AbortSignal): Promise<NativeOperation>;
};

export type AvatarManagerOptions = {
  maxConcurrency?: number;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
  successCooldownMs?: number;
  failureCooldownMs?: number;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  onRefreshed?: (accountId: string, username: string) => void;
};

const TERMINAL_FAILURE_STATES = new Set(["failed", "cancelled", "expired", "rejected"]);

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function avatarKey(accountId: string, username: string): string {
  return `${accountId}:${username}`;
}

export function ownAvatarKey(accountId: string): string {
  return `${accountId}:__own__`;
}

/**
 * Coordinates lazy `POST /v1/accounts/{a}/avatars/{id}/refresh` operations when
 * `GET /v1/accounts/{a}/avatars/{id}` returns `404 media_not_cached` (the standard state
 * on fresh/standalone native profiles before avatars are downloaded).
 *
 * Mirrors upstream `AvatarCache` concurrency and cooldown semantics while keeping
 * desktop `WKWebView` on the direct loopback `media_stream` HTTP fast path.
 */
export class AvatarRefreshManager {
  private readonly maxConcurrency: number;
  private readonly pollIntervalMs: number;
  private readonly pollTimeoutMs: number;
  private readonly successCooldownMs: number;
  private readonly failureCooldownMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly onRefreshed?: (accountId: string, username: string) => void;

  private revisions = new Map<string, number>();
  private cooldownUntil = new Map<string, number>();
  private inflight = new Map<string, Promise<boolean>>();
  private listeners = new Map<string, Set<() => void>>();
  private ownRetryAttempts = new Map<string, number>();
  private ownRetryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private queue: Array<() => void> = [];
  private active = 0;
  private generation = 0;
  private controller = new AbortController();

  constructor(options: AvatarManagerOptions = {}) {
    this.maxConcurrency = options.maxConcurrency ?? 4;
    this.pollIntervalMs = options.pollIntervalMs ?? 350;
    this.pollTimeoutMs = options.pollTimeoutMs ?? 35_000;
    this.successCooldownMs = options.successCooldownMs ?? 600_000;
    this.failureCooldownMs = options.failureCooldownMs ?? 180_000;
    this.now = options.now ?? Date.now;
    this.sleep = options.sleep ?? defaultSleep;
    this.onRefreshed = options.onRefreshed;
  }

  getRevision(key: string): number {
    return this.revisions.get(key) ?? 0;
  }

  subscribe(key: string, listener: () => void): () => void {
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0 && this.listeners.get(key) === set) {
        this.listeners.delete(key);
      }
    };
  }

  private notify(key: string): void {
    const set = this.listeners.get(key);
    if (!set) return;
    for (const listener of set) {
      listener();
    }
  }

  bumpRevision(key: string): number {
    const next = (this.revisions.get(key) ?? 0) + 1;
    this.revisions.set(key, next);
    this.notify(key);
    return next;
  }

  bumpOwnAvatar(accountId: string): number {
    this.ownRetryAttempts.delete(accountId);
    const timer = this.ownRetryTimers.get(accountId);
    if (timer) {
      clearTimeout(timer);
      this.ownRetryTimers.delete(accountId);
    }
    return this.bumpRevision(ownAvatarKey(accountId));
  }

  /**
   * Schedules a bounded backoff retry for `/profile/avatar` when an initial startup
   * request hits a transient conflict (e.g. concurrent `GET /profile` lock race).
   */
  scheduleOwnRetry(accountId: string, onBeforeRetry?: () => void): boolean {
    if (!accountId || this.ownRetryTimers.has(accountId)) return false;
    const attempts = this.ownRetryAttempts.get(accountId) ?? 0;
    const delays = [600, 1800, 4000];
    if (attempts >= delays.length) return false;
    this.ownRetryAttempts.set(accountId, attempts + 1);
    const gen = this.generation;
    const timer = setTimeout(() => {
      this.ownRetryTimers.delete(accountId);
      if (gen !== this.generation || this.controller.signal.aborted) return;
      onBeforeRetry?.();
      this.bumpRevision(ownAvatarKey(accountId));
    }, delays[attempts]);
    this.ownRetryTimers.set(accountId, timer);
    return true;
  }

  /**
   * Queues a deduplicated, concurrency-bounded avatar refresh for `(accountId, username)`.
   * Resolves `true` if the refresh operation succeeded and bumped the avatar revision.
   */
  requestRefresh(client: AvatarRefreshClient, accountId: string, username: string, roomId?: string): Promise<boolean> {
    if (!accountId || !username) return Promise.resolve(false);
    const key = avatarKey(accountId, username);
    const existing = this.inflight.get(key);
    if (existing) return existing;

    const blockedUntil = this.cooldownUntil.get(key) ?? 0;
    if (this.now() < blockedUntil) {
      return Promise.resolve(false);
    }

    const gen = this.generation;
    const signal = this.controller.signal;

    const task = new Promise<boolean>((resolve) => {
      const start = () => {
        if (signal.aborted || gen !== this.generation) {
          resolve(false);
          return;
        }
        this.active += 1;
        void this.runRefresh(client, accountId, username, roomId, gen, signal)
          .then((ok) => resolve(ok))
          .catch(() => {
            if (gen === this.generation) {
              this.cooldownUntil.set(key, this.now() + this.failureCooldownMs);
            }
            resolve(false);
          })
          .finally(() => {
            this.active = Math.max(0, this.active - 1);
            this.inflight.delete(key);
            this.drain();
          });
      };

      this.queue.push(start);
      this.drain();
    });

    this.inflight.set(key, task);
    return task;
  }

  private drain(): void {
    while (this.active < this.maxConcurrency && this.queue.length > 0) {
      const next = this.queue.shift();
      next?.();
    }
  }

  private async runRefresh(
    client: AvatarRefreshClient,
    accountId: string,
    username: string,
    roomId: string | undefined,
    gen: number,
    signal: AbortSignal,
  ): Promise<boolean> {
    const key = avatarKey(accountId, username);
    const op = await client.refreshAvatar(accountId, username, roomId ? { roomId } : {});
    if (signal.aborted || gen !== this.generation) return false;

    if (op.state === "succeeded") {
      this.markSucceeded(accountId, username, key);
      return true;
    }
    if (TERMINAL_FAILURE_STATES.has(op.state)) {
      this.cooldownUntil.set(key, this.now() + this.failureCooldownMs);
      return false;
    }

    const deadline = this.now() + this.pollTimeoutMs;
    while (!signal.aborted && gen === this.generation && this.now() < deadline) {
      await this.sleep(this.pollIntervalMs, signal);
      if (signal.aborted || gen !== this.generation) return false;
      const current = await client.operation(accountId, op.id, signal);
      if (signal.aborted || gen !== this.generation) return false;
      if (current.state === "succeeded") {
        this.markSucceeded(accountId, username, key);
        return true;
      }
      if (TERMINAL_FAILURE_STATES.has(current.state)) {
        this.cooldownUntil.set(key, this.now() + this.failureCooldownMs);
        return false;
      }
    }

    this.cooldownUntil.set(key, this.now() + this.failureCooldownMs);
    return false;
  }

  private markSucceeded(accountId: string, username: string, key: string): void {
    this.cooldownUntil.set(key, this.now() + this.successCooldownMs);
    this.onRefreshed?.(accountId, username);
    this.bumpRevision(key);
  }

  clear(): void {
    this.generation += 1;
    this.controller.abort();
    this.controller = new AbortController();
    for (const timer of this.ownRetryTimers.values()) {
      clearTimeout(timer);
    }
    this.ownRetryTimers.clear();
    this.ownRetryAttempts.clear();
    this.queue = [];
    this.inflight.clear();
    this.cooldownUntil.clear();
    this.revisions.clear();
    for (const listeners of this.listeners.values()) {
      for (const listener of listeners) listener();
    }
  }
}
