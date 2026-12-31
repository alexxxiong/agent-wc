import { memo, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowLeftRight,
  Bell,
  Check,
  Copy,
  Database,
  Download,
  KeyRound,
  LogOut,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  Server,
  ShieldAlert,
  Sun,
  Trash2,
  Type,
  Wrench,
} from "lucide-react";
import { useConnection } from "../lib/connection-context.tsx";
import { formatFileSize, localizeLocalHubState } from "../lib/format.ts";
import { runManualAccountSync } from "../lib/manual-sync.ts";
import { dragRegionProps } from "../lib/window-drag.ts";
import {
  desktopCopyHubKey,
  desktopCopyToken,
  desktopExportHubKey,
  desktopForgetHub,
  desktopAutostartEnabled,
  desktopGetSettings,
  desktopInstallCli,
  desktopKeepLocalHub,
  desktopNotificationsEnabled,
  desktopNotificationSoundEnabled,
  desktopSaveTokenFile,
  desktopSetAutostart,
  desktopStopLeftoverHub,
  desktopUpdatesCheck,
  desktopUpdatesInstall,
  desktopUpdatesStatus,
  isDesktop,
} from "../lib/tauri-bridge.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore, type ProColorMode, type ProTheme } from "../store/ui-store.ts";

export const SettingsView = memo(function SettingsView() {
  const { connection, localHubStatus, activeAccount, activeAccountId, sseConnected, restartLocalHub, stopLocalHub, disconnectHub, refreshAccounts } =
    useConnection();
  const queryClient = useQueryClient();

  const theme = useUiStore((s) => s.theme);
  const mode = useUiStore((s) => s.mode);
  const fontSize = useUiStore((s) => s.fontSize);
  const setTheme = useUiStore((s) => s.setTheme);
  const setMode = useUiStore((s) => s.setMode);
  const setFontSize = useUiStore((s) => s.setFontSize);
  const setActiveNav = useUiStore((s) => s.setActiveNav);
  const setActiveThreadId = useUiStore((s) => s.setActiveThreadId);
  const showToast = useUiStore((s) => s.showToast);

  const threadsCount = useEntityStore((s) => s.threadsById.size);
  const contactsCount = useEntityStore((s) => s.contactsById.size);
  const batcherStats = useEntityStore((s) => s.batcherStats);

  const [hubBusy, setHubBusy] = useState(false);
  const [syncingAccount, setSyncingAccount] = useState(false);
  const [notifEnabled, setNotifEnabled] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [autostart, setAutostart] = useState(false);
  const [updateText, setUpdateText] = useState<string>("未检查");
  const [newTokenName, setNewTokenName] = useState("");
  const [issuedSecret, setIssuedSecret] = useState<string | null>(null);
  const [aliasDraft, setAliasDraft] = useState(activeAccount?.displayName || "");
  const [autoDownloadMb, setAutoDownloadMb] = useState(10);

  const storageQuery = useQuery({
    queryKey: ["storage-usage", activeAccountId],
    enabled: Boolean(connection && activeAccountId),
    queryFn: () => connection!.client.storageUsage(activeAccountId!),
  });

  const tokensQuery = useQuery({
    queryKey: ["daemon-tokens", connection?.endpoint],
    enabled: Boolean(connection),
    queryFn: () => connection!.client.tokens(),
  });

  const pendingTransfersQuery = useQuery({
    queryKey: ["pending-transfers", activeAccountId],
    enabled: Boolean(connection && activeAccountId),
    queryFn: () => connection!.client.pendingTransfers(activeAccountId!),
  });

  const accountSettingsQuery = useQuery({
    queryKey: ["account-settings", activeAccountId],
    enabled: Boolean(connection && activeAccountId),
    queryFn: () => connection!.client.accountSettings(activeAccountId!),
  });

  const capabilitiesQuery = useQuery({
    queryKey: ["account-capabilities", activeAccountId],
    enabled: Boolean(connection && activeAccountId),
    queryFn: () => connection!.client.capabilities(activeAccountId!),
  });

  useEffect(() => {
    if (accountSettingsQuery.data) {
      setAutoDownloadMb(Math.round(accountSettingsQuery.data.autoDownloadMaxBytes / (1024 * 1024)));
    }
  }, [accountSettingsQuery.data]);

  useEffect(() => {
    if (!isDesktop) return;
    void desktopGetSettings().then((s) => {
      if (typeof s.notificationsEnabled === "boolean") setNotifEnabled(s.notificationsEnabled);
      if (typeof s.notificationSoundEnabled === "boolean") setSoundEnabled(s.notificationSoundEnabled);
    });
    void desktopAutostartEnabled().then((v: boolean) => setAutostart(v));
    void desktopUpdatesStatus().then((st) => {
      if (st) setUpdateText(JSON.stringify(st).slice(0, 80));
    });
  }, []);

  const themeOptions: Array<{ id: ProTheme; name: string; desc: string; badge?: string; swatch: [string, string, string] }> = [
    {
      id: "graphite",
      name: "macOS 石墨中性",
      desc: "极简克制、Linear 式高对比不对称气泡，专注高频信息阅读",
      badge: "默认",
      swatch: ["#F3F3F5", "#2D3038", "#2F6FEB"],
    },
    {
      id: "green",
      name: "清爽绿 · 微信现代版",
      desc: "经典微信绿气泡与小尾巴辨识度，清爽白灰分层",
      swatch: ["#EFEFF1", "#95EC69", "#07C160"],
    },
  ];

  const modeOptions: Array<{ id: ProColorMode; label: string }> = [
    { id: "system", label: "跟随系统" },
    { id: "light", label: "浅色" },
    { id: "dark", label: "深色" },
  ];

  const handleRestartHub = async () => {
    setHubBusy(true);
    try {
      await restartLocalHub();
      showToast("已重启并重连本机 Hub");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "重启失败");
    } finally {
      setHubBusy(false);
    }
  };

  const handleStopHub = async () => {
    setHubBusy(true);
    try {
      await stopLocalHub();
      showToast("已停止本机 Hub");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "停止失败");
    } finally {
      setHubBusy(false);
    }
  };

  const handleIssueToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!connection || !activeAccountId || !newTokenName.trim()) return;
    try {
      const res = await connection.client.issueToken({ name: newTokenName.trim(), accounts: [activeAccountId], scopes: ["read", "media"] });
      setIssuedSecret(res.token);
      setNewTokenName("");
      void queryClient.invalidateQueries({ queryKey: ["daemon-tokens", connection.endpoint] });
      showToast("已签发只读访问 Token");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "签发 Token 失败");
    }
  };

  const handleRevokeToken = async (id: string) => {
    if (!connection) return;
    try {
      await connection.client.revokeToken(id);
      void queryClient.invalidateQueries({ queryKey: ["daemon-tokens", connection.endpoint] });
      showToast("已吊销 Token");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "吊销失败");
    }
  };

  const handleSaveAccountSettings = async () => {
    if (!connection || !activeAccountId) return;
    try {
      await connection.client.updateAccountSettings(activeAccountId, {
        autoDownloadMaxBytes: Math.max(0, autoDownloadMb) * 1024 * 1024,
      });
      if (aliasDraft.trim()) {
        await connection.client.updateAccount(activeAccountId, { alias: aliasDraft.trim() }).catch(() => {});
      }
      showToast("已更新账号下载与别名设置");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "保存账号设置失败");
    }
  };

  const handleDiagnosticsRepair = async (kind: "writeback" | "projection" | "schema" | "sync" | "health") => {
    if (!connection || !activeAccountId) return;
    setHubBusy(true);
    try {
      if (kind === "writeback") {
        await connection.client.repairMediaWriteback(activeAccountId);
        showToast("已触发媒体写回修复任务");
      } else if (kind === "projection") {
        await connection.client.recoverProjection(activeAccountId);
        showToast("已触发本地投影修复");
      } else if (kind === "schema") {
        const schema = await connection.client.profileSchema(activeAccountId);
        showToast(`Schema 检测完成 (${Object.keys(schema).length} 项)`);
      } else if (kind === "sync") {
        await connection.client.sync(activeAccountId);
        await connection.client.account(activeAccountId);
        showToast("已触发全量同步");
      } else {
        const h = await connection.client.health();
        showToast(`Hub 健康检查：${h.status}`);
      }
      void storageQuery.refetch();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "诊断操作失败");
    } finally {
      setHubBusy(false);
    }
  };

  const handleAccountLifecycle = async (action: "connect" | "disconnect" | "logoutLocal" | "logout" | "forget" | "remove" | "prepareOfficial") => {
    if (!connection || !activeAccountId) return;
    if (["logout", "forget", "remove"].includes(action) && !window.confirm(`确定执行危险操作「${action}」吗？`)) return;
    setHubBusy(true);
    try {
      if (action === "connect") {
        await connection.client.connect(activeAccountId);
        showToast("已触发重连");
      } else if (action === "disconnect") {
        await connection.client.disconnect(activeAccountId);
        showToast("已断开当前账号长连接");
      } else if (action === "logoutLocal") {
        await connection.client.logoutLocal(activeAccountId);
        showToast("已本地离线退出");
      } else if (action === "logout") {
        await connection.client.logout(activeAccountId, `logout-${crypto.randomUUID()}`);
        showToast("已请求退出登录");
      } else if (action === "forget") {
        await connection.client.forgetCredentials(activeAccountId, `forget-${crypto.randomUUID()}`, true);
        showToast("已清除本地凭证");
      } else if (action === "remove") {
        await connection.client.removeAccount(activeAccountId, activeAccountId);
        showToast("已移除账号");
      } else if (action === "prepareOfficial") {
        await connection.client.prepareOfficialProfile({});
        showToast("已检测官方微信目录");
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "账号操作失败");
    } finally {
      setHubBusy(false);
    }
  };

  const handleShutdownDaemon = async () => {
    if (!connection || !window.confirm("确定关闭远端/本地守护进程吗？")) return;
    try {
      const st = await connection.client.status();
      await connection.client.shutdownDaemon({ pid: st.pid, serverId: st.serverId, ownershipGeneration: st.ownershipGeneration });
      showToast("已发送 Hub 优雅停机指令");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "停机失败");
    }
  };

  const handleManualSyncAccount = async () => {
    if (!connection || !activeAccountId || syncingAccount) return;
    setSyncingAccount(true);
    try {
      const result = await runManualAccountSync({
        client: connection.client,
        accountId: activeAccountId,
        invalidateQueries: (queryKey) => queryClient.invalidateQueries({ queryKey }),
        refreshAccounts,
      });
      showToast(result.message);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "同步失败");
    } finally {
      setSyncingAccount(false);
    }
  };

  const pendingTransfers = pendingTransfersQuery.data?.items ?? [];

  return (
    <main data-testid="settings-view" className="flex min-w-0 flex-1 flex-col bg-chat">
      <div {...dragRegionProps} className="flex h-[52px] shrink-0 items-center border-b border-line px-6">
        <h2 className="text-[15px] font-semibold text-ink">偏好设置与桌面管理</h2>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
        <div className="mx-auto max-w-[720px] space-y-6">
          {/* 1. Theme & Color mode */}
          <section className="rounded-[12px] border border-line bg-panel p-5">
            <div className="mb-4 flex items-center gap-2 text-[14px] font-semibold text-ink">
              <Palette className="h-4 w-4 text-accent-ink" />
              <span>外观主题</span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {themeOptions.map((opt) => {
                const active = theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`settings-theme-${opt.id}`}
                    onClick={() => setTheme(opt.id)}
                    className={`rounded-[10px] border p-3.5 text-left transition ${
                      active ? "border-accent bg-accent-soft" : "border-line bg-soft-2 hover:border-line-2"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-ink">{opt.name}</span>
                        {opt.badge && <span className="rounded bg-soft px-1.5 py-0.5 text-[11px] text-ink-2">{opt.badge}</span>}
                      </div>
                      {active && <Check className="h-4 w-4 text-accent-ink" />}
                    </div>
                    <p className="mt-1.5 text-[12px] leading-[1.5] text-ink-2">{opt.desc}</p>
                    <div className="mt-3 flex gap-1.5">
                      {opt.swatch.map((color) => (
                        <span key={color} style={{ backgroundColor: color }} className="h-4 w-7 rounded-[4px] border border-line-2" />
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-line pt-4">
              <div className="flex items-center gap-2 text-[13px] text-ink">
                {mode === "dark" ? <Moon className="h-4 w-4 text-ink-2" /> : <Sun className="h-4 w-4 text-ink-2" />}
                <span>明暗模式</span>
              </div>
              <div className="flex rounded-[8px] bg-soft p-0.5 text-[12px]">
                {modeOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`settings-mode-${opt.id}`}
                    onClick={() => setMode(opt.id)}
                    className={`rounded-[6px] px-3 py-1 transition ${
                      mode === opt.id ? "bg-panel font-medium text-ink shadow-xs" : "text-ink-2 hover:text-ink"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* 2. Font size */}
          <section className="rounded-[12px] border border-line bg-panel p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                <Type className="h-4 w-4 text-accent-ink" />
                <span>聊天正文大小</span>
              </div>
              <span className="tnum text-[12px] font-medium text-ink-2">{fontSize}px</span>
            </div>
            <input
              type="range"
              min={12}
              max={18}
              step={1}
              value={fontSize}
              onChange={(e) => setFontSize(Number(e.target.value))}
              className="w-full accent-[var(--accent)]"
            />
            <div className="mt-3 rounded-[9px] border border-line bg-chat p-3">
              <div className="pro-bubble pro-bubble-in inline-block">正文排印实时预览：中英文混排清晰自然 12:30（tabular-nums）</div>
            </div>
          </section>

          {/* 3. Pending Transfers summary (P2 bonus in P1) */}
          <section data-testid="pending-transfers-section" className="rounded-[12px] border border-line bg-panel p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                <ArrowLeftRight className="h-4 w-4 text-[#f59e0b]" />
                <span>待收 / 待处理转账汇总（{pendingTransfers.length}）</span>
              </div>
              <button
                type="button"
                onClick={() => void pendingTransfersQuery.refetch()}
                className="flex h-7 items-center gap-1 rounded-[6px] bg-soft px-2.5 text-[12px] text-ink-2 hover:text-ink"
              >
                <RefreshCw className="h-3 w-3" /> 刷新
              </button>
            </div>
            {pendingTransfers.length === 0 ? (
              <div className="text-[12px] text-ink-3">当前没有待领取或待对方收款的转账</div>
            ) : (
              <div className="space-y-1.5">
                {pendingTransfers.map((tr) => {
                  const summary = tr.message.summary?.kind === "transfer" ? tr.message.summary : null;
                  return (
                    <button
                      key={tr.message.id}
                      type="button"
                      onClick={() => {
                        setActiveThreadId(tr.message.threadId);
                        setActiveNav("chats");
                      }}
                      className="flex w-full items-center justify-between rounded-[8px] bg-soft-2 px-3 py-2 text-left text-[13px] hover:bg-soft"
                    >
                      <div>
                        <div className="font-medium text-ink">{summary?.amountText || tr.message.body || "微信转账"}</div>
                        <div className="text-[11px] text-ink-3">{summary?.memo || tr.message.threadId}</div>
                      </div>
                      <span className="rounded bg-[#f59e0b]/15 px-2 py-0.5 text-[11px] font-medium text-[#d97706]">
                        {tr.direction === "received" ? "待收款" : "待对方收"}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* 4. Desktop notifications, autostart & updates */}
          <section className="rounded-[12px] border border-line bg-panel p-5">
            <div className="mb-3 flex items-center gap-2 text-[14px] font-semibold text-ink">
              <Bell className="h-4 w-4 text-accent-ink" />
              <span>桌面通知、开机自启与更新</span>
            </div>
            <div className="space-y-2 text-[13px]">
              <label className="flex items-center justify-between rounded-[8px] bg-soft-2 px-3 py-2">
                <span>系统桌面通知</span>
                <input
                  type="checkbox"
                  checked={notifEnabled}
                  onChange={(e) => {
                    setNotifEnabled(e.target.checked);
                    void desktopNotificationsEnabled(e.target.checked);
                  }}
                  className="accent-[var(--accent)]"
                />
              </label>
              <label className="flex items-center justify-between rounded-[8px] bg-soft-2 px-3 py-2">
                <span>消息提示音</span>
                <input
                  type="checkbox"
                  checked={soundEnabled}
                  onChange={(e) => {
                    setSoundEnabled(e.target.checked);
                    void desktopNotificationSoundEnabled(e.target.checked);
                  }}
                  className="accent-[var(--accent)]"
                />
              </label>
              <label className="flex items-center justify-between rounded-[8px] bg-soft-2 px-3 py-2">
                <span>登录 macOS 时自动启动</span>
                <input
                  type="checkbox"
                  checked={autostart}
                  onChange={(e) => {
                    setAutostart(e.target.checked);
                    void desktopSetAutostart(e.target.checked);
                  }}
                  className="accent-[var(--accent)]"
                />
              </label>
            </div>
            {isDesktop && (
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-[12px]">
                <button
                  type="button"
                  onClick={async () => {
                    const res = await desktopUpdatesCheck();
                    setUpdateText(res ? JSON.stringify(res).slice(0, 80) : "已是最新版本");
                    showToast("已完成更新检查");
                  }}
                  className="flex h-7 items-center gap-1 rounded-[7px] bg-soft px-2.5 text-ink"
                >
                  <Download className="h-3.5 w-3.5" /> 检查更新
                </button>
                <button type="button" onClick={() => void desktopUpdatesInstall()} className="h-7 rounded-[7px] bg-soft px-2.5 text-ink">
                  安装更新
                </button>
                <button
                  type="button"
                  onClick={() => void desktopInstallCli().then(() => showToast("已安装 wx CLI"))}
                  className="h-7 rounded-[7px] bg-soft px-2.5 text-ink"
                >
                  安装 wx CLI
                </button>
                <span className="truncate text-[11px] text-ink-3">{updateText}</span>
              </div>
            )}
          </section>

          {/* 5. API Tokens & Credentials */}
          <section className="rounded-[12px] border border-line bg-panel p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                <KeyRound className="h-4 w-4 text-accent-ink" />
                <span>访问密钥与 API Token 管理</span>
              </div>
              {isDesktop && connection?.desktopSession && (
                <div className="flex gap-1.5 text-[12px]">
                  <button
                    type="button"
                    onClick={() => void desktopCopyToken(connection.desktopSession!.id).then(() => showToast("已复制当前 Hub Token"))}
                    className="flex h-7 items-center gap-1 rounded-[6px] bg-soft px-2 text-ink"
                  >
                    <Copy className="h-3 w-3" /> 复制 Token
                  </button>
                  <button
                    type="button"
                    onClick={() => void desktopSaveTokenFile(connection.desktopSession!.id).then(() => showToast("已导出 Token 文件"))}
                    className="h-7 rounded-[6px] bg-soft px-2 text-ink"
                  >
                    导出文件
                  </button>
                  <button
                    type="button"
                    onClick={() => void desktopCopyHubKey(connection.desktopSession!.id).then(() => showToast("已复制数据库密钥"))}
                    className="h-7 rounded-[6px] bg-soft px-2 text-ink"
                  >
                    复制 Key
                  </button>
                  <button
                    type="button"
                    onClick={() => void desktopExportHubKey(connection.desktopSession!.id).then(() => showToast("已导出密钥"))}
                    className="h-7 rounded-[6px] bg-soft px-2 text-ink"
                  >
                    导出 Key
                  </button>
                </div>
              )}
            </div>

            <form onSubmit={(e) => void handleIssueToken(e)} className="mb-3 flex gap-2">
              <input
                value={newTokenName}
                onChange={(e) => setNewTokenName(e.target.value)}
                placeholder="新建只读 API Token 名称…"
                className="h-8 flex-1 rounded-[7px] border border-line bg-field px-2.5 text-[12px] text-ink outline-none"
              />
              <button
                type="submit"
                disabled={!newTokenName.trim()}
                className="flex h-8 items-center gap-1 rounded-[7px] px-3 text-[12px] font-medium disabled:opacity-40"
                style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
              >
                <Plus className="h-3.5 w-3.5" /> 签发 Token
              </button>
            </form>

            {issuedSecret && (
              <div className="mb-3 rounded-[8px] border border-accent bg-accent-soft p-2.5 text-[12px]">
                <div className="font-medium text-accent-ink">新签发密钥（仅显示一次）：</div>
                <code className="mt-1 block break-all font-mono text-[11px] text-ink select-text">{issuedSecret}</code>
              </div>
            )}

            <div className="divide-y divide-line text-[12px]">
              {(tokensQuery.data?.items ?? []).map((tok) => (
                <div key={tok.id} className="flex items-center justify-between py-2">
                  <div>
                    <div className="font-medium text-ink">{tok.name}</div>
                    <div className="tnum text-[11px] text-ink-3">{tok.scopes.join(", ")}</div>
                  </div>
                  <button type="button" onClick={() => void handleRevokeToken(tok.id)} className="text-danger hover:underline">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* 6. Storage & Diagnostics */}
          <section className="rounded-[12px] border border-line bg-panel p-5">
            <div className="mb-3 flex items-center gap-2 text-[14px] font-semibold text-ink">
              <Database className="h-4 w-4 text-accent-ink" />
              <span>本地存储占用与缓存诊断</span>
            </div>

            <div className="mb-3 grid grid-cols-3 gap-3 text-center">
              <div className="rounded-[9px] bg-soft-2 p-3">
                <div className="tnum text-[16px] font-semibold text-ink">{storageQuery.data ? formatFileSize(storageQuery.data.fileBytes) : "-"}</div>
                <div className="text-[11px] text-ink-3">控制库大小</div>
              </div>
              <div className="rounded-[9px] bg-soft-2 p-3">
                <div className="tnum text-[16px] font-semibold text-ink">{storageQuery.data ? formatFileSize(storageQuery.data.freeBytes) : "-"}</div>
                <div className="text-[11px] text-ink-3">可回收空闲页</div>
              </div>
              <div className="rounded-[9px] bg-soft-2 p-3">
                <div className="tnum text-[16px] font-semibold text-ink">
                  {batcherStats.eventsProcessed} / {batcherStats.batchesFlushed}
                </div>
                <div className="text-[11px] text-ink-3">SSE 合并事件 / 批次</div>
              </div>
            </div>

            <div className="mb-3 flex flex-wrap items-center gap-2 text-[12px]">
              <span>自动下载上限 (MB)：</span>
              <input
                type="number"
                min={0}
                max={200}
                value={autoDownloadMb}
                onChange={(e) => setAutoDownloadMb(Number(e.target.value))}
                className="tnum h-7 w-20 rounded-[6px] border border-line bg-field px-2 text-ink"
              />
              <span>账号别名：</span>
              <input
                value={aliasDraft}
                onChange={(e) => setAliasDraft(e.target.value)}
                className="h-7 w-32 rounded-[6px] border border-line bg-field px-2 text-ink"
              />
              <button type="button" onClick={() => void handleSaveAccountSettings()} className="h-7 rounded-[6px] bg-soft px-2.5 text-ink hover:bg-side-hover">
                保存
              </button>
            </div>

            <div className="flex flex-wrap gap-2 text-[12px]">
              <button
                type="button"
                disabled={hubBusy}
                onClick={() => void handleDiagnosticsRepair("writeback")}
                className="flex h-7 items-center gap-1 rounded-[7px] bg-soft px-2.5 text-ink"
              >
                <Wrench className="h-3 w-3" /> 修复媒体写回
              </button>
              <button
                type="button"
                disabled={hubBusy}
                onClick={() => void handleDiagnosticsRepair("projection")}
                className="h-7 rounded-[7px] bg-soft px-2.5 text-ink"
              >
                修复投影数据
              </button>
              <button
                type="button"
                disabled={hubBusy}
                onClick={() => void handleDiagnosticsRepair("schema")}
                className="h-7 rounded-[7px] bg-soft px-2.5 text-ink"
              >
                Profile Schema
              </button>
              <button
                type="button"
                disabled={hubBusy}
                onClick={() => void handleDiagnosticsRepair("sync")}
                className="h-7 rounded-[7px] bg-soft px-2.5 text-ink"
              >
                强制全量同步
              </button>
              <button
                type="button"
                disabled={hubBusy}
                onClick={() => void handleDiagnosticsRepair("health")}
                className="h-7 rounded-[7px] bg-soft px-2.5 text-ink"
              >
                Hub 健康检查
              </button>
            </div>
          </section>

          {/* 7. Hub & Account Lifecycle */}
          <section className="rounded-[12px] border border-line bg-panel p-5">
            <div className="mb-3 flex items-center gap-2 text-[14px] font-semibold text-ink">
              <Server className="h-4 w-4 text-accent-ink" />
              <span>Hub 连接与账号生命周期</span>
            </div>

            <dl className="grid grid-cols-[120px_1fr] gap-y-2 text-[13px]">
              <dt className="text-ink-3">Hub 地址</dt>
              <dd className="tnum text-ink">{connection?.endpoint ?? "未连接"}</dd>
              <dt className="text-ink-3">当前账号</dt>
              <dd className="text-ink">{activeAccount?.displayName || activeAccount?.id || "-"}</dd>
              <dt className="text-ink-3">SSE 事件流</dt>
              <dd className="text-ink">{sseConnected ? "已连接（50ms rAF 批量合并）" : "重连中…"}</dd>
              <dt className="text-ink-3">通讯录同步</dt>
              <dd className="text-ink">{activeAccount?.contactSyncReady === false ? "增量同步中（可手动补拉）" : "已就绪"}</dd>
              <dt className="text-ink-3">引擎索引</dt>
              <dd className="tnum text-ink">
                {threadsCount} 会话 · {contactsCount} 联系人 · {Object.keys(capabilitiesQuery.data ?? {}).length} 能力项
              </dd>
              {isDesktop && (
                <>
                  <dt className="text-ink-3">本机 Hub 状态</dt>
                  <dd className="tnum text-ink">{localizeLocalHubState(localHubStatus?.state ?? "running")}</dd>
                </>
              )}
            </dl>

            <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4 text-[12px]">
              <button
                type="button"
                data-testid="settings-sync-btn"
                disabled={syncingAccount || !activeAccountId}
                onClick={() => void handleManualSyncAccount()}
                className="flex h-8 items-center gap-1.5 rounded-[7px] px-3 font-medium disabled:opacity-50"
                style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingAccount ? "animate-spin" : ""}`} />
                {syncingAccount ? "同步中…" : "同步通讯录与群状态"}
              </button>
              {isDesktop && connection?.local && (
                <>
                  <button
                    type="button"
                    disabled={hubBusy}
                    onClick={() => void handleRestartHub()}
                    className="flex h-8 items-center gap-1 rounded-[7px] bg-soft px-3 text-ink"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> 重启本机 Hub
                  </button>
                  <button type="button" disabled={hubBusy} onClick={() => void handleStopHub()} className="h-8 rounded-[7px] bg-soft px-3 text-ink">
                    停止本机 Hub
                  </button>
                  <button type="button" onClick={() => void desktopKeepLocalHub(true)} className="h-8 rounded-[7px] bg-soft px-3 text-ink">
                    后台常驻 Hub
                  </button>
                  <button type="button" onClick={() => void desktopStopLeftoverHub()} className="h-8 rounded-[7px] bg-soft px-3 text-ink">
                    清理残留 Hub
                  </button>
                </>
              )}
              <button type="button" onClick={() => void handleAccountLifecycle("connect")} className="h-8 rounded-[7px] bg-soft px-3 text-ink">
                重连账号
              </button>
              <button type="button" onClick={() => void handleAccountLifecycle("disconnect")} className="h-8 rounded-[7px] bg-soft px-3 text-ink">
                断开长连接
              </button>
              <button type="button" onClick={() => void handleAccountLifecycle("prepareOfficial")} className="h-8 rounded-[7px] bg-soft px-3 text-ink">
                检测官方配置
              </button>
              <button type="button" onClick={() => void handleAccountLifecycle("logoutLocal")} className="h-8 rounded-[7px] bg-soft px-3 text-ink">
                离线本地退出
              </button>
              <button type="button" onClick={() => void handleAccountLifecycle("logout")} className="h-8 rounded-[7px] bg-danger/10 px-3 text-danger">
                退出登录
              </button>
              <button
                type="button"
                onClick={() => void handleAccountLifecycle("forget")}
                className="flex h-8 items-center gap-1 rounded-[7px] bg-danger/10 px-3 text-danger"
              >
                <ShieldAlert className="h-3.5 w-3.5" /> 清除凭证
              </button>
              <button type="button" onClick={() => void handleAccountLifecycle("remove")} className="h-8 rounded-[7px] bg-danger/10 px-3 text-danger">
                删除账号
              </button>
              <button type="button" onClick={() => void handleShutdownDaemon()} className="h-8 rounded-[7px] bg-danger/10 px-3 text-danger">
                关闭守护进程
              </button>
              <button
                type="button"
                onClick={() => {
                  if (isDesktop && connection?.desktopSession) void desktopForgetHub(connection.desktopSession.id);
                  disconnectHub();
                }}
                className="flex h-8 items-center gap-1 rounded-[7px] bg-danger/10 px-3 font-medium text-danger"
              >
                <LogOut className="h-3.5 w-3.5" /> 断开并切换 Hub
              </button>
            </div>
          </section>

          <div className="flex items-center justify-center gap-1.5 pb-4 text-[11px] text-ink-3">
            <Activity className="h-3.5 w-3.5" /> client-ui-pro P1 · Zero backdrop-filter · O(1) Entity Maps
          </div>
        </div>
      </div>
    </main>
  );
});
