import { memo, useMemo, useRef, useState } from "react";
import { Bookmark, Check, Compass, MessageCircle, Newspaper, Plus, Settings, UserCircle2, Users } from "lucide-react";
import { useConnection } from "../lib/connection-context.tsx";
import { threadBadgeCount } from "../lib/format.ts";
import { dragRegionProps } from "../lib/window-drag.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore, type ProNavTab } from "../store/ui-store.ts";
import { ProAvatar } from "./Avatar.tsx";

export const NavRail = memo(function NavRail() {
  const { accounts, activeAccount, activeAccountId, selectAccount, createAccount } = useConnection();
  const activeNav = useUiStore((s) => s.activeNav);
  const setActiveNav = useUiStore((s) => s.setActiveNav);
  const activeThreadId = useUiStore((s) => s.activeThreadId);
  const setActiveThreadId = useUiStore((s) => s.setActiveThreadId);
  const flashThread = useUiStore((s) => s.flashThread);
  const showToast = useUiStore((s) => s.showToast);

  const threadsById = useEntityStore((s) => s.threadsById);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [addingAlias, setAddingAlias] = useState("");
  const unreadCycleRef = useRef(0);

  const { totalUnread, unreadThreadIds } = useMemo(() => {
    let total = 0;
    const unmutedIds: string[] = [];
    const mutedIds: string[] = [];
    for (const thread of threadsById.values()) {
      if (thread.folded) continue;
      const badge = threadBadgeCount(thread);
      if (badge > 0) {
        if (thread.muted) {
          mutedIds.push(thread.id);
        } else {
          unmutedIds.push(thread.id);
          total += badge;
        }
      }
    }
    return { totalUnread: total, unreadThreadIds: [...unmutedIds, ...mutedIds] };
  }, [threadsById]);

  const handleJumpNextUnread = () => {
    setActiveNav("chats");
    if (!unreadThreadIds.length) {
      showToast("当前没有未读会话");
      return;
    }
    const currentIdx = activeThreadId ? unreadThreadIds.indexOf(activeThreadId) : -1;
    const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % unreadThreadIds.length : unreadCycleRef.current % unreadThreadIds.length;
    unreadCycleRef.current = nextIdx + 1;
    const targetId = unreadThreadIds[nextIdx];
    setActiveThreadId(targetId);
    flashThread(targetId);
  };

  const navItems: Array<{ id: ProNavTab; label: string; icon: typeof MessageCircle; badge?: number }> = [
    { id: "chats", label: "聊天（双击跳下一条未读）", icon: MessageCircle, badge: totalUnread },
    { id: "contacts", label: "通讯录", icon: Users },
    { id: "moments", label: "朋友圈", icon: Compass },
    { id: "official", label: "公众号", icon: Newspaper },
    { id: "favorites", label: "收藏", icon: Bookmark },
  ];

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addingAlias.trim()) return;
    try {
      await createAccount(addingAlias.trim());
      setAddingAlias("");
      setAccountMenuOpen(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "创建账号失败");
    }
  };

  return (
    <nav aria-label="主导航" className="relative flex w-[58px] shrink-0 flex-col items-center bg-side pb-3 pt-[58px]">
      {/* Top macOS traffic-light clearance & drag region */}
      <div {...dragRegionProps} className="absolute inset-x-0 top-0 h-[52px]" />
      {/* Right hairline border starting below top band */}
      <div className="pointer-events-none absolute right-0 top-[52px] bottom-0 w-px bg-line" />

      {/* Own account avatar + multi-account switcher */}
      <div className="relative mb-2.5">
        <button
          type="button"
          onClick={() => setAccountMenuOpen((o) => !o)}
          title={`${activeAccount?.displayName || activeAccountId || "账号"}（点击切换账号）`}
          className="relative block rounded-[7px] ring-1 ring-line-2 transition hover:opacity-90"
        >
          <ProAvatar accountId={activeAccountId} username={activeAccount?.username} name={activeAccount?.displayName} size={34} radius={7} isOwn />
          <span className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-[1.5px] border-side bg-[#34d27b]" title="在线" />
        </button>

        {accountMenuOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setAccountMenuOpen(false)} />
            <div className="pro-pop pro-shadow-pop fixed left-[64px] top-[58px] z-50 w-[236px] rounded-[12px] bg-elev p-2 text-[13px]">
              <div className="px-2 py-1 text-[11px] font-medium text-ink-3">切换账号（{accounts.length}）</div>
              <div className="mt-1 space-y-0.5">
                {accounts.map((acc) => (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => {
                      selectAccount(acc.id);
                      setAccountMenuOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left hover:bg-soft"
                  >
                    <ProAvatar accountId={acc.id} username={acc.username} name={acc.displayName} size={24} radius={5} isOwn />
                    <span className="min-w-0 flex-1 truncate text-ink">{acc.displayName || acc.id}</span>
                    {acc.id === activeAccountId && <Check className="h-3.5 w-3.5 shrink-0 text-accent-ink" />}
                  </button>
                ))}
              </div>
              <form onSubmit={(e) => void handleCreateAccount(e)} className="mt-2 flex gap-1.5 border-t border-line pt-2">
                <input
                  value={addingAlias}
                  onChange={(e) => setAddingAlias(e.target.value)}
                  placeholder="新增账号别名…"
                  className="h-7 min-w-0 flex-1 rounded-[6px] bg-field px-2 text-[12px] text-ink outline-none"
                />
                <button
                  type="submit"
                  disabled={!addingAlias.trim()}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] bg-soft text-ink-2 hover:text-ink disabled:opacity-40"
                  title="创建账号"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </form>
            </div>
          </>
        )}
      </div>

      {/* Primary navigation buttons */}
      <div className="flex flex-col items-center gap-1">
        {navItems.map(({ id, label, icon: Icon, badge }) => {
          const active = activeNav === id;
          return (
            <button
              key={id}
              type="button"
              data-testid={`nav-${id}`}
              title={label}
              aria-label={label}
              onClick={() => setActiveNav(id)}
              onDoubleClick={id === "chats" ? handleJumpNextUnread : undefined}
              className={`relative grid h-10 w-10 place-items-center rounded-[9px] transition-colors ${
                active ? "text-[var(--rail-on)]" : "text-[var(--rail-ico)] hover:bg-side-hover hover:text-ink"
              }`}
            >
              <Icon className="h-[20px] w-[20px]" strokeWidth={active ? 2 : 1.65} />
              {typeof badge === "number" && badge > 0 && (
                <span
                  data-testid={`nav-${id}-badge`}
                  className="tnum absolute top-[3px] right-[1px] min-w-[16px] rounded-[8px] bg-badge px-[4.5px] text-center text-[11px] leading-[16px] font-medium text-white shadow-[0_0_0_1.5px_var(--side)]"
                >
                  {badge > 99 ? "99+" : badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="flex-1" />

      <button
        type="button"
        data-testid="nav-me"
        title="个人资料与状态"
        aria-label="个人资料与状态"
        onClick={() => setActiveNav("me")}
        className={`mb-1 grid h-10 w-10 place-items-center rounded-[9px] transition-colors ${
          activeNav === "me" ? "text-[var(--rail-on)]" : "text-[var(--rail-ico)] hover:bg-side-hover hover:text-ink"
        }`}
      >
        <UserCircle2 className="h-[20px] w-[20px]" strokeWidth={activeNav === "me" ? 2 : 1.65} />
      </button>

      <button
        type="button"
        data-testid="nav-settings"
        title="设置"
        aria-label="设置"
        onClick={() => setActiveNav("settings")}
        className={`grid h-10 w-10 place-items-center rounded-[9px] transition-colors ${
          activeNav === "settings" ? "text-[var(--rail-on)]" : "text-[var(--rail-ico)] hover:bg-side-hover hover:text-ink"
        }`}
      >
        <Settings className="h-[20px] w-[20px]" strokeWidth={activeNav === "settings" ? 2 : 1.65} />
      </button>
    </nav>
  );
});
