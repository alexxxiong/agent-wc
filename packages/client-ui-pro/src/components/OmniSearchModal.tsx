import { memo, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bookmark, Compass, CornerDownLeft, Globe, MessageCircle, Newspaper, Search, Users, X } from "lucide-react";
import { isNativeTombstone } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { formatEmojiString } from "../lib/emoji.ts";
import { formatThreadLastMessageText, localizePreviewText } from "../lib/format.ts";
import { resolveThreadDisplayName } from "../lib/thread-organization.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore } from "../store/ui-store.ts";

type OmniItem = {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  onSelect: () => void;
};

export const OmniSearchModal = memo(function OmniSearchModal() {
  const { connection, activeAccountId, activeAccount } = useConnection();
  const open = useUiStore((s) => s.omniSearchOpen);
  const setOpen = useUiStore((s) => s.setOmniSearchOpen);
  const setActiveNav = useUiStore((s) => s.setActiveNav);
  const setActiveThreadId = useUiStore((s) => s.setActiveThreadId);
  const setMomentsSubView = useUiStore((s) => s.setMomentsSubView);
  const setFavoritesSubView = useUiStore((s) => s.setFavoritesSubView);
  const setSelectedOfficialAccountId = useUiStore((s) => s.setSelectedOfficialAccountId);
  const setContactsSubTab = useUiStore((s) => s.setContactsSubTab);
  const showToast = useUiStore((s) => s.showToast);

  const threadsById = useEntityStore((s) => s.threadsById);
  const contactsById = useEntityStore((s) => s.contactsById);
  const groupsById = useEntityStore((s) => s.groupsById);
  const groupMembersByRoomId = useEntityStore((s) => s.groupMembersByRoomId);
  const resolvedPeerNames = useEntityStore((s) => s.resolvedPeerNames);

  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [remoteResult, setRemoteResult] = useState<string | null>(null);

  const trimmed = query.trim();

  const msgSearchQuery = useQuery({
    queryKey: ["omni-messages", activeAccountId, trimmed],
    enabled: Boolean(open && connection && activeAccountId && trimmed.length >= 1),
    staleTime: 10_000,
    queryFn: () => connection!.client.searchMessages(activeAccountId!, { query: trimmed, limit: 8 }),
  });

  const favSearchQuery = useQuery({
    queryKey: ["omni-favorites", activeAccountId, trimmed],
    enabled: Boolean(open && connection && activeAccountId && trimmed.length >= 1),
    staleTime: 10_000,
    queryFn: () => connection!.client.favorites(activeAccountId!, { search: trimmed, limit: 5 }),
  });

  const momentSearchQuery = useQuery({
    queryKey: ["omni-moments", activeAccountId, trimmed],
    enabled: Boolean(open && connection && activeAccountId && trimmed.length >= 1),
    staleTime: 10_000,
    queryFn: () => connection!.client.moments(activeAccountId!, { search: trimmed, limit: 5 }),
  });

  const oaSearchQuery = useQuery({
    queryKey: ["omni-oa", activeAccountId, trimmed],
    enabled: Boolean(open && connection && activeAccountId && trimmed.length >= 1),
    staleTime: 10_000,
    queryFn: () => connection!.client.officialAccountsFeed(activeAccountId!, { search: trimmed, limit: 5 }),
  });

  const results = useMemo<OmniItem[]>(() => {
    const out: OmniItem[] = [];
    const q = trimmed.toLowerCase();

    const nameCtx = {
      contactsById,
      groupsById,
      groupMembersByRoomId,
      resolvedPeerNames,
      ownUsername: activeAccount?.username ?? null,
    };

    // 1. Threads
    const matchingThreads = [...threadsById.values()]
      .filter((t) => {
        if (!q) return true;
        const resolvedTitle = resolveThreadDisplayName(t, nameCtx);
        return `${resolvedTitle} ${t.displayName ?? ""} ${t.id} ${t.lastMessage?.text ?? ""}`.toLowerCase().includes(q);
      })
      .slice(0, 5);
    for (const t of matchingThreads) {
      out.push({
        id: `thread:${t.id}`,
        group: "会话",
        title: formatEmojiString(resolveThreadDisplayName(t, nameCtx)),
        subtitle: t.lastMessage ? formatEmojiString(formatThreadLastMessageText(t.lastMessage)) || t.id : t.id,
        onSelect: () => {
          setActiveNav("chats");
          setActiveThreadId(t.id);
          setOpen(false);
        },
      });
    }

    // 2. Contacts & Groups
    if (q) {
      for (const c of contactsById.values()) {
        if (`${c.displayName ?? ""} ${c.nickname ?? ""} ${c.remark ?? ""} ${c.username}`.toLowerCase().includes(q)) {
          out.push({
            id: `contact:${c.id}`,
            group: "联系人",
            title: formatEmojiString(c.displayName || c.username),
            subtitle: c.alias || c.username,
            onSelect: () => {
              setActiveNav("chats");
              setActiveThreadId(c.id);
              setOpen(false);
            },
          });
          if (out.filter((x) => x.group === "联系人").length >= 4) break;
        }
      }
      for (const g of groupsById.values()) {
        if (`${g.displayName ?? ""} ${g.id}`.toLowerCase().includes(q)) {
          out.push({
            id: `group:${g.id}`,
            group: "群聊",
            title: formatEmojiString(g.displayName || g.id),
            subtitle: g.id,
            onSelect: () => {
              setActiveNav("chats");
              setActiveThreadId(g.id);
              setOpen(false);
            },
          });
          if (out.filter((x) => x.group === "群聊").length >= 4) break;
        }
      }

      // 3. Messages
      for (const msg of msgSearchQuery.data?.items ?? []) {
        if (isNativeTombstone(msg)) continue;
        const foundThread = threadsById.get(msg.threadId);
        const threadName = foundThread ? resolveThreadDisplayName(foundThread, nameCtx) : msg.threadId;
        out.push({
          id: `msg:${msg.id}`,
          group: "聊天记录",
          title: formatEmojiString(localizePreviewText(msg.body) || "[消息]"),
          subtitle: `来自 ${threadName}`,
          onSelect: () => {
            setActiveNav("chats");
            setActiveThreadId(msg.threadId, msg.id);
            setOpen(false);
          },
        });
      }

      // 4. Moments
      for (const post of momentSearchQuery.data?.items ?? []) {
        out.push({
          id: `moment:${post.id}`,
          group: "朋友圈",
          title: formatEmojiString(post.text || "[图文动态]"),
          subtitle: post.authorName || post.author,
          onSelect: () => {
            setMomentsSubView({ kind: "post", postId: post.id });
            setActiveNav("moments");
            setOpen(false);
          },
        });
      }

      // 5. Favorites
      for (const fav of favSearchQuery.data?.items ?? []) {
        out.push({
          id: `fav:${fav.id}`,
          group: "收藏",
          title: fav.title || fav.description || `收藏 #${fav.id}`,
          subtitle: fav.type,
          onSelect: () => {
            setFavoritesSubView({ kind: "detail", favoriteId: fav.id });
            setActiveNav("favorites");
            setOpen(false);
          },
        });
      }

      // 6. Official Accounts feed
      for (const push of oaSearchQuery.data?.items ?? []) {
        const art = push.articles[0];
        if (!art) continue;
        out.push({
          id: `oa:${push.messageId}`,
          group: "公众号",
          title: art.title || push.accountName,
          subtitle: push.accountName,
          onSelect: () => {
            setSelectedOfficialAccountId(push.accountId);
            setActiveNav("official");
            setOpen(false);
          },
        });
      }
    }

    return out;
  }, [
    activeAccount?.username,
    contactsById,
    favSearchQuery.data?.items,
    groupMembersByRoomId,
    groupsById,
    momentSearchQuery.data?.items,
    msgSearchQuery.data?.items,
    oaSearchQuery.data?.items,
    resolvedPeerNames,
    setActiveNav,
    setActiveThreadId,
    setFavoritesSubView,
    setMomentsSubView,
    setOpen,
    setSelectedOfficialAccountId,
    threadsById,
    trimmed,
  ]);

  useEffect(() => {
    setSelectedIdx(0);
    setRemoteResult(null);
  }, [trimmed, open]);

  if (!open) return null;

  const handleGlobalNetworkSearch = async (target: "contact" | "oa") => {
    if (!connection || !activeAccountId || !trimmed) return;
    try {
      if (target === "contact") {
        const res = await connection.client.searchContacts(activeAccountId, trimmed);
        setRemoteResult(res.displayName ? `搜到微信用户：${res.displayName}` : "未搜到对应微信号");
        if (res.displayName) {
          setContactsSubTab("requests");
        }
      } else {
        const res = await connection.client.searchOfficialAccounts(activeAccountId, trimmed);
        setRemoteResult(res.displayName ? `搜到公众号：${res.displayName}` : "未搜到对应公众号");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "全网搜索失败");
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIdx((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && results[selectedIdx]) {
      e.preventDefault();
      results[selectedIdx].onSelect();
    }
  };

  const iconForGroup = (group: string) => {
    if (group === "联系人" || group === "群聊") return Users;
    if (group === "朋友圈") return Compass;
    if (group === "收藏") return Bookmark;
    if (group === "公众号") return Newspaper;
    return MessageCircle;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-[11vh] px-4" onClick={() => setOpen(false)}>
      <div
        data-testid="omnisearch-modal"
        onClick={(e) => e.stopPropagation()}
        className="pro-pop pro-shadow-pop flex max-h-[68vh] w-full max-w-[600px] flex-col overflow-hidden rounded-[14px] bg-elev text-ink"
      >
        <div className="flex h-[52px] shrink-0 items-center gap-2.5 border-b border-line px-4">
          <Search className="h-4 w-4 text-ink-3" />
          <input
            autoFocus
            data-testid="omnisearch-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="⌘K 全局搜索会话、聊天记录、联系人、群聊、朋友圈、收藏、公众号…"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-ink placeholder:text-ink-3 outline-none"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} className="text-ink-3 hover:text-ink">
              <X className="h-4 w-4" />
            </button>
          )}
          <kbd className="rounded bg-soft px-1.5 py-0.5 text-[11px] text-ink-3">ESC</kbd>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {results.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-ink-3">
              {trimmed ? "本地无直接匹配结果，可尝试下方全网搜人/搜公众号" : "输入关键词开始全局检索"}
            </div>
          ) : (
            <div className="space-y-0.5">
              {results.map((item, idx) => {
                const Icon = iconForGroup(item.group);
                const active = idx === selectedIdx;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`omni-result-${idx}`}
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={item.onSelect}
                    className={`flex w-full items-center gap-3 rounded-[9px] px-3 py-2 text-left transition ${active ? "bg-side-sel" : "hover:bg-soft-2"}`}
                  >
                    <Icon className="h-4 w-4 shrink-0 text-ink-3" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-ink">{item.title}</div>
                      {item.subtitle && <div className="truncate text-[11px] text-ink-3">{item.subtitle}</div>}
                    </div>
                    <span className="rounded bg-soft px-1.5 py-0.5 text-[11px] text-ink-3">{item.group}</span>
                    {active && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-ink-3" />}
                  </button>
                );
              })}
            </div>
          )}

          {trimmed && (
            <div className="mt-2 border-t border-line pt-2">
              <div className="flex flex-wrap gap-2 px-1">
                <button
                  type="button"
                  onClick={() => void handleGlobalNetworkSearch("contact")}
                  className="flex h-7 items-center gap-1.5 rounded-[7px] bg-soft px-2.5 text-[12px] text-ink hover:bg-side-hover"
                >
                  <Globe className="h-3.5 w-3.5 text-accent-ink" /> 搜微信用户「{trimmed}」
                </button>
                <button
                  type="button"
                  onClick={() => void handleGlobalNetworkSearch("oa")}
                  className="flex h-7 items-center gap-1.5 rounded-[7px] bg-soft px-2.5 text-[12px] text-ink hover:bg-side-hover"
                >
                  <Newspaper className="h-3.5 w-3.5 text-accent-ink" /> 搜公众号「{trimmed}」
                </button>
              </div>
              {remoteResult && <div className="mt-2 px-2 text-[12px] text-accent-ink">{remoteResult}</div>}
            </div>
          )}
        </div>

        <div className="flex h-8 shrink-0 items-center justify-between border-t border-line bg-soft-2 px-4 text-[11px] text-ink-3">
          <span>↑↓ 选择 · Enter 跳转</span>
          <span className="tnum">共 {results.length} 条本地命中</span>
        </div>
      </div>
    </div>
  );
});
