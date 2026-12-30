import { useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, Download, FileText, Image as ImageIcon, Loader2, X } from "lucide-react";
import type { ChatHistoryItem, NativeMessage } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { avatarColor, avatarInitials, formatFileSize, formatMessageTimestamp, localizeChatHistoryKind, localizePreviewText } from "../lib/format.ts";
import { buildAssetContentPath, resolveDirectMediaUrl, resolveImageSrc } from "../lib/media-url.ts";
import { isDesktop, openExternalUrl, saveDesktopMediaAsset } from "../lib/tauri-bridge.ts";
import { useUiStore } from "../store/ui-store.ts";
import { EmojiText } from "./Avatar.tsx";

type Level = {
  title: string;
  items: ChatHistoryItem[];
  truncated: boolean;
};

function NestedMediaAttachment({ message, item }: { message: NativeMessage; item: ChatHistoryItem }) {
  const { connection } = useConnection();
  const showToast = useUiStore((s) => s.showToast);
  const openLightbox = useUiStore((s) => s.openLightbox);
  const [imgSrc, setImgSrc] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadOrDownload = async (asDownload: boolean) => {
    if (!connection || busy) return;
    setBusy(true);
    try {
      let assets = await connection.client.chatHistoryItemMedia(message.accountId, message.id, item.id);
      let ready = assets.items.find((a) => a.state === "available");
      if (!ready) {
        await connection.client.transferChatHistoryItemMedia(message.accountId, item.id, {
          messageId: message.id,
          assetId: null,
          quality: "best",
        });
        await new Promise((r) => setTimeout(r, 400));
        assets = await connection.client.chatHistoryItemMedia(message.accountId, message.id, item.id);
        ready = assets.items.find((a) => a.state === "available") ?? assets.items[0];
      }
      if (!ready) {
        showToast("已触发嵌套媒体下载，请稍后重试");
        return;
      }
      const filename = item.title || `nested-${item.id}.${item.fileExtension || (item.kind === "image" ? "jpg" : "bin")}`;
      if (asDownload) {
        if (isDesktop && connection.desktopSession) {
          const saved = await saveDesktopMediaAsset(connection.desktopSession.id, message.accountId, ready.id, filename);
          if (saved) showToast(`已保存：${filename}`);
        } else {
          const data = await connection.client.mediaContent(message.accountId, ready.id);
          const copy = new Uint8Array(data.bytes.byteLength);
          copy.set(data.bytes);
          const blob = new Blob([copy], { type: data.contentType });
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = filename;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 5000);
          showToast(`开始下载：${filename}`);
        }
        return;
      }
      const hubPath = buildAssetContentPath(message.accountId, ready.id, "original");
      const direct = resolveDirectMediaUrl(connection.mediaContext, hubPath);
      const src =
        direct ??
        (await resolveImageSrc(connection.mediaContext, `nested:${message.id}:${item.id}:${ready.id}`, hubPath, () =>
          connection.client.mediaContent(message.accountId, ready.id),
        ));
      if (src) {
        setImgSrc(src);
        openLightbox({
          items: [
            {
              id: `${message.id}-${item.id}`,
              title: item.title || "嵌套图片",
              senderName: item.senderName || "聊天记录",
              timestamp: item.sentAtText || formatMessageTimestamp(item.sentAt),
              thumbSrc: src,
              fullSrc: src,
              downloadName: filename,
              assetId: ready.id,
            },
          ],
          index: 0,
        });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "加载嵌套附件失败");
    } finally {
      setBusy(false);
    }
  };

  if (item.kind === "image") {
    return (
      <div className="mt-1.5 flex items-center gap-2">
        {imgSrc ? (
          <button type="button" onClick={() => void loadOrDownload(false)} className="overflow-hidden rounded-[6px] border border-line">
            <img src={imgSrc} alt={item.title || "嵌套图片"} className="max-h-[140px] max-w-[200px] object-cover" />
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void loadOrDownload(false)}
            className="flex items-center gap-1.5 rounded-[7px] border border-line bg-soft-2 px-3 py-1.5 text-[12px] text-ink hover:bg-soft"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImageIcon className="h-3.5 w-3.5 text-ink-2" />}
            <span>查看嵌套原图</span>
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => void loadOrDownload(true)}
          className="flex h-7 items-center gap-1 rounded-[7px] bg-soft px-2 text-[11px] text-ink-2 hover:text-ink"
        >
          <Download className="h-3 w-3" /> 下载
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void loadOrDownload(true)}
      className="mt-1.5 flex w-full max-w-[300px] items-center gap-2.5 rounded-[8px] border border-line bg-soft-2 px-3 py-2 text-left hover:bg-soft"
    >
      <FileText className="h-4 w-4 shrink-0 text-accent-ink" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium text-ink">{item.title || localizeChatHistoryKind(item.kind)}</div>
        <div className="tnum text-[11px] text-ink-3">{formatFileSize(item.advertisedByteLength) || "点击下载附件"}</div>
      </div>
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-3" /> : <Download className="h-3.5 w-3.5 text-ink-3" />}
    </button>
  );
}

