import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeftRight, CheckCircle2, Crown, Gift, Loader2, X } from "lucide-react";
import type { RedPacketOpenResult, RedPacketView, TransferActionResult } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { formatEmojiString } from "../lib/emoji.ts";
import { resolveThreadDisplayName } from "../lib/thread-organization.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore } from "../store/ui-store.ts";

export function TransferModal() {
  const message = useUiStore((s) => s.transferModal);
  const close = useUiStore((s) => s.closeTransferModal);
  const showToast = useUiStore((s) => s.showToast);
  const { connection, activeAccountId } = useConnection();
  const queryClient = useQueryClient();

  const [busy, setBusy] = useState(false);
  const [confirmRefuse, setConfirmRefuse] = useState(false);
  const [result, setResult] = useState<TransferActionResult | null>(null);

  useEffect(() => {
    setConfirmRefuse(false);
    setResult(null);
  }, [message?.id]);

  if (!message) return null;
  const transfer = message.summary?.kind === "transfer" ? message.summary : null;
  const outgoing = message.direction === "outgoing";
  const currentStatus = result?.transferStatus ?? transfer?.status ?? "pending";
  const actionable = !outgoing && (currentStatus === "pending" || currentStatus === "pending_delayed");

  const runAction = async (action: "accept" | "refuse") => {
    if (!connection || !activeAccountId || busy) return;
    setBusy(true);
    try {
      const res = await connection.client.actOnTransfer(activeAccountId, message.id, action);
      setResult(res);
      setConfirmRefuse(false);
      void queryClient.invalidateQueries({ queryKey: ["messages", activeAccountId, message.threadId] });
      showToast(action === "accept" ? "已确认收款" : "已发起退还转账");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "转账操作失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[var(--overlay)]" onClick={close}>
      <div
        data-testid="transfer-modal"
        onClick={(e) => e.stopPropagation()}
        className="pro-pop pro-shadow-pop w-[370px] max-w-[92vw] overflow-hidden rounded-[14px] bg-panel"
      >
        <div className="flex h-12 items-center justify-between border-b border-line px-4">
          <h3 className="text-[14px] font-semibold text-ink">微信转账详情</h3>
          <button type="button" onClick={close} className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-2 hover:bg-soft">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="px-7 py-6 text-center">
          <div
            className={`mx-auto mb-3 grid h-14 w-14 place-items-center rounded-full text-white ${
              currentStatus === "accepted" || currentStatus === "accepted_delayed" ? "bg-accent" : "pro-transfer-card"
            }`}
          >
            {currentStatus === "accepted" || currentStatus === "accepted_delayed" ? (
              <CheckCircle2 className="h-7 w-7" />
            ) : (
              <ArrowLeftRight className="h-6 w-6" />
            )}
          </div>
          <div className="tnum text-[32px] font-semibold text-ink">{transfer?.amountText || "￥--"}</div>
          <p className="mt-1 text-[13px] text-ink-2">
            {currentStatus === "accepted" || currentStatus === "accepted_delayed"
              ? "已收款，资金已存入零钱"
              : currentStatus === "rejected"
                ? "已退还给对方"
                : currentStatus === "expired"
                  ? "转账已过期"
                  : outgoing
                    ? "等待对方确认收款"
                    : "待你确认收款"}
          </p>
          {transfer?.memo && <p className="mt-2 text-[12px] text-ink-3">备注：{transfer.memo}</p>}
          {result?.errorMessage && <p className="mt-2 text-[12px] text-danger">{result.errorMessage}</p>}

          {actionable && (
            <div className="mt-5 flex flex-col gap-2">
              {confirmRefuse ? (
                <div className="rounded-[10px] border border-danger/25 bg-danger/10 p-3 text-[12px]">
                  <p className="mb-2.5 text-danger">确定要将这笔转账立即退还给对方吗？</p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runAction("refuse")}
                      className="h-8 flex-1 rounded-[7px] bg-danger text-[13px] font-medium text-white"
                    >
                      确认退还
                    </button>
                    <button type="button" onClick={() => setConfirmRefuse(false)} className="h-8 flex-1 rounded-[7px] bg-soft text-[13px] text-ink">
                      取消
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    data-testid="transfer-accept-btn"
                    disabled={busy}
                    onClick={() => void runAction("accept")}
                    className="flex h-9 w-full items-center justify-center gap-1.5 rounded-[8px] text-[14px] font-medium"
                    style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                  >
                    {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                    确认收款
                  </button>
                  <button
                    type="button"
                    data-testid="transfer-refuse-btn"
                    disabled={busy}
                    onClick={() => setConfirmRefuse(true)}
                    className="h-9 w-full rounded-[8px] bg-soft text-[13px] font-medium text-ink hover:bg-side-hover"
                  >
                    退还转账
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function RedPacketModal() {
  const message = useUiStore((s) => s.redPacketModal);
  const close = useUiStore((s) => s.closeRedPacketModal);
  const showToast = useUiStore((s) => s.showToast);
  const { connection, activeAccountId } = useConnection();
  const queryClient = useQueryClient();

  const [loading, setLoading] = useState(false);
  const [opening, setOpening] = useState(false);
  const [view, setView] = useState<RedPacketView | null>(null);
  const [opened, setOpened] = useState<RedPacketOpenResult | null>(null);

  useEffect(() => {
    if (!message || !connection || !activeAccountId) {
      setView(null);
      setOpened(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void connection.client
      .redPacket(activeAccountId, message.id, { detail: true })
      .then((res) => {
        if (!cancelled) setView(res);
      })
      .catch(() => {
        // Fallback to message summary
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeAccountId, connection, message]);

  if (!message) return null;

  const rpSummary = message.summary?.kind === "red_packet" ? message.summary : null;
  const detail = opened?.detail ?? view?.detail;
  const canOpen = !detail && (view ? view.canOpen : rpSummary?.status === "unopened");

  const handleOpen = async () => {
    if (!connection || !activeAccountId || opening) return;
    setOpening(true);
    try {
      const res = await connection.client.openRedPacket(activeAccountId, message.id);
      setOpened(res);
      void queryClient.invalidateQueries({ queryKey: ["messages", activeAccountId, message.threadId] });
      if (res.outcome === "done") showToast("已领取红包");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "拆红包失败");
    } finally {
      setOpening(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[var(--overlay)]" onClick={close}>
      <div
        data-testid="red-packet-modal"
        onClick={(e) => e.stopPropagation()}
        className="pro-pop pro-shadow-pop w-[360px] max-w-[92vw] overflow-hidden rounded-[16px] bg-panel"
      >
        {canOpen ? (
          <div className="relative flex h-[460px] flex-col items-center bg-[#e8483a] px-6 pt-14 pb-6 text-center text-[#fde7c1]">
            <button type="button" onClick={close} className="absolute top-3 right-3 grid h-7 w-7 place-items-center rounded-full bg-black/15 text-[#fde7c1]">
              <X className="h-4 w-4" />
            </button>
            <div className="mb-2 grid h-12 w-12 place-items-center rounded-[10px] bg-[#ffd27a] text-[#d8402f]">
              <Gift className="h-6 w-6" />
            </div>
            <div className="text-[15px] font-medium">{view?.senderName || "微信红包"}</div>
            <div className="mt-4 text-[20px] font-medium text-[#ffe9c4]">{view?.wishing || rpSummary?.greeting || "恭喜发财，大吉大利"}</div>
            <button
              type="button"
              data-testid="red-packet-open-btn"
              disabled={opening || loading}
              onClick={() => void handleOpen()}
              className="mt-auto mb-10 grid h-[84px] w-[84px] place-items-center rounded-full bg-[#f5cf82] text-[32px] font-semibold text-[#8b4513] shadow-lg transition-transform hover:scale-105 disabled:opacity-60"
            >
              {opening ? <Loader2 className="h-7 w-7 animate-spin" /> : "開"}
            </button>
            <div className="text-[12px] text-[#fdd9a0]">{view?.statusMessage || "点击拆开微信红包"}</div>
          </div>
        ) : (
          <div>
            <div className="relative flex h-20 items-center justify-center bg-[#e8503f] text-white">
              <button type="button" onClick={close} className="absolute top-3 right-3 grid h-7 w-7 place-items-center rounded-full bg-black/15 text-white">
                <X className="h-4 w-4" />
              </button>
              <span className="text-[15px] font-semibold">{opened?.senderName || view?.senderName || "红包详情"}</span>
            </div>
            <div className="px-5 py-5 text-center">
              <p className="text-[12px] text-ink-3">{opened?.wishing || view?.wishing || rpSummary?.greeting}</p>
              {loading ? (
                <div className="flex justify-center py-8">
                  <Loader2 className="h-5 w-5 animate-spin text-ink-3" />
                </div>
              ) : (
                <>
                  <div className="tnum mt-2 text-[36px] font-semibold text-[#c8932f]">
                    {detail ? (detail.amountCents / 100).toFixed(2) : "0.00"}
                    <span className="ml-1 text-[14px] font-medium">元</span>
                  </div>
                  <p className="mt-1 text-[12px] text-ink-3">
                    {detail?.headTitle ||
                      opened?.statusMessage ||
                      view?.statusMessage ||
                      (detail ? `已领取 ${detail.receivedCount}/${detail.totalCount} 个` : "红包已结算")}
                  </p>
                  {detail && detail.records.length > 0 && (
                    <div className="mt-4 max-h-[220px] divide-y divide-line overflow-y-auto border-t border-line text-left">
                      {detail.records.map((rec, i) => (
                        <div key={`${rec.recipientName}-${i}`} className="flex items-center justify-between py-2.5 text-[13px]">
                          <div className="min-w-0">
                            <div className="truncate font-medium text-ink">{rec.recipientName}</div>
                            {rec.receivedAtText && <div className="tnum text-[11px] text-ink-3">{rec.receivedAtText}</div>}
                          </div>
                          <div className="tnum text-right">
                            <div className="font-medium text-ink">{(rec.amountCents / 100).toFixed(2)} 元</div>
                            {rec.gameTips && (
                              <div className="flex items-center justify-end gap-0.5 text-[11px] text-[#c8932f]">
                                <Crown className="h-3 w-3" /> {rec.gameTips}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function ForwardDialog() {
  const messageIds = useUiStore((s) => s.forwardDialogIds);
  const activeThreadId = useUiStore((s) => s.activeThreadId);
  const close = useUiStore((s) => s.closeForwardDialog);
  const exitMultiSelect = useUiStore((s) => s.exitMultiSelect);
  const showToast = useUiStore((s) => s.showToast);
  const { connection, activeAccountId, activeAccount } = useConnection();
  const threadsById = useEntityStore((s) => s.threadsById);
  const contactsById = useEntityStore((s) => s.contactsById);
  const groupsById = useEntityStore((s) => s.groupsById);
  const groupMembersByRoomId = useEntityStore((s) => s.groupMembersByRoomId);
  const resolvedPeerNames = useEntityStore((s) => s.resolvedPeerNames);

  const [mode, setMode] = useState<"separate" | "combine">("separate");
  const [search, setSearch] = useState("");
  const [targetId, setTargetId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  if (!messageIds || !messageIds.length) return null;

  const nameCtx = {
    contactsById,
    groupsById,
    groupMembersByRoomId,
    resolvedPeerNames,
    ownUsername: activeAccount?.username ?? null,
  };

  const threads = [...threadsById.values()].filter((t) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return `${resolveThreadDisplayName(t, nameCtx)} ${t.displayName ?? ""} ${t.id}`.toLowerCase().includes(q);
  });

  const handleSubmit = async () => {
    if (!connection || !activeAccountId || !targetId || busy) return;
    setBusy(true);
    try {
      await connection.client.forwardMessages(
        activeAccountId,
        {
          destination: targetId,
          messageIds,
          mode,
          sourceThreadId: activeThreadId ?? undefined,
          note: note.trim() || undefined,
        },
        `fwd-${crypto.randomUUID()}`,
      );
      showToast(mode === "combine" ? "已合并转发聊天记录" : `已逐条转发 ${messageIds.length} 条消息`);
      exitMultiSelect();
      close();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "转发失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[var(--overlay)]" onClick={close}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="pro-pop pro-shadow-pop flex max-h-[80vh] w-[420px] max-w-[92vw] flex-col overflow-hidden rounded-[14px] bg-panel"
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
          <h3 className="text-[14px] font-semibold text-ink">转发 {messageIds.length} 条消息</h3>
          <button type="button" onClick={close} className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-2 hover:bg-soft">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-1 border-b border-line px-4 py-2.5 text-[12px]">
          <button
            type="button"
            onClick={() => setMode("separate")}
            className={`flex-1 rounded-[7px] py-1.5 font-medium ${mode === "separate" ? "bg-accent-soft text-accent-ink" : "bg-soft text-ink-2"}`}
          >
            逐条转发
          </button>
          <button
            type="button"
            onClick={() => setMode("combine")}
            className={`flex-1 rounded-[7px] py-1.5 font-medium ${mode === "combine" ? "bg-accent-soft text-accent-ink" : "bg-soft text-ink-2"}`}
          >
            合并转发 (49/19)
          </button>
        </div>

        <div className="px-4 py-2">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索目标会话…"
            className="h-8 w-full rounded-[7px] bg-field px-3 text-[13px] text-ink outline-none"
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {threads.slice(0, 60).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTargetId(t.id)}
              className={`flex h-10 w-full items-center justify-between rounded-[8px] px-3 text-left text-[13px] ${
                targetId === t.id ? "bg-side-sel font-medium text-ink" : "hover:bg-side-hover"
              }`}
            >
              <span className="truncate">{formatEmojiString(resolveThreadDisplayName(t, nameCtx))}</span>
              <span className="text-[11px] text-ink-3">{t.kind === "group" ? "群聊" : "私聊"}</span>
            </button>
          ))}
        </div>

        <div className="border-t border-line p-3">
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="附言（可选）"
            className="mb-2.5 h-8 w-full rounded-[7px] bg-field px-3 text-[12px] text-ink outline-none"
          />
          <button
            type="button"
            disabled={!targetId || busy}
            onClick={() => void handleSubmit()}
            className="h-9 w-full rounded-[8px] text-[13px] font-medium disabled:opacity-45"
            style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
          >
            {busy ? "正在转发…" : "确认转发"}
          </button>
        </div>
      </div>
    </div>
  );
}
