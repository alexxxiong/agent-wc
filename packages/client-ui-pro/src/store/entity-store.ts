import { create } from "zustand";
import type { NativeContact, NativeGroup, NativeThread } from "@agent-wechat/shared";

export type BatcherStats = {
  batchesFlushed: number;
  eventsProcessed: number;
  lastBatchSize: number;
};

type EntityState = {
  threadsById: Map<string, NativeThread>;
  contactsById: Map<string, NativeContact>;
  groupsById: Map<string, NativeGroup>;
  batcherStats: BatcherStats;

  setThreads: (threads: NativeThread[]) => void;
  upsertThreads: (threads: NativeThread[]) => void;
  setContacts: (contacts: NativeContact[]) => void;
  setGroups: (groups: NativeGroup[]) => void;
  recordBatch: (eventCount: number) => void;
  reset: () => void;
};

export const useEntityStore = create<EntityState>((set) => ({
  threadsById: new Map(),
  contactsById: new Map(),
  groupsById: new Map(),
  batcherStats: {
    batchesFlushed: 0,
    eventsProcessed: 0,
    lastBatchSize: 0,
  },

  setThreads: (threads) => {
    const map = new Map<string, NativeThread>();
    for (const thread of threads) map.set(thread.id, thread);
    set({ threadsById: map });
  },

  upsertThreads: (threads) => {
    if (!threads.length) return;
    set((state) => {
      const next = new Map(state.threadsById);
      for (const thread of threads) next.set(thread.id, thread);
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

  recordBatch: (eventCount) =>
    set((state) => ({
      batcherStats: {
        batchesFlushed: state.batcherStats.batchesFlushed + 1,
        eventsProcessed: state.batcherStats.eventsProcessed + eventCount,
        lastBatchSize: eventCount,
      },
    })),

  reset: () =>
    set({
      threadsById: new Map(),
      contactsById: new Map(),
      groupsById: new Map(),
      batcherStats: { batchesFlushed: 0, eventsProcessed: 0, lastBatchSize: 0 },
    }),
}));

/** O(1) display-name resolution without linear array scanning. */
export function resolveEntityName(id: string | null | undefined, contactsById: Map<string, NativeContact>, threadsById: Map<string, NativeThread>): string {
  if (!id) return "未知";
  const contact = contactsById.get(id);
  if (contact?.displayName) return contact.displayName;
  if (contact?.remark) return contact.remark;
  if (contact?.nickname) return contact.nickname;
  const thread = threadsById.get(id);
  if (thread?.displayName) return thread.displayName;
  return id;
}
