import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  Compass,
  ExternalLink,
  Heart,
  Image as ImageIcon,
  Link2,
  Loader2,
  MessageCircle,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  User,
  X,
} from "lucide-react";
import type { Moment, MomentVisibility } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { formatEmojiString } from "../lib/emoji.ts";
import { resolveDirectMediaUrl, resolveImageSrc } from "../lib/media-url.ts";
import { dragRegionProps } from "../lib/window-drag.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore } from "../store/ui-store.ts";
import { ProAvatar } from "./Avatar.tsx";

function MomentThumb({ postId, index, kind }: { postId: string; index: number; kind: "image" | "video" }) {
  const { connection, activeAccountId } = useConnection();
  const openLightbox = useUiStore((s) => s.openLightbox);
  const relPath = activeAccountId ? `/v1/accounts/${encodeURIComponent(activeAccountId)}/moments/${encodeURIComponent(postId)}/media/${index}/content` : "";
  const direct = connection && relPath ? resolveDirectMediaUrl(connection.mediaContext, `${relPath}?variant=thumb`) : null;
  const directFull = connection && relPath ? resolveDirectMediaUrl(connection.mediaContext, relPath) : null;
  const [src, setSrc] = useState<string | null>(direct);

  useEffect(() => {
    if (direct || !connection || !activeAccountId) return;
    let cancelled = false;
    void resolveImageSrc(connection.mediaContext, `moment:${activeAccountId}:${postId}:${index}:thumb`, `${relPath}?variant=thumb`, () =>
      connection.client.momentMediaContent(activeAccountId, postId, index, { variant: "thumb" }),
    ).then((url) => {
      if (!cancelled) setSrc(url);
    });
    return () => {
      cancelled = true;
    };
  }, [activeAccountId, connection, direct, index, postId, relPath]);

  const handleOpen = async () => {
    const full = directFull ?? src;
    if (!full) return;
    openLightbox({
      items: [
        {
          id: `${postId}-${index}`,
          title: `朋友圈图片 ${index + 1}`,
          senderName: "朋友圈",
          timestamp: "",
          downloadName: `moment-${postId}-${index}.jpg`,
          thumbSrc: src ?? full,
          fullSrc: full,
        },
      ],
      index: 0,
    });
  };

  if (kind === "video") {
    return (
      <div className="relative flex h-[168px] w-[240px] items-center justify-center overflow-hidden rounded-[8px] border border-line bg-black">
        {directFull ? <video src={directFull} controls className="max-h-full max-w-full" /> : <span className="text-[12px] text-white/80">视频动态</span>}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void handleOpen()}
      className="h-[108px] w-[108px] overflow-hidden rounded-[7px] border border-line bg-soft-2 hover:brightness-95"
    >
      {src ? (
        <img src={src} alt="朋友圈图片" loading="lazy" decoding="async" className="h-full w-full object-cover" />
      ) : (
        <span className="text-[11px] text-ink-3">加载中…</span>
      )}
    </button>
  );
}

