import type { LoginStrategy, NativeOperation } from "@agent-wechat/shared";

export const LOGIN_SUCCESS_STATES = new Set(["succeeded", "completed"]);

export const LOGIN_TERMINAL_FAILURE_STATES = new Set(["failed", "expired", "rejected", "cancelled", "needs_login"]);

export type LoginOperationResult = {
  qrAvailable?: boolean;
  qrGeneration?: number;
  expiresAt?: number;
  phase?: string;
  connection?: string;
  reason?: string;
  code?: string;
  service?: string;
  serviceCode?: number;
  message?: string;
  error?: { message?: string; code?: string };
};

export type LoginStepDecision = {
  kind: "in_progress" | "succeeded" | "terminal_error";
  state: string;
  statusText: string;
  awaitingApproval: boolean;
  qrAvailable: boolean;
  qrGeneration: number | null;
  expiresAt: number | null;
  errorMessage: string | null;
  offerQrFallback: boolean;
};

/**
 * Pure state-machine classifier aligned 1:1 with `wechat-core/src/runtime.rs`
 * and upstream `packages/client-ui/src/login.tsx`.
 *
 * Only explicit terminal states end polling; transitional states (`starting`,
 * `queued`, `running`, `pending`, `awaiting_scan`, `awaiting_approval`, etc.)
 * always continue polling.
 */
export function classifyLoginOperation(op: Pick<NativeOperation, "state" | "result">, strategy: LoginStrategy, qrEverShown: boolean): LoginStepDecision {
  const state = op.state;
  const result = (op.result && typeof op.result === "object" ? op.result : {}) as LoginOperationResult;
  const qrAvailable = result.qrAvailable === true;
  const qrGeneration = typeof result.qrGeneration === "number" ? result.qrGeneration : null;
  const expiresAt = typeof result.expiresAt === "number" ? result.expiresAt : null;

  if (LOGIN_SUCCESS_STATES.has(state)) {
    return {
      kind: "succeeded",
      state,
      statusText: "登录成功，正在加载会话…",
      awaitingApproval: false,
      qrAvailable: false,
      qrGeneration,
      expiresAt,
      errorMessage: null,
      offerQrFallback: false,
    };
  }

  if (LOGIN_TERMINAL_FAILURE_STATES.has(state)) {
    const details = [result.code, result.service, result.serviceCode].filter((v) => v !== undefined && v !== null && v !== "").join(" · ");
    let errorMessage: string;
    if (state === "expired") {
      errorMessage = "登录二维码已过期，请重新获取二维码";
    } else if (state === "rejected") {
      errorMessage = "已在手机微信取消或拒绝本次登录";
    } else if (state === "cancelled") {
      errorMessage = "已取消登录";
    } else if (state === "needs_login") {
      errorMessage = "已保存设备凭证已失效，请使用扫码登录微信";
    } else {
      const explicitMsg = result.error?.message || result.message;
      errorMessage = explicitMsg ? `${explicitMsg}${details ? `（${details}）` : ""}` : details ? `登录失败（${details}）` : `登录未完成（${state}）`;
    }

    const offerQrFallback = state !== "cancelled" && strategy !== "qr" && !qrEverShown;
    return {
      kind: "terminal_error",
      state,
      statusText: "",
      awaitingApproval: false,
      qrAvailable: false,
      qrGeneration,
      expiresAt,
      errorMessage,
      offerQrFallback,
    };
  }

  // All non-terminal states continue polling:
  // `starting`, `queued`, `running`, `pending`, `awaiting_scan`, `awaiting_approval`, etc.
  const awaitingApproval = state === "awaiting_approval" || result.phase === "scanned";
  const retryingSuffix = result.connection === "retrying" ? "（网络波动，正在重试…）" : "";
  let statusText: string;
  if (awaitingApproval) {
    statusText = `请在手机微信上确认登录…${retryingSuffix}`;
  } else if (state === "awaiting_scan" || qrAvailable) {
    statusText = `请使用手机微信扫描二维码登录${retryingSuffix}`;
  } else if (state === "starting" || state === "queued" || state === "pending") {
    statusText = strategy === "saved-device" ? `正在连接已保存设备发起信任登录…${retryingSuffix}` : `正在启动微信登录流程…${retryingSuffix}`;
  } else {
    statusText = `正在等待微信登录响应…${retryingSuffix}`;
  }

  return {
    kind: "in_progress",
    state,
    statusText,
    awaitingApproval,
    qrAvailable,
    qrGeneration,
    expiresAt,
    errorMessage: null,
    offerQrFallback: false,
  };
}

export function formatQrRemaining(expiresAt: number | null, nowSeconds = Math.floor(Date.now() / 1000)): string | null {
  if (expiresAt === null) return null;
  const remaining = Math.max(0, Math.floor(expiresAt - nowSeconds));
  if (remaining === 0) return "二维码正在自动刷新…";
  const m = Math.floor(remaining / 60);
  const s = String(remaining % 60).padStart(2, "0");
  return `二维码将在 ${m}:${s} 后自动刷新`;
}
