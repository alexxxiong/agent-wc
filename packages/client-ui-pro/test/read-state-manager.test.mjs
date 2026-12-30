import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeTotalUnreadCount, threadBadgeCount } from "../src/lib/format.ts";
import { ThreadReadManager, computeOptimisticUnreadMarkBadge, isMessageNewerThanFence, shouldAutoMarkActiveThreadRead } from "../src/lib/read-state-manager.ts";

function makeThread(overrides = {}) {
  return {
    id: "wxid_alice",
    accountId: "acc1",
    peerId: "wxid_alice",
    kind: "direct",
    displayName: "Alice",
    unreadCount: 3,
    badgeCount: 3,
    markedUnread: false,
    muted: false,
    folded: false,
    pinned: false,
    readStateVersion: "v1",
    lastMessage: {
      id: "msg-10",
      senderId: "wxid_alice",
      senderName: "Alice",
      direction: "incoming",
      type: 1,
      text: "hello",
      createdAt: "2026-12-30T10:00:00.000Z",
    },
    history: {},
    ...overrides,
  };
}

function makeCache(initialThreads) {
  const map = new Map(initialThreads.map((t) => [t.id, { ...t }]));
  const badgeHistory = [computeTotalUnreadCount(map.values())];
  const invalidatedMessages = [];
  const adapter = {
    getThread(_accountId, threadId) {
      return map.get(threadId);
    },
    patchThread(_accountId, threadId, patch) {
      const existing = map.get(threadId);
      if (!existing) return;
      map.set(threadId, { ...existing, ...patch });
      badgeHistory.push(computeTotalUnreadCount(map.values()));
    },
    replaceThread(_accountId, thread) {
      map.set(thread.id, { ...thread });
      badgeHistory.push(computeTotalUnreadCount(map.values()));
    },
    invalidateMessages(_accountId, threadId) {
      invalidatedMessages.push(threadId);
    },
  };
  return { map, badgeHistory, invalidatedMessages, adapter };
}

