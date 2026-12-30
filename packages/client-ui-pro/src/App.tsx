import { useEffect, useMemo } from "react";
import { MessageSquare } from "lucide-react";
import { useConnection } from "./lib/connection-context.tsx";
import { useContactsQuery, useGroupMembersQuery, useGroupsQuery, useOwnProfileQuery, useThreadsQuery } from "./hooks/use-wechat-queries.ts";
import { applyDocumentAppearance, useUiStore } from "./store/ui-store.ts";
import { OnboardingScreen } from "./components/OnboardingScreen.tsx";
import { NavRail } from "./components/NavRail.tsx";
import { ThreadSidebar } from "./components/ThreadSidebar.tsx";
import { ChatHeader } from "./components/ChatHeader.tsx";
import { MessageList } from "./components/MessageList.tsx";
import { ChatComposer } from "./components/ChatComposer.tsx";
import { ThreadInfoDrawer } from "./components/ThreadInfoDrawer.tsx";
import { ForwardDrawer } from "./components/ForwardDrawer.tsx";
import { LightboxModal } from "./components/LightboxModal.tsx";
import { ForwardDialog, RedPacketModal, TransferModal } from "./components/MoneyModals.tsx";
import { ContactsView } from "./components/ContactsView.tsx";
import { SettingsView } from "./components/SettingsView.tsx";
import { EcosystemPlaceholderView } from "./components/EcosystemPlaceholderView.tsx";

function WorkspaceShell() {
  const activeNav = useUiStore((s) => s.activeNav);
  const activeThreadId = useUiStore((s) => s.activeThreadId);
  const setActiveThreadId = useUiStore((s) => s.setActiveThreadId);
  const infoDrawerOpen = useUiStore((s) => s.infoDrawerOpen);
  const toast = useUiStore((s) => s.toast);

  const threadsQuery = useThreadsQuery();
  const contactsQuery = useContactsQuery();
  useGroupsQuery();
  useOwnProfileQuery();

  const threads = threadsQuery.data ?? [];
  const contacts = contactsQuery.data ?? [];

  // Auto-select first non-folded thread on initial load when none is selected.
  useEffect(() => {
    if (!activeThreadId && threads.length > 0) {
      const first = threads.find((t) => !t.folded) ?? threads[0];
      if (first) setActiveThreadId(first.id);
    }
  }, [activeThreadId, setActiveThreadId, threads]);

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
                  <ChatHeader thread={activeThread} memberCount={groupMembers.length || undefined} />
                  <MessageList thread={activeThread} />
                  <ChatComposer thread={activeThread} groupMembers={groupMembers} />
                </>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 text-ink-3">
                  <MessageSquare className="h-9 w-9 opacity-40" />
                  <p className="text-[13px]">选择一个会话开始聊天</p>
                </div>
              )}
            </div>
            {activeThread && infoDrawerOpen && <ThreadInfoDrawer thread={activeThread} members={groupMembers} />}
          </main>
        </>
      ) : activeNav === "contacts" ? (
        <ContactsView contacts={contacts} />
      ) : activeNav === "settings" ? (
        <SettingsView />
      ) : (
        <EcosystemPlaceholderView kind={activeNav} />
      )}

      {/* Global overlays */}
      <ForwardDrawer />
      <LightboxModal />
      <TransferModal />
      <RedPacketModal />
      <ForwardDialog />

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
