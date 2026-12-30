import { memo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Edit3, Loader2, Plus, RefreshCw, Search, Tag, Trash2, UserCheck, UserPlus, X } from "lucide-react";
import { isNativeTombstone, type NativeContact, type NativeContactRequest } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { useUiStore } from "../store/ui-store.ts";
import { ProAvatar } from "./Avatar.tsx";

export const ContactRequestsPanel = memo(function ContactRequestsPanel() {
  const { connection, activeAccountId } = useConnection();
  const queryClient = useQueryClient();
  const showToast = useUiStore((s) => s.showToast);

  const [searchText, setSearchText] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResult, setSearchResult] = useState<{
    username?: string | null;
    displayName: string;
    recipientRef?: string | null;
    alreadyFriend?: boolean;
  } | null>(null);
  const [greeting, setGreeting] = useState("你好，请通过好友验证");
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const requestsQuery = useQuery({
    queryKey: ["contact-requests", activeAccountId],
    enabled: Boolean(connection && activeAccountId),
    queryFn: () => connection!.client.contactRequests(activeAccountId!, { limit: 100 }),
  });

  const handleSearchUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connection || !activeAccountId || !searchText.trim()) return;
    setSearching(true);
    setSearchResult(null);
    try {
      const res = await connection.client.searchContacts(activeAccountId, searchText.trim());
      if (!res.displayName && !res.recipientRef) {
        showToast("未找到匹配该微信号/手机号的用户");
      } else {
        setSearchResult({
          username: res.source || searchText.trim(),
          displayName: res.displayName || searchText.trim(),
          recipientRef: res.recipientRef,
          alreadyFriend: !res.recipientRef,
        });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "搜索联系人失败");
    } finally {
      setSearching(false);
    }
  };

  const handleSendRequest = async () => {
    if (!connection || !activeAccountId || !searchResult?.recipientRef) return;
    const key = `req-${crypto.randomUUID()}`;
    setSendingKey(key);
    try {
      await connection.client.sendContactRequest(activeAccountId, { recipientRef: searchResult.recipientRef, message: greeting.trim() || "你好" }, key);
      showToast("好友申请已发送");
      setSearchResult(null);
      setSearchText("");
      void queryClient.invalidateQueries({ queryKey: ["contact-requests", activeAccountId] });
    } catch (err) {
      // Recover operation by idempotency key on uncertain failures
      try {
        const recovered = await connection.client.contactMutationByKey(activeAccountId, key);
        if (recovered.state === "succeeded") {
          showToast("好友申请已发送");
          setSearchResult(null);
          return;
        }
      } catch {
        // Ignore recovery error
      }
      showToast(err instanceof Error ? err.message : "发送好友申请失败");
    } finally {
      setSendingKey(null);
    }
  };

  const handleAccept = async (requestId: string) => {
    if (!connection || !activeAccountId) return;
    setBusyId(requestId);
    try {
      const latest = await connection.client.contactRequest(activeAccountId, requestId);
      await connection.client.acceptContactRequest(activeAccountId, requestId, latest.version, `acc-${crypto.randomUUID()}`);
      void queryClient.invalidateQueries({ queryKey: ["contact-requests", activeAccountId] });
      void queryClient.invalidateQueries({ queryKey: ["contacts", activeAccountId] });
      showToast("已通过好友申请");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "通过申请失败");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (requestId: string) => {
    if (!connection || !activeAccountId) return;
    setBusyId(requestId);
    try {
      const latest = await connection.client.contactRequest(activeAccountId, requestId);
      await connection.client.deleteContactRequest(activeAccountId, requestId, latest.version);
      void queryClient.invalidateQueries({ queryKey: ["contact-requests", activeAccountId] });
      showToast("已删除该条申请记录");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "删除失败");
    } finally {
      setBusyId(null);
    }
  };

  const items: NativeContactRequest[] = (requestsQuery.data?.items ?? []).filter((r): r is NativeContactRequest => !isNativeTombstone(r));

  return (
    <div data-testid="contact-requests-panel" className="mx-auto max-w-[660px] space-y-5 px-8 py-6">
      <section className="rounded-[12px] border border-line bg-panel p-4">
        <div className="mb-3 flex items-center gap-2 text-[14px] font-semibold text-ink">
          <UserPlus className="h-4 w-4 text-accent-ink" />
          <span>添加好友（微信搜人）</span>
        </div>
        <form onSubmit={(e) => void handleSearchUser(e)} className="flex gap-2">
          <div className="flex h-9 flex-1 items-center gap-2 rounded-[8px] border border-line bg-field px-3">
            <Search className="h-4 w-4 text-ink-3" />
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="输入精准微信号或手机号搜索…"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-ink placeholder:text-ink-3 outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={searching || !searchText.trim()}
            className="h-9 rounded-[8px] px-4 text-[13px] font-medium disabled:opacity-45"
            style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
          >
            {searching ? "搜索中…" : "搜索"}
          </button>
        </form>

        {searchResult && (
          <div className="mt-3 rounded-[9px] border border-line bg-soft-2 p-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="font-medium text-ink">{searchResult.displayName}</div>
                {searchResult.username && <div className="tnum text-[11px] text-ink-3">{searchResult.username}</div>}
              </div>
              {searchResult.alreadyFriend && <span className="rounded bg-soft px-2 py-0.5 text-[11px] text-ink-2">已是好友</span>}
            </div>
            {!searchResult.alreadyFriend && searchResult.recipientRef && (
              <div className="mt-2.5 flex gap-2">
                <input
                  value={greeting}
                  onChange={(e) => setGreeting(e.target.value)}
                  placeholder="验证消息…"
                  className="h-8 flex-1 rounded-[7px] border border-line bg-panel px-2.5 text-[12px] text-ink outline-none"
                />
                <button
                  type="button"
                  disabled={Boolean(sendingKey)}
                  onClick={() => void handleSendRequest()}
                  className="h-8 rounded-[7px] px-3 text-[12px] font-medium"
                  style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                >
                  发送申请
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="rounded-[12px] border border-line bg-panel p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
            <UserCheck className="h-4 w-4 text-accent-ink" />
            <span>新的朋友（{items.length}）</span>
          </div>
          <button
            type="button"
            onClick={() => void requestsQuery.refetch()}
            className="flex h-7 items-center gap-1 rounded-[6px] bg-soft px-2.5 text-[12px] text-ink-2 hover:text-ink"
          >
            <RefreshCw className="h-3 w-3" /> 刷新
          </button>
        </div>

        {requestsQuery.isLoading ? (
          <div className="flex items-center justify-center py-10 text-[13px] text-ink-3">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载好友申请…
          </div>
        ) : items.length === 0 ? (
          <div className="py-10 text-center text-[13px] text-ink-3">暂无新的朋友验证记录</div>
        ) : (
          <div className="divide-y divide-line">
            {items.map((req) => (
              <div key={req.id} className="flex items-center gap-3 py-3">
                <ProAvatar accountId={activeAccountId} username={req.peerId || req.id} name={req.displayName || req.peerId || "用户"} size={40} radius={7} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium text-ink">{req.displayName || req.peerId || req.id}</span>
                    <span className="rounded bg-soft px-1.5 py-0.5 text-[11px] text-ink-3">{req.direction === "incoming" ? "收到" : "发出"}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[12px] text-ink-2">{req.message || "请求添加你为好友"}</div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {req.direction === "incoming" && req.actionable ? (
                    <button
                      type="button"
                      disabled={busyId === req.id}
                      onClick={() => void handleAccept(req.id)}
                      className="h-7 rounded-[7px] px-3 text-[12px] font-medium"
                      style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                    >
                      接受
                    </button>
                  ) : (
                    <span className="text-[12px] text-ink-3">{req.state}</span>
                  )}
                  <button
                    type="button"
                    title="删除记录"
                    disabled={busyId === req.id}
                    onClick={() => void handleDelete(req.id)}
                    className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-3 hover:bg-danger/10 hover:text-danger"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
});

export const ContactLabelsPanel = memo(function ContactLabelsPanel({ contacts }: { contacts: NativeContact[] }) {
  const { connection, activeAccountId } = useConnection();
  const queryClient = useQueryClient();
  const showToast = useUiStore((s) => s.showToast);

  const [newName, setNewName] = useState("");
  const [selectedLabelId, setSelectedLabelId] = useState<number | null>(null);
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [busy, setBusy] = useState(false);

  const labelsQuery = useQuery({
    queryKey: ["contact-labels", activeAccountId],
    enabled: Boolean(connection && activeAccountId),
    queryFn: () => connection!.client.contactLabels(activeAccountId!),
  });

  const labels = labelsQuery.data?.items ?? [];
  const activeLabel = labels.find((l) => l.id === selectedLabelId) ?? labels[0] ?? null;

  const handleRefresh = async () => {
    if (!connection || !activeAccountId) return;
    setBusy(true);
    try {
      await connection.client.refreshContactLabels(activeAccountId);
      void queryClient.invalidateQueries({ queryKey: ["contact-labels", activeAccountId] });
      showToast("已从微信同步联系人标签");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "刷新标签失败");
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connection || !activeAccountId || !newName.trim()) return;
    setBusy(true);
    try {
      await connection.client.createContactLabel(activeAccountId, newName.trim());
      setNewName("");
      void queryClient.invalidateQueries({ queryKey: ["contact-labels", activeAccountId] });
      showToast("已新建联系人标签");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "新建标签失败");
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async (labelId: number) => {
    if (!connection || !activeAccountId || !renameDraft.trim()) return;
    setBusy(true);
    try {
      await connection.client.renameContactLabel(activeAccountId, labelId, renameDraft.trim());
      setRenamingId(null);
      void queryClient.invalidateQueries({ queryKey: ["contact-labels", activeAccountId] });
      showToast("标签已重命名");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "重命名失败");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (labelId: number) => {
    if (!connection || !activeAccountId) return;
    setBusy(true);
    try {
      await connection.client.deleteContactLabel(activeAccountId, labelId);
      if (selectedLabelId === labelId) setSelectedLabelId(null);
      void queryClient.invalidateQueries({ queryKey: ["contact-labels", activeAccountId] });
      showToast("已删除标签");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "删除标签失败");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleContactInLabel = async (contact: NativeContact, labelId: number) => {
    if (!connection || !activeAccountId) return;
    const current = (contact.labels ?? []).map((l) => l.id);
    const next = current.includes(labelId) ? current.filter((x: number) => x !== labelId) : [...current, labelId];
    try {
      await connection.client.updateContact(activeAccountId, contact.username, {
        expectedVersion: contact.privacyVersion ?? "",
        labelIds: next,
      });
      void queryClient.invalidateQueries({ queryKey: ["contacts", activeAccountId] });
      void queryClient.invalidateQueries({ queryKey: ["contact-labels", activeAccountId] });
      showToast("已更新联系人标签");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "分配标签失败");
    }
  };

  const friends = contacts.filter((c) => c.relation === "friend");

  return (
    <div data-testid="contact-labels-panel" className="mx-auto max-w-[740px] space-y-5 px-8 py-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-[15px] font-semibold text-ink">
          <Tag className="h-4 w-4 text-accent-ink" />
          <span>联系人标签管理（{labels.length}）</span>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleRefresh()}
          className="flex h-8 items-center gap-1.5 rounded-[7px] bg-soft px-3 text-[12px] text-ink hover:bg-side-hover"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} /> 同步标签
        </button>
      </div>

      <form onSubmit={(e) => void handleCreate(e)} className="flex gap-2">
        <input
          data-testid="new-contact-label-input"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="输入新标签名称，如：家人、同事、重点客户…"
          className="h-9 flex-1 rounded-[8px] border border-line bg-field px-3 text-[13px] text-ink outline-none"
        />
        <button
          type="submit"
          disabled={busy || !newName.trim()}
          data-testid="create-contact-label-btn"
          className="flex h-9 items-center gap-1 rounded-[8px] px-4 text-[13px] font-medium disabled:opacity-45"
          style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
        >
          <Plus className="h-4 w-4" /> 新建标签
        </button>
      </form>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-[240px_1fr]">
        <div className="rounded-[12px] border border-line bg-panel p-2">
          {labels.length === 0 ? (
            <div className="py-8 text-center text-[12px] text-ink-3">暂无标签，可在上方新建</div>
          ) : (
            <div className="space-y-1">
              {labels.map((label) => {
                const active = activeLabel?.id === label.id;
                return (
                  <div
                    key={label.id}
                    className={`flex items-center gap-1.5 rounded-[8px] px-2.5 py-2 text-[13px] ${active ? "bg-side-sel" : "hover:bg-soft-2"}`}
                  >
                    {renamingId === label.id ? (
                      <>
                        <input
                          autoFocus
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          className="h-6 min-w-0 flex-1 rounded bg-field px-1.5 text-[12px] text-ink outline-none"
                        />
                        <button type="button" onClick={() => void handleRename(label.id)} className="text-accent-ink">
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" onClick={() => setRenamingId(null)} className="text-ink-3">
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => setSelectedLabelId(label.id)}
                          className="flex min-w-0 flex-1 items-center justify-between text-left"
                        >
                          <span className="truncate font-medium text-ink">{label.name}</span>
                          <span className="tnum text-[11px] text-ink-3">#{label.id}</span>
                        </button>
                        <button
                          type="button"
                          title="重命名"
                          onClick={() => {
                            setRenamingId(label.id);
                            setRenameDraft(label.name);
                          }}
                          className="text-ink-3 hover:text-ink"
                        >
                          <Edit3 className="h-3 w-3" />
                        </button>
                        <button type="button" title="删除标签" onClick={() => void handleDelete(label.id)} className="text-ink-3 hover:text-danger">
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="rounded-[12px] border border-line bg-panel p-4">
          {activeLabel ? (
            <>
              <div className="mb-3 text-[13px] font-medium text-ink">批量分配「{activeLabel.name}」标签成员</div>
              <div className="max-h-[340px] space-y-1 overflow-y-auto">
                {friends.map((c) => {
                  const has = (c.labels ?? []).some((l) => l.id === activeLabel.id);
                  return (
                    <label key={c.id} className="flex cursor-pointer items-center gap-2.5 rounded-[7px] px-2 py-1.5 hover:bg-soft-2">
                      <input
                        type="checkbox"
                        checked={has}
                        onChange={() => void handleToggleContactInLabel(c, activeLabel.id)}
                        className="accent-[var(--accent)]"
                      />
                      <ProAvatar accountId={activeAccountId} username={c.username} name={c.displayName} size={28} radius={5} />
                      <span className="truncate text-[13px] text-ink">{c.displayName || c.username}</span>
                    </label>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="flex h-full items-center justify-center py-10 text-[12px] text-ink-3">选择左侧标签以管理成员</div>
          )}
        </div>
      </div>
    </div>
  );
});
