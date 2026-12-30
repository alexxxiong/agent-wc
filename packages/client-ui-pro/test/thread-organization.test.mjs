import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sortThreads } from "../src/lib/format.ts";
import {
  buildSidebarEntries,
  canFoldThread,
  isRawWechatId,
  isServiceAccountThread,
  isSubscriptionAccountThread,
  resolveMessageSenderName,
  resolveThreadDisplayName,
  resolveThreadPreviewSenderName,
} from "../src/lib/thread-organization.ts";

function makeThread(overrides) {
  return {
    id: "wxid_default",
    peerId: overrides.id ?? "wxid_default",
    accountId: "acc1",
    kind: "direct",
    displayName: "默认联系人",
    unreadCount: 0,
    markedUnread: false,
    badgeCount: 0,
    pinned: false,
    muted: false,
    folded: false,
    readStateVersion: "v1",
    history: { coverage: "partial", localCount: null },
    version: "1",
    lastMessage: {
      id: "m1",
      senderId: overrides.id ?? "wxid_default",
      senderName: null,
      direction: "incoming",
      type: 1,
      text: "你好",
      createdAt: "2026-12-30T10:00:00.000Z",
    },
    ...overrides,
  };
}

describe("thread-organization: classification & folding support", () => {
  it("distinguishes subscription accounts vs service accounts and allows folding direct/openim/group chats", () => {
    const sub = makeThread({
      id: "gh_sub_1",
      classification: { category: "business", namespace: "wechat", businessKind: "official_account", businessType: 0, openIm: null },
    });
    const svc = makeThread({
      id: "gh_svc_1",
      classification: { category: "business", namespace: "wechat", businessKind: "service_account", businessType: 1, openIm: null },
    });
    const openim = makeThread({
      id: "78813001@openim",
      kind: "direct",
      classification: { category: "openim", namespace: "openim", businessKind: null, businessType: null, openIm: null },
    });
    const group = makeThread({
      id: "52883869110@chatroom",
      kind: "group",
      classification: { category: "group", namespace: "wechat", businessKind: null, businessType: null, openIm: null },
    });
    const wecomGroup = makeThread({
      id: "12345@im.chatroom",
      kind: "group",
      classification: { category: "group", namespace: "im_chatroom", businessKind: null, businessType: null, openIm: null },
    });
    const filehelper = makeThread({
      id: "filehelper",
      kind: "system",
      classification: { category: "system", namespace: "wechat", businessKind: null, businessType: null, openIm: null },
    });

    assert.equal(isSubscriptionAccountThread(sub), true);
    assert.equal(isServiceAccountThread(sub), false);
    assert.equal(isServiceAccountThread(svc), true);
    assert.equal(isSubscriptionAccountThread(svc), false);

    assert.equal(canFoldThread(openim), true);
    assert.equal(canFoldThread(group), true);
    assert.equal(canFoldThread(makeThread({ id: "wxid_friend" })), true);
    assert.equal(canFoldThread(wecomGroup), false);
    assert.equal(canFoldThread(filehelper), false);
    assert.equal(canFoldThread(sub), false);
    assert.equal(canFoldThread(svc), false);
  });
});

