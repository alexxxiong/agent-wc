import { memo, useCallback, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, BellOff, ChevronLeft, MailOpen, Pin, Plus, Search, Volume2, X } from "lucide-react";
import type { NativeThread } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { formatEmojiString } from "../lib/emoji.ts";
import {
  formatShortTime,
  formatThreadLastMessageText,
  isGroupThread,
  isOfficialThread,
  shouldShowGroupPreviewSender,
  sortThreads,
  threadBadgeCount,
} from "../lib/format.ts";
import { recordThreadSwitchDuration, usePerfRender } from "../lib/perf-monitor.ts";
import { threadReadManager } from "../lib/read-state-manager.ts";
import { createReadStateCacheAdapter, isThreadCurrentlySeen } from "../lib/read-state-runtime.ts";
import { useComposerStore } from "../store/composer-store.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore, type ThreadFilter } from "../store/ui-store.ts";
import { GroupAvatar, ProAvatar } from "./Avatar.tsx";

type ContextMenuState = {
  x: number;
  y: number;
  thread: NativeThread;
};

const ThreadRow = memo(function ThreadRow({
  accountId,
  thread,
  selected,
  flashing,
  onSelect,
  onContextMenu,
}: {
  accountId: string | null;
  thread: NativeThread;
  selected: boolean;
  flashing: boolean;
  onSelect: (thread: NativeThread) => void;
  onContextMenu: (e: React.MouseEvent, thread: NativeThread) => void;
}) {
  // Subscribes ONLY to boolean presence (false <-> true), never to draft string keystrokes!
  const hasDraft = useComposerStore((s) => Boolean(s.hasDraftByThread[thread.id]));
  const badge = threadBadgeCount(thread);
  const title = thread.displayName || thread.id;
  const previewText = formatThreadLastMessageText(thread.lastMessage);
  const preview = previewText ? formatEmojiString(previewText) : "";
  const timeText = formatShortTime(thread.lastMessage?.createdAt);
  const showSender = shouldShowGroupPreviewSender(thread);

  return (
    <button
      type="button"
      data-testid={`thread-row-${thread.id}`}
      onClick={() => onSelect(thread)}
      onContextMenu={(e) => onContextMenu(e, thread)}
      className={`flex h-[64px] w-full items-center gap-2.5 rounded-[9px] px-2.5 text-left transition-colors ${
        selected ? "bg-side-sel" : thread.pinned ? "bg-side-pin hover:bg-side-hover" : "hover:bg-side-hover"
      } ${flashing ? "pro-row-flash" : ""}`}
    >
      <div className="relative shrink-0">
        {isGroupThread(thread) ? (
          <GroupAvatar accountId={accountId} groupId={thread.id} name={title} members={thread.avatarMembers} size={40} />
        ) : (
          <ProAvatar accountId={accountId} username={thread.id} name={title} size={40} />
        )}
        {badge > 0 &&
          (thread.muted ? (
            <span
              data-testid={`thread-badge-${thread.id}`}
              data-badge-kind="dot"
              className="absolute -top-[3px] -right-[3px] h-[9px] w-[9px] rounded-full bg-badge shadow-[0_0_0_1.5px_var(--side)]"
            />
          ) : (
            <span
              data-testid={`thread-badge-${thread.id}`}
              data-badge-kind="count"
              className="tnum absolute -top-[5px] -right-[6px] min-w-[16px] rounded-[8px] bg-badge px-[4.5px] text-center text-[11px] leading-[16px] font-medium text-white shadow-[0_0_0_1.5px_var(--side)]"
            >
              {badge > 99 ? "99+" : badge}
            </span>
          ))}
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate text-[14px] leading-[20px] font-medium text-ink">{formatEmojiString(title)}</span>
          {timeText && <time className="tnum shrink-0 text-[11px] text-ink-3">{timeText}</time>}
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[12px] leading-[18px] text-ink-2">
          <span className="min-w-0 flex-1 truncate">
            {hasDraft && <span className="mr-1 font-medium text-[#e5484d]">[草稿]</span>}
            {showSender && !hasDraft ? `${thread.lastMessage?.senderName}: ${preview}` : preview || "暂无消息"}
          </span>
          {thread.muted && <BellOff className="h-3 w-3 shrink-0 text-ink-3" />}
          {thread.pinned && <Pin className="h-3 w-3 shrink-0 text-ink-3" />}
        </div>
      </div>
    </button>
  );
});

