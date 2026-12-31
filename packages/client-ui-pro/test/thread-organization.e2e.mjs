import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NativeWeChatClient } from "../../shared/dist/index.js";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const proDir = resolve(scriptDir, "..");
const repoRoot = resolve(proDir, "../..");
const distDir = join(proDir, "dist");
const workDir = join(repoRoot, "work");

const requireFromClientUi = createRequire(join(repoRoot, "packages/client-ui/package.json"));
const { chromium } = requireFromClientUi("@playwright/test");

async function resolveWxDevBinary() {
  const candidates = [
    process.env.WX_DEV_BINARY,
    join(repoRoot, "packages/native-client-rust/target/debug", process.platform === "win32" ? "wx-dev.exe" : "wx-dev"),
    join(repoRoot, "../swordtail/packages/native-client-rust/target/debug", process.platform === "win32" ? "wx-dev.exe" : "wx-dev"),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      const info = await stat(candidate);
      if (info.isFile()) return candidate;
    } catch {
      // Try next candidate.
    }
  }
  throw new Error(`wx-dev binary not found. Tried:\n${candidates.join("\n")}`);
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

async function waitFor(label, condition, timeoutMs = 20_000, intervalMs = 40) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await condition();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for: ${label}`, { cause: lastError });
}

function startWxDev(binary, dataDir, command, args = []) {
  const child = spawn(binary, [command, "--data-dir", dataDir, ...args], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let diagnostic = "";
  child.stderr.on("data", (chunk) => {
    diagnostic = (diagnostic + chunk).slice(-3000);
  });
  return new Promise((resolveStart, rejectStart) => {
    let stdout = "";
    const timer = setTimeout(() => rejectStart(new Error(`${command} startup timeout: ${diagnostic}`)), 30_000);
    child.once("error", (err) => {
      clearTimeout(timer);
      rejectStart(err);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      rejectStart(new Error(`${command} exited early (${code}): ${diagnostic}`));
    });
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (stdout.includes("\n")) {
        clearTimeout(timer);
        try {
          resolveStart({ child, ...JSON.parse(stdout.split("\n")[0]) });
        } catch (err) {
          rejectStart(err);
        }
      }
    });
  });
}

async function launchBrowser() {
  try {
    return await chromium.launch({ headless: true });
  } catch {
    const cacheDir = join(homedir(), "Library/Caches/ms-playwright");
    try {
      const entries = (await readdir(cacheDir))
        .filter((d) => d.startsWith("chromium_headless_shell-"))
        .sort()
        .reverse();
      for (const entry of entries) {
        const exe = join(cacheDir, entry, "chrome-headless-shell-mac-arm64/chrome-headless-shell");
        try {
          if ((await stat(exe)).isFile()) {
            return await chromium.launch({ headless: true, executablePath: exe });
          }
        } catch {
          // Try next cached headless shell.
        }
      }
    } catch {
      // Fall through to system Chrome.
    }
    return chromium.launch({ headless: true, channel: "chrome" });
  }
}

function buildSyntheticFixtures() {
  const now = Date.now();
  const iso = (offsetMin) => new Date(now - offsetMin * 60_000).toISOString();

  const unnamedGroupId = "52883869110@chatroom";
  const openimFoldedId = "7881300123456@openim";
  const foldedGroupId = "53035468887@chatroom";
  const pinnedOaId = "gh_pinned_important";
  const sub1Id = "gh_sub_sspai";
  const sub2Id = "gh_sub_geekpark";
  const svc1Id = "gh_svc_cmb";
  const svc2Id = "gh_svc_sf";

  const extraThreads = [
    {
      id: unnamedGroupId,
      peerId: unnamedGroupId,
      accountId: "personal",
      kind: "group",
      displayName: unnamedGroupId, // raw @chatroom from backend!
      unreadCount: 0,
      markedUnread: false,
      badgeCount: 0,
      pinned: true,
      muted: false,
      folded: false,
      readStateVersion: "v-syn-1",
      history: { coverage: "partial", localCount: null },
      version: "1",
      classification: { category: "group", namespace: "wechat", businessKind: null, businessType: null, openIm: null },
      avatarMembers: [
        { id: "sim_mei", displayName: "林美" },
        { id: "wxid_o321x2vvdpso22", displayName: "产品老周" },
        { id: "sim_daniel", displayName: "陈丹尼" },
      ],
      lastMessage: {
        id: "syn-msg-grp-1",
        senderId: "wxid_o321x2vvdpso22",
        senderName: "wxid_o321x2vvdpso22", // raw wxid_ in preview!
        direction: "incoming",
        type: 1,
        text: "今晚八点评审新版原型",
        createdAt: iso(2),
      },
    },
    {
      id: pinnedOaId,
      peerId: pinnedOaId,
      accountId: "personal",
      kind: "direct",
      displayName: "置顶重要公告号",
      unreadCount: 0,
      markedUnread: false,
      badgeCount: 0,
      pinned: true,
      muted: false,
      folded: false,
      readStateVersion: "v-syn-2",
      history: { coverage: "partial", localCount: null },
      version: "1",
      classification: { category: "business", namespace: "wechat", businessKind: "official_account", businessType: 0, openIm: null },
      lastMessage: {
        id: "syn-msg-poa-1",
        senderId: pinnedOaId,
        senderName: null,
        direction: "incoming",
        type: 49,
        text: "[Article] 2027 年度核心计划发布",
        createdAt: iso(4),
      },
    },
    {
      id: openimFoldedId,
      peerId: openimFoldedId,
      accountId: "personal",
      kind: "direct",
      displayName: "企微顾问小王",
      unreadCount: 2,
      markedUnread: false,
      badgeCount: 2,
      pinned: false,
      muted: true,
      folded: true, // Real-world live bug: folded direct openim chat!
      readStateVersion: "v-syn-3",
      history: { coverage: "partial", localCount: null },
      version: "1",
      classification: { category: "openim", namespace: "openim", businessKind: null, businessType: null, openIm: null },
      lastMessage: {
        id: "syn-msg-openim-1",
        senderId: openimFoldedId,
        senderName: null,
        direction: "incoming",
        type: 1,
        text: "本月企业微信账单已生成",
        createdAt: iso(6),
      },
    },
    {
      id: foldedGroupId,
      peerId: foldedGroupId,
      accountId: "personal",
      kind: "group",
      displayName: foldedGroupId, // second raw @chatroom, folded!
      unreadCount: 0,
      markedUnread: false,
      badgeCount: 0,
      pinned: false,
      muted: true,
      folded: true,
      readStateVersion: "v-syn-4",
      history: { coverage: "partial", localCount: null },
      version: "1",
      classification: { category: "group", namespace: "wechat", businessKind: null, businessType: null, openIm: null },
      avatarMembers: [],
      lastMessage: {
        id: "syn-msg-fgrp-1",
        senderId: "sim_daniel",
        senderName: "Daniel",
        direction: "incoming",
        type: 1,
        text: "周末团建报名",
        createdAt: iso(15),
      },
    },
    {
      id: sub1Id,
      peerId: sub1Id,
      accountId: "personal",
      kind: "direct",
      displayName: "少数派",
      unreadCount: 2,
      markedUnread: false,
      badgeCount: 2,
      pinned: false,
      muted: false,
      folded: false,
      readStateVersion: "v-syn-5",
      history: { coverage: "partial", localCount: null },
      version: "1",
      classification: { category: "business", namespace: "wechat", businessKind: "official_account", businessType: 0, openIm: null },
      lastMessage: {
        id: "syn-msg-sub-1",
        senderId: sub1Id,
        senderName: null,
        direction: "incoming",
        type: 49,
        text: "[Article] macOS 效率工具年度精选",
        createdAt: iso(3),
      },
    },
    {
      id: sub2Id,
      peerId: sub2Id,
      accountId: "personal",
      kind: "direct",
      displayName: "极客公园",
      unreadCount: 1,
      markedUnread: false,
      badgeCount: 1,
      pinned: false,
      muted: true,
      folded: false,
      readStateVersion: "v-syn-6",
      history: { coverage: "partial", localCount: null },
      version: "1",
      classification: { category: "business", namespace: "wechat", businessKind: "official_account", businessType: 0, openIm: null },
      lastMessage: {
        id: "syn-msg-sub-2",
        senderId: sub2Id,
        senderName: null,
        direction: "incoming",
        type: 49,
        text: "[Article] AI Agent 工程实践",
        createdAt: iso(25),
      },
    },
    {
      id: svc1Id,
      peerId: svc1Id,
      accountId: "personal",
      kind: "direct",
      displayName: "招商银行信用卡",
      unreadCount: 1,
      markedUnread: false,
      badgeCount: 1,
      pinned: false,
      muted: false,
      folded: false,
      readStateVersion: "v-syn-7",
      history: { coverage: "partial", localCount: null },
      version: "1",
      classification: { category: "business", namespace: "wechat", businessKind: "service_account", businessType: 1, openIm: null },
      lastMessage: {
        id: "syn-msg-svc-1",
        senderId: svc1Id,
        senderName: null,
        direction: "incoming",
        type: 49,
        text: "[Notification] 交易成功提醒 ¥128.00",
        createdAt: iso(5),
      },
    },
    {
      id: svc2Id,
      peerId: svc2Id,
      accountId: "personal",
      kind: "direct",
      displayName: "顺丰速运",
      unreadCount: 0,
      markedUnread: false,
      badgeCount: 0,
      pinned: false,
      muted: false,
      folded: false,
      readStateVersion: "v-syn-8",
      history: { coverage: "partial", localCount: null },
      version: "1",
      classification: { category: "business", namespace: "wechat", businessKind: "service_account", businessType: 1, openIm: null },
      lastMessage: {
        id: "syn-msg-svc-2",
        senderId: svc2Id,
        senderName: null,
        direction: "incoming",
        type: 49,
        text: "[Notification] 快件已签收",
        createdAt: iso(40),
      },
    },
  ];

  const unnamedGroupMembers = [
    { id: "sim_mei", username: "sim_mei", displayName: "林美", roomDisplayName: "林美", nickname: "Mei", alias: null },
    { id: "wxid_o321x2vvdpso22", username: "wxid_o321x2vvdpso22", displayName: "产品老周", roomDisplayName: "老周(产品)", nickname: "周明", alias: null },
    { id: "sim_daniel", username: "sim_daniel", displayName: "陈丹尼", roomDisplayName: "陈丹尼", nickname: "Daniel", alias: null },
  ];

  const unnamedGroupMessages = [
    {
      id: "syn-msg-grp-1",
      accountId: "personal",
      threadId: unnamedGroupId,
      senderId: "wxid_o321x2vvdpso22",
      direction: "incoming",
      type: 1,
      body: "今晚八点评审新版原型，请大家提前看下文档",
      createdAt: iso(2),
      serverId: "990001",
    },
    {
      id: "syn-msg-grp-0",
      accountId: "personal",
      threadId: unnamedGroupId,
      senderId: "sim_mei",
      direction: "incoming",
      type: 1,
      body: "收到，我把设计稿已经上传了",
      createdAt: iso(8),
      serverId: "990000",
    },
  ];

  const unnamedGroupPins = [
    {
      id: 701,
      messageId: "syn-msg-grp-1",
      senderId: "wxid_o321x2vvdpso22",
      summary: "今晚八点评审新版原型，请大家提前看下文档",
      createdAt: iso(1),
    },
  ];

  return {
    unnamedGroupId,
    openimFoldedId,
    foldedGroupId,
    pinnedOaId,
    sub1Id,
    svc1Id,
    extraThreads,
    unnamedGroupMembers,
    unnamedGroupMessages,
    unnamedGroupPins,
  };
}

function createAugmentedProxyServer(hubEndpoint, fixtures) {
  const hubUrl = new URL(hubEndpoint);
  const foldedOverrides = new Map();
  let contactSyncReady = false;
  let syncContactsCalls = 0;

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = reqUrl.pathname;

    // Intercept synthetic group/openim routes so we test real hub + realistic live-hub shapes together.
    if (req.method === "GET" && pathname === `/v1/accounts/personal/groups/${encodeURIComponent(fixtures.unnamedGroupId)}/members`) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ items: fixtures.unnamedGroupMembers, nextCursor: null, coverage: "complete", sourceGeneration: "1" }));
      return;
    }
    if (req.method === "GET" && pathname === `/v1/accounts/personal/groups/${encodeURIComponent(fixtures.unnamedGroupId)}/pins`) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ items: fixtures.unnamedGroupPins }));
      return;
    }
    if (req.method === "GET" && pathname === `/v1/accounts/personal/groups/${encodeURIComponent(fixtures.unnamedGroupId)}`) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: fixtures.unnamedGroupId,
          roomId: fixtures.unnamedGroupId,
          displayName: fixtures.unnamedGroupId,
          ownerId: "sim_mei",
          announcement: "每周三晚八点例会",
          administratorIds: [],
          savedToContacts: true,
          joinApproval: false,
        }),
      );
      return;
    }
    if (req.method === "GET" && pathname === `/v1/accounts/personal/threads/${encodeURIComponent(fixtures.unnamedGroupId)}/messages`) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ items: fixtures.unnamedGroupMessages, nextCursor: null, coverage: "complete", sourceGeneration: "1" }));
      return;
    }
    if (req.method === "PUT" && pathname === `/v1/accounts/personal/threads/${encodeURIComponent(fixtures.openimFoldedId)}/fold`) {
      let body = "";
      for await (const chunk of req) body += chunk;
      const parsed = JSON.parse(body || "{}");
      foldedOverrides.set(fixtures.openimFoldedId, Boolean(parsed.folded));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: "op-fold-openim",
          accountId: "personal",
          kind: "contact_mutation",
          state: "succeeded",
          result: { action: "fold", targetId: fixtures.openimFoldedId, folded: Boolean(parsed.folded) },
        }),
      );
      return;
    }
    if (req.method === "POST" && pathname === "/v1/accounts/personal/contact-sync") {
      syncContactsCalls += 1;
      contactSyncReady = true;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "op-sync-contacts", state: "succeeded" }));
      return;
    }
    if (req.method === "POST" && pathname === "/v1/accounts/personal/groups/sync") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "op-sync-groups", state: "succeeded" }));
      return;
    }

    if (pathname.startsWith("/v1/") || pathname.startsWith("/wx-dev/")) {
      const shouldAugmentThreads = req.method === "GET" && pathname === "/v1/accounts/personal/threads" && !reqUrl.searchParams.get("cursor");
      const shouldAugmentAccounts = req.method === "GET" && pathname === "/v1/accounts";

      const proxyReq = http.request(
        {
          hostname: hubUrl.hostname,
          port: hubUrl.port,
          path: pathname + reqUrl.search,
          method: req.method,
          headers: { ...req.headers, host: hubUrl.host, "accept-encoding": "identity" },
        },
        (proxyRes) => {
          if (!shouldAugmentThreads && !shouldAugmentAccounts) {
            res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
            proxyRes.pipe(res);
            return;
          }
          const chunks = [];
          proxyRes.on("data", (c) => chunks.push(c));
          proxyRes.on("end", () => {
            try {
              const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
              if (shouldAugmentThreads && Array.isArray(payload.items)) {
                const injected = fixtures.extraThreads.map((t) => (foldedOverrides.has(t.id) ? { ...t, folded: foldedOverrides.get(t.id) } : t));
                payload.items = [...injected, ...payload.items];
              }
              if (shouldAugmentAccounts && Array.isArray(payload.items)) {
                payload.items = payload.items.map((acc) => (acc.id === "personal" ? { ...acc, contactSyncReady } : acc));
              }
              const out = Buffer.from(JSON.stringify(payload), "utf8");
              res.writeHead(proxyRes.statusCode || 200, { "Content-Type": "application/json", "Content-Length": out.length });
              res.end(out);
            } catch {
              const raw = Buffer.concat(chunks);
              res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
              res.end(raw);
            }
          });
        },
      );
      proxyReq.on("error", (err) => {
        if (!res.headersSent) res.writeHead(502);
        res.end(String(err));
      });
      req.pipe(proxyReq);
      return;
    }

    const relPath = pathname === "/" ? "/index.html" : pathname;
    const filePath = join(distDir, relPath);
    try {
      const data = await readFile(filePath);
      res.writeHead(200, { "Content-Type": MIME[extname(filePath)] || "application/octet-stream" });
      res.end(data);
    } catch {
      const html = await readFile(join(distDir, "index.html"));
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    }
  });

  return new Promise((resolveListen) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolveListen({
        server,
        origin: `http://127.0.0.1:${addr.port}`,
        getSyncContactsCalls: () => syncContactsCalls,
      });
    });
  });
}

