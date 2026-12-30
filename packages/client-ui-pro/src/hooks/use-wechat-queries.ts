import { useEffect } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import {
  isNativeTombstone,
  type NativeContact,
  type NativeGroup,
  type NativeGroupMember,
  type NativeMessage,
  type NativePage,
  type NativeThread,
} from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { sortThreads } from "../lib/format.ts";
import { threadReadManager } from "../lib/read-state-manager.ts";
import { useEntityStore } from "../store/entity-store.ts";

export function useThreadsQuery() {
  const { connection, activeAccountId, activeAccount } = useConnection();
  const enabled = Boolean(connection && activeAccountId && activeAccount?.loggedIn);

  const query = useQuery<NativeThread[]>({
    queryKey: ["threads", activeAccountId],
    enabled,
    staleTime: 15_000,
    queryFn: async () => {
      if (!connection || !activeAccountId) return [];
      const fetchStartedAt = Date.now();
      const all: NativeThread[] = [];
      let cursor: string | undefined;
      for (let pageIndex = 0; pageIndex < 8; pageIndex += 1) {
        const page = await connection.client.threads(activeAccountId, { limit: 200, cursor });
        for (const item of page.items) {
          if (!isNativeTombstone(item)) all.push(item);
        }
        if (!page.nextCursor || page.items.length === 0) break;
        cursor = page.nextCursor;
      }
      return sortThreads(threadReadManager.applyFences(activeAccountId, all, fetchStartedAt));
    },
  });

  useEffect(() => {
    if (!query.data || !activeAccountId) return;
    useEntityStore.getState().setThreads(query.data, activeAccountId);
  }, [activeAccountId, query.data]);

  return query;
}

export function useContactsQuery() {
  const { connection, activeAccountId, activeAccount } = useConnection();
  const enabled = Boolean(connection && activeAccountId && activeAccount?.loggedIn);

  const query = useQuery<NativeContact[]>({
    queryKey: ["contacts", activeAccountId],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      if (!connection || !activeAccountId) return [];
      const all: NativeContact[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 50; i += 1) {
        const page = await connection.client.contacts(activeAccountId, { limit: 200, cursor, relation: "all" });
        for (const item of page.items) {
          if (!isNativeTombstone(item)) all.push(item);
        }
        if (!page.nextCursor || page.items.length === 0) break;
        cursor = page.nextCursor;
      }
      return all;
    },
  });

  useEffect(() => {
    if (query.data) {
      useEntityStore.getState().setContacts(query.data);
    }
  }, [query.data]);

  return query;
}

export function useGroupsQuery() {
  const { connection, activeAccountId, activeAccount } = useConnection();
  const enabled = Boolean(connection && activeAccountId && activeAccount?.loggedIn);

  const query = useQuery<NativeGroup[]>({
    queryKey: ["groups", activeAccountId],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      if (!connection || !activeAccountId) return [];
      const all: NativeGroup[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 5; i += 1) {
        const page = await connection.client.groups(activeAccountId, { limit: 200, cursor });
        for (const item of page.items) {
          if (!isNativeTombstone(item)) all.push(item);
        }
        if (!page.nextCursor || page.items.length === 0) break;
        cursor = page.nextCursor;
      }
      return all;
    },
  });

  useEffect(() => {
    if (query.data) {
      useEntityStore.getState().setGroups(query.data);
    }
  }, [query.data]);

  return query;
}

export function useMessagesInfiniteQuery(threadId: string | null) {
  const { connection, activeAccountId, activeAccount } = useConnection();
  const enabled = Boolean(connection && activeAccountId && activeAccount?.loggedIn && threadId);

  return useInfiniteQuery<NativePage<NativeMessage>, Error>({
    queryKey: ["messages", activeAccountId, threadId],
    enabled,
    initialPageParam: undefined as string | undefined,
    staleTime: 10_000,
    queryFn: async ({ pageParam }) => {
      if (!connection || !activeAccountId || !threadId) {
        return { items: [], nextCursor: null, coverage: "partial", sourceGeneration: "" };
      }
      return connection.client.messages(activeAccountId, threadId, {
        limit: 60,
        cursor: typeof pageParam === "string" ? pageParam : undefined,
      });
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

export function useGroupMembersQuery(roomId: string | null) {
  const { connection, activeAccountId, activeAccount } = useConnection();
  const isGroup = Boolean(roomId?.endsWith("@chatroom"));
  const enabled = Boolean(connection && activeAccountId && activeAccount?.loggedIn && isGroup);

  const query = useQuery<NativeGroupMember[]>({
    queryKey: ["group-members", activeAccountId, roomId],
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      if (!connection || !activeAccountId || !roomId) return [];
      const all: NativeGroupMember[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < 6; i += 1) {
        const page = await connection.client.groupMembers(activeAccountId, roomId, { limit: 100, cursor });
        for (const item of page.items) {
          if (!isNativeTombstone(item)) all.push(item);
        }
        if (!page.nextCursor || page.items.length === 0) break;
        cursor = page.nextCursor;
      }
      return all;
    },
  });

  useEffect(() => {
    if (query.data && roomId && activeAccountId) {
      useEntityStore.getState().setGroupMembers(roomId, query.data, activeAccountId);
    }
  }, [activeAccountId, query.data, roomId]);

  return query;
}

export function useGroupPinsQuery(roomId: string | null) {
  const { connection, activeAccountId, activeAccount } = useConnection();
  const isGroup = Boolean(roomId?.endsWith("@chatroom"));
  const enabled = Boolean(connection && activeAccountId && activeAccount?.loggedIn && isGroup);

  return useQuery({
    queryKey: ["group-pins", activeAccountId, roomId],
    enabled,
    staleTime: 20_000,
    queryFn: async () => {
      if (!connection || !activeAccountId || !roomId) return { items: [] };
      return connection.client.groupPins(activeAccountId, roomId);
    },
  });
}

export function useOwnProfileQuery() {
  const { connection, activeAccountId, activeAccount } = useConnection();
  const enabled = Boolean(connection && activeAccountId && activeAccount?.loggedIn);

  return useQuery({
    queryKey: ["own-profile", activeAccountId],
    enabled,
    staleTime: 120_000,
    queryFn: async () => {
      if (!connection || !activeAccountId) return null;
      try {
        return await connection.client.ownProfile(activeAccountId);
      } catch {
        return null;
      }
    },
  });
}
