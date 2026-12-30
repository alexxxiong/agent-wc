import { create } from "zustand";
import type { ChatHistory, NativeMessage } from "@agent-wechat/shared";

export type ProTheme = "graphite" | "green";
export type ProColorMode = "system" | "light" | "dark";
export type ProNavTab = "chats" | "contacts" | "moments" | "official" | "favorites" | "me" | "settings";
export type ThreadFilter = "all" | "direct" | "group" | "official";
export type SidebarFolderView = "minimized" | "subscription" | "service" | null;
export type ContactsSubTab = "all" | "requests" | "labels";
export type MomentsSubView =
  | { kind: "feed" }
  | { kind: "notices" }
  | { kind: "album"; username: string; displayName?: string }
  | { kind: "post"; postId: string };
export type FavoritesSubView = { kind: "list" } | { kind: "new" } | { kind: "detail"; favoriteId: number };

export type LightboxImageItem = {
  id: string;
  title: string;
  senderName: string;
  timestamp: string;
  thumbSrc: string;
  fullSrc: string;
  downloadName: string;
  messageId?: string;
  assetId?: string;
};

export type LightboxState = {
  items: LightboxImageItem[];
  index: number;
};

export type ForwardDrawerState = {
  message: NativeMessage;
  history: ChatHistory;
};

export type ArticleModalState = {
  source: { kind: "message"; messageId: string; item?: number } | { kind: "favorite"; favoriteId: number } | { kind: "moment"; momentId: string };
  title?: string;
};

const PREFS_KEY = "agent-wechat-pro:prefs:v1";

type StoredPrefs = {
  theme?: ProTheme;
  mode?: ProColorMode;
  fontSize?: number;
  sidebarWidth?: number;
};

function readInitialPrefs(): Required<StoredPrefs> {
  let stored: StoredPrefs = {};
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) stored = JSON.parse(raw) as StoredPrefs;
  } catch {
    // Ignore storage access failures.
  }
  const params = new URLSearchParams(window.location.search);
  const paramTheme = params.get("theme");
  const paramMode = params.get("mode");

  // Default theme is strictly macOS Graphite ("graphite") per owner decision.
  const theme: ProTheme =
    paramTheme === "green" || paramTheme === "graphite" ? paramTheme : stored.theme === "green" || stored.theme === "graphite" ? stored.theme : "graphite";

  const mode: ProColorMode =
    paramMode === "light" || paramMode === "dark" || paramMode === "system"
      ? paramMode
      : stored.mode === "light" || stored.mode === "dark" || stored.mode === "system"
        ? stored.mode
        : "system";

  const fontSize = typeof stored.fontSize === "number" && stored.fontSize >= 12 && stored.fontSize <= 18 ? stored.fontSize : 14;
  const sidebarWidth = typeof stored.sidebarWidth === "number" && stored.sidebarWidth >= 240 && stored.sidebarWidth <= 380 ? stored.sidebarWidth : 272;

  return { theme, mode, fontSize, sidebarWidth };
}

function persistPrefs(patch: StoredPrefs): void {
  try {
    const prev = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") as StoredPrefs;
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...prev, ...patch }));
  } catch {
    // Ignore storage errors.
  }
}