export const MomentsView = memo(function MomentsView() {
  const { connection, activeAccountId, activeAccount } = useConnection();
  const queryClient = useQueryClient();
  const subView = useUiStore((s) => s.momentsSubView);
  const setSubView = useUiStore((s) => s.setMomentsSubView);
  const setArticleModal = useUiStore((s) => s.setArticleModal);
  const showToast = useUiStore((s) => s.showToast);
  const contactsById = useEntityStore((s) => s.contactsById);

  const [search, setSearch] = useState("");
  const [composerOpen, setComposerOpen] = useState(false);
  const [postText, setPostText] = useState("");
  const [postMode, setPostMode] = useState<"text" | "images" | "link">("text");
  const [postLinkUrl, setPostLinkUrl] = useState("");
  const [postLinkTitle, setPostLinkTitle] = useState("");
  const [postFiles, setPostFiles] = useState<File[]>([]);
  const [visibilityKind, setVisibilityKind] = useState<"everyone" | "only_me" | "visible_to" | "hidden_from">("everyone");
  const [visibilityUsers, setVisibilityUsers] = useState<string[]>([]);
  const [visibilityLabelIds, setVisibilityLabelIds] = useState<number[]>([]);
  const [mentionUsers, setMentionUsers] = useState<string[]>([]);
  const [commentTarget, setCommentTarget] = useState<{ postId: string; replyTo?: string; replyName?: string } | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const [posting, setPosting] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const statusQuery = useQuery({
    queryKey: ["moments-status", activeAccountId],
    enabled: Boolean(connection && activeAccountId),
    queryFn: () => connection!.client.momentsStatus(activeAccountId!),
  });

  const labelsQuery = useQuery({
    queryKey: ["contact-labels", activeAccountId],
    enabled: Boolean(connection && activeAccountId && composerOpen),
    queryFn: () => connection!.client.contactLabels(activeAccountId!),
  });

  const feedQuery = useQuery({
    queryKey: ["moments-feed", activeAccountId, subView, search],
    enabled: Boolean(connection && activeAccountId && (subView.kind === "feed" || subView.kind === "album")),
    queryFn: () =>
      connection!.client.moments(activeAccountId!, {
        author: subView.kind === "album" ? subView.username : undefined,
        search: search.trim() || undefined,
        limit: 50,
      }),
  });

  const noticesQuery = useQuery({
    queryKey: ["moment-notices", activeAccountId],
    enabled: Boolean(connection && activeAccountId && subView.kind === "notices"),
    queryFn: () => connection!.client.momentNotices(activeAccountId!, { limit: 50 }),
  });

  const detailQuery = useQuery({
    queryKey: ["moment-detail", activeAccountId, subView.kind === "post" ? subView.postId : null],
    enabled: Boolean(connection && activeAccountId && subView.kind === "post"),
    queryFn: () => connection!.client.moment(activeAccountId!, subView.kind === "post" ? subView.postId : "", { refresh: true }),
  });

  useEffect(() => {
    if (!connection || !activeAccountId) return;
    if (subView.kind === "feed" && statusQuery.data?.feed?.hasUnread) {
      void connection.client.markMomentsRead(activeAccountId).catch(() => {});
    }
    if (subView.kind === "notices" && (statusQuery.data?.unreadNoticeCount ?? 0) > 0) {
      void connection.client.markMomentNoticesRead(activeAccountId).catch(() => {});
    }
  }, [activeAccountId, connection, statusQuery.data?.feed?.hasUnread, statusQuery.data?.unreadNoticeCount, subView.kind]);

  const posts: Moment[] = useMemo(() => {
    if (subView.kind === "post") return detailQuery.data ? [detailQuery.data] : [];
    return feedQuery.data?.items ?? [];
  }, [detailQuery.data, feedQuery.data?.items, subView.kind]);

  const virtualizer = useVirtualizer({
    count: posts.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 220,
    overscan: 5,
    getItemKey: (i) => posts[i]?.id ?? i,
  });

  const handleToggleLike = async (post: Moment) => {
    if (!connection || !activeAccountId) return;
    try {
      if (post.likedByMe) await connection.client.unlikeMoment(activeAccountId, post.id);
      else await connection.client.likeMoment(activeAccountId, post.id);
      void queryClient.invalidateQueries({ queryKey: ["moments-feed", activeAccountId] });
      void queryClient.invalidateQueries({ queryKey: ["moment-detail", activeAccountId, post.id] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : "点赞失败");
    }
  };

  const handleSendComment = async (postId: string) => {
    if (!connection || !activeAccountId || !commentDraft.trim()) return;
    try {
      await connection.client.commentMoment(
        activeAccountId,
        postId,
        { text: commentDraft.trim(), ...(commentTarget?.replyTo ? { replyTo: commentTarget.replyTo } : {}) },
        `mcmt-${crypto.randomUUID()}`,
      );
      setCommentDraft("");
      setCommentTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["moments-feed", activeAccountId] });
      void queryClient.invalidateQueries({ queryKey: ["moment-detail", activeAccountId, postId] });
      showToast("已发表评论");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "评论失败");
    }
  };

  const handleDeleteComment = async (postId: string, commentId: string) => {
    if (!connection || !activeAccountId) return;
    try {
      await connection.client.deleteMomentComment(activeAccountId, postId, commentId);
      void queryClient.invalidateQueries({ queryKey: ["moments-feed", activeAccountId] });
      showToast("已删除评论");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "删除评论失败");
    }
  };

  const handleTogglePin = async (post: Moment) => {
    if (!connection || !activeAccountId) return;
    try {
      await connection.client.setMomentPinned(activeAccountId, post.id, !post.pinned);
      void queryClient.invalidateQueries({ queryKey: ["moments-feed", activeAccountId] });
      showToast(post.pinned ? "已取消置顶" : "已置顶该动态");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "置顶操作失败");
    }
  };

  const handleDeletePost = async (postId: string) => {
    if (!connection || !activeAccountId) return;
    if (!window.confirm("确定删除这条朋友圈动态吗？")) return;
    try {
      await connection.client.deleteMoment(activeAccountId, postId);
      void queryClient.invalidateQueries({ queryKey: ["moments-feed", activeAccountId] });
      showToast("已删除朋友圈");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "删除失败");
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connection || !activeAccountId || posting) return;
    setPosting(true);
    try {
      const visibility: MomentVisibility =
        visibilityKind === "everyone"
          ? { kind: "everyone" }
          : visibilityKind === "only_me"
            ? { kind: "only_me" }
            : { kind: visibilityKind, users: visibilityUsers, labelIds: visibilityLabelIds };

      let content: Parameters<typeof connection.client.postMoment>[1]["content"];
      if (postMode === "link" && postLinkUrl.trim()) {
        content = { kind: "link", url: postLinkUrl.trim(), title: postLinkTitle.trim() || postLinkUrl.trim(), text: postText.trim() || undefined };
      } else if (postMode === "images" && postFiles.length > 0) {
        const uploaded = await Promise.all(
          postFiles.slice(0, 9).map((file) => connection.client.upload(activeAccountId, file, file.name, file.type || "image/jpeg")),
        );
        content = { kind: "images", sources: uploaded.map((u) => u.id), text: postText.trim() || undefined };
      } else {
        content = { kind: "text", text: postText.trim() };
      }

      await connection.client.postMoment(
        activeAccountId,
        {
          content,
          visibility,
          ...(visibilityKind !== "only_me" && mentionUsers.length ? { mentions: mentionUsers } : {}),
        },
        `mpost-${crypto.randomUUID()}`,
      );
      setPostText("");
      setPostFiles([]);
      setPostLinkUrl("");
      setPostLinkTitle("");
      setComposerOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["moments-feed", activeAccountId] });
      showToast("朋友圈发布任务已提交");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "发布朋友圈失败");
    } finally {
      setPosting(false);
    }
  };

  const friends = useMemo(() => [...contactsById.values()].filter((c) => c.relation === "friend"), [contactsById]);
  const myUsername = activeAccount?.username;

  return (
    <main data-testid="moments-view" className="flex min-w-0 flex-1 flex-col bg-chat">
      {/* Header */}
      <header {...dragRegionProps} className="flex h-[52px] shrink-0 items-center justify-between border-b border-line px-5">
        <div className="flex items-center gap-2">
          <Compass className="h-4 w-4 text-accent-ink" />
          <h2 className="text-[15px] font-semibold text-ink">
            {subView.kind === "album"
              ? `个人相册 · ${subView.username}`
              : subView.kind === "notices"
                ? "朋友圈消息通知"
                : subView.kind === "post"
                  ? "动态详情"
                  : "朋友圈"}
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex h-7 w-[180px] items-center gap-1.5 rounded-[7px] bg-field px-2 text-[12px]">
            <Search className="h-3.5 w-3.5 text-ink-3" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索本地朋友圈…"
              className="min-w-0 flex-1 bg-transparent text-ink placeholder:text-ink-3 outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => setSubView({ kind: "feed" })}
            className={`h-7 rounded-[7px] px-2.5 text-[12px] ${subView.kind === "feed" ? "bg-accent-soft font-medium text-accent-ink" : "bg-soft text-ink-2"}`}
          >
            信息流
          </button>
          {myUsername && (
            <button
              type="button"
              onClick={() => setSubView({ kind: "album", username: myUsername })}
              className={`flex h-7 items-center gap-1 rounded-[7px] px-2.5 text-[12px] ${
                subView.kind === "album" ? "bg-accent-soft font-medium text-accent-ink" : "bg-soft text-ink-2"
              }`}
            >
              <User className="h-3 w-3" /> 相册
            </button>
          )}
          <button
            type="button"
            data-testid="moments-notices-btn"
            onClick={() => setSubView({ kind: "notices" })}
            className={`relative flex h-7 items-center gap-1 rounded-[7px] px-2.5 text-[12px] ${
              subView.kind === "notices" ? "bg-accent-soft font-medium text-accent-ink" : "bg-soft text-ink-2"
            }`}
          >
            <Bell className="h-3 w-3" /> 通知
            {(statusQuery.data?.unreadNoticeCount ?? 0) > 0 && (
              <span className="tnum rounded-full bg-badge px-1.5 text-[11px] text-white">{statusQuery.data!.unreadNoticeCount}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => void feedQuery.refetch()}
            className="grid h-7 w-7 place-items-center rounded-[7px] bg-soft text-ink-2 hover:text-ink"
            title="刷新朋友圈"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            data-testid="moments-compose-btn"
            onClick={() => setComposerOpen(true)}
            className="flex h-7 items-center gap-1 rounded-[7px] px-3 text-[12px] font-medium"
            style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
          >
            <Plus className="h-3.5 w-3.5" /> 发朋友圈
          </button>
        </div>
      </header>

      {/* Body */}
      {subView.kind === "notices" ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
          <div className="mx-auto max-w-[640px] space-y-2">
            {noticesQuery.isLoading ? (
              <div className="py-12 text-center text-[13px] text-ink-3">加载通知中…</div>
            ) : (noticesQuery.data?.items ?? []).length === 0 ? (
              <div className="py-12 text-center text-[13px] text-ink-3">暂无点赞或评论通知</div>
            ) : (
              (noticesQuery.data?.items ?? []).map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => setSubView({ kind: "post", postId: n.momentId })}
                  className="flex w-full items-center gap-3 rounded-[10px] border border-line bg-panel p-3 text-left hover:bg-soft-2"
                >
                  <ProAvatar accountId={activeAccountId} username={n.from} name={n.fromName ?? n.from} size={36} radius={6} />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium text-ink">{n.fromName || n.from}</div>
                    <div className="truncate text-[12px] text-ink-2">{n.text || (n.kind === "like" ? "赞了你的动态" : "评论了你的动态")}</div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      ) : (
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {feedQuery.isLoading || detailQuery.isLoading ? (
            <div className="flex h-full items-center justify-center text-[13px] text-ink-3">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载朋友圈动态…
            </div>
          ) : posts.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-[13px] text-ink-3">
              <p>暂无朋友圈动态</p>
              <button
                type="button"
                onClick={() => setComposerOpen(true)}
                className="rounded-[8px] px-4 py-1.5 text-[12px] font-medium"
                style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
              >
                发布第一条动态
              </button>
            </div>
          ) : (
            <div className="mx-auto max-w-[680px]">
              <div style={{ height: virtualizer.getTotalSize(), position: "relative", width: "100%" }}>
                {virtualizer.getVirtualItems().map((vRow) => {
                  const post = posts[vRow.index];
                  const isMine = Boolean(myUsername && post.author === myUsername);
                  const dateStr = new Date(Number(post.createdAt) * 1000).toLocaleString("zh-CN", {
                    month: "numeric",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  });
                  return (
                    <div
                      key={post.id}
                      data-index={vRow.index}
                      ref={virtualizer.measureElement}
                      style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${vRow.start}px)` }}
                      className="pb-4"
                    >
                      <article data-testid={`moment-post-${post.id}`} className="rounded-[12px] border border-line bg-panel p-4">
                        <div className="flex items-start gap-3">
                          <button type="button" onClick={() => setSubView({ kind: "album", username: post.author })}>
                            <ProAvatar accountId={activeAccountId} username={post.author} name={post.authorName ?? post.author} size={42} radius={7} />
                          </button>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setSubView({ kind: "album", username: post.author })}
                                className="truncate text-[14px] font-semibold text-link hover:underline"
                              >
                                {formatEmojiString(post.authorName || post.author)}
                              </button>
                              <div className="flex items-center gap-2 text-[11px] text-ink-3">
                                {post.pinned && <span className="rounded bg-accent-soft px-1.5 py-0.5 text-accent-ink">置顶</span>}
                                <span className="tnum">{dateStr}</span>
                              </div>
                            </div>

                            {post.text && <p className="mt-1.5 whitespace-pre-wrap text-[14px] leading-[1.6] text-ink">{formatEmojiString(post.text)}</p>}

                            {/* 1-9 image grid or video */}
                            {post.media.length > 0 && (
                              <div className={`mt-2.5 grid gap-1.5 ${post.media.length === 1 ? "grid-cols-1" : "max-w-[340px] grid-cols-3"}`}>
                                {post.media.map((m) => (
                                  <MomentThumb key={m.index} postId={post.id} index={m.index} kind={m.kind} />
                                ))}
                              </div>
                            )}

                            {/* Share card */}
                            {post.share && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (post.share?.url?.includes("mp.weixin.qq.com")) {
                                    setArticleModal({ source: { kind: "moment", momentId: post.id }, title: post.share.title ?? "文章" });
                                  } else if (post.share?.url) {
                                    window.open(post.share.url, "_blank", "noopener,noreferrer");
                                  }
                                }}
                                className="mt-2.5 flex w-full items-center gap-2.5 rounded-[8px] border border-line bg-soft-2 p-2.5 text-left hover:bg-soft"
                              >
                                <ExternalLink className="h-4 w-4 shrink-0 text-ink-3" />
                                <div className="min-w-0 flex-1">
                                  <div className="truncate text-[13px] font-medium text-ink">{post.share.title || post.share.url || "分享卡片"}</div>
                                  {post.share.source && <div className="truncate text-[12px] text-ink-2">{post.share.source}</div>}
                                </div>
                              </button>
                            )}

                            {/* Actions row */}
                            <div className="mt-3 flex items-center justify-between text-[12px] text-ink-2">
                              <span className="truncate text-[11px] text-ink-3">{post.location?.name || post.location?.city || ""}</span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => void handleToggleLike(post)}
                                  className={`flex items-center gap-1 rounded-[6px] px-2 py-1 hover:bg-soft ${post.likedByMe ? "text-danger" : ""}`}
                                >
                                  <Heart className={`h-3.5 w-3.5 ${post.likedByMe ? "fill-current" : ""}`} /> {post.likes.length || "赞"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setCommentTarget({ postId: post.id })}
                                  className="flex items-center gap-1 rounded-[6px] px-2 py-1 hover:bg-soft"
                                >
                                  <MessageCircle className="h-3.5 w-3.5" /> 评论
                                </button>
                                {isMine && (
                                  <>
                                    <button
                                      type="button"
                                      title="置顶/取消置顶"
                                      onClick={() => void handleTogglePin(post)}
                                      className="rounded-[6px] p-1 hover:bg-soft"
                                    >
                                      <Pin className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      title="删除动态"
                                      onClick={() => void handleDeletePost(post.id)}
                                      className="rounded-[6px] p-1 text-danger hover:bg-danger/10"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>

                            {/* Likes & Comments */}
                            {(post.likes.length > 0 || post.comments.length > 0) && (
                              <div className="mt-2.5 space-y-1.5 rounded-[8px] bg-soft-2 p-2.5 text-[12px]">
                                {post.likes.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-1 text-link">
                                    <Heart className="h-3 w-3 shrink-0" />
                                    <span>{post.likes.map((l) => l.name || l.user).join("、")}</span>
                                  </div>
                                )}
                                {post.comments.map((c) => (
                                  <div key={c.id} className="group flex items-start justify-between gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setCommentTarget({ postId: post.id, replyTo: c.id, replyName: c.name || c.user })}
                                      className="text-left text-ink"
                                    >
                                      <span className="font-medium text-link">{c.name || c.user}</span>
                                      {c.replyTo && (
                                        <>
                                          <span className="mx-1 text-ink-3">回复</span>
                                          <span className="font-medium text-link">{c.replyTo.user}</span>
                                        </>
                                      )}
                                      : {formatEmojiString(c.text)}
                                    </button>
                                    {myUsername && c.user === myUsername && (
                                      <button
                                        type="button"
                                        onClick={() => void handleDeleteComment(post.id, c.id)}
                                        className="text-[11px] text-danger opacity-0 group-hover:opacity-100"
                                      >
                                        删除
                                      </button>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* Inline comment input */}
                            {commentTarget?.postId === post.id && (
                              <div className="mt-2 flex gap-1.5">
                                <input
                                  autoFocus
                                  value={commentDraft}
                                  onChange={(e) => setCommentDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") void handleSendComment(post.id);
                                  }}
                                  placeholder={commentTarget.replyName ? `回复 ${commentTarget.replyName}…` : "写下评论…"}
                                  className="h-8 flex-1 rounded-[7px] border border-line bg-field px-2.5 text-[12px] text-ink outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleSendComment(post.id)}
                                  className="flex h-8 items-center gap-1 rounded-[7px] px-3 text-[12px] font-medium"
                                  style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                                >
                                  <Send className="h-3 w-3" /> 发送
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </article>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Moments Composer Modal */}
      {composerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" onClick={() => setComposerOpen(false)}>
          <form
            data-testid="moments-composer-modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handlePublish(e)}
            className="pro-pop pro-shadow-pop w-full max-w-[520px] rounded-[14px] bg-elev p-5 text-ink"
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[15px] font-semibold">发布朋友圈</h3>
              <button type="button" onClick={() => setComposerOpen(false)} className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-2 hover:bg-soft">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-3 flex gap-1.5 text-[12px]">
              {[
                { id: "text" as const, label: "纯文字" },
                { id: "images" as const, label: "图文 (1-9张)" },
                { id: "link" as const, label: "分享链接" },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPostMode(m.id)}
                  className={`rounded-[7px] px-3 py-1 ${postMode === m.id ? "bg-accent-soft font-medium text-accent-ink" : "bg-soft text-ink-2"}`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <textarea
              data-testid="moments-composer-text"
              value={postText}
              onChange={(e) => setPostText(e.target.value)}
              rows={4}
              placeholder="这一刻的想法…"
              className="w-full rounded-[9px] border border-line bg-field p-3 text-[13px] text-ink outline-none"
            />

            {postMode === "images" && (
              <div className="mt-2.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex h-8 items-center gap-1.5 rounded-[7px] bg-soft px-3 text-[12px] text-ink"
                >
                  <ImageIcon className="h-3.5 w-3.5" /> 选择图片 ({postFiles.length}/9)
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) setPostFiles([...e.target.files].slice(0, 9));
                  }}
                />
              </div>
            )}

            {postMode === "link" && (
              <div className="mt-2.5 space-y-2">
                <div className="flex items-center gap-1.5 rounded-[8px] border border-line bg-field px-2.5">
                  <Link2 className="h-3.5 w-3.5 text-ink-3" />
                  <input
                    value={postLinkUrl}
                    onChange={(e) => setPostLinkUrl(e.target.value)}
                    placeholder="https://…"
                    className="h-8 flex-1 bg-transparent text-[12px] text-ink outline-none"
                  />
                </div>
                <input
                  value={postLinkTitle}
                  onChange={(e) => setPostLinkTitle(e.target.value)}
                  placeholder="链接标题"
                  className="h-8 w-full rounded-[8px] border border-line bg-field px-2.5 text-[12px] text-ink outline-none"
                />
              </div>
            )}

            {/* Visibility & Mentions */}
            <div className="mt-3 space-y-2 rounded-[10px] border border-line bg-soft-2 p-3 text-[12px]">
              <div className="flex items-center justify-between">
                <span className="text-ink-2">谁可以看</span>
                <select
                  value={visibilityKind}
                  onChange={(e) => setVisibilityKind(e.target.value as typeof visibilityKind)}
                  className="rounded-[6px] border border-line bg-panel px-2 py-1 text-[12px] text-ink"
                >
                  <option value="everyone">公开（所有朋友）</option>
                  <option value="only_me">私密（仅自己可见）</option>
                  <option value="visible_to">部分可见</option>
                  <option value="hidden_from">不给谁看</option>
                </select>
              </div>

              {(visibilityKind === "visible_to" || visibilityKind === "hidden_from") && (
                <div className="space-y-1.5">
                  <div className="text-[11px] text-ink-3">按标签选择：</div>
                  <div className="flex flex-wrap gap-1">
                    {(labelsQuery.data?.items ?? []).map((lbl) => {
                      const on = visibilityLabelIds.includes(lbl.id);
                      return (
                        <button
                          key={lbl.id}
                          type="button"
                          onClick={() => setVisibilityLabelIds((prev) => (on ? prev.filter((x) => x !== lbl.id) : [...prev, lbl.id]))}
                          className={`rounded px-2 py-0.5 text-[11px] ${on ? "bg-accent text-accent-fg" : "bg-panel text-ink-2"}`}
                        >
                          {lbl.name}
                        </button>
                      );
                    })}
                  </div>
                  <div className="text-[11px] text-ink-3">按联系人选择：</div>
                  <div className="flex max-h-[72px] flex-wrap gap-1 overflow-y-auto">
                    {friends.slice(0, 24).map((f) => {
                      const on = visibilityUsers.includes(f.username);
                      return (
                        <button
                          key={f.username}
                          type="button"
                          onClick={() => setVisibilityUsers((prev) => (on ? prev.filter((x) => x !== f.username) : [...prev, f.username]))}
                          className={`rounded px-2 py-0.5 text-[11px] ${on ? "bg-accent text-accent-fg" : "bg-panel text-ink-2"}`}
                        >
                          {f.displayName || f.username}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {visibilityKind !== "only_me" && (
                <div>
                  <div className="mb-1 text-[11px] text-ink-3">提醒谁看（@提及，最多 10 人）：</div>
                  <div className="flex max-h-[60px] flex-wrap gap-1 overflow-y-auto">
                    {friends.slice(0, 20).map((f) => {
                      const on = mentionUsers.includes(f.username);
                      return (
                        <button
                          key={f.username}
                          type="button"
                          onClick={() => setMentionUsers((prev) => (on ? prev.filter((x) => x !== f.username) : [...prev, f.username].slice(0, 10)))}
                          className={`rounded px-2 py-0.5 text-[11px] ${on ? "bg-accent-soft font-medium text-accent-ink" : "bg-panel text-ink-2"}`}
                        >
                          @{f.displayName || f.username}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setComposerOpen(false)} className="h-8 rounded-[7px] bg-soft px-3 text-[12px] text-ink-2">
                取消
              </button>
              <button
                type="submit"
                disabled={posting || (postMode === "text" && !postText.trim())}
                className="h-8 rounded-[7px] px-4 text-[12px] font-medium disabled:opacity-45"
                style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
              >
                {posting ? "发布中…" : "发布"}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
});
