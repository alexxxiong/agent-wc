import { memo, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  BellOff,
  Bookmark,
  Check,
  Edit3,
  LogOut,
  Pin,
  QrCode,
  RefreshCw,
  Search,
  Shield,
  ShieldOff,
  Trash2,
  UserMinus,
  UserPlus,
  X,
} from "lucide-react";
import type { NativeGroup, NativeGroupMember, NativeThread } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { formatEmojiString } from "../lib/emoji.ts";
import { isGroupThread, localizePreviewText, sortThreads } from "../lib/format.ts";
import { canFoldThread, resolveMessageSenderName, resolveThreadDisplayName } from "../lib/thread-organization.ts";
import { dragRegionProps } from "../lib/window-drag.ts";
import { useGroupPinsQuery } from "../hooks/use-wechat-queries.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore } from "../store/ui-store.ts";
import { ProAvatar } from "./Avatar.tsx";

export const ThreadInfoDrawer = memo(function ThreadInfoDrawer({ thread, members }: { thread: NativeThread; members: NativeGroupMember[] }) {
  const { connection, activeAccountId, activeAccount } = useConnection();
  const queryClient = useQueryClient();
  const setInfoDrawerOpen = useUiStore((s) => s.setInfoDrawerOpen);
  const setGroupQrRoomId = useUiStore((s) => s.setGroupQrRoomId);
  const setActiveThreadId = useUiStore((s) => s.setActiveThreadId);
  const showToast = useUiStore((s) => s.showToast);
  const groupsById = useEntityStore((s) => s.groupsById);
  const contactsById = useEntityStore((s) => s.contactsById);
  const threadsById = useEntityStore((s) => s.threadsById);
  const groupMembersByRoomId = useEntityStore((s) => s.groupMembersByRoomId);
  const resolvedPeerNames = useEntityStore((s) => s.resolvedPeerNames);

  const isGroup = isGroupThread(thread);
  const cachedGroup = isGroup ? groupsById.get(thread.id) : undefined;

  const groupQuery = useQuery({
    queryKey: ["group-detail", activeAccountId, thread.id],
    enabled: Boolean(connection && activeAccountId && isGroup),
    staleTime: 20_000,
    queryFn: () => connection!.client.group(activeAccountId!, thread.id),
  });
  const group: NativeGroup | undefined = groupQuery.data ?? cachedGroup;

  const pinsQuery = useGroupPinsQuery(isGroup ? thread.id : null);

  const [memberSearch, setMemberSearch] = useState("");
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [memberDetail, setMemberDetail] = useState<string | null>(null);
  const [editingField, setEditingField] = useState<null | "name" | "myName" | "remark" | "announcement">(null);
  const [fieldDraft, setFieldDraft] = useState("");
  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [addSelectedIds, setAddSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const membersScrollRef = useRef<HTMLDivElement>(null);

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return members;
    return members.filter((m) => `${m.displayName ?? ""} ${m.username}`.toLowerCase().includes(q));
  }, [memberSearch, members]);

  const memberVirtualizer = useVirtualizer({
    count: filteredMembers.length,
    getScrollElement: () => membersScrollRef.current,
    estimateSize: () => 46,
    overscan: 6,
  });

  const candidateFriends = useMemo(() => {
    const inGroup = new Set(members.map((m) => m.username));
    return [...contactsById.values()].filter((c) => c.relation === "friend" && !inGroup.has(c.username));
  }, [contactsById, members]);

  const updateLocal = (patch: Partial<NativeThread>) => {
    if (!activeAccountId) return;
    queryClient.setQueryData<NativeThread[]>(["threads", activeAccountId], (prev) => {
      if (!prev) return prev;
      const next = sortThreads(prev.map((item) => (item.id === thread.id ? { ...item, ...patch } : item)));
      useEntityStore.getState().setThreads(next, activeAccountId);
      return next;
    });
  };

  const groupMembersById = useMemo(() => {
    const map = new Map<string, NativeGroupMember>();
    for (const m of members) map.set(m.username, m);
    return map;
  }, [members]);

  const resolvedThreadTitle = useMemo(() => {
    const mergedGroups = group ? new Map(groupsById).set(thread.id, group) : groupsById;
    const mergedMembers = members.length ? new Map(groupMembersByRoomId).set(thread.id, members) : groupMembersByRoomId;
    return resolveThreadDisplayName(thread, {
      contactsById,
      groupsById: mergedGroups,
      groupMembersByRoomId: mergedMembers,
      resolvedPeerNames,
      ownUsername: activeAccount?.username ?? null,
    });
  }, [activeAccount?.username, contactsById, group, groupMembersByRoomId, groupsById, members, resolvedPeerNames, thread]);

  const toggleSetting = async (field: "pinned" | "muted" | "folded") => {
    if (!connection || !activeAccountId) return;
    const next = !thread[field];
    if (field === "folded" && next && !thread.muted) {
      showToast("请先开启「消息免打扰」后再折叠该会话");
      return;
    }
    updateLocal({ [field]: next, ...(field === "folded" && next ? { pinned: false } : {}) });
    try {
      if (field === "pinned") await connection.client.setThreadPinned(activeAccountId, thread.id, next);
      else if (field === "muted") await connection.client.setThreadMuted(activeAccountId, thread.id, next);
      else await connection.client.setThreadFolded(activeAccountId, thread.id, next);
    } catch (err) {
      updateLocal({ [field]: thread[field], pinned: thread.pinned });
      showToast(err instanceof Error ? err.message : "更新会话设置失败");
    }
  };

  const refreshGroupAll = async () => {
    if (!connection || !activeAccountId || !isGroup || busy) return;
    setBusy(true);
    try {
      await Promise.allSettled([
        connection.client.refreshGroup(activeAccountId, thread.id),
        connection.client.refreshGroupMembers(activeAccountId, thread.id),
        connection.client.lookupGroup(activeAccountId, thread.id),
        connection.client.syncGroups(activeAccountId),
      ]);
      void queryClient.invalidateQueries({ queryKey: ["group-detail", activeAccountId, thread.id] });
      void queryClient.invalidateQueries({ queryKey: ["group-members", activeAccountId, thread.id] });
      void queryClient.invalidateQueries({ queryKey: ["group-pins", activeAccountId, thread.id] });
      void queryClient.invalidateQueries({ queryKey: ["groups", activeAccountId] });
      showToast("已刷新群聊与成员信息");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "刷新群信息失败");
    } finally {
      setBusy(false);
    }
  };

  const saveEditField = async () => {
    if (!connection || !activeAccountId || !editingField || busy) return;
    setBusy(true);
    try {
      const value = fieldDraft.trim();
      if (editingField === "name" && value) {
        await connection.client.renameGroup(activeAccountId, thread.id, value, `rename-${crypto.randomUUID()}`);
        updateLocal({ displayName: value });
        showToast("已更新群名称");
      } else if (editingField === "myName") {
        await connection.client.setMyGroupName(activeAccountId, thread.id, value);
        showToast("已更新我在本群的昵称");
      } else if (editingField === "remark") {
        await connection.client.setGroupRemark(activeAccountId, thread.id, value);
        showToast("已更新群备注");
      } else if (editingField === "announcement") {
        if (value) {
          await connection.client.publishGroupAnnouncement(activeAccountId, thread.id, value, `ann-${crypto.randomUUID()}`);
          showToast("已发布群公告");
        } else {
          await connection.client.clearGroupAnnouncement(activeAccountId, thread.id);
          showToast("已清空群公告");
        }
      }
      setEditingField(null);
      void queryClient.invalidateQueries({ queryKey: ["group-detail", activeAccountId, thread.id] });
      void queryClient.invalidateQueries({ queryKey: ["groups", activeAccountId] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : "保存群设置失败");
    } finally {
      setBusy(false);
    }
  };

  const handleClearAnnouncement = async () => {
    if (!connection || !activeAccountId || busy) return;
    setBusy(true);
    try {
      await connection.client.clearGroupAnnouncement(activeAccountId, thread.id);
      void queryClient.invalidateQueries({ queryKey: ["group-detail", activeAccountId, thread.id] });
      showToast("已清空群公告");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "清空群公告失败");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSavedToContacts = async () => {
    if (!connection || !activeAccountId || !group) return;
    try {
      const next = !group.savedToContacts;
      await connection.client.setGroupSavedToContacts(activeAccountId, thread.id, next);
      void queryClient.invalidateQueries({ queryKey: ["group-detail", activeAccountId, thread.id] });
      showToast(next ? "已保存到通讯录" : "已从通讯录移除");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "设置失败");
    }
  };

  const handleToggleJoinApproval = async () => {
    if (!connection || !activeAccountId || !group) return;
    try {
      const next = !group.joinApproval;
      await connection.client.setGroupJoinApproval(activeAccountId, thread.id, next);
      void queryClient.invalidateQueries({ queryKey: ["group-detail", activeAccountId, thread.id] });
      showToast(next ? "已开启群聊邀请确认" : "已关闭群聊邀请确认");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "入群审核设置失败");
    }
  };

  const handleAddMembers = async () => {
    if (!connection || !activeAccountId || !addSelectedIds.length) return;
    setBusy(true);
    try {
      await connection.client.addGroupMembers(activeAccountId, thread.id, addSelectedIds, `addm-${crypto.randomUUID()}`);
      setAddSelectedIds([]);
      setAddMemberOpen(false);
      void queryClient.invalidateQueries({ queryKey: ["group-members", activeAccountId, thread.id] });
      showToast(`已邀请 ${addSelectedIds.length} 位成员入群`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "邀请成员失败");
    } finally {
      setBusy(false);
    }
  };

  const handleInspectMember = async (member: NativeGroupMember) => {
    if (selectedMemberId === member.username) {
      setSelectedMemberId(null);
      setMemberDetail(null);
      return;
    }
    setSelectedMemberId(member.username);
    setMemberDetail(null);
    if (!connection || !activeAccountId) return;
    try {
      const info = await connection.client.groupMember(activeAccountId, thread.id, member.username);
      setMemberDetail(info.member?.displayName || member.displayName || member.username);
    } catch {
      setMemberDetail(member.displayName || member.username);
    }
  };

  const handleRemoveMember = async (username: string) => {
    if (!connection || !activeAccountId) return;
    try {
      await connection.client.removeGroupMembers(activeAccountId, thread.id, [username], `rmm-${crypto.randomUUID()}`);
      setSelectedMemberId(null);
      void queryClient.invalidateQueries({ queryKey: ["group-members", activeAccountId, thread.id] });
      showToast("已移出群成员");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "移出成员失败");
    }
  };

  const handleToggleAdmin = async (username: string, isAdmin: boolean) => {
    if (!connection || !activeAccountId) return;
    try {
      if (isAdmin) await connection.client.removeGroupAdministrator(activeAccountId, thread.id, username);
      else await connection.client.addGroupAdministrator(activeAccountId, thread.id, username);
      void queryClient.invalidateQueries({ queryKey: ["group-detail", activeAccountId, thread.id] });
      showToast(isAdmin ? "已取消群管理员" : "已设为群管理员");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "管理员操作失败");
    }
  };

  const handleUnpinMessage = async (pinId: number) => {
    if (!connection || !activeAccountId) return;
    try {
      await connection.client.unpinGroupMessage(activeAccountId, thread.id, pinId);
      void queryClient.invalidateQueries({ queryKey: ["group-pins", activeAccountId, thread.id] });
      showToast("已取消置顶消息");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "取消置顶失败");
    }
  };

  const handleLeaveGroup = async () => {
    if (!connection || !activeAccountId) return;
    if (!window.confirm(`确定要退出群聊「${resolvedThreadTitle}」吗？`)) return;
    try {
      await connection.client.leaveGroup(activeAccountId, thread.id, `leave-${crypto.randomUUID()}`);
      setInfoDrawerOpen(false);
      setActiveThreadId(null);
      void queryClient.invalidateQueries({ queryKey: ["threads", activeAccountId] });
      void queryClient.invalidateQueries({ queryKey: ["groups", activeAccountId] });
      showToast("已退出群聊");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "退群失败");
    }
  };

  const adminsSet = new Set(group?.administratorIds ?? []);
  const pins = pinsQuery.data?.items ?? [];

  return (
    <aside data-testid="thread-info-drawer" className="flex w-[304px] shrink-0 flex-col border-l border-line bg-side">
      <div {...dragRegionProps} className="flex h-[52px] shrink-0 items-center justify-between border-b border-line px-4">
        <span className="text-[14px] font-semibold text-ink">{isGroup ? "群聊信息" : "聊天详情"}</span>
        <div className="flex items-center gap-1">
          {isGroup && (
            <button
              type="button"
              disabled={busy}
              title="刷新群资料与成员"
              onClick={() => void refreshGroupAll()}
              className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-2 hover:bg-side-hover hover:text-ink"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setInfoDrawerOpen(false)}
            className="grid h-7 w-7 place-items-center rounded-[7px] text-ink-2 hover:bg-side-hover hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-3.5 text-[13px]">
        {/* Header card */}
        <div className="flex items-center gap-3">
          <ProAvatar accountId={activeAccountId} username={thread.id} name={resolvedThreadTitle} size={46} radius={8} />
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold text-ink">{formatEmojiString(resolvedThreadTitle)}</div>
            <div className="tnum truncate text-[11px] text-ink-3">{thread.id}</div>
          </div>
          {isGroup && (
            <button
              type="button"
              data-testid="group-qr-btn"
              title="群二维码"
              onClick={() => setGroupQrRoomId(thread.id)}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] border border-line bg-panel text-ink-2 hover:text-ink"
            >
              <QrCode className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Group editable fields */}
        {isGroup && (
          <div className="space-y-1 rounded-[10px] border border-line bg-panel p-2">
            {[
              {
                key: "name" as const,
                label: "群聊名称",
                value:
                  (group?.displayName && group.displayName !== thread.id ? group.displayName : "") ||
                  (thread.displayName && thread.displayName !== thread.id ? thread.displayName : "") ||
                  "未命名",
              },
              { key: "remark" as const, label: "群备注", value: group?.remark || "未设置" },
              { key: "myName" as const, label: "我在本群的昵称", value: group?.myDisplayName || "未设置" },
            ].map((row) => (
              <div key={row.key} className="rounded-[7px] px-2.5 py-1.5 hover:bg-soft-2">
                {editingField === row.key ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      autoFocus
                      value={fieldDraft}
                      onChange={(e) => setFieldDraft(e.target.value)}
                      placeholder={row.label}
                      className="h-7 min-w-0 flex-1 rounded-[6px] border border-line-2 bg-field px-2 text-[12px] text-ink outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void saveEditField()}
                      className="grid h-7 w-7 place-items-center rounded-[6px] bg-accent text-accent-fg"
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" onClick={() => setEditingField(null)} className="grid h-7 w-7 place-items-center rounded-[6px] bg-soft text-ink-2">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingField(row.key);
                      setFieldDraft(row.value === "未设置" || row.value === "未命名" ? "" : row.value);
                    }}
                    className="flex w-full items-center justify-between gap-2 text-left"
                  >
                    <span className="shrink-0 text-[12px] text-ink-3">{row.label}</span>
                    <span className="flex min-w-0 items-center gap-1 truncate text-[12px] text-ink">
                      <span className="truncate">{row.value}</span>
                      <Edit3 className="h-3 w-3 shrink-0 text-ink-3" />
                    </span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Group Announcement */}
        {isGroup && (
          <div className="rounded-[10px] border border-line bg-panel p-3">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-medium text-ink-3">群公告</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="edit-announcement-btn"
                  onClick={() => {
                    setEditingField("announcement");
                    setFieldDraft(group?.announcement ?? "");
                  }}
                  className="text-[11px] font-medium text-link hover:underline"
                >
                  编辑
                </button>
                {group?.announcement && (
                  <button type="button" onClick={() => void handleClearAnnouncement()} className="text-[11px] text-danger hover:underline">
                    清空
                  </button>
                )}
              </div>
            </div>
            {editingField === "announcement" ? (
              <div className="space-y-2">
                <textarea
                  autoFocus
                  data-testid="announcement-textarea"
                  value={fieldDraft}
                  onChange={(e) => setFieldDraft(e.target.value)}
                  rows={3}
                  placeholder="输入群公告内容（留空保存将清空公告）"
                  className="w-full rounded-[7px] border border-line-2 bg-field p-2 text-[12px] text-ink outline-none"
                />
                <div className="flex justify-end gap-1.5">
                  <button type="button" onClick={() => setEditingField(null)} className="h-7 rounded-[6px] bg-soft px-2.5 text-[11px] text-ink-2">
                    取消
                  </button>
                  <button
                    type="button"
                    data-testid="save-announcement-btn"
                    onClick={() => void saveEditField()}
                    className="h-7 rounded-[6px] px-2.5 text-[11px] font-medium"
                    style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                  >
                    发布公告
                  </button>
                </div>
              </div>
            ) : (
              <p data-testid="group-announcement-text" className="whitespace-pre-wrap text-[12px] leading-[1.55] text-ink-2">
                {group?.announcement || "暂无群公告，点击右上角「编辑」可发布"}
              </p>
            )}
          </div>
        )}

        {/* Group Pinned Messages (max 5) */}
        {isGroup && (
          <div className="rounded-[10px] border border-line bg-panel p-3">
            <div className="tnum mb-1.5 flex items-center justify-between text-[11px] font-medium text-ink-3">
              <span>群置顶消息（{pins.length}/5）</span>
            </div>
            {pins.length === 0 ? (
              <div className="text-[12px] text-ink-3">右键聊天消息可置顶到群顶部</div>
            ) : (
              <div className="space-y-1.5">
                {pins.map((pin) => {
                  const pinSender = pin.senderId
                    ? resolveMessageSenderName(pin.senderId, {
                        contactsById,
                        threadsById,
                        groupMembersById,
                        resolvedPeerNames,
                      })
                    : "";
                  const pinText = formatEmojiString(localizePreviewText(pin.summary) || "置顶消息");
                  return (
                    <div key={pin.id} className="flex items-start justify-between gap-2 rounded-[7px] bg-soft-2 px-2 py-1.5 text-[12px]">
                      <span className="line-clamp-2 flex-1 text-ink">{pinSender ? `${pinSender}: ${pinText}` : pinText}</span>
                      <button type="button" title="取消置顶" onClick={() => void handleUnpinMessage(pin.id)} className="text-ink-3 hover:text-danger">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Switches */}
        <div className="space-y-0.5 rounded-[10px] border border-line bg-panel p-2">
          <button
            type="button"
            onClick={() => void toggleSetting("pinned")}
            className="flex h-8 w-full items-center justify-between rounded-[7px] px-2 hover:bg-soft-2"
          >
            <span className="flex items-center gap-2 text-ink">
              <Pin className="h-3.5 w-3.5 text-ink-2" /> 置顶聊天
            </span>
            <span className={`text-[12px] ${thread.pinned ? "font-medium text-accent-ink" : "text-ink-3"}`}>{thread.pinned ? "已开启" : "关闭"}</span>
          </button>

          <button
            type="button"
            onClick={() => void toggleSetting("muted")}
            className="flex h-8 w-full items-center justify-between rounded-[7px] px-2 hover:bg-soft-2"
          >
            <span className="flex items-center gap-2 text-ink">
              <BellOff className="h-3.5 w-3.5 text-ink-2" /> 消息免打扰
            </span>
            <span className={`text-[12px] ${thread.muted ? "font-medium text-accent-ink" : "text-ink-3"}`}>{thread.muted ? "已开启" : "关闭"}</span>
          </button>

          {(thread.folded === true || canFoldThread(thread)) && (
            <button
              type="button"
              data-testid="drawer-toggle-fold"
              disabled={!thread.folded && !thread.muted}
              onClick={() => void toggleSetting("folded")}
              className="flex h-8 w-full items-center justify-between rounded-[7px] px-2 hover:bg-soft-2 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="flex items-center gap-2 text-ink">
                <Archive className="h-3.5 w-3.5 text-ink-2" /> {isGroup ? "折叠该群聊" : "折叠该聊天"}
              </span>
              <span className={`text-[12px] ${thread.folded ? "font-medium text-accent-ink" : "text-ink-3"}`}>
                {thread.folded ? "已折叠" : thread.muted ? "关闭" : "需先免打扰"}
              </span>
            </button>
          )}

          {isGroup && (
            <>
              <button
                type="button"
                onClick={() => void handleToggleSavedToContacts()}
                className="flex h-8 w-full items-center justify-between rounded-[7px] px-2 hover:bg-soft-2"
              >
                <span className="flex items-center gap-2 text-ink">
                  <Bookmark className="h-3.5 w-3.5 text-ink-2" /> 保存到通讯录
                </span>
                <span className={`text-[12px] ${group?.savedToContacts ? "font-medium text-accent-ink" : "text-ink-3"}`}>
                  {group?.savedToContacts ? "已保存" : "未保存"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => void handleToggleJoinApproval()}
                className="flex h-8 w-full items-center justify-between rounded-[7px] px-2 hover:bg-soft-2"
              >
                <span className="flex items-center gap-2 text-ink">
                  <Shield className="h-3.5 w-3.5 text-ink-2" /> 群聊邀请确认
                </span>
                <span className={`text-[12px] ${group?.joinApproval ? "font-medium text-accent-ink" : "text-ink-3"}`}>
                  {group?.joinApproval ? "需审核" : "关闭"}
                </span>
              </button>
            </>
          )}
        </div>

        {/* Virtualized Group Members with search, invite, kick & admin */}
        {isGroup && (
          <div className="rounded-[10px] border border-line bg-panel p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="tnum text-[11px] font-medium text-ink-3">群成员（{members.length}）</span>
              <button
                type="button"
                onClick={() => setAddMemberOpen((o) => !o)}
                className="flex items-center gap-1 rounded-[6px] bg-soft px-2 py-0.5 text-[11px] font-medium text-ink hover:bg-side-hover"
              >
                <UserPlus className="h-3 w-3" /> 邀请
              </button>
            </div>

            {addMemberOpen && (
              <div className="mb-2.5 rounded-[8px] border border-line bg-soft-2 p-2">
                <div className="mb-1.5 text-[11px] text-ink-2">选择要邀请的好友</div>
                <div className="max-h-[120px] space-y-1 overflow-y-auto">
                  {candidateFriends.slice(0, 30).map((f) => {
                    const checked = addSelectedIds.includes(f.username);
                    return (
                      <label key={f.username} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[12px] hover:bg-panel">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setAddSelectedIds((prev) => (prev.includes(f.username) ? prev.filter((x) => x !== f.username) : [...prev, f.username]))
                          }
                          className="accent-[var(--accent)]"
                        />
                        <span className="truncate text-ink">{f.displayName || f.username}</span>
                      </label>
                    );
                  })}
                  {candidateFriends.length === 0 && <div className="text-[11px] text-ink-3">没有可邀请的好友</div>}
                </div>
                <div className="mt-2 flex justify-end gap-1.5">
                  <button type="button" onClick={() => setAddMemberOpen(false)} className="h-6 rounded bg-panel px-2 text-[11px] text-ink-2">
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={!addSelectedIds.length || busy}
                    onClick={() => void handleAddMembers()}
                    className="h-6 rounded px-2 text-[11px] font-medium disabled:opacity-40"
                    style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                  >
                    确认邀请 ({addSelectedIds.length})
                  </button>
                </div>
              </div>
            )}

            <div className="mb-2 flex h-7 items-center gap-1.5 rounded-[7px] bg-field px-2 text-[12px]">
              <Search className="h-3 w-3 text-ink-3" />
              <input
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="搜索群成员…"
                className="min-w-0 flex-1 bg-transparent text-ink placeholder:text-ink-3 outline-none"
              />
            </div>

            <div ref={membersScrollRef} className="h-[230px] overflow-y-auto">
              <div style={{ height: memberVirtualizer.getTotalSize(), position: "relative", width: "100%" }}>
                {memberVirtualizer.getVirtualItems().map((vRow) => {
                  const m = filteredMembers[vRow.index];
                  const isOwner = group?.ownerId === m.username;
                  const isAdmin = adminsSet.has(m.username);
                  const expanded = selectedMemberId === m.username;
                  return (
                    <div
                      key={m.username}
                      style={{
                        position: "absolute",
                        top: 0,
                        left: 0,
                        width: "100%",
                        transform: `translateY(${vRow.start}px)`,
                      }}
                    >
                      <div className="flex h-[44px] items-center gap-2 rounded-[7px] px-1.5 hover:bg-soft-2">
                        <button type="button" onClick={() => void handleInspectMember(m)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                          <ProAvatar
                            accountId={activeAccountId}
                            username={m.username}
                            roomId={isGroup ? thread.id : undefined}
                            name={m.displayName}
                            size={30}
                            radius={5}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[12px] font-medium text-ink">
                              {resolveMessageSenderName(m.username, { contactsById, groupMembersById, resolvedPeerNames })}
                            </div>
                            <div className="truncate text-[11px] text-ink-3">
                              {isOwner ? "群主" : isAdmin ? "管理员" : expanded && memberDetail ? memberDetail : m.username}
                            </div>
                          </div>
                        </button>
                        {!isOwner && (
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              title={isAdmin ? "取消管理员" : "设为管理员"}
                              onClick={() => void handleToggleAdmin(m.username, isAdmin)}
                              className="grid h-6 w-6 place-items-center rounded text-ink-3 hover:bg-soft hover:text-ink"
                            >
                              {isAdmin ? <ShieldOff className="h-3.5 w-3.5" /> : <Shield className="h-3.5 w-3.5" />}
                            </button>
                            <button
                              type="button"
                              title="移出群聊"
                              onClick={() => void handleRemoveMember(m.username)}
                              className="grid h-6 w-6 place-items-center rounded text-ink-3 hover:bg-danger/10 hover:text-danger"
                            >
                              <UserMinus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {isGroup && (
          <button
            type="button"
            onClick={() => void handleLeaveGroup()}
            className="flex h-9 w-full items-center justify-center gap-1.5 rounded-[9px] border border-danger/30 bg-danger/10 text-[13px] font-medium text-danger hover:bg-danger/15"
          >
            <LogOut className="h-3.5 w-3.5" /> 删除并退出群聊
          </button>
        )}
      </div>
    </aside>
  );
});
