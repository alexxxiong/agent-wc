import { memo } from "react";
import { Moon, PanelRight, Search, Sun, X } from "lucide-react";
import type { NativeThread } from "@agent-wechat/shared";
import { formatEmojiString } from "../lib/emoji.ts";
import { isGroupThread } from "../lib/format.ts";
import { resolveEffectiveMode, useUiStore } from "../store/ui-store.ts";

export const ChatHeader = memo(function ChatHeader({ thread, memberCount }: { thread: NativeThread; memberCount?: number }) {
  const theme = useUiStore((s) => s.theme);
  const mode = useUiStore((s) => s.mode);
  const setTheme = useUiStore((s) => s.setTheme);
  const setMode = useUiStore((s) => s.setMode);
  const infoDrawerOpen = useUiStore((s) => s.infoDrawerOpen);
  const toggleInfoDrawer = useUiStore((s) => s.toggleInfoDrawer);
  const threadSearchOpen = useUiStore((s) => s.threadSearchOpen);
  const toggleThreadSearch = useUiStore((s) => s.toggleThreadSearch);
  const threadSearchQuery = useUiStore((s) => s.threadSearchQuery);
  const setThreadSearchQuery = useUiStore((s) => s.setThreadSearchQuery);

  const effectiveMode = resolveEffectiveMode(mode);
  const title = formatEmojiString(thread.displayName || thread.id);

  return (
    <header className="shrink-0 border-b border-line bg-chat">
      <div data-tauri-drag-region className="flex h-[52px] items-center gap-2 px-4 pl-[22px]">
        <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <h2 className="truncate text-[15px] leading-[20px] font-semibold text-ink">{title}</h2>
          {isGroupThread(thread) && typeof memberCount === "number" && memberCount > 0 && (
            <span className="tnum shrink-0 text-[12px] text-ink-3">({memberCount})</span>
          )}
        </div>

        {/* Quick theme & light/dark toggle */}
        <div className="flex items-center gap-1 rounded-[8px] bg-soft p-[2px] text-[12px]">
          <button
            type="button"
            data-testid="theme-btn-graphite"
            onClick={() => setTheme("graphite")}
            className={`rounded-[6px] px-2 py-0.5 transition-colors ${
              theme === "graphite" ? "bg-panel font-medium text-ink shadow-xs" : "text-ink-2 hover:text-ink"
            }`}
          >
            石墨
          </button>
          <button
            type="button"
            data-testid="theme-btn-green"
            onClick={() => setTheme("green")}
            className={`rounded-[6px] px-2 py-0.5 transition-colors ${
              theme === "green" ? "bg-panel font-medium text-ink shadow-xs" : "text-ink-2 hover:text-ink"
            }`}
          >
            清爽绿
          </button>
          <button
            type="button"
            data-testid="mode-toggle-btn"
            title={effectiveMode === "dark" ? "切换到浅色模式" : "切换到深色模式"}
            onClick={() => setMode(effectiveMode === "dark" ? "light" : "dark")}
            className="ml-0.5 grid h-6 w-6 place-items-center rounded-[6px] text-ink-2 hover:bg-panel hover:text-ink"
          >
            {effectiveMode === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
        </div>

        <button
          type="button"
          data-testid="thread-search-toggle"
          title="搜索本会话聊天记录"
          onClick={toggleThreadSearch}
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-[8px] transition-colors ${
            threadSearchOpen ? "bg-accent-soft text-accent-ink" : "text-ink-2 hover:bg-soft hover:text-ink"
          }`}
        >
          <Search className="h-4 w-4" />
        </button>

        <button
          type="button"
          data-testid="thread-info-toggle"
          title="会话信息"
          onClick={toggleInfoDrawer}
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-[8px] transition-colors ${
            infoDrawerOpen ? "bg-accent-soft text-accent-ink" : "text-ink-2 hover:bg-soft hover:text-ink"
          }`}
        >
          <PanelRight className="h-4 w-4" />
        </button>
      </div>

      {threadSearchOpen && (
        <div className="flex items-center gap-2 border-t border-line bg-soft-2 px-5 py-2">
          <Search className="h-3.5 w-3.5 text-ink-3" />
          <input
            autoFocus
            data-testid="in-thread-search-input"
            value={threadSearchQuery}
            onChange={(e) => setThreadSearchQuery(e.target.value)}
            placeholder="在当前会话中搜索关键词…"
            className="flex-1 bg-transparent text-[13px] text-ink placeholder:text-ink-3 outline-none"
          />
          {threadSearchQuery && (
            <button type="button" onClick={() => setThreadSearchQuery("")} className="text-ink-3 hover:text-ink">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
    </header>
  );
});
