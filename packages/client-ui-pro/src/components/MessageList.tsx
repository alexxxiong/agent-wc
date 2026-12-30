import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, Bell, CheckSquare, Copy, Download, Forward, Hand, Languages, Loader2, Pin, Quote, RotateCcw, Star, X } from "lucide-react";
import {
  isFavoritableMessage,
  isNativeTombstone,
  WECHAT_MESSAGE_TYPE,
  type NativeGroupMember,
  type NativeMessage,
  type NativePage,
  type NativeThread,
} from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { formatMessageTimestamp, isGroupThread, isSameDayMinuteGap } from "../lib/format.ts";
import { buildMessageImagePath, resolveDirectMediaUrl } from "../lib/media-url.ts";
import { usePerfRender } from "../lib/perf-monitor.ts";
import { isRawWechatId, resolveMessageSenderName } from "../lib/thread-organization.ts";
import { useMessagesInfiniteQuery } from "../hooks/use-wechat-queries.ts";
import { useComposerStore } from "../store/composer-store.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore } from "../store/ui-store.ts";
import { MessageBubble } from "./MessageBubble.tsx";
import { PendingSendsList } from "./PendingSendsList.tsx";

const STICKY_BOTTOM_THRESHOLD_PX = 120;
const EMPTY_GROUP_MEMBERS: NativeGroupMember[] = [];
const attemptedSenderLookups = new Set<string>();

type MsgMenuState = {
  x: number;
  y: number;
  message: NativeMessage;
  selectedText?: string;
};

type MessagePagesData = {
  pages: NativePage<NativeMessage>[];
  pageParams: unknown[];
};

