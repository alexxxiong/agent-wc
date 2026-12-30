import { memo, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useQueryClient } from "@tanstack/react-query";
import { MessageCircle, RefreshCw, Search, Star, X } from "lucide-react";
import type { NativeContact } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { formatEmojiString } from "../lib/emoji.ts";
import { useUiStore } from "../store/ui-store.ts";
import { ProAvatar } from "./Avatar.tsx";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ#".split("");

function contactBucket(name: string): string {
  const first = name.trim().charAt(0).toUpperCase();
  return /^[A-Z]$/.test(first) ? first : "#";
}

export const ContactsView = memo(function ContactsView({ contacts }: { contacts: NativeContact[] }) {
  const { connection, activeAccountId } = useConnection();
  const queryClient = useQueryClient();
  const sidebarWidth = useUiStore((s) => s.sidebarWidth);
  const setActiveNav = useUiStore((s) => s.setActiveNav);
  const setActiveThreadId = useUiStore((s) => s.setActiveThreadId);
  const showToast = useUiStore((s) => s.showToast);

  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [remarkDraft, setRemarkDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);

  const sortedContacts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = contacts
      .filter((c) => c.relation === "friend" || !q)
      .filter((c) => {
        if (!q) return true;
        return `${c.displayName ?? ""} ${c.nickname ?? ""} ${c.remark ?? ""} ${c.username}`.toLowerCase().includes(q);
      })
      .sort((a, b) => (a.displayName || a.username).localeCompare(b.displayName || b.username, "zh-CN"));
    return list;
  }, [contacts, query]);

  const virtualizer = useVirtualizer({
    count: sortedContacts.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 52,
    overscan: 8,
  });

  const selectedContact = useMemo(() => sortedContacts.find((c) => c.id === selectedId) ?? sortedContacts[0] ?? null, [selectedId, sortedContacts]);

  const jumpToLetter = (letter: string) => {
    const idx = sortedContacts.findIndex((c) => contactBucket(c.displayName || c.username) === letter);
    if (idx >= 0) virtualizer.scrollToIndex(idx, { align: "start" });
  };

  const handleSaveRemark = async () => {
    if (!connection || !activeAccountId || !selectedContact || remarkDraft === null) return;
    setSaving(true);
    try {
      await connection.client.updateContact(activeAccountId, selectedContact.username, {
        expectedVersion: selectedContact.privacyVersion ?? "",
        remark: remarkDraft.trim(),
      });
      setRemarkDraft(null);
      void queryClient.invalidateQueries({ queryKey: ["contacts", activeAccountId] });
      showToast("已更新联系人备注");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "备注更新失败");
    } finally {
      setSaving(false);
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

  return (
    <div className="flex min-w-0 flex-1 overflow-hidden">
      {/* Contacts virtualized sidebar */}
      <aside style={{ width: sidebarWidth }} className="relative flex shrink-0 flex-col border-r border-line bg-side">
        <div data-tauri-drag-region className="flex h-[52px] shrink-0 items-center gap-2 px-3 pl-[18px]">
          <div className="flex h-[28px] min-w-0 flex-1 items-center gap-1.5 rounded-[7px] bg-field px-2 text-[13px] text-ink-3">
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

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-1.5 pr-5 pb-2">
          <div style={{ height: virtualizer.getTotalSize(), position: "relative", width: "100%" }}>
            {virtualizer.getVirtualItems().map((vRow) => {
              const contact = sortedContacts[vRow.index];
              const active = selectedContact?.id === contact.id;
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
                    onClick={() => {
                      setSelectedId(contact.id);
                      setRemarkDraft(null);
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
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* A-Z quick index rail */}
        <div className="absolute top-[60px] right-0.5 bottom-3 flex flex-col justify-center">
          {ALPHABET.map((letter) => (
            <button
              key={letter}
              type="button"
              onClick={() => jumpToLetter(letter)}
              className="w-4 rounded text-center text-[11px] leading-[15px] font-medium text-ink-3 hover:bg-accent hover:text-accent-fg"
            >
              {letter}
            </button>
          ))}
        </div>
      </aside>

      {/* Contact profile card */}
      <main className="flex min-w-0 flex-1 flex-col bg-chat">
        <div data-tauri-drag-region className="h-[52px] shrink-0 border-b border-line" />
        <div className="flex-1 overflow-y-auto">
          {selectedContact ? (
            <div className="mx-auto max-w-[520px] px-10 py-12">
              <div className="flex items-center gap-4 border-b border-line pb-6">
                <ProAvatar accountId={activeAccountId} username={selectedContact.username} name={selectedContact.displayName} size={68} radius={10} />
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-[20px] font-semibold text-ink">{formatEmojiString(selectedContact.displayName || selectedContact.username)}</h2>
                  {selectedContact.nickname && selectedContact.nickname !== selectedContact.displayName && (
                    <p className="mt-0.5 text-[12px] text-ink-3">昵称：{selectedContact.nickname}</p>
                  )}
                  <p className="tnum mt-0.5 text-[12px] text-ink-3">微信号：{selectedContact.alias || selectedContact.username}</p>
                </div>
              </div>

              <dl className="grid grid-cols-[80px_1fr] gap-y-3.5 border-b border-line py-5 text-[13px]">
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
                        onClick={() => void handleSaveRemark()}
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

                <dt className="text-ink-3">关系状态</dt>
                <dd className="text-ink">{selectedContact.relation === "friend" ? "已添加好友" : selectedContact.relation}</dd>

                {selectedContact.gender && (
                  <>
                    <dt className="text-ink-3">性别</dt>
                    <dd className="text-ink">{selectedContact.gender === "male" ? "男" : "女"}</dd>
                  </>
                )}
              </dl>

              <div className="flex justify-center pt-7">
                <button
                  type="button"
                  onClick={() => {
                    setActiveThreadId(selectedContact.id);
                    setActiveNav("chats");
                  }}
                  className="flex h-10 items-center gap-2 rounded-[9px] px-8 text-[14px] font-medium"
                  style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                >
                  <MessageCircle className="h-4 w-4" /> 发消息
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