export const ThreadSidebar = memo(function ThreadSidebar({ threads }: { threads: NativeThread[] }) {
  usePerfRender("ThreadList");
  const { connection, activeAccountId } = useConnection();
  const queryClient = useQueryClient();

  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const setSidebarWidth = useUiStore((s) => s.setSidebarWidth);
  const threadFilter = useUiStore((s) => s.threadFilter);
  const setThreadFilter = useUiStore((s) => s.setThreadFilter);
  const searchQuery = useUiStore((s) => s.searchQuery);
  const setSearchQuery = useUiStore((s) => s.setSearchQuery);
  const activeThreadId = useUiStore((s) => s.activeThreadId);
  const setActiveThreadId = useUiStore((s) => s.setActiveThreadId);
  const flashThreadId = useUiStore((s) => s.flashThreadId);
  const showMinimized = useUiStore((s) => s.showMinimized);
  const setShowMinimized = useUiStore((s) => s.setShowMinimized);
  const setOmniSearchOpen = useUiStore((s) => s.setOmniSearchOpen);
  const setNewChatModalOpen = useUiStore((s) => s.setNewChatModalOpen);
  const showToast = useUiStore((s) => s.showToast);

  const scrollParentRef = useRef<HTMLDivElement>(null);
  const [draggingWidth, setDraggingWidth] = useState<number | null>(null);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);

  const { visibleThreads, foldedThreads, counts } = useMemo(() => {
    const folded: NativeThread[] = [];
    const active: NativeThread[] = [];
    let directCount = 0;
    let groupCount = 0;
    let officialCount = 0;

    for (const thread of threads) {
      if (thread.folded) {
        folded.push(thread);
        continue;
      }
      active.push(thread);
      if (isOfficialThread(thread)) officialCount += 1;
      else if (isGroupThread(thread)) groupCount += 1;
      else directCount += 1;
    }

    const source = showMinimized ? folded : active;
    const q = searchQuery.trim().toLowerCase();
    const filtered = source.filter((thread) => {
      if (!showMinimized) {
        if (threadFilter === "direct" && (isGroupThread(thread) || isOfficialThread(thread))) return false;
        if (threadFilter === "group" && !isGroupThread(thread)) return false;
        if (threadFilter === "official" && !isOfficialThread(thread)) return false;
      }
      if (!q) return true;
      const hay = `${thread.displayName ?? ""} ${thread.id} ${thread.lastMessage?.text ?? ""}`.toLowerCase();
      return hay.includes(q);
    });

    return {
      visibleThreads: filtered,
      foldedThreads: folded,
      counts: {
        all: active.length,
        direct: directCount,
        group: groupCount,
        official: officialCount,
      },
    };
  }, [threads, showMinimized, threadFilter, searchQuery]);

  const virtualizer = useVirtualizer({
    count: visibleThreads.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 64,
    overscan: 6,
  });

  const handleSelectThread = useCallback(
    (thread: NativeThread) => {
      const t0 = performance.now();
      setActiveThreadId(thread.id);
      requestAnimationFrame(() => {
        recordThreadSwitchDuration(performance.now() - t0);
      });
      if (connection && activeAccountId && threadBadgeCount(thread) > 0) {
        const readCache = createReadStateCacheAdapter(queryClient);
        void threadReadManager.markThreadRead({
          client: connection.client,
          cache: readCache,
          accountId: activeAccountId,
          threadId: thread.id,
          thread,
          isThreadStillSeen: () => isThreadCurrentlySeen(thread.id),
        });
      }
    },
    [activeAccountId, connection, queryClient, setActiveThreadId],
  );

  const handleContextMenu = useCallback((e: React.MouseEvent, thread: NativeThread) => {
    e.preventDefault();
    setMenu({ x: Math.min(e.clientX, window.innerWidth - 190), y: Math.min(e.clientY, window.innerHeight - 210), thread });
  }, []);

  const patchLocalThread = useCallback(
    (threadId: string, patch: Partial<NativeThread>) => {
      if (!activeAccountId) return;
      queryClient.setQueryData<NativeThread[]>(["threads", activeAccountId], (prev) => {
        if (!prev) return prev;
        const next = sortThreads(prev.map((item) => (item.id === threadId ? { ...item, ...patch } : item)));
        useEntityStore.getState().setThreads(next, activeAccountId);
        return next;
      });
    },
    [activeAccountId, queryClient],
  );

  const handleTogglePin = async (thread: NativeThread) => {
    setMenu(null);
    if (!connection || !activeAccountId) return;
    const next = !thread.pinned;
    patchLocalThread(thread.id, { pinned: next });
    try {
      await connection.client.setThreadPinned(activeAccountId, thread.id, next);
      showToast(next ? "已置顶会话" : "已取消置顶");
    } catch (err) {
      patchLocalThread(thread.id, { pinned: thread.pinned });
      showToast(err instanceof Error ? err.message : "置顶操作失败");
    }
  };

  const handleToggleMute = async (thread: NativeThread) => {
    setMenu(null);
    if (!connection || !activeAccountId) return;
    const next = !thread.muted;
    patchLocalThread(thread.id, { muted: next });
    try {
      await connection.client.setThreadMuted(activeAccountId, thread.id, next);
      showToast(next ? "已设为消息免打扰" : "已恢复消息提醒");
    } catch (err) {
      patchLocalThread(thread.id, { muted: thread.muted });
      showToast(err instanceof Error ? err.message : "免打扰设置失败");
    }
  };

  const handleToggleRead = async (thread: NativeThread) => {
    setMenu(null);
    if (!connection || !activeAccountId) return;
    const readCache = createReadStateCacheAdapter(queryClient);
    const isUnread = threadBadgeCount(thread) > 0;
    try {
      if (isUnread) {
        let failedError: unknown = null;
        const ok = await threadReadManager.markThreadRead({
          client: connection.client,
          cache: readCache,
          accountId: activeAccountId,
          threadId: thread.id,
          thread,
          onError: (err) => {
            failedError = err;
          },
        });
        if (ok) {
          showToast("已标为已读");
        } else if (failedError) {
          showToast(failedError instanceof Error ? failedError.message : "未读状态更新失败");
        }
      } else {
        await threadReadManager.markThreadUnread({
          client: connection.client,
          cache: readCache,
          accountId: activeAccountId,
          threadId: thread.id,
          thread,
        });
        showToast("已标为未读");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "未读状态更新失败");
    }
  };

  const handleToggleFold = async (thread: NativeThread) => {
    setMenu(null);
    if (!connection || !activeAccountId) return;
    const next = !thread.folded;
    try {
      await connection.client.setThreadFolded(activeAccountId, thread.id, next);
      patchLocalThread(thread.id, { folded: next });
      showToast(next ? "已折叠到折叠群聊" : "已移出折叠群聊");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "折叠操作失败");
    }
  };

  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = sidebarWidth;
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(240, Math.min(380, Math.round(startWidth + ev.clientX - startX)));
      setDraggingWidth(next);
      setSidebarWidth(next);
    };
    const onUp = () => {
      setDraggingWidth(null);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const filterTabs: Array<{ id: ThreadFilter; label: string; count: number }> = [
    { id: "all", label: "全部", count: counts.all },
    { id: "direct", label: "私聊", count: counts.direct },
    { id: "group", label: "群聊", count: counts.group },
    { id: "official", label: "公众号", count: counts.official },
  ];

  return (
    <aside data-testid="thread-sidebar" style={{ width: sidebarWidth }} className="relative flex shrink-0 flex-col border-r border-line bg-side">
      {/* Compact 52px top search bar matching macOS Overlay titlebar */}
      <div data-tauri-drag-region className="flex h-[52px] shrink-0 items-center gap-2 px-3 pl-[18px]">
        {showMinimized ? (
          <button
            type="button"
            onClick={() => setShowMinimized(false)}
            className="flex items-center gap-1 text-[13px] font-medium text-ink hover:text-accent-ink"
          >
            <ChevronLeft className="h-4 w-4" /> 折叠群聊 ({foldedThreads.length})
          </button>
        ) : (
          <>
            <div className="flex h-[28px] min-w-0 flex-1 items-center gap-1.5 rounded-[7px] bg-field px-2 text-[13px] text-ink-3">
              <Search className="h-3.5 w-3.5 shrink-0" />
              <input
                data-testid="thread-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索会话"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-ink placeholder:text-ink-3 focus:outline-none"
              />
              {searchQuery ? (
                <button type="button" onClick={() => setSearchQuery("")} className="text-ink-3 hover:text-ink">
                  <X className="h-3 w-3" />
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="open-omnisearch-btn"
                  title="打开全局搜索 (⌘K)"
                  onClick={() => setOmniSearchOpen(true)}
                  className="shrink-0 rounded bg-soft px-1 text-[11px] text-ink-3 hover:text-ink"
                >
                  ⌘K
                </button>
              )}
            </div>
            <button
              type="button"
              data-testid="new-chat-btn"
              title="发起群聊 / 新对话"
              onClick={() => setNewChatModalOpen(true)}
              className="grid h-[28px] w-[28px] shrink-0 place-items-center rounded-[7px] bg-field text-ink-2 hover:bg-soft hover:text-ink"
            >
              <Plus className="h-4 w-4" />
            </button>
          </>
        )}
      </div>

      {/* Segmented filter tabs — guaranteed single-line across 240px–380px */}
      {!showMinimized && (
        <div data-testid="thread-filter-bar" className="no-scrollbar flex shrink-0 items-center gap-0.5 overflow-x-auto px-2 pb-2">
          {filterTabs.map((tab) => {
            const active = threadFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`thread-filter-${tab.id}`}
                onClick={() => setThreadFilter(tab.id)}
                className={`inline-flex h-[26px] shrink-0 items-center justify-center gap-0.5 whitespace-nowrap rounded-[6px] px-1.5 text-[11px] leading-none transition-colors ${
                  active ? "bg-panel font-medium text-ink shadow-[0_0_0_0.5px_var(--line-2),0_1px_2px_rgba(0,0,0,0.05)]" : "text-ink-2 hover:bg-side-hover"
                }`}
              >
                <span className="whitespace-nowrap">{tab.label}</span>
                <span className="tnum whitespace-nowrap text-[10px] text-ink-3">{tab.count}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Folded groups shortcut */}
      {!showMinimized && foldedThreads.length > 0 && (
        <button
          type="button"
          onClick={() => setShowMinimized(true)}
          className="mx-1.5 mb-1 flex h-9 shrink-0 items-center gap-2.5 rounded-[8px] px-2.5 text-[12px] text-ink-2 hover:bg-side-hover"
        >
          <Archive className="h-4 w-4 text-ink-3" />
          <span className="flex-1 text-left font-medium text-ink">折叠的群聊</span>
          <span className="tnum text-[11px] text-ink-3">{foldedThreads.length}</span>
        </button>
      )}

      {/* Virtualized conversation list */}
      <div ref={scrollParentRef} data-testid="thread-list-scroll" className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {visibleThreads.length === 0 ? (
          <div className="flex h-32 items-center justify-center text-[12px] text-ink-3">暂无匹配会话</div>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: "relative", width: "100%" }}>
            {virtualizer.getVirtualItems().map((vRow) => {
              const thread = visibleThreads[vRow.index];
              return (
                <div
                  key={thread.id}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: vRow.size,
                    transform: `translateY(${vRow.start}px)`,
                  }}
                >
                  <ThreadRow
                    accountId={activeAccountId}
                    thread={thread}
                    selected={thread.id === activeThreadId}
                    flashing={thread.id === flashThreadId}
                    onSelect={handleSelectThread}
                    onContextMenu={handleContextMenu}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Draggable resize divider (240-380px, double-click resets to 272px) */}
      <div
        data-testid="sidebar-resizer"
        title="拖拽调整宽度，双击恢复 272px"
        onMouseDown={handleResizeStart}
        onDoubleClick={() => setSidebarWidth(272)}
        className="group absolute top-0 -right-1 bottom-0 z-10 w-2 cursor-col-resize"
      >
        <div className="mx-auto h-full w-[2px] bg-transparent transition-colors group-hover:bg-accent" />
      </div>

      {draggingWidth !== null && (
        <div className="tnum fixed top-14 left-[340px] z-50 rounded-[5px] bg-ink px-1.5 py-0.5 text-[11px] text-ink-inv">{draggingWidth}px</div>
      )}

      {/* Thread context menu */}
      {menu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
          <div style={{ left: menu.x, top: menu.y }} className="pro-pop pro-shadow-pop fixed z-50 min-w-[172px] rounded-[11px] bg-elev p-1.5 text-[13px]">
            <button
              type="button"
              onClick={() => void handleTogglePin(menu.thread)}
              className="flex h-[30px] w-full items-center gap-2 rounded-[7px] px-2.5 hover:bg-soft"
            >
              <Pin className="h-3.5 w-3.5 text-ink-2" />
              {menu.thread.pinned ? "取消置顶" : "置顶会话"}
            </button>
            <button
              type="button"
              onClick={() => void handleToggleMute(menu.thread)}
              className="flex h-[30px] w-full items-center gap-2 rounded-[7px] px-2.5 hover:bg-soft"
            >
              {menu.thread.muted ? (
                <>
                  <Volume2 className="h-3.5 w-3.5 text-ink-2" /> 开启消息提醒
                </>
              ) : (
                <>
                  <BellOff className="h-3.5 w-3.5 text-ink-2" /> 消息免打扰
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => void handleToggleRead(menu.thread)}
              className="flex h-[30px] w-full items-center gap-2 rounded-[7px] px-2.5 hover:bg-soft"
            >
              <MailOpen className="h-3.5 w-3.5 text-ink-2" />
              {threadBadgeCount(menu.thread) > 0 ? "标为已读" : "标为未读"}
            </button>
            {isGroupThread(menu.thread) && (
              <button
                type="button"
                onClick={() => void handleToggleFold(menu.thread)}
                className="flex h-[30px] w-full items-center gap-2 rounded-[7px] px-2.5 hover:bg-soft"
              >
                <Archive className="h-3.5 w-3.5 text-ink-2" />
                {menu.thread.folded ? "移出折叠群聊" : "折叠该群聊"}
              </button>
            )}
          </div>
        </>
      )}
    </aside>
  );
});
