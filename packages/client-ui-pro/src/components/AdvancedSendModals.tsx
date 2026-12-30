import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Bell, Contact, Link2, ListOrdered, Loader2, MapPin, Package, Trash2, X } from "lucide-react";
import type { MessageArticle, MessageReminder, MiniProgram } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { formatEmojiString } from "../lib/emoji.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore } from "../store/ui-store.ts";
import { MarkdownArticleBody } from "./MarkdownArticleBody.tsx";

export function GroupNoteDialog() {
  const modal = useUiStore((s) => s.groupNoteModal);
  const setModal = useUiStore((s) => s.setGroupNoteModal);
  const showToast = useUiStore((s) => s.showToast);
  const { connection, activeAccountId } = useConnection();
  const queryClient = useQueryClient();

  const [title, setTitle] = useState("周末活动接龙");
  const [format, setFormat] = useState("姓名 - 备注");
  const [entry, setEntry] = useState("");
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState(false);

  if (!modal) return null;
  const joining = Boolean(modal.joinMessageId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connection || !activeAccountId || !entry.trim() || busy) return;
    setBusy(true);
    try {
      await connection.client.sendGroupNote(
        activeAccountId,
        joining
          ? { kind: "group_note", threadId: modal.threadId, joinMessageId: modal.joinMessageId, text: entry.trim() }
          : {
              kind: "group_note",
              threadId: modal.threadId,
              title: title.trim() || "群接龙",
              format: format.trim() || undefined,
              extra: extra.trim() || undefined,
              text: entry.trim(),
            },
        `gnote-${crypto.randomUUID()}`,
      );
      void queryClient.invalidateQueries({ queryKey: ["messages", activeAccountId, modal.threadId] });
      showToast(joining ? "已参与群接龙" : "已发起群接龙");
      setEntry("");
      setModal(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "群接龙发送失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[var(--overlay)]" onClick={() => setModal(null)}>
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onClick={(e) => e.stopPropagation()}
        className="pro-pop pro-shadow-pop w-[400px] max-w-[92vw] overflow-hidden rounded-[14px] bg-panel"
      >
        <div className="flex h-12 items-center justify-between border-b border-line px-4">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
            <ListOrdered className="h-4 w-4 text-accent-ink" />
            <span>{joining ? "参与群接龙" : "发起群接龙"}</span>
          </div>
          <button type="button" onClick={() => setModal(null)} className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-2 hover:bg-soft">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-3 p-4 text-[13px]">
          {!joining && (
            <>
              <div>
                <label className="mb-1 block text-[12px] text-ink-2">接龙主题</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="h-9 w-full rounded-[8px] border border-line-2 bg-field px-3 text-ink outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] text-ink-2">示例格式（可选）</label>
                <input
                  value={format}
                  onChange={(e) => setFormat(e.target.value)}
                  className="h-9 w-full rounded-[8px] border border-line-2 bg-field px-3 text-ink outline-none"
                />
              </div>
            </>
          )}
          <div>
            <label className="mb-1 block text-[12px] text-ink-2">你的接龙内容</label>
            <input
              value={entry}
              onChange={(e) => setEntry(e.target.value)}
              placeholder="例如：Alex - 参加"
              className="h-9 w-full rounded-[8px] border border-line-2 bg-field px-3 text-ink outline-none"
            />
          </div>
          {!joining && (
            <div>
              <label className="mb-1 block text-[12px] text-ink-2">补充说明（可选）</label>
              <input
                value={extra}
                onChange={(e) => setExtra(e.target.value)}
                className="h-9 w-full rounded-[8px] border border-line-2 bg-field px-3 text-ink outline-none"
              />
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
          <button type="button" onClick={() => setModal(null)} className="h-8 rounded-[7px] bg-soft px-3 text-[12px] text-ink">
            取消
          </button>
          <button
            type="submit"
            disabled={busy || !entry.trim()}
            className="h-8 rounded-[7px] px-4 text-[12px] font-medium disabled:opacity-45"
            style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
          >
            {busy ? "发送中…" : "发送接龙"}
          </button>
        </div>
      </form>
    </div>
  );
}

export function SendContactCardDialog() {
  const threadId = useUiStore((s) => s.sendCardModalThreadId);
  const setThreadId = useUiStore((s) => s.setSendCardModalThreadId);
  const showToast = useUiStore((s) => s.showToast);
  const { connection, activeAccountId } = useConnection();
  const contactsById = useEntityStore((s) => s.contactsById);

  const [query, setQuery] = useState("");
  const [selectedContactId, setSelectedContactId] = useState("self");
  const [busy, setBusy] = useState(false);

  if (!threadId) return null;

  const list = [...contactsById.values()].filter((c) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${c.displayName ?? ""} ${c.username}`.toLowerCase().includes(q);
  });

  const handleSend = async () => {
    if (!connection || !activeAccountId || busy) return;
    setBusy(true);
    try {
      await connection.client.sendContactCard(activeAccountId, { kind: "contact_card", threadId, contactId: selectedContactId }, `card-${crypto.randomUUID()}`);
      showToast("已发送名片");
      setThreadId(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "发送名片失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[var(--overlay)]" onClick={() => setThreadId(null)}>
      <div
        onClick={(e) => e.stopPropagation()}
        className="pro-pop pro-shadow-pop flex max-h-[76vh] w-[390px] max-w-[92vw] flex-col overflow-hidden rounded-[14px] bg-panel"
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
            <Contact className="h-4 w-4 text-accent-ink" /> 发送名片
          </div>
          <button type="button" onClick={() => setThreadId(null)} className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-2 hover:bg-soft">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-3">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索联系人或公众号…"
            className="h-8 w-full rounded-[7px] bg-field px-3 text-[13px] text-ink outline-none"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          <button
            type="button"
            onClick={() => setSelectedContactId("self")}
            className={`mb-1 flex h-9 w-full items-center justify-between rounded-[8px] px-3 text-[13px] ${
              selectedContactId === "self" ? "bg-accent-soft font-medium text-accent-ink" : "hover:bg-side-hover"
            }`}
          >
            <span>我的个人名片</span>
            <span className="text-[11px] text-ink-3">self</span>
          </button>
          {list.slice(0, 80).map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelectedContactId(c.username)}
              className={`flex h-9 w-full items-center justify-between rounded-[8px] px-3 text-left text-[13px] ${
                selectedContactId === c.username ? "bg-accent-soft font-medium text-accent-ink" : "hover:bg-side-hover"
              }`}
            >
              <span className="truncate">{formatEmojiString(c.displayName || c.username)}</span>
              <span className="tnum text-[11px] text-ink-3">{c.username}</span>
            </button>
          ))}
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
          <button type="button" onClick={() => setThreadId(null)} className="h-8 rounded-[7px] bg-soft px-3 text-[12px] text-ink">
            取消
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSend()}
            className="h-8 rounded-[7px] px-4 text-[12px] font-medium"
            style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
          >
            {busy ? "发送中…" : "发送名片"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function SendLocationDialog() {
  const threadId = useUiStore((s) => s.sendLocationModalThreadId);
  const setThreadId = useUiStore((s) => s.setSendLocationModalThreadId);
  const showToast = useUiStore((s) => s.showToast);
  const { connection, activeAccountId } = useConnection();

  const [name, setName] = useState("西湖风景区");
  const [address, setAddress] = useState("浙江省杭州市西湖区龙井路1号");
  const [lat, setLat] = useState("30.2429");
  const [lng, setLng] = useState("120.1487");
  const [coordSys, setCoordSys] = useState<"wgs84" | "gcj02">("gcj02");
  const [busy, setBusy] = useState(false);

  if (!threadId) return null;

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connection || !activeAccountId || !name.trim() || busy) return;
    setBusy(true);
    try {
      await connection.client.sendLocation(
        activeAccountId,
        {
          kind: "location",
          threadId,
          name: name.trim(),
          address: address.trim() || undefined,
          latitude: Number(lat),
          longitude: Number(lng),
          coordinateSystem: coordSys,
        },
        `loc-${crypto.randomUUID()}`,
      );
      showToast("已发送位置");
      setThreadId(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "发送位置失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[var(--overlay)]" onClick={() => setThreadId(null)}>
      <form
        onSubmit={(e) => void handleSend(e)}
        onClick={(e) => e.stopPropagation()}
        className="pro-pop pro-shadow-pop w-[390px] max-w-[92vw] overflow-hidden rounded-[14px] bg-panel"
      >
        <div className="flex h-12 items-center justify-between border-b border-line px-4">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
            <MapPin className="h-4 w-4 text-accent-ink" /> 发送位置
          </div>
          <button type="button" onClick={() => setThreadId(null)} className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-2 hover:bg-soft">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-3 p-4 text-[13px]">
          <div>
            <label className="mb-1 block text-[12px] text-ink-2">地点名称</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-9 w-full rounded-[8px] border border-line-2 bg-field px-3 text-ink outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[12px] text-ink-2">详细地址</label>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="h-9 w-full rounded-[8px] border border-line-2 bg-field px-3 text-ink outline-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-[12px] text-ink-2">纬度 Latitude</label>
              <input
                value={lat}
                onChange={(e) => setLat(e.target.value)}
                className="tnum h-9 w-full rounded-[8px] border border-line-2 bg-field px-3 text-ink outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] text-ink-2">经度 Longitude</label>
              <input
                value={lng}
                onChange={(e) => setLng(e.target.value)}
                className="tnum h-9 w-full rounded-[8px] border border-line-2 bg-field px-3 text-ink outline-none"
              />
            </div>
          </div>
          <div className="flex gap-2 text-[12px]">
            {(["gcj02", "wgs84"] as const).map((sys) => (
              <button
                key={sys}
                type="button"
                onClick={() => setCoordSys(sys)}
                className={`flex-1 rounded-[7px] py-1.5 font-medium ${coordSys === sys ? "bg-accent-soft text-accent-ink" : "bg-soft text-ink-2"}`}
              >
                {sys.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
          <button type="button" onClick={() => setThreadId(null)} className="h-8 rounded-[7px] bg-soft px-3 text-[12px] text-ink">
            取消
          </button>
          <button
            type="submit"
            disabled={busy || !name.trim()}
            className="h-8 rounded-[7px] px-4 text-[12px] font-medium"
            style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
          >
            {busy ? "发送中…" : "发送位置"}
          </button>
        </div>
      </form>
    </div>
  );
}

export function SendShareLinkDialog() {
  const threadId = useUiStore((s) => s.sendShareModalThreadId);
  const setThreadId = useUiStore((s) => s.setSendShareModalThreadId);
  const showToast = useUiStore((s) => s.showToast);
  const { connection, activeAccountId } = useConnection();

  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("https://");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);

  if (!threadId) return null;

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connection || !activeAccountId || !title.trim() || !url.trim() || busy) return;
    setBusy(true);
    try {
      await connection.client.sendShare(
        activeAccountId,
        {
          kind: "share",
          threadId,
          title: title.trim(),
          url: url.trim(),
          description: description.trim() || undefined,
        },
        `share-${crypto.randomUUID()}`,
      );
      showToast("已发送链接卡片");
      setTitle("");
      setDescription("");
      setThreadId(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "发送链接卡片失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[var(--overlay)]" onClick={() => setThreadId(null)}>
      <form
        onSubmit={(e) => void handleSend(e)}
        onClick={(e) => e.stopPropagation()}
        className="pro-pop pro-shadow-pop w-[400px] max-w-[92vw] overflow-hidden rounded-[14px] bg-panel"
      >
        <div className="flex h-12 items-center justify-between border-b border-line px-4">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
            <Link2 className="h-4 w-4 text-accent-ink" /> 发送链接卡片
          </div>
          <button type="button" onClick={() => setThreadId(null)} className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-2 hover:bg-soft">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-3 p-4 text-[13px]">
          <div>
            <label className="mb-1 block text-[12px] text-ink-2">卡片标题</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="文章或网页标题"
              className="h-9 w-full rounded-[8px] border border-line-2 bg-field px-3 text-ink outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[12px] text-ink-2">链接地址 (URL)</label>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com"
              className="tnum h-9 w-full rounded-[8px] border border-line-2 bg-field px-3 text-ink outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-[12px] text-ink-2">摘要描述（可选）</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              className="w-full resize-none rounded-[8px] border border-line-2 bg-field p-2.5 text-ink outline-none"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
          <button type="button" onClick={() => setThreadId(null)} className="h-8 rounded-[7px] bg-soft px-3 text-[12px] text-ink">
            取消
          </button>
          <button
            type="submit"
            disabled={busy || !title.trim() || !/^https?:\/\//.test(url.trim())}
            className="h-8 rounded-[7px] px-4 text-[12px] font-medium disabled:opacity-45"
            style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
          >
            {busy ? "发送中…" : "发送卡片"}
          </button>
        </div>
      </form>
    </div>
  );
}

export function MessageReminderDialog() {
  const message = useUiStore((s) => s.reminderModalMessage);
  const setMessage = useUiStore((s) => s.setReminderModalMessage);
  const showToast = useUiStore((s) => s.showToast);
  const { connection, activeAccountId } = useConnection();

  const [minutes, setMinutes] = useState(30);
  const [reminders, setReminders] = useState<MessageReminder[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!message || !connection || !activeAccountId) return;
    void connection.client
      .messageReminders(activeAccountId)
      .then((res) => setReminders(res.items))
      .catch(() => {});
  }, [activeAccountId, connection, message]);

  if (!message) return null;

  const handleAdd = async () => {
    if (!connection || !activeAccountId || busy) return;
    setBusy(true);
    try {
      const target = new Date(Date.now() + Math.max(6, minutes) * 60_000).toISOString();
      const created = await connection.client.addMessageReminder(activeAccountId, {
        messageId: message.id,
        remindAt: target,
      });
      setReminders((prev) => [created, ...prev]);
      showToast(`已设置 ${minutes} 分钟后提醒`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "设置提醒失败");
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (id: string) => {
    if (!connection || !activeAccountId) return;
    try {
      await connection.client.removeMessageReminder(activeAccountId, id);
      setReminders((prev) => prev.filter((r) => r.id !== id));
      showToast("已取消提醒");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "取消提醒失败");
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[var(--overlay)]" onClick={() => setMessage(null)}>
      <div onClick={(e) => e.stopPropagation()} className="pro-pop pro-shadow-pop w-[400px] max-w-[92vw] overflow-hidden rounded-[14px] bg-panel">
        <div className="flex h-12 items-center justify-between border-b border-line px-4">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
            <Bell className="h-4 w-4 text-accent-ink" /> 消息提醒
          </div>
          <button type="button" onClick={() => setMessage(null)} className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-2 hover:bg-soft">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-4 p-4 text-[13px]">
          <div className="rounded-[8px] bg-soft-2 p-2.5 text-[12px] text-ink-2">{message.body || "[消息]"}</div>
          <div className="flex flex-wrap gap-2">
            {[15, 30, 60, 180].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMinutes(m)}
                className={`tnum rounded-[7px] px-3 py-1.5 text-[12px] font-medium ${minutes === m ? "bg-accent-soft text-accent-ink" : "bg-soft text-ink-2"}`}
              >
                {m < 60 ? `${m} 分钟后` : `${m / 60} 小时后`}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleAdd()}
            className="h-9 w-full rounded-[8px] text-[13px] font-medium"
            style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
          >
            {busy ? "提交中…" : "添加微信提醒"}
          </button>

          {reminders.length > 0 && (
            <div className="border-t border-line pt-3">
              <div className="mb-2 text-[11px] font-medium text-ink-3">待触发提醒 ({reminders.length})</div>
              <div className="max-h-36 space-y-1.5 overflow-y-auto">
                {reminders.map((r) => (
                  <div key={r.id} className="flex items-center justify-between rounded-[7px] bg-soft-2 px-2.5 py-1.5 text-[12px]">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-ink">{r.text}</div>
                      <div className="tnum text-[11px] text-ink-3">{new Date(r.remindAt).toLocaleString()}</div>
                    </div>
                    <button type="button" onClick={() => void handleRemove(r.id)} className="ml-2 text-ink-3 hover:text-danger">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function MiniProgramModal() {
  const appId = useUiStore((s) => s.miniProgramModalAppId);
  const setAppId = useUiStore((s) => s.setMiniProgramModalAppId);
  const showToast = useUiStore((s) => s.showToast);
  const { connection, activeAccountId } = useConnection();

  const [info, setInfo] = useState<MiniProgram | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!appId || !connection || !activeAccountId) {
      setInfo(null);
      return;
    }
    setLoading(true);
    void connection.client
      .miniProgram(activeAccountId, appId)
      .then((res) => setInfo(res))
      .catch(() => setInfo(null))
      .finally(() => setLoading(false));
  }, [activeAccountId, appId, connection]);

  if (!appId) return null;

  const handleDownloadPkg = async () => {
    if (!connection || !activeAccountId || !info?.release?.version || downloading) return;
    setDownloading(true);
    try {
      const bytes = await connection.client.miniProgramPackage(activeAccountId, appId, info.release.version);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy], { type: "application/octet-stream" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${appId}-v${info.release.version}.wxapkg`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      showToast("已下载小程序包 (.wxapkg)");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "下载小程序包失败");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[var(--overlay)]" onClick={() => setAppId(null)}>
      <div onClick={(e) => e.stopPropagation()} className="pro-pop pro-shadow-pop w-[380px] max-w-[92vw] overflow-hidden rounded-[14px] bg-panel">
        <div className="flex h-12 items-center justify-between border-b border-line px-4">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
            <Package className="h-4 w-4 text-accent-ink" /> 小程序信息
          </div>
          <button type="button" onClick={() => setAppId(null)} className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-2 hover:bg-soft">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5 text-[13px]">
          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-ink-3" />
            </div>
          ) : info ? (
            <div className="space-y-2.5">
              <div className="text-[16px] font-semibold text-ink">{info.name || appId}</div>
              <div className="tnum text-[12px] text-ink-3">AppID: {info.appId}</div>
              {info.description && <p className="text-[13px] text-ink-2">{info.description}</p>}
              {info.release?.version && (
                <button
                  type="button"
                  disabled={downloading}
                  onClick={() => void handleDownloadPkg()}
                  className="mt-3 h-9 w-full rounded-[8px] text-[13px] font-medium"
                  style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                >
                  {downloading ? "下载中…" : `下载源码包 (.wxapkg v${info.release.version})`}
                </button>
              )}
            </div>
          ) : (
            <div className="py-6 text-center text-ink-3">未查询到小程序 {appId} 的发布元信息</div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ArticleReaderModal() {
  const modal = useUiStore((s) => s.articleModal);
  const setModal = useUiStore((s) => s.setArticleModal);
  const { connection, activeAccountId } = useConnection();

  const [article, setArticle] = useState<MessageArticle | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!modal || !connection || !activeAccountId) {
      setArticle(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    const req =
      modal.source.kind === "message"
        ? connection.client.messageArticle(activeAccountId, modal.source.messageId, { item: modal.source.item })
        : modal.source.kind === "favorite"
          ? connection.client.favoriteArticle(activeAccountId, modal.source.favoriteId)
          : connection.client.momentArticle(activeAccountId, modal.source.momentId);
    void req
      .then((res) => {
        if (!cancelled) setArticle(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "文章加载失败");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeAccountId, connection, modal]);

  if (!modal) return null;

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[var(--overlay)]" onClick={() => setModal(null)}>
      <div
        data-testid="article-reader-modal"
        onClick={(e) => e.stopPropagation()}
        className="pro-pop pro-shadow-pop flex h-[84vh] w-[760px] max-w-[94vw] flex-col overflow-hidden rounded-[14px] bg-panel"
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-line px-5">
          <span className="truncate text-[14px] font-semibold text-ink">{article?.title || modal.title || "公众号文章"}</span>
          <button type="button" onClick={() => setModal(null)} className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-2 hover:bg-soft">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-10 py-8 select-text">
          {loading ? (
            <div className="flex h-40 items-center justify-center text-ink-3">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 正在拉取文章正文…
            </div>
          ) : error ? (
            <div className="py-12 text-center text-[13px] text-danger">{error}</div>
          ) : article ? (
            <article className="mx-auto max-w-[640px]">
              <h1 className="text-[24px] leading-[1.4] font-semibold text-ink">{article.title}</h1>
              <div className="mt-3 mb-6 flex items-center gap-3 text-[13px] text-ink-3">
                {article.accountName && <span className="font-medium text-link">{article.accountName}</span>}
                {article.author && <span>{article.author}</span>}
                {article.publishedAt && <time className="tnum">{article.publishedAt}</time>}
              </div>
              <MarkdownArticleBody markdown={article.markdown || ""} />
            </article>
          ) : null}
        </div>
      </div>
    </div>
  );
}
