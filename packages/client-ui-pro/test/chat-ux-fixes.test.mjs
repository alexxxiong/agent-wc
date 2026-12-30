import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AvatarRefreshManager, avatarKey, ownAvatarKey } from "../src/lib/avatar-manager.ts";
import {
  formatThreadLastMessageText,
  localizeCallOutcome,
  localizeChatHistoryKind,
  localizeLocalHubState,
  localizeMessageSummary,
  localizePreviewText,
} from "../src/lib/format.ts";
import { reconcilePendingSendList } from "../src/lib/pending-reconcile.ts";

describe("reconcilePendingSendList", () => {
  it("matches by localMessageId, serverId, and 1-to-1 outgoing body fallback without dropping duplicate sends", () => {
    const t0 = "2026-12-30T12:00:00.000Z";
    const pending = [
      {
        localId: "p1",
        threadId: "wxid_a",
        kind: "text",
        text: "same text",
        createdAt: t0,
        idempotencyKey: "k1",
        status: "sending",
        localMessageId: "msg-1",
      },
      {
        localId: "p2",
        threadId: "wxid_a",
        kind: "text",
        text: "same text",
        createdAt: t0,
        idempotencyKey: "k2",
        status: "sending",
      },
      {
        localId: "p3",
        threadId: "wxid_a",
        kind: "text",
        text: "by server id",
        createdAt: t0,
        idempotencyKey: "k3",
        status: "sending",
        serverId: "90001",
      },
      {
        localId: "p4",
        threadId: "wxid_a",
        kind: "text",
        text: "failed item",
        createdAt: t0,
        idempotencyKey: "k4",
        status: "failed",
        error: "network error",
      },
    ];

    const committed = [
      {
        id: "msg-1",
        accountId: "acc1",
        threadId: "wxid_a",
        direction: "outgoing",
        type: 1,
        body: "same text",
        serverId: "80001",
        createdAt: "2026-12-30T12:00:01.000Z",
      },
      {
        id: "msg-3",
        accountId: "acc1",
        threadId: "wxid_a",
        direction: "outgoing",
        type: 1,
        body: "by server id",
        serverId: "90001",
        createdAt: "2026-12-30T12:00:02.000Z",
      },
      {
        id: "msg-4",
        accountId: "acc1",
        threadId: "wxid_a",
        direction: "outgoing",
        type: 1,
        body: "failed item",
        serverId: "90002",
        createdAt: "2026-12-30T12:00:03.000Z",
      },
    ];

    const remaining = reconcilePendingSendList(pending, committed);
    // p1 matched by localMessageId (consumed msg-1 so p2 stays!), p3 matched by serverId, p4 stays because failed.
    assert.deepEqual(
      remaining.map((item) => item.localId),
      ["p2", "p4"],
    );

    // When a second "same text" commits, p2 reconciles cleanly.
    const committed2 = [
      ...committed,
      {
        id: "msg-2",
        accountId: "acc1",
        threadId: "wxid_a",
        direction: "outgoing",
        type: 1,
        body: "same text",
        serverId: "80002",
        createdAt: "2026-12-30T12:00:04.000Z",
      },
    ];
    const remaining2 = reconcilePendingSendList(remaining, committed2);
    assert.deepEqual(
      remaining2.map((item) => item.localId),
      ["p4"],
    );

    // Returns exact same array reference when nothing matched.
    assert.equal(reconcilePendingSendList(remaining2, committed2), remaining2);
  });
});

describe("AvatarRefreshManager", () => {
  it("deduplicates concurrent refreshes, bounds concurrency, polls to succeeded, and notifies subscribers", async () => {
    let activeNow = 0;
    let peakActive = 0;
    const refreshedCalls = [];
    const refreshedEvents = [];
    let opCounter = 0;

    const client = {
      async refreshAvatar(accountId, username, options) {
        activeNow += 1;
        peakActive = Math.max(peakActive, activeNow);
        refreshedCalls.push({ accountId, username, options });
        opCounter += 1;
        return { id: `op-${opCounter}`, accountId, kind: "avatar", state: "running", result: null };
      },
      async operation(accountId, operationId) {
        activeNow = Math.max(0, activeNow - 1);
        return { id: operationId, accountId, kind: "avatar", state: "succeeded", result: null };
      },
    };

    const manager = new AvatarRefreshManager({
      maxConcurrency: 2,
      pollIntervalMs: 1,
      sleep: async () => {},
      onRefreshed: (accountId, username) => refreshedEvents.push(`${accountId}:${username}`),
    });

    let notified = 0;
    const unsub = manager.subscribe(avatarKey("acc1", "wxid_a"), () => {
      notified += 1;
    });

    // 3 simultaneous calls for wxid_a + 3 distinct peers should dedupe wxid_a and cap concurrency at 2.
    const results = await Promise.all([
      manager.requestRefresh(client, "acc1", "wxid_a", "room1@chatroom"),
      manager.requestRefresh(client, "acc1", "wxid_a", "room1@chatroom"),
      manager.requestRefresh(client, "acc1", "wxid_a", "room1@chatroom"),
      manager.requestRefresh(client, "acc1", "wxid_b"),
      manager.requestRefresh(client, "acc1", "wxid_c"),
      manager.requestRefresh(client, "acc1", "wxid_d"),
    ]);

    assert.deepEqual(results, [true, true, true, true, true, true]);
    assert.equal(refreshedCalls.length, 4);
    assert.deepEqual(refreshedCalls[0], { accountId: "acc1", username: "wxid_a", options: { roomId: "room1@chatroom" } });
    assert.ok(peakActive <= 2, `Expected concurrency <= 2, got ${peakActive}`);
    assert.equal(manager.getRevision(avatarKey("acc1", "wxid_a")), 1);
    assert.equal(notified, 1);
    assert.ok(refreshedEvents.includes("acc1:wxid_a"));

    // Subsequent call within cooldown does not hammer the hub.
    const skipped = await manager.requestRefresh(client, "acc1", "wxid_a");
    assert.equal(skipped, false);
    assert.equal(refreshedCalls.length, 4);

    // Own avatar revision bump notifies own-avatar listeners.
    let ownNotified = 0;
    manager.subscribe(ownAvatarKey("acc1"), () => {
      ownNotified += 1;
    });
    assert.equal(manager.bumpOwnAvatar("acc1"), 1);
    assert.equal(ownNotified, 1);

    unsub();
    manager.clear();
    assert.equal(manager.getRevision(avatarKey("acc1", "wxid_a")), 0);
  });
});