export function resolveEffectiveMode(mode: ProColorMode): "light" | "dark" {
  if (mode === "light" || mode === "dark") return mode;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function applyDocumentAppearance(theme: ProTheme, mode: ProColorMode, fontSize: number): void {
  const effective = resolveEffectiveMode(mode);
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.setAttribute("data-mode", effective);
  root.style.setProperty("--msg-font-size", `${fontSize}px`);
}

type UiState = {
  theme: ProTheme;
  mode: ProColorMode;
  fontSize: number;
  sidebarWidth: number;
  activeNav: ProNavTab;
  contactsSubTab: ContactsSubTab;
  momentsSubView: MomentsSubView;
  favoritesSubView: FavoritesSubView;
  selectedOfficialAccountId: string | null;
  threadFilter: ThreadFilter;
  searchQuery: string;
  activeThreadId: string | null;
  activeThreadSelectionSource: "user" | "automatic";
  activeThreadSelectionSeq: number;
  highlightMessageId: string | null;
  flashThreadId: string | null;
  showMinimized: boolean;
  sidebarFolder: SidebarFolderView;
  infoDrawerOpen: boolean;
  threadSearchOpen: boolean;
  threadSearchQuery: string;
  multiSelectMode: boolean;
  selectedMessageIds: string[];

  // Modals & Drawers
  lightbox: LightboxState | null;
  forwardDrawer: ForwardDrawerState | null;
  transferModal: NativeMessage | null;
  redPacketModal: NativeMessage | null;
  forwardDialogIds: string[] | null;
  omniSearchOpen: boolean;
  newChatModalOpen: boolean;
  stickersPanelOpen: boolean;
  groupQrRoomId: string | null;
  groupNoteModal: { threadId: string; joinMessageId?: string } | null;
  sendCardModalThreadId: string | null;
  sendLocationModalThreadId: string | null;
  sendShareModalThreadId: string | null;
  reminderModalMessage: NativeMessage | null;
  miniProgramModalAppId: string | null;
  articleModal: ArticleModalState | null;
  toast: string | null;

  setTheme: (theme: ProTheme) => void;
  setMode: (mode: ProColorMode) => void;
  setFontSize: (size: number) => void;
  setSidebarWidth: (width: number) => void;
  setActiveNav: (nav: ProNavTab) => void;
  setContactsSubTab: (tab: ContactsSubTab) => void;
  setMomentsSubView: (view: MomentsSubView) => void;
  setFavoritesSubView: (view: FavoritesSubView) => void;
  setSelectedOfficialAccountId: (id: string | null) => void;
  setThreadFilter: (filter: ThreadFilter) => void;
  setSearchQuery: (query: string) => void;
  setActiveThreadId: (threadId: string | null, highlightMessageId?: string | null, options?: { automatic?: boolean }) => void;
  flashThread: (threadId: string) => void;
  setShowMinimized: (show: boolean) => void;
  setSidebarFolder: (folder: SidebarFolderView) => void;
  toggleInfoDrawer: () => void;
  setInfoDrawerOpen: (open: boolean) => void;
  toggleThreadSearch: () => void;
  setThreadSearchQuery: (query: string) => void;
  enterMultiSelect: (initialMessageId?: string) => void;
  exitMultiSelect: () => void;
  toggleSelectMessage: (messageId: string) => void;
  openLightbox: (state: LightboxState) => void;
  closeLightbox: () => void;
  openForwardDrawer: (state: ForwardDrawerState) => void;
  closeForwardDrawer: () => void;
  openTransferModal: (message: NativeMessage) => void;
  closeTransferModal: () => void;
  openRedPacketModal: (message: NativeMessage) => void;
  closeRedPacketModal: () => void;
  openForwardDialog: (messageIds: string[]) => void;
  closeForwardDialog: () => void;
  setOmniSearchOpen: (open: boolean) => void;
  setNewChatModalOpen: (open: boolean) => void;
  setStickersPanelOpen: (open: boolean) => void;
  setGroupQrRoomId: (roomId: string | null) => void;
  setGroupNoteModal: (modal: { threadId: string; joinMessageId?: string } | null) => void;
  setSendCardModalThreadId: (threadId: string | null) => void;
  setSendLocationModalThreadId: (threadId: string | null) => void;
  setSendShareModalThreadId: (threadId: string | null) => void;
  setReminderModalMessage: (message: NativeMessage | null) => void;
  setMiniProgramModalAppId: (appId: string | null) => void;
  setArticleModal: (modal: ArticleModalState | null) => void;
  showToast: (text: string) => void;
};

const initial = readInitialPrefs();
applyDocumentAppearance(initial.theme, initial.mode, initial.fontSize);

let toastTimer: ReturnType<typeof setTimeout> | null = null;
let flashTimer: ReturnType<typeof setTimeout> | null = null;

export const useUiStore = create<UiState>((set, get) => ({
  theme: initial.theme,
  mode: initial.mode,
  fontSize: initial.fontSize,
  sidebarWidth: initial.sidebarWidth,
  activeNav: "chats",
  contactsSubTab: "all",
  momentsSubView: { kind: "feed" },
  favoritesSubView: { kind: "list" },
  selectedOfficialAccountId: null,
  threadFilter: "all",
  searchQuery: "",
  activeThreadId: null,
  activeThreadSelectionSource: "automatic",
  activeThreadSelectionSeq: 0,
  highlightMessageId: null,
  flashThreadId: null,
  showMinimized: false,
  sidebarFolder: null,
  infoDrawerOpen: false,
  threadSearchOpen: false,
  threadSearchQuery: "",
  multiSelectMode: false,
  selectedMessageIds: [],

  lightbox: null,
  forwardDrawer: null,
  transferModal: null,
  redPacketModal: null,
  forwardDialogIds: null,
  omniSearchOpen: false,
  newChatModalOpen: false,
  stickersPanelOpen: false,
  groupQrRoomId: null,
  groupNoteModal: null,
  sendCardModalThreadId: null,
  sendLocationModalThreadId: null,
  sendShareModalThreadId: null,
  reminderModalMessage: null,
  miniProgramModalAppId: null,
  articleModal: null,
  toast: null,

  setTheme: (theme) => {
    persistPrefs({ theme });
    applyDocumentAppearance(theme, get().mode, get().fontSize);
    set({ theme });
  },
  setMode: (mode) => {
    persistPrefs({ mode });
    applyDocumentAppearance(get().theme, mode, get().fontSize);
    set({ mode });
  },
  setFontSize: (fontSize) => {
    const clamped = Math.max(12, Math.min(18, Math.round(fontSize)));
    persistPrefs({ fontSize: clamped });
    applyDocumentAppearance(get().theme, get().mode, clamped);
    set({ fontSize: clamped });
  },
  setSidebarWidth: (width) => {
    const clamped = Math.max(240, Math.min(380, Math.round(width)));
    persistPrefs({ sidebarWidth: clamped });
    set({ sidebarWidth: clamped });
  },
  setActiveNav: (activeNav) => set({ activeNav }),
  setContactsSubTab: (contactsSubTab) => set({ contactsSubTab }),
  setMomentsSubView: (momentsSubView) => set({ momentsSubView }),
  setFavoritesSubView: (favoritesSubView) => set({ favoritesSubView }),
  setSelectedOfficialAccountId: (selectedOfficialAccountId) => set({ selectedOfficialAccountId }),
  setThreadFilter: (threadFilter) => set({ threadFilter }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setActiveThreadId: (activeThreadId, highlightMessageId = null, options) =>
    set((s) => ({
      activeThreadId,
      activeThreadSelectionSource: options?.automatic ? "automatic" : "user",
      activeThreadSelectionSeq: s.activeThreadSelectionSeq + 1,
      highlightMessageId,
      multiSelectMode: false,
      selectedMessageIds: [],
      threadSearchOpen: false,
      threadSearchQuery: "",
    })),
  flashThread: (threadId) => {
    if (flashTimer) clearTimeout(flashTimer);
    set({ flashThreadId: threadId });
    flashTimer = setTimeout(() => set({ flashThreadId: null }), 1050);
  },
  setShowMinimized: (showMinimized) => set({ showMinimized, sidebarFolder: showMinimized ? "minimized" : null }),
  setSidebarFolder: (sidebarFolder) => set({ sidebarFolder, showMinimized: sidebarFolder === "minimized" }),
  toggleInfoDrawer: () => set((s) => ({ infoDrawerOpen: !s.infoDrawerOpen })),
  setInfoDrawerOpen: (infoDrawerOpen) => set({ infoDrawerOpen }),
  toggleThreadSearch: () =>
    set((s) => ({
      threadSearchOpen: !s.threadSearchOpen,
      threadSearchQuery: s.threadSearchOpen ? "" : s.threadSearchQuery,
    })),
  setThreadSearchQuery: (threadSearchQuery) => set({ threadSearchQuery }),
  enterMultiSelect: (initialMessageId) =>
    set({
      multiSelectMode: true,
      selectedMessageIds: initialMessageId ? [initialMessageId] : [],
    }),
  exitMultiSelect: () => set({ multiSelectMode: false, selectedMessageIds: [] }),
  toggleSelectMessage: (messageId) =>
    set((s) => {
      const exists = s.selectedMessageIds.includes(messageId);
      return {
        selectedMessageIds: exists ? s.selectedMessageIds.filter((id) => id !== messageId) : [...s.selectedMessageIds, messageId],
      };
    }),
  openLightbox: (lightbox) => set({ lightbox }),
  closeLightbox: () => set({ lightbox: null }),
  openForwardDrawer: (forwardDrawer) => set({ forwardDrawer }),
  closeForwardDrawer: () => set({ forwardDrawer: null }),
  openTransferModal: (transferModal) => set({ transferModal }),
  closeTransferModal: () => set({ transferModal: null }),
  openRedPacketModal: (redPacketModal) => set({ redPacketModal }),
  closeRedPacketModal: () => set({ redPacketModal: null }),
  openForwardDialog: (forwardDialogIds) => set({ forwardDialogIds }),
  closeForwardDialog: () => set({ forwardDialogIds: null }),
  setOmniSearchOpen: (omniSearchOpen) => set({ omniSearchOpen }),
  setNewChatModalOpen: (newChatModalOpen) => set({ newChatModalOpen }),
  setStickersPanelOpen: (stickersPanelOpen) => set({ stickersPanelOpen }),
  setGroupQrRoomId: (groupQrRoomId) => set({ groupQrRoomId }),
  setGroupNoteModal: (groupNoteModal) => set({ groupNoteModal }),
  setSendCardModalThreadId: (sendCardModalThreadId) => set({ sendCardModalThreadId }),
  setSendLocationModalThreadId: (sendLocationModalThreadId) => set({ sendLocationModalThreadId }),
  setSendShareModalThreadId: (sendShareModalThreadId) => set({ sendShareModalThreadId }),
  setReminderModalMessage: (reminderModalMessage) => set({ reminderModalMessage }),
  setMiniProgramModalAppId: (miniProgramModalAppId) => set({ miniProgramModalAppId }),
  setArticleModal: (articleModal) => set({ articleModal }),
  showToast: (toast) => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toast });
    toastTimer = setTimeout(() => set({ toast: null }), 2600);
  },
}));
