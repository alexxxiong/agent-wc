import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { runManualAccountSync } from "../src/lib/manual-sync.ts";
import { handleWindowDragMouseDown, isInteractiveDragTarget } from "../src/lib/window-drag.ts";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "../../..");

function makeElement(matchedSelectors = []) {
  return {
    closest(selector) {
      return matchedSelectors.some((item) => selector.includes(item)) ? this : null;
    },
  };
}

describe("window-drag guard & Tauri capabilities", () => {
  it("grants core:window:allow-start-dragging and core:window:allow-toggle-maximize in Tauri main capability", () => {
    const capPath = resolve(repoRoot, "packages/desktop/src-tauri/capabilities/main.json");
    const cap = JSON.parse(readFileSync(capPath, "utf8"));
    assert.ok(cap.permissions.includes("core:window:allow-start-dragging"), "missing core:window:allow-start-dragging");
    assert.ok(cap.permissions.includes("core:window:allow-toggle-maximize"), "missing core:window:allow-toggle-maximize");
  });

  it("ignores clicks on interactive controls (button, input, textarea, [data-no-drag], text inside button)", () => {
    let drags = 0;
    let maximizes = 0;
    const actions = {
      isDesktop: true,
      startDragging: () => {
        drags += 1;
      },
      toggleMaximize: () => {
        maximizes += 1;
      },
    };

    const buttonEl = makeElement(["button"]);
    const inputEl = makeElement(["input"]);
    const noDragEl = makeElement(["[data-no-drag]"]);
    const textInsideButton = { parentElement: buttonEl };

    assert.equal(isInteractiveDragTarget(buttonEl), true);
    assert.equal(isInteractiveDragTarget(inputEl), true);
    assert.equal(isInteractiveDragTarget(noDragEl), true);
    assert.equal(isInteractiveDragTarget(textInsideButton), true);

    for (const target of [buttonEl, inputEl, noDragEl, textInsideButton]) {
      const outcome = handleWindowDragMouseDown({ button: 0, detail: 1, target }, actions);
      assert.equal(outcome, "ignored");
    }

    // Non-left click, modifier keys, defaultPrevented, or browser mode must also be ignored
    const plainTitle = makeElement([]);
    assert.equal(handleWindowDragMouseDown({ button: 2, detail: 1, target: plainTitle }, actions), "ignored");
    assert.equal(handleWindowDragMouseDown({ button: 0, detail: 1, metaKey: true, target: plainTitle }, actions), "ignored");
    assert.equal(handleWindowDragMouseDown({ button: 0, detail: 1, defaultPrevented: true, target: plainTitle }, actions), "ignored");
    assert.equal(handleWindowDragMouseDown({ button: 0, detail: 1, target: plainTitle }, { ...actions, isDesktop: false }), "ignored");

    assert.equal(drags, 0);
    assert.equal(maximizes, 0);
  });

  it("triggers startDragging on single-click and toggleMaximize on double-click on empty header / title", () => {
    let drags = 0;
    let maximizes = 0;
    let prevented = 0;
    const actions = {
      isDesktop: true,
      startDragging: () => {
        drags += 1;
      },
      toggleMaximize: () => {
        maximizes += 1;
      },
    };

    const headerTitle = makeElement([]);
    const single = handleWindowDragMouseDown(
      {
        button: 0,
        detail: 1,
        target: headerTitle,
        preventDefault: () => {
          prevented += 1;
        },
      },
      actions,
    );
    assert.equal(single, "drag");
    assert.equal(drags, 1);
    assert.equal(maximizes, 0);
    assert.equal(prevented, 1);

    const dbl = handleWindowDragMouseDown(
      {
        button: 0,
        detail: 2,
        target: headerTitle,
        preventDefault: () => {
          prevented += 1;
        },
      },
      actions,
    );
    assert.equal(dbl, "maximize");
    assert.equal(drags, 1);
    assert.equal(maximizes, 1);
    assert.equal(prevented, 2);
  });
});

describe("runManualAccountSync", () => {
  it("triggers syncContacts and syncGroups concurrently and refreshes caches on success", async () => {
    const calls = [];
    const invalidated = [];
    let accountsRefreshed = 0;

    const client = {
      async syncContacts(accountId) {
        calls.push(`contacts:${accountId}`);
        return { id: "op-c", accountId, kind: "metadata", state: "succeeded", result: null };
      },
      async syncGroups(accountId) {
        calls.push(`groups:${accountId}`);
        return { id: "op-g", accountId, kind: "metadata", state: "succeeded", result: null };
      },
    };

    const res = await runManualAccountSync({
      client,
      accountId: "acc1",
      invalidateQueries: (key) => {
        invalidated.push(key.join(":"));
      },
      refreshAccounts: () => {
        accountsRefreshed += 1;
      },
    });

    assert.deepEqual(res, {
      ok: true,
      contactsSynced: true,
      groupsSynced: true,
      message: "通讯录与会话状态同步完成",
    });
    assert.deepEqual(calls, ["contacts:acc1", "groups:acc1"]);
    assert.deepEqual(invalidated, ["contacts:acc1", "groups:acc1", "threads:acc1"]);
    assert.equal(accountsRefreshed, 1);
  });

  it("reports partial and full failures cleanly while still refreshing caches", async () => {
    const partial = await runManualAccountSync({
      client: {
        async syncContacts() {
          return { id: "op-c", accountId: "acc1", kind: "metadata", state: "succeeded", result: null };
        },
        async syncGroups() {
          throw new Error("group timeout");
        },
      },
      accountId: "acc1",
    });
    assert.equal(partial.ok, true);
    assert.equal(partial.contactsSynced, true);
    assert.equal(partial.groupsSynced, false);
    assert.match(partial.message, /群列表失败：group timeout/);

    const failed = await runManualAccountSync({
      client: {
        async syncContacts() {
          throw new Error("network offline");
        },
        async syncGroups() {
          throw new Error("network offline");
        },
      },
      accountId: "acc1",
    });
    assert.equal(failed.ok, false);
    assert.match(failed.message, /同步失败：network offline/);
  });
});
