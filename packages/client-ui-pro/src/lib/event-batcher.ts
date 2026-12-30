import type { QueryClient } from "@tanstack/react-query";
import type { NativeEvent, NativeMessage, NativePage, NativeThread } from "@agent-wechat/shared";
import { isEventKind, knownEvent } from "@agent-wechat/shared";
import type { NativeWeChatClient } from "@agent-wechat/shared";
import { sortThreads } from "./format.ts";
import { threadReadManager } from "./read-state-manager.ts";
import { useComposerStore } from "../store/composer-store.ts";
import { useEntityStore } from "../store/entity-store.ts";

export type EventBatchThreadMeta = {
  markedUnreadThreadIds: Set<string>;
  messageCommittedThreadIds: Set<string>;
};

export type EventBatcherOptions = {
  client: NativeWeChatClient;
  accountId: string;
  queryClient: QueryClient;
  windowMs?: number;
  onSyncAccount?: () => void;
  onBeforeApplyThreads?: (threads: NativeThread[], fetchStartedAt: number, meta: EventBatchThreadMeta) => void;
};

export type MessagePagesData = {
  pages: NativePage<NativeMessage>[];
  pageParams: unknown[];
};

export function upsertMessageInPages(pagesData: MessagePagesData | undefined, message: NativeMessage): MessagePagesData | undefined {
  if (!pagesData || !pagesData.pages.length) return pagesData;
  let replaced = false;
  const nextPages = pagesData.pages.map((page) => {
    const idx = page.items.findIndex((item) => item.id === message.id);
    if (idx < 0) return page;
    replaced = true;
    const nextItems = page.items.slice();
    nextItems[idx] = message;
    return { ...page, items: nextItems };
  });
  if (replaced) {
    return { ...pagesData, pages: nextPages };
  }
  // Messages page 0 is newest-first in daemon API; prepend new message cleanly.
  const first = pagesData.pages[0];
  return {
    ...pagesData,
    pages: [{ ...first, items: [message, ...first.items] }, ...pagesData.pages.slice(1)],
  };
}

/**
 * Coalesces bursts of SSE events inside a `50ms` + `requestAnimationFrame` window,
 * fetches only changed entities once, and patches React Query caches & O(1) entity maps
 * in a single batched update instead of triggering 4 full-tree renders per message.
 */
export class EventBatcher {
  private readonly client: NativeWeChatClient;
  private readonly accountId: string;
  private readonly queryClient: QueryClient;
  private readonly windowMs: number;
  private readonly onSyncAccount?: () => void;
  private readonly onBeforeApplyThreads?: (threads: NativeThread[], fetchStartedAt: number, meta: EventBatchThreadMeta) => void;

