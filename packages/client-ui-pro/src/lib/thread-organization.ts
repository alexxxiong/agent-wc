import {
  isClawBotChat,
  type NativeContact,
  type NativeGroup,
  type NativeGroupMember,
  type NativeThread,
  type NativeThreadAvatarMember,
} from "@agent-wechat/shared";
import { isGroupThread, isOfficialThread, threadBadgeCount } from "./format.ts";
import type { ThreadFilter } from "../store/ui-store.ts";

export type SidebarFolderKind = "minimized" | "subscription" | "service";

export type SidebarFolderEntry = {
  kind: "folder";
  folder: SidebarFolderKind;
  threads: NativeThread[];
  latest: NativeThread;
  latestTime: number;
  unreadChats: number;
  unreadMessages: number;
  unmutedUnreadMessages: number;
  dividerBefore?: boolean;
};

export type SidebarThreadEntry = {
  kind: "thread";
  thread: NativeThread;
  dividerBefore?: boolean;
};

export type SidebarListEntry = SidebarThreadEntry | SidebarFolderEntry;

const RAW_WECHAT_ID_RE = /^(wxid_[a-zA-Z0-9_-]+|gh_[a-zA-Z0-9_-]+|\d+@chatroom|.+@(chatroom|im\.chatroom|openim|kefu\.openim|weclaw|stranger))$/;

/** Returns true when a label is just an internal WeChat identifier rather than a human name. */
export function isRawWechatId(value: string | null | undefined): boolean {
  const trimmed = value?.trim();
  if (!trimmed) return false;
  return RAW_WECHAT_ID_RE.test(trimmed);
}

/** Whether a thread is a service account (`classification.businessKind === "service_account"`). */
export function isServiceAccountThread(thread: Pick<NativeThread, "id" | "classification">): boolean {
  return thread.classification?.businessKind === "service_account";
}

/**
 * Whether a thread is a subscription/official account (`official_account`, or a generic
 * business/`gh_` thread that is not explicitly classified as a service account).
 */
export function isSubscriptionAccountThread(thread: Pick<NativeThread, "id" | "classification">): boolean {
  if (thread.classification?.businessKind === "official_account") return true;
  if (isServiceAccountThread(thread)) return false;
  return isOfficialThread(thread as NativeThread);
}

/**
 * Mirrors upstream `threadFoldSupport` rules (`packages/client-ui/src/minimized-groups.ts`):
 * ordinary direct chats, WeCom (`@openim`) chats, and joined groups (`@chatroom`) support folding.
 * Excludes File Transfer, ClawBot, WeCom groups (`@im.chatroom`), system, customer-service, and business chats.
 */
export function canFoldThread(thread: Pick<NativeThread, "id" | "classification">): boolean {
  const id = thread.id;
  if (!id || id === "filehelper" || isClawBotChat(id)) return false;
  if (id.endsWith("@im.chatroom")) return false;
  const category = thread.classification?.category;
  if (category === "system" || category === "openim_customer_service" || category === "business") return false;
  if (id.startsWith("gh_")) return false;
  return true;
}

