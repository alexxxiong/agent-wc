import { create } from "zustand";
import type { NativeMessage } from "@agent-wechat/shared";

export type ComposerQuote = {
  messageId: string;
  serverId?: string | null;
  senderName: string;
  previewText: string;
  partialText?: string;
};

export type PendingSendItem = {
  localId: string;
  threadId: string;
  text: string;
  createdAt: string;
  idempotencyKey: string;
  status: "sending" | "failed";
  error?: string;
};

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

type ComposerState = {
  /** Per-thread draft text. Only `<ChatComposer>` and individual draft indicator hooks subscribe by threadId. */
  drafts: Record<string, string>;
  /** Boolean presence map (`threadId -> hasDraft`) so `ThreadList` only updates on empty<->non-empty transition, NOT on every keystroke! */
  hasDraftByThread: Record<string, boolean>;
  quotes: Record<string, ComposerQuote | null>;
  /** Stores original text right before recalling own message so "重新编辑" can refill the composer. */
  recalledTextByMessageId: Record<string, string>;
  pendingSends: Record<string, PendingSendItem[]>;

  setDraft: (threadId: string, text: string) => void;
  appendDraft: (threadId: string, snippet: string) => void;
  clearDraft: (threadId: string) => void;
  setQuote: (threadId: string, quote: ComposerQuote | null) => void;
  setQuoteFromMessage: (threadId: string, message: NativeMessage, senderName: string, partialText?: string) => void;
  rememberRecalledText: (messageId: string, text: string) => void;
  addPendingSend: (item: PendingSendItem) => void;
  resolvePendingSend: (threadId: string, localId: string) => void;
  failPendingSend: (threadId: string, localId: string, error: string) => void;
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
          previewText: partialText || message.body || "[消息]",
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
    })),

  resolvePendingSend: (threadId, localId) =>
    set((state) => ({
      pendingSends: {
        ...state.pendingSends,
        [threadId]: (state.pendingSends[threadId] ?? []).filter((item) => item.localId !== localId),
      },
    })),

  failPendingSend: (threadId, localId, error) =>
    set((state) => ({
      pendingSends: {
        ...state.pendingSends,
        [threadId]: (state.pendingSends[threadId] ?? []).map((item) => (item.localId === localId ? { ...item, status: "failed" as const, error } : item)),
      },
    })),
}));
