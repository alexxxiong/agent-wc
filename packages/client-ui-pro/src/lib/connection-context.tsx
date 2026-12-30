import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { NativeWeChatClient, type NativeStatus } from "@agent-wechat/shared";
import {
  createDesktopFetch,
  desktopBootstrap,
  desktopConnectRemote,
  desktopGetSettings,
  desktopRestartLocal,
  desktopSelectHub,
  desktopSetBadge,
  desktopStartLocal,
  desktopStopLocal,
  isDesktop,
  subscribeDesktopHubStatus,
  type DesktopSession,
  type DesktopSettings,
  type LocalHubStatus,
} from "./tauri-bridge.ts";
import { clearAvatarRuntimeCache } from "./avatar-runtime.ts";
import { clearMediaObjectUrls, type MediaLinkContext } from "./media-url.ts";
import { EventBatcher } from "./event-batcher.ts";
import { shouldAutoMarkActiveThreadRead, threadReadManager } from "./read-state-manager.ts";
import { createReadStateCacheAdapter, isThreadCurrentlySeen, isWindowSeen } from "./read-state-runtime.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore } from "../store/ui-store.ts";

export type AccountSummary = {
  id: string;
  alias?: string | null;
  state?: string | null;
  username?: string | null;
  displayName?: string | null;
  nickname?: string | null;
  loggedIn?: boolean;
  savedLogin?: boolean;
  contactSyncReady?: boolean;
  pendingProjectionBatches?: number;
  [key: string]: unknown;
};

export type ActiveConnection = {
  endpoint: string;
  local: boolean;
  client: NativeWeChatClient;
  status: NativeStatus | null;
  desktopSession?: DesktopSession;
  mediaContext: MediaLinkContext;
};

type ConnectionContextValue = {
  booting: boolean;
  bootError: string | null;
  connection: ActiveConnection | null;
  desktopSettings: DesktopSettings | null;
  localHubStatus: LocalHubStatus | null;
  accounts: AccountSummary[];
  activeAccountId: string | null;
  activeAccount: AccountSummary | null;
  sseConnected: boolean;

  connectDirect: (endpoint: string, token: string) => Promise<void>;
  startLocalHub: () => Promise<void>;
  connectRemoteHub: (input: { name: string; endpoint: string; key: string }) => Promise<void>;
  selectDesktopHub: (id: string) => Promise<void>;
  restartLocalHub: () => Promise<void>;
  stopLocalHub: () => Promise<void>;
  disconnectHub: () => void;
  refreshAccounts: () => Promise<AccountSummary[]>;
  selectAccount: (accountId: string) => void;
  createAccount: (alias: string) => Promise<AccountSummary>;
};

const ConnectionContext = createContext<ConnectionContextValue | null>(null);

function normalizeAccount(raw: Record<string, unknown>): AccountSummary {
  const id = String(raw.id ?? "");
  const state = typeof raw.state === "string" ? raw.state : typeof raw.status === "string" ? raw.status : null;
  const profile = (raw.profile as Record<string, unknown> | undefined) ?? undefined;
  const identity = (raw.identity as Record<string, unknown> | undefined) ?? undefined;
  const username =
    (typeof raw.ownUsername === "string" && raw.ownUsername) ||
    (typeof raw.username === "string" && raw.username) ||
    (typeof identity?.username === "string" && identity.username) ||
    (typeof profile?.username === "string" && profile.username) ||
    null;
  const displayName =
    (typeof raw.displayName === "string" && raw.displayName) ||
    (typeof raw.nickname === "string" && raw.nickname) ||
    (typeof identity?.displayName === "string" && identity.displayName) ||
    (typeof profile?.nickname === "string" && profile.nickname) ||
    (typeof raw.alias === "string" && raw.alias) ||
    id;
  const connectionState = typeof raw.connection === "string" ? raw.connection : null;
  const loggedIn =
    raw.authenticated === true ||
    raw.loggedIn === true ||
    state === "ready" ||
    state === "online" ||
    state === "connected" ||
    state === "syncing" ||
    connectionState === "connected" ||
    connectionState === "online";
  return {
    ...raw,
    id,
    alias: typeof raw.alias === "string" ? raw.alias : null,
    state,
    username,
    displayName,
    loggedIn,
    savedLogin: raw.savedLogin === true || raw.hasSavedLogin === true,
    contactSyncReady: typeof raw.contactSyncReady === "boolean" ? raw.contactSyncReady : undefined,
    pendingProjectionBatches: typeof raw.pendingProjectionBatches === "number" ? raw.pendingProjectionBatches : undefined,
  };
}

