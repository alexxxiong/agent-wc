import type { NativeMessage } from "@agent-wechat/shared";

export type ComposerQuote = {
  messageId: string;
  serverId?: string | null;
  senderName: string;
  previewText: string;
  partialText?: string;
};

export type PendingSendKind = "text" | "image" | "video" | "file" | "voice";

export type PendingSendItem = {
  localId: string;
  threadId: string;
  kind: PendingSendKind;
  text: string;
  createdAt: string;
  idempotencyKey: string;
  status: "sending" | "failed";
  error?: string;
  intentId?: string;
  clientId?: string | null;
  serverId?: string | null;
  localMessageId?: string | null;
  previewUrl?: string;
  fileName?: string;
  quote?: ComposerQuote | null;
};

const MATCH_TIME_SLACK_MS = 15_000;

function matchesMediaType(kind: PendingSendKind, msg: NativeMessage): boolean {
  if (kind === "image") return msg.type === 3;
  if (kind === "video") return msg.type === 43 || msg.type === 62;
  if (kind === "voice") return msg.type === 34;
  if (kind === "file") return msg.type === 49 && (msg.appMessageType === 6 || msg.appMessageType === 74);
  return false;
}

function matchesCommittedFallback(item: PendingSendItem, msg: NativeMessage): boolean {
  if (item.status !== "sending") return false;
  if (msg.direction !== "outgoing" || msg.threadId !== item.threadId) return false;

  const itemTime = Date.parse(item.createdAt);
  const msgTime = msg.createdAt ? Date.parse(msg.createdAt) : Number.NaN;
  if (!Number.isNaN(itemTime) && !Number.isNaN(msgTime) && msgTime < itemTime - MATCH_TIME_SLACK_MS) {
    return false;
  }

  if (item.kind === "text") {
    return (msg.body ?? "").trim() === item.text.trim();
  }
  if (!matchesMediaType(item.kind, msg)) return false;
  if (item.kind === "file" && item.fileName) {
    const body = (msg.body ?? "").toLowerCase();
    const summaryName = msg.summary?.kind === "file_upload" ? (msg.summary.filename ?? "").toLowerCase() : "";
    const target = item.fileName.toLowerCase();
    if (body || summaryName) {
      return body.includes(target) || summaryName.includes(target);
    }
  }
  return true;
}

/**
 * Reconciles optimistic pending sends against canonical committed messages in a 1-to-1 manner.
 * Priority: exact `localMessageId` -> exact `serverId` -> outgoing body/type + timestamp window.
 * Returns the original array reference when nothing was matched to avoid unnecessary re-renders.
 */
export function reconcilePendingSendList(pending: readonly PendingSendItem[], committed: readonly NativeMessage[]): PendingSendItem[] {
  if (pending.length === 0 || committed.length === 0) return pending as PendingSendItem[];

  const consumedMessageIds = new Set<string>();
  const matchedPendingIds = new Set<string>();

  // Pass 1: exact identity matches (`localMessageId` or `serverId`).
  for (const item of pending) {
    const exact = committed.find(
      (msg) =>
        !consumedMessageIds.has(msg.id) &&
        ((item.localMessageId && msg.id === item.localMessageId) || (item.serverId && msg.serverId && msg.serverId === item.serverId)),
    );
    if (exact) {
      consumedMessageIds.add(exact.id);
      matchedPendingIds.add(item.localId);
    }
  }

  // Pass 2: outgoing text/media fallback for sends whose `message.committed` arrived before/without `localMessageId`.
  for (const item of pending) {
    if (matchedPendingIds.has(item.localId)) continue;
    const fallback = committed.find((msg) => !consumedMessageIds.has(msg.id) && matchesCommittedFallback(item, msg));
    if (fallback) {
      consumedMessageIds.add(fallback.id);
      matchedPendingIds.add(item.localId);
    }
  }

  if (matchedPendingIds.size === 0) return pending as PendingSendItem[];
  return pending.filter((item) => !matchedPendingIds.has(item.localId));
}
