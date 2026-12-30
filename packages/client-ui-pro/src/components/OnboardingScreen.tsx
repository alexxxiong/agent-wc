import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Globe, Loader2, Plus, QrCode, RefreshCw, Server, ShieldCheck, Smartphone, X } from "lucide-react";
import { NativeApiError, type LoginStrategy } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { classifyLoginOperation, formatQrRemaining } from "../lib/login-state.ts";
import { isDesktop } from "../lib/tauri-bridge.ts";
import { useUiStore } from "../store/ui-store.ts";

export function OnboardingScreen() {
  const {
    booting,
    bootError,
    connection,
    desktopSettings,
    localHubStatus,
    accounts,
    activeAccount,
    connectDirect,
    startLocalHub,
    connectRemoteHub,
    selectDesktopHub,
    refreshAccounts,
    selectAccount,
    createAccount,
  } = useConnection();

  const theme = useUiStore((s) => s.theme);
  const mode = useUiStore((s) => s.mode);
  const setTheme = useUiStore((s) => s.setTheme);
  const setMode = useUiStore((s) => s.setMode);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"local" | "remote">(isDesktop ? "local" : "remote");

  // Remote / browser direct form
  const [remoteName, setRemoteName] = useState("本地 Hub");
  const [remoteEndpoint, setRemoteEndpoint] = useState("http://127.0.0.1:6174");
  const [remoteToken, setRemoteToken] = useState("");

  // Account creation & login state machine
  const [newAlias, setNewAlias] = useState("");
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [loginStatus, setLoginStatus] = useState<string | null>(null);
  const [loginOpId, setLoginOpId] = useState<string | null>(null);
  const [loginStrategy, setLoginStrategy] = useState<LoginStrategy>("auto");
  const [awaitingApproval, setAwaitingApproval] = useState(false);
  const [qrExpiresAt, setQrExpiresAt] = useState<number | null>(null);
  const [offerQrFallback, setOfferQrFallback] = useState(false);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  const activeOpRef = useRef<{ accountId: string; opId: string } | null>(null);

  useEffect(() => {
    return () => {
      if (qrUrl) URL.revokeObjectURL(qrUrl);
    };
  }, [qrUrl]);

  // Tick countdown every second while QR is visible
  useEffect(() => {
    if (!qrUrl || !qrExpiresAt) return;
    setNowSec(Math.floor(Date.now() / 1000));
    const timer = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(timer);
  }, [qrExpiresAt, qrUrl]);

  // Poll active login operation aligned 1:1 with upstream `login.tsx` and `wechat-core/src/runtime.rs`.
  useEffect(() => {
    if (!connection || !activeAccount || !loginOpId) return;
    const controller = new AbortController();
    activeOpRef.current = { accountId: activeAccount.id, opId: loginOpId };
    let lastGen = 0;
    let qrEverShown = false;

    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, ms);
        controller.signal.addEventListener(
          "abort",
          () => {
            clearTimeout(t);
            resolve();
          },
          { once: true },
        );
      });

    const poll = async () => {
      while (!controller.signal.aborted) {
        try {
          const op = await connection.client.operation(activeAccount.id, loginOpId, controller.signal);
          if (controller.signal.aborted) return;

          const decision = classifyLoginOperation(op, loginStrategy, qrEverShown);
          setQrExpiresAt(decision.expiresAt);

          if (decision.kind === "succeeded") {
            activeOpRef.current = null;
            setAwaitingApproval(false);
            setOfferQrFallback(false);
            setLoginStatus(decision.statusText);
            setLoginOpId(null);
            await refreshAccounts();
            return;
          }

          if (decision.kind === "terminal_error") {
            activeOpRef.current = null;
            setAwaitingApproval(false);
            setLoginStatus(null);
            setQrUrl((prev) => {
              if (prev) URL.revokeObjectURL(prev);
              return null;
            });
            setOfferQrFallback(decision.offerQrFallback);
            setError(decision.errorMessage);
            setLoginOpId(null);
            return;
          }

          // In-progress (`starting`, `queued`, `running`, `pending`, `awaiting_scan`, `awaiting_approval`, ...)
          setAwaitingApproval(decision.awaitingApproval);
          setLoginStatus(decision.statusText);

          if (decision.qrAvailable && !decision.awaitingApproval) {
            const targetGen = decision.qrGeneration ?? 1;
            if (targetGen !== lastGen) {
              try {
                const bytes = await connection.client.qr(activeAccount.id, loginOpId, decision.qrGeneration ?? undefined);
                if (controller.signal.aborted) return;
                lastGen = targetGen;
                qrEverShown = true;
                const copy = new Uint8Array(bytes.byteLength);
                copy.set(bytes);
                const nextUrl = URL.createObjectURL(new Blob([copy], { type: "image/png" }));
                setQrUrl((prev) => {
                  if (prev) URL.revokeObjectURL(prev);
                  return nextUrl;
                });
              } catch {
                // QR image may still be materializing between ticks; retry on next poll.
              }
            }
          }
        } catch (err) {
          if (controller.signal.aborted) return;
          activeOpRef.current = null;
          setAwaitingApproval(false);
          setLoginStatus(null);
          setError(err instanceof Error ? err.message : String(err));
          setLoginOpId(null);
          return;
        }
        await sleep(650);
      }
    };

    void poll();
    return () => {
      controller.abort();
      const pending = activeOpRef.current;
      activeOpRef.current = null;
      if (pending) {
        void connection.client.cancelOperation(pending.accountId, pending.opId).catch(() => {});
      }
    };
  }, [activeAccount, connection, loginOpId, loginStrategy, refreshAccounts]);

  const handleCancelLogin = async () => {
    const pending = activeOpRef.current;
    activeOpRef.current = null;
    setLoginOpId(null);
    setLoginStatus(null);
    setAwaitingApproval(false);
    setQrExpiresAt(null);
    setOfferQrFallback(false);
    setError(null);
    setQrUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    if (connection && pending) {
      await connection.client.cancelOperation(pending.accountId, pending.opId).catch(() => {});
    }
  };

  const handleStartLocal = async () => {
    setBusy(true);
    setError(null);
    try {
      await startLocalHub();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remoteEndpoint.trim() || !remoteToken.trim()) {
      setError("请输入 Hub 地址与访问密钥（Token）");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (isDesktop) {
        await connectRemoteHub({
          name: remoteName.trim() || "远程 Hub",
          endpoint: remoteEndpoint.trim(),
          key: remoteToken.trim(),
        });
      } else {
        await connectDirect(remoteEndpoint.trim(), remoteToken.trim());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSelectSavedHub = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      await selectDesktopHub(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStartLogin = async (strategy: LoginStrategy) => {
    if (!connection || !activeAccount || busy) return;
    setBusy(true);
    setError(null);
    setOfferQrFallback(false);
    setAwaitingApproval(false);
    setQrExpiresAt(null);
    setQrUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setLoginStrategy(strategy);

    try {
      const op = await connection.client.login(
        activeAccount.id,
        {
          strategy,
          allowQr: strategy !== "saved-device",
          forceQr: strategy === "qr",
          timeoutSeconds: 900,
          qrRefresh: { mode: "auto", maxRefreshes: 3 },
        },
        `login-${crypto.randomUUID()}`,
      );
      setLoginOpId(op.id);
      setLoginStatus(strategy === "saved-device" ? "正在连接已保存设备发起信任登录…" : "正在启动微信登录流程…");
    } catch (err) {
      if (err instanceof NativeApiError && err.code === "operation_in_progress") {
        // Account may already be completing a previous sign-in or initial sync; refresh accounts first.
        await refreshAccounts();
        setError("当前账号有正在进行的登录或同步操作，请稍候片刻再试");
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAlias.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await createAccount(newAlias.trim());
      setNewAlias("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const qrCountdown = formatQrRemaining(qrExpiresAt, nowSec);

  return (
    <div className="flex h-full w-full flex-col bg-chat text-ink">
      {/* macOS Overlay titlebar drag bar */}
      <div data-tauri-drag-region className="flex h-[52px] shrink-0 items-center justify-between border-b border-line px-5 pl-[84px]">
        <div className="flex items-center gap-2 text-[14px] font-semibold">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-[7px] bg-accent text-[12px] font-bold text-accent-fg">W</span>
          <span>AgentWechat</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-[7px] bg-soft p-[2px] text-[12px]">
            <button
              type="button"
              onClick={() => setTheme("graphite")}
              className={`rounded-[5px] px-2.5 py-0.5 ${theme === "graphite" ? "bg-panel font-medium text-ink shadow-xs" : "text-ink-2"}`}
            >
              石墨
            </button>
            <button
              type="button"
              onClick={() => setTheme("green")}
              className={`rounded-[5px] px-2.5 py-0.5 ${theme === "green" ? "bg-panel font-medium text-ink shadow-xs" : "text-ink-2"}`}
            >
              清爽绿
            </button>
          </div>
          <div className="flex rounded-[7px] bg-soft p-[2px] text-[12px]">
            {(["light", "dark", "system"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`rounded-[5px] px-2 py-0.5 ${mode === m ? "bg-panel font-medium text-ink shadow-xs" : "text-ink-2"}`}
              >
                {m === "light" ? "浅色" : m === "dark" ? "深色" : "自动"}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
        {booting ? (
          <div className="flex flex-col items-center gap-3 text-ink-2">
            <Loader2 className="h-7 w-7 animate-spin text-accent" />
            <p className="text-[13px]">正在初始化桌面连接与 Hub 环境…</p>
          </div>
        ) : !connection ? (
          <div className="w-full max-w-[460px] rounded-[14px] border border-line bg-panel p-6 pro-shadow-pop">
            <div className="mb-5">
              <h1 className="text-[18px] font-semibold text-ink">连接 WeChat Hub</h1>
              <p className="mt-1 text-[13px] text-ink-2">
                {isDesktop ? "启动本机内置 Hub 或连接远程 agent-wechat 守护进程。" : "浏览器调试模式：输入本地 wx-dev 或 Hub 地址与 Bearer Token。"}
              </p>
            </div>

            {isDesktop && (
              <div className="mb-4 flex rounded-[9px] bg-soft p-1 text-[13px]">
                <button
                  type="button"
                  onClick={() => setTab("local")}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-[7px] py-1.5 font-medium ${
                    tab === "local" ? "bg-panel text-ink shadow-xs" : "text-ink-2"
                  }`}
                >
                  <Server className="h-3.5 w-3.5" /> 本机 Hub
                </button>
                <button
                  type="button"
                  onClick={() => setTab("remote")}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-[7px] py-1.5 font-medium ${
                    tab === "remote" ? "bg-panel text-ink shadow-xs" : "text-ink-2"
                  }`}
                >
                  <Globe className="h-3.5 w-3.5" /> 远程 Hub
                </button>
              </div>
            )}

            {(bootError || error) && (
              <div className="mb-4 rounded-[9px] border border-danger/25 bg-danger/10 px-3 py-2 text-[12px] text-danger">{error || bootError}</div>
            )}

            {isDesktop && tab === "local" ? (
              <div className="space-y-4">
                <div className="rounded-[10px] border border-line bg-soft-2 p-4 text-[13px]">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-ink">内置原生 Hub</span>
                    <span className="tnum rounded-[5px] bg-soft px-2 py-0.5 text-[11px] text-ink-2">{localHubStatus?.state ?? "idle"}</span>
                  </div>
                  <p className="mt-1.5 text-[12px] text-ink-2">数据完全保存在当前 macOS 用户的隔离目录中，密钥由系统钥匙串托管。</p>
                  {localHubStatus?.reason && <p className="mt-2 text-[12px] text-danger">{localHubStatus.reason}</p>}
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleStartLocal()}
                  className="flex h-10 w-full items-center justify-center gap-2 rounded-[9px] font-medium transition hover:opacity-92 disabled:opacity-50"
                  style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                  启动并连接本机 Hub
                </button>

                {desktopSettings && desktopSettings.connections.length > 0 && (
                  <div className="pt-2">
                    <div className="mb-2 text-[11px] font-medium text-ink-3">已保存的连接</div>
                    <div className="space-y-1.5">
                      {desktopSettings.connections.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSelectSavedHub(item.id)}
                          className="flex w-full items-center justify-between rounded-[9px] border border-line px-3 py-2 text-left text-[13px] hover:bg-side-hover"
                        >
                          <span className="font-medium text-ink">{item.name}</span>
                          <span className="tnum text-[11px] text-ink-3">{item.endpoint}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <form onSubmit={(e) => void handleRemoteSubmit(e)} className="space-y-3">
                {isDesktop && (
                  <div>
                    <label className="mb-1 block text-[12px] text-ink-2">连接名称</label>
                    <input
                      value={remoteName}
                      onChange={(e) => setRemoteName(e.target.value)}
                      className="h-9 w-full rounded-[8px] border border-line-2 bg-field px-3 text-[13px] text-ink"
                      placeholder="例如：工作室 Mac mini"
                    />
                  </div>
                )}
                <div>
                  <label className="mb-1 block text-[12px] text-ink-2">Hub Endpoint</label>
                  <input
                    value={remoteEndpoint}
                    onChange={(e) => setRemoteEndpoint(e.target.value)}
                    className="tnum h-9 w-full rounded-[8px] border border-line-2 bg-field px-3 text-[13px] text-ink"
                    placeholder="http://127.0.0.1:6174"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] text-ink-2">Bearer Token</label>
                  <input
                    type="password"
                    value={remoteToken}
                    onChange={(e) => setRemoteToken(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-line-2 bg-field px-3 text-[13px] text-ink"
                    placeholder="输入 Hub 访问密钥"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="mt-2 flex h-10 w-full items-center justify-center gap-2 rounded-[9px] font-medium transition hover:opacity-92 disabled:opacity-50"
                  style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                >
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                  连接 Hub
                </button>
              </form>
            )}
          </div>
        ) : (
          /* Hub connected, need account selection or QR / saved-device sign-in */
          <div className="w-full max-w-[460px] rounded-[14px] border border-line bg-panel p-6 pro-shadow-pop">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h1 className="text-[18px] font-semibold text-ink">账号登录</h1>
                <p className="tnum mt-0.5 text-[12px] text-ink-3">已连接：{connection.endpoint}</p>
              </div>
              <button
                type="button"
                onClick={() => void refreshAccounts()}
                className="flex h-8 w-8 items-center justify-center rounded-[8px] text-ink-2 hover:bg-soft hover:text-ink"
                title="刷新账号列表"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>

            {error && (
              <div data-testid="login-error-banner" className="mb-4 rounded-[9px] border border-danger/25 bg-danger/10 px-3 py-2 text-[12px] text-danger">
                <div>{error}</div>
                {offerQrFallback && (
                  <button
                    type="button"
                    onClick={() => void handleStartLogin("qr")}
                    className="mt-2 inline-flex items-center gap-1 font-medium text-ink underline"
                  >
                    <QrCode className="h-3.5 w-3.5" /> 改用扫码登录微信
                  </button>
                )}
              </div>
            )}

            {accounts.length > 0 && (
              <div className="mb-4 space-y-1.5">
                <div className="text-[11px] font-medium text-ink-3">选择账号</div>
                {accounts.map((acc) => (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => {
                      if (activeAccount?.id !== acc.id) {
                        void handleCancelLogin();
                        selectAccount(acc.id);
                      }
                    }}
                    className={`flex w-full items-center justify-between rounded-[9px] border px-3 py-2 text-left text-[13px] ${
                      activeAccount?.id === acc.id ? "border-accent bg-accent-soft font-medium text-ink" : "border-line hover:bg-side-hover"
                    }`}
                  >
                    <span>{acc.displayName || acc.alias || acc.id}</span>
                    <span className="tnum text-[11px] text-ink-3">{acc.state ?? "offline"}</span>
                  </button>
                ))}
              </div>
            )}

            {activeAccount ? (
              <div className="space-y-4">
                {loginOpId ? (
                  <div data-testid="login-progress-card" className="flex flex-col items-center rounded-[12px] border border-line bg-soft-2 p-5">
                    {awaitingApproval ? (
                      <div className="flex h-40 flex-col items-center justify-center gap-3">
                        <span className="grid h-14 w-14 place-items-center rounded-full bg-accent-soft text-accent-ink">
                          <Smartphone className="h-7 w-7" />
                        </span>
                        <p className="text-[14px] font-medium text-ink">请在手机微信上确认登录</p>
                      </div>
                    ) : qrUrl ? (
                      <img data-testid="login-qr-img" src={qrUrl} alt="微信登录二维码" className="h-48 w-48 rounded-[8px] bg-white p-2" />
                    ) : (
                      <div className="flex h-40 flex-col items-center justify-center gap-3 text-ink-2">
                        <Loader2 className="h-7 w-7 animate-spin text-accent" />
                        <p className="text-[13px]">{loginStatus || "正在启动微信登录流程…"}</p>
                      </div>
                    )}

                    {qrUrl && !awaitingApproval && <p className="mt-3 text-[13px] text-ink-2">{loginStatus}</p>}
                    {qrUrl && !awaitingApproval && qrCountdown && <p className="tnum mt-1 text-[11px] text-ink-3">{qrCountdown}</p>}

                    <button
                      type="button"
                      data-testid="cancel-login-btn"
                      onClick={() => void handleCancelLogin()}
                      className="mt-4 flex h-8 items-center gap-1 rounded-[7px] bg-soft px-3 text-[12px] text-ink-2 hover:bg-side-hover hover:text-ink"
                    >
                      <X className="h-3.5 w-3.5" /> 取消登录
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    <button
                      type="button"
                      data-testid="login-qr-btn"
                      disabled={busy}
                      onClick={() => void handleStartLogin("qr")}
                      className="flex h-10 w-full items-center justify-center gap-2 rounded-[9px] font-medium"
                      style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
                    >
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <QrCode className="h-4 w-4" />}
                      扫码登录微信
                    </button>
                    <button
                      type="button"
                      data-testid="login-saved-btn"
                      disabled={busy}
                      onClick={() => void handleStartLogin("saved-device")}
                      className="flex h-9 w-full items-center justify-center gap-2 rounded-[9px] bg-soft text-[13px] font-medium text-ink hover:bg-side-hover"
                    >
                      使用已保存设备信任登录
                    </button>
                    <button
                      type="button"
                      data-testid="login-auto-btn"
                      disabled={busy}
                      onClick={() => void handleStartLogin("auto")}
                      className="flex h-8 w-full items-center justify-center gap-1.5 rounded-[8px] text-[12px] text-ink-2 hover:bg-soft hover:text-ink"
                    >
                      智能重连（优先信任设备，失效自动转扫码）
                    </button>
                  </div>
                )}
              </div>
            ) : null}

            <form onSubmit={(e) => void handleCreateAccount(e)} className="mt-5 flex gap-2 border-t border-line pt-4">
              <input
                value={newAlias}
                onChange={(e) => setNewAlias(e.target.value)}
                placeholder="新建账号别名（如：个人号）"
                className="h-9 flex-1 rounded-[8px] border border-line-2 bg-field px-3 text-[13px] text-ink"
              />
              <button
                type="submit"
                disabled={busy || !newAlias.trim()}
                className="flex h-9 items-center gap-1 rounded-[8px] bg-soft px-3 text-[13px] font-medium text-ink hover:bg-side-hover disabled:opacity-45"
              >
                <Plus className="h-4 w-4" /> 新建
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