describe("client-ui-pro unread badge & ThreadReadManager", () => {
  it("computes total unread excluding muted and folded threads (matching official Mac WeChat)", () => {
    const threads = [
      makeThread({ id: "normal", unreadCount: 3, badgeCount: 3, muted: false, folded: false }),
      makeThread({ id: "marked", unreadCount: 0, badgeCount: 1, markedUnread: true, muted: false, folded: false }),
      makeThread({ id: "muted_unread", unreadCount: 9, badgeCount: 9, muted: true, folded: false }),
      makeThread({ id: "muted_marked", unreadCount: 0, badgeCount: 1, markedUnread: true, muted: true, folded: false }),
      makeThread({ id: "folded_group", unreadCount: 5, badgeCount: 5, muted: false, folded: true }),
    ];
    assert.equal(computeTotalUnreadCount(threads), 4);
    assert.equal(threadBadgeCount(threads[1]), 1);
    assert.equal(threadBadgeCount(threads[2]), 9);
  });

  it("clears badge synchronously before markRead resolves and fetches fresh readStateVersion", async () => {
    let clock = 1000;
    const manager = new ThreadReadManager({ now: () => clock });
    const staleCached = makeThread({ id: "wxid_bob", unreadCount: 2, badgeCount: 2, readStateVersion: "stale-v1" });
    const otherUnread = makeThread({ id: "wxid_carol", unreadCount: 5, badgeCount: 5, readStateVersion: "v1" });
    const { map, badgeHistory, adapter } = makeCache([staleCached, otherUnread]);

    let resolveMarkRead;
    const markReadCalls = [];
    let threadFetches = 0;
    const client = {
      async thread(_acc, threadId) {
        threadFetches += 1;
        if (threadFetches === 1) {
          return makeThread({ id: threadId, unreadCount: 2, badgeCount: 2, readStateVersion: "fresh-v2" });
        }
        return makeThread({ id: threadId, unreadCount: 0, badgeCount: 0, markedUnread: false, readStateVersion: "post-v3" });
      },
      markRead(_acc, threadId, expectedVersion) {
        markReadCalls.push({ threadId, expectedVersion });
        return new Promise((resolve) => {
          resolveMarkRead = () => resolve({ threadId, readScope: "thread", projection: { unreadCountAfter: 0 } });
        });
      },
      async markUnread() {
        throw new Error("unexpected");
      },
    };

    const promise = manager.markThreadRead({
      client,
      cache: adapter,
      accountId: "acc1",
      threadId: "wxid_bob",
      thread: staleCached,
    });

    // Synchronously cleared BEFORE any microtask/network!
    assert.equal(threadBadgeCount(map.get("wxid_bob")), 0);
    assert.equal(computeTotalUnreadCount(map.values()), 5);
    assert.deepEqual(badgeHistory, [7, 5]);

    // Wait a tick for client.thread() -> client.markRead() to be invoked.
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(markReadCalls, [{ threadId: "wxid_bob", expectedVersion: "fresh-v2" }]);

    // Anti-flicker: a stale GET /threads started before the click returns unreadCount=2 while in-flight.
    const guardedWhileInFlight = manager.applyFences(
      "acc1",
      [makeThread({ id: "wxid_bob", unreadCount: 2, badgeCount: 2, readStateVersion: "stale-v1" })],
      900,
    );
    assert.equal(threadBadgeCount(guardedWhileInFlight[0]), 0);

    clock = 1200;
    resolveMarkRead();
    const ok = await promise;
    assert.equal(ok, true);
    assert.equal(map.get("wxid_bob").readStateVersion, "post-v3");
    assert.equal(threadBadgeCount(map.get("wxid_bob")), 0);

    // Anti-flicker after settle: a slow GET /threads started at t=1100 (<= settledAt=1200) still cannot rebound!
    const guardedSlowFetch = manager.applyFences("acc1", [makeThread({ id: "wxid_bob", unreadCount: 2, badgeCount: 2, readStateVersion: "stale-v1" })], 1100);
    assert.equal(threadBadgeCount(guardedSlowFetch[0]), 0);

    // A genuinely NEWER message arriving while fence is active is NOT hidden.
    const newerMsgThread = makeThread({
      id: "wxid_bob",
      unreadCount: 1,
      badgeCount: 1,
      lastMessage: {
        id: "msg-11",
        senderId: "wxid_bob",
        senderName: "Bob",
        direction: "incoming",
        type: 1,
        text: "new!",
        createdAt: "2026-12-30T10:01:00.000Z",
      },
    });
    const unmasked = manager.applyFences("acc1", [newerMsgThread], 1100);
    assert.equal(threadBadgeCount(unmasked[0]), 1);
  });

  it("retries automatically on 409 read_state_conflict and succeeds without flicker", async () => {
    const manager = new ThreadReadManager();
    const initial = makeThread({ id: "wxid_bob", unreadCount: 1, badgeCount: 1, readStateVersion: "v1" });
    const { map, adapter } = makeCache([initial]);

    let versionSeq = 1;
    let markAttempts = 0;
    const client = {
      async thread(_acc, threadId) {
        if (markAttempts >= 2) {
          return makeThread({ id: threadId, unreadCount: 0, badgeCount: 0, readStateVersion: "v4" });
        }
        versionSeq += 1;
        return makeThread({ id: threadId, unreadCount: 1, badgeCount: 1, readStateVersion: `v${versionSeq}` });
      },
      async markRead(_acc, _threadId, expectedVersion) {
        markAttempts += 1;
        if (markAttempts === 1) {
          const err = new Error("read_state_conflict");
          err.code = "read_state_conflict";
          err.status = 409;
          throw err;
        }
        return { version: expectedVersion, projection: { unreadCountAfter: 0 } };
      },
      async markUnread() {
        throw new Error("unexpected");
      },
    };

    const ok = await manager.markThreadRead({
      client,
      cache: adapter,
      accountId: "acc1",
      threadId: "wxid_bob",
      thread: initial,
    });
    assert.equal(ok, true);
    assert.equal(markAttempts, 2);
    assert.equal(threadBadgeCount(map.get("wxid_bob")), 0);
  });

  it("does not silently mark unseen newer messages read on 409 retry if user switched away", async () => {
    const manager = new ThreadReadManager();
    const initial = makeThread({ id: "wxid_bob", unreadCount: 1, badgeCount: 1, readStateVersion: "v1" });
    const { map, adapter } = makeCache([initial]);

    let fetchCount = 0;
    const client = {
      async thread(_acc, threadId) {
        fetchCount += 1;
        if (fetchCount === 1) {
          return makeThread({ id: threadId, unreadCount: 1, badgeCount: 1, readStateVersion: "v1" });
        }
        return makeThread({
          id: threadId,
          unreadCount: 2,
          badgeCount: 2,
          readStateVersion: "v2",
          lastMessage: {
            id: "msg-99",
            senderId: threadId,
            senderName: "Bob",
            direction: "incoming",
            type: 1,
            text: "arrived after switch",
            createdAt: "2026-12-30T10:05:00.000Z",
          },
        });
      },
      async markRead() {
        const err = new Error("conflict");
        err.code = "read_state_conflict";
        err.status = 409;
        throw err;
      },
      async markUnread() {
        throw new Error("unexpected");
      },
    };

    const ok = await manager.markThreadRead({
      client,
      cache: adapter,
      accountId: "acc1",
      threadId: "wxid_bob",
      thread: initial,
      isThreadStillSeen: () => false,
    });
    assert.equal(ok, false);
    assert.equal(threadBadgeCount(map.get("wxid_bob")), 2);
  });

  it("rolls back badge cleanly on terminal failure or projection: null", async () => {
    const manager = new ThreadReadManager();
    const initial = makeThread({ id: "wxid_fail", unreadCount: 0, badgeCount: 1, markedUnread: true, readStateVersion: "v1" });
    const { map, adapter } = makeCache([initial]);

    let reportedError = null;
    const client = {
      async thread() {
        return initial;
      },
      async markRead() {
        return { projection: null, phoneNotification: { state: "needs_review", retryable: true } };
      },
      async markUnread() {
        throw new Error("unexpected");
      },
    };

    const ok = await manager.markThreadRead({
      client,
      cache: adapter,
      accountId: "acc1",
      threadId: "wxid_fail",
      thread: initial,
      onError: (err) => {
        reportedError = err;
      },
    });
    assert.equal(ok, false);
    assert.ok(reportedError);
    assert.equal(threadBadgeCount(map.get("wxid_fail")), 1);
    assert.equal(map.get("wxid_fail").markedUnread, true);
  });

  it("handles manual markUnread saving fresh readStateVersion and allowing subsequent click-to-read", async () => {
    const manager = new ThreadReadManager();
    const readThread = makeThread({ id: "wxid_manual", unreadCount: 0, badgeCount: 0, markedUnread: false, readStateVersion: "v1" });
    const { map, adapter } = makeCache([readThread]);

    let serverState = { ...readThread };
    const client = {
      async thread() {
        return { ...serverState };
      },
      async markUnread() {
        serverState = { ...serverState, markedUnread: true, badgeCount: 1, readStateVersion: "v2-marked" };
        return { threadId: "wxid_manual", markedUnread: true, readStateVersion: "v2-marked", remoteSync: "accepted", serviceCode: 0 };
      },
      async markRead(_acc, _id, expectedVersion) {
        assert.equal(expectedVersion, "v2-marked");
        serverState = { ...serverState, markedUnread: false, unreadCount: 0, badgeCount: 0, readStateVersion: "v3-read" };
        return { projection: { unreadCountAfter: 0 } };
      },
    };

    await manager.markThreadUnread({
      client,
      cache: adapter,
      accountId: "acc1",
      threadId: "wxid_manual",
      thread: readThread,
    });
    assert.equal(map.get("wxid_manual").markedUnread, true);
    assert.equal(map.get("wxid_manual").badgeCount, 1);
    assert.equal(map.get("wxid_manual").readStateVersion, "v2-marked");

    // Automatic focus/selection MUST NOT wipe manual unread mark.
    assert.equal(
      shouldAutoMarkActiveThreadRead({
        thread: map.get("wxid_manual"),
        activeThreadId: "wxid_manual",
        activeNav: "chats",
        isWindowSeen: true,
        automatic: true,
      }),
      false,
    );

    // Explicit click MUST clear it immediately and persist.
    assert.equal(
      shouldAutoMarkActiveThreadRead({
        thread: map.get("wxid_manual"),
        activeThreadId: "wxid_manual",
        activeNav: "chats",
        isWindowSeen: true,
        automatic: false,
      }),
      true,
    );

    const ok = await manager.markThreadRead({
      client,
      cache: adapter,
      accountId: "acc1",
      threadId: "wxid_manual",
      thread: map.get("wxid_manual"),
    });
    assert.equal(ok, true);
    assert.equal(threadBadgeCount(map.get("wxid_manual")), 0);
    assert.equal(map.get("wxid_manual").markedUnread, false);
  });

  it("enforces auto-read visibility rules and optimistic markUnread badge math", () => {
    const unread = makeThread({ id: "t1", unreadCount: 2, badgeCount: 2, markedUnread: false });
    assert.equal(shouldAutoMarkActiveThreadRead({ thread: unread, activeThreadId: "t1", activeNav: "chats", isWindowSeen: true, automatic: true }), true);
    assert.equal(shouldAutoMarkActiveThreadRead({ thread: unread, activeThreadId: "t1", activeNav: "chats", isWindowSeen: false, automatic: true }), false);
    assert.equal(shouldAutoMarkActiveThreadRead({ thread: unread, activeThreadId: "t1", activeNav: "contacts", isWindowSeen: true, automatic: true }), false);
    assert.equal(computeOptimisticUnreadMarkBadge({ unreadCount: 0, lastMessage: unread.lastMessage }), 1);
    assert.equal(computeOptimisticUnreadMarkBadge({ unreadCount: 2, lastMessage: unread.lastMessage }), 3);
    assert.equal(computeOptimisticUnreadMarkBadge({ unreadCount: 0, lastMessage: null }), 1);
    assert.equal(
      isMessageNewerThanFence(
        { id: "msg-10", createdAt: "2026-12-30T10:00:00.000Z" },
        { baselineLastMessageId: "msg-10", baselineLastMessageAtMs: Date.parse("2026-12-30T10:00:00.000Z") },
      ),
      false,
    );
  });

  it("deduplicates rapid duplicate clicks on the same unread thread", async () => {
    const manager = new ThreadReadManager();
    const initial = makeThread({ id: "wxid_dup", unreadCount: 4, badgeCount: 4 });
    const { adapter } = makeCache([initial]);

    let markCount = 0;
    const client = {
      async thread(_acc, threadId) {
        await new Promise((r) => setTimeout(r, 15));
        return markCount === 0
          ? makeThread({ id: threadId, unreadCount: 4, badgeCount: 4, readStateVersion: "v1" })
          : makeThread({ id: threadId, unreadCount: 0, badgeCount: 0, readStateVersion: "v2" });
      },
      async markRead() {
        markCount += 1;
        await new Promise((r) => setTimeout(r, 15));
        return { projection: { unreadCountAfter: 0 } };
      },
      async markUnread() {
        throw new Error("unexpected");
      },
    };

    const [r1, r2] = await Promise.all([
      manager.markThreadRead({ client, cache: adapter, accountId: "acc1", threadId: "wxid_dup", thread: initial }),
      manager.markThreadRead({ client, cache: adapter, accountId: "acc1", threadId: "wxid_dup", thread: initial }),
    ]);
    assert.equal(r1, true);
    assert.equal(r2, true);
    assert.equal(markCount, 1);
  });
});
