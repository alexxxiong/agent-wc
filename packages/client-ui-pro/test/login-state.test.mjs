import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyLoginOperation, formatQrRemaining } from "../src/lib/login-state.ts";

describe("client-ui-pro login state machine", () => {
  it("treats starting, queued, running, pending, awaiting_scan and awaiting_approval as in_progress (never errors)", () => {
    for (const state of ["starting", "queued", "running", "pending", "awaiting_scan", "awaiting_approval"]) {
      const step = classifyLoginOperation({ state, result: null }, "qr", false);
      assert.equal(step.kind, "in_progress", `state=${state} must keep polling`);
      assert.equal(step.errorMessage, null);
    }
  });

  it("handles full QR lifecycle: starting -> awaiting_scan (gen 1 & gen 2) -> awaiting_approval -> succeeded", () => {
    const s1 = classifyLoginOperation({ state: "starting", result: {} }, "qr", false);
    assert.equal(s1.kind, "in_progress");
    assert.equal(s1.qrAvailable, false);
    assert.equal(s1.awaitingApproval, false);

    const s2 = classifyLoginOperation({ state: "awaiting_scan", result: { qrAvailable: true, qrGeneration: 1, expiresAt: 1_800_000_120 } }, "qr", false);
    assert.equal(s2.kind, "in_progress");
    assert.equal(s2.qrAvailable, true);
    assert.equal(s2.qrGeneration, 1);
    assert.equal(s2.expiresAt, 1_800_000_120);
    assert.equal(formatQrRemaining(s2.expiresAt, 1_800_000_000), "二维码将在 2:00 后自动刷新");

    const s3 = classifyLoginOperation({ state: "awaiting_scan", result: { qrAvailable: true, qrGeneration: 2, expiresAt: 1_800_000_240 } }, "qr", true);
    assert.equal(s3.kind, "in_progress");
    assert.equal(s3.qrGeneration, 2);

    const s4 = classifyLoginOperation({ state: "awaiting_approval", result: { qrAvailable: true, qrGeneration: 2 } }, "qr", true);
    assert.equal(s4.kind, "in_progress");
    assert.equal(s4.awaitingApproval, true);

    const s5 = classifyLoginOperation({ state: "succeeded", result: { authenticated: true } }, "qr", true);
    assert.equal(s5.kind, "succeeded");
    assert.equal(s5.errorMessage, null);
  });

  it("handles saved-device trust login lifecycle and falls back to QR on needs_login", () => {
    const starting = classifyLoginOperation({ state: "starting", result: {} }, "saved-device", false);
    assert.equal(starting.kind, "in_progress");
    assert.match(starting.statusText, /信任登录/);

    const approving = classifyLoginOperation({ state: "awaiting_approval", result: {} }, "saved-device", false);
    assert.equal(approving.kind, "in_progress");
    assert.equal(approving.awaitingApproval, true);

    const needsLogin = classifyLoginOperation({ state: "needs_login", result: {} }, "saved-device", false);
    assert.equal(needsLogin.kind, "terminal_error");
    assert.equal(needsLogin.offerQrFallback, true);
    assert.match(needsLogin.errorMessage ?? "", /扫码登录/);
  });

  it("surfaces failure details for terminal failure states", () => {
    const failed = classifyLoginOperation({ state: "failed", result: { code: "auth_refused", serviceCode: -106 } }, "qr", true);
    assert.equal(failed.kind, "terminal_error");
    assert.match(failed.errorMessage ?? "", /auth_refused/);
    assert.match(failed.errorMessage ?? "", /-106/);

    const expired = classifyLoginOperation({ state: "expired", result: {} }, "qr", true);
    assert.equal(expired.kind, "terminal_error");
    assert.match(expired.errorMessage ?? "", /过期/);

    const cancelled = classifyLoginOperation({ state: "cancelled", result: {} }, "auto", false);
    assert.equal(cancelled.kind, "terminal_error");
    assert.equal(cancelled.offerQrFallback, false);
  });
});