  private queue: NativeEvent[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private rafId: number | null = null;
  private disposed = false;
  private flushing: Promise<void> = Promise.resolve();

  constructor(options: EventBatcherOptions) {
    this.client = options.client;
    this.accountId = options.accountId;
    this.queryClient = options.queryClient;
    this.windowMs = options.windowMs ?? 50;
    this.onSyncAccount = options.onSyncAccount;
    this.onBeforeApplyThreads = options.onBeforeApplyThreads;
  }

  enqueue(event: NativeEvent): void {
    if (this.disposed) return;
    this.queue.push(event);
    if (this.timer === null && this.rafId === null) {
      this.timer = setTimeout(() => {
        this.timer = null;
        if (typeof requestAnimationFrame === "function") {
          this.rafId = requestAnimationFrame(() => {
            this.rafId = null;
            this.scheduleFlush();
          });
        } else {
          this.scheduleFlush();
        }
      }, this.windowMs);
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.rafId !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.queue = [];
  }

  private scheduleFlush(): void {
    if (this.disposed || this.queue.length === 0) return;
    const batch = this.queue.splice(0, this.queue.length);
    this.flushing = this.flushing.then(() => this.flushBatch(batch)).catch(() => {});
  }

  private async flushBatch(batch: NativeEvent[]): Promise<void> {
    if (this.disposed || batch.length === 0) return;

    const messageIdsToFetch = new Set<string>();
    const sendIdsToFetch = new Set<string>();
    const touchedThreadIds = new Set<string>();
    const markedUnreadThreadIds = new Set<string>();
    const messageCommittedThreadIds = new Set<string>();
    let refreshContacts = false;
    let refreshGroups = false;
    let refreshAccount = false;

    for (const event of batch) {
      const known = knownEvent(event);
      if (!known) continue;

      if (isEventKind(event, "message.committed")) {
        const data = event.data;
        if (data.messageId) messageIdsToFetch.add(data.messageId);
        if (data.threadId) {
          touchedThreadIds.add(data.threadId);
          messageCommittedThreadIds.add(data.threadId);
        }
      } else if (isEventKind(event, "message.updated")) {
        const data = event.data;
        if (data.messageId) messageIdsToFetch.add(data.messageId);
        if (data.threadId) touchedThreadIds.add(data.threadId);
      } else if (isEventKind(event, "message.recalled")) {
        const data = event.data;
        if (data.messageId) messageIdsToFetch.add(data.messageId);
        if (data.threadId) touchedThreadIds.add(data.threadId);
      } else if (isEventKind(event, "send.updated")) {
        if (event.data.id) sendIdsToFetch.add(event.data.id);
      } else if (isEventKind(event, "thread.updated")) {
        const threadId = event.data.threadId;
        if (threadId) {
          touchedThreadIds.add(threadId);
          if (event.data.markedUnread === true) {
            markedUnreadThreadIds.add(threadId);
            threadReadManager.clearFence(this.accountId, threadId);
          }
        }
      } else if (isEventKind(event, "thread.read-state")) {
        const threadId = event.data.threadId;
        if (threadId) touchedThreadIds.add(threadId);
      } else if (event.kind.startsWith("contact.")) {
        refreshContacts = true;
      } else if (event.kind.startsWith("group.")) {
        refreshGroups = true;
      } else if (event.kind.startsWith("account.") || event.kind.startsWith("auth.")) {
        refreshAccount = true;
      }
    }

    const fetchStartedAt = Date.now();

    // Resolve updated send intents that match our in-flight optimistic sends.
    if (sendIdsToFetch.size) {
      const pendingByThread = useComposerStore.getState().pendingSends;
      const pendingByIntent = new Map<string, { threadId: string; localId: string }>();
      for (const [threadId, list] of Object.entries(pendingByThread)) {
        for (const item of list) {
          if (item.intentId) pendingByIntent.set(item.intentId, { threadId, localId: item.localId });
        }
      }
      const relevantSendIds = [...sendIdsToFetch].filter((id) => pendingByIntent.has(id));
      if (relevantSendIds.length) {
        const intents = await Promise.allSettled(relevantSendIds.map((id) => this.client.send(this.accountId, id)));
        for (const res of intents) {
          if (res.status !== "fulfilled") continue;
          const intent = res.value;
          const match = pendingByIntent.get(intent.id);
          if (match) {
            useComposerStore.getState().bindPendingSendIntent(match.threadId, match.localId, intent);
          }
          if (intent.localMessageId) {
            messageIdsToFetch.add(intent.localMessageId);
          }
          if (intent.destination) {
            touchedThreadIds.add(intent.destination);
          }
        }
      }
    }

    // Fetch updated messages in bounded parallel batches (deduped across the entire burst).
    const fetchedMessages: NativeMessage[] = [];
    const msgIds = [...messageIdsToFetch].slice(-40);
    if (msgIds.length) {
      const results = await Promise.allSettled(msgIds.map((id) => this.client.message(this.accountId, id)));
      for (const res of results) {
        if (res.status === "fulfilled") {
          fetchedMessages.push(res.value);
          touchedThreadIds.add(res.value.threadId);
        }
      }
    }

    // Fetch only the touched threads individually (avoiding full /threads?limit=200 storm).
    const fetchedThreads: NativeThread[] = [];
    const threadIds = [...touchedThreadIds].slice(0, 20);
    if (threadIds.length) {
      const results = await Promise.allSettled(threadIds.map((id) => this.client.thread(this.accountId, id)));
      for (const res of results) {
        if (res.status === "fulfilled") {
          fetchedThreads.push(res.value);
        }
      }
    }

    if (this.disposed) return;

    // Apply all message cache patches grouped by threadId, reconciling optimistic sends atomically.
    if (fetchedMessages.length) {
      const byThread = new Map<string, NativeMessage[]>();
      for (const msg of fetchedMessages) {
        const list = byThread.get(msg.threadId) ?? [];
        list.push(msg);
        byThread.set(msg.threadId, list);
      }
      for (const [threadId, msgs] of byThread) {
        this.queryClient.setQueryData<MessagePagesData>(["messages", this.accountId, threadId], (existing) => {
          let next = existing;
          for (const msg of msgs) {
            next = upsertMessageInPages(next, msg);
          }
          return next;
        });
        useComposerStore.getState().reconcilePendingSends(threadId, msgs);
      }
    }

    // Patch thread list cache locally and update O(1) entity Map (guarded by optimistic read fences).
    if (fetchedThreads.length) {
      this.onBeforeApplyThreads?.(fetchedThreads, fetchStartedAt, {
        markedUnreadThreadIds,
        messageCommittedThreadIds,
      });
      const guardedThreads = threadReadManager.applyFences(this.accountId, fetchedThreads, fetchStartedAt);
      useEntityStore.getState().upsertThreads(guardedThreads, this.accountId);
      this.queryClient.setQueryData<NativeThread[]>(["threads", this.accountId], (existing) => {
        if (!existing) return sortThreads(guardedThreads);
        const byId = new Map(existing.map((t) => [t.id, t]));
        for (const thread of guardedThreads) byId.set(thread.id, thread);
        return sortThreads([...byId.values()]);
      });
    }

    if (refreshContacts) {
      void this.queryClient.invalidateQueries({ queryKey: ["contacts", this.accountId] });
    }
    if (refreshGroups) {
      void this.queryClient.invalidateQueries({ queryKey: ["groups", this.accountId] });
    }
    if (refreshAccount) {
      this.onSyncAccount?.();
    }

    useEntityStore.getState().recordBatch(batch.length);
  }
}
