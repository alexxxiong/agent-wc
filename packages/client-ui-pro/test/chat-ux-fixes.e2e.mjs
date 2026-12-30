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
          hooks.onApiResponse?.(req.method || "GET", reqUrl.pathname, proxyRes.statusCode || 0);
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
  const dataDir = await mkdtemp(join(tmpdir(), "agentwechat-pro-chat-ux-e2e-"));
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

    // Seed 125 messages on sim_mei (including multi-line messages to stress dynamic heights).
    console.log("[e2e] Seeding 125 messages on sim_mei...");
    for (let i = 1; i <= 125; i += 1) {
      const body =
        i % 7 === 0 ? `第 ${i} 条多行测试消息\n第二行用来拉高气泡高度以验证动态 measureElement\n第三行确保虚拟列表高度估算与实测不同` : `历史测试消息 #${i}`;
      await control({ op: "inbound", account: "personal", peer: "sim_mei", body });
    }
    await waitFor("125+ messages synced on sim_mei", async () => {
      const page1 = await client.messages("personal", "sim_mei", { limit: 200 });
      return page1.items.length >= 120;
    });

    // Seed an inbound message on sim_daniel + outgoing on filehelper + own avatar + a group chat
    // so contact, own, and group member avatars are all verified end-to-end.
    await control({ op: "inbound", account: "personal", peer: "sim_daniel", body: "Daniel 头像与预览测试" });
    await client.sendText("personal", "filehelper", "文件传输助手测试", "seed-fh-ux-1");

    // Minimal valid 1x1 teal PNG for test account own avatar (bypasses wx-dev simulator validate_destination quirk on self)
    const ownAvatarPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    await client.updateOwnAvatar("personal", ownAvatarPng, "image/png");

    // Seed a group chat with sim_mei and sim_daniel so GroupAvatar tiles are also verified
    try {
      const grpOp = await client.createGroup("personal", { memberIds: ["sim_mei", "sim_daniel"], name: "研发讨论组" }, "seed-grp-ux-1");
      await waitFor(
        "group created",
        async () => {
          const st = await client.operation("personal", grpOp.id);
          return st.state === "succeeded" || st.state === "failed";
        },
        10_000,
      );
    } catch {
      // Group creation is optional if simulator config differs.
    }

    let sendDelayMs = 0;
    const avatarRefreshCalls = [];
    const avatar200Paths = new Set();
    const avatarAllResponses = [];

    const proxy = await createStaticAndProxyServer(hub.endpoint, {
      async onApiRequest(method, pathname) {
        if (method === "POST" && pathname.endsWith("/sends") && sendDelayMs > 0) {
          await new Promise((r) => setTimeout(r, sendDelayMs));
        }
        if (method === "POST" && pathname.includes("/avatars/") && pathname.endsWith("/refresh")) {
          avatarRefreshCalls.push(pathname);
        }
      },
      onApiResponse(method, pathname, status) {
        if (pathname.includes("/avatars/") || pathname.endsWith("/profile/avatar")) {
          avatarAllResponses.push({ method, pathname, status });
        }
        if (method === "GET" && status === 200 && (pathname.includes("/avatars/") || pathname.endsWith("/profile/avatar"))) {
          avatar200Paths.add(pathname);
        }
      },
    });
    proxyServer = proxy.server;

    browser = await launchBrowser();
    const context = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 2 });
    const page = await context.newPage();

    const url = `${proxy.origin}/?endpoint=${encodeURIComponent(proxy.origin)}&token=${encodeURIComponent(token)}&account=personal`;
    await page.goto(url, { waitUntil: "domcontentloaded" });

    // Select sim_mei (125+ messages)
    await page.waitForSelector('[data-testid="thread-row-sim_mei"]', { timeout: 15_000 });
    await page.click('[data-testid="thread-row-sim_mei"]');
    await page.waitForSelector('[data-testid="virtual-message-container"]', { timeout: 15_000 });

    // Wait for initial load to settle at bottom
    await waitFor(
      "sim_mei settled at bottom",
      async () => {
        return page.evaluate(() => {
          const el = document.querySelector('[data-testid="message-list-scroll"]');
          if (!el || el.scrollHeight <= el.clientHeight + 200) return false;
          const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
          return gap <= 4 && el.textContent?.includes("历史测试消息 #125");
        });
      },
      15_000,
    ).catch(async (err) => {
      const diag = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="message-list-scroll"]');
        const rows = [...document.querySelectorAll('[data-testid^="msg-row-"]')].map((n) => ({
          id: n.getAttribute("data-testid"),
          text: n.textContent?.slice(0, 60),
        }));
        return {
          scrollTop: el?.scrollTop,
          scrollHeight: el?.scrollHeight,
          clientHeight: el?.clientHeight,
          gap: el ? el.scrollHeight - el.scrollTop - el.clientHeight : null,
          rowCount: rows.length,
          lastRows: rows.slice(-5),
        };
      });
      console.error("[e2e] diagnostic on initial bottom wait:", JSON.stringify(diag, null, 2));
      throw err;
    });

    // === TEST 1: Optimistic send (<50ms) + instant bottom scroll (bottomGap <= 4px) from mid-history under 400ms POST /sends delay ===
    // Scroll to the middle of the 125+ message conversation
    const midState = await page.evaluate(async () => {
      const el = document.querySelector('[data-testid="message-list-scroll"]');
      el.scrollTop = Math.floor(el.scrollHeight * 0.4);
      el.dispatchEvent(new Event("scroll"));
      await new Promise((r) => setTimeout(r, 120));
      return {
        scrollTop: el.scrollTop,
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        distanceFromBottom: el.scrollHeight - el.scrollTop - el.clientHeight,
      };
    });
    assert.ok(midState.distanceFromBottom > 800, `Expected to be scrolled mid-history, got distanceFromBottom=${midState.distanceFromBottom}`);

    sendDelayMs = 400;
    const uniqueMsg = `乐观上屏与贴底验证-${Date.now()}`;
    await page.fill('[data-testid="composer-textarea"]', uniqueMsg);

    const sendResult = await page.evaluate(async (expectedText) => {
      const textarea = document.querySelector('[data-testid="composer-textarea"]');
      const scrollEl = document.querySelector('[data-testid="message-list-scroll"]');
      const t0 = performance.now();
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
      // Wait 1 animation frame for React commit + layout effect scroll snap
      await new Promise((r) => requestAnimationFrame(() => r()));
      const elapsedMs = performance.now() - t0;
      const pendingNode = document.querySelector('[data-testid^="pending-send-"]');
      const scrollRect = scrollEl.getBoundingClientRect();
      const pendingRect = pendingNode ? pendingNode.getBoundingClientRect() : null;
      const bottomGap = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight;
      return {
        elapsedMs,
        hasPending: Boolean(pendingNode),
        pendingText: pendingNode?.textContent ?? "",
        bottomGap,
        pendingFullyVisible: Boolean(pendingRect && pendingRect.bottom <= scrollRect.bottom + 2 && pendingRect.top >= scrollRect.top - 2),
        matchesExpected: Boolean(pendingNode?.textContent?.includes(expectedText)),
      };
    }, uniqueMsg);

    assert.equal(sendResult.hasPending, true, "Optimistic pending bubble MUST appear immediately on Enter!");
    assert.equal(sendResult.matchesExpected, true, `Optimistic bubble text mismatch: ${sendResult.pendingText}`);
    assert.ok(sendResult.elapsedMs < 50, `Expected optimistic render + scroll < 50ms, took ${sendResult.elapsedMs.toFixed(1)}ms`);
    assert.ok(sendResult.bottomGap <= 4, `Expected bottomGap <= 4px immediately after Enter, got ${sendResult.bottomGap.toFixed(1)}px`);
    assert.equal(sendResult.pendingFullyVisible, true, "Optimistic bubble must be fully visible inside viewport!");
    console.log(
      `[e2e] Test 1a PASSED: optimistic send visible + pinned in ${sendResult.elapsedMs.toFixed(1)}ms (bottomGap=${sendResult.bottomGap.toFixed(1)}px)`,
    );

    // Mid-flight check while 400ms POST /sends is still in flight: must NEVER disappear
    await page.waitForTimeout(180);
    const stillVisibleMidFlight = await page.evaluate((text) => {
      const el = document.querySelector('[data-testid="message-list-scroll"]');
      return Boolean(el?.textContent?.includes(text)) && el.scrollHeight - el.scrollTop - el.clientHeight <= 4;
    }, uniqueMsg);
    assert.equal(stillVisibleMidFlight, true, "Message must remain visible and pinned during 400ms POST flight!");

    // Wait for POST /sends + SSE message.committed to settle and reconcile seamlessly
    await waitFor("optimistic reconciled to single canonical message", async () => {
      return page.evaluate((text) => {
        const pendingCount = document.querySelectorAll('[data-testid^="pending-send-"]').length;
        const canonicalMatches = [...document.querySelectorAll('[data-testid^="msg-row-"]')].filter((n) => n.textContent?.includes(text)).length;
        return pendingCount === 0 && canonicalMatches === 1;
      }, uniqueMsg);
    });
    const postReconcileGap = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="message-list-scroll"]');
      return el.scrollHeight - el.scrollTop - el.clientHeight;
    });
    assert.ok(postReconcileGap <= 4, `Expected bottomGap <= 4px after reconciliation, got ${postReconcileGap}`);
    sendDelayMs = 0;
    console.log(`[e2e] Test 1b PASSED: reconciled seamlessly with 0 duplicates & bottomGap=${postReconcileGap.toFixed(1)}px`);

    // === TEST 2a: Incoming message while at bottom -> auto-follow ===
    const liveIncoming = "实时到达的新消息自动贴底";
    await control({ op: "inbound", account: "personal", peer: "sim_mei", body: liveIncoming });
    await waitFor("incoming message auto-followed at bottom", async () => {
      return page.evaluate((text) => {
        const el = document.querySelector('[data-testid="message-list-scroll"]');
        const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
        return Boolean(el.textContent?.includes(text)) && gap <= 4;
      }, liveIncoming);
    });
    console.log("[e2e] Test 2a PASSED: incoming message auto-followed to bottom");

    // === TEST 2b: Incoming messages while scrolled up reading history -> NO hijack + show pill ===
    const historyScrollTop = await page.evaluate(async () => {
      const el = document.querySelector('[data-testid="message-list-scroll"]');
      el.scrollTop = Math.floor(el.scrollHeight * 0.25);
      el.dispatchEvent(new Event("scroll"));
      await new Promise((r) => setTimeout(r, 150));
      return el.scrollTop;
    });

    await control({ op: "inbound", account: "personal", peer: "sim_mei", body: "翻历史时的新消息-1" });
    await control({ op: "inbound", account: "personal", peer: "sim_mei", body: "翻历史时的新消息-2" });

    await waitFor(
      "new messages pill appears",
      async () => {
        return page.evaluate(() => {
          const pill = document.querySelector('[data-testid="new-messages-pill"]');
          const text = pill?.textContent?.trim() ?? "";
          return Boolean(text?.includes("2") && text.includes("新消息"));
        });
      },
      12_000,
    ).catch(async (err) => {
      const serverLatest = (await client.messages("personal", "sim_mei", { limit: 5 })).items.map((m) => ({
        id: m.id.slice(-12),
        dir: m.direction,
        body: m.body,
        createdAt: m.createdAt,
      }));
      const diag = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="message-list-scroll"]');
        const pill = document.querySelector('[data-testid="new-messages-pill"]');
        const vContainer = document.querySelector('[data-testid="virtual-message-container"]');
        return {
          pillText: pill?.textContent?.trim() ?? null,
          scrollTop: el?.scrollTop,
          scrollHeight: el?.scrollHeight,
          clientHeight: el?.clientHeight,
          vHeight: vContainer?.style?.height,
          gap: el ? el.scrollHeight - el.scrollTop - el.clientHeight : null,
          hasMsg2InDom: Boolean(el?.textContent?.includes("翻历史时的新消息-2")),
        };
      });
      console.error("[e2e] diagnostic on Test 2b pill wait:", JSON.stringify({ diag, serverLatest }, null, 2));
      throw err;
    });

    const afterHistoryIncoming = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="message-list-scroll"]');
      return {
        scrollTop: el.scrollTop,
        distanceFromBottom: el.scrollHeight - el.scrollTop - el.clientHeight,
      };
    });
    assert.ok(afterHistoryIncoming.distanceFromBottom > 500, `Scroll should NOT be hijacked, distanceFromBottom=${afterHistoryIncoming.distanceFromBottom}`);
    assert.ok(
      Math.abs(afterHistoryIncoming.scrollTop - historyScrollTop) < 80,
      `scrollTop jumped unexpectedly: before=${historyScrollTop}, after=${afterHistoryIncoming.scrollTop}`,
    );

    // Clicking pill jumps cleanly back to bottom and hides pill
    await page.click('[data-testid="new-messages-pill"]');
    await waitFor("pill click jumps to bottom", async () => {
      return page.evaluate(() => {
        const el = document.querySelector('[data-testid="message-list-scroll"]');
        const pillGone = !document.querySelector('[data-testid="new-messages-pill"]');
        const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
        return pillGone && gap <= 4 && Boolean(el.textContent?.includes("翻历史时的新消息-2"));
      });
    });
    console.log("[e2e] Test 2b PASSED: history scroll preserved + new messages pill works");

    // === TEST 3: Filter tabs single-line check at 272px AND 240px ===
    const checkFilterBarAtWidth = async (widthPx) => {
      await page.evaluate((w) => {
        const sidebar = document.querySelector('[data-testid="thread-sidebar"]');
        if (sidebar) sidebar.style.width = `${w}px`;
      }, widthPx);
      await page.waitForTimeout(80);
      const metrics = await page.evaluate(() => {
        const ids = ["thread-filter-all", "thread-filter-direct", "thread-filter-group", "thread-filter-official"];
        const rects = ids.map((id) => {
          const btn = document.querySelector(`[data-testid="${id}"]`);
          const rect = btn.getBoundingClientRect();
          const style = getComputedStyle(btn);
          const spans = [...btn.querySelectorAll("span")].map((s) => s.getBoundingClientRect().height);
          return { id, height: rect.height, top: rect.top, width: rect.width, whiteSpace: style.whiteSpace, maxSpanHeight: Math.max(...spans) };
        });
        return rects;
      });
      const baseTop = metrics[0].top;
      for (const m of metrics) {
        assert.ok(m.height <= 30, `At ${widthPx}px, ${m.id} height=${m.height}px > 30px (wrapped!)`);
        assert.equal(m.whiteSpace, "nowrap", `At ${widthPx}px, ${m.id} whiteSpace=${m.whiteSpace}`);
        assert.ok(m.maxSpanHeight <= 18, `At ${widthPx}px, ${m.id} span height=${m.maxSpanHeight}px (text wrapped!)`);
        assert.ok(Math.abs(m.top - baseTop) <= 2, `At ${widthPx}px, ${m.id} top=${m.top} misaligned from ${baseTop}`);
      }
      return metrics;
    };

    const m272 = await checkFilterBarAtWidth(272);
    console.log(`[e2e] Test 3a PASSED (272px): heights=${m272.map((x) => x.height).join(",")}px`);

    // Capture 240px screenshot after verifying single-line at 240px
    const m240 = await checkFilterBarAtWidth(240);
    console.log(`[e2e] Test 3b PASSED (240px): heights=${m240.map((x) => x.height).join(",")}px`);
    const shot240 = join(workDir, "verify-chat-ux-240.png");
    await page.screenshot({ path: shot240 });

    // Restore 272px for avatar verification & main screenshot
    await checkFilterBarAtWidth(272);

    // === TEST 4: Real avatar loading (auto POST /avatars/{id}/refresh -> 200 OK PNG -> img.complete && naturalWidth > 0) ===
    await waitFor(
      "real avatars rendered with naturalWidth > 0",
      async () => {
        return page.evaluate(() => {
          const checkTarget = (selector) => {
            const imgs = [...document.querySelectorAll(`${selector} img`)];
            return imgs.length > 0 && imgs.every((img) => img.complete && img.naturalWidth > 0);
          };
          const meiOk = checkTarget('[data-testid="avatar-sim_mei"]');
          const danielOk = checkTarget('[data-testid="avatar-sim_daniel"]');
          const ownOk = checkTarget('[data-avatar-own="true"]');
          return meiOk && danielOk && ownOk;
        });
      },
      15_000,
    ).catch(async (err) => {
      const diag = await page.evaluate(() => {
        const spans = [...document.querySelectorAll('[data-testid^="avatar-"]')].map((el) => {
          const img = el.querySelector("img");
          return {
            testId: el.getAttribute("data-testid"),
            own: el.getAttribute("data-avatar-own"),
            hasImg: Boolean(img),
            complete: img?.complete ?? null,
            naturalWidth: img?.naturalWidth ?? null,
            text: el.textContent?.trim(),
          };
        });
        return spans;
      });
      console.error(
        "[e2e] diagnostic on Test 4 avatars:",
        JSON.stringify({ diag, avatarRefreshCalls, avatar200Paths: [...avatar200Paths], avatarAllResponses }, null, 2),
      );
      throw err;
    });

    const avatarStats = await page.evaluate(() => {
      const all = [...document.querySelectorAll('[data-testid^="avatar-"] img')];
      const loaded = all.filter((img) => img.complete && img.naturalWidth > 0);
      return { totalImgs: all.length, loadedImgs: loaded.length, sampleWidth: loaded[0]?.naturalWidth ?? 0 };
    });
    assert.ok(avatarStats.loadedImgs >= 3, `Expected >= 3 real loaded avatars, got ${JSON.stringify(avatarStats)}`);
    assert.ok(avatar200Paths.size >= 2, `Expected >= 2 avatar HTTP 200 responses, got ${[...avatar200Paths].join(", ")}`);
    console.log(
      `[e2e] Test 4 PASSED: real avatars rendered (${avatarStats.loadedImgs}/${avatarStats.totalImgs} imgs, naturalWidth=${avatarStats.sampleWidth}px, refreshCalls=${avatarRefreshCalls.length}, 200Paths=${avatar200Paths.size})`,
    );

    // Capture main 272px high-res verification screenshot
    const shot272 = join(workDir, "verify-chat-ux-272.png");
    await page.screenshot({ path: shot272 });
    console.log(`[e2e] Saved verification screenshots:\n  ${shot272}\n  ${shot240}`);

    // === TEST 5: Zero performance regression & virtualized DOM budget ===
    await page.evaluate(() => window.__PRO_PERF__?.reset());
    await page.click('[data-testid="composer-textarea"]');
    await page.keyboard.type("性能门禁零回退验证测试文本", { delay: 15 });
    await page.waitForTimeout(80);

    const perf = await page.evaluate(() => {
      const snap = window.__PRO_PERF__?.snapshot();
      const virtualRows = document.querySelectorAll('[data-testid="virtual-message-container"] > div').length;
      return { snap, virtualRows };
    });
    const msgCommits = perf.snap?.components?.MessageList?.commits ?? 0;
    const threadCommits = perf.snap?.components?.ThreadList?.commits ?? 0;
    const composerMax = perf.snap?.components?.ChatComposer?.maxDurationMs ?? 0;
    assert.equal(msgCommits, 0, `Typing must cause 0 MessageList commits, got ${msgCommits}`);
    assert.equal(threadCommits, 0, `Typing must cause 0 ThreadList commits, got ${threadCommits}`);
    assert.ok(composerMax < 8, `Expected ChatComposer commit < 8ms, got ${composerMax}ms`);
    assert.ok(perf.virtualRows > 0 && perf.virtualRows < 80, `Expected virtualized DOM rows < 80, got ${perf.virtualRows}`);
    console.log(
      `[e2e] Test 5 PASSED: typing MessageList=${msgCommits}, ThreadList=${threadCommits}, ChatComposerMax=${composerMax}ms, virtualRows=${perf.virtualRows}`,
    );

    console.log("[e2e] ALL CHAT UX FIXES E2E TESTS PASSED!");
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