export const MessageList = memo(function MessageList({
  thread,
  groupMembers = EMPTY_GROUP_MEMBERS,
}: {
  thread: NativeThread;
  groupMembers?: NativeGroupMember[];
}) {
  usePerfRender("MessageList");
  const { connection, activeAccountId, activeAccount } = useConnection();
  const queryClient = useQueryClient();

  const threadSearchQuery = useUiStore((s) => s.threadSearchQuery);
  const multiSelectMode = useUiStore((s) => s.multiSelectMode);
  const selectedMessageIds = useUiStore((s) => s.selectedMessageIds);
  const enterMultiSelect = useUiStore((s) => s.enterMultiSelect);
  const exitMultiSelect = useUiStore((s) => s.exitMultiSelect);
  const toggleSelectMessage = useUiStore((s) => s.toggleSelectMessage);
  const openLightbox = useUiStore((s) => s.openLightbox);
  const openForwardDialog = useUiStore((s) => s.openForwardDialog);
  const setReminderModalMessage = useUiStore((s) => s.setReminderModalMessage);
  const showToast = useUiStore((s) => s.showToast);

  const contactsById = useEntityStore((s) => s.contactsById);
  const threadsById = useEntityStore((s) => s.threadsById);
  const resolvedPeerNames = useEntityStore((s) => s.resolvedPeerNames);

  const groupMembersById = useMemo(() => {
    const map = new Map<string, NativeGroupMember>();
    for (const member of groupMembers) {
      map.set(member.username, member);
    }
    return map;
  }, [groupMembers]);

  const avatarMembersById = useMemo(() => {
    const map = new Map<string, NonNullable<NativeThread["avatarMembers"]>[number]>();
    for (const member of thread.avatarMembers ?? []) {
      map.set(member.id, member);
    }
    return map;
  }, [thread.avatarMembers]);

  // Only subscribes to pendingSends & sendScrollSeq for this thread (never drafts!), so typing causes ZERO commits here!
  const pendingSends = useComposerStore((s) => s.pendingSends[thread.id]);
  const sendScrollSeq = useComposerStore((s) => s.sendScrollSeqByThread[thread.id] ?? 0);
  const resolvePendingSend = useComposerStore((s) => s.resolvePendingSend);

  const { data, isLoading, hasNextPage, isFetchingNextPage, fetchNextPage } = useMessagesInfiniteQuery(thread.id);

  // Flatten pages (daemon returns newest-first per page) into canonical chronological oldest->newest order, deduped by id.
  // Iterate from oldest page/item to newest so same-second messages keep SQLite canonical localId order
  // instead of scrambling opaque base64 message IDs with lexicographic string sort.
  const messages = useMemo(() => {
    if (!data?.pages.length) return [];
    const seen = new Set<string>();
    const all: NativeMessage[] = [];
    for (let p = data.pages.length - 1; p >= 0; p -= 1) {
      const items = data.pages[p].items;
      for (let i = items.length - 1; i >= 0; i -= 1) {
        const msg = items[i];
        if (isNativeTombstone(msg)) continue;
        if (!seen.has(msg.id)) {
          seen.add(msg.id);
          all.push(msg);
        }
      }
    }
    all.sort((a, b) => {
      const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
      const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
      return ta - tb;
    });
    const q = threadSearchQuery.trim().toLowerCase();
    if (!q) return all;
    return all.filter((m) => (m.body ?? "").toLowerCase().includes(q));
  }, [data, threadSearchQuery]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stickyBottomRef = useRef(true);
  const pinLockUntilRef = useRef(0);
  const followUpRafRef = useRef<number | null>(null);
  const lastScrollTopRef = useRef(0);
  const initializedThreadRef = useRef<string | null>(null);
  const prevPage0IdsRef = useRef<Set<string>>(new Set());
  const prevSendScrollSeqRef = useRef<number>(sendScrollSeq);
  const messagesLengthRef = useRef(messages.length);
  messagesLengthRef.current = messages.length;

  const [unreadIncomingCount, setUnreadIncomingCount] = useState(0);
  const [menu, setMenu] = useState<MsgMenuState | null>(null);

  const virtualizer = useVirtualizer({
    count: messages.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 68,
    overscan: 6,
    getItemKey: (index) => messages[index]?.id ?? index,
  });

  const totalSize = virtualizer.getTotalSize();

  const cancelFollowUpRaf = useCallback(() => {
    if (followUpRafRef.current !== null) {
      cancelAnimationFrame(followUpRafRef.current);
      followUpRafRef.current = null;
    }
  }, []);

  const scrollToBottomImmediate = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const count = messagesLengthRef.current;
    if (count > 0) {
      virtualizer.scrollToIndex(count - 1, { align: "end" });
    }
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
    cancelFollowUpRaf();
    followUpRafRef.current = requestAnimationFrame(() => {
      followUpRafRef.current = null;
      const cur = scrollRef.current;
      if (cur && (stickyBottomRef.current || performance.now() < pinLockUntilRef.current)) {
        if (messagesLengthRef.current > 0) {
          virtualizer.scrollToIndex(messagesLengthRef.current - 1, { align: "end" });
        }
        cur.scrollTop = cur.scrollHeight;
        lastScrollTopRef.current = cur.scrollTop;
      }
    });
  }, [cancelFollowUpRaf, virtualizer]);

  const pinBottomForWindow = useCallback(
    (durationMs: number) => {
      stickyBottomRef.current = true;
      pinLockUntilRef.current = Math.max(pinLockUntilRef.current, performance.now() + durationMs);
      setUnreadIncomingCount(0);
      scrollToBottomImmediate();
    },
    [scrollToBottomImmediate],
  );

  useEffect(() => {
    return () => {
      cancelFollowUpRaf();
    };
  }, [cancelFollowUpRaf]);

  // Reconcile optimistic pending sends whenever canonical messages arrive (via refetch or SSE).
  useEffect(() => {
    if (!messages.length || !pendingSends?.length) return;
    useComposerStore.getState().reconcilePendingSends(thread.id, messages);
  }, [messages, pendingSends?.length, thread.id]);

  const hasPending = Boolean(pendingSends && pendingSends.length > 0);
  const hasContent = messages.length > 0 || hasPending;

  // Keep pinned to bottom whenever dynamic row height measurement (`measureElement`), images,
  // or optimistic pending bubbles expand content height while sticky/pin-locked.
  useEffect(() => {
    const contentEl = contentRef.current;
    if (!contentEl || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (stickyBottomRef.current || performance.now() < pinLockUntilRef.current) {
        scrollToBottomImmediate();
      }
    });
    observer.observe(contentEl);
    return () => observer.disconnect();
  }, [hasContent, scrollToBottomImmediate, thread.id]);

  // Synchronous layout snap when virtualizer totalSize grows during sticky/pin window.
  useLayoutEffect(() => {
    if (stickyBottomRef.current || performance.now() < pinLockUntilRef.current) {
      scrollToBottomImmediate();
    }
  }, [totalSize, pendingSends?.length, scrollToBottomImmediate]);

  // Own send: UNCONDITIONALLY force scroll to bottom in the SAME frame (<16ms), even if reading history!
  useLayoutEffect(() => {
    if (sendScrollSeq !== prevSendScrollSeqRef.current) {
      prevSendScrollSeqRef.current = sendScrollSeq;
      if (sendScrollSeq > 0) {
        pinBottomForWindow(1200);
      }
    }
  }, [sendScrollSeq, pinBottomForWindow]);

  // Thread switch initial pin + live incoming/outgoing detection via page 0 delta.
  // Tracking page 0 avoids false triggers when `fetchNextPage()` appends older history pages
  // and handles clock skew between local wall-clock sends and server inbound timestamps.
  const page0Items = data?.pages[0]?.items;
  useLayoutEffect(() => {
    const isNewThread = initializedThreadRef.current !== thread.id;
    const currentPage0 = (page0Items ?? []).filter((m): m is NativeMessage => !isNativeTombstone(m));

    if (isNewThread) {
      prevSendScrollSeqRef.current = sendScrollSeq;
      setUnreadIncomingCount(0);
      prevPage0IdsRef.current = new Set(currentPage0.map((m) => m.id));
      if (messages.length > 0 || (pendingSends && pendingSends.length > 0)) {
        initializedThreadRef.current = thread.id;
        pinBottomForWindow(900);
      }
      return;
    }

    if (currentPage0.length === 0) return;

    const prevIds = prevPage0IdsRef.current;
    const newlyArrived = currentPage0.filter((m) => !prevIds.has(m.id));
    prevPage0IdsRef.current = new Set(currentPage0.map((m) => m.id));

    if (newlyArrived.length > 0) {
      const hasOutgoing = newlyArrived.some((m) => m.direction === "outgoing");
      const incomingCount = newlyArrived.filter((m) => m.direction !== "outgoing").length;
      if (hasOutgoing) {
        pinBottomForWindow(800);
      } else if (stickyBottomRef.current) {
        pinBottomForWindow(600);
      } else if (incomingCount > 0) {
        setUnreadIncomingCount((prev) => prev + incomingCount);
      }
    }
  }, [messages.length, page0Items, pendingSends, pinBottomForWindow, sendScrollSeq, thread.id]);

  const handleWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (e.deltaY < 0) {
        pinLockUntilRef.current = 0;
        cancelFollowUpRaf();
      }
    },
    [cancelFollowUpRaf],
  );

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const prevTop = lastScrollTopRef.current;
    const top = el.scrollTop;
    const distanceFromBottom = el.scrollHeight - top - el.clientHeight;
    lastScrollTopRef.current = top;

    // Release pin lock immediately when the user/script scrolls upward away from bottom.
    if (top < prevTop - 16 && distanceFromBottom > STICKY_BOTTOM_THRESHOLD_PX) {
      pinLockUntilRef.current = 0;
      cancelFollowUpRaf();
      stickyBottomRef.current = false;
      return;
    }

    if (performance.now() < pinLockUntilRef.current) {
      stickyBottomRef.current = true;
      return;
    }

    const nearBottom = distanceFromBottom <= STICKY_BOTTOM_THRESHOLD_PX;
    stickyBottomRef.current = nearBottom;
    if (nearBottom) {
      setUnreadIncomingCount(0);
    }

    if (top < 120 && hasNextPage && !isFetchingNextPage) {
      void fetchNextPage();
    }
  }, [cancelFollowUpRaf, fetchNextPage, hasNextPage, isFetchingNextPage]);

  const resolveSender = useCallback(
    (msg: NativeMessage) =>
      resolveMessageSenderName(msg.senderId, {
        direction: msg.direction,
        activeAccountName: activeAccount?.displayName,
        contactsById,
        threadsById,
        groupMembersById,
        avatarMembersById,
        resolvedPeerNames,
      }),
    [activeAccount?.displayName, avatarMembersById, contactsById, groupMembersById, resolvedPeerNames, threadsById],
  );

  // Hydrate unresolved raw wxid_/@openim group message senders on demand (bounded & deduplicated).
  useEffect(() => {
    if (!connection || !activeAccountId || !isGroupThread(thread) || messages.length === 0) return;
    const missing: string[] = [];
    for (let i = messages.length - 1; i >= 0 && missing.length < 10; i -= 1) {
      const msg = messages[i];
      if (msg.direction === "outgoing" || !msg.senderId) continue;
      const senderId = msg.senderId;
      const lookupKey = `${activeAccountId}:${senderId}`;
      if (attemptedSenderLookups.has(lookupKey)) continue;
      const resolved = resolveMessageSenderName(senderId, {
        direction: msg.direction,
        contactsById,
        threadsById,
        groupMembersById,
        avatarMembersById,
        resolvedPeerNames,
      });
      if (resolved === senderId && isRawWechatId(senderId)) {
        attemptedSenderLookups.add(lookupKey);
        missing.push(senderId);
      }
    }
    if (missing.length === 0) return;
    let cancelled = false;
    void connection.client
      .lookupContacts(activeAccountId, missing)
      .then((res) => {
        if (cancelled) return;
        const entries: Array<[string, string]> = [];
        for (const item of res.items ?? []) {
          const name = item.displayName;
          if (item.username && name && name !== item.username) {
            entries.push([item.username, name]);
          }
        }
        if (entries.length > 0) {
          useEntityStore.getState().mergeResolvedPeerNames(entries, activeAccountId);
        }
      })
      .catch(() => {
        // Best-effort lookup; keep fallback ID silently on failure.
      });
    return () => {
      cancelled = true;
    };
  }, [activeAccountId, avatarMembersById, connection, contactsById, groupMembersById, messages, resolvedPeerNames, thread, threadsById]);

  const handleContextMenu = useCallback((e: React.MouseEvent, message: NativeMessage) => {
    e.preventDefault();
    const sel = window.getSelection()?.toString().trim();
    setMenu({
      x: Math.min(e.clientX, window.innerWidth - 190),
      y: Math.min(e.clientY, window.innerHeight - 270),
      message,
      selectedText: sel && message.body?.includes(sel) && sel.length < message.body.length ? sel : undefined,
    });
  }, []);

  const handleOpenImageLightbox = useCallback(
    (target: NativeMessage, thumb: string, full: string) => {
      const imageMessages = messages.filter((m) => m.type === WECHAT_MESSAGE_TYPE.IMAGE && !m.recall);
      const items = imageMessages.map((m) => {
        const directThumb = connection ? resolveDirectMediaUrl(connection.mediaContext, buildMessageImagePath(m.accountId, m.id, "thumbnail")) : null;
        const directFull = connection ? resolveDirectMediaUrl(connection.mediaContext, buildMessageImagePath(m.accountId, m.id, "original")) : null;
        return {
          id: m.id,
          title: m.body || "图片",
          senderName: resolveSender(m),
          timestamp: formatMessageTimestamp(m.createdAt),
          thumbSrc: m.id === target.id ? thumb : (directThumb ?? thumb),
          fullSrc: m.id === target.id ? full : (directFull ?? full),
          downloadName: `image-${m.id}.jpg`,
          messageId: m.id,
        };
      });
      const index = Math.max(
        0,
        items.findIndex((item) => item.id === target.id),
      );
      openLightbox({
        items: items.length
          ? items
          : [
              {
                id: target.id,
                title: target.body || "图片",
                senderName: resolveSender(target),
                timestamp: formatMessageTimestamp(target.createdAt),
                thumbSrc: thumb,
                fullSrc: full,
                downloadName: `image-${target.id}.jpg`,
                messageId: target.id,
              },
            ],
        index,
      });
    },
    [connection, messages, openLightbox, resolveSender],
  );

  const patchSingleMessage = useCallback(
    (updated: NativeMessage) => {
      if (!activeAccountId) return;
      queryClient.setQueryData<MessagePagesData>(["messages", activeAccountId, thread.id], (prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          pages: prev.pages.map((page) => ({
            ...page,
            items: page.items.map((item) => (item.id === updated.id ? updated : item)),
          })),
        };
      });
    },
    [activeAccountId, queryClient, thread.id],
  );

  const handleCopy = (msg: NativeMessage, selectedText?: string) => {
    setMenu(null);
    const text = selectedText || msg.body || "";
    if (!text) return;
    void navigator.clipboard?.writeText(text);
    showToast("已复制到剪贴板");
  };

  const handleQuote = (msg: NativeMessage, selectedText?: string) => {
    setMenu(null);
    useComposerStore.getState().setQuoteFromMessage(thread.id, msg, resolveSender(msg), selectedText);
  };

  const handleFavorite = async (msg: NativeMessage) => {
    setMenu(null);
    if (!connection || !activeAccountId) return;
    try {
      await connection.client.addFavorite(activeAccountId, { messageId: msg.id });
      showToast("已加入收藏");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "收藏失败");
    }
  };

  const handleTranslate = async (msg: NativeMessage) => {
    setMenu(null);
    if (!connection || !activeAccountId) return;
    try {
      const translated = await connection.client.translateMessage(activeAccountId, msg.id, "zh_CN");
      patchSingleMessage({ ...msg, translation: translated });
      showToast("翻译完成");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "翻译失败");
    }
  };

  const handleClearTranslation = async (msg: NativeMessage) => {
    setMenu(null);
    if (!connection || !activeAccountId) return;
    try {
      await connection.client.clearMessageTranslation(activeAccountId, msg.id);
      patchSingleMessage({ ...msg, translation: undefined });
      showToast("已隐藏翻译");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "清除翻译失败");
    }
  };

  const handlePinGroupMessage = async (msg: NativeMessage) => {
    setMenu(null);
    if (!connection || !activeAccountId) return;
    try {
      await connection.client.pinGroupMessage(activeAccountId, thread.id, msg.id);
      void queryClient.invalidateQueries({ queryKey: ["group-pins", activeAccountId, thread.id] });
      showToast("已置顶到群顶部");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "置顶消息失败");
    }
  };

  const handlePatFromMenu = async (msg: NativeMessage) => {
    setMenu(null);
    if (!connection || !activeAccountId || !msg.senderId) return;
    try {
      await connection.client.sendPat(
        activeAccountId,
        { kind: "pat", threadId: thread.id, userId: msg.senderId, referenceMessageId: msg.id },
        `pat-${crypto.randomUUID()}`,
      );
      showToast(`已拍了拍 ${resolveSender(msg)}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "拍一拍失败");
    }
  };

  const handleBatchFavorite = async () => {
    if (!connection || !activeAccountId || !selectedMessageIds.length) return;
    const favTargets = messages.filter((m) => selectedMessageIds.includes(m.id) && isFavoritableMessage(m));
    if (!favTargets.length) {
      showToast("所选消息中没有可收藏的项目");
      return;
    }
    try {
      for (const m of favTargets) {
        await connection.client.addFavorite(activeAccountId, { messageId: m.id });
      }
      showToast(`已批量收藏 ${favTargets.length} 条消息`);
      exitMultiSelect();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "批量收藏失败");
    }
  };

  const handleRecall = async (msg: NativeMessage) => {
    setMenu(null);
    if (!connection || !activeAccountId || !msg.serverId) {
      showToast("该消息不支持撤回");
      return;
    }
    if (msg.type === WECHAT_MESSAGE_TYPE.TEXT && msg.body) {
      useComposerStore.getState().rememberRecalledText(msg.id, msg.body);
    }
    try {
      await connection.client.recallMessage(activeAccountId, msg.id, msg.serverId, `recall-${crypto.randomUUID()}`);
      patchSingleMessage({
        ...msg,
        body: "你撤回了一条消息",
        recall: { replacementText: "你撤回了一条消息", recalledAt: new Date().toISOString() } as NativeMessage["recall"],
      });
      showToast("已撤回消息（可点击「重新编辑」）");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "撤回失败");
    }
  };

  const handleBatchDownload = async () => {
    if (!connection || !activeAccountId || !selectedMessageIds.length) return;
    try {
      const preview = await connection.client.previewMessageDownload(activeAccountId, {
        messageIds: selectedMessageIds,
        sourceThreadId: thread.id,
      });
      await connection.client.createMessageDownload(activeAccountId, {
        messageIds: selectedMessageIds,
        sourceThreadId: thread.id,
      });
      showToast(`已创建批量下载任务（${preview.items.length} 项）`);
      exitMultiSelect();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "批量下载失败");
    }
  };

  const handleBatchRecall = async () => {
    if (!connection || !activeAccountId || !selectedMessageIds.length) return;
    const targets = messages
      .filter((m) => selectedMessageIds.includes(m.id) && m.direction === "outgoing" && m.serverId)
      .map((m) => ({ messageId: m.id, serverId: m.serverId! }));
    if (!targets.length) {
      showToast("所选消息中没有可撤回的本人消息");
      return;
    }
    try {
      await connection.client.recallMessages(activeAccountId, targets, `batch-recall-${crypto.randomUUID()}`);
      showToast(`已提交批量撤回（${targets.length} 条）`);
      exitMultiSelect();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "批量撤回失败");
    }
  };

  const isGroup = isGroupThread(thread);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-chat">
      <div
        ref={scrollRef}
        data-testid="message-list-scroll"
        onScroll={handleScroll}
        onWheel={handleWheel}
        className="min-h-0 flex-1 overflow-y-auto px-6 pt-2 pb-4"
      >
        {isFetchingNextPage && (
          <div className="flex justify-center py-2 text-[12px] text-ink-3">
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> 加载更早消息…
          </div>
        )}

        {isLoading && messages.length === 0 && !hasPending ? (
          <div className="flex h-full items-center justify-center text-[13px] text-ink-3">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载聊天记录…
          </div>
        ) : messages.length === 0 && !hasPending ? (
          <div className="flex h-full items-center justify-center text-[13px] text-ink-3">
            {threadSearchQuery ? "没有匹配该关键词的聊天记录" : "暂无聊天记录"}
          </div>
        ) : (
          <div ref={contentRef} className="w-full">
            {messages.length > 0 && (
              <div data-testid="virtual-message-container" style={{ height: totalSize, position: "relative", width: "100%" }}>
                {virtualizer.getVirtualItems().map((vItem) => {
                  const msg = messages[vItem.index];
                  const prev = vItem.index > 0 ? messages[vItem.index - 1] : null;
                  const showTime = isSameDayMinuteGap(prev?.createdAt, msg.createdAt);
                  return (
                    <div
                      key={vItem.key}
                      data-index={vItem.index}
                      ref={virtualizer.measureElement}
                      style={{
                        position: "absolute",
                        top: 0,
                        left: 0,
                        width: "100%",
                        transform: `translateY(${vItem.start}px)`,
                      }}
                    >
                      {showTime && msg.createdAt && (
                        <div className="tnum mt-4 mb-1 text-center text-[11px] text-ink-3">{formatMessageTimestamp(msg.createdAt)}</div>
                      )}
                      <MessageBubble
                        message={msg}
                        senderName={resolveSender(msg)}
                        showSenderName={isGroup}
                        isSelected={selectedMessageIds.includes(msg.id)}
                        multiSelectMode={multiSelectMode}
                        onToggleSelect={toggleSelectMessage}
                        onContextMenu={handleContextMenu}
                        onOpenImageLightbox={handleOpenImageLightbox}
                      />
                    </div>
                  );
                })}
              </div>
            )}

            {/* Optimistic pending sends rendered seamlessly at the bottom of the list */}
            {pendingSends && pendingSends.length > 0 && (
              <PendingSendsList
                accountId={activeAccountId}
                ownUsername={activeAccount?.username}
                ownDisplayName={activeAccount?.displayName}
                items={pendingSends}
                onDismiss={(localId) => resolvePendingSend(thread.id, localId)}
              />
            )}
          </div>
        )}
      </div>

      {/* Floating "有 N 条新消息 ↓" pill when scrolled up reading history */}
      {unreadIncomingCount > 0 && (
        <button
          type="button"
          data-testid="new-messages-pill"
          onClick={() => pinBottomForWindow(700)}
          className="pro-pop pro-shadow-pop absolute right-5 bottom-4 z-20 flex h-8 items-center gap-1.5 rounded-full border border-line bg-elev px-3.5 text-[12px] font-medium text-accent-ink hover:bg-soft"
        >
          <ArrowDown className="h-3.5 w-3.5" />
          <span className="tnum">有 {unreadIncomingCount} 条新消息</span>
        </button>
      )}

      {/* Multi-select floating action bar */}
      {multiSelectMode && (
        <div className="flex h-[56px] shrink-0 items-center justify-between border-t border-line bg-panel px-5">
          <span className="tnum text-[13px] font-medium text-ink">已选择 {selectedMessageIds.length} 条消息</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!selectedMessageIds.length}
              onClick={() => openForwardDialog(selectedMessageIds)}
              className="flex h-8 items-center gap-1.5 rounded-[7px] bg-soft px-3 text-[12px] font-medium text-ink hover:bg-side-hover disabled:opacity-40"
            >
              <Forward className="h-3.5 w-3.5" /> 转发 / 合并转发
            </button>
            <button
              type="button"
              disabled={!selectedMessageIds.length}
              onClick={() => void handleBatchFavorite()}
              className="flex h-8 items-center gap-1.5 rounded-[7px] bg-soft px-3 text-[12px] font-medium text-ink hover:bg-side-hover disabled:opacity-40"
            >
              <Star className="h-3.5 w-3.5" /> 批量收藏
            </button>
            <button
              type="button"
              disabled={!selectedMessageIds.length}
              onClick={() => void handleBatchDownload()}
              className="flex h-8 items-center gap-1.5 rounded-[7px] bg-soft px-3 text-[12px] font-medium text-ink hover:bg-side-hover disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" /> 批量下载
            </button>
            <button
              type="button"
              disabled={!selectedMessageIds.length}
              onClick={() => void handleBatchRecall()}
              className="flex h-8 items-center gap-1.5 rounded-[7px] bg-soft px-3 text-[12px] font-medium text-danger hover:bg-danger/10 disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" /> 批量撤回
            </button>
            <button
              type="button"
              onClick={exitMultiSelect}
              className="grid h-8 w-8 place-items-center rounded-[7px] text-ink-2 hover:bg-soft hover:text-ink"
              title="退出多选"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Message right-click context menu */}
      {menu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
          <div
            data-testid="message-context-menu"
            style={{ left: menu.x, top: menu.y }}
            className="pro-pop pro-shadow-pop fixed z-50 min-w-[172px] rounded-[11px] bg-elev p-1.5 text-[13px]"
          >
            {menu.message.body && (
              <button
                type="button"
                onClick={() => handleCopy(menu.message, menu.selectedText)}
                className="flex h-[30px] w-full items-center gap-2 rounded-[7px] px-2.5 hover:bg-soft"
              >
                <Copy className="h-3.5 w-3.5 text-ink-2" />
                {menu.selectedText ? "复制选中文本" : "复制"}
              </button>
            )}
            <button
              type="button"
              data-testid="ctx-quote"
              onClick={() => handleQuote(menu.message, menu.selectedText)}
              className="flex h-[30px] w-full items-center gap-2 rounded-[7px] px-2.5 hover:bg-soft"
            >
              <Quote className="h-3.5 w-3.5 text-ink-2" />
              {menu.selectedText ? "部分引用" : "引用"}
            </button>
            <button
              type="button"
              onClick={() => {
                const id = menu.message.id;
                setMenu(null);
                openForwardDialog([id]);
              }}
              className="flex h-[30px] w-full items-center gap-2 rounded-[7px] px-2.5 hover:bg-soft"
            >
              <Forward className="h-3.5 w-3.5 text-ink-2" /> 转发
            </button>
            {isFavoritableMessage(menu.message) && (
              <button
                type="button"
                onClick={() => void handleFavorite(menu.message)}
                className="flex h-[30px] w-full items-center gap-2 rounded-[7px] px-2.5 hover:bg-soft"
              >
                <Star className="h-3.5 w-3.5 text-ink-2" /> 收藏
              </button>
            )}
            {menu.message.type === WECHAT_MESSAGE_TYPE.TEXT && (
              <button
                type="button"
                onClick={() => void (menu.message.translation?.text ? handleClearTranslation(menu.message) : handleTranslate(menu.message))}
                className="flex h-[30px] w-full items-center gap-2 rounded-[7px] px-2.5 hover:bg-soft"
              >
                <Languages className="h-3.5 w-3.5 text-ink-2" /> {menu.message.translation?.text ? "隐藏翻译" : "翻译"}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const target = menu.message;
                setMenu(null);
                setReminderModalMessage(target);
              }}
              className="flex h-[30px] w-full items-center gap-2 rounded-[7px] px-2.5 hover:bg-soft"
            >
              <Bell className="h-3.5 w-3.5 text-ink-2" /> 提醒
            </button>
            {isGroup && (
              <button
                type="button"
                onClick={() => void handlePinGroupMessage(menu.message)}
                className="flex h-[30px] w-full items-center gap-2 rounded-[7px] px-2.5 hover:bg-soft"
              >
                <Pin className="h-3.5 w-3.5 text-ink-2" /> 群置顶消息
              </button>
            )}
            {menu.message.senderId && (
              <button
                type="button"
                onClick={() => void handlePatFromMenu(menu.message)}
                className="flex h-[30px] w-full items-center gap-2 rounded-[7px] px-2.5 hover:bg-soft"
              >
                <Hand className="h-3.5 w-3.5 text-ink-2" /> 拍一拍对方
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const id = menu.message.id;
                setMenu(null);
                enterMultiSelect(id);
              }}
              className="flex h-[30px] w-full items-center gap-2 rounded-[7px] px-2.5 hover:bg-soft"
            >
              <CheckSquare className="h-3.5 w-3.5 text-ink-2" /> 多选
            </button>
            {menu.message.direction === "outgoing" && menu.message.serverId && !menu.message.recall && (
              <>
                <div className="my-1 h-px bg-line" />
                <button
                  type="button"
                  data-testid="ctx-recall"
                  onClick={() => void handleRecall(menu.message)}
                  className="flex h-[30px] w-full items-center gap-2 rounded-[7px] px-2.5 text-danger hover:bg-danger/10"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> 撤回
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
});
