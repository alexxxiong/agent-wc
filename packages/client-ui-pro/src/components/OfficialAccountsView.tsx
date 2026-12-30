import { memo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, ChevronDown, ExternalLink, Loader2, Menu, Newspaper, Plus, RefreshCw, Search, Star, UserMinus, X } from "lucide-react";
import type { OfficialAccountMenuItem } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { useUiStore } from "../store/ui-store.ts";
import { ProAvatar } from "./Avatar.tsx";

export const OfficialAccountsView = memo(function OfficialAccountsView() {
  const { connection, activeAccountId } = useConnection();
  const queryClient = useQueryClient();
  const selectedId = useUiStore((s) => s.selectedOfficialAccountId);
  const setSelectedId = useUiStore((s) => s.setSelectedOfficialAccountId);
  const showToast = useUiStore((s) => s.showToast);

  const [search, setSearch] = useState("");
  const [followSearch, setFollowSearch] = useState("");
  const [searchMatch, setSearchMatch] = useState<{ displayName: string; id?: string; targetRef?: string } | null>(null);
  const [selectedArticle, setSelectedArticle] = useState<{ messageId: string; item: number; title: string } | null>(null);
  const [openMenuIdx, setOpenMenuIdx] = useState<number | null>(null);
  const [noticesOpen, setNoticesOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const feedScrollRef = useRef<HTMLDivElement>(null);

  const listQuery = useQuery({
    queryKey: ["official-accounts", activeAccountId],
    enabled: Boolean(connection && activeAccountId),
    queryFn: () => connection!.client.officialAccounts(activeAccountId!, { limit: 200 }),
  });

  const detailQuery = useQuery({
    queryKey: ["official-account-detail", activeAccountId, selectedId],
    enabled: Boolean(connection && activeAccountId && selectedId),
    queryFn: () => connection!.client.officialAccount(activeAccountId!, selectedId!),
  });

  const feedQuery = useQuery({
    queryKey: ["official-accounts-feed", activeAccountId, selectedId, search],
    enabled: Boolean(connection && activeAccountId),
    queryFn: () =>
      connection!.client.officialAccountsFeed(activeAccountId!, {
        accountId: selectedId ?? undefined,
        search: search.trim() || undefined,
        limit: 80,
      }),
  });

  const menuQuery = useQuery({
    queryKey: ["official-account-menu", activeAccountId, selectedId],
    enabled: Boolean(connection && activeAccountId && selectedId),
    queryFn: () => connection!.client.officialAccountMenu(activeAccountId!, selectedId!),
  });

  const noticesQuery = useQuery({
    queryKey: ["official-account-notices", activeAccountId, selectedId],
    enabled: Boolean(connection && activeAccountId && selectedId && noticesOpen),
    queryFn: () => connection!.client.officialAccountNotices(activeAccountId!, selectedId!),
  });

  const articleQuery = useQuery({
    queryKey: ["oa-article-reader", activeAccountId, selectedArticle?.messageId, selectedArticle?.item],
    enabled: Boolean(connection && activeAccountId && selectedArticle),
    queryFn: () => connection!.client.messageArticle(activeAccountId!, selectedArticle!.messageId, { item: selectedArticle!.item }),
  });

  const accounts = listQuery.data?.items ?? [];
  const feedRows = (feedQuery.data?.items ?? []).flatMap((push) =>
    push.articles.map((art, idx) => ({
      key: `${push.messageId}:${art.index ?? idx}`,
      messageId: push.messageId,
      itemIndex: art.index ?? idx,
      accountId: push.accountId,
      accountName: push.accountName,
      title: art.title || "无标题文章",
      digest: art.digest || "",
      createdAt: push.createdAt,
      url: art.url,
    })),
  );

  const feedVirtualizer = useVirtualizer({
    count: feedRows.length,
    getScrollElement: () => feedScrollRef.current,
    estimateSize: () => 84,
    overscan: 6,
    getItemKey: (i) => feedRows[i]?.key ?? i,
  });

  const handleSearchOfficial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connection || !activeAccountId || !followSearch.trim()) return;
    setBusy(true);
    setSearchMatch(null);
    try {
      const res = await connection.client.searchOfficialAccounts(activeAccountId, followSearch.trim());
      if (res.displayName || res.targetRef || res.existingAccountId) {
        setSearchMatch({
          displayName: res.displayName || res.nickname || followSearch.trim(),
          id: res.existingAccountId ?? undefined,
          targetRef: res.targetRef ?? undefined,
        });
      } else {
        showToast("未找到该公众号");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "搜索公众号失败");
    } finally {
      setBusy(false);
    }
  };

  const handleFollow = async () => {
    if (!connection || !activeAccountId || !searchMatch) return;
    setBusy(true);
    try {
      const req = searchMatch.targetRef ? { targetRef: searchMatch.targetRef } : { id: searchMatch.id! };
      await connection.client.followOfficialAccount(activeAccountId, req, `foloa-${crypto.randomUUID()}`);
      setSearchMatch(null);
      setFollowSearch("");
      void queryClient.invalidateQueries({ queryKey: ["official-accounts", activeAccountId] });
      showToast("已关注该公众号");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "关注失败");
    } finally {
      setBusy(false);
    }
  };

  const handleUnfollow = async (oaId: string) => {
    if (!connection || !activeAccountId) return;
    if (!window.confirm("确定取消关注该公众号？")) return;
    try {
      await connection.client.unfollowOfficialAccount(activeAccountId, oaId);
      setSelectedId(null);
      void queryClient.invalidateQueries({ queryKey: ["official-accounts", activeAccountId] });
      showToast("已取消关注");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "取关失败");
    }
  };

  const handleToggleStar = async (oaId: string, starred: boolean) => {
    if (!connection || !activeAccountId) return;
    try {
      await connection.client.setOfficialAccountStarred(activeAccountId, oaId, !starred);
      void queryClient.invalidateQueries({ queryKey: ["official-accounts", activeAccountId] });
      void queryClient.invalidateQueries({ queryKey: ["official-account-detail", activeAccountId, oaId] });
      showToast(!starred ? "已设为星标公众号" : "已取消星标");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "星标设置失败");
    }
  };

  const handleRefreshOA = async (oaId: string) => {
    if (!connection || !activeAccountId) return;
    try {
      await connection.client.refreshOfficialAccount(activeAccountId, oaId);
      void queryClient.invalidateQueries({ queryKey: ["official-account-detail", activeAccountId, oaId] });
      void queryClient.invalidateQueries({ queryKey: ["official-account-menu", activeAccountId, oaId] });
      showToast("已刷新公众号信息与菜单");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "刷新失败");
    }
  };

  const handleClickMenuItem = async (btn: OfficialAccountMenuItem) => {
    setOpenMenuIdx(null);
    if (!connection || !activeAccountId || !selectedId) return;
    if (btn.url) {
      window.open(btn.url, "_blank", "noopener,noreferrer");
      return;
    }
    if (typeof btn.id === "number" && btn.key) {
      try {
        await connection.client.clickOfficialAccountMenu(activeAccountId, selectedId, { buttonId: btn.id, key: btn.key }, `oamenu-${crypto.randomUUID()}`);
        showToast(`已触发菜单「${btn.name}」`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "菜单点击失败");
      }
    } else {
      showToast(`菜单项「${btn.name}」无可执行动作`);
    }
  };

  const activeOA = detailQuery.data ?? accounts.find((a) => a.id === selectedId) ?? null;
  const menuButtons = menuQuery.data?.buttons ?? [];

  return (
    <div data-testid="official-accounts-view" className="flex min-w-0 flex-1 overflow-hidden">
      {/* Left: Followed Official Accounts */}
      <aside className="flex w-[240px] shrink-0 flex-col border-r border-line bg-side">
        <div data-tauri-drag-region className="flex h-[52px] shrink-0 items-center justify-between px-4">
          <span className="flex items-center gap-1.5 text-[14px] font-semibold text-ink">
            <Newspaper className="h-4 w-4 text-accent-ink" /> 公众号 ({accounts.length})
          </span>
        </div>

        {/* Search & follow new OA */}
        <form onSubmit={(e) => void handleSearchOfficial(e)} className="px-2.5 pb-2">
          <div className="flex h-7 items-center gap-1 rounded-[7px] border border-line bg-panel px-2 text-[12px]">
            <input
              value={followSearch}
              onChange={(e) => setFollowSearch(e.target.value)}
              placeholder="搜公众号微信号关注…"
              className="min-w-0 flex-1 bg-transparent text-ink placeholder:text-ink-3 outline-none"
            />
            <button type="submit" disabled={busy} className="text-link hover:underline">
              搜
            </button>
          </div>
          {searchMatch && (
            <div className="mt-1.5 flex items-center justify-between rounded-[7px] border border-line bg-panel p-2 text-[12px]">
              <span className="truncate font-medium text-ink">{searchMatch.displayName}</span>
              <button
                type="button"
                onClick={() => void handleFollow()}
                className="flex shrink-0 items-center gap-0.5 rounded bg-accent px-2 py-0.5 text-[11px] text-accent-fg"
              >
                <Plus className="h-3 w-3" /> 关注
              </button>
            </div>
          )}
        </form>

        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
          <button
            type="button"
            onClick={() => {
              setSelectedId(null);
              setNoticesOpen(false);
            }}
            className={`flex h-9 w-full items-center gap-2 rounded-[8px] px-2.5 text-[13px] ${
              selectedId === null ? "bg-side-sel font-medium text-ink" : "text-ink-2 hover:bg-side-hover"
            }`}
          >
            <Newspaper className="h-4 w-4 text-accent-ink" /> 全部合并推送
          </button>
          {accounts.map((oa) => (
            <button
              key={oa.id}
              type="button"
              data-testid={`oa-row-${oa.id}`}
              onClick={() => {
                setSelectedId(oa.id);
                setNoticesOpen(false);
              }}
              className={`flex h-10 w-full items-center gap-2 rounded-[8px] px-2 text-left text-[13px] ${
                selectedId === oa.id ? "bg-side-sel font-medium text-ink" : "text-ink hover:bg-side-hover"
              }`}
            >
              <ProAvatar accountId={activeAccountId} username={oa.id} name={oa.displayName} size={28} radius={6} />
              <span className="min-w-0 flex-1 truncate">{oa.displayName}</span>
              {oa.starred && <Star className="h-3 w-3 shrink-0 fill-[#eab308] text-[#eab308]" />}
            </button>
          ))}
        </div>
      </aside>

      {/* Middle: Combined / Single OA Article Feed + Custom Menu Bar */}
      <section className="flex w-[320px] shrink-0 flex-col border-r border-line bg-panel">
        <div data-tauri-drag-region className="flex h-[52px] shrink-0 items-center gap-2 border-b border-line px-3">
          <div className="flex h-8 flex-1 items-center gap-1.5 rounded-[7px] bg-field px-2.5 text-[12px]">
            <Search className="h-3.5 w-3.5 text-ink-3" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索推送文章标题…"
              className="min-w-0 flex-1 bg-transparent text-ink placeholder:text-ink-3 outline-none"
            />
          </div>
          {activeOA && (
            <>
              <button
                type="button"
                data-testid="oa-notices-btn"
                title="服务通知设置"
                onClick={() => setNoticesOpen((v) => !v)}
                className={`grid h-8 w-8 place-items-center rounded-[7px] ${noticesOpen ? "bg-accent-soft text-accent-ink" : "bg-soft text-ink-2"}`}
              >
                <Bell className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="刷新公众号"
                onClick={() => void handleRefreshOA(activeOA.id)}
                className="grid h-8 w-8 place-items-center rounded-[7px] bg-soft text-ink-2 hover:text-ink"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </>
          )}
        </div>

        {/* Virtualized article feed */}
        <div ref={feedScrollRef} className="min-h-0 flex-1 overflow-y-auto p-2">
          {feedQuery.isLoading ? (
            <div className="flex h-full items-center justify-center text-[12px] text-ink-3">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载文章推送…
            </div>
          ) : feedRows.length === 0 ? (
            <div className="flex h-full items-center justify-center text-[12px] text-ink-3">暂无推送文章</div>
          ) : (
            <div style={{ height: feedVirtualizer.getTotalSize(), position: "relative", width: "100%" }}>
              {feedVirtualizer.getVirtualItems().map((vRow) => {
                const row = feedRows[vRow.index];
                const active = selectedArticle?.messageId === row.messageId && selectedArticle.item === row.itemIndex;
                return (
                  <div
                    key={row.key}
                    style={{ position: "absolute", top: 0, left: 0, width: "100%", height: vRow.size, transform: `translateY(${vRow.start}px)` }}
                  >
                    <button
                      type="button"
                      data-testid={`oa-article-${row.messageId}-${row.itemIndex}`}
                      onClick={() => {
                        setNoticesOpen(false);
                        setSelectedArticle({ messageId: row.messageId, item: row.itemIndex, title: row.title });
                      }}
                      className={`flex h-[78px] w-full flex-col justify-center rounded-[9px] px-3 text-left transition ${
                        active ? "bg-side-sel" : "hover:bg-soft-2"
                      }`}
                    >
                      <div className="line-clamp-2 text-[13px] leading-[18px] font-medium text-ink">{row.title}</div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-ink-3">
                        <span className="truncate">{row.accountName}</span>
                        <span className="tnum shrink-0">{row.createdAt ? row.createdAt.slice(5, 10) : ""}</span>
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* P2 Custom Bottom Menu Bar (with Level-2 Submenus) */}
        {activeOA && (
          <div data-testid="oa-custom-menu-bar" className="relative flex h-[44px] shrink-0 items-center border-t border-line bg-side px-2">
            <Menu className="mr-2 h-4 w-4 shrink-0 text-ink-3" />
            {menuButtons.length === 0 ? (
              <span className="text-[12px] text-ink-3">该公众号未配置自定义菜单</span>
            ) : (
              <div className="flex flex-1 items-center gap-1">
                {menuButtons.map((btn, idx) => {
                  const hasSub = Boolean(btn.subItems && btn.subItems.length > 0);
                  return (
                    <div key={`${btn.name}-${idx}`} className="relative flex-1">
                      <button
                        type="button"
                        data-testid={`oa-menu-btn-${idx}`}
                        onClick={() => {
                          if (hasSub) setOpenMenuIdx(openMenuIdx === idx ? null : idx);
                          else void handleClickMenuItem(btn);
                        }}
                        className="flex h-8 w-full items-center justify-center gap-1 rounded-[7px] bg-panel px-2 text-[12px] font-medium text-ink hover:bg-soft"
                      >
                        <span className="truncate">{btn.name}</span>
                        {hasSub && <ChevronDown className="h-3 w-3 shrink-0 rotate-180 text-ink-3" />}
                      </button>

                      {hasSub && openMenuIdx === idx && (
                        <div className="pro-pop pro-shadow-pop absolute bottom-[40px] left-0 z-30 min-w-[148px] rounded-[10px] bg-elev p-1.5">
                          {btn.subItems!.map((sub, sIdx) => (
                            <button
                              key={`${sub.name}-${sIdx}`}
                              type="button"
                              onClick={() => void handleClickMenuItem(sub)}
                              className="flex h-8 w-full items-center rounded-[6px] px-2.5 text-left text-[12px] text-ink hover:bg-soft"
                            >
                              {sub.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Right: Article Markdown Reader (16px / 1.85 typography) or Service Notices */}
      <main className="flex min-w-0 flex-1 flex-col bg-chat">
        <div data-tauri-drag-region className="flex h-[52px] shrink-0 items-center justify-between border-b border-line px-6">
          <span className="truncate text-[14px] font-semibold text-ink">
            {noticesOpen ? `${activeOA?.displayName || "公众号"} · 服务通知` : selectedArticle?.title || activeOA?.displayName || "文章阅读器"}
          </span>
          {activeOA && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleToggleStar(activeOA.id, Boolean(activeOA.starred))}
                className="flex h-7 items-center gap-1 rounded-[7px] bg-soft px-2.5 text-[12px] text-ink"
              >
                <Star className={`h-3.5 w-3.5 ${activeOA.starred ? "fill-[#eab308] text-[#eab308]" : ""}`} /> {activeOA.starred ? "已星标" : "星标"}
              </button>
              <button
                type="button"
                onClick={() => void handleUnfollow(activeOA.id)}
                className="flex h-7 items-center gap-1 rounded-[7px] bg-danger/10 px-2.5 text-[12px] text-danger"
              >
                <UserMinus className="h-3.5 w-3.5" /> 取消关注
              </button>
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-10 py-8">
          {noticesOpen && activeOA ? (
            <div data-testid="oa-notices-panel" className="mx-auto max-w-[620px] space-y-4">
              <div className="flex items-center justify-between rounded-[12px] border border-line bg-panel p-4">
                <div>
                  <div className="text-[14px] font-semibold text-ink">{noticesQuery.data?.accountName || activeOA.displayName}</div>
                  <div className="mt-0.5 text-[12px] text-ink-2">{noticesQuery.data?.wording || "服务通知接收状态"}</div>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[12px] font-medium ${noticesQuery.data?.isOpen ? "bg-accent-soft text-accent-ink" : "bg-soft text-ink-3"}`}
                >
                  {noticesQuery.data?.isOpen ? "已开启接收" : "已关闭"}
                </span>
              </div>
              <div className="rounded-[12px] border border-line bg-panel p-4">
                <div className="mb-2 text-[12px] font-medium text-ink-3">已授权订阅消息模板 ({noticesQuery.data?.items.length ?? 0})</div>
                {noticesQuery.isLoading ? (
                  <div className="py-8 text-center text-[12px] text-ink-3">加载服务通知中…</div>
                ) : (noticesQuery.data?.items ?? []).length === 0 ? (
                  <div className="py-8 text-center text-[12px] text-ink-3">暂无已授权的服务通知模板</div>
                ) : (
                  <div className="divide-y divide-line">
                    {noticesQuery.data!.items.map((tpl) => (
                      <div key={tpl.templateId} className="flex items-center justify-between py-2.5 text-[13px]">
                        <span className="text-ink">{tpl.title}</span>
                        <span className={`text-[12px] ${tpl.isOpen ? "text-accent-ink" : "text-ink-3"}`}>{tpl.isOpen ? "接收中" : "已拒收"}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : selectedArticle ? (
            articleQuery.isLoading ? (
              <div className="flex h-full items-center justify-center text-[13px] text-ink-3">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 正在获取公众号文章正文…
              </div>
            ) : articleQuery.error ? (
              <div className="mx-auto max-w-[600px] rounded-[12px] border border-line bg-panel p-6 text-center text-[13px] text-ink-2">
                <p>文章正文读取失败：{articleQuery.error instanceof Error ? articleQuery.error.message : "未知错误"}</p>
                <button type="button" onClick={() => setSelectedArticle(null)} className="mt-3 rounded-[7px] bg-soft px-3 py-1 text-[12px] text-ink">
                  <X className="mr-1 inline h-3 w-3" /> 关闭
                </button>
              </div>
            ) : articleQuery.data ? (
              <article data-testid="oa-markdown-reader" className="mx-auto max-w-[680px]">
                <h1 className="text-[22px] leading-[1.4] font-semibold text-ink">{articleQuery.data.title || selectedArticle.title}</h1>
                <div className="mt-2 flex items-center gap-3 border-b border-line pb-4 text-[12px] text-ink-3">
                  {articleQuery.data.author && <span>作者：{articleQuery.data.author}</span>}
                  {articleQuery.data.accountName && <span>公众号：{articleQuery.data.accountName}</span>}
                  {articleQuery.data.url && (
                    <a href={articleQuery.data.url} target="_blank" rel="noreferrer" className="ml-auto flex items-center gap-1 text-link hover:underline">
                      <ExternalLink className="h-3 w-3" /> 原文链接
                    </a>
                  )}
                </div>
                <div className="mt-6 space-y-3 text-[16px] leading-[1.85] text-ink select-text">
                  {articleQuery.data.markdown.split(/\n{2,}/).map((block, idx) => {
                    const trimmedBlock = block.trim();
                    if (!trimmedBlock) return null;
                    if (trimmedBlock.startsWith("## ")) {
                      return (
                        <h2 key={idx} className="pt-3 text-[18px] font-semibold text-ink">
                          {trimmedBlock.slice(3)}
                        </h2>
                      );
                    }
                    if (trimmedBlock.startsWith("# ")) {
                      return (
                        <h2 key={idx} className="pt-3 text-[19px] font-semibold text-ink">
                          {trimmedBlock.slice(2)}
                        </h2>
                      );
                    }
                    if (trimmedBlock.startsWith("![")) {
                      const alt = trimmedBlock.match(/^!\[([^\]]*)\]/)?.[1] || "文章配图";
                      return (
                        <div key={idx} className="rounded-[9px] border border-line bg-soft-2 px-3.5 py-2.5 text-[13px] text-ink-2">
                          [配图] {alt}
                        </div>
                      );
                    }
                    if (trimmedBlock.split("\n").every((l) => l.trim().startsWith("- "))) {
                      return (
                        <ul key={idx} className="list-disc space-y-1 pl-5">
                          {trimmedBlock.split("\n").map((l, li) => (
                            <li key={li}>{l.trim().slice(2)}</li>
                          ))}
                        </ul>
                      );
                    }
                    return (
                      <p key={idx} className="whitespace-pre-wrap">
                        {trimmedBlock.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/\*([^*]+)\*/g, "$1")}
                      </p>
                    );
                  })}
                </div>
              </article>
            ) : null
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-[13px] text-ink-3">
              <Newspaper className="h-8 w-8 opacity-40" />
              <p>选择左侧推送文章进入 16px/1.85 沉浸阅读器</p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
});