describe("Chinese preview & message type localization", () => {
  it("converts all daemon English prefixes, standalone labels, transfer statuses, and call outcomes into Chinese", () => {
    const cases = [
      ["[Notification] 微信支付凭证", "[通知] 微信支付凭证"],
      ["[Notification]", "[通知]"],
      ["[Article] 2027年员工工资发放通知", "[文章] 2027年员工工资发放通知"],
      ["Photo", "[图片]"],
      ["[Photo]", "[图片]"],
      ["[Image]", "[图片]"],
      ["Video", "[视频]"],
      ["[Video]", "[视频]"],
      ["Voice", "[语音]"],
      ["Voice message", "[语音]"],
      ["[Voice] 你好世界", "[语音] 你好世界"],
      ["File", "[文件]"],
      ["[File] report.pdf", "[文件] report.pdf"],
      ["Sticker", "[表情]"],
      ["[Sticker]", "[表情]"],
      ["[Transfer] ¥88.00 · Pending", "[转账] ¥88.00 · 待收款"],
      ["[Transfer] ¥88.00 · Received", "[转账] ¥88.00 · 已收款"],
      ["[Transfer] ¥88.00 · Accepted", "[转账] ¥88.00 · 已收款"],
      ["[Transfer] ¥88.00 · Refunded", "[转账] ¥88.00 · 已退还"],
      ["[Transfer] ¥88.00 · Expired", "[转账] ¥88.00 · 已过期"],
      ["[Red Packet] 恭喜发财", "[微信红包] 恭喜发财"],
      ["[Chat History] 群聊的聊天记录", "[聊天记录] 群聊的聊天记录"],
      ["[Mini Program] 腾讯文档", "[小程序] 腾讯文档"],
      ["[Channels] 每日科普", "[视频号] 每日科普"],
      ["[Video Channel] 每日科普", "[视频号] 每日科普"],
      ["[Channels Live] 主播正在直播", "[视频号直播] 主播正在直播"],
      ["[Location] 腾讯滨海大厦", "[位置] 腾讯滨海大厦"],
      ["[Link] GitHub Release", "[链接] GitHub Release"],
      ["[Share] 分享内容", "[链接] 分享内容"],
      ["[Contact Card] 张三", "[名片] 张三"],
      ["[Music] 晴天", "[音乐] 晴天"],
      ["[Group Note] 周五聚餐报名", "[群接龙] 周五聚餐报名"],
      ["[Group announcement] 请大家按时参会", "[群公告] 请大家按时参会"],
      ["[Video call]\nCanceled", "[视频通话]\n已取消"],
      ["[Voice call]\nDuration 02:15", "[语音通话]\n通话时长 02:15"],
      ["Message recalled", "撤回了一条消息"],
      ["System message", "[系统消息]"],
      ["Alice: Photo", "Alice: [图片]"],
      ["Alice: [Sticker]", "Alice: [表情]"],
      // Normal user messages must remain completely untouched
      ["今天晚上去吃火锅吗？", "今天晚上去吃火锅吗？"],
      ["OK, see you at 7pm", "OK, see you at 7pm"],
    ];

    for (const [input, expected] of cases) {
      assert.equal(localizePreviewText(input), expected, `Failed to localize: ${JSON.stringify(input)}`);
    }
  });

  it("localizes structured MessageSummary, chat history kinds, call outcomes, and hub states", () => {
    assert.equal(localizeMessageSummary({ kind: "transfer", status: "pending", amountText: "¥100.00" }, "incoming"), "[转账] ¥100.00 · 待收款");
    assert.equal(localizeMessageSummary({ kind: "transfer", status: "accepted", amountText: "¥100.00" }, "outgoing"), "[转账] ¥100.00 · 已收款");
    assert.equal(
      localizeMessageSummary(
        { kind: "official_account_articles", accountName: "武汉城市留言板", items: [{ index: 0, title: "2027年员工工资发放" }], totalCount: 3 },
        "incoming",
      ),
      "[文章] 2027年员工工资发放 (+2)",
    );
    assert.equal(localizeMessageSummary({ kind: "template_notification", title: "服务提醒" }, "incoming"), "[通知] 服务提醒");
    assert.equal(
      formatThreadLastMessageText({
        id: "m1",
        type: 3,
        text: "Photo",
        direction: "incoming",
        createdAt: "2026-12-30T10:00:00.000Z",
      }),
      "[图片]",
    );
    assert.equal(localizeChatHistoryKind("image"), "[图片]");
    assert.equal(localizeChatHistoryKind("file"), "[文件]");
    assert.equal(localizeCallOutcome({ kind: "call", media: "video", outcome: "canceled" }), "已取消");
    assert.equal(localizeLocalHubState("running"), "运行中");
    assert.equal(localizeLocalHubState("official_conflict"), "与官方微信冲突");
  });
});
