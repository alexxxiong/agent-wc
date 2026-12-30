import { create } from "zustand";
import type { NativeMessage } from "@agent-wechat/shared";
import { localizePreviewText } from "../lib/localize-preview.ts";
import { reconcilePendingSendList, type ComposerQuote, type PendingSendItem, type PendingSendKind } from "../lib/pending-reconcile.ts";

export type { ComposerQuote, PendingSendItem, PendingSendKind };

const DRAFTS_STORAGE_KEY = "agent-wechat-pro:drafts:v1";

function loadPersistedDrafts(): Record<string, string> {
  try {
    const raw = localStorage.getItem(DRAFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {
    // Ignore storage read errors.
  }
  return {};
}

let draftPersistTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleDraftPersist(drafts: Record<string, string>): void {
  if (draftPersistTimer) clearTimeout(draftPersistTimer);
  draftPersistTimer = setTimeout(() => {
    draftPersistTimer = null;
    try {
      const compact: Record<string, string> = {};
      for (const [k, v] of Object.entries(drafts)) {
        if (v.length > 0) compact[k] = v;
      }
      localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore quota errors.
    }
  }, 300);
}

function revokePreviewIfNeeded(item: PendingSendItem): void {
  if (item.previewUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    try {
      URL.revokeObjectURL(item.previewUrl);
    } catch {
      // Ignore revoke errors.
    }
  }
}

type PendingIntentPatch = {
  id?: string;
  clientId?: string | null;
  serverId?: string | null;
  localMessageId?: string | null;
  state?: string;
  errorCode?: string | null;
};

type ComposerState = {
  /** Per-thread draft text. Only `<ChatComposer>` and individual draft indicator hooks subscribe by threadId. */
  drafts: Record<string, string>;
  /** Boolean presence map (`threadId -> hasDraft`) so `ThreadList` only updates on empty<->non-empty transition, NOT on every keystroke! */
  hasDraftByThread: Record<string, boolean>;
  quotes: Record<string, ComposerQuote | null>;
  /** Stores original text right before recalling own message so "重新编辑" can refill the composer. */
  recalledTextByMessageId: Record<string, string>;
  pendingSends: Record<string, PendingSendItem[]>;
  /** Monotonically increasing counter per thread bumped whenever the user initiates a send, forcing MessageList to pin to bottom. */
  sendScrollSeqByThread: Record<string, number>;

  setDraft: (threadId: string, text: string) => void;
  appendDraft: (threadId: string, snippet: string) => void;
  clearDraft: (threadId: string) => void;
  setQuote: (threadId: string, quote: ComposerQuote | null) => void;
  setQuoteFromMessage: (threadId: string, message: NativeMessage, senderName: string, partialText?: string) => void;
  rememberRecalledText: (messageId: string, text: string) => void;
  addPendingSend: (item: PendingSendItem) => void;
  bindPendingSendIntent: (threadId: string, localId: string, intent: PendingIntentPatch) => void;
  reconcilePendingSends: (threadId: string, committedMessages: readonly NativeMessage[]) => void;
  resolvePendingSend: (threadId: string, localId: string) => void;
  failPendingSend: (threadId: string, localId: string, error: string) => void;
  requestScrollToBottom: (threadId: string) => void;
};

const initialDrafts = loadPersistedDrafts();
const initialHasDraft: Record<string, boolean> = {};
for (const [k, v] of Object.entries(initialDrafts)) {
  if (v.trim().length > 0) initialHasDraft[k] = true;
}

export const useComposerStore = create<ComposerState>((set) => ({
  drafts: initialDrafts,
  hasDraftByThread: initialHasDraft,
  quotes: {},
  recalledTextByMessageId: {},
  pendingSends: {},
  sendScrollSeqByThread: {},

  setDraft: (threadId, text) =>
    set((state) => {
      if ((state.drafts[threadId] ?? "") === text) return state;
      const nextDrafts = { ...state.drafts, [threadId]: text };
      scheduleDraftPersist(nextDrafts);
      const nextHas = text.trim().length > 0;
      const prevHas = Boolean(state.hasDraftByThread[threadId]);
      if (nextHas !== prevHas) {
        return {
          drafts: nextDrafts,
          hasDraftByThread: { ...state.hasDraftByThread, [threadId]: nextHas },
        };
      }
      return { drafts: nextDrafts };
    }),

  appendDraft: (threadId, snippet) =>
    set((state) => {
      const nextText = (state.drafts[threadId] ?? "") + snippet;
      const nextDrafts = { ...state.drafts, [threadId]: nextText };
      scheduleDraftPersist(nextDrafts);
      const nextHas = nextText.trim().length > 0;
      const prevHas = Boolean(state.hasDraftByThread[threadId]);
      return nextHas !== prevHas ? { drafts: nextDrafts, hasDraftByThread: { ...state.hasDraftByThread, [threadId]: nextHas } } : { drafts: nextDrafts };
    }),

  clearDraft: (threadId) =>
    set((state) => {
      const nextDrafts = { ...state.drafts };
      delete nextDrafts[threadId];
      scheduleDraftPersist(nextDrafts);
      const nextHas = { ...state.hasDraftByThread };
      delete nextHas[threadId];
      const nextQuotes = { ...state.quotes };
      delete nextQuotes[threadId];
      return {
        drafts: nextDrafts,
        hasDraftByThread: nextHas,
        quotes: nextQuotes,
      };
    }),

  setQuote: (threadId, quote) =>
    set((state) => ({
      quotes: { ...state.quotes, [threadId]: quote },
    })),

  setQuoteFromMessage: (threadId, message, senderName, partialText) =>
    set((state) => ({
      quotes: {
        ...state.quotes,
        [threadId]: {
          messageId: message.id,
          serverId: message.serverId,
          senderName,
          previewText: partialText || localizePreviewText(message.body) || "[消息]",
          partialText,
        },
      },
    })),

  rememberRecalledText: (messageId, text) =>
    set((state) => ({
      recalledTextByMessageId: {
        ...state.recalledTextByMessageId,
        [messageId]: text,
      },
    })),

  addPendingSend: (item) =>
    set((state) => ({
      pendingSends: {
        ...state.pendingSends,
        [item.threadId]: [...(state.pendingSends[item.threadId] ?? []), item],
      },
      sendScrollSeqByThread: {
        ...state.sendScrollSeqByThread,
        [item.threadId]: (state.sendScrollSeqByThread[item.threadId] ?? 0) + 1,
      },
    })),

  bindPendingSendIntent: (threadId, localId, intent) =>
    set((state) => {
      const list = state.pendingSends[threadId];
      if (!list?.length) return state;
      let changed = false;
      const next = list.map((item) => {
        if (item.localId !== localId) return item;
        changed = true;
        const failed = intent.state === "failed" || intent.state === "cancelled";
        return {
          ...item,
          intentId: intent.id ?? item.intentId,
          clientId: intent.clientId !== undefined ? intent.clientId : item.clientId,
          serverId: intent.serverId !== undefined ? intent.serverId : item.serverId,
          localMessageId: intent.localMessageId !== undefined ? intent.localMessageId : item.localMessageId,
          status: failed ? ("failed" as const) : item.status,
          error: failed ? intent.errorCode || "发送失败" : item.error,
        };
      });
      if (!changed) return state;
      return {
        pendingSends: {
          ...state.pendingSends,
          [threadId]: next,
        },
      };
    }),

  reconcilePendingSends: (threadId, committedMessages) =>
    set((state) => {
      const current = state.pendingSends[threadId];
      if (!current?.length || committedMessages.length === 0) return state;
      const remaining = reconcilePendingSendList(current, committedMessages);
      if (remaining === current) return state;
      const remainingIds = new Set(remaining.map((item) => item.localId));
      for (const item of current) {
        if (!remainingIds.has(item.localId)) {
          revokePreviewIfNeeded(item);
        }
      }
      return {
        pendingSends: {
          ...state.pendingSends,
          [threadId]: remaining,
        },
      };
    }),

  resolvePendingSend: (threadId, localId) =>
    set((state) => {
      const current = state.pendingSends[threadId];
      if (!current?.length) return state;
      const removed = current.find((item) => item.localId === localId);
      if (!removed) return state;
      revokePreviewIfNeeded(removed);
      return {
        pendingSends: {
          ...state.pendingSends,
          [threadId]: current.filter((item) => item.localId !== localId),
        },
      };
    }),

  failPendingSend: (threadId, localId, error) =>
    set((state) => ({
      pendingSends: {
        ...state.pendingSends,
        [threadId]: (state.pendingSends[threadId] ?? []).map((item) => (item.localId === localId ? { ...item, status: "failed" as const, error } : item)),
      },
    })),

  requestScrollToBottom: (threadId) =>
    set((state) => ({
      sendScrollSeqByThread: {
        ...state.sendScrollSeqByThread,
        [threadId]: (state.sendScrollSeqByThread[threadId] ?? 0) + 1,
      },
    })),
}));
