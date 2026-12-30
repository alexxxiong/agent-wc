import { memo, useMemo, useState } from "react";
import { Pin, X } from "lucide-react";
import type { NativeGroupMember, NativeThread } from "@agent-wechat/shared";
import { formatEmojiString } from "../lib/emoji.ts";
import { isGroupThread, localizePreviewText } from "../lib/format.ts";
import { resolveMessageSenderName } from "../lib/thread-organization.ts";
import { useGroupPinsQuery } from "../hooks/use-wechat-queries.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore } from "../store/ui-store.ts";

/**
 * Quiet, dismissible 1-line pinned-message banner below ChatHeader for group chats,
 * matching upstream `packages/client-ui/src/group-pin-banner.tsx`.
 */
export const GroupPinBanner = memo(function GroupPinBanner({ thread, groupMembers }: { thread: NativeThread; groupMembers: NativeGroupMember[] }) {
  const isGroup = isGroupThread(thread);
  const pinsQuery = useGroupPinsQuery(isGroup ? thread.id : null);
  const setInfoDrawerOpen = useUiStore((s) => s.setInfoDrawerOpen);
  const contactsById = useEntityStore((s) => s.contactsById);
  const threadsById = useEntityStore((s) => s.threadsById);
  const resolvedPeerNames = useEntityStore((s) => s.resolvedPeerNames);

  const pins = pinsQuery.data?.items ?? [];
  const latestPinKey = pins[0] ? `${thread.id}:${pins[0].id}:${pins.length}` : "";
  const [dismissedKey, setDismissedKey] = useState<string>("");

  const groupMembersById = useMemo(() => {
    const map = new Map<string, NativeGroupMember>();
    for (const m of groupMembers) map.set(m.username, m);
    return map;
  }, [groupMembers]);

  const avatarMembersById = useMemo(() => {
    const map = new Map<string, NonNullable<NativeThread["avatarMembers"]>[number]>();
    for (const m of thread.avatarMembers ?? []) map.set(m.id, m);
    return map;
  }, [thread.avatarMembers]);

  if (!isGroup || pins.length === 0 || dismissedKey === latestPinKey) {
    return null;
  }

  const latest = pins[0];
  const sender = latest.senderId
    ? resolveMessageSenderName(latest.senderId, {
        contactsById,
        threadsById,
        groupMembersById,
        avatarMembersById,
        resolvedPeerNames,
      })
    : "";
  const summaryText = formatEmojiString(localizePreviewText(latest.summary) || "置顶消息");
  const preview = sender ? `${sender}: ${summaryText}` : summaryText;

  return (
    <section
      data-testid="group-pin-banner"
      aria-label="群置顶消息"
      className="flex h-[36px] shrink-0 items-center gap-2 border-b border-line bg-soft-2 px-4 text-[12px]"
    >
      <Pin className="h-3.5 w-3.5 shrink-0 text-accent-ink" />
      <button type="button" onClick={() => setInfoDrawerOpen(true)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left hover:opacity-85">
        <span className="shrink-0 rounded-[4px] bg-accent-soft px-1.5 py-0.5 text-[11px] leading-none font-medium text-accent-ink">置顶</span>
        <span className="min-w-0 flex-1 truncate text-ink">{preview}</span>
      </button>
      <button
        type="button"
        data-testid="group-pin-banner-count"
        onClick={() => setInfoDrawerOpen(true)}
        className="tnum shrink-0 rounded-[5px] bg-soft px-2 py-0.5 text-[11px] font-medium text-ink-2 hover:bg-side-hover hover:text-ink"
      >
        {pins.length} 条置顶
      </button>
      <button
        type="button"
        title="暂时隐藏置顶横幅"
        aria-label="暂时隐藏置顶横幅"
        onClick={() => setDismissedKey(latestPinKey)}
        className="grid h-6 w-6 shrink-0 place-items-center rounded-[6px] text-ink-3 hover:bg-soft hover:text-ink"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </section>
  );
});
