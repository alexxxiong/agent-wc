import { memo, useEffect, useState } from "react";
import { ArrowLeftRight, ChevronRight, Download, FileText, Gift, Languages, Link2, Loader2, MapPin, Mic, Play, Square, UserRound } from "lucide-react";
import { isPatMessage, isSystemMessageType, WECHAT_APP_SUBTYPE, WECHAT_MESSAGE_TYPE, type NativeMessage } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { formatEmojiString } from "../lib/emoji.ts";
import { formatFileSize, localizeCallOutcome, localizeChatHistoryKind, localizeMessageSummary, localizePreviewText } from "../lib/format.ts";
import { buildMessageImagePath, resolveDirectMediaUrl, resolveImageSrc, resolveStreamableAssetUrl } from "../lib/media-url.ts";
import { isDesktop, openExternalUrl, saveDesktopDownload } from "../lib/tauri-bridge.ts";
import { isRawWechatId, resolveMessageSenderName } from "../lib/thread-organization.ts";
import { useComposerStore } from "../store/composer-store.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore } from "../store/ui-store.ts";
import { EmojiText, ProAvatar } from "./Avatar.tsx";

function ImageBubble({
  message,
  senderName,
  onOpenLightbox,
}: {
  message: NativeMessage;
  senderName: string;
  onOpenLightbox: (thumb: string, full: string) => void;
}) {
  const { connection } = useConnection();
  const thumbPath = buildMessageImagePath(message.accountId, message.id, "thumbnail");
  const fullPath = buildMessageImagePath(message.accountId, message.id, "original");
  const directThumb = connection ? resolveDirectMediaUrl(connection.mediaContext, thumbPath) : null;
  const directFull = connection ? resolveDirectMediaUrl(connection.mediaContext, fullPath) : null;

  const [thumbSrc, setThumbSrc] = useState<string | null>(directThumb);
  const [loading, setLoading] = useState(!directThumb);

  useEffect(() => {
    if (directThumb) {
      setThumbSrc(directThumb);
      setLoading(false);
      return;
    }
    if (!connection) return;
    let cancelled = false;
    setLoading(true);
    void resolveImageSrc(connection.mediaContext, `msg-img:thumb:${message.accountId}:${message.id}`, thumbPath, () =>
      connection.client.messageImage(message.accountId, message.id, { quality: "best" }),
    ).then((url) => {
      if (!cancelled) {
        setThumbSrc(url);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [connection, directThumb, message.accountId, message.id, thumbPath]);

  const handleClick = async () => {
    if (directThumb && directFull) {
      onOpenLightbox(directThumb, directFull);
      return;
    }
    if (!connection) return;
    const full =
      (await resolveImageSrc(connection.mediaContext, `msg-img:orig:${message.accountId}:${message.id}`, fullPath, () =>
        connection.client.messageImage(message.accountId, message.id, { quality: "best" }),
      )) ?? thumbSrc;
    if (full) onOpenLightbox(thumbSrc ?? full, full);
  };

  return (
    <button
      type="button"
      data-testid={`image-msg-${message.id}`}
      onClick={() => void handleClick()}
      className="group relative block max-w-[260px] overflow-hidden rounded-[8px] border border-line bg-soft-2 transition hover:brightness-[0.97]"
      title={`查看 ${senderName} 发送的原图`}
    >
      {thumbSrc ? (
        <img
          src={thumbSrc}
          alt={message.body || "图片消息"}
          loading="lazy"
          decoding="async"
          className="max-h-[240px] min-h-[96px] min-w-[120px] object-cover"
        />
      ) : (
        <div className="flex h-[130px] w-[180px] items-center justify-center text-[12px] text-ink-3">
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "[图片]"}
        </div>
      )}
    </button>
  );
}

function VideoBubble({ message }: { message: NativeMessage }) {
  const { connection } = useConnection();
  const [streamUrl, setStreamUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handlePlay = async () => {
    if (!connection || loading) return;
    setLoading(true);
    setError(null);
    try {
      const assets = await connection.client.mediaAssets(message.accountId, message.id);
      const video = assets.items.find((a) => a.state === "available") ?? assets.items[0];
      if (!video) {
        setError("视频尚未缓存，正在请求下载…");
        await connection.client.transferMedia(message.accountId, {
          messageId: message.id,
          assetId: null,
          quality: "best",
        });
        return;
      }
      const url = await resolveStreamableAssetUrl(connection.mediaContext, message.accountId, video.id, "original");
      if (url) setStreamUrl(url);
      else setError("无法解析视频流地址");
    } catch (err) {
      setError(err instanceof Error ? err.message : "视频加载失败");
    } finally {
      setLoading(false);
    }
  };

  if (streamUrl) {
    return (
      <div className="overflow-hidden rounded-[10px] border border-line bg-black">
        <video src={streamUrl} controls autoPlay className="max-h-[280px] max-w-[320px]" />
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void handlePlay()}
      className="flex h-[136px] w-[220px] flex-col items-center justify-center gap-2 rounded-[10px] border border-line bg-[#18181b] text-white transition hover:brightness-110"
    >
      <span className="grid h-11 w-11 place-items-center rounded-full bg-white/20">
        {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Play className="ml-0.5 h-5 w-5 fill-white" />}
      </span>
      <span className="text-[12px] text-white/80">{error || "点击流式播放视频"}</span>
    </button>
  );
}

function VoiceBubble({ message, outgoing }: { message: NativeMessage; outgoing: boolean }) {
  const { connection } = useConnection();
  const showToast = useUiStore((s) => s.showToast);
  const [playing, setPlaying] = useState(false);
  const [audioEl, setAudioEl] = useState<HTMLAudioElement | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [localTranscript, setLocalTranscript] = useState<string | null>(message.transcript?.text ?? null);

  useEffect(() => {
    if (message.transcript?.text) setLocalTranscript(message.transcript.text);
  }, [message.transcript?.text]);

  useEffect(() => {
    return () => {
      audioEl?.pause();
    };
  }, [audioEl]);

  const handleTogglePlay = async () => {
    if (playing && audioEl) {
      audioEl.pause();
      setPlaying(false);
      return;
    }
    if (!connection) return;
    try {
      const assets = await connection.client.mediaAssets(message.accountId, message.id);
      const voice = assets.items.find((a) => a.state === "available") ?? assets.items[0];
      if (!voice) {
        await connection.client.transferMedia(message.accountId, {
          messageId: message.id,
          assetId: null,
          quality: "best",
        });
        showToast("正在拉取语音文件…");
        return;
      }
      const url = await resolveStreamableAssetUrl(connection.mediaContext, message.accountId, voice.id, "original");
      if (!url) {
        showToast("语音流地址暂不可用");
        return;
      }
      const el = new Audio(url);
      el.onended = () => setPlaying(false);
      el.onerror = () => setPlaying(false);
      setAudioEl(el);
      await el.play();
      setPlaying(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "语音播放失败");
    }
  };

  const handleTranscribe = async () => {
    if (!connection || transcribing) return;
    setTranscribing(true);
    try {
      const res = await connection.client.transcribeMessage(message.accountId, message.id);
      if (res.text) setLocalTranscript(res.text);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "语音转文字失败");
    } finally {
      setTranscribing(false);
    }
  };

  return (
    <div className={`flex flex-col gap-1.5 ${outgoing ? "items-end" : "items-start"}`}>
      <div className={`flex items-center gap-2 ${outgoing ? "flex-row-reverse" : ""}`}>
        <button
          type="button"
          onClick={() => void handleTogglePlay()}
          className={`pro-bubble flex min-w-[116px] items-center gap-2.5 ${outgoing ? "pro-bubble-out flex-row-reverse" : "pro-bubble-in"}`}
        >
          {playing ? <Square className="h-3.5 w-3.5 fill-current" /> : <Mic className="h-4 w-4" />}
          <span className="flex h-4 items-center gap-[2px]">
            {[6, 12, 9, 14, 8, 11, 6].map((h, i) => (
              <span key={i} style={{ height: h }} className={`w-[2px] rounded-full bg-current opacity-75 ${playing ? "animate-pulse" : ""}`} />
            ))}
          </span>
          <span className="tnum text-[12px] opacity-80">{localizePreviewText(message.body) || "语音"}</span>
        </button>
        {!localTranscript && (
          <button
            type="button"
            onClick={() => void handleTranscribe()}
            disabled={transcribing}
            className="rounded-[6px] px-2 py-0.5 text-[11px] text-ink-3 hover:bg-soft hover:text-ink-2"
          >
            {transcribing ? "转换中…" : "转文字"}
          </button>
        )}
      </div>
      {localTranscript && (
        <div className="max-w-[420px] rounded-[8px] border border-line bg-panel px-3 py-1.5 text-[13px] leading-[1.55] text-ink">
          <div className="mb-0.5 text-[11px] text-ink-3">语音转文字</div>
          <div>{localTranscript}</div>
        </div>
      )}
    </div>
  );
}

function FileCard({ message }: { message: NativeMessage }) {
  const { connection } = useConnection();
  const showToast = useUiStore((s) => s.showToast);
  const [downloading, setDownloading] = useState(false);

  const filename =
    (message.summary?.kind === "file_upload" && message.summary.filename) || message.body?.replace(/^\[(文件|File|File uploading)\]\s*/i, "") || "未命名文件";
  const ext = filename.includes(".") ? filename.split(".").pop()?.slice(0, 4).toUpperCase() : "FILE";

  const handleDownload = async () => {
    if (!connection || downloading) return;
    setDownloading(true);
    try {
      const bundle = await connection.client.createMessageDownload(message.accountId, {
        messageIds: [message.id],
        sourceThreadId: message.threadId,
        quality: "original",
      });
      // Poll briefly until ready
      let current = bundle;
      for (let i = 0; i < 20 && current.state !== "ready" && current.state !== "failed"; i += 1) {
        await new Promise((r) => setTimeout(r, 300));
        current = await connection.client.messageDownload(message.accountId, bundle.id);
      }
      if (current.state !== "ready") {
        showToast("文件下载任务已提交，请稍后重试保存");
        return;
      }
      if (isDesktop && connection.desktopSession) {
        const saved = await saveDesktopDownload(connection.desktopSession.id, message.accountId, current.id, filename);
        if (saved) showToast(`已保存：${filename}`);
      } else {
        const stream = await connection.client.messageDownloadContentStream(message.accountId, current.id);
        const chunks: BlobPart[] = [];
        for await (const chunk of stream.stream) {
          const copy = new Uint8Array(chunk.byteLength);
          copy.set(chunk);
          chunks.push(copy);
        }
        const blob = new Blob(chunks, { type: stream.contentType });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        showToast(`开始下载：${filename}`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "下载文件失败");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleDownload()}
      className="block w-[256px] overflow-hidden rounded-[10px] border border-line bg-bub-in text-left text-bub-in-ink transition hover:brightness-[0.98]"
    >
      <div className="flex items-center gap-3 px-3.5 py-3">
        <div className="grid h-11 w-9 shrink-0 place-items-end justify-center rounded-[5px] bg-[#3b6fd8] pb-1.5 text-[11px] font-bold text-white">{ext}</div>
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-[14px] leading-[19px] font-medium">{filename}</div>
          <div className="tnum mt-1 flex items-center gap-1 text-[11px] text-ink-3">
            {downloading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
            <span>{downloading ? "准备下载…" : "点击下载保存"}</span>
          </div>
        </div>
      </div>
      <div className="border-t border-line px-3.5 py-1.5 text-[11px] text-ink-3">文件</div>
    </button>
  );
}

export const MessageBubble = memo(function MessageBubble({
  message,
  senderName,
  showSenderName,
  isSelected,
  multiSelectMode,
  onToggleSelect,
  onContextMenu,
  onOpenImageLightbox,
}: {
  message: NativeMessage;
  senderName: string;
  showSenderName: boolean;
  isSelected: boolean;
  multiSelectMode: boolean;
  onToggleSelect: (id: string) => void;
  onContextMenu: (e: React.MouseEvent, message: NativeMessage) => void;
  onOpenImageLightbox: (message: NativeMessage, thumb: string, full: string) => void;
}) {
  const openForwardDrawer = useUiStore((s) => s.openForwardDrawer);
  const openTransferModal = useUiStore((s) => s.openTransferModal);
  const openRedPacketModal = useUiStore((s) => s.openRedPacketModal);
  const setMiniProgramModalAppId = useUiStore((s) => s.setMiniProgramModalAppId);
  const setArticleModal = useUiStore((s) => s.setArticleModal);
  const setGroupNoteModal = useUiStore((s) => s.setGroupNoteModal);
  const showToast = useUiStore((s) => s.showToast);
  const { connection, activeAccountId } = useConnection();
  const recalledText = useComposerStore((s) => s.recalledTextByMessageId[message.id]);
  const setDraft = useComposerStore((s) => s.setDraft);

  const handlePatAvatar = async () => {
    if (!connection || !activeAccountId || !message.senderId) return;
    try {
      await connection.client.sendPat(
        activeAccountId,
        { kind: "pat", threadId: message.threadId, userId: message.senderId, referenceMessageId: message.id },
        `pat-${crypto.randomUUID()}`,
      );
      showToast(`已拍了拍 ${senderName}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "拍一拍失败");
    }
  };

  const outgoing = message.direction === "outgoing";

  // 1. Recalled message notice with one-click "重新编辑"
  if (message.recall) {
    const rawNotice = message.recall.replacementText;
    const notice = rawNotice ? localizePreviewText(rawNotice) : outgoing ? "你撤回了一条消息" : `${senderName}撤回了一条消息`;
    return (
      <div data-testid={`recalled-msg-${message.id}`} className="my-3 text-center text-[12px] text-ink-3">
        <span>{notice}</span>
        {outgoing && recalledText && (
          <button
            type="button"
            data-testid={`reedit-btn-${message.id}`}
            onClick={() => setDraft(message.threadId, recalledText)}
            className="ml-2 font-medium text-link hover:underline"
          >
            重新编辑
          </button>
        )}
      </div>
    );
  }

  // 2. Pat or system notice
  if (isPatMessage(message) || isSystemMessageType(message.type)) {
    return (
      <div className="my-3 text-center text-[12px] text-ink-3">
        <EmojiText text={localizePreviewText(message.body) || "系统消息"} />
      </div>
    );
  }

  const renderBody = () => {
    // 49/19 Combined forward chat history -> opens 460px right slide-out drawer
    if (message.chatHistory || (message.type === WECHAT_MESSAGE_TYPE.APP && message.appMessageType === WECHAT_APP_SUBTYPE.CHAT_HISTORY)) {
      const history = message.chatHistory ?? { title: message.body || "聊天记录", items: [], truncated: false };
      const title = history.title?.trim() || "聊天记录";
      return (
        <button
          type="button"
          data-testid={`forward-card-${message.id}`}
          onClick={() => openForwardDrawer({ message, history })}
          className="block w-[264px] overflow-hidden rounded-[10px] border border-line bg-bub-in text-left text-bub-in-ink transition hover:brightness-[0.98]"
        >
          <div className="px-3.5 py-2.5">
            <div className="truncate text-[14px] font-medium">
              <EmojiText text={title} />
            </div>
            <div className="mt-1.5 space-y-0.5 text-[12px] leading-[18px] text-ink-2">
              {history.items.slice(0, 4).map((item) => (
                <div key={item.id} className="truncate">
                  {item.senderName ? `${item.senderName}: ` : ""}
                  {formatEmojiString(localizePreviewText(item.text || item.title) || localizeChatHistoryKind(item.kind))}
                </div>
              ))}
              {history.items.length === 0 && <div>点击查看合并转发记录</div>}
            </div>
          </div>
          <div className="flex items-center justify-between border-t border-line px-3.5 py-1.5 text-[11px] text-ink-3">
            <span>聊天记录 ({history.items.length} 条)</span>
            <ChevronRight className="h-3 w-3" />
          </div>
        </button>
      );
    }

    // Transfer card (49/2000) -> opens real accept/refuse dialog
    if (message.summary?.kind === "transfer" || (message.type === WECHAT_MESSAGE_TYPE.APP && message.appMessageType === WECHAT_APP_SUBTYPE.TRANSFER)) {
      const transfer = message.summary?.kind === "transfer" ? message.summary : null;
      const done =
        transfer?.status === "accepted" || transfer?.status === "accepted_delayed" || transfer?.status === "rejected" || transfer?.status === "expired";
      const statusLabel =
        transfer?.status === "accepted" || transfer?.status === "accepted_delayed"
          ? "已收款"
          : transfer?.status === "rejected"
            ? "已退还"
            : transfer?.status === "expired"
              ? "已过期"
              : outgoing
                ? "等待对方收款"
                : "请收款";
      return (
        <button
          type="button"
          data-testid={`transfer-card-${message.id}`}
          onClick={() => openTransferModal(message)}
          className={`pro-transfer-card block w-[256px] overflow-hidden rounded-[10px] text-left transition hover:brightness-[0.98] ${
            done ? "pro-money-done" : ""
          }`}
        >
          <div className="flex items-center gap-3 px-3.5 py-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/20">
              <ArrowLeftRight className="h-4 w-4 text-white" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="tnum truncate text-[15px] font-medium text-white">{transfer?.amountText || message.body || "微信转账"}</div>
              <div className="truncate text-[12px] text-white/85">{transfer?.memo || statusLabel}</div>
            </div>
          </div>
          <div className="flex items-center justify-between border-t border-white/20 px-3.5 py-1.5 text-[11px] text-white/85">
            <span>微信转账</span>
            <span>{statusLabel}</span>
          </div>
        </button>
      );
    }

    // Red packet card (49/2001) -> opens real openRedPacket / detail modal
    if (message.summary?.kind === "red_packet" || (message.type === WECHAT_MESSAGE_TYPE.APP && message.appMessageType === WECHAT_APP_SUBTYPE.RED_PACKET)) {
      const rp = message.summary?.kind === "red_packet" ? message.summary : null;
      const done = rp?.status === "opened" || rp?.status === "all_opened" || rp?.status === "expired";
      const statusText = rp?.status === "opened" ? "已领取" : rp?.status === "all_opened" ? "已被领完" : rp?.status === "expired" ? "已过期" : "领取红包";
      return (
        <button
          type="button"
          data-testid={`red-packet-card-${message.id}`}
          onClick={() => openRedPacketModal(message)}
          className={`pro-packet-card block w-[256px] overflow-hidden rounded-[10px] text-left transition hover:brightness-[0.98] ${
            done ? "pro-money-done" : ""
          }`}
        >
          <div className="flex items-center gap-3 px-3.5 py-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[7px] bg-[#ffd27a] text-[#d8402f]">
              <Gift className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-medium text-white">{rp?.greeting || message.body || "恭喜发财，大吉大利"}</div>
              <div className="truncate text-[12px] text-white/85">{statusText}</div>
            </div>
          </div>
          <div className="border-t border-white/20 px-3.5 py-1.5 text-[11px] text-white/85">微信红包</div>
        </button>
      );
    }

    // Image
    if (message.type === WECHAT_MESSAGE_TYPE.IMAGE) {
      return <ImageBubble message={message} senderName={senderName} onOpenLightbox={(thumb, full) => onOpenImageLightbox(message, thumb, full)} />;
    }

    // Video
    if (message.type === WECHAT_MESSAGE_TYPE.VIDEO || message.type === WECHAT_MESSAGE_TYPE.SHORT_VIDEO) {
      return <VideoBubble message={message} />;
    }

    // Voice
    if (message.type === WECHAT_MESSAGE_TYPE.VOICE) {
      return <VoiceBubble message={message} outgoing={outgoing} />;
    }

    // File
    if (
      message.type === WECHAT_MESSAGE_TYPE.APP &&
      (message.appMessageType === WECHAT_APP_SUBTYPE.FILE || message.appMessageType === WECHAT_APP_SUBTYPE.FILE_VARIANT)
    ) {
      return <FileCard message={message} />;
    }

    // Link / OA article / Channels / Mini Program
    if (message.link || message.summary?.kind === "mini_program" || message.summary?.kind === "channels_live") {
      const title =
        message.link?.title ||
        (message.summary?.kind === "mini_program" ? message.summary.title : undefined) ||
        (message.summary?.kind === "channels_live" ? message.summary.title : undefined) ||
        message.body ||
        "分享卡片";
      const desc = message.link?.description || (message.summary?.kind === "mini_program" ? message.summary.description : undefined) || "";
      const url = message.link?.url;
      const footerLabel =
        message.summary?.kind === "mini_program"
          ? `小程序 · ${message.summary.appName || ""}`
          : message.summary?.kind === "channels_live"
            ? "视频号直播"
            : message.link?.sourceName || "链接分享";
      const isMpArticle = Boolean(url && url.includes("mp.weixin.qq.com"));
      const miniAppId = message.summary?.kind === "mini_program" ? message.summary.appName || null : null;
      return (
        <button
          type="button"
          onClick={() => {
            if (miniAppId) setMiniProgramModalAppId(miniAppId);
            else if (isMpArticle) setArticleModal({ source: { kind: "message", messageId: message.id }, title });
            else if (url) void openExternalUrl(url);
          }}
          className="block w-[264px] overflow-hidden rounded-[10px] border border-line bg-bub-in text-left text-bub-in-ink transition hover:brightness-[0.98]"
        >
          <div className="px-3.5 py-2.5">
            <div className="line-clamp-2 text-[14px] leading-[19px] font-medium">{title}</div>
            {desc && <div className="mt-1 line-clamp-2 text-[12px] text-ink-2">{desc}</div>}
          </div>
          <div className="flex items-center gap-1.5 border-t border-line px-3.5 py-1.5 text-[11px] text-ink-3">
            <Link2 className="h-3 w-3 shrink-0" />
            <span className="truncate">{footerLabel}</span>
          </div>
        </button>
      );
    }

    // Location card
    if (message.type === WECHAT_MESSAGE_TYPE.LOCATION && message.location) {
      return (
        <div className="w-[248px] overflow-hidden rounded-[10px] border border-line bg-bub-in text-bub-in-ink">
          <div className="flex items-start gap-2.5 px-3.5 py-3">
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-accent-ink" />
            <div className="min-w-0">
              <div className="truncate text-[14px] font-medium">{message.location.name || "位置"}</div>
              {message.location.address && <div className="mt-0.5 line-clamp-2 text-[12px] text-ink-2">{message.location.address}</div>}
            </div>
          </div>
          <div className="border-t border-line px-3.5 py-1.5 text-[11px] text-ink-3">位置</div>
        </div>
      );
    }

    // Contact card
    if (message.summary?.kind === "contact_card") {
      return (
        <div className="w-[240px] overflow-hidden rounded-[10px] border border-line bg-bub-in text-bub-in-ink">
          <div className="flex items-center gap-3 px-3.5 py-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[6px] bg-soft text-ink-2">
              <UserRound className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14px] font-medium">{message.summary.nickname || message.summary.username || "名片"}</div>
              {message.summary.organization && <div className="truncate text-[12px] text-ink-2">{message.summary.organization}</div>}
            </div>
          </div>
          <div className="border-t border-line px-3.5 py-1.5 text-[11px] text-ink-3">个人名片</div>
        </div>
      );
    }

    // Group Note (接龙)
    if (message.body?.startsWith("#接龙")) {
      return (
        <div className={`pro-bubble select-text ${outgoing ? "pro-bubble-out" : "pro-bubble-in"}`}>
          <EmojiText text={message.body} />
          <button
            type="button"
            onClick={() => setGroupNoteModal({ threadId: message.threadId, joinMessageId: message.id })}
            className="mt-2 block rounded-[6px] bg-soft px-2.5 py-1 text-[11px] font-medium text-accent-ink hover:opacity-90"
          >
            参与接龙
          </button>
        </div>
      );
    }

    // Call summary bubble
    if (message.summary?.kind === "call") {
      const mediaLabel = message.summary.media === "video" ? "视频通话" : message.summary.media === "voice" ? "语音通话" : "通话";
      const outcomeText = localizeCallOutcome(message.summary);
      return (
        <div className={`pro-bubble select-text ${outgoing ? "pro-bubble-out" : "pro-bubble-in"}`}>
          <span className="font-medium">[{mediaLabel}]</span> {outcomeText}
        </div>
      );
    }

    // Template notification / Official Account articles / Note / Split bill / Group announcement
    if (
      message.summary &&
      (message.summary.kind === "template_notification" ||
        message.summary.kind === "official_account_articles" ||
        message.summary.kind === "note" ||
        message.summary.kind === "split_bill" ||
        message.summary.kind === "location_sharing" ||
        message.summary.kind === "group_announcement")
    ) {
      const localized = message.body ? localizePreviewText(message.body) : localizeMessageSummary(message.summary, message.direction);
      return (
        <div className={`pro-bubble select-text ${outgoing ? "pro-bubble-out" : "pro-bubble-in"}`}>
          <EmojiText text={localized} />
        </div>
      );
    }

    // Default: Text / Quote reply / Sticker fallback
    const bodyText = localizePreviewText(message.body) || (message.type === WECHAT_MESSAGE_TYPE.STICKER ? "[动画表情]" : "[暂不支持的消息]");
    return (
      <div className={`pro-bubble select-text ${outgoing ? "pro-bubble-out" : "pro-bubble-in"}`}>
        <EmojiText text={bodyText} />
      </div>
    );
  };

  return (
    <div
      data-testid={`msg-row-${message.id}`}
      onContextMenu={(e) => onContextMenu(e, message)}
      onClick={() => {
        if (multiSelectMode) onToggleSelect(message.id);
      }}
      className={`mt-3 flex items-start gap-2.5 ${outgoing ? "flex-row-reverse" : ""} ${
        multiSelectMode ? "cursor-pointer rounded-[10px] px-2 py-1 hover:bg-soft-2" : ""
      }`}
    >
      {multiSelectMode && (
        <input
          type="checkbox"
          checked={isSelected}
          onChange={() => onToggleSelect(message.id)}
          onClick={(e) => e.stopPropagation()}
          className="mt-2.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
        />
      )}

      <div onDoubleClick={() => void handlePatAvatar()} title="双击头像拍一拍" className="cursor-pointer">
        <ProAvatar
          accountId={message.accountId}
          username={message.senderId}
          roomId={showSenderName ? message.threadId : undefined}
          name={senderName}
          size={36}
          radius={6}
          isOwn={outgoing}
        />
      </div>

      <div className={`flex min-w-0 max-w-[min(560px,68%)] flex-col gap-1 ${outgoing ? "items-end" : "items-start"}`}>
        {showSenderName && !outgoing && <span className="text-[12px] leading-[16px] text-ink-3">{senderName}</span>}

        {renderBody()}

        {/* Quote / Partial quote chip below bubble */}
        {message.quote &&
          (() => {
            const rawQuoteSender = message.quote.senderName?.trim() || "";
            const quoteSender =
              rawQuoteSender && isRawWechatId(rawQuoteSender)
                ? resolveMessageSenderName(rawQuoteSender, {
                    contactsById: useEntityStore.getState().contactsById,
                    threadsById: useEntityStore.getState().threadsById,
                    resolvedPeerNames: useEntityStore.getState().resolvedPeerNames,
                  })
                : rawQuoteSender;
            return (
              <div className="flex max-w-full items-start gap-1.5 rounded-[6px] bg-quote px-2.5 py-1 text-[12px] leading-[17px] text-ink-2">
                {message.quote.partial && (
                  <span className="shrink-0 rounded-[4px] bg-accent-soft px-1 text-[11px] leading-[16px] text-accent-ink">部分引用</span>
                )}
                <span className="line-clamp-2">
                  {quoteSender ? `${quoteSender}: ` : ""}
                  {formatEmojiString(localizePreviewText(message.quote.partial?.text || message.quote.embeddedText) || "[消息]")}
                </span>
              </div>
            );
          })()}

        {/* Inline translation card */}
        {message.translation?.text && (
          <div className="max-w-full rounded-[8px] border border-line bg-panel px-3 py-1.5 text-[13px] leading-[1.5] text-ink">
            <div className="mb-0.5 flex items-center gap-1 text-[11px] text-ink-3">
              <Languages className="h-3 w-3" />
              <span>翻译 ({message.translation.to || "zh_CN"})</span>
            </div>
            <div>{message.translation.text}</div>
          </div>
        )}
      </div>
    </div>
  );
});

export function formatFileCardMeta(size?: number | bigint): string {
  return formatFileSize(size);
}
export { FileText };
