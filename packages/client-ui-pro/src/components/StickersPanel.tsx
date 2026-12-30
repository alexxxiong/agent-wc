import { memo, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, Download, Loader2, Plus, RefreshCw, Search, Send, Store, Trash2, Upload, X } from "lucide-react";
import { useConnection } from "../lib/connection-context.tsx";
import { resolveDirectMediaUrl } from "../lib/media-url.ts";
import { useUiStore } from "../store/ui-store.ts";

export const StickersPanel = memo(function StickersPanel() {
  const { connection, activeAccountId } = useConnection();
  const queryClient = useQueryClient();
  const open = useUiStore((s) => s.stickersPanelOpen);
  const setOpen = useUiStore((s) => s.setStickersPanelOpen);
  const activeThreadId = useUiStore((s) => s.activeThreadId);
  const showToast = useUiStore((s) => s.showToast);

  const [tab, setTab] = useState<"saved" | "store">("saved");
  const [storeScope, setStoreScope] = useState<"added" | "catalog">("added");
  const [search, setSearch] = useState("");
  const [selectedPackId, setSelectedPackId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const collectionsQuery = useQuery({
    queryKey: ["sticker-collections", activeAccountId],
    enabled: Boolean(open && connection && activeAccountId),
    queryFn: () => connection!.client.stickerCollections(activeAccountId!),
  });

  const savedQuery = useQuery({
    queryKey: ["custom-stickers", activeAccountId],
    enabled: Boolean(open && connection && activeAccountId),
    queryFn: () => connection!.client.customStickers(activeAccountId!),
  });

  const packsQuery = useQuery({
    queryKey: ["sticker-packs", activeAccountId, storeScope],
    enabled: Boolean(open && connection && activeAccountId && tab === "store"),
    retry: false,
    queryFn: () => connection!.client.stickerPacks(activeAccountId!, storeScope === "added" ? { membership: "added" } : {}),
  });

  const packDetailQuery = useQuery({
    queryKey: ["sticker-pack-detail", activeAccountId, selectedPackId],
    enabled: Boolean(open && connection && activeAccountId && selectedPackId),
    queryFn: async () => {
      const [pack, items] = await Promise.all([
        connection!.client.stickerPack(activeAccountId!, selectedPackId!),
        connection!.client.stickerPackItems(activeAccountId!, selectedPackId!),
      ]);
      return { pack, items };
    },
  });

  const handleClose = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  if (!open) return null;

  const savedItems = (savedQuery.data?.items ?? []).filter((s) => !search.trim() || (s.caption || s.id).toLowerCase().includes(search.toLowerCase()));
  const packs = (packsQuery.data?.items ?? []).filter((p) => !search.trim() || `${p.name} ${p.description ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  const revision = savedQuery.data?.revision ?? "";

  const handleSync = async () => {
    if (!connection || !activeAccountId) return;
    setBusy(true);
    try {
      await connection.client.syncStickers(activeAccountId, { scope: "all" }, `stsync-${crypto.randomUUID()}`);
      void queryClient.invalidateQueries({ queryKey: ["sticker-collections", activeAccountId] });
      void queryClient.invalidateQueries({ queryKey: ["custom-stickers", activeAccountId] });
      void queryClient.invalidateQueries({ queryKey: ["sticker-packs", activeAccountId] });
      showToast("已触发同步表情收藏与商店");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "同步表情失败");
    } finally {
      setBusy(false);
    }
  };

  const handleSendSaved = async (stickerId: string) => {
    if (!connection || !activeAccountId || !activeThreadId) {
      showToast("请先打开一个会话再发送表情");
      return;
    }
    try {
      await connection.client.customSticker(activeAccountId, stickerId).catch(() => null);
      await connection.client.sendSticker(
        activeAccountId,
        { kind: "sticker", threadId: activeThreadId, source: { kind: "saved", stickerId } },
        `sendst-${crypto.randomUUID()}`,
      );
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["messages", activeAccountId, activeThreadId] });
      showToast("已发送自定义表情");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "发送表情失败");
    }
  };

  const handleMoveToTop = async (stickerId: string) => {
    if (!connection || !activeAccountId || !revision) return;
    try {
      await connection.client.moveCustomSticker(activeAccountId, stickerId, { position: { afterId: null } }, revision, `mvst-${crypto.randomUUID()}`);
      void queryClient.invalidateQueries({ queryKey: ["custom-stickers", activeAccountId] });
      showToast("已移到最前");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "排序失败");
    }
  };

  const handleRemoveSaved = async (stickerId: string) => {
    if (!connection || !activeAccountId || !revision) return;
    try {
      await connection.client.removeCustomSticker(activeAccountId, stickerId, revision, `rmst-${crypto.randomUUID()}`);
      void queryClient.invalidateQueries({ queryKey: ["custom-stickers", activeAccountId] });
      showToast("已删除自定义表情");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "删除失败");
    }
  };

  const handleUploadNewSticker = async (file: File) => {
    if (!connection || !activeAccountId) return;
    setBusy(true);
    try {
      const uploaded = await connection.client.upload(activeAccountId, file, file.name, file.type || "image/gif");
      const prepJob = await connection.client.prepareSticker(
        activeAccountId,
        { sourceId: uploaded.id, fit: true, maxEdge: 512, fps: null, trim: null },
        `prepst-${crypto.randomUUID()}`,
      );
      await connection.client.stickerPreparation(activeAccountId, prepJob.id).catch(() => prepJob);
      await connection.client.addCustomSticker(activeAccountId, { source: { kind: "prepared", preparationId: prepJob.id } }, `addst-${crypto.randomUUID()}`);
      await connection.client.releaseUpload(activeAccountId, uploaded.id).catch(() => {});
      void queryClient.invalidateQueries({ queryKey: ["custom-stickers", activeAccountId] });
      showToast("已制作并添加到自定义表情");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "制作表情失败");
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePack = async (packId: string, added: boolean) => {
    if (!connection || !activeAccountId) return;
    setBusy(true);
    try {
      if (added) {
        await connection.client.removeStickerPack(activeAccountId, packId, `rmpack-${crypto.randomUUID()}`);
        showToast("已移除表情专辑");
      } else {
        await connection.client.addStickerPack(activeAccountId, packId, `addpack-${crypto.randomUUID()}`);
        await connection.client.downloadSticker(activeAccountId, { packId }, `dlpack-${crypto.randomUUID()}`).catch(() => {});
        showToast("已添加官方表情专辑");
      }
      void queryClient.invalidateQueries({ queryKey: ["sticker-packs", activeAccountId] });
      void queryClient.invalidateQueries({ queryKey: ["sticker-pack-detail", activeAccountId, packId] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : "操作表情专辑失败");
    } finally {
      setBusy(false);
    }
  };

  const handleSendPackSticker = async (packId: string, stickerId: string) => {
    if (!connection || !activeAccountId || !activeThreadId) {
      showToast("请先打开会话再发送表情");
      return;
    }
    try {
      await connection.client.stickerPackItem(activeAccountId, packId, stickerId).catch(() => null);
      await connection.client.sendSticker(
        activeAccountId,
        { kind: "sticker", threadId: activeThreadId, source: { kind: "pack", packId, stickerId } },
        `sendpk-${crypto.randomUUID()}`,
      );
      setOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["messages", activeAccountId, activeThreadId] });
      showToast("已发送官方表情");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "发送官方表情失败");
    }
  };

  const assetThumbUrl = (assetId?: string | null) => {
    if (!assetId || !connection || !activeAccountId) return null;
    return resolveDirectMediaUrl(connection.mediaContext, `/v1/accounts/${encodeURIComponent(activeAccountId)}/media/${encodeURIComponent(assetId)}/content`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" onClick={() => setOpen(false)}>
      <div
        data-testid="stickers-panel-modal"
        onClick={(e) => e.stopPropagation()}
        className="pro-pop pro-shadow-pop flex h-[540px] w-full max-w-[680px] flex-col overflow-hidden rounded-[14px] bg-elev text-ink"
      >
        <div className="flex h-[52px] shrink-0 items-center justify-between border-b border-line px-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="stickers-tab-saved"
              onClick={() => {
                setTab("saved");
                setSelectedPackId(null);
              }}
              className={`h-8 rounded-[8px] px-3 text-[13px] font-medium ${tab === "saved" ? "bg-accent-soft text-accent-ink" : "text-ink-2 hover:bg-soft"}`}
            >
              已存自定义表情 ({savedQuery.data?.items.length ?? 0})
            </button>
            <button
              type="button"
              data-testid="stickers-tab-store"
              onClick={() => setTab("store")}
              className={`flex h-8 items-center gap-1.5 rounded-[8px] px-3 text-[13px] font-medium ${
                tab === "store" ? "bg-accent-soft text-accent-ink" : "text-ink-2 hover:bg-soft"
              }`}
            >
              <Store className="h-3.5 w-3.5" /> 官方表情商店 ({packsQuery.data?.items.length ?? 0})
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSync()}
              className="flex h-7 items-center gap-1 rounded-[7px] bg-soft px-2.5 text-[12px] text-ink-2 hover:text-ink"
            >
              <RefreshCw className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} /> 同步
            </button>
            <button
              type="button"
              data-testid="stickers-close-btn"
              onClick={handleClose}
              className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-2 hover:bg-soft"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Search + Upload bar */}
        <div className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-2.5">
          <div className="flex h-8 flex-1 items-center gap-1.5 rounded-[7px] bg-field px-2.5 text-[13px]">
            <Search className="h-3.5 w-3.5 text-ink-3" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tab === "saved" ? "搜索已存表情…" : "搜索官方表情专辑…"}
              className="min-w-0 flex-1 bg-transparent text-ink placeholder:text-ink-3 outline-none"
            />
          </div>
          {tab === "saved" && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
                className="flex h-8 items-center gap-1.5 rounded-[7px] px-3 text-[12px] font-medium"
                style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
              >
                <Upload className="h-3.5 w-3.5" /> 上传制作表情
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleUploadNewSticker(file);
                  e.target.value = "";
                }}
              />
            </>
          )}
          {tab === "store" && (
            <div className="flex shrink-0 rounded-[7px] bg-soft p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setStoreScope("added")}
                className={`rounded-[5px] px-2 py-1 ${storeScope === "added" ? "bg-panel font-medium text-ink" : "text-ink-2"}`}
              >
                已添加专辑
              </button>
              <button
                type="button"
                onClick={() => setStoreScope("catalog")}
                className={`rounded-[5px] px-2 py-1 ${storeScope === "catalog" ? "bg-panel font-medium text-ink" : "text-ink-2"}`}
              >
                在线商店
              </button>
            </div>
          )}
          <span className="tnum text-[11px] text-ink-3">专辑集合: {collectionsQuery.data?.items.length ?? 0}</span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {tab === "saved" ? (
            savedQuery.isLoading ? (
              <div className="flex h-full items-center justify-center text-[13px] text-ink-3">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载自定义表情…
              </div>
            ) : savedItems.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-[13px] text-ink-3">
                <p>暂无自定义表情</p>
                <p className="text-[12px]">点击右上角「上传制作表情」可上传图片、GIF 或短视频</p>
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-3 sm:grid-cols-5">
                {savedItems.map((sticker) => {
                  const thumb = assetThumbUrl(sticker.original?.id);
                  return (
                    <div key={sticker.id} className="group relative flex flex-col items-center rounded-[10px] border border-line bg-panel p-2">
                      <button
                        type="button"
                        onClick={() => void handleSendSaved(sticker.id)}
                        className="flex h-[74px] w-full items-center justify-center overflow-hidden rounded-[6px] bg-soft-2 hover:brightness-95"
                        title="点击发送到当前会话"
                      >
                        {thumb ? (
                          <img src={thumb} alt={sticker.caption || sticker.id} loading="lazy" className="max-h-[70px] max-w-[70px] object-contain" />
                        ) : (
                          <span className="text-[11px] text-ink-3">{sticker.caption || "表情"}</span>
                        )}
                      </button>
                      <div className="mt-1.5 flex w-full items-center justify-between text-[11px] text-ink-3">
                        <button type="button" title="移到最前" onClick={() => void handleMoveToTop(sticker.id)} className="hover:text-ink">
                          <ArrowUp className="h-3 w-3" />
                        </button>
                        <button type="button" title="发送" onClick={() => void handleSendSaved(sticker.id)} className="hover:text-accent-ink">
                          <Send className="h-3 w-3" />
                        </button>
                        <button type="button" title="删除" onClick={() => void handleRemoveSaved(sticker.id)} className="hover:text-danger">
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )
          ) : selectedPackId ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <button type="button" onClick={() => setSelectedPackId(null)} className="text-[12px] text-link hover:underline">
                  ← 返回表情商店列表
                </button>
                {packDetailQuery.data && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleTogglePack(packDetailQuery.data.pack.id, packDetailQuery.data.pack.membership === "added")}
                    className="flex h-7 items-center gap-1 rounded-[7px] px-3 text-[12px] font-medium"
                    style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                  >
                    {packDetailQuery.data.pack.membership === "added" ? "移除专辑" : "添加专辑"}
                  </button>
                )}
              </div>
              {packDetailQuery.isLoading ? (
                <div className="flex justify-center py-10 text-[13px] text-ink-3">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载表情包详情…
                </div>
              ) : packDetailQuery.data ? (
                <>
                  <div>
                    <div className="text-[15px] font-semibold text-ink">{packDetailQuery.data.pack.name}</div>
                    {packDetailQuery.data.pack.description && <p className="mt-1 text-[12px] text-ink-2">{packDetailQuery.data.pack.description}</p>}
                  </div>
                  <div className="grid grid-cols-4 gap-3 sm:grid-cols-5">
                    {packDetailQuery.data.items.items.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => void handleSendPackSticker(packDetailQuery.data.pack.id, item.id)}
                        className="flex flex-col items-center gap-1 rounded-[10px] border border-line bg-panel p-2 hover:bg-soft-2"
                      >
                        <div className="grid h-[64px] w-full place-items-center rounded-[6px] bg-soft-2 text-[11px] text-ink-3">
                          {item.caption || item.id.slice(0, 8)}
                        </div>
                        <span className="w-full truncate text-center text-[11px] text-ink-2">{item.caption || "发送"}</span>
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          ) : packsQuery.isLoading ? (
            <div className="flex h-full items-center justify-center text-[13px] text-ink-3">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载官方表情商店…
            </div>
          ) : packsQuery.isError ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-[13px] text-ink-3">
              <p>当前环境暂不支持在线表情商店目录</p>
              <button type="button" onClick={() => setStoreScope("added")} className="rounded-[7px] bg-soft px-3 py-1 text-[12px] text-ink">
                返回已添加专辑
              </button>
            </div>
          ) : packs.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-1.5 text-[13px] text-ink-3">
              <p>{storeScope === "added" ? "尚未添加官方表情专辑" : "暂无可用官方表情包"}</p>
              <p className="text-[12px]">可在顶部切换「在线商店」浏览并添加官方表情专辑</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {packs.map((pack) => {
                const added = pack.membership === "added";
                return (
                  <div key={pack.id} className="flex items-center gap-3 rounded-[10px] border border-line bg-panel p-3">
                    <button type="button" onClick={() => setSelectedPackId(pack.id)} className="min-w-0 flex-1 text-left">
                      <div className="truncate text-[13px] font-semibold text-ink">{pack.name}</div>
                      <div className="mt-0.5 line-clamp-2 text-[12px] text-ink-2">{pack.description || "官方表情专辑"}</div>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleTogglePack(pack.id, added)}
                      className={`flex h-7 shrink-0 items-center gap-1 rounded-[7px] px-2.5 text-[12px] font-medium ${
                        added ? "bg-soft text-ink-2 hover:text-danger" : "bg-accent text-accent-fg"
                      }`}
                    >
                      {added ? <Download className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                      {added ? "已添加" : "添加"}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