async function main() {
  const binary = await resolveWxDevBinary();
  const dataDir = await mkdtemp(join(tmpdir(), "agentwechat-pro-thread-org-e2e-"));
  const children = [];
  let proxyServer;
  let browser;

  try {
    await mkdir(workDir, { recursive: true });
    console.log(`[e2e] Starting isolated wx-dev from ${binary} (dataDir=${dataDir})`);
    const upstream = await startWxDev(binary, dataDir, "upstream");
    children.push(upstream.child);
    const controlToken = (await readFile(upstream.controlTokenFile, "utf8")).trim();

    const hub = await startWxDev(binary, dataDir, "hub", ["--upstream", upstream.upstream]);
    children.push(hub.child);
    const token = (await readFile(hub.tokenFile, "utf8")).trim();
    const client = new NativeWeChatClient({ baseUrl: hub.endpoint, token });

    const control = async (body) => {
      const res = await fetch(`http://${upstream.upstream}/control`, {
        method: "POST",
        headers: { Authorization: `Bearer ${controlToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      assert.equal(res.status, 200, `control ${body.op} failed: ${res.status}`);
      return res.json();
    };

    await client.createAccount("personal");
    const op = await client.login("personal", { strategy: "qr", qrRefresh: { mode: "manual", maxRefreshes: 0 } }, "login-personal");
    await waitFor("personal qr", async () => (await client.operation("personal", op.id)).state === "awaiting_scan");
    await control({ op: "login", account: "personal", status: "approved" });
    await waitFor("personal login", async () => (await client.operation("personal", op.id)).state === "succeeded");
    await waitFor("personal baseline", async () => (await client.messages("personal", "sim_mei")).items.length >= 1);

    await control({ op: "inbound", account: "personal", peer: "sim_daniel", body: "你好，这是普通好友私聊" });
    await client.sendText("personal", "filehelper", "备忘清单", "seed-fh-org-1");

    const fixtures = buildSyntheticFixtures();
    const proxy = await createAugmentedProxyServer(hub.endpoint, fixtures);
    proxyServer = proxy.server;

    browser = await launchBrowser();
    const context = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 2 });
    const page = await context.newPage();

    const url = `${proxy.origin}/?endpoint=${encodeURIComponent(proxy.origin)}&token=${encodeURIComponent(token)}&account=personal`;
    await page.goto(url, { waitUntil: "domcontentloaded" });

    // Wait for unnamed group row & synthetic folders to render
    await page.waitForSelector(`[data-testid="thread-row-${fixtures.unnamedGroupId}"]`, { timeout: 15_000 });
    await page.waitForSelector('[data-testid="thread-folder-subscription"]', { timeout: 10_000 });
    await page.waitForSelector('[data-testid="thread-folder-service"]', { timeout: 10_000 });
    await page.waitForSelector('[data-testid="thread-folder-minimized"]', { timeout: 10_000 });
    await page.waitForSelector('[data-testid="pinned-divider"]', { timeout: 10_000 });
    await page.waitForSelector('[data-testid="contact-sync-banner"]', { timeout: 10_000 });

    // 1. Verify pinned order + divider + pinned OA stays on top + unpinned OAs/folded chats are NOT in main list
    const mainLayout = await page.evaluate((fx) => {
      const list = document.querySelector('[data-testid="thread-list-scroll"]');
      const rows = [...list.querySelectorAll('[data-testid^="thread-row-"], [data-testid^="thread-folder-"]')].map((el) => ({
        testId: el.getAttribute("data-testid"),
        pinned: el.getAttribute("data-pinned"),
        top: Math.round(el.getBoundingClientRect().top),
        text: el.textContent?.trim(),
      }));
      const dividerTop = Math.round(document.querySelector('[data-testid="pinned-divider"]').getBoundingClientRect().top);
      const unnamedTitle = document.querySelector(`[data-testid="thread-title-${fx.unnamedGroupId}"]`)?.textContent?.trim();
      const headerTitle = document.querySelector('[data-testid="chat-header-title"]')?.textContent?.trim();
      return { rows, dividerTop, unnamedTitle, headerTitle };
    }, fixtures);

    const orderedIds = mainLayout.rows.map((r) => r.testId);
    assert.equal(orderedIds[0], `thread-row-${fixtures.unnamedGroupId}`, `Expected unnamed pinned group first, got ${orderedIds}`);
    assert.equal(orderedIds[1], `thread-row-${fixtures.pinnedOaId}`, `Expected pinned OA second, got ${orderedIds}`);
    assert.ok(mainLayout.dividerTop > mainLayout.rows[1].top, "Pinned divider must appear below pinned rows");
    assert.ok(orderedIds.includes("thread-folder-subscription"), "Subscription accounts must be collapsed into 订阅号消息");
    assert.ok(orderedIds.includes("thread-folder-service"), "Service accounts must be collapsed into 服务号");
    assert.ok(orderedIds.includes("thread-folder-minimized"), "Folded chats must be collapsed into 折叠的聊天");
    assert.ok(!orderedIds.includes(`thread-row-${fixtures.sub1Id}`), "Unpinned subscription account must NOT flood main list");
    assert.ok(!orderedIds.includes(`thread-row-${fixtures.svc1Id}`), "Unpinned service account must NOT flood main list");
    assert.ok(!orderedIds.includes(`thread-row-${fixtures.openimFoldedId}`), "Folded openim direct chat must NOT appear in main list");
    assert.ok(!orderedIds.includes(`thread-row-${fixtures.foldedGroupId}`), "Folded group must NOT appear in main list");

    // 2. Verify unnamed @chatroom group title & raw wxid_ sender resolved everywhere
    assert.ok(!mainLayout.unnamedTitle?.includes("@chatroom"), `Unnamed group must not show raw @chatroom, got: ${mainLayout.unnamedTitle}`);
    assert.ok(mainLayout.unnamedTitle?.includes("林美"), `Expected synthesized group name containing 林美, got: ${mainLayout.unnamedTitle}`);

    // Click unnamed group to inspect ChatHeader, GroupPinBanner, MessageList sender, and ThreadInfoDrawer
    await page.click(`[data-testid="thread-row-${fixtures.unnamedGroupId}"]`);
    await page.waitForSelector('[data-testid="group-pin-banner"]', { timeout: 10_000 });
    await waitFor("group sender name resolved to 老周(产品)", async () => {
      const mainText = await page.locator("main").textContent();
      return Boolean(mainText?.includes("老周(产品)") && !mainText?.includes("wxid_o321x2vvdpso22"));
    });

    const groupCheck = await page.evaluate(() => {
      const header = document.querySelector('[data-testid="chat-header-title"]')?.textContent?.trim() ?? "";
      const pinBanner = document.querySelector('[data-testid="group-pin-banner"]')?.textContent?.trim() ?? "";
      const mainText = document.querySelector("main")?.textContent ?? "";
      return { header, pinBanner, hasRawWxid: mainText.includes("wxid_o321x2vvdpso22"), hasRawChatroom: header.includes("@chatroom") };
    });
    assert.equal(groupCheck.hasRawChatroom, false, `ChatHeader must not show @chatroom: ${groupCheck.header}`);
    assert.equal(groupCheck.hasRawWxid, false, "MessageList must not show raw wxid_o321x2vvdpso22");
    assert.ok(
      groupCheck.pinBanner.includes("老周(产品)") && groupCheck.pinBanner.includes("今晚八点评审新版原型"),
      `Unexpected pin banner: ${groupCheck.pinBanner}`,
    );
    console.log(`[e2e] Unnamed group + raw wxid_ + GroupPinBanner PASSED: header="${groupCheck.header}", banner="${groupCheck.pinBanner}"`);

    // Capture main view screenshot (pinned section + divider + 订阅号消息/服务号/折叠的聊天 + GroupPinBanner + resolved group names)
    const mainShot = join(workDir, "verify-thread-org-main.png");
    await page.screenshot({ path: mainShot });

    // Open ThreadInfoDrawer via GroupPinBanner count button & verify pin summary (no raw messageId)
    await page.click('[data-testid="group-pin-banner-count"]');
    await page.waitForSelector('[data-testid="thread-info-drawer"]', { timeout: 5_000 });
    const drawerText = await page.locator('[data-testid="thread-info-drawer"]').textContent();
    assert.ok(drawerText?.includes("今晚八点评审新版原型"), "Info drawer pin must show readable summary");
    assert.ok(!drawerText?.includes("syn-msg-grp-1"), "Info drawer pin must NOT show raw messageId");

    // 3. Verify contactSyncReady=false banner sync button works, clears banner,
    //    AND always-visible sidebar-sync-btn stays visible even after contactSyncReady=true!
    await page.locator('[data-testid="contact-sync-banner"] button', { hasText: "同步" }).click();
    await waitFor("contact sync triggered and banner cleared", async () => {
      return proxy.getSyncContactsCalls() >= 1 && (await page.locator('[data-testid="contact-sync-banner"]').count()) === 0;
    });
    const syncBtnVisibleAfterReady = await page.locator('[data-testid="sidebar-sync-btn"]').isVisible();
    assert.equal(syncBtnVisibleAfterReady, true, "Always-visible sidebar sync button must remain visible when contactSyncReady=true");
    const callsBeforeManual = proxy.getSyncContactsCalls();
    await page.click('[data-testid="sidebar-sync-btn"]');
    await waitFor("always-visible sidebar sync button triggers sync", async () => {
      return proxy.getSyncContactsCalls() > callsBeforeManual;
    });
    // Verify top bar drag region & single-line non-crowding of search + sync + new-chat buttons
    const topBarCheck = await page.evaluate(() => {
      const header = document.querySelector('[data-testid="chat-header-drag-bar"]');
      const syncBtn = document.querySelector('[data-testid="sidebar-sync-btn"]');
      const newBtn = document.querySelector('[data-testid="new-chat-btn"]');
      const searchInput = document.querySelector('[data-testid="thread-search-input"]');
      return {
        hasDragAttr: header?.hasAttribute("data-tauri-drag-region") ?? false,
        syncRect: syncBtn ? { h: syncBtn.getBoundingClientRect().height, top: syncBtn.getBoundingClientRect().top } : null,
        newRect: newBtn ? { h: newBtn.getBoundingClientRect().height, top: newBtn.getBoundingClientRect().top } : null,
        searchWidth: searchInput?.getBoundingClientRect().width ?? 0,
      };
    });
    assert.equal(topBarCheck.hasDragAttr, true, "ChatHeader must expose data-tauri-drag-region");
    assert.ok(
      topBarCheck.syncRect && topBarCheck.newRect && Math.abs(topBarCheck.syncRect.top - topBarCheck.newRect.top) <= 2,
      "Sync & + buttons must align on one line",
    );
    assert.ok(topBarCheck.searchWidth >= 70, `Search input squeezed too narrow: ${topBarCheck.searchWidth}px`);
    const dragSyncShot = join(workDir, "verify-drag-and-sync.png");
    await page.screenshot({ path: dragSyncShot });
    console.log(`[e2e] Always-visible sync button + drag bar PASSED (saved ${dragSyncShot})`);

    // 4. Verify folded folder contains BOTH folded openim direct chat & folded group, and openim chat supports unfold!
    await page.click('[data-testid="thread-folder-minimized"]');
    await page.waitForSelector(`[data-testid="thread-row-${fixtures.openimFoldedId}"]`, { timeout: 5_000 });
    await page.waitForSelector(`[data-testid="thread-row-${fixtures.foldedGroupId}"]`, { timeout: 5_000 });
    const foldedGroupTitle = await page.locator(`[data-testid="thread-title-${fixtures.foldedGroupId}"]`).textContent();
    assert.equal(foldedGroupTitle?.trim(), "群聊 (…8887)", `Bare unnamed folded group fallback mismatch: ${foldedGroupTitle}`);

    // Right-click folded openim direct chat -> verify "移出折叠的聊天" is present & enabled!
    await page.locator(`[data-testid="thread-row-${fixtures.openimFoldedId}"]`).click({ button: "right" });
    await page.waitForSelector('[data-testid="ctx-toggle-fold"]', { timeout: 5_000 });
    const foldMenuText = (await page.locator('[data-testid="ctx-toggle-fold"]').textContent())?.trim();
    const foldMenuDisabled = await page.locator('[data-testid="ctx-toggle-fold"]').isDisabled();
    assert.equal(foldMenuText, "移出折叠的聊天");
    assert.equal(foldMenuDisabled, false);
    await page.click('[data-testid="ctx-toggle-fold"]');
    await waitFor("openim unfolded out of minimized folder", async () => {
      return (await page.locator(`[data-testid="thread-row-${fixtures.openimFoldedId}"]`).count()) === 0;
    });

    // Return to main list and verify openim chat is back in main list
    await page.click('[data-testid="folder-back-btn"]');
    await page.waitForSelector(`[data-testid="thread-row-${fixtures.openimFoldedId}"]`, { timeout: 5_000 });
    console.log("[e2e] Folded openim direct chat unfold + fallback group name PASSED");

    // 5. Open 订阅号消息 folder, screenshot, then test main search penetration
    await page.click('[data-testid="thread-folder-subscription"]');
    await page.waitForSelector(`[data-testid="thread-row-${fixtures.sub1Id}"]`, { timeout: 5_000 });
    const folderShot = join(workDir, "verify-thread-org-folder.png");
    await page.screenshot({ path: folderShot });
    console.log(`[e2e] Saved verification screenshots:\n  ${mainShot}\n  ${folderShot}`);

    await page.click('[data-testid="folder-back-btn"]');
    await page.fill('[data-testid="thread-search-input"]', "少数派");
    await page.waitForSelector(`[data-testid="thread-row-${fixtures.sub1Id}"]`, { timeout: 5_000 });
    await page.fill('[data-testid="thread-search-input"]', "");
    console.log("[e2e] Subscription folder expansion + search penetration PASSED");

    console.log("[e2e] ALL THREAD ORGANIZATION E2E TESTS PASSED!");
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (proxyServer) await new Promise((r) => proxyServer.close(() => r()));
    for (const child of children) {
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore already exited child.
      }
    }
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error("[e2e] FAILED:", err);
  process.exit(1);
});