export function ForwardDrawer() {
  const drawer = useUiStore((s) => s.forwardDrawer);
  const closeForwardDrawer = useUiStore((s) => s.closeForwardDrawer);

  const [levels, setLevels] = useState<Level[]>([]);

  useEffect(() => {
    if (!drawer) {
      setLevels([]);
      return;
    }
    setLevels([
      {
        title: drawer.history.title?.trim() || "聊天记录",
        items: drawer.history.items,
        truncated: drawer.history.truncated,
      },
    ]);
  }, [drawer]);

  if (!drawer || levels.length === 0) return null;

  const current = levels[levels.length - 1];
  const depth = levels.length;

  const pushLevel = (item: ChatHistoryItem) => {
    setLevels((prev) => [
      ...prev,
      {
        title: item.title?.trim() || "嵌套聊天记录",
        items: item.items ?? [],
        truncated: false,
      },
    ]);
  };

  return (
    <>
      <div data-testid="forward-drawer-backdrop" onClick={closeForwardDrawer} className="fixed inset-0 z-50 bg-[var(--overlay)]" />
      <aside
        data-testid="forward-drawer"
        className="pro-drawer-in pro-shadow-pop fixed top-2.5 right-2.5 bottom-2.5 z-50 flex w-[460px] max-w-[calc(100vw-20px)] flex-col overflow-hidden rounded-[14px] bg-panel"
      >
        <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-line px-4">
          {depth > 1 && (
            <button
              type="button"
              data-testid="forward-drawer-back"
              onClick={() => setLevels((prev) => prev.slice(0, -1))}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] text-ink-2 hover:bg-soft hover:text-ink"
              title="返回上一层"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
          )}
          <h3 className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink">
            <EmojiText text={current.title} />
          </h3>
          <span data-testid="forward-drawer-level" className="tnum shrink-0 rounded-[4px] bg-accent-soft px-1.5 py-0.5 text-[11px] font-medium text-accent-ink">
            第 {depth} 层
          </span>
          <button
            type="button"
            data-testid="forward-drawer-close"
            onClick={closeForwardDrawer}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] text-ink-2 hover:bg-soft hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Breadcrumb trail */}
        {levels.length > 1 && (
          <div className="flex flex-wrap items-center gap-1 border-b border-line bg-soft-2 px-4 py-2 text-[12px] text-ink-3">
            {levels.map((lvl, idx) => (
              <span key={`${lvl.title}-${idx}`} className="flex items-center gap-1">
                {idx > 0 && <ChevronRight className="h-3 w-3" />}
                {idx < levels.length - 1 ? (
                  <button
                    type="button"
                    data-testid={`forward-crumb-${idx}`}
                    onClick={() => setLevels((prev) => prev.slice(0, idx + 1))}
                    className="max-w-[140px] truncate text-link hover:underline"
                  >
                    {lvl.title}
                  </button>
                ) : (
                  <span className="max-w-[160px] truncate font-medium text-ink-2">{lvl.title}</span>
                )}
              </span>
            ))}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2 select-text">
          <div className="flex items-center justify-between border-b border-line pb-2 text-[12px] text-ink-3">
            <span>共 {current.items.length} 条记录</span>
            {current.truncated && <span>部分超限条目已截断</span>}
          </div>

          {current.items.length === 0 ? (
            <div className="py-12 text-center text-[13px] text-ink-3">此层级暂无可读记录</div>
          ) : (
            <div className="divide-y divide-line">
              {current.items.map((item) => {
                const name = item.senderName?.trim() || "成员";
                const time = item.sentAtText || formatMessageTimestamp(item.sentAt);
                return (
                  <div key={item.id} className="flex gap-2.5 py-3">
                    <span
                      className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[6px] text-[13px] font-medium text-white"
                      style={{ backgroundColor: avatarColor(name) }}
                    >
                      {avatarInitials(name)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex items-center justify-between gap-2 text-[12px] text-ink-3">
                        <span className="truncate font-medium text-ink-2">{name}</span>
                        {time && <time className="tnum shrink-0 text-[11px]">{time}</time>}
                      </div>

                      {item.kind === "chat_history" ? (
                        <button
                          type="button"
                          data-testid={`nested-forward-${item.id}`}
                          onClick={() => pushLevel(item)}
                          className="mt-1 block w-full max-w-[320px] overflow-hidden rounded-[9px] border border-line bg-soft-2 text-left transition hover:bg-soft"
                        >
                          <div className="px-3 py-2">
                            <div className="truncate text-[13px] font-medium text-ink">{item.title || "嵌套聊天记录"}</div>
                            <div className="mt-1 space-y-0.5 text-[12px] text-ink-2">
                              {(item.items ?? []).slice(0, 3).map((sub) => (
                                <div key={sub.id} className="truncate">
                                  {sub.senderName ? `${sub.senderName}: ` : ""}
                                  {localizePreviewText(sub.text || sub.title) || localizeChatHistoryKind(sub.kind)}
                                </div>
                              ))}
                              {item.unavailable && <div className="text-ink-3">({item.unavailable})</div>}
                            </div>
                          </div>
                          <div className="flex items-center justify-between border-t border-line px-3 py-1 text-[11px] text-ink-3">
                            <span>点击展开下钻 ({item.items?.length ?? 0} 条)</span>
                            <ChevronRight className="h-3 w-3" />
                          </div>
                        </button>
                      ) : item.kind === "image" || item.kind === "file" || item.kind === "video" ? (
                        <NestedMediaAttachment message={drawer.message} item={item} />
                      ) : item.kind === "link" && item.url ? (
                        <button
                          type="button"
                          onClick={() => void openExternalUrl(item.url!)}
                          className="mt-1 block w-full max-w-[320px] rounded-[8px] border border-line bg-soft-2 px-3 py-2 text-left hover:bg-soft"
                        >
                          <div className="text-[13px] font-medium text-link">{item.title || item.url}</div>
                          {item.text && <div className="mt-0.5 text-[12px] text-ink-2">{item.text}</div>}
                        </button>
                      ) : (
                        <div className="whitespace-pre-wrap break-words text-[14px] leading-[1.55] text-ink">
                          <EmojiText text={localizePreviewText(item.text || item.title) || localizeChatHistoryKind(item.kind)} />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
