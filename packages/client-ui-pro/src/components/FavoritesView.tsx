import { memo, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bookmark,
  Download,
  Edit3,
  ExternalLink,
  FilePlus2,
  FileText,
  Forward,
  Image as ImageIcon,
  Loader2,
  Plus,
  Search,
  Star,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import type { Favorite, FavoriteNoteBlock, FavoriteType } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { resolveStreamableAssetUrl } from "../lib/media-url.ts";
import { dragRegionProps } from "../lib/window-drag.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore } from "../store/ui-store.ts";

const CATEGORIES: Array<{ id: "all" | FavoriteType; label: string }> = [
  { id: "all", label: "全部" },
  { id: "note", label: "笔记" },
  { id: "text", label: "文字" },
  { id: "image", label: "图片" },
  { id: "video", label: "视频" },
  { id: "link", label: "链接" },
  { id: "file", label: "文件" },
  { id: "chat_history", label: "聊天记录" },
  { id: "location", label: "位置" },
  { id: "voice", label: "语音" },
];

export const FavoritesView = memo(function FavoritesView() {
  const { connection, activeAccountId } = useConnection();
  const queryClient = useQueryClient();
  const subView = useUiStore((s) => s.favoritesSubView);
  const setSubView = useUiStore((s) => s.setFavoritesSubView);
  const setArticleModal = useUiStore((s) => s.setArticleModal);
  const showToast = useUiStore((s) => s.showToast);
  const threadsById = useEntityStore((s) => s.threadsById);

  const [category, setCategory] = useState<"all" | FavoriteType>("all");
  const [tagFilter, setTagFilter] = useState<number | undefined>(undefined);
  const [starredOnly, setStarredOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [newTagInput, setNewTagInput] = useState("");
  const [editingNoteText, setEditingNoteText] = useState("");
  const [noteFiles, setNoteFiles] = useState<File[]>([]);
  const [forwardTarget, setForwardTarget] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const noteFileRef = useRef<HTMLInputElement>(null);

  const listQuery = useQuery({
    queryKey: ["favorites", activeAccountId, category, tagFilter, starredOnly, search],
    enabled: Boolean(connection && activeAccountId),
    queryFn: () =>
      connection!.client.favorites(activeAccountId!, {
        type: category === "all" ? undefined : category,
        tag: tagFilter,
        starred: starredOnly || undefined,
        search: search.trim() || undefined,
        limit: 100,
      }),
  });

  const tagsQuery = useQuery({
    queryKey: ["favorite-tags", activeAccountId],
    enabled: Boolean(connection && activeAccountId),
    queryFn: () => connection!.client.favoriteTags(activeAccountId!),
  });

  const selectedFavId = subView.kind === "detail" ? subView.favoriteId : (listQuery.data?.items[0]?.id ?? null);

  const detailQuery = useQuery({
    queryKey: ["favorite-detail", activeAccountId, selectedFavId],
    enabled: Boolean(connection && activeAccountId && selectedFavId && subView.kind !== "new"),
    queryFn: () => connection!.client.favorite(activeAccountId!, selectedFavId!),
  });

  const items = listQuery.data?.items ?? [];
  const tags = tagsQuery.data?.tags ?? [];
  const activeFav: Favorite | null = detailQuery.data ?? null;

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 74,
    overscan: 6,
    getItemKey: (i) => items[i]?.id ?? i,
  });

  const threads = useMemo(() => [...threadsById.values()].filter((t) => !t.folded).slice(0, 40), [threadsById]);

  const handleToggleStar = async (fav: Favorite) => {
    if (!connection || !activeAccountId) return;
    try {
      await connection.client.setFavoriteStarred(activeAccountId, fav.id, !fav.starred);
      void queryClient.invalidateQueries({ queryKey: ["favorites", activeAccountId] });
      void queryClient.invalidateQueries({ queryKey: ["favorite-detail", activeAccountId, fav.id] });
      showToast(fav.starred ? "已取消星标" : "已星标收藏");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "星标设置失败");
    }
  };

  const handleDeleteFavorite = async (id: number) => {
    if (!connection || !activeAccountId) return;
    if (!window.confirm("确定删除该条收藏吗？")) return;
    try {
      await connection.client.deleteFavorite(activeAccountId, id);
      setSubView({ kind: "list" });
      void queryClient.invalidateQueries({ queryKey: ["favorites", activeAccountId] });
      showToast("已删除收藏");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "删除收藏失败");
    }
  };

  const handleAddTag = async (favId: number) => {
    if (!connection || !activeAccountId || !newTagInput.trim()) return;
    try {
      await connection.client.updateFavoriteTags(activeAccountId, favId, { addTags: [newTagInput.trim()] });
      setNewTagInput("");
      void queryClient.invalidateQueries({ queryKey: ["favorite-detail", activeAccountId, favId] });
      void queryClient.invalidateQueries({ queryKey: ["favorite-tags", activeAccountId] });
      showToast("已添加标签");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "添加标签失败");
    }
  };

  const handleRenameTag = async (tagId: number, currentName: string) => {
    if (!connection || !activeAccountId) return;
    const next = window.prompt("重命名收藏标签", currentName)?.trim();
    if (!next || next === currentName) return;
    try {
      await connection.client.renameFavoriteTag(activeAccountId, tagId, next);
      void queryClient.invalidateQueries({ queryKey: ["favorite-tags", activeAccountId] });
      showToast("标签已重命名");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "重命名失败");
    }
  };

  const handleDeleteTag = async (tagId: number) => {
    if (!connection || !activeAccountId) return;
    try {
      await connection.client.deleteFavoriteTag(activeAccountId, tagId);
      if (tagFilter === tagId) setTagFilter(undefined);
      void queryClient.invalidateQueries({ queryKey: ["favorite-tags", activeAccountId] });
      showToast("已删除标签");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "删除标签失败");
    }
  };

  const handleSaveNewNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connection || !activeAccountId || (!editingNoteText.trim() && !noteFiles.length)) return;
    setBusy(true);
    try {
      const blocks: FavoriteNoteBlock[] = [];
      if (editingNoteText.trim()) blocks.push({ kind: "text", text: editingNoteText.trim() });
      for (const file of noteFiles) {
        const uploaded = await connection.client.upload(activeAccountId, file, file.name, file.type || "application/octet-stream");
        if (file.type.startsWith("image/")) blocks.push({ kind: "image", sourceId: uploaded.id });
        else if (file.type.startsWith("video/")) blocks.push({ kind: "video", sourceId: uploaded.id });
        else blocks.push({ kind: "file", sourceId: uploaded.id });
      }
      const res = await connection.client.addFavorite(activeAccountId, { note: { blocks } });
      setEditingNoteText("");
      setNoteFiles([]);
      if (res.id != null) setSubView({ kind: "detail", favoriteId: res.id });
      else setSubView({ kind: "list" });
      void queryClient.invalidateQueries({ queryKey: ["favorites", activeAccountId] });
      showToast("已创建富媒体收藏笔记");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "创建笔记失败");
    } finally {
      setBusy(false);
    }
  };

  const handleEditExistingNote = async (fav: Favorite) => {
    if (!connection || !activeAccountId) return;
    const next = window.prompt("编辑笔记文本内容", fav.description || fav.title || "");
    if (next === null) return;
    try {
      await connection.client.editFavoriteNote(activeAccountId, fav.id, next);
      void queryClient.invalidateQueries({ queryKey: ["favorite-detail", activeAccountId, fav.id] });
      void queryClient.invalidateQueries({ queryKey: ["favorites", activeAccountId] });
      showToast("笔记已保存");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "保存笔记失败");
    }
  };

  const handleLoadItemMedia = async (favId: number, dataId: string) => {
    if (!connection || !activeAccountId) return;
    try {
      const media = await connection.client.favoriteItemMedia(activeAccountId, favId, dataId);
      const ready = media.items.find((a) => a.state === "available");
      if (ready) {
        const url = await resolveStreamableAssetUrl(connection.mediaContext, activeAccountId, ready.id, "original");
        if (url) {
          setPreviewUrl(url);
          return;
        }
      }
      await connection.client.transferFavoriteItemMedia(activeAccountId, favId, dataId, { assetId: null, quality: "best" });
      showToast("已开始下载附件，请稍后再试");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "加载收藏附件失败");
    }
  };

  const handleLoadChannelsThumb = async (favId: number) => {
    if (!connection || !activeAccountId) return;
    try {
      const bin = await connection.client.favoriteChannelsMediaContent(activeAccountId, favId, "thumb");
      const copy = new Uint8Array(bin.bytes.byteLength);
      copy.set(bin.bytes);
      const blob = new Blob([copy], { type: bin.contentType || "image/jpeg" });
      setPreviewUrl(URL.createObjectURL(blob));
    } catch (err) {
      showToast(err instanceof Error ? err.message : "加载视频号封面失败");
    }
  };

  const handleForwardToChat = async (fav: Favorite) => {
    if (!connection || !activeAccountId || !forwardTarget) return;
    try {
      if (fav.link?.url) {
        await connection.client.sendShare(
          activeAccountId,
          {
            kind: "share",
            threadId: forwardTarget,
            title: fav.link.title || fav.title || "收藏链接",
            url: fav.link.url,
            description: fav.link.description ?? undefined,
          },
          `fwd-fav-${crypto.randomUUID()}`,
        );
      } else {
        await connection.client.sendText(
          activeAccountId,
          forwardTarget,
          [fav.title, fav.description].filter(Boolean).join("\n") || `收藏 #${fav.id}`,
          `fwd-fav-${crypto.randomUUID()}`,
        );
      }
      showToast("已转发收藏项到会话");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "转发失败");
    }
  };

  return (
    <div data-testid="favorites-view" className="flex min-w-0 flex-1 overflow-hidden">
      {/* Left category & tags sidebar */}
      <aside className="flex w-[216px] shrink-0 flex-col border-r border-line bg-side">
        <div {...dragRegionProps} className="flex h-[52px] shrink-0 items-center justify-between px-4">
          <span className="flex items-center gap-1.5 text-[14px] font-semibold text-ink">
            <Bookmark className="h-4 w-4 text-accent-ink" /> 收藏
          </span>
          <button
            type="button"
            data-testid="favorites-new-note-btn"
            title="新建富媒体笔记"
            onClick={() => setSubView({ kind: "new" })}
            className="flex h-7 items-center gap-1 rounded-[7px] px-2 text-[12px] font-medium"
            style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
          >
            <FilePlus2 className="h-3.5 w-3.5" /> 笔记
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2.5 pb-4 text-[13px]">
          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => {
                setStarredOnly((v) => !v);
                setSubView({ kind: "list" });
              }}
              className={`flex h-8 w-full items-center gap-2 rounded-[7px] px-2.5 ${starredOnly ? "bg-side-sel font-medium text-ink" : "text-ink-2 hover:bg-side-hover"}`}
            >
              <Star className="h-3.5 w-3.5 text-[#eab308]" /> 星标收藏
            </button>
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setCategory(cat.id);
                  setTagFilter(undefined);
                  setSubView({ kind: "list" });
                }}
                className={`flex h-8 w-full items-center rounded-[7px] px-2.5 ${
                  category === cat.id && !tagFilter ? "bg-side-sel font-medium text-ink" : "text-ink-2 hover:bg-side-hover"
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="border-t border-line pt-3">
            <div className="mb-1.5 px-2 text-[11px] font-medium text-ink-3">标签 ({tags.length})</div>
            <div className="space-y-0.5">
              {tags.map((t) => (
                <div
                  key={t.id}
                  className={`group flex h-8 items-center gap-1 rounded-[7px] px-2 ${tagFilter === t.id ? "bg-side-sel" : "hover:bg-side-hover"}`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setTagFilter(t.id);
                      setSubView({ kind: "list" });
                    }}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[12px] text-ink"
                  >
                    <Tag className="h-3 w-3 text-ink-3" />
                    <span className="truncate">{t.name}</span>
                    <span className="tnum text-[11px] text-ink-3">{t.itemCount}</span>
                  </button>
                  <button type="button" onClick={() => void handleRenameTag(t.id, t.name)} className="hidden text-ink-3 hover:text-ink group-hover:block">
                    <Edit3 className="h-3 w-3" />
                  </button>
                  <button type="button" onClick={() => void handleDeleteTag(t.id)} className="hidden text-ink-3 hover:text-danger group-hover:block">
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </aside>

      {/* Middle virtualized favorites list */}
      <section className="flex w-[300px] shrink-0 flex-col border-r border-line bg-panel">
        <div {...dragRegionProps} className="flex h-[52px] shrink-0 items-center border-b border-line px-3">
          <div data-no-drag className="flex h-8 flex-1 items-center gap-1.5 rounded-[7px] bg-field px-2.5 text-[13px]">
            <Search className="h-3.5 w-3.5 text-ink-3" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`搜索收藏 (${items.length})`}
              className="min-w-0 flex-1 bg-transparent text-ink placeholder:text-ink-3 outline-none"
            />
          </div>
        </div>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto p-2">
          {listQuery.isLoading ? (
            <div className="flex h-full items-center justify-center text-[12px] text-ink-3">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载收藏…
            </div>
          ) : items.length === 0 ? (
            <div className="flex h-full items-center justify-center text-[12px] text-ink-3">暂无收藏条目</div>
          ) : (
            <div style={{ height: virtualizer.getTotalSize(), position: "relative", width: "100%" }}>
              {virtualizer.getVirtualItems().map((vRow) => {
                const item = items[vRow.index];
                const selected = subView.kind !== "new" && selectedFavId === item.id;
                return (
                  <div
                    key={item.id}
                    style={{ position: "absolute", top: 0, left: 0, width: "100%", height: vRow.size, transform: `translateY(${vRow.start}px)` }}
                  >
                    <button
                      type="button"
                      data-testid={`favorite-row-${item.id}`}
                      onClick={() => {
                        setPreviewUrl(null);
                        setSubView({ kind: "detail", favoriteId: item.id });
                      }}
                      className={`flex h-[68px] w-full flex-col justify-center rounded-[8px] px-3 text-left transition ${
                        selected ? "bg-side-sel" : "hover:bg-soft-2"
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink">
                          {item.title || item.description || `[${item.type}] #${item.id}`}
                        </span>
                        {item.starred && <Star className="h-3 w-3 shrink-0 fill-[#eab308] text-[#eab308]" />}
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-ink-3">
                        <span className="truncate">{item.source?.from || item.type}</span>
                        <span className="tnum">{new Date(item.updatedAt * 1000).toLocaleDateString("zh-CN")}</span>
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Right detail / note editor */}
      <main className="flex min-w-0 flex-1 flex-col bg-chat">
        <div {...dragRegionProps} className="flex h-[52px] shrink-0 items-center justify-between border-b border-line px-6">
          <span className="text-[14px] font-semibold text-ink">{subView.kind === "new" ? "新建富媒体收藏笔记" : "收藏详情"}</span>
          {activeFav && subView.kind !== "new" && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleToggleStar(activeFav)}
                className="flex h-7 items-center gap-1 rounded-[7px] bg-soft px-2.5 text-[12px] text-ink"
              >
                <Star className={`h-3.5 w-3.5 ${activeFav.starred ? "fill-[#eab308] text-[#eab308]" : ""}`} /> {activeFav.starred ? "已星标" : "星标"}
              </button>
              {activeFav.type === "note" && (
                <button
                  type="button"
                  onClick={() => void handleEditExistingNote(activeFav)}
                  className="flex h-7 items-center gap-1 rounded-[7px] bg-soft px-2.5 text-[12px] text-ink"
                >
                  <Edit3 className="h-3.5 w-3.5" /> 编辑笔记
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleDeleteFavorite(activeFav.id)}
                className="flex h-7 items-center gap-1 rounded-[7px] bg-danger/10 px-2.5 text-[12px] text-danger"
              >
                <Trash2 className="h-3.5 w-3.5" /> 删除
              </button>
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
          {subView.kind === "new" ? (
            <form onSubmit={(e) => void handleSaveNewNote(e)} className="mx-auto max-w-[600px] space-y-4">
              <textarea
                data-testid="new-favorite-note-text"
                value={editingNoteText}
                onChange={(e) => setEditingNoteText(e.target.value)}
                rows={8}
                placeholder="输入笔记正文，可附加图片、视频或文件块…"
                className="w-full rounded-[10px] border border-line bg-panel p-4 text-[14px] leading-[1.6] text-ink outline-none"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => noteFileRef.current?.click()}
                  className="flex h-8 items-center gap-1.5 rounded-[7px] bg-soft px-3 text-[12px] text-ink"
                >
                  <ImageIcon className="h-3.5 w-3.5" /> 添加图片/视频/文件 ({noteFiles.length})
                </button>
                <input
                  ref={noteFileRef}
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) setNoteFiles((prev) => [...prev, ...e.target.files!]);
                  }}
                />
                {noteFiles.map((f, i) => (
                  <span key={`${f.name}-${i}`} className="flex items-center gap-1 rounded bg-panel px-2 py-1 text-[11px] text-ink-2">
                    <FileText className="h-3 w-3" /> {f.name}
                    <button type="button" onClick={() => setNoteFiles((prev) => prev.filter((_, idx) => idx !== i))}>
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setSubView({ kind: "list" })} className="h-9 rounded-[8px] bg-soft px-4 text-[13px] text-ink-2">
                  取消
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  data-testid="save-favorite-note-btn"
                  className="h-9 rounded-[8px] px-5 text-[13px] font-medium"
                  style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                >
                  {busy ? "保存中…" : "保存笔记"}
                </button>
              </div>
            </form>
          ) : activeFav ? (
            <div className="mx-auto max-w-[640px] space-y-5">
              <div className="rounded-[12px] border border-line bg-panel p-5">
                <div className="text-[16px] font-semibold text-ink">{activeFav.title || `收藏 #${activeFav.id}`}</div>
                {activeFav.description && <p className="mt-2 whitespace-pre-wrap text-[14px] leading-[1.65] text-ink-2">{activeFav.description}</p>}

                {activeFav.link?.url && (
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (activeFav.link?.url?.includes("mp.weixin.qq.com")) {
                          setArticleModal({
                            source: { kind: "favorite", favoriteId: activeFav.id },
                            title: activeFav.link.title || activeFav.title || "收藏文章",
                          });
                        } else if (activeFav.link?.url) {
                          window.open(activeFav.link.url, "_blank", "noopener,noreferrer");
                        }
                      }}
                      className="flex h-8 items-center gap-1.5 rounded-[7px] bg-soft px-3 text-[12px] text-link"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> 打开链接/文章阅读器
                    </button>
                  </div>
                )}

                {activeFav.channels && (
                  <button
                    type="button"
                    onClick={() => void handleLoadChannelsThumb(activeFav.id)}
                    className="mt-3 flex h-8 items-center gap-1.5 rounded-[7px] bg-soft px-3 text-[12px] text-ink"
                  >
                    <ImageIcon className="h-3.5 w-3.5" /> 加载视频号封面
                  </button>
                )}

                {activeFav.dataItems.length > 0 && (
                  <div className="mt-4 space-y-2 border-t border-line pt-3">
                    <div className="text-[11px] font-medium text-ink-3">附件与内容块 ({activeFav.dataItems.length})</div>
                    {activeFav.dataItems.map((d, dIdx) => (
                      <div key={d.dataId || d.htmlId || dIdx} className="flex items-center justify-between gap-2 rounded-[8px] bg-soft-2 px-3 py-2 text-[12px]">
                        <span className="truncate text-ink">{d.title || d.description || `[${d.type}]`}</span>
                        {d.dataId && (
                          <button
                            type="button"
                            onClick={() => void handleLoadItemMedia(activeFav.id, d.dataId!)}
                            className="flex shrink-0 items-center gap-1 text-link hover:underline"
                          >
                            <Download className="h-3 w-3" /> 查看/下载
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {previewUrl && (
                  <div className="mt-3 overflow-hidden rounded-[8px] border border-line bg-soft-2 p-2">
                    <img src={previewUrl} alt="收藏预览" className="max-h-[260px] object-contain" />
                  </div>
                )}
              </div>

              {/* Tags editor */}
              <div className="rounded-[12px] border border-line bg-panel p-4">
                <div className="mb-2 text-[12px] font-medium text-ink-3">标签</div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeFav.tags.map((t) => (
                    <span key={t.id} className="rounded-[6px] bg-soft px-2 py-0.5 text-[12px] text-ink">
                      {t.name || `#${t.id}`}
                    </span>
                  ))}
                  <div className="flex items-center gap-1">
                    <input
                      value={newTagInput}
                      onChange={(e) => setNewTagInput(e.target.value)}
                      placeholder="新标签…"
                      className="h-7 w-[110px] rounded-[6px] border border-line bg-field px-2 text-[12px] text-ink outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleAddTag(activeFav.id)}
                      className="grid h-7 w-7 place-items-center rounded-[6px] bg-soft text-ink"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Forward to chat */}
              <div className="flex items-center gap-2 rounded-[12px] border border-line bg-panel p-4">
                <select
                  value={forwardTarget}
                  onChange={(e) => setForwardTarget(e.target.value)}
                  className="h-8 flex-1 rounded-[7px] border border-line bg-field px-2.5 text-[12px] text-ink"
                >
                  <option value="">选择要转发到的会话…</option>
                  {threads.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.displayName || t.id}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!forwardTarget}
                  onClick={() => void handleForwardToChat(activeFav)}
                  className="flex h-8 items-center gap-1 rounded-[7px] px-3 text-[12px] font-medium disabled:opacity-40"
                  style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                >
                  <Forward className="h-3.5 w-3.5" /> 转发到会话
                </button>
              </div>
            </div>
          ) : (
            <div className="flex h-full items-center justify-center text-[13px] text-ink-3">选择一条收藏查看详情，或点击左上角新建笔记</div>
          )}
        </div>
      </main>
    </div>
  );
});
