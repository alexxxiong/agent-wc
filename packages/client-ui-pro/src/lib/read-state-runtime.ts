import type { QueryClient } from "@tanstack/react-query";
import type { NativeThread } from "@agent-wechat/shared";
import { sortThreads } from "./format.ts";
import type { ReadStateCacheAdapter } from "./read-state-manager.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore } from "../store/ui-store.ts";

/**
 * Creates a cache adapter that keeps React Query `["threads", accountId]` and
 * `useEntityStore` (which drives `NavRail` and macOS Dock `desktop_set_badge`)
 * atomically in sync on every optimistic patch, server confirmation, or rollback.
 */
export function createReadStateCacheAdapter(queryClient: QueryClient): ReadStateCacheAdapter {
  return {
    getThread(accountId, threadId) {
      const list = queryClient.getQueryData<NativeThread[]>(["threads", accountId]);
      const found = list?.find((item) => item.id === threadId);
      if (found) return found;
      const store = useEntityStore.getState();
      if (store.activeAccountId === accountId) {
        return store.threadsById.get(threadId);
      }
      return undefined;
    },

    patchThread(accountId, threadId, patch) {
      queryClient.setQueryData<NativeThread[]>(["threads", accountId], (prev) => {
        if (!prev) return prev;
        let touched = false;
        const next = prev.map((item) => {
          if (item.id !== threadId) return item;
          touched = true;
          return { ...item, ...patch };
        });
        return touched ? next : prev;
      });
      useEntityStore.getState().patchThread(threadId, patch, accountId);
    },

    replaceThread(accountId, thread) {
      queryClient.setQueryData<NativeThread[]>(["threads", accountId], (prev) => {
        if (!prev) return [thread];
        const exists = prev.some((item) => item.id === thread.id);
        const next = exists ? prev.map((item) => (item.id === thread.id ? thread : item)) : [thread, ...prev];
        return sortThreads(next);
      });
      useEntityStore.getState().upsertThreads([thread], accountId);
    },

    invalidateMessages(accountId, threadId) {
      void queryClient.invalidateQueries({ queryKey: ["messages", accountId, threadId] });
    },
  };
}

/** Whether the browser/desktop window is currently visible and focused. */
export function isWindowSeen(): boolean {
  if (typeof document === "undefined") return false;
  if (document.visibilityState !== "visible") return false;
  if (typeof document.hasFocus === "function") return document.hasFocus();
  return true;
}

/** Whether the given conversation is currently displayed and seen by the user. */
export function isThreadCurrentlySeen(threadId: string): boolean {
  const ui = useUiStore.getState();
  return ui.activeNav === "chats" && ui.activeThreadId === threadId && isWindowSeen();
}
