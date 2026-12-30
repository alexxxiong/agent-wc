import { create } from "zustand";
import type { NativeContact, NativeGroup, NativeGroupMember, NativeThread } from "@agent-wechat/shared";
import { computeTotalUnreadCount } from "../lib/format.ts";
import { desktopSetBadge } from "../lib/tauri-bridge.ts";

export type BatcherStats = {
  batchesFlushed: number;
  eventsProcessed: number;
  lastBatchSize: number;
};

type EntityState = {
  activeAccountId: string | null;
  threadsById: Map<string, NativeThread>;
  contactsById: Map<string, NativeContact>;
  groupsById: Map<string, NativeGroup>;
  groupMembersByRoomId: Map<string, NativeGroupMember[]>;
  resolvedPeerNames: Map<string, string>;
  batcherStats: BatcherStats;

  setActiveAccount: (accountId: string | null) => void;
  setThreads: (threads: NativeThread[], accountId?: string | null) => void;
  upsertThreads: (threads: NativeThread[], accountId?: string | null) => void;
  patchThread: (threadId: string, patch: Partial<NativeThread>, accountId?: string | null) => void;
  setContacts: (contacts: NativeContact[]) => void;
  setGroups: (groups: NativeGroup[]) => void;
  setGroupMembers: (roomId: string, members: NativeGroupMember[], accountId?: string | null) => void;
  mergeResolvedPeerNames: (entries: Array<[string, string]>, accountId?: string | null) => void;
  recordBatch: (eventCount: number) => void;
  reset: () => void;
};

function syncBadgeForThreads(map: Map<string, NativeThread>): void {
  void desktopSetBadge(computeTotalUnreadCount(map.values()));
}

export const useEntityStore = create<EntityState>((set) => ({
  activeAccountId: null,
  threadsById: new Map(),
  contactsById: new Map(),
  groupsById: new Map(),
  groupMembersByRoomId: new Map(),
  resolvedPeerNames: new Map(),
  batcherStats: {
    batchesFlushed: 0,
    eventsProcessed: 0,
    lastBatchSize: 0,
  },

  setActiveAccount: (accountId) => {
    set((state) => {
      if (state.activeAccountId === accountId) return state;
      const empty = new Map<string, NativeThread>();
      syncBadgeForThreads(empty);
      return {
        activeAccountId: accountId,
        threadsById: empty,
        contactsById: new Map(),
        groupsById: new Map(),
        groupMembersByRoomId: new Map(),
        resolvedPeerNames: new Map(),
        batcherStats: { batchesFlushed: 0, eventsProcessed: 0, lastBatchSize: 0 },
      };
    });
  },

  setThreads: (threads, accountId) => {
    set((state) => {
      if (accountId !== undefined && state.activeAccountId !== null && accountId !== state.activeAccountId) {
        return state;
      }
      const map = new Map<string, NativeThread>();
      for (const thread of threads) map.set(thread.id, thread);
      syncBadgeForThreads(map);
      return {
        activeAccountId: accountId !== undefined ? accountId : state.activeAccountId,
        threadsById: map,
      };
    });
  },

  upsertThreads: (threads, accountId) => {
    if (!threads.length) return;
    set((state) => {
      if (accountId !== undefined && state.activeAccountId !== null && accountId !== state.activeAccountId) {
        return state;
      }
      const next = new Map(state.threadsById);
      for (const thread of threads) next.set(thread.id, thread);
      syncBadgeForThreads(next);
      return { threadsById: next };
    });
  },

  patchThread: (threadId, patch, accountId) => {
    set((state) => {
      if (accountId !== undefined && state.activeAccountId !== null && accountId !== state.activeAccountId) {
        return state;
      }
      const existing = state.threadsById.get(threadId);
      if (!existing) return state;
      const next = new Map(state.threadsById);
      next.set(threadId, { ...existing, ...patch });
      syncBadgeForThreads(next);
      return { threadsById: next };
    });
  },

  setContacts: (contacts) => {
    const map = new Map<string, NativeContact>();
    for (const contact of contacts) map.set(contact.id, contact);
    set({ contactsById: map });
  },

  setGroups: (groups) => {
    const map = new Map<string, NativeGroup>();
    for (const group of groups) map.set(group.id, group);
    set({ groupsById: map });
  },

  setGroupMembers: (roomId, members, accountId) => {
    set((state) => {
      if (accountId !== undefined && state.activeAccountId !== null && accountId !== state.activeAccountId) {
        return state;
      }
      const next = new Map(state.groupMembersByRoomId);
      next.set(roomId, members);
      return { groupMembersByRoomId: next };
    });
  },

  mergeResolvedPeerNames: (entries, accountId) => {
    if (!entries.length) return;
    set((state) => {
      if (accountId !== undefined && state.activeAccountId !== null && accountId !== state.activeAccountId) {
        return state;
      }
      let changed = false;
      const next = new Map(state.resolvedPeerNames);
      for (const [id, name] of entries) {
        const clean = name.trim();
        if (!id || !clean || clean === id) continue;
        if (next.get(id) !== clean) {
          next.set(id, clean);
          changed = true;
        }
      }
      return changed ? { resolvedPeerNames: next } : state;
    });
  },

  recordBatch: (eventCount) =>
    set((state) => ({
      batcherStats: {
        batchesFlushed: state.batcherStats.batchesFlushed + 1,
        eventsProcessed: state.batcherStats.eventsProcessed + eventCount,
        lastBatchSize: eventCount,
      },
    })),

  reset: () => {
    const empty = new Map<string, NativeThread>();
    set({
      activeAccountId: null,
      threadsById: empty,
      contactsById: new Map(),
      groupsById: new Map(),
      groupMembersByRoomId: new Map(),
      resolvedPeerNames: new Map(),
      batcherStats: { batchesFlushed: 0, eventsProcessed: 0, lastBatchSize: 0 },
    });
    syncBadgeForThreads(empty);
  },
}));

/** O(1) display-name resolution without linear array scanning. */
export function resolveEntityName(id: string | null | undefined, contactsById: Map<string, NativeContact>, threadsById: Map<string, NativeThread>): string {
  if (!id) return "未知";
  const contact = contactsById.get(id);
  if (contact?.remark && contact.remark !== id) return contact.remark;
  if (contact?.displayName && contact.displayName !== id) return contact.displayName;
  if (contact?.nickname && contact.nickname !== id) return contact.nickname;
  const thread = threadsById.get(id);
  if (thread?.displayName && thread.displayName !== id) return thread.displayName;
  return id;
}
