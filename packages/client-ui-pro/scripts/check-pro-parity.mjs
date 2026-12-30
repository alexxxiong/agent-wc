#!/usr/bin/env node
/**
 * Parity audit gate for `@agent-wechat/client-ui-pro`.
 * Scans `packages/client-ui-pro/src` against:
 *   1. All public SDK methods declared in `packages/shared/test/sdk-route-parity.test.mjs`
 *   2. All 24 UI routes declared in `interfaces/ui/routes.txt`
 * Prints exact P0 coverage numbers and lists P1/P2 remaining items.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const proDir = resolve(scriptDir, "..");
const repoRoot = resolve(proDir, "../..");

function collectFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...collectFiles(full));
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

// 1. Parse all SDK methods from packages/shared/test/sdk-route-parity.test.mjs
const parityTestText = readFileSync(join(repoRoot, "packages/shared/test/sdk-route-parity.test.mjs"), "utf8");
const callsBlockMatch = parityTestText.match(/const CALLS = \{([\s\S]*?)\n\};/);
if (!callsBlockMatch) {
  console.error("Failed to parse CALLS table from packages/shared/test/sdk-route-parity.test.mjs");
  process.exit(1);
}
const allSdkMethods = [];
for (const line of callsBlockMatch[1].split("\n")) {
  const m = line.match(/^\s{2}([A-Za-z0-9_]+):\s*\(c\)\s*=>/);
  if (m) allSdkMethods.push(m[1]);
}

// 2. Read all source files in packages/client-ui-pro/src
const proFiles = collectFiles(join(proDir, "src"));
const proSource = proFiles.map((f) => readFileSync(f, "utf8")).join("\n");

const coveredSdk = [];
const missingSdk = [];
for (const method of allSdkMethods) {
  const re = new RegExp(`\\.${method}\\s*\\(`);
  if (re.test(proSource)) coveredSdk.push(method);
  else missingSdk.push(method);
}

// 3. Parse all 24 UI routes from interfaces/ui/routes.txt
const routesText = readFileSync(join(repoRoot, "interfaces/ui/routes.txt"), "utf8");
const allRoutes = routesText
  .split("\n")
  .filter((line) => line.startsWith("route "))
  .map((line) => line.slice("route ".length).split(" | ")[0].trim());

// Explicit mapping of P0-implemented views vs P1/P2 planned views in client-ui-pro
const ROUTE_STATUS = {
  "/servers": { phase: "P0", implemented: true, note: "OnboardingScreen (local/remote hub picker)" },
  "/{server}/accounts": { phase: "P0", implemented: true, note: "OnboardingScreen + NavRail account switcher" },
  "/{server}/{account}/chats": { phase: "P0", implemented: true, note: "ThreadSidebar virtualized list + filter tabs" },
  "/{server}/{account}/chats/{thread}": { phase: "P0", implemented: true, note: "MessageList + ChatComposer" },
  "/{server}/{account}/chats/{thread}/info": { phase: "P0", implemented: true, note: "ThreadInfoDrawer" },
  "/{server}/{account}/chats/{thread}/media/{message}": { phase: "P0", implemented: true, note: "LightboxModal" },
  "/{server}/{account}/chats/{thread}/message/{message}": { phase: "P0", implemented: true, note: "ChatHeader inline search + MessageList" },
  "/{server}/{account}/contacts": { phase: "P0", implemented: true, note: "ContactsView virtualized + A-Z index + remark edit" },
  "/{server}/{account}/contacts/labels": { phase: "P1", implemented: false, note: "P1 Contact labels CRUD" },
  "/{server}/{account}/contacts/requests": { phase: "P1", implemented: false, note: "P1 Friend requests workflow" },
  "/{server}/{account}/favorites": { phase: "P1", implemented: false, note: "P1 Favorites workspace (P0 message addFavorite wired)" },
  "/{server}/{account}/favorites/new": { phase: "P1", implemented: false, note: "P1 Rich favorite note editor" },
  "/{server}/{account}/favorites/{favorite}": { phase: "P1", implemented: false, note: "P1 Favorite detail & tag editor" },
  "/{server}/{account}/login": { phase: "P0", implemented: true, note: "OnboardingScreen QR & saved-device login" },
  "/{server}/{account}/me": { phase: "P1", implemented: false, note: "P1 Personal profile/status/QR editor" },
  "/{server}/{account}/minimized": { phase: "P0", implemented: true, note: "ThreadSidebar folded groups view" },
  "/{server}/{account}/moments": { phase: "P1", implemented: false, note: "P1 Moments feed & composer" },
  "/{server}/{account}/moments/album/{username}": { phase: "P1", implemented: false, note: "P1 Personal Moments album" },
  "/{server}/{account}/moments/notices": { phase: "P1", implemented: false, note: "P1 Moments notices center" },
  "/{server}/{account}/moments/{postId}": { phase: "P1", implemented: false, note: "P1 Moments post detail" },
  "/{server}/{account}/new-chat": { phase: "P1", implemented: false, note: "P1 New chat / group creator dialog" },
  "/{server}/{account}/official-accounts": { phase: "P1", implemented: false, note: "P1 Official Accounts feed & custom menu" },
  "/{server}/{account}/official-accounts/{officialAccount}": { phase: "P1", implemented: false, note: "P1 Official Account detail & notices" },
  "/{server}/{account}/settings": { phase: "P0", implemented: true, note: "SettingsView (theme/mode/font/hub/diagnostics)" },
};

const coveredRoutes = allRoutes.filter((r) => ROUTE_STATUS[r]?.implemented);
const pendingRoutes = allRoutes.filter((r) => !ROUTE_STATUS[r]?.implemented);

// Categorize missing SDK methods into P1 (existing client-ui parity) vs P2 (high-value additions)
const P2_HIGH_VALUE = new Set([
  "pendingTransfers",
  "officialAccountMenu",
  "clickOfficialAccountMenu",
  "officialAccountNotices",
  "sendShare",
  "logoutLocal",
  "forgetCredentials",
  "lookupContacts",
  "lookupGroup",
  "storageUsage",
  "repairMediaWriteback",
  "recoverProjection",
]);

const missingP2 = missingSdk.filter((m) => P2_HIGH_VALUE.has(m));
const missingP1 = missingSdk.filter((m) => !P2_HIGH_VALUE.has(m));

const report = {
  sdk: {
    total: allSdkMethods.length,
    coveredCount: coveredSdk.length,
    coveragePercent: Number(((coveredSdk.length / allSdkMethods.length) * 100).toFixed(1)),
    covered: coveredSdk,
    p1PendingCount: missingP1.length,
    p2PendingCount: missingP2.length,
    p2Pending: missingP2,
  },
  routes: {
    total: allRoutes.length,
    coveredCount: coveredRoutes.length,
    coveragePercent: Number(((coveredRoutes.length / allRoutes.length) * 100).toFixed(1)),
    covered: coveredRoutes,
    pending: pendingRoutes.map((r) => ({ route: r, ...(ROUTE_STATUS[r] ?? { phase: "P1", note: "Pending" }) })),
  },
  proSourceFiles: proFiles.length,
};

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log("=== @agent-wechat/client-ui-pro Parity Audit ===");
  console.log(`Source files scanned: ${proFiles.length}`);
  console.log(`SDK methods covered (P0): ${coveredSdk.length} / ${allSdkMethods.length} (${report.sdk.coveragePercent}%)`);
  console.log(`  P0 covered methods: ${coveredSdk.join(", ")}`);
  console.log(`  P1 remaining SDK methods: ${missingP1.length}`);
  console.log(`  P2 remaining high-value SDK methods: ${missingP2.length} (${missingP2.join(", ")})`);
  console.log(`UI routes covered (P0): ${coveredRoutes.length} / ${allRoutes.length} (${report.routes.coveragePercent}%)`);
  console.log("  P0 covered routes:");
  for (const r of coveredRoutes) {
    console.log(`    [DONE] ${r} — ${ROUTE_STATUS[r].note}`);
  }
  console.log("  P1/P2 pending routes:");
  for (const item of report.routes.pending) {
    console.log(`    [${item.phase}] ${item.route} — ${item.note}`);
  }
}