describe("thread-organization: buildSidebarEntries (folded, pinned, subscription & service)", () => {
  it("keeps pinned chats (including pinned official accounts) on top, folds ALL folded chats (including openim), and collapses unpinned official/service accounts", () => {
    const pinnedFriend = makeThread({
      id: "wxid_boss",
      displayName: "张总",
      pinned: true,
      lastMessage: {
        id: "m1",
        senderId: "wxid_boss",
        senderName: null,
        direction: "incoming",
        type: 1,
        text: "周报发我",
        createdAt: "2026-12-30T08:00:00.000Z",
      },
    });
    const pinnedOA = makeThread({
      id: "gh_pinned_oa",
      displayName: "重要订阅号",
      pinned: true,
      classification: { category: "business", namespace: "wechat", businessKind: "official_account", businessType: 0, openIm: null },
      lastMessage: {
        id: "m2",
        senderId: "gh_pinned_oa",
        senderName: null,
        direction: "incoming",
        type: 49,
        text: "[Article] 重要通知",
        createdAt: "2026-12-30T07:00:00.000Z",
      },
    });
    const regularFriend = makeThread({
      id: "wxid_alice",
      displayName: "Alice",
      lastMessage: {
        id: "m3",
        senderId: "wxid_alice",
        senderName: null,
        direction: "incoming",
        type: 1,
        text: "晚上见",
        createdAt: "2026-12-30T11:00:00.000Z",
      },
    });
    const foldedOpenIm = makeThread({
      id: "78813001@openim",
      kind: "direct",
      displayName: "企微销售小王",
      folded: true,
      muted: true,
      unreadCount: 3,
      badgeCount: 3,
      classification: { category: "openim", namespace: "openim", businessKind: null, businessType: null, openIm: null },
      lastMessage: {
        id: "m4",
        senderId: "78813001@openim",
        senderName: null,
        direction: "incoming",
        type: 1,
        text: "活动通知",
        createdAt: "2026-12-30T10:30:00.000Z",
      },
    });
    const foldedGroup = makeThread({
      id: "998877@chatroom",
      kind: "group",
      displayName: "摸鱼群",
      folded: true,
      muted: true,
      unreadCount: 0,
      badgeCount: 0,
      classification: { category: "group", namespace: "wechat", businessKind: null, businessType: null, openIm: null },
      lastMessage: { id: "m5", senderId: "wxid_x", senderName: "小李", direction: "incoming", type: 1, text: "哈哈", createdAt: "2026-12-30T09:00:00.000Z" },
    });
    const sub1 = makeThread({
      id: "gh_sub_a",
      displayName: "少数派",
      unreadCount: 2,
      badgeCount: 2,
      classification: { category: "business", namespace: "wechat", businessKind: "official_account", businessType: 0, openIm: null },
      lastMessage: {
        id: "m6",
        senderId: "gh_sub_a",
        senderName: null,
        direction: "incoming",
        type: 49,
        text: "[Article] 新机评测",
        createdAt: "2026-12-30T12:00:00.000Z",
      },
    });
    const sub2 = makeThread({
      id: "gh_sub_b",
      displayName: "极客公园",
      muted: true,
      unreadCount: 5,
      badgeCount: 5,
      classification: { category: "business", namespace: "wechat", businessKind: "official_account", businessType: 0, openIm: null },
      lastMessage: {
        id: "m7",
        senderId: "gh_sub_b",
        senderName: null,
        direction: "incoming",
        type: 49,
        text: "[Article] AI 日报",
        createdAt: "2026-12-30T09:30:00.000Z",
      },
    });
    const svc1 = makeThread({
      id: "gh_svc_bank",
      displayName: "招商银行信用卡",
      unreadCount: 1,
      badgeCount: 1,
      classification: { category: "business", namespace: "wechat", businessKind: "service_account", businessType: 1, openIm: null },
      lastMessage: {
        id: "m8",
        senderId: "gh_svc_bank",
        senderName: null,
        direction: "incoming",
        type: 49,
        text: "[Notification] 账单提醒",
        createdAt: "2026-12-30T10:45:00.000Z",
      },
    });

    const threads = sortThreads([regularFriend, svc1, sub2, foldedGroup, pinnedOA, sub1, foldedOpenIm, pinnedFriend]);
    const built = buildSidebarEntries(threads, { threadFilter: "all", folderView: null, searchQuery: "" });

    // Order in "all" view:
    // 0: pinnedFriend (pinned)
    // 1: pinnedOA (pinned - NOT collapsed!)
    // 2: folder:subscription (dividerBefore=true, 12:00)
    // 3: regularFriend (11:00)
    // 4: folder:service (10:45)
    // 5: folder:minimized (10:30, contains BOTH foldedOpenIm and foldedGroup!)
    assert.deepEqual(
      built.entries.map((e) => (e.kind === "folder" ? `folder:${e.folder}` : e.thread.id)),
      ["wxid_boss", "gh_pinned_oa", "folder:subscription", "wxid_alice", "folder:service", "folder:minimized"],
    );
    assert.equal(built.entries[2].dividerBefore, true);
    assert.equal(built.entries[0].dividerBefore, undefined);

    // Verify minimized folder aggregates both openim + group & unread counts
    const minFolder = built.entries[5];
    assert.equal(minFolder.kind, "folder");
    assert.equal(minFolder.threads.length, 2);
    assert.equal(minFolder.latest.id, "78813001@openim");
    assert.equal(minFolder.unreadChats, 1);
    assert.equal(minFolder.unreadMessages, 3);

    // Verify subscription folder excludes pinnedOA, aggregates unread cleanly
    const subFolder = built.entries[2];
    assert.equal(subFolder.kind, "folder");
    assert.equal(subFolder.threads.length, 2);
    assert.equal(subFolder.unmutedUnreadMessages, 2);
    assert.equal(subFolder.unreadMessages, 7);

    // Opening minimized sub-folder shows both folded chats
    const minView = buildSidebarEntries(threads, { threadFilter: "all", folderView: "minimized", searchQuery: "" });
    assert.deepEqual(
      minView.entries.map((e) => (e.kind === "thread" ? e.thread.id : "")),
      ["78813001@openim", "998877@chatroom"],
    );

    // Main search penetrates all folders (finds folded openim & collapsed subscription account)
    const searchFolded = buildSidebarEntries(threads, { threadFilter: "all", folderView: null, searchQuery: "小王" });
    assert.deepEqual(
      searchFolded.entries.map((e) => (e.kind === "thread" ? e.thread.id : "")),
      ["78813001@openim"],
    );
    const searchSub = buildSidebarEntries(threads, { threadFilter: "all", folderView: null, searchQuery: "少数派" });
    assert.deepEqual(
      searchSub.entries.map((e) => (e.kind === "thread" ? e.thread.id : "")),
      ["gh_sub_a"],
    );

    // Explicit "official" filter tab lists all 3 official/service threads flat (pinned first)
    const oaTab = buildSidebarEntries(threads, { threadFilter: "official", folderView: null, searchQuery: "" });
    assert.deepEqual(
      oaTab.entries.map((e) => (e.kind === "thread" ? e.thread.id : "")),
      ["gh_pinned_oa", "gh_sub_a", "gh_svc_bank", "gh_sub_b"],
    );
  });
});

