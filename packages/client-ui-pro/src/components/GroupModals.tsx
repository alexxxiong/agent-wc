import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Copy, Loader2, MessageSquarePlus, QrCode, Search, Users, X } from "lucide-react";
import type { NativeContact } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { formatEmojiString } from "../lib/emoji.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore } from "../store/ui-store.ts";
import { ProAvatar } from "./Avatar.tsx";

export function NewChatModal() {
  const open = useUiStore((s) => s.newChatModalOpen);
  const setOpen = useUiStore((s) => s.setNewChatModalOpen);
  const setActiveNav = useUiStore((s) => s.setActiveNav);
  const setActiveThreadId = useUiStore((s) => s.setActiveThreadId);
  const showToast = useUiStore((s) => s.showToast);

  const { connection, activeAccountId } = useConnection();
  const queryClient = useQueryClient();
  const contactsById = useEntityStore((s) => s.contactsById);

  const [mode, setMode] = useState<"direct" | "group">("group");
  const [search, setSearch] = useState("");
  const [groupName, setGroupName] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const friends = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list: NativeContact[] = [];
    for (const c of contactsById.values()) {
      if (c.relation !== "friend" && !q) continue;
      if (q && !`${c.displayName ?? ""} ${c.nickname ?? ""} ${c.username}`.toLowerCase().includes(q)) continue;
      list.push(c);
    }
    return list.sort((a, b) => (a.displayName || a.username).localeCompare(b.displayName || b.username, "zh-CN"));
  }, [contactsById, search]);

  if (!open) return null;

  const toggle = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSubmit = async () => {
    if (!connection || !activeAccountId || busy) return;
    if (mode === "direct") {
      if (selectedIds.length !== 1) return;
      setActiveThreadId(selectedIds[0]);
      setActiveNav("chats");
      setOpen(false);
      return;
    }
    if (selectedIds.length < 2) {
      showToast("建群至少需要选择 2 位联系人");
      return;
    }
    setBusy(true);
    try {
      const op = await connection.client.createGroup(
        activeAccountId,
        {
          name: groupName.trim() || undefined,
          members: selectedIds,
        },
        `create-grp-${crypto.randomUUID()}`,
      );
      let done = op;
      for (let i = 0; i < 25 && (done.state === "queued" || done.state === "running"); i += 1) {
        await new Promise((r) => setTimeout(r, 250));
        done = await connection.client.operation(activeAccountId, op.id);
      }
      const groupId = (done.result as { groupId?: string } | null)?.groupId;
      void queryClient.invalidateQueries({ queryKey: ["threads", activeAccountId] });
      void queryClient.invalidateQueries({ queryKey: ["groups", activeAccountId] });
      if (groupId) {
        setActiveThreadId(groupId);
        setActiveNav("chats");
      }
      showToast("群聊已创建");
      setSelectedIds([]);
      setGroupName("");
      setOpen(false);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "建群失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[var(--overlay)]" onClick={() => setOpen(false)}>
      <div
        data-testid="new-chat-modal"
        onClick={(e) => e.stopPropagation()}
        className="pro-pop pro-shadow-pop flex max-h-[82vh] w-[440px] max-w-[92vw] flex-col overflow-hidden rounded-[14px] bg-panel"
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
            <MessageSquarePlus className="h-4 w-4 text-accent-ink" />
            <span>发起聊天 / 创建群聊</span>
          </div>
          <button type="button" onClick={() => setOpen(false)} className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-2 hover:bg-soft">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-1 border-b border-line px-4 py-2 text-[12px]">
          <button
            type="button"
            onClick={() => {
              setMode("group");
              setSelectedIds([]);
            }}
            className={`flex-1 rounded-[7px] py-1.5 font-medium ${mode === "group" ? "bg-accent-soft text-accent-ink" : "bg-soft text-ink-2"}`}
          >
            <Users className="mr-1 inline h-3.5 w-3.5" /> 发起群聊
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("direct");
              setSelectedIds((prev) => prev.slice(0, 1));
            }}
            className={`flex-1 rounded-[7px] py-1.5 font-medium ${mode === "direct" ? "bg-accent-soft text-accent-ink" : "bg-soft text-ink-2"}`}
          >
            发起单聊
          </button>
        </div>

        <div className="space-y-2 border-b border-line px-4 py-2.5">
          {mode === "group" && (
            <input
              data-testid="new-group-name-input"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="群聊名称（可选）"
              className="h-8 w-full rounded-[7px] bg-field px-3 text-[13px] text-ink outline-none"
            />
          )}
          <div className="flex h-8 items-center gap-1.5 rounded-[7px] bg-field px-2.5 text-ink-3">
            <Search className="h-3.5 w-3.5 shrink-0" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索联系人…"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none"
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5">
          {friends.slice(0, 120).map((c) => {
            const checked = selectedIds.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  if (mode === "direct") setSelectedIds([c.id]);
                  else toggle(c.id);
                }}
                className={`flex h-11 w-full items-center gap-2.5 rounded-[8px] px-2.5 text-left text-[13px] ${
                  checked ? "bg-accent-soft" : "hover:bg-side-hover"
                }`}
              >
                <input type="checkbox" readOnly checked={checked} className="h-4 w-4 accent-[var(--accent)]" />
                <ProAvatar accountId={activeAccountId} username={c.username} name={c.displayName} size={30} radius={6} />
                <span className="min-w-0 flex-1 truncate text-ink">{formatEmojiString(c.displayName || c.username)}</span>
              </button>
            );
          })}
          {friends.length === 0 && <div className="py-8 text-center text-[12px] text-ink-3">暂无可选好友</div>}
        </div>

        <div className="flex items-center justify-between border-t border-line px-4 py-3">
          <span className="tnum text-[12px] text-ink-3">已选 {selectedIds.length} 人</span>
          <button
            type="button"
            data-testid="new-chat-confirm-btn"
            disabled={busy || (mode === "group" ? selectedIds.length < 2 : selectedIds.length !== 1)}
            onClick={() => void handleSubmit()}
            className="flex h-8 items-center gap-1.5 rounded-[7px] px-4 text-[13px] font-medium disabled:opacity-45"
            style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {mode === "group" ? "创建群聊" : "开始聊天"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function GroupQrDialog() {
  const roomId = useUiStore((s) => s.groupQrRoomId);
  const setRoomId = useUiStore((s) => s.setGroupQrRoomId);
  const showToast = useUiStore((s) => s.showToast);
  const { connection, activeAccountId } = useConnection();

  const [imgUrl, setImgUrl] = useState<string | null>(null);
  const [qrText, setQrText] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!roomId || !connection || !activeAccountId) {
      setImgUrl(null);
      setQrText(null);
      return;
    }
    let cancelled = false;
    let createdUrl: string | null = null;
    setLoading(true);
    setError(null);
    void connection.client
      .groupQrCode(activeAccountId, roomId)
      .then((res) => {
        if (cancelled) return;
        const copy = new Uint8Array(res.bytes.byteLength);
        copy.set(res.bytes);
        createdUrl = URL.createObjectURL(new Blob([copy], { type: res.contentType || "image/png" }));
        setImgUrl(createdUrl);
        setQrText(res.url);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "获取群二维码失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [activeAccountId, connection, roomId]);

  if (!roomId) return null;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[var(--overlay)]" onClick={() => setRoomId(null)}>
      <div
        data-testid="group-qr-dialog"
        onClick={(e) => e.stopPropagation()}
        className="pro-pop pro-shadow-pop w-[340px] max-w-[92vw] overflow-hidden rounded-[14px] bg-panel"
      >
        <div className="flex h-12 items-center justify-between border-b border-line px-4">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
            <QrCode className="h-4 w-4 text-accent-ink" /> 群二维码
          </div>
          <button type="button" onClick={() => setRoomId(null)} className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-2 hover:bg-soft">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex flex-col items-center p-6 text-center">
          {loading ? (
            <div className="flex h-52 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-ink-3" />
            </div>
          ) : error ? (
            <div className="py-10 text-[13px] text-danger">{error}</div>
          ) : imgUrl ? (
            <img src={imgUrl} alt="群邀请二维码" className="h-52 w-52 rounded-[10px] border border-line bg-white p-2" />
          ) : null}
          <p className="mt-3 text-[12px] text-ink-3">该二维码 7 天内有效，扫描可加入群聊</p>
          {qrText && (
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(qrText);
                showToast("已复制二维码链接");
              }}
              className="mt-3 flex h-8 items-center gap-1.5 rounded-[7px] bg-soft px-3 text-[12px] text-ink hover:bg-side-hover"
            >
              <Copy className="h-3.5 w-3.5" /> 复制链接
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
