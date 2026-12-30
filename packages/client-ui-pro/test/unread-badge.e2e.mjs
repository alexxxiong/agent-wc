import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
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

function createStaticAndProxyServer(hubEndpoint, hooks) {
  const hubUrl = new URL(hubEndpoint);
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    if (reqUrl.pathname.startsWith("/v1/") || reqUrl.pathname.startsWith("/wx-dev/")) {
      if (hooks.onApiRequest) {
        await hooks.onApiRequest(req.method || "GET", reqUrl.pathname);
      }
      const proxyReq = http.request(
        {
          hostname: hubUrl.hostname,
          port: hubUrl.port,
          path: reqUrl.pathname + reqUrl.search,
          method: req.method,
          headers: { ...req.headers, host: hubUrl.host },
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
          proxyRes.pipe(res);
        },
      );
      proxyReq.on("error", (err) => {
        if (!res.headersSent) res.writeHead(502);
        res.end(String(err));
      });
      req.pipe(proxyReq);
      return;
    }

    const relPath = reqUrl.pathname === "/" ? "/index.html" : reqUrl.pathname;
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
      resolveListen({ server, origin: `http://127.0.0.1:${addr.port}` });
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

async function main() {
  const binary = await resolveWxDevBinary();
  const dataDir = await mkdtemp(join(tmpdir(), "agentwechat-pro-badge-e2e-"));
  const children = [];
  let proxyServer;
  let browser;

  try {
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

    const loginAccount = async (account) => {
      await client.createAccount(account);
      const op = await client.login(account, { strategy: "qr", qrRefresh: { mode: "manual", maxRefreshes: 0 } }, `login-${account}`);
      await waitFor(`${account} qr`, async () => (await client.operation(account, op.id)).state === "awaiting_scan");
      await control({ op: "login", account, status: "approved" });
      await waitFor(`${account} login`, async () => (await client.operation(account, op.id)).state === "succeeded");
      await waitFor(`${account} baseline`, async () => (await client.messages(account, "sim_mei")).items.length >= 1);
    };

    await loginAccount("personal");
    await loginAccount("work");

    // Seed personal account with 3 conversations:
    // 1. filehelper (most recent, outgoing so 0 unread -> auto-selected on open)
    // 2. sim_daniel (2 unread messages)
    // 3. sim_mei (2 unread messages)
    await control({ op: "inbound", account: "personal", peer: "sim_mei", body: "Mei msg 1" });
    await control({ op: "inbound", account: "personal", peer: "sim_mei", body: "Mei msg 2" });
    await control({ op: "inbound", account: "personal", peer: "sim_daniel", body: "Daniel msg 1" });
    await control({ op: "inbound", account: "personal", peer: "sim_daniel", body: "Daniel msg 2" });
    await client.sendText("personal", "filehelper", "Seed active clean chat", "seed-fh-1");

    await waitFor("personal unread seeded", async () => {
      const mei = await client.thread("personal", "sim_mei");
      const daniel = await client.thread("personal", "sim_daniel");
      return (mei.badgeCount ?? mei.unreadCount ?? 0) >= 2 && (daniel.badgeCount ?? daniel.unreadCount ?? 0) >= 2;
    });

    // Seed work account with 2 unread messages on sim_daniel + clean filehelper on top
    await control({ op: "inbound", account: "work", peer: "sim_daniel", body: "Work Daniel 1" });
    await control({ op: "inbound", account: "work", peer: "sim_daniel", body: "Work Daniel 2" });
    await client.sendText("work", "filehelper", "Work clean top chat", "seed-work-fh-1");
    await waitFor("work unread seeded", async () => {
      const d = await client.thread("work", "sim_daniel");
      return (d.badgeCount ?? d.unreadCount ?? 0) >= 2;
    });

    let readStateDelayMs = 0;
    const readStateRequests = [];
    const proxy = await createStaticAndProxyServer(hub.endpoint, {
      async onApiRequest(method, pathname) {
        if (method === "POST" && pathname.endsWith("/read-state")) {
          readStateRequests.push({ pathname, at: Date.now() });
          if (readStateDelayMs > 0) {
            await new Promise((r) => setTimeout(r, readStateDelayMs));
          }
        }
      },
    });
    proxyServer = proxy.server;

    browser = await launchBrowser();
    const context = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    const page = await context.newPage();

    const url = `${proxy.origin}/?endpoint=${encodeURIComponent(proxy.origin)}&token=${encodeURIComponent(token)}&account=personal`;
    await page.goto(url, { waitUntil: "domcontentloaded" });

    // Wait for threads & initial badges to appear
    await page.waitForSelector('[data-testid="thread-row-sim_daniel"]', { timeout: 15_000 });
    await page.waitForSelector('[data-testid="thread-badge-sim_daniel"]', { timeout: 10_000 });
    await page.waitForSelector('[data-testid="thread-badge-sim_mei"]', { timeout: 10_000 });

    const initialDanielBadge = Number((await page.textContent('[data-testid="thread-badge-sim_daniel"]'))?.trim());
    const initialMeiBadge = Number((await page.textContent('[data-testid="thread-badge-sim_mei"]'))?.trim());
    const initialTotal = initialDanielBadge + initialMeiBadge;
    assert.ok(initialDanielBadge >= 2, `expected Daniel badge >= 2, got ${initialDanielBadge}`);
    assert.ok(initialMeiBadge >= 2, `expected Mei badge >= 2, got ${initialMeiBadge}`);

    await waitFor("initial nav + dock badge synced", async () => {
      const navText = (await page.textContent('[data-testid="nav-chats-badge"]'))?.trim();
      const dockBadge = await page.evaluate(() => document.documentElement.dataset.desktopBadge);
      return Number(navText) === initialTotal && Number(dockBadge) === initialTotal;
    });
    console.log(`[e2e] Initial badges verified: Daniel=${initialDanielBadge}, Mei=${initialMeiBadge}, Total=${initialTotal}`);

    // === TEST 1: Instant (<50ms) clear on click + zero rebound under 400ms delayed markRead ===
    readStateDelayMs = 400;
    const clickTiming = await page.evaluate(async () => {
      const row = document.querySelector('[data-testid="thread-row-sim_daniel"]');
      const t0 = performance.now();
      row.click();
      // Wait for at most 1 animation frame to observe immediate optimistic clear.
      await new Promise((r) => requestAnimationFrame(() => r()));
      const elapsedMs = performance.now() - t0;
      const badgeStillPresent = Boolean(document.querySelector('[data-testid="thread-badge-sim_daniel"]'));
      const navBadge = document.querySelector('[data-testid="nav-chats-badge"]')?.textContent?.trim() ?? "0";
      const dockBadge = document.documentElement.dataset.desktopBadge ?? "";
      return { elapsedMs, badgeStillPresent, navBadge, dockBadge };
    });
    assert.equal(clickTiming.badgeStillPresent, false, "Daniel row badge must disappear within 1 frame!");
    assert.ok(clickTiming.elapsedMs < 50, `Expected < 50ms clear, took ${clickTiming.elapsedMs.toFixed(1)}ms`);
    assert.equal(Number(clickTiming.navBadge), initialMeiBadge, "NavRail badge must decrement immediately!");
    assert.equal(Number(clickTiming.dockBadge), initialMeiBadge, "Dock desktopBadge must decrement immediately!");
    console.log(`[e2e] Test 1a PASSED: row + nav + dock badge cleared in ${clickTiming.elapsedMs.toFixed(1)}ms while markRead delayed 400ms`);

    // Sample during the 400ms flight to ensure ZERO flicker/rebound
    for (let i = 0; i < 12; i += 1) {
      await page.waitForTimeout(30);
      const rebound = await page.evaluate(() => Boolean(document.querySelector('[data-testid="thread-badge-sim_daniel"]')));
      assert.equal(rebound, false, `Daniel badge flickered back at sample #${i}`);
    }

    // Confirm backend persisted read state
    await waitFor("backend Daniel unreadCount === 0", async () => {
      const t = await client.thread("personal", "sim_daniel");
      return (t.unreadCount ?? 0) === 0 && (t.badgeCount ?? 0) === 0 && t.markedUnread !== true;
    });
    readStateDelayMs = 0;

    // Reload page and confirm Daniel badge stays gone (persisted!)
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="thread-row-sim_daniel"]', { timeout: 15_000 });
    await page.waitForSelector('[data-testid="thread-badge-sim_mei"]', { timeout: 10_000 });
    assert.equal(await page.locator('[data-testid="thread-badge-sim_daniel"]').count(), 0, "Daniel badge must NOT resurrect after reload");
    console.log("[e2e] Test 1b PASSED: zero rebound + persisted after reload");

    // === TEST 2: Second click after profile generation changed (tests fresh readStateVersion / no silent 409!) ===
    // Bump profile generation via another chat right before clicking sim_mei (simulating real background activity)
    await client.sendText("personal", "filehelper", "Bump profile generation before clicking Mei", "bump-gen-1");
    await page.waitForTimeout(200);

    const meiClickTiming = await page.evaluate(async () => {
      const row = document.querySelector('[data-testid="thread-row-sim_mei"]');
      const t0 = performance.now();
      row.click();
      await new Promise((r) => requestAnimationFrame(() => r()));
      return {
        elapsedMs: performance.now() - t0,
        badgePresent: Boolean(document.querySelector('[data-testid="thread-badge-sim_mei"]')),
        navBadgePresent: Boolean(document.querySelector('[data-testid="nav-chats-badge"]')),
        dockBadge: document.documentElement.dataset.desktopBadge,
      };
    });
    assert.equal(meiClickTiming.badgePresent, false, "Mei badge must vanish immediately");
    assert.equal(meiClickTiming.navBadgePresent, false, "NavRail total badge must vanish immediately");
    assert.equal(meiClickTiming.dockBadge, "0", "Dock badge must be 0 immediately");
    assert.ok(meiClickTiming.elapsedMs < 50, `Expected < 50ms, took ${meiClickTiming.elapsedMs.toFixed(1)}ms`);

    await waitFor("backend Mei unreadCount === 0 (no silent 409)", async () => {
      const t = await client.thread("personal", "sim_mei");
      return (t.unreadCount ?? 0) === 0 && (t.badgeCount ?? 0) === 0;
    });
    console.log(`[e2e] Test 2 PASSED: stale readStateVersion handled cleanly (${meiClickTiming.elapsedMs.toFixed(1)}ms)`);

    // === TEST 3: Manual markedUnread (unreadCount === 0, markedUnread: true) ===
    // Right-click sim_daniel -> "标为未读"
    await page.locator('[data-testid="thread-row-sim_daniel"]').click({ button: "right" });
    await page.getByRole("button", { name: "标为未读" }).click();

    await waitFor("manual markedUnread badge shows 1 on row, nav, dock", async () => {
      const rowBadge = (await page.locator('[data-testid="thread-badge-sim_daniel"]').textContent())?.trim();
      const navBadge = (await page.locator('[data-testid="nav-chats-badge"]').textContent())?.trim();
      const dockBadge = await page.evaluate(() => document.documentElement.dataset.desktopBadge);
      return rowBadge === "1" && navBadge === "1" && dockBadge === "1";
    });
    await waitFor("backend Daniel markedUnread === true", async () => {
      const t = await client.thread("personal", "sim_daniel");
      return t.markedUnread === true && t.unreadCount === 0 && t.badgeCount === 1;
    });

    // Click sim_daniel -> manual unread badge must clear within 1 frame & persist!
    const manualClear = await page.evaluate(async () => {
      const row = document.querySelector('[data-testid="thread-row-sim_daniel"]');
      const t0 = performance.now();
      row.click();
      await new Promise((r) => requestAnimationFrame(() => r()));
      return {
        elapsedMs: performance.now() - t0,
        badgePresent: Boolean(document.querySelector('[data-testid="thread-badge-sim_daniel"]')),
        dockBadge: document.documentElement.dataset.desktopBadge,
      };
    });
    assert.equal(manualClear.badgePresent, false, "Manual markedUnread badge must vanish immediately on click");
    assert.equal(manualClear.dockBadge, "0", "Dock badge must return to 0 immediately");
    assert.ok(manualClear.elapsedMs < 50, `Expected < 50ms, took ${manualClear.elapsedMs.toFixed(1)}ms`);
    await waitFor("backend Daniel markedUnread cleared", async () => {
      const t = await client.thread("personal", "sim_daniel");
      return t.markedUnread === false && (t.badgeCount ?? 0) === 0;
    });
    console.log(`[e2e] Test 3 PASSED: manual markedUnread set & cleared immediately (${manualClear.elapsedMs.toFixed(1)}ms)`);

    // === TEST 4: Muted thread shows red dot, NOT counted in NavRail/Dock, clears on click ===
    await page.locator('[data-testid="thread-row-sim_mei"]').click({ button: "right" });
    await page.getByRole("button", { name: "消息免打扰" }).click();
    await waitFor("backend Mei muted === true", async () => (await client.thread("personal", "sim_mei")).muted === true);

    // Ensure sim_daniel is active so Mei is NOT the active chat, and advance synthetic clock past last_clear_unread_timestamp
    await page.locator('[data-testid="thread-row-sim_daniel"]').click();
    await control({ op: "advance", seconds: 5 });
    await control({ op: "inbound", account: "personal", peer: "sim_mei", body: "Muted incoming 1" });
    await control({ op: "inbound", account: "personal", peer: "sim_mei", body: "Muted incoming 2" });

    await waitFor("backend Mei unread >= 2 after muted inbound", async () => {
      const t = await client.thread("personal", "sim_mei");
      return (t.unreadCount ?? 0) >= 2;
    });
    await page.waitForSelector('[data-testid="thread-badge-sim_mei"][data-badge-kind="dot"]', { timeout: 10_000 });
    assert.equal(await page.locator('[data-testid="nav-chats-badge"]').count(), 0, "Muted chat must NOT add to NavRail numeric badge");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.desktopBadge), "0", "Muted chat must NOT add to macOS Dock badge");

    // Click muted thread -> red dot disappears immediately & backend clears unread!
    const mutedClear = await page.evaluate(async () => {
      const row = document.querySelector('[data-testid="thread-row-sim_mei"]');
      const t0 = performance.now();
      row.click();
      await new Promise((r) => requestAnimationFrame(() => r()));
      return {
        elapsedMs: performance.now() - t0,
        badgePresent: Boolean(document.querySelector('[data-testid="thread-badge-sim_mei"]')),
      };
    });
    assert.equal(mutedClear.badgePresent, false, "Muted dot must vanish immediately on click");
    await waitFor("backend muted Mei unread cleared", async () => (await client.thread("personal", "sim_mei")).unreadCount === 0);
    console.log(`[e2e] Test 4 PASSED: muted dot display, excluded from nav/dock total, cleared on click (${mutedClear.elapsedMs.toFixed(1)}ms)`);

    // === TEST 5: Active focused chat auto-reads incoming message with ZERO red badge ===
    // Switch to sim_daniel (unmuted, active, focused on Chats tab)
    await page.locator('[data-testid="thread-row-sim_daniel"]').click();
    await control({ op: "advance", seconds: 5 });
    await control({ op: "inbound", account: "personal", peer: "sim_daniel", body: "Live message while viewing Daniel" });

    // Wait for message to appear in MessageList
    await waitFor("live message rendered in active chat", async () => {
      const bodyText = await page.locator("main").textContent();
      return bodyText?.includes("Live message while viewing Daniel");
    });
    assert.equal(
      await page.locator('[data-testid="thread-badge-sim_daniel"]').count(),
      0,
      "Active focused chat must not show red badge on live incoming message",
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.desktopBadge),
      "0",
      "Dock badge must remain 0 for live message in active focused chat",
    );
    await waitFor("backend auto-read active chat", async () => (await client.thread("personal", "sim_daniel")).unreadCount === 0);
    console.log("[e2e] Test 5a PASSED: active focused chat auto-marks live incoming message read without flashing badge");

    // === TEST 5b: Away on Contacts tab -> incoming message shows badge -> returning to Chats clears it ===
    await page.locator('[data-testid="nav-contacts"]').click();
    await control({ op: "advance", seconds: 5 });
    await control({ op: "inbound", account: "personal", peer: "sim_daniel", body: "Message while on Contacts tab" });

    await waitFor("unseen active chat shows nav + dock badge = 1", async () => {
      const navText = (await page.locator('[data-testid="nav-chats-badge"]').textContent())?.trim();
      const dockBadge = await page.evaluate(() => document.documentElement.dataset.desktopBadge);
      return navText === "1" && dockBadge === "1";
    });

    // Return to Chats tab -> active chat sim_daniel is now visible & focused -> immediately clears!
    await page.locator('[data-testid="nav-chats"]').click();
    await waitFor("returning to Chats tab clears active chat + nav + dock badge", async () => {
      const rowCount = await page.locator('[data-testid="thread-badge-sim_daniel"]').count();
      const navCount = await page.locator('[data-testid="nav-chats-badge"]').count();
      const dockBadge = await page.evaluate(() => document.documentElement.dataset.desktopBadge);
      return rowCount === 0 && navCount === 0 && dockBadge === "0";
    });
    await waitFor("backend Daniel cleared after returning to Chats", async () => (await client.thread("personal", "sim_daniel")).unreadCount === 0);
    console.log("[e2e] Test 5b PASSED: returning to Chats tab clears unseen active chat & syncs Dock badge");

    // === TEST 5c: Window unfocused on Chats tab -> incoming message shows badge -> window focus clears it ===
    await page.evaluate(() => {
      window.__origHasFocus = document.hasFocus.bind(document);
      document.hasFocus = () => false;
      window.dispatchEvent(new Event("blur"));
    });
    await control({ op: "advance", seconds: 5 });
    await control({ op: "inbound", account: "personal", peer: "sim_daniel", body: "Message while window unfocused" });

    await waitFor("unfocused window shows badge = 1 on active chat, nav & dock", async () => {
      const rowText = (await page.locator('[data-testid="thread-badge-sim_daniel"]').textContent())?.trim();
      const navText = (await page.locator('[data-testid="nav-chats-badge"]').textContent())?.trim();
      const dockBadge = await page.evaluate(() => document.documentElement.dataset.desktopBadge);
      return rowText === "1" && navText === "1" && dockBadge === "1";
    });

    // Restore focus -> active chat clears immediately & syncs Dock badge!
    await page.evaluate(() => {
      document.hasFocus = window.__origHasFocus ?? (() => true);
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor("window refocus clears active chat, nav & dock badge", async () => {
      const rowCount = await page.locator('[data-testid="thread-badge-sim_daniel"]').count();
      const navCount = await page.locator('[data-testid="nav-chats-badge"]').count();
      const dockBadge = await page.evaluate(() => document.documentElement.dataset.desktopBadge);
      return rowCount === 0 && navCount === 0 && dockBadge === "0";
    });
    await waitFor("backend Daniel cleared after window refocus", async () => (await client.thread("personal", "sim_daniel")).unreadCount === 0);
    console.log("[e2e] Test 5c PASSED: window blur holds unread badge and refocus clears + syncs Dock badge");

    // === TEST 6: Account switch updates Dock badge cleanly ===
    await page.locator('nav button[title*="点击切换账号"]').click();
    await page.getByRole("button", { name: /work/i }).click();
    await waitFor("switched to work account with unread dock badge >= 2", async () => {
      const dockBadge = Number(await page.evaluate(() => document.documentElement.dataset.desktopBadge));
      const navText = Number((await page.locator('[data-testid="nav-chats-badge"]').textContent())?.trim() || "0");
      return dockBadge >= 2 && navText >= 2;
    });
    console.log("[e2e] Test 6 PASSED: account switch syncs unread & Dock badge cleanly");

    console.log(`\nALL E2E UNREAD BADGE TESTS PASSED! (read-state POSTs observed: ${readStateRequests.length})`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (proxyServer) {
      await new Promise((r) => proxyServer.close(() => r()));
    }
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGTERM");
      }
    }
    await Promise.all(
      children.map(
        (child) =>
          new Promise((resolveExit) => {
            if (child.exitCode !== null || child.signalCode !== null) return resolveExit();
            const timer = setTimeout(() => {
              child.kill("SIGKILL");
              resolveExit();
            }, 3000);
            child.once("exit", () => {
              clearTimeout(timer);
              resolveExit();
            });
          }),
      ),
    );
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
}

await main();