export function ConnectionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [connection, setConnection] = useState<ActiveConnection | null>(null);
  const [desktopSettings, setDesktopSettings] = useState<DesktopSettings | null>(null);
  const [localHubStatus, setLocalHubStatus] = useState<LocalHubStatus | null>(null);
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [activeAccountId, setActiveAccountId] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState(false);

  const setActiveThreadId = useUiStore((s) => s.setActiveThreadId);
  const accountsRef = useRef<AccountSummary[]>([]);
  accountsRef.current = accounts;

  const activateClient = useCallback(
    async (endpoint: string, token: string, customFetch: typeof fetch | undefined, local: boolean, desktopSession?: DesktopSession) => {
      clearMediaObjectUrls();
      clearAvatarRuntimeCache();
      threadReadManager.clearAccount();
      useEntityStore.getState().reset();
      queryClient.clear();

      const client = new NativeWeChatClient({
        baseUrl: endpoint.endsWith("/") ? endpoint : `${endpoint}/`,
        token,
        fetch: customFetch,
      });
      const status = desktopSession?.status ?? (await client.status());
      const nextConnection: ActiveConnection = {
        endpoint,
        local,
        client,
        status,
        desktopSession,
        mediaContext: {
          client,
          desktopConnectionId: desktopSession?.id,
          mediaStreamBaseUrl: desktopSession?.mediaStreamBaseUrl,
        },
      };
      setConnection(nextConnection);

      const list = await client.accounts();
      const normalized = (list.items ?? []).map(normalizeAccount);
      setAccounts(normalized);

      const params = new URLSearchParams(window.location.search);
      const requestedAccount = params.get("account");
      const preferred = (requestedAccount && normalized.find((a) => a.id === requestedAccount)) || normalized.find((a) => a.loggedIn) || normalized[0] || null;
      const nextAccountId = preferred ? preferred.id : null;
      useEntityStore.getState().setActiveAccount(nextAccountId);
      setActiveAccountId(nextAccountId);
      setActiveThreadId(null, null, { automatic: true });
    },
    [queryClient, setActiveThreadId],
  );

  const connectDirect = useCallback(
    async (endpoint: string, token: string) => {
      setBootError(null);
      await activateClient(endpoint.trim(), token.trim(), undefined, false, undefined);
    },
    [activateClient],
  );

  const startLocalHub = useCallback(async () => {
    setBootError(null);
    const session = await desktopStartLocal();
    const settings = await desktopGetSettings().catch(() => null);
    if (settings) {
      setDesktopSettings(settings);
      if (settings.localHubStatus) setLocalHubStatus(settings.localHubStatus);
    }
    await activateClient(session.endpoint, "desktop-native-session", createDesktopFetch(session), session.local, session);
  }, [activateClient]);

  const connectRemoteHub = useCallback(
    async (input: { name: string; endpoint: string; key: string }) => {
      setBootError(null);
      const session = await desktopConnectRemote({ ...input, fingerprint: null });
      const settings = await desktopGetSettings().catch(() => null);
      if (settings) setDesktopSettings(settings);
      await activateClient(session.endpoint, "desktop-native-session", createDesktopFetch(session), session.local, session);
    },
    [activateClient],
  );

  const selectDesktopHub = useCallback(
    async (id: string) => {
      setBootError(null);
      const session = await desktopSelectHub(id);
      const settings = await desktopGetSettings().catch(() => null);
      if (settings) setDesktopSettings(settings);
      await activateClient(session.endpoint, "desktop-native-session", createDesktopFetch(session), session.local, session);
    },
    [activateClient],
  );

  const restartLocalHub = useCallback(async () => {
    const session = await desktopRestartLocal();
    const settings = await desktopGetSettings().catch(() => null);
    if (settings) setDesktopSettings(settings);
    await activateClient(session.endpoint, "desktop-native-session", createDesktopFetch(session), session.local, session);
  }, [activateClient]);

  const stopLocalHub = useCallback(async () => {
    await desktopStopLocal();
    const settings = await desktopGetSettings().catch(() => null);
    if (settings) {
      setDesktopSettings(settings);
      if (settings.localHubStatus) setLocalHubStatus(settings.localHubStatus);
    }
  }, []);

  const disconnectHub = useCallback(() => {
    clearMediaObjectUrls();
    clearAvatarRuntimeCache();
    threadReadManager.clearAccount();
    useEntityStore.getState().reset();
    queryClient.clear();
    setConnection(null);
    setAccounts([]);
    setActiveAccountId(null);
    setActiveThreadId(null, null, { automatic: true });
    void desktopSetBadge(0);
  }, [queryClient, setActiveThreadId]);

  const refreshAccounts = useCallback(async () => {
    if (!connection) return [];
    const list = await connection.client.accounts();
    const normalized = (list.items ?? []).map(normalizeAccount);
    setAccounts(normalized);
    if (normalized.length && !normalized.some((a) => a.id === activeAccountId)) {
      setActiveAccountId(normalized.find((a) => a.loggedIn)?.id ?? normalized[0].id);
    }
    return normalized;
  }, [activeAccountId, connection]);

  const selectAccount = useCallback(
    (accountId: string) => {
      if (accountId === activeAccountId) return;
      useEntityStore.getState().setActiveAccount(accountId);
      setActiveAccountId(accountId);
      setActiveThreadId(null, null, { automatic: true });
      void queryClient.invalidateQueries({ queryKey: ["threads", accountId] });
    },
    [activeAccountId, queryClient, setActiveThreadId],
  );

  const createAccount = useCallback(
    async (alias: string) => {
      if (!connection) throw new Error("尚未连接 Hub");
      const created = normalizeAccount(await connection.client.createAccount({ alias: alias.trim() }));
      await refreshAccounts();
      setActiveAccountId(created.id);
      return created;
    },
    [connection, refreshAccounts],
  );

  // Initial bootstrap: Tauri desktop_bootstrap OR browser URL/env direct mode (for wx-dev E2E).
  useEffect(() => {
    let cancelled = false;
    const unsubHub = subscribeDesktopHubStatus((status) => {
      if (!cancelled) setLocalHubStatus(status);
    });

    (async () => {
      try {
        if (isDesktop) {
          const [session, settings] = await Promise.all([desktopBootstrap(), desktopGetSettings().catch(() => null)]);
          if (cancelled) return;
          if (settings) {
            setDesktopSettings(settings);
            if (settings.localHubStatus) setLocalHubStatus(settings.localHubStatus);
          }
          if (session) {
            await activateClient(session.endpoint, "desktop-native-session", createDesktopFetch(session), session.local, session);
          }
        } else {
          const params = new URLSearchParams(window.location.search);
          const endpoint = params.get("endpoint") || import.meta.env.VITE_HUB_ENDPOINT || "";
          const token = params.get("token") || import.meta.env.VITE_HUB_TOKEN || "";
          if (endpoint && token) {
            await activateClient(endpoint, token, undefined, false, undefined);
          }
        }
      } catch (error) {
        if (!cancelled) {
          setBootError(error instanceof Error ? error.message : String(error));
        }
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();

    return () => {
      cancelled = true;
      unsubHub();
    };
  }, [activateClient]);

  // Live SSE event stream routed through EventBatcher (50ms + rAF coalescing).
  useEffect(() => {
    if (!connection || !activeAccountId) {
      setSseConnected(false);
      return;
    }
    const account = accountsRef.current.find((a) => a.id === activeAccountId);
    if (account && !account.loggedIn) {
      setSseConnected(false);
      return;
    }

    const abort = new AbortController();
    const readCache = createReadStateCacheAdapter(queryClient);
    const batcher = new EventBatcher({
      client: connection.client,
      accountId: activeAccountId,
      queryClient,
      windowMs: 50,
      onSyncAccount: () => {
        void refreshAccounts();
      },
      onBeforeApplyThreads: (fetchedThreads, _fetchStartedAt, meta) => {
        const ui = useUiStore.getState();
        const windowSeen = isWindowSeen();
        for (const thread of fetchedThreads) {
          if (meta.markedUnreadThreadIds.has(thread.id)) continue;
          if (
            shouldAutoMarkActiveThreadRead({
              thread,
              activeThreadId: ui.activeThreadId,
              activeNav: ui.activeNav,
              isWindowSeen: windowSeen,
              automatic: true,
            })
          ) {
            void threadReadManager.markThreadRead({
              client: connection.client,
              cache: readCache,
              accountId: activeAccountId,
              threadId: thread.id,
              thread,
              freshlyFetched: true,
              isThreadStillSeen: () => isThreadCurrentlySeen(thread.id),
            });
          }
        }
      },
    });

    (async () => {
      let cursor = "0";
      try {
        // Advance to the tail of the event log so we only stream live events after connect.
        for (let page = 0; page < 20; page += 1) {
          const batch = await connection.client.events(activeAccountId, cursor, 200);
          cursor = batch.nextCursor;
          if (batch.items.length < 200) break;
        }
      } catch {
        // Fallback to cursor 0 if event log is empty.
      }
      while (!abort.signal.aborted) {
        try {
          setSseConnected(true);
          for await (const event of connection.client.watch(activeAccountId, cursor, abort.signal)) {
            if (abort.signal.aborted) break;
            if (event.cursor) cursor = event.cursor;
            batcher.enqueue(event);
          }
        } catch {
          if (abort.signal.aborted) break;
          setSseConnected(false);
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
    })();

    return () => {
      abort.abort();
      batcher.dispose();
      setSseConnected(false);
    };
  }, [connection, activeAccountId, queryClient, refreshAccounts]);

  const activeAccount = useMemo(() => accounts.find((a) => a.id === activeAccountId) ?? null, [accounts, activeAccountId]);

  const value = useMemo<ConnectionContextValue>(
    () => ({
      booting,
      bootError,
      connection,
      desktopSettings,
      localHubStatus,
      accounts,
      activeAccountId,
      activeAccount,
      sseConnected,
      connectDirect,
      startLocalHub,
      connectRemoteHub,
      selectDesktopHub,
      restartLocalHub,
      stopLocalHub,
      disconnectHub,
      refreshAccounts,
      selectAccount,
      createAccount,
    }),
    [
      booting,
      bootError,
      connection,
      desktopSettings,
      localHubStatus,
      accounts,
      activeAccountId,
      activeAccount,
      sseConnected,
      connectDirect,
      startLocalHub,
      connectRemoteHub,
      selectDesktopHub,
      restartLocalHub,
      stopLocalHub,
      disconnectHub,
      refreshAccounts,
      selectAccount,
      createAccount,
    ],
  );

  return <ConnectionContext.Provider value={value}>{children}</ConnectionContext.Provider>;
}

export function useConnection(): ConnectionContextValue {
  const ctx = useContext(ConnectionContext);
  if (!ctx) throw new Error("useConnection must be used within ConnectionProvider");
  return ctx;
}
