import { memo } from "react";
import { Archive, BellRing, Newspaper } from "lucide-react";
import { formatEmojiString } from "../lib/emoji.ts";
import { formatShortTime, formatThreadLastMessageText } from "../lib/format.ts";
import { resolveThreadDisplayName, type SidebarFolderEntry, type ThreadNameContext } from "../lib/thread-organization.ts";

const FOLDER_META = {
  minimized: {
    title: "折叠的聊天",
    icon: Archive,
    tileClass: "bg-[#8e95a3]/15 text-[#666d7c] dark:bg-[#8e95a3]/20 dark:text-[#b4bac6]",
  },
  subscription: {
    title: "订阅号消息",
    icon: Newspaper,
    tileClass: "bg-[#3b82f6]/14 text-[#2563eb] dark:bg-[#60a5fa]/18 dark:text-[#93c5fd]",
  },
  service: {
    title: "服务号",
    icon: BellRing,
    tileClass: "bg-[#f59e0b]/15 text-[#d97706] dark:bg-[#fbbf24]/18 dark:text-[#fcd34d]",
  },
} as const;

export const ThreadFolderRow = memo(function ThreadFolderRow({
  entry,
  nameContext,
  onOpen,
}: {
  entry: SidebarFolderEntry;
  nameContext: ThreadNameContext;
  onOpen: (folder: SidebarFolderEntry["folder"]) => void;
}) {
  const meta = FOLDER_META[entry.folder];
  const Icon = meta.icon;
  const latestName = resolveThreadDisplayName(entry.latest, nameContext);
  const latestText = formatThreadLastMessageText(entry.latest.lastMessage);
  const preview = latestText ? `${latestName}: ${formatEmojiString(latestText)}` : latestName;
  const timeText = formatShortTime(entry.latest.lastMessage?.createdAt);
  const showDot = entry.folder === "minimized" ? entry.unreadChats > 0 : entry.unreadMessages > 0 && entry.unmutedUnreadMessages === 0;
  const showCount = entry.folder !== "minimized" && entry.unmutedUnreadMessages > 0;

  return (
    <div className="w-full">
      {entry.dividerBefore && <div data-testid="pinned-divider" className="mx-2.5 my-1 h-px bg-line-2" />}
      <button
        type="button"
        data-testid={`thread-folder-${entry.folder}`}
        onClick={() => onOpen(entry.folder)}
        className="flex h-[64px] w-full items-center gap-2.5 rounded-[9px] px-2.5 text-left transition-colors hover:bg-side-hover"
      >
        <div className="relative shrink-0">
          <div className={`grid h-[40px] w-[40px] place-items-center rounded-[8px] ${meta.tileClass}`}>
            <Icon className="h-[19px] w-[19px]" strokeWidth={1.85} />
          </div>
          {showCount ? (
            <span
              data-testid={`thread-folder-badge-${entry.folder}`}
              data-badge-kind="count"
              className="tnum absolute -top-[5px] -right-[6px] min-w-[16px] rounded-[8px] bg-badge px-[4.5px] text-center text-[11px] leading-[16px] font-medium text-white shadow-[0_0_0_1.5px_var(--side)]"
            >
              {entry.unmutedUnreadMessages > 99 ? "99+" : entry.unmutedUnreadMessages}
            </span>
          ) : showDot ? (
            <span
              data-testid={`thread-folder-badge-${entry.folder}`}
              data-badge-kind="dot"
              className="absolute -top-[3px] -right-[3px] h-[9px] w-[9px] rounded-full bg-badge shadow-[0_0_0_1.5px_var(--side)]"
            />
          ) : null}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate text-[14px] leading-[20px] font-medium text-ink">{meta.title}</span>
            <span className="tnum shrink-0 rounded-[4px] bg-soft px-1 text-[10px] leading-[16px] text-ink-3">{entry.threads.length}</span>
            {timeText && <time className="tnum shrink-0 text-[11px] text-ink-3">{timeText}</time>}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[12px] leading-[18px] text-ink-2">
            <span className="min-w-0 flex-1 truncate">
              {entry.unreadChats > 0 && entry.folder === "minimized" ? `[${entry.unreadChats}个未读] ` : ""}
              {preview || "暂无消息"}
            </span>
          </div>
        </div>
      </button>
    </div>
  );
});
