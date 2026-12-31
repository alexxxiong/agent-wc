import { useCallback, useEffect, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { MessageSquare } from "lucide-react";
import { useCallStore } from "./calls/call-store.ts";
import { useConnection } from "./lib/connection-context.tsx";
import { shouldAutoMarkActiveThreadRead, threadReadManager } from "./lib/read-state-manager.ts";
import { createReadStateCacheAdapter, isThreadCurrentlySeen, isWindowSeen } from "./lib/read-state-runtime.ts";
import { buildCurrentRouteHash } from "./lib/router.ts";
import { dragRegionProps } from "./lib/window-drag.ts";
import { useContactsQuery, useGroupMembersQuery, useGroupsQuery, useOwnProfileQuery, useThreadsQuery } from "./hooks/use-wechat-queries.ts";
import { useEntityStore } from "./store/entity-store.ts";
import { applyDocumentAppearance, useUiStore } from "./store/ui-store.ts";
import { OnboardingScreen } from "./components/OnboardingScreen.tsx";
import { NavRail } from "./components/NavRail.tsx";
import { ThreadSidebar } from "./components/ThreadSidebar.tsx";
import { isOfficialThread } from "./lib/format.ts";
import { ChatComposer } from "./components/ChatComposer.tsx";
import { ChatHeader } from "./components/ChatHeader.tsx";
import { GroupPinBanner } from "./components/GroupPinBanner.tsx";
import { MessageList } from "./components/MessageList.tsx";
import { ThreadInfoDrawer } from "./components/ThreadInfoDrawer.tsx";
import { ForwardDrawer } from "./components/ForwardDrawer.tsx";
import { LightboxModal } from "./components/LightboxModal.tsx";
import { ForwardDialog, RedPacketModal, TransferModal } from "./components/MoneyModals.tsx";
import { GroupQrDialog, NewChatModal } from "./components/GroupModals.tsx";
import {
  ArticleReaderModal,
  GroupNoteDialog,
  MessageReminderDialog,
  MiniProgramModal,
  SendContactCardDialog,
  SendLocationDialog,
  SendShareLinkDialog,
} from "./components/AdvancedSendModals.tsx";
import { StickersPanel } from "./components/StickersPanel.tsx";
import { ContactsView } from "./components/ContactsView.tsx";
import { MomentsView } from "./components/MomentsView.tsx";
import { FavoritesView } from "./components/FavoritesView.tsx";
import { OfficialAccountsView } from "./components/OfficialAccountsView.tsx";
import { MeView } from "./components/MeView.tsx";
import { SettingsView } from "./components/SettingsView.tsx";
import { OmniSearchModal } from "./components/OmniSearchModal.tsx";
import { CallOverlays } from "./components/CallControls.tsx";

function WorkspaceShell() {
  const { connection, activeAccountId } = useConnection();
  const queryClient = useQueryClient();
  const activeNav = useUiStore((s) => s.activeNav);
  const activeThreadId = useUiStore((s) => s.activeThreadId);
  const activeThreadSelectionSource = useUiStore((s) => s.activeThreadSelectionSource);
  const activeThreadSelectionSeq = useUiStore((s) => s.activeThreadSelectionSeq);
  const setActiveThreadId = useUiStore((s) => s.setActiveThreadId);
  const infoDrawerOpen = useUiStore((s) => s.infoDrawerOpen);
  const setOmniSearchOpen = useUiStore((s) => s.setOmniSearchOpen);
  const toast = useUiStore((s) => s.toast);

  const threadsQuery = useThreadsQuery();
  const contactsQuery = useContactsQuery();
  useGroupsQuery();
  useOwnProfileQuery();

  const threads = threadsQuery.data ?? [];
  const contacts = contactsQuery.data ?? [];

  // Auto-select first visible non-folded, non-collapsed thread on initial load or account switch.
  useEffect(() => {
    if (!activeThreadId && threads.length > 0) {
      const first = threads.find((t) => !t.folded && (t.pinned || !isOfficialThread(t))) ?? threads.find((t) => !t.folded) ?? threads[0];
      if (first) setActiveThreadId(first.id, null, { automatic: true });
    }
  }, [activeThreadId, setActiveThreadId, threads]);

  const readCache = useMemo(() => createReadStateCacheAdapter(queryClient), [queryClient]);

  const maybeMarkActiveThreadRead = useCallback(
    (automatic: boolean) => {
      if (!connection || !activeAccountId) return;
      const ui = useUiStore.getState();
      const targetId = ui.activeThreadId;
      if (!targetId) return;
      const currentThread = readCache.getThread(activeAccountId, targetId) ?? useEntityStore.getState().threadsById.get(targetId);
      if (
        !shouldAutoMarkActiveThreadRead({
          thread: currentThread,
          activeThreadId: targetId,
          activeNav: ui.activeNav,
          isWindowSeen: isWindowSeen(),
          automatic,
        })
      ) {
        return;
      }
      void threadReadManager.markThreadRead({
        client: connection.client,
        cache: readCache,
        accountId: activeAccountId,
        threadId: targetId,
        thread: currentThread,
        isThreadStillSeen: () => isThreadCurrentlySeen(targetId),
      });
    },
    [activeAccountId, connection, readCache],
  );

  // Trigger immediate read clear whenever the active thread changes (user selection from sidebar,
  // NavRail double-click, OmniSearch, Contacts, or automatic initial selection when window is seen).
  useEffect(() => {
    if (!activeThreadId || activeThreadSelectionSeq < 0) return;
    maybeMarkActiveThreadRead(activeThreadSelectionSource === "automatic");
  }, [activeThreadId, activeThreadSelectionSeq, activeThreadSelectionSource, maybeMarkActiveThreadRead]);

  // Catch up unread state on the active chat when returning focus to the window or switching back to Chats.
  useEffect(() => {
    if (activeNav === "chats") {
      maybeMarkActiveThreadRead(true);
    }
    const onReturn = () => maybeMarkActiveThreadRead(true);
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [activeNav, maybeMarkActiveThreadRead]);

  // Global Cmd+K / Ctrl+K OmniSearch shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOmniSearchOpen(!useUiStore.getState().omniSearchOpen);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setOmniSearchOpen]);

  // Poll call snapshot once on account change so incoming calls or calling capability sync cleanly
  useEffect(() => {
    if (!connection || !activeAccountId) return;
    void useCallStore.getState().syncSnapshot(connection.client, activeAccountId);
  }, [activeAccountId, connection]);

  // Keep URL hash synced with all 24 canonical UI routes
  useEffect(() => {
    const syncHash = () => {
      const next = buildCurrentRouteHash(connection?.desktopSession?.id ?? "local", activeAccountId);
      if (window.location.hash !== next) {
        window.history.replaceState(null, "", next);
      }
    };
    syncHash();
    const unsub = useUiStore.subscribe(syncHash);
    return unsub;
  }, [activeAccountId, connection?.desktopSession?.id]);

  const activeThread = useMemo(() => threads.find((t) => t.id === activeThreadId) ?? null, [activeThreadId, threads]);

  const membersQuery = useGroupMembersQuery(activeThread?.id ?? null);
  const groupMembers = membersQuery.data ?? [];

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-chat text-ink">
      <NavRail />

      {activeNav === "chats" ? (
        <>
          <ThreadSidebar threads={threads} />
          <main className="flex min-w-0 flex-1 overflow-hidden">
            <div className="flex min-w-0 flex-1 flex-col bg-chat">
              {activeThread ? (
                <>
                  <ChatHeader thread={activeThread} memberCount={groupMembers.length || undefined} members={groupMembers} />
                  <GroupPinBanner thread={activeThread} groupMembers={groupMembers} />
                  <MessageList thread={activeThread} groupMembers={groupMembers} />
                  <ChatComposer thread={activeThread} groupMembers={groupMembers} />
                </>
              ) : (
                <div className="flex flex-1 flex-col">
                  <div {...dragRegionProps} className="h-[52px] shrink-0" />
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 text-ink-3">
                    <MessageSquare className="h-9 w-9 opacity-40" />
                    <p className="text-[13px]">选择一个会话开始聊天</p>
                  </div>
                </div>
              )}
            </div>
            {activeThread && infoDrawerOpen && <ThreadInfoDrawer thread={activeThread} members={groupMembers} />}
          </main>
        </>
      ) : activeNav === "contacts" ? (
        <ContactsView contacts={contacts} />
      ) : activeNav === "moments" ? (
        <MomentsView />
      ) : activeNav === "official" ? (
        <OfficialAccountsView />
      ) : activeNav === "favorites" ? (
        <FavoritesView />
      ) : activeNav === "me" ? (
        <MeView />
      ) : (
        <SettingsView />
      )}

      {/* Global overlays & P1 modals */}
      <ForwardDrawer />
      <LightboxModal />
      <TransferModal />
      <RedPacketModal />
      <ForwardDialog />
      <NewChatModal />
      <GroupQrDialog />
      <GroupNoteDialog />
      <SendContactCardDialog />
      <SendLocationDialog />
      <SendShareLinkDialog />
      <MessageReminderDialog />
      <MiniProgramModal />
      <ArticleReaderModal />
      <StickersPanel />
      <OmniSearchModal />
      <CallOverlays />

      {toast && (
        <div
          data-testid="pro-toast"
          className="pro-pop fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-[10px] bg-[#1e1e20]/94 px-4 py-2 text-[13px] text-white shadow-xl"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

export function App() {
  const { booting, connection, activeAccount } = useConnection();
  const theme = useUiStore((s) => s.theme);
  const mode = useUiStore((s) => s.mode);
  const fontSize = useUiStore((s) => s.fontSize);

  // Sync system dark-mode changes when mode === "system".
  useEffect(() => {
    applyDocumentAppearance(theme, mode, fontSize);
    if (mode !== "system") return;
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const onChange = () => applyDocumentAppearance(theme, "system", fontSize);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [fontSize, mode, theme]);

  if (booting || !connection || !activeAccount || !activeAccount.loggedIn) {
    return <OnboardingScreen />;
  }

  return <WorkspaceShell />;
}