describe("thread-organization: unnamed @chatroom & raw wxid_ sender resolution", () => {
  it("synthesizes readable group names from groupMembers / avatarMembers and never shows raw @chatroom", () => {
    const unnamedGroup = makeThread({
      id: "52883869110@chatroom",
      kind: "group",
      displayName: "52883869110@chatroom",
      avatarMembers: [
        { id: "wxid_me", displayName: "我自己" },
        { id: "wxid_a", displayName: "林美" },
        { id: "wxid_b", displayName: "wxid_b" },
        { id: "wxid_c", displayName: "王强" },
      ],
    });
    const contactsById = new Map([["wxid_b", { id: "wxid_b", username: "wxid_b", displayName: "陈丹尼", remark: "丹尼哥", nickname: "Daniel" }]]);

    const name = resolveThreadDisplayName(unnamedGroup, {
      contactsById,
      ownUsername: "wxid_me",
    });
    assert.equal(name, "林美、丹尼哥、王强");

    // Fallback when no member names exist at all: never raw full chatroom ID
    const bareGroup = makeThread({
      id: "53035468887@chatroom",
      kind: "group",
      displayName: "53035468887@chatroom",
      avatarMembers: [],
    });
    assert.equal(resolveThreadDisplayName(bareGroup, {}), "群聊 (…8887)");

    // filehelper localized cleanly
    assert.equal(resolveThreadDisplayName(makeThread({ id: "filehelper", displayName: "filehelper" })), "文件传输助手");
  });

  it("resolves raw wxid_ group senders via groupMembers, contacts, avatarMembers, and lookup cache", () => {
    const contactsById = new Map([
      ["wxid_friend", { id: "wxid_friend", username: "wxid_friend", displayName: "原昵称", remark: "好友备注", nickname: "原昵称" }],
    ]);
    const groupMembersById = new Map([
      ["wxid_o321x2vvdpso22", { id: "wxid_o321x2vvdpso22", username: "wxid_o321x2vvdpso22", displayName: "产品-老周", roomDisplayName: "老周(产品)" }],
    ]);
    const avatarMembersById = new Map([["wxid_avatar_only", { id: "wxid_avatar_only", displayName: "架构师小赵" }]]);
    const resolvedPeerNames = new Map([["wxid_looked_up", "外部客户小陈"]]);

    assert.equal(resolveMessageSenderName("wxid_friend", { direction: "incoming", contactsById, groupMembersById }), "好友备注");
    assert.equal(resolveMessageSenderName("wxid_o321x2vvdpso22", { direction: "incoming", contactsById, groupMembersById }), "老周(产品)");
    assert.equal(resolveMessageSenderName("wxid_avatar_only", { direction: "incoming", avatarMembersById }), "架构师小赵");
    assert.equal(resolveMessageSenderName("wxid_looked_up", { direction: "incoming", resolvedPeerNames }), "外部客户小陈");
    assert.equal(resolveMessageSenderName("wxid_me", { direction: "outgoing", activeAccountName: "Alex" }), "Alex");

    assert.equal(isRawWechatId("wxid_o321x2vvdpso22"), true);
    assert.equal(isRawWechatId("52883869110@chatroom"), true);
    assert.equal(isRawWechatId("老周(产品)"), false);

    // Sidebar preview sender resolution replaces raw wxid_ senderName
    const groupWithRawPreview = makeThread({
      id: "52883869110@chatroom",
      kind: "group",
      displayName: "测试群",
      lastMessage: {
        id: "m9",
        senderId: "wxid_o321x2vvdpso22",
        senderName: "wxid_o321x2vvdpso22",
        direction: "incoming",
        type: 1,
        text: "收到",
        createdAt: "2026-12-30T10:00:00.000Z",
      },
    });
    const groupMembersByRoomId = new Map([
      ["52883869110@chatroom", [{ id: "wxid_o321x2vvdpso22", username: "wxid_o321x2vvdpso22", displayName: "产品-老周", roomDisplayName: "老周(产品)" }]],
    ]);
    assert.equal(resolveThreadPreviewSenderName(groupWithRawPreview, { groupMembersByRoomId }), "老周(产品)");
  });
});
