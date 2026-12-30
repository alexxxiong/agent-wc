import { memo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, BellOff, Pin, X } from "lucide-react";
import type { NativeGroupMember, NativeThread } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { formatEmojiString } from "../lib/emoji.ts";
import { isGroupThread, sortThreads } from "../lib/format.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore } from "../store/ui-store.ts";
import { ProAvatar } from "./Avatar.tsx";

export const ThreadInfoDrawer = memo(function ThreadInfoDrawer({ thread, members }: { thread: NativeThread; members: NativeGroupMember[] }) {
  const { connection, activeAccountId } = useConnection();
  const queryClient = useQueryClient();
  const setInfoDrawerOpen = useUiStore((s) => s.setInfoDrawerOpen);
  const showToast = useUiStore((s) => s.showToast);
  const groupsById = useEntityStore((s) => s.groupsById);

  const isGroup = isGroupThread(thread);
  const group = isGroup ? groupsById.get(thread.id) : undefined;

  const updateLocal = (patch: Partial<NativeThread>) => {
    if (!activeAccountId) return;
    queryClient.setQueryData<NativeThread[]>(["threads", activeAccountId], (prev) => {
      if (!prev) return prev;
      const next = sortThreads(prev.map((item) => (item.id === thread.id ? { ...item, ...patch } : item)));
      useEntityStore.getState().setThreads(next);
      return next;
    });
  };

  const toggleSetting = async (field: "pinned" | "muted" | "folded") => {
    if (!connection || !activeAccountId) return;
    const next = !thread[field];
    updateLocal({ [field]: next });
    try {
      if (field === "pinned") await connection.client.setThreadPinned(activeAccountId, thread.id, next);
      else if (field === "muted") await connection.client.setThreadMuted(activeAccountId, thread.id, next);
      else await connection.client.setThreadFolded(activeAccountId, thread.id, next);
    } catch (err) {
      updateLocal({ [field]: thread[field] });
      showToast(err instanceof Error ? err.message : "更新会话设置失败");
    }
  };

  return (
    <aside className="flex w-[276px] shrink-0 flex-col border-l border-line bg-side">
      <div className="flex h-[52px] shrink-0 items-center justify-between border-b border-line px-4">
        <span className="text-[14px] font-semibold text-ink">{isGroup ? "群聊信息" : "聊天详情"}</span>
        <button
          type="button"
          onClick={() => setInfoDrawerOpen(false)}
          className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-2 hover:bg-side-hover hover:text-ink"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-[13px]">
        <div className="flex items-center gap-3">
          <ProAvatar accountId={activeAccountId} username={thread.id} name={thread.displayName} size={46} radius={8} />
          <div className="min-w-0">
            <div className="truncate font-semibold text-ink">{formatEmojiString(thread.displayName || thread.id)}</div>
            <div className="tnum truncate text-[11px] text-ink-3">{thread.id}</div>
          </div>
        </div>

        <div className="space-y-1 rounded-[10px] border border-line bg-panel p-2">
          <button
            type="button"
            onClick={() => void toggleSetting("pinned")}
            className="flex h-9 w-full items-center justify-between rounded-[7px] px-2.5 hover:bg-soft-2"
          >
            <span className="flex items-center gap-2 text-ink">
              <Pin className="h-3.5 w-3.5 text-ink-2" /> 置顶聊天
            </span>
            <span className={`text-[12px] ${thread.pinned ? "font-medium text-accent-ink" : "text-ink-3"}`}>{thread.pinned ? "已开启" : "关闭"}</span>
          </button>

          <button
            type="button"
            onClick={() => void toggleSetting("muted")}
            className="flex h-9 w-full items-center justify-between rounded-[7px] px-2.5 hover:bg-soft-2"
          >
            <span className="flex items-center gap-2 text-ink">
              <BellOff className="h-3.5 w-3.5 text-ink-2" /> 消息免打扰
            </span>
            <span className={`text-[12px] ${thread.muted ? "font-medium text-accent-ink" : "text-ink-3"}`}>{thread.muted ? "已开启" : "关闭"}</span>
          </button>

          {isGroup && (
            <button
              type="button"
              onClick={() => void toggleSetting("folded")}
              className="flex h-9 w-full items-center justify-between rounded-[7px] px-2.5 hover:bg-soft-2"
            >
              <span className="flex items-center gap-2 text-ink">
                <Archive className="h-3.5 w-3.5 text-ink-2" /> 折叠该群聊
              </span>
              <span className={`text-[12px] ${thread.folded ? "font-medium text-accent-ink" : "text-ink-3"}`}>{thread.folded ? "已折叠" : "关闭"}</span>
            </button>
          )}
        </div>

        {group?.announcement && (
          <div className="rounded-[10px] border border-line bg-panel p-3">
            <div className="mb-1 text-[11px] font-medium text-ink-3">群公告</div>
            <p className="whitespace-pre-wrap text-[12px] leading-[1.55] text-ink-2">{group.announcement}</p>
          </div>
        )}

        {isGroup && (
          <div className="rounded-[10px] border border-line bg-panel p-3">
            <div className="tnum mb-2 text-[11px] font-medium text-ink-3">群成员（{members.length}）</div>
            <div className="grid grid-cols-4 gap-2">
              {members.slice(0, 24).map((m) => (
                <div key={m.username} className="flex flex-col items-center gap-1 text-center">
                  <ProAvatar accountId={activeAccountId} username={m.username} name={m.displayName} size={36} radius={6} />
                  <span className="w-full truncate text-[11px] text-ink-2">{m.displayName || m.username}</span>
                </div>
              ))}
            </div>
            {members.length > 24 && <div className="tnum mt-2 text-center text-[11px] text-ink-3">还有 {members.length - 24} 位成员…</div>}
          </div>
        )}
      </div>
    </aside>
  );
});