/** Epoch milliseconds for a thread's latest activity, supporting both ISO strings and numeric seconds. */
export function threadActivityTime(thread: Pick<NativeThread, "lastMessage">): number {
  const value = thread.lastMessage?.createdAt;
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function meaningfulName(candidate: string | null | undefined, id: string): string {
  const trimmed = candidate?.trim();
  if (!trimmed || trimmed === id) return "";
  return trimmed;
}

export type ThreadNameContext = {
  contactsById?: ReadonlyMap<string, NativeContact>;
  groupsById?: ReadonlyMap<string, NativeGroup>;
  groupMembersByRoomId?: ReadonlyMap<string, NativeGroupMember[]>;
  resolvedPeerNames?: ReadonlyMap<string, string>;
  ownUsername?: string | null;
};

/**
 * Resolves a human-friendly display name for a thread.
 * - `filehelper` -> `"文件传输助手"`
 * - `@weclaw` -> `"ClawBot"`
 * - Unnamed `@chatroom` groups -> synthesizes `"成员A、成员B、成员C"` from `groupMembers` / `avatarMembers`
 *   (excluding own account) or `"群聊 (…尾号)"` fallback, eliminating raw `xxx@chatroom` labels.
 */
export function resolveThreadDisplayName(thread: NativeThread, ctx: ThreadNameContext = {}): string {
  const id = thread.id;
  const contact = ctx.contactsById?.get(id);
  const group = ctx.groupsById?.get(id);

  if (isClawBotChat(id)) {
    return meaningfulName(contact?.remark, id) || meaningfulName(contact?.displayName, id) || meaningfulName(thread.displayName, id) || "ClawBot";
  }

  if (id === "filehelper") {
    const custom = meaningfulName(contact?.remark, id) || meaningfulName(contact?.displayName, id) || meaningfulName(thread.displayName, id);
    if (custom && custom.toLowerCase() !== "file transfer") return custom;
    return "文件传输助手";
  }

  if (!isGroupThread(thread)) {
    return (
      meaningfulName(contact?.remark, id) ||
      meaningfulName(contact?.displayName, id) ||
      meaningfulName(contact?.nickname, id) ||
      meaningfulName(thread.displayName, id) ||
      meaningfulName(ctx.resolvedPeerNames?.get(id), id) ||
      id
    );
  }

  // Named group: remark > group displayName > contact displayName > thread displayName.
  const savedName =
    meaningfulName(group?.remark, id) ||
    meaningfulName(group?.displayName, id) ||
    meaningfulName(contact?.remark, id) ||
    meaningfulName(contact?.displayName, id) ||
    meaningfulName(thread.displayName, id);
  if (savedName) return savedName;

  // Unnamed group: synthesize from loaded groupMembers first, then thread.avatarMembers.
  const names: string[] = [];
  const seen = new Set<string>();
  const pushMemberName = (memberId: string, candidate: string | null | undefined) => {
    if (!memberId || memberId === ctx.ownUsername || seen.has(memberId)) return;
    const memberContact = ctx.contactsById?.get(memberId);
    const resolved =
      meaningfulName(memberContact?.remark, memberId) ||
      meaningfulName(candidate, memberId) ||
      meaningfulName(memberContact?.displayName, memberId) ||
      meaningfulName(memberContact?.nickname, memberId) ||
      meaningfulName(ctx.resolvedPeerNames?.get(memberId), memberId);
    if (resolved && !isRawWechatId(resolved)) {
      seen.add(memberId);
      names.push(resolved);
    }
  };

  const loadedMembers = ctx.groupMembersByRoomId?.get(id);
  if (loadedMembers?.length) {
    for (const member of loadedMembers) {
      pushMemberName(member.username, member.roomDisplayName || member.displayName || member.nickname);
      if (names.length >= 3) break;
    }
  }
  if (names.length < 3 && thread.avatarMembers?.length) {
    for (const member of thread.avatarMembers) {
      pushMemberName(member.id, member.displayName);
      if (names.length >= 3) break;
    }
  }

  if (names.length > 0) {
    return names.join("、");
  }
  const suffix = id.endsWith("@chatroom") ? id.slice(0, -"@chatroom".length).slice(-4) : id.slice(-4);
  return `群聊 (…${suffix})`;
}

export type SenderNameContext = {
  direction?: string | null;
  activeAccountName?: string | null;
  contactsById?: ReadonlyMap<string, NativeContact>;
  threadsById?: ReadonlyMap<string, NativeThread>;
  groupMembersById?: ReadonlyMap<string, NativeGroupMember>;
  avatarMembersById?: ReadonlyMap<string, NativeThreadAvatarMember>;
  resolvedPeerNames?: ReadonlyMap<string, string>;
};

/**
 * Resolves a message or group member sender name using all available local sources:
 * friend remark > group room nickname > member displayName/nickname > contact displayName >
 * avatarMember displayName > on-demand lookup cache > thread displayName > fallback ID.
 */
export function resolveMessageSenderName(senderId: string | null | undefined, ctx: SenderNameContext = {}): string {
  if (ctx.direction === "outgoing") {
    return ctx.activeAccountName?.trim() || "我";
  }
  if (!senderId) return "未知";

  const contact = ctx.contactsById?.get(senderId);
  const member = ctx.groupMembersById?.get(senderId);
  const avatarMember = ctx.avatarMembersById?.get(senderId);
  const thread = ctx.threadsById?.get(senderId);

  return (
    meaningfulName(contact?.remark, senderId) ||
    meaningfulName(member?.roomDisplayName, senderId) ||
    meaningfulName(contact?.displayName, senderId) ||
    meaningfulName(member?.displayName, senderId) ||
    meaningfulName(member?.nickname, senderId) ||
    meaningfulName(contact?.nickname, senderId) ||
    meaningfulName(avatarMember?.displayName, senderId) ||
    meaningfulName(ctx.resolvedPeerNames?.get(senderId), senderId) ||
    meaningfulName(thread?.displayName, senderId) ||
    senderId
  );
}

/** Resolves a group thread's last-message sender label, replacing raw `wxid_` / empty names when known locally. */
export function resolveThreadPreviewSenderName(thread: NativeThread, ctx: ThreadNameContext = {}): string | null {
  const msg = thread.lastMessage;
  if (!msg) return null;
  const senderId = msg.senderId;
  const rawSenderName = msg.senderName?.trim() || "";
  if (rawSenderName && !isRawWechatId(rawSenderName) && rawSenderName !== senderId) {
    return rawSenderName;
  }
  if (!senderId) return rawSenderName || null;

  const memberList = ctx.groupMembersByRoomId?.get(thread.id);
  const member = memberList?.find((m) => m.username === senderId);
  const avatarMember = thread.avatarMembers?.find((m) => m.id === senderId);
  const contact = ctx.contactsById?.get(senderId);

  const resolved =
    meaningfulName(contact?.remark, senderId) ||
    meaningfulName(member?.roomDisplayName, senderId) ||
    meaningfulName(contact?.displayName, senderId) ||
    meaningfulName(member?.displayName, senderId) ||
    meaningfulName(member?.nickname, senderId) ||
    meaningfulName(avatarMember?.displayName, senderId) ||
    meaningfulName(ctx.resolvedPeerNames?.get(senderId), senderId) ||
    rawSenderName;

  return resolved || null;
}

function buildFolderEntry(folder: SidebarFolderKind, items: NativeThread[]): SidebarFolderEntry {
  const sorted = [...items].sort((a, b) => threadActivityTime(b) - threadActivityTime(a));
  const latest = sorted[0];
  const latestTime = threadActivityTime(latest);
  let unreadChats = 0;
  let unreadMessages = 0;
  let unmutedUnreadMessages = 0;

  for (const thread of sorted) {
    const badge = threadBadgeCount(thread);
    if (badge > 0) {
      unreadChats += 1;
      unreadMessages += badge;
      if (!thread.muted) {
        unmutedUnreadMessages += badge;
      }
    }
  }

  return {
    kind: "folder",
    folder,
    threads: sorted,
    latest,
    latestTime,
    unreadChats,
    unreadMessages,
    unmutedUnreadMessages,
  };
}

function markPinnedDivider(entries: SidebarListEntry[]): SidebarListEntry[] {
  let sawPinned = false;
  let marked = false;
  return entries.map((entry) => {
    const isPinned = entry.kind === "thread" && entry.thread.pinned === true;
    if (isPinned) {
      sawPinned = true;
      return entry;
    }
    if (sawPinned && !marked) {
      marked = true;
      return { ...entry, dividerBefore: true };
    }
    return entry;
  });
}

export type SidebarBuildResult = {
  entries: SidebarListEntry[];
  foldedThreads: NativeThread[];
  subscriptionThreads: NativeThread[];
  serviceThreads: NativeThread[];
  counts: {
    all: number;
    direct: number;
    group: number;
    official: number;
  };
};

/**
 * Organizes threads for the chat sidebar:
 * - Every `folded === true` thread (group, direct, or WeCom) is collected into the `"minimized"` folder.
 * - In the `"all"` main view (without an active search query):
 *   - All `pinned === true` threads (including pinned official/service accounts) stay pinned at the top.
 *   - Unpinned, unfolded subscription accounts (`official_account`) collapse into the `"subscription"` folder row.
 *   - Unpinned, unfolded service accounts (`service_account`) collapse into the `"service"` folder row.
 *   - The `"minimized"`, `"subscription"`, and `"service"` folder rows sort chronologically alongside
 *     ordinary unpinned chats, always below pinned threads.
 * - Search queries penetrate all folders so hidden/folded/collapsed chats remain immediately findable.
 */
export function buildSidebarEntries(
  threads: readonly NativeThread[],
  options: {
    threadFilter: ThreadFilter;
    folderView: SidebarFolderKind | null;
    searchQuery: string;
    nameContext?: ThreadNameContext;
  },
): SidebarBuildResult {
  const { threadFilter, folderView, searchQuery, nameContext } = options;

  const folded: NativeThread[] = [];
  const active: NativeThread[] = [];
  const unpinnedSubscription: NativeThread[] = [];
  const unpinnedService: NativeThread[] = [];

  let directCount = 0;
  let groupCount = 0;
  let officialCount = 0;

  for (const thread of threads) {
    if (thread.folded === true) {
      folded.push(thread);
      continue;
    }
    active.push(thread);
    if (isOfficialThread(thread)) {
      officialCount += 1;
      if (thread.pinned !== true) {
        if (isServiceAccountThread(thread)) unpinnedService.push(thread);
        else unpinnedSubscription.push(thread);
      }
    } else if (isGroupThread(thread)) {
      groupCount += 1;
    } else {
      directCount += 1;
    }
  }

  const counts = {
    all: active.length,
    direct: directCount,
    group: groupCount,
    official: officialCount,
  };

  const q = searchQuery.trim().toLowerCase();
  const matchesQuery = (thread: NativeThread): boolean => {
    if (!q) return true;
    const resolvedTitle = resolveThreadDisplayName(thread, nameContext);
    const hay = `${resolvedTitle} ${thread.displayName ?? ""} ${thread.id} ${thread.lastMessage?.text ?? ""}`.toLowerCase();
    return hay.includes(q);
  };

  // Sub-folder views: minimized / subscription / service
  if (folderView !== null) {
    const source = folderView === "minimized" ? folded : folderView === "subscription" ? unpinnedSubscription : unpinnedService;
    const list = [...source]
      .filter(matchesQuery)
      .sort((a, b) => {
        const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
        if (pinDiff !== 0) return pinDiff;
        return threadActivityTime(b) - threadActivityTime(a);
      })
      .map<SidebarThreadEntry>((thread) => ({ kind: "thread", thread }));
    return {
      entries: markPinnedDivider(list),
      foldedThreads: folded,
      subscriptionThreads: unpinnedSubscription,
      serviceThreads: unpinnedService,
      counts,
    };
  }

  // Active search penetrates all folders so folded & official chats are searchable from the main search bar.
  if (q) {
    const source =
      threadFilter === "all"
        ? threads
        : active.filter((thread) => {
            if (threadFilter === "direct") return !isGroupThread(thread) && !isOfficialThread(thread);
            if (threadFilter === "group") return isGroupThread(thread);
            return isOfficialThread(thread);
          });
    const list = source.filter(matchesQuery).map<SidebarThreadEntry>((thread) => ({ kind: "thread", thread }));
    return {
      entries: markPinnedDivider(list),
      foldedThreads: folded,
      subscriptionThreads: unpinnedSubscription,
      serviceThreads: unpinnedService,
      counts,
    };
  }

  // Non-"all" explicit filter tabs show flat lists for that category.
  if (threadFilter !== "all") {
    const filtered = active.filter((thread) => {
      if (threadFilter === "direct") return !isGroupThread(thread) && !isOfficialThread(thread);
      if (threadFilter === "group") return isGroupThread(thread);
      return isOfficialThread(thread);
    });
    return {
      entries: markPinnedDivider(filtered.map<SidebarThreadEntry>((thread) => ({ kind: "thread", thread }))),
      foldedThreads: folded,
      subscriptionThreads: unpinnedSubscription,
      serviceThreads: unpinnedService,
      counts,
    };
  }

  // Main "all" view: pinned threads on top, then ordinary threads + synthetic folder rows sorted by latest time.
  const pinnedEntries: SidebarThreadEntry[] = [];
  const regularEntries: Array<{ entry: SidebarListEntry; time: number; order: number }> = [];
  let orderIndex = 0;

  for (const thread of active) {
    if (thread.pinned === true) {
      pinnedEntries.push({ kind: "thread", thread });
      continue;
    }
    if (isOfficialThread(thread)) {
      // Collapsed into subscription / service folder rows below.
      continue;
    }
    regularEntries.push({
      entry: { kind: "thread", thread },
      time: threadActivityTime(thread),
      order: orderIndex++,
    });
  }

  const pushFolder = (folder: SidebarFolderKind, items: NativeThread[]) => {
    if (!items.length) return;
    const entry = buildFolderEntry(folder, items);
    regularEntries.push({ entry, time: entry.latestTime, order: orderIndex++ });
  };

  pushFolder("subscription", unpinnedSubscription);
  pushFolder("service", unpinnedService);
  pushFolder("minimized", folded);

  regularEntries.sort((a, b) => {
    if (b.time !== a.time) return b.time - a.time;
    return a.order - b.order;
  });

  const combined: SidebarListEntry[] = [...pinnedEntries, ...regularEntries.map((item) => item.entry)];
  return {
    entries: markPinnedDivider(combined),
    foldedThreads: folded,
    subscriptionThreads: unpinnedSubscription,
    serviceThreads: unpinnedService,
    counts,
  };
}
