import type { NativeThread } from "@agent-wechat/shared";

const AVATAR_PALETTES = ["#5B7CFA", "#4A9E7D", "#D97757", "#8E6CEF", "#3B82A6", "#C76D8E", "#6B7280", "#B5893D"];

export function avatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTES[Math.abs(hash) % AVATAR_PALETTES.length];
}

export function avatarInitials(name: string | null | undefined, fallbackId?: string): string {
  const clean = (name || fallbackId || "?").trim();
  if (!clean) return "?";
  // For CJK names take the last 1-2 chars or first char cleanly.
  if (/[\u4e00-\u9fff]/.test(clean)) {
    return clean.slice(0, 1);
  }
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  if (sameDay) {
    return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.getFullYear() === yesterday.getFullYear() && date.getMonth() === yesterday.getMonth() && date.getDate() === yesterday.getDate()) {
    return "昨天";
  }
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}/${date.getDate()}`;
  }
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}

export function formatMessageTimestamp(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const hhmm = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  const now = new Date();
  if (date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()) {
    return hhmm;
  }
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hhmm}`;
}

export function formatFileSize(bytes: number | bigint | null | undefined): string {
  if (bytes == null) return "";
  const value = typeof bytes === "bigint" ? Number(bytes) : bytes;
  if (!Number.isFinite(value) || value < 0) return "";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function isOfficialThread(thread: NativeThread): boolean {
  if (thread.id.startsWith("gh_")) return true;
  if (thread.classification?.category === "business") return true;
  return false;
}

export function isGroupThread(thread: NativeThread): boolean {
  return thread.kind === "group" || thread.id.endsWith("@chatroom");
}

export function threadBadgeCount(thread: Pick<NativeThread, "badgeCount" | "unreadCount" | "markedUnread">): number {
  if (typeof thread.badgeCount === "number") return Math.max(0, thread.badgeCount);
  const unread = Math.max(0, thread.unreadCount ?? 0);
  if (thread.markedUnread) return Math.max(1, unread);
  return unread;
}

/**
 * Computes the total unread badge shown on the left navigation rail and macOS Dock.
 * Matches official Mac WeChat: folded groups and muted chats show their own indicator
 * (a red dot for muted chats) but do not contribute to the global numeric unread count.
 */
export function computeTotalUnreadCount(threads: Iterable<Pick<NativeThread, "badgeCount" | "unreadCount" | "markedUnread" | "muted" | "folded">>): number {
  let total = 0;
  for (const thread of threads) {
    if (thread.folded || thread.muted) continue;
    total += threadBadgeCount(thread);
  }
  return total;
}

function parseActivityTimestamp(iso: string | null | undefined): number {
  if (!iso) return 0;
  if (/^\d+$/.test(iso)) return Number(iso) * 1000;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function sortThreads(threads: NativeThread[]): NativeThread[] {
  return [...threads].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    const at = parseActivityTimestamp(a.lastMessage?.createdAt);
    const bt = parseActivityTimestamp(b.lastMessage?.createdAt);
    if (bt !== at) return bt - at;
    // Preserve hub SessionTable.sort_timestamp ordering when timestamps tie or are absent.
    return 0;
  });
}

export {
  formatThreadLastMessageText,
  localizeCallOutcome,
  localizeChatHistoryKind,
  localizeLocalHubState,
  localizeMessageSummary,
  localizePreviewText,
  localizeTransferStatus,
  shouldShowGroupPreviewSender,
} from "./localize-preview.ts";

export function isSameDayMinuteGap(prevIso: string | null | undefined, nextIso: string | null | undefined): boolean {
  if (!nextIso) return false;
  if (!prevIso) return true;
  const a = Date.parse(prevIso);
  const b = Date.parse(nextIso);
  if (Number.isNaN(a) || Number.isNaN(b)) return false;
  return Math.abs(b - a) >= 5 * 60 * 1000;
}
