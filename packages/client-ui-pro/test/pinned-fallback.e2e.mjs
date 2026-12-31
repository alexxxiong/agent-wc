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

function encodeVarint(value) {
  let v = BigInt(value);
  const out = [];
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) byte |= 0x80;
    out.push(byte);
  } while (v > 0n);
  return out;
}

function protoUint(field, value) {
  return [...encodeVarint((BigInt(field) << 3n) | 0n), ...encodeVarint(value)];
}

function protoBytes(field, bytes) {
  return [...encodeVarint((BigInt(field) << 3n) | 2n), ...encodeVarint(bytes.length), ...bytes];
}

function skString(field, text) {
  const utf8 = [...Buffer.from(text, "utf8")];
  return protoBytes(field, protoBytes(1, utf8));
}

function buildModContactPayload({ username, nickname, remark = "", flag }) {
  return [
    ...skString(1, username),
    ...skString(2, nickname),
    ...protoUint(7, 0xffff_ffffn),
    ...protoUint(8, BigInt(flag)),
    ...(remark ? skString(10, remark) : []),
    ...protoUint(82, 0xffff_ffff_ffff_ffffn),
    ...protoUint(83, 0n),
  ];
}

async function waitFor(label, condition, timeoutMs = 20_000, intervalMs = 50) {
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

function createPassthroughServer(hubEndpoint) {
  const hubUrl = new URL(hubEndpoint);
  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
      if (reqUrl.pathname.startsWith("/v1/") || reqUrl.pathname.startsWith("/wx-dev/")) {
        const proxyReq = http.request(
          {
            hostname: hubUrl.hostname,
            port: hubUrl.port,
            path: `${reqUrl.pathname}${reqUrl.search}`,
            method: req.method,
            headers: { ...req.headers, host: hubUrl.host },
          },
          (proxyRes) => {
            res.writeHead(proxyRes.statusCode || 500, proxyRes.headers);
            proxyRes.pipe(res);
          },
        );
        proxyReq.on("error", (err) => {
          res.writeHead(502, { "content-type": "text/plain" });
          res.end(String(err));
        });
        req.pipe(proxyReq);
        return;
      }
      const safePath = reqUrl.pathname === "/" ? "/index.html" : reqUrl.pathname;
      const fullPath = join(distDir, safePath);
      const data = await readFile(fullPath).catch(() => readFile(join(distDir, "index.html")));
      res.writeHead(200, { "content-type": MIME[extname(safePath)] || "application/octet-stream" });
      res.end(data);
    } catch (err) {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end(String(err));
    }
  });
  return new Promise((resolveListen) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolveListen({ server, origin: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function main() {
  const binary = await resolveWxDevBinary();
  const dataDir = await mkdtemp(join(tmpdir(), "wx-pro-pinned-fallback-"));
  await mkdir(workDir, { recursive: true });
  const children = [];
  let proxyServer;
  let browser;

  try {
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
      if (res.status !== 200) {
        throw new Error(`control ${body.op} failed (${res.status}): ${await res.text()}`);
      }
      return res.json();
    };

    await client.createAccount("personal");
    const op = await client.login("personal", { strategy: "qr", qrRefresh: { mode: "manual", maxRefreshes: 0 } }, "login-personal");
    await waitFor("personal qr", async () => (await client.operation("personal", op.id)).state === "awaiting_scan");
    await control({ op: "login", account: "personal", status: "approved" });
    await waitFor("personal login", async () => (await client.operation("personal", op.id)).state === "succeeded");
    await waitFor("personal baseline", async () => (await client.messages("personal", "sim_mei")).items.length >= 1);

    // Confirm sim_daniel starts with NO SessionTable row before phone-side pin arrives.
    const beforeThreads = await client.threads("personal", { limit: 100 });
    assert.equal(
      beforeThreads.items.some((t) => t.id === "sim_daniel"),
      false,
      "sim_daniel should not be in SessionTable yet",
    );

    // Push a phone-side pinned contact for real simulator contact sim_daniel (NO SessionTable row) via NewSync ModContact (command_id = 2).
    const synthPeer = "sim_daniel";
    await control({
      op: "raw_sync_command",
      account: "personal",
      command_id: 2,
      payload: buildModContactPayload({
        username: synthPeer,
        nickname: "Daniel",
        remark: "置顶无消息好友",
        flag: 0x801,
      }),
    });

    // Push a pinned filehelper contact (flag = 0x800) with no SessionTable row.
    await control({
      op: "raw_sync_command",
      account: "personal",
      command_id: 2,
      payload: buildModContactPayload({
        username: "filehelper",
        nickname: "文件传输助手",
        flag: 0x800,
      }),
    });

    // 1. Verify GET /threads synthesizes both pinned rows without writing fake SessionTable rows.
    const threadsPage = await waitFor("synthesized pinned contacts appear in /threads", async () => {
      const page = await client.threads("personal", { limit: 100 });
      const synth = page.items.find((t) => t.id === synthPeer);
      const fh = page.items.find((t) => t.id === "filehelper");
      if (synth?.pinned === true && fh?.pinned === true) return page;
      return null;
    });

    const synthRow = threadsPage.items.find((t) => t.id === synthPeer);
    assert.equal(synthRow.pinned, true);
    assert.equal(synthRow.displayName, "置顶无消息好友");
    assert.equal(synthRow.lastMessage, null);
    assert.equal(synthRow.unreadCount, 0);
    assert.equal(synthRow.badgeCount, 0);
    assert.equal(synthRow.markedUnread, false);

    // Verify ordering: synthesized pinned rows appear strictly before unpinned sim_mei.
    const synthIdx = threadsPage.items.findIndex((t) => t.id === synthPeer);
    const normalIdx = threadsPage.items.findIndex((t) => t.id === "sim_mei");
    assert.ok(synthIdx >= 0 && normalIdx > synthIdx, `Expected ${synthPeer} (${synthIdx}) before sim_mei (${normalIdx})`);

    // 2. Verify point read GET /threads/{id} returns 200 OK (not 404).
    const singleThread = await client.thread("personal", synthPeer);
    assert.equal(singleThread.id, synthPeer);
    assert.equal(singleThread.pinned, true);
    assert.equal(singleThread.lastMessage, null);

    // 3. Verify GET /threads/{id}/messages returns 200 OK with empty items (not 404).
    const emptyMessages = await client.messages("personal", synthPeer, { limit: 50 });
    assert.equal(emptyMessages.items.length, 0);

    // 4. Verify in real Playwright UI connected directly to wx-dev hub (ZERO route mocks!).
    const proxy = await createPassthroughServer(hub.endpoint);
    proxyServer = proxy.server;
    browser = await launchBrowser();
    const context = await browser.newContext({ viewport: { width: 1320, height: 840 }, deviceScaleFactor: 2 });
    const page = await context.newPage();

    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const url = `${proxy.origin}/?endpoint=${encodeURIComponent(proxy.origin)}&token=${encodeURIComponent(token)}&account=personal`;
    await page.goto(url, { waitUntil: "domcontentloaded" });

    // Confirm synthesized pinned contact appears in the pinned sidebar section.
    const synthRowEl = page.locator(`[data-testid="thread-row-${synthPeer}"][data-pinned="true"]`);
    await synthRowEl.waitFor({ state: "visible", timeout: 15_000 });
    assert.equal(await page.locator(`[data-testid="thread-row-${synthPeer}"]`).count(), 1);

    // Click to open synthesized pinned thread — must open cleanly with zero errors.
    await synthRowEl.click();
    await page.getByText("置顶无消息好友").first().waitFor({ state: "visible", timeout: 10_000 });

    // Send first message through the real composer.
    const composer = page.locator('[data-testid="composer-textarea"]');
    await composer.waitFor({ state: "visible", timeout: 10_000 });
    const firstMsg = "首条消息无缝转正测试";
    await composer.fill(firstMsg);
    await composer.press("Enter");

    // Verify the message lands in the chat AND promotes the thread to a real SessionTable row with zero duplicates!
    await waitFor("first message projected and deduplicated in /threads", async () => {
      const updated = await client.threads("personal", { limit: 100 });
      const matching = updated.items.filter((t) => t.id === synthPeer);
      if (matching.length !== 1) return false;
      return Boolean(matching[0].lastMessage?.text?.includes(firstMsg));
    });

    await waitFor("UI shows promoted preview with zero duplicate rows", async () => {
      const count = await page.locator(`[data-testid="thread-row-${synthPeer}"]`).count();
      if (count !== 1) return false;
      const text = (await page.locator(`[data-testid="thread-row-${synthPeer}"]`).textContent()) || "";
      return text.includes(firstMsg);
    });

    const screenshotPath = join(workDir, "pinned-fallback-e2e.png");
    await page.screenshot({ path: screenshotPath });
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join("; ")}`);

    console.log(
      JSON.stringify(
        {
          ok: true,
          synthPeer,
          initialPinnedCount: threadsPage.items.filter((t) => t.pinned === true).length,
          pointReadOk: singleThread.id === synthPeer,
          emptyMessagesOk: emptyMessages.items.length === 0,
          promotedCount: 1,
          screenshotPath,
        },
        null,
        2,
      ),
    );
  } finally {
    await browser?.close().catch(() => {});
    proxyServer?.close();
    for (const child of children) {
      try {
        child.kill("SIGTERM");
      } catch {
        // Already exited.
      }
    }
    await new Promise((r) => setTimeout(r, 300));
    await rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
