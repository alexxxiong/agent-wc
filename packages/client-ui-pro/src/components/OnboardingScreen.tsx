import { useEffect, useState } from "react";
import { CheckCircle2, Globe, Loader2, Plus, QrCode, RefreshCw, Server, ShieldCheck } from "lucide-react";
import { useConnection } from "../lib/connection-context.tsx";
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

  // Account creation & QR login
  const [newAlias, setNewAlias] = useState("");
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [loginStatus, setLoginStatus] = useState<string | null>(null);
  const [loginOpId, setLoginOpId] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (qrUrl) URL.revokeObjectURL(qrUrl);
    };
  }, [qrUrl]);

  // Poll active login operation for QR generation and sign-in completion.
  useEffect(() => {
    if (!connection || !activeAccount || !loginOpId) return;
    let cancelled = false;
    let lastGen = -1;

    const poll = async () => {
      while (!cancelled) {
        try {
          const op = await connection.client.operation(activeAccount.id, loginOpId);
          if (cancelled) return;
          const result = (op.result ?? {}) as Record<string, unknown>;
          const gen = typeof result.qrGeneration === "number" ? result.qrGeneration : 1;
          if (op.state === "running" || op.state === "pending") {
            const phase = typeof result.phase === "string" ? result.phase : op.state;
            setLoginStatus(
              phase === "scanned"
                ? "已扫码，请在手机微信确认登录…"
                : phase === "waiting_for_scan" || phase === "qr_ready"
                  ? "请使用手机微信扫描二维码登录"
                  : "正在等待微信登录响应…",
            );
            if (gen !== lastGen) {
              try {
                const bytes = await connection.client.qr(activeAccount.id, loginOpId, gen);
                if (!cancelled) {
                  lastGen = gen;
                  const copy = new Uint8Array(bytes.byteLength);
                  copy.set(bytes);
                  const url = URL.createObjectURL(new Blob([copy], { type: "image/png" }));
                  setQrUrl((prev) => {
                    if (prev) URL.revokeObjectURL(prev);
                    return url;
                  });
                }
              } catch {
                // QR may not be ready on first tick.
              }
            }
          } else if (op.state === "succeeded" || op.state === "completed") {
            setLoginStatus("登录成功，正在加载会话…");
            setLoginOpId(null);
            await refreshAccounts();
            return;
          } else {
            setLoginStatus(null);
            const errMsg =
              typeof (result.error as { message?: unknown } | undefined)?.message === "string"
                ? (result.error as { message: string }).message
                : typeof result.message === "string"
                  ? result.message
                  : `登录未完成（${op.state}）`;
            setError(errMsg);
            setLoginOpId(null);
            return;
          }
        } catch (err) {
          if (!cancelled) {
            setError(err instanceof Error ? err.message : String(err));
            setLoginOpId(null);
          }
          return;
        }
        await new Promise((r) => setTimeout(r, 1200));
      }
    };
    void poll();
    return () => {
      cancelled = true;
    };
  }, [activeAccount, connection, loginOpId, refreshAccounts]);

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

  const handleStartLogin = async (strategy: "auto" | "qr" | "saved-device") => {
    if (!connection || !activeAccount) return;
    setBusy(true);
    setError(null);
    try {
      const op = await connection.client.login(
        activeAccount.id,
        {
          strategy,
          allowQr: strategy !== "saved-device",
          forceQr: strategy === "qr",
        },
        `login-${crypto.randomUUID()}`,
      );
      setLoginOpId(op.id);
      setLoginStatus(strategy === "saved-device" ? "正在发起信任设备登录…" : "正在生成登录二维码…");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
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

  return (
    <div className="flex h-full w-full flex-col bg-chat text-ink">
      {/* macOS Overlay titlebar drag bar */}
      <div data-tauri-drag-region className="flex h-[52px] shrink-0 items-center justify-between border-b border-line px-5 pl-[84px]">
        <div className="flex items-center gap-2 text-[14px] font-semibold">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-[7px] bg-accent text-[12px] font-bold text-accent-fg">W</span>
          <span>AgentWechat Pro</span>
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

            {error && <div className="mb-4 rounded-[9px] border border-danger/25 bg-danger/10 px-3 py-2 text-[12px] text-danger">{error}</div>}

            {accounts.length > 0 && (
              <div className="mb-4 space-y-1.5">
                <div className="text-[11px] font-medium text-ink-3">选择账号</div>
                {accounts.map((acc) => (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => selectAccount(acc.id)}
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
                {qrUrl ? (
                  <div className="flex flex-col items-center rounded-[12px] border border-line bg-soft-2 p-5">
                    <img src={qrUrl} alt="微信登录二维码" className="h-48 w-48 rounded-[8px] bg-white p-2" />
                    <p className="mt-3 text-[13px] text-ink-2">{loginStatus}</p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    <button
                      type="button"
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
                      disabled={busy}
                      onClick={() => void handleStartLogin("saved-device")}
                      className="flex h-9 w-full items-center justify-center gap-2 rounded-[9px] bg-soft text-[13px] font-medium text-ink hover:bg-side-hover"
                    >
                      使用已保存设备信任登录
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
