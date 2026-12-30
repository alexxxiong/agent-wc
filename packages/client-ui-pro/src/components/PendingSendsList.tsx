import { memo } from "react";
import { Loader2 } from "lucide-react";
import type { PendingSendItem } from "../lib/pending-reconcile.ts";
import { EmojiText, ProAvatar } from "./Avatar.tsx";

export const PendingSendsList = memo(function PendingSendsList({
  accountId,
  ownUsername,
  ownDisplayName,
  items,
  onDismiss,
}: {
  accountId: string | null;
  ownUsername?: string | null;
  ownDisplayName?: string | null;
  items: PendingSendItem[];
  onDismiss: (localId: string) => void;
}) {
  if (!items.length) return null;

  return (
    <div data-testid="pending-sends-container" className="pb-1">
      {items.map((pending) => (
        <div
          key={pending.localId}
          data-testid={`pending-send-${pending.localId}`}
          data-pending-status={pending.status}
          className="mt-3 flex flex-row-reverse items-start gap-2.5"
        >
          <ProAvatar accountId={accountId} username={ownUsername} name={ownDisplayName || "我"} size={36} radius={6} isOwn />
          <div className="flex min-w-0 max-w-[min(560px,68%)] flex-col items-end gap-1">
            <div className="flex flex-row-reverse items-center gap-2">
              {pending.previewUrl ? (
                <div className="overflow-hidden rounded-[8px] border border-line bg-soft-2 opacity-85">
                  <img src={pending.previewUrl} alt={pending.fileName || "图片"} className="max-h-[200px] max-w-[240px] object-cover" />
                </div>
              ) : (
                <div className={`pro-bubble pro-bubble-out ${pending.status === "sending" ? "opacity-90" : "opacity-75"}`}>
                  <EmojiText text={pending.text} />
                </div>
              )}
              {pending.status === "sending" ? (
                <span className="flex shrink-0 items-center gap-1 text-[11px] text-ink-3" title="正在发送">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                </span>
              ) : (
                <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-danger">
                  <span>{pending.error || "发送失败"}</span>
                  <button type="button" onClick={() => onDismiss(pending.localId)} className="rounded px-1.5 py-0.5 text-ink-3 hover:bg-soft hover:text-ink">
                    关闭
                  </button>
                </div>
              )}
            </div>
            {pending.quote && (
              <div className="flex max-w-full items-start gap-1.5 rounded-[6px] bg-quote px-2.5 py-1 text-[12px] leading-[17px] text-ink-2">
                {pending.quote.partialText && (
                  <span className="shrink-0 rounded-[4px] bg-accent-soft px-1 text-[11px] leading-[16px] text-accent-ink">部分引用</span>
                )}
                <span className="line-clamp-2">
                  {pending.quote.senderName}: {pending.quote.previewText}
                </span>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
});
