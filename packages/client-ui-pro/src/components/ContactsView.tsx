import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Compass, ImagePlus, MessageCircle, RefreshCw, Search, Shield, Star, Tag, Trash2, UserPlus, Users, X } from "lucide-react";
import type { NativeContact } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { formatEmojiString } from "../lib/emoji.ts";
import { resolveDirectMediaUrl, resolveImageSrc } from "../lib/media-url.ts";
import { dragRegionProps } from "../lib/window-drag.ts";
import { useUiStore } from "../store/ui-store.ts";
import { ProAvatar } from "./Avatar.tsx";
import { ContactLabelsPanel, ContactRequestsPanel } from "./ContactsRequestsLabels.tsx";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ#".split("");

function contactBucket(name: string): string {
  const first = name.trim().charAt(0).toUpperCase();
  return /^[A-Z]$/.test(first) ? first : "#";
}

export const ContactsView = memo(function ContactsView({ contacts }: { contacts: NativeContact[] }) {
  const { connection, activeAccountId } = useConnection();
  const queryClient = useQueryClient();
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const contactsSubTab = useUiStore((s) => s.contactsSubTab);
  const setContactsSubTab = useUiStore((s) => s.setContactsSubTab);
  const setActiveNav = useUiStore((s) => s.setActiveNav);
  const setActiveThreadId = useUiStore((s) => s.setActiveThreadId);
  const setMomentsSubView = useUiStore((s) => s.setMomentsSubView);
  const showToast = useUiStore((s) => s.showToast);

  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [remarkDraft, setRemarkDraft] = useState<string | null>(null);
  const [descDraft, setDescDraft] = useState<string | null>(null);
  const [lookupInput, setLookupInput] = useState("");
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);
  const [remarkImgUrl, setRemarkImgUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const remarkImgInputRef = useRef<HTMLInputElement>(null);

  const sortedContacts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return contacts
      .filter((c) => c.relation === "friend" || Boolean(q))
      .filter((c) => {
        if (!q) return true;
        return `${c.displayName ?? ""} ${c.nickname ?? ""} ${c.remark ?? ""} ${c.username}`.toLowerCase().includes(q);
      })
      .sort((a, b) => (a.displayName || a.username).localeCompare(b.displayName || b.username, "zh-CN"));
  }, [contacts, query]);

  const virtualizer = useVirtualizer({
    count: sortedContacts.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 52,
    overscan: 8,
  });

  const selectedBase = useMemo(() => sortedContacts.find((c) => c.id === selectedId) ?? sortedContacts[0] ?? null, [selectedId, sortedContacts]);

  const detailQuery = useQuery({
    queryKey: ["contact-detail", activeAccountId, selectedBase?.username],
    enabled: Boolean(connection && activeAccountId && selectedBase?.username && contactsSubTab === "all"),
    staleTime: 20_000,
    queryFn: () => connection!.client.contact(activeAccountId!, selectedBase!.username),
  });

  const labelsQuery = useQuery({
    queryKey: ["contact-labels", activeAccountId],
    enabled: Boolean(connection && activeAccountId),
    staleTime: 30_000,
    queryFn: () => connection!.client.contactLabels(activeAccountId!),
  });

  const selectedContact = detailQuery.data ?? selectedBase;

  // Load remark image via direct media_stream / cached fallback when present
  useEffect(() => {
    setRemarkImgUrl(null);
    if (!connection || !activeAccountId || !selectedContact?.remarkImageRevision) return;
    let cancelled = false;
    const relPath = `/v1/accounts/${encodeURIComponent(activeAccountId)}/contacts/${encodeURIComponent(selectedContact.username)}/remark-image`;
    const direct = resolveDirectMediaUrl(connection.mediaContext, relPath);
    if (direct) {
      setRemarkImgUrl(direct);
      return;
    }
    void resolveImageSrc(connection.mediaContext, `remark-img:${activeAccountId}:${selectedContact.username}`, relPath, () =>
      connection.client.contactRemarkImage(activeAccountId, selectedContact.username),
    ).then((url) => {
      if (!cancelled) setRemarkImgUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [connection, activeAccountId, selectedContact?.username, selectedContact?.remarkImageRevision]);

  const jumpToLetter = (letter: string) => {
    const idx = sortedContacts.findIndex((c) => contactBucket(c.displayName || c.username) === letter);
    if (idx >= 0) virtualizer.scrollToIndex(idx, { align: "start" });
  };

  const patchContact = async (patch: Record<string, unknown>, okMsg: string) => {
    if (!connection || !activeAccountId || !selectedContact) return;
    setSaving(true);
    try {
      await connection.client.updateContact(activeAccountId, selectedContact.username, {
        expectedVersion: selectedContact.privacyVersion ?? "",
        ...patch,
      });
      void queryClient.invalidateQueries({ queryKey: ["contacts", activeAccountId] });
      void queryClient.invalidateQueries({ queryKey: ["contact-detail", activeAccountId, selectedContact.username] });
      showToast(okMsg);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "联系人更新失败");
    } finally {
      setSaving(false);
    }
  };

  const handleUploadRemarkImage = async (file: File) => {
    if (!connection || !activeAccountId || !selectedContact) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await connection.client.setContactRemarkImage(activeAccountId, selectedContact.username, bytes, file.type || "image/jpeg");
      void queryClient.invalidateQueries({ queryKey: ["contact-detail", activeAccountId, selectedContact.username] });
      showToast("已上传联系人备注图片");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "上传备注图片失败");
    }
  };

  const handleRemoveRemarkImage = async () => {
    if (!connection || !activeAccountId || !selectedContact) return;
    try {
      await connection.client.removeContactRemarkImage(activeAccountId, selectedContact.username);
      setRemarkImgUrl(null);
      void queryClient.invalidateQueries({ queryKey: ["contact-detail", activeAccountId, selectedContact.username] });
      showToast("已删除备注图片");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "删除备注图片失败");
    }
  };

  const handleRemoveContact = async () => {
    if (!connection || !activeAccountId || !selectedContact) return;
    if (!window.confirm(`确定删除联系人「${selectedContact.displayName || selectedContact.username}」？本地聊天记录会保留。`)) return;
    try {
      await connection.client.removeContact(activeAccountId, selectedContact.username);
      void queryClient.invalidateQueries({ queryKey: ["contacts", activeAccountId] });
      showToast("已删除联系人");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "删除联系人失败");
    }
  };

  const handleRefreshOne = async () => {
    if (!connection || !activeAccountId || !selectedContact) return;
    try {
      await connection.client.refreshContact(activeAccountId, selectedContact.username);
      void queryClient.invalidateQueries({ queryKey: ["contact-detail", activeAccountId, selectedContact.username] });
      showToast("已刷新联系人资料");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "刷新失败");
    }
  };

  const handleLookupExact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connection || !activeAccountId || !lookupInput.trim()) return;
    const target = lookupInput.trim();
    try {
      if (target.endsWith("@chatroom")) {
        const res = await connection.client.lookupGroup(activeAccountId, target);
        setLookupMessage(`群聊查询成功：${JSON.stringify(res).slice(0, 120)}`);
      } else {
        const res = await connection.client.lookupContacts(activeAccountId, [target]);
        const first = res.items?.[0];
        setLookupMessage(first ? `已定位用户：${first.displayName} (${first.username})` : "未返回匹配用户");
      }
    } catch (err) {
      setLookupMessage(err instanceof Error ? err.message : "精准查找失败");
    }
  };

  const handleSync = async () => {
    if (!connection || !activeAccountId) return;
    try {
      await connection.client.syncContacts(activeAccountId);
      void queryClient.invalidateQueries({ queryKey: ["contacts", activeAccountId] });
      showToast("已触发通讯录同步");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "通讯录同步失败");
    }
  };

  const labelsById = useMemo(() => new Map((labelsQuery.data?.items ?? []).map((l) => [l.id, l.name])), [labelsQuery.data]);
  const privacy = selectedContact?.privacy ?? { chatsOnly: false, hideMyPosts: false, hideTheirPosts: false };

  return (
    <div data-testid="contacts-view" className="flex min-w-0 flex-1 overflow-hidden">
      {/* Contacts virtualized sidebar */}
      <aside style={{ width: sidebarWidth }} className="relative flex shrink-0 flex-col border-r border-line bg-side">
        <div {...dragRegionProps} className="flex h-[52px] shrink-0 items-center gap-2 px-3 pl-[18px]">
          <div data-no-drag className="flex h-[28px] min-w-0 flex-1 items-center gap-1.5 rounded-[7px] bg-field px-2 text-[13px] text-ink-3">
            <Search className="h-3.5 w-3.5 shrink-0" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`搜索联系人 (${sortedContacts.length})`}
              className="min-w-0 flex-1 bg-transparent text-[13px] text-ink placeholder:text-ink-3 outline-none"
            />
            {query && (
              <button type="button" onClick={() => setQuery("")} className="text-ink-3 hover:text-ink">
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => void handleSync()}
            title="同步通讯录"
            className="grid h-[28px] w-[28px] shrink-0 place-items-center rounded-[7px] bg-field text-ink-2 hover:text-ink"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Sub-navigation: All / Requests / Labels */}
        <div className="flex shrink-0 gap-1 px-2.5 pb-2">
          {[
            { id: "all" as const, label: "联系人", icon: Users },
            { id: "requests" as const, label: "新朋友", icon: UserPlus },
            { id: "labels" as const, label: "标签", icon: Tag },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              data-testid={`contacts-subtab-${id}`}
              onClick={() => setContactsSubTab(id)}
              className={`flex h-7 flex-1 items-center justify-center gap-1 rounded-[7px] text-[12px] transition ${
                contactsSubTab === id ? "bg-panel font-medium text-ink shadow-xs" : "text-ink-2 hover:bg-side-hover"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* Exact lookup bar */}
        <form onSubmit={(e) => void handleLookupExact(e)} className="px-2.5 pb-2">
          <div className="flex h-7 items-center gap-1 rounded-[7px] border border-line bg-panel px-2 text-[11px]">
            <input
              value={lookupInput}
              onChange={(e) => setLookupInput(e.target.value)}
              placeholder="精准查 ID（wxid / xxx@chatroom）"
              className="min-w-0 flex-1 bg-transparent text-ink placeholder:text-ink-3 outline-none"
            />
            <button type="submit" className="text-link hover:underline">
              查
            </button>
          </div>
          {lookupMessage && <div className="mt-1 truncate px-1 text-[11px] text-ink-2">{lookupMessage}</div>}
        </form>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-1.5 pr-5 pb-2">
          <div style={{ height: virtualizer.getTotalSize(), position: "relative", width: "100%" }}>
            {virtualizer.getVirtualItems().map((vRow) => {
              const contact = sortedContacts[vRow.index];
              const active = contactsSubTab === "all" && selectedContact?.id === contact.id;
              return (
                <div
                  key={contact.id}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: vRow.size,
                    transform: `translateY(${vRow.start}px)`,
                  }}
                >
                  <button
                    type="button"
                    data-testid={`contact-row-${contact.id}`}
                    onClick={() => {
                      setContactsSubTab("all");
                      setSelectedId(contact.id);
                      setRemarkDraft(null);
                      setDescDraft(null);
                    }}
                    className={`flex h-[52px] w-full items-center gap-2.5 rounded-[8px] px-2.5 text-left transition-colors ${
                      active ? "bg-side-sel" : "hover:bg-side-hover"
                    }`}
                  >
                    <ProAvatar accountId={activeAccountId} username={contact.username} name={contact.displayName} size={34} radius={6} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium text-ink">{formatEmojiString(contact.displayName || contact.username)}</div>
                      {contact.alias && <div className="tnum truncate text-[11px] text-ink-3">{contact.alias}</div>}
                    </div>
                    {contact.starred && <Star className="h-3 w-3 shrink-0 fill-[#eab308] text-[#eab308]" />}
                    {contact.blocked && <Ban className="h-3 w-3 shrink-0 text-danger" />}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* A-Z quick index rail */}
        <div data-testid="contacts-az-rail" className="absolute top-[128px] right-0.5 bottom-3 flex flex-col justify-center">
          {ALPHABET.map((letter) => (
            <button
              key={letter}
              type="button"
              onClick={() => jumpToLetter(letter)}
              className="w-4 rounded text-center text-[11px] leading-[14px] font-medium text-ink-3 hover:bg-accent hover:text-accent-fg"
            >
              {letter}
            </button>
          ))}
        </div>
      </aside>

      {/* Main right panel */}
      <main className="flex min-w-0 flex-1 flex-col bg-chat">
        <div {...dragRegionProps} className="flex h-[52px] shrink-0 items-center justify-between border-b border-line px-6">
          <h2 className="text-[15px] font-semibold text-ink">
            {contactsSubTab === "requests" ? "新的朋友" : contactsSubTab === "labels" ? "标签管理" : "联系人详情"}
          </h2>
          {contactsSubTab === "all" && selectedContact && (
            <button
              type="button"
              onClick={() => void handleRefreshOne()}
              className="flex h-7 items-center gap-1 rounded-[7px] bg-soft px-2.5 text-[12px] text-ink-2 hover:text-ink"
            >
              <RefreshCw className="h-3 w-3" /> 刷新资料
            </button>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {contactsSubTab === "requests" ? (
            <ContactRequestsPanel />
          ) : contactsSubTab === "labels" ? (
            <ContactLabelsPanel contacts={contacts} />
          ) : selectedContact ? (
            <div className="mx-auto max-w-[580px] space-y-5 px-8 py-8">
              <div className="flex items-center gap-4 border-b border-line pb-5">
                <ProAvatar accountId={activeAccountId} username={selectedContact.username} name={selectedContact.displayName} size={68} radius={10} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h2 className="truncate text-[20px] font-semibold text-ink">
                      {formatEmojiString(selectedContact.displayName || selectedContact.username)}
                    </h2>
                    {selectedContact.starred && <Star className="h-4 w-4 fill-[#eab308] text-[#eab308]" />}
                  </div>
                  {selectedContact.nickname && selectedContact.nickname !== selectedContact.displayName && (
                    <p className="mt-0.5 text-[12px] text-ink-3">昵称：{selectedContact.nickname}</p>
                  )}
                  <p className="tnum mt-0.5 text-[12px] text-ink-3">微信号：{selectedContact.alias || selectedContact.username}</p>
                </div>
              </div>

              <dl className="grid grid-cols-[88px_1fr] gap-y-3.5 border-b border-line pb-5 text-[13px]">
                <dt className="text-ink-3">备注名</dt>
                <dd className="flex items-center gap-2">
                  {remarkDraft !== null ? (
                    <>
                      <input
                        autoFocus
                        value={remarkDraft}
                        onChange={(e) => setRemarkDraft(e.target.value)}
                        className="h-7 flex-1 rounded-[6px] border border-line-2 bg-field px-2 text-[13px] text-ink outline-none"
                      />
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          void patchContact({ remark: remarkDraft.trim() }, "已更新备注");
                          setRemarkDraft(null);
                        }}
                        className="h-7 rounded-[6px] px-2.5 text-[12px] font-medium"
                        style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                      >
                        保存
                      </button>
                      <button type="button" onClick={() => setRemarkDraft(null)} className="h-7 rounded-[6px] bg-soft px-2 text-[12px] text-ink-2">
                        取消
                      </button>
                    </>
                  ) : (
                    <button type="button" onClick={() => setRemarkDraft(selectedContact.remark ?? "")} className="text-left text-ink hover:text-accent-ink">
                      {selectedContact.remark || "点击设置备注"}
                    </button>
                  )}
                </dd>

                <dt className="text-ink-3">描述</dt>
                <dd className="flex items-center gap-2">
                  {descDraft !== null ? (
                    <>
                      <input
                        autoFocus
                        value={descDraft}
                        onChange={(e) => setDescDraft(e.target.value)}
                        className="h-7 flex-1 rounded-[6px] border border-line-2 bg-field px-2 text-[13px] text-ink outline-none"
                      />
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          void patchContact({ description: descDraft.trim() }, "已更新联系人描述");
                          setDescDraft(null);
                        }}
                        className="h-7 rounded-[6px] px-2.5 text-[12px] font-medium"
                        style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                      >
                        保存
                      </button>
                      <button type="button" onClick={() => setDescDraft(null)} className="h-7 rounded-[6px] bg-soft px-2 text-[12px] text-ink-2">
                        取消
                      </button>
                    </>
                  ) : (
                    <button type="button" onClick={() => setDescDraft(selectedContact.description ?? "")} className="text-left text-ink hover:text-accent-ink">
                      {selectedContact.description || "添加描述"}
                    </button>
                  )}
                </dd>

                <dt className="text-ink-3">标签</dt>
                <dd className="flex flex-wrap items-center gap-1.5">
                  {(selectedContact.labels ?? []).map((lbl) => (
                    <span key={lbl.id} className="rounded-[6px] bg-soft px-2 py-0.5 text-[12px] text-ink">
                      {lbl.name || labelsById.get(lbl.id) || `#${lbl.id}`}
                    </span>
                  ))}
                  <button type="button" onClick={() => setContactsSubTab("labels")} className="text-[12px] text-link hover:underline">
                    管理标签
                  </button>
                </dd>

                <dt className="text-ink-3">备注图片</dt>
                <dd className="space-y-2">
                  {remarkImgUrl && (
                    <div className="relative inline-block overflow-hidden rounded-[8px] border border-line">
                      <img src={remarkImgUrl} alt="备注图片" className="max-h-[140px] object-contain" />
                      <button
                        type="button"
                        onClick={() => void handleRemoveRemarkImage()}
                        className="absolute top-1 right-1 rounded bg-black/70 px-1.5 py-0.5 text-[11px] text-white"
                      >
                        移除
                      </button>
                    </div>
                  )}
                  <div>
                    <button
                      type="button"
                      onClick={() => remarkImgInputRef.current?.click()}
                      className="flex h-7 items-center gap-1.5 rounded-[7px] bg-soft px-2.5 text-[12px] text-ink hover:bg-side-hover"
                    >
                      <ImagePlus className="h-3.5 w-3.5" /> {remarkImgUrl ? "更换备注图片" : "上传备注图片"}
                    </button>
                    <input
                      ref={remarkImgInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleUploadRemarkImage(file);
                        e.target.value = "";
                      }}
                    />
                  </div>
                </dd>
              </dl>

              {/* Privacy & Star/Block toggles */}
              <div className="rounded-[12px] border border-line bg-panel p-3.5">
                <div className="mb-2.5 flex items-center gap-1.5 text-[12px] font-medium text-ink-3">
                  <Shield className="h-3.5 w-3.5" /> 朋友权限与标记
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {[
                    {
                      label: "星标朋友",
                      active: Boolean(selectedContact.starred),
                      onClick: () => void patchContact({ starred: !selectedContact.starred }, selectedContact.starred ? "已取消星标" : "已设为星标朋友"),
                    },
                    {
                      label: "加入黑名单",
                      active: Boolean(selectedContact.blocked),
                      onClick: () => void patchContact({ blocked: !selectedContact.blocked }, selectedContact.blocked ? "已移出黑名单" : "已加入黑名单"),
                    },
                    {
                      label: "仅聊天",
                      active: Boolean(privacy.chatsOnly),
                      onClick: () => void patchContact({ privacy: { ...privacy, chatsOnly: !privacy.chatsOnly } }, "已更新朋友权限"),
                    },
                    {
                      label: "不让他看朋友圈",
                      active: Boolean(privacy.hideMyPosts),
                      onClick: () => void patchContact({ privacy: { ...privacy, hideMyPosts: !privacy.hideMyPosts } }, "已更新朋友圈权限"),
                    },
                    {
                      label: "不看他朋友圈",
                      active: Boolean(privacy.hideTheirPosts),
                      onClick: () => void patchContact({ privacy: { ...privacy, hideTheirPosts: !privacy.hideTheirPosts } }, "已更新朋友圈权限"),
                    },
                  ].map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      disabled={saving}
                      onClick={item.onClick}
                      className="flex h-8 items-center justify-between rounded-[7px] bg-soft-2 px-3 text-[12px] hover:bg-soft"
                    >
                      <span className="text-ink">{item.label}</span>
                      <span className={item.active ? "font-medium text-accent-ink" : "text-ink-3"}>{item.active ? "已开启" : "关闭"}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveThreadId(selectedContact.id);
                    setActiveNav("chats");
                  }}
                  className="flex h-10 items-center gap-2 rounded-[9px] px-7 text-[14px] font-medium"
                  style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                >
                  <MessageCircle className="h-4 w-4" /> 发消息
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMomentsSubView({ kind: "album", username: selectedContact.username });
                    setActiveNav("moments");
                  }}
                  className="flex h-10 items-center gap-2 rounded-[9px] bg-soft px-5 text-[13px] font-medium text-ink hover:bg-side-hover"
                >
                  <Compass className="h-4 w-4" /> 查看朋友圈
                </button>
                <button
                  type="button"
                  onClick={() => void handleRemoveContact()}
                  className="flex h-10 items-center gap-1.5 rounded-[9px] bg-danger/10 px-4 text-[13px] font-medium text-danger hover:bg-danger/15"
                >
                  <Trash2 className="h-4 w-4" /> 删除好友
                </button>
              </div>
            </div>
          ) : (
            <div className="flex h-full items-center justify-center text-[13px] text-ink-3">选择联系人查看详情</div>
          )}
        </div>
      </main>
    </div>
  );
});
