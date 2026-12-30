import { memo, useState } from "react";
import { Activity, Check, LogOut, Moon, Palette, RefreshCw, Server, Sun, Type } from "lucide-react";
import { useConnection } from "../lib/connection-context.tsx";
import { isDesktop } from "../lib/tauri-bridge.ts";
import { useEntityStore } from "../store/entity-store.ts";
import { useUiStore, type ProColorMode, type ProTheme } from "../store/ui-store.ts";

export const SettingsView = memo(function SettingsView() {
  const { connection, localHubStatus, activeAccount, sseConnected, restartLocalHub, stopLocalHub, disconnectHub } = useConnection();

  const theme = useUiStore((s) => s.theme);
  const mode = useUiStore((s) => s.mode);
  const fontSize = useUiStore((s) => s.fontSize);
  const setTheme = useUiStore((s) => s.setTheme);
  const setMode = useUiStore((s) => s.setMode);
  const setFontSize = useUiStore((s) => s.setFontSize);
  const showToast = useUiStore((s) => s.showToast);

  const threadsCount = useEntityStore((s) => s.threadsById.size);
  const contactsCount = useEntityStore((s) => s.contactsById.size);
  const batcherStats = useEntityStore((s) => s.batcherStats);

  const [hubBusy, setHubBusy] = useState(false);

  const themeOptions: Array<{
    id: ProTheme;
    name: string;
    desc: string;
    badge?: string;
    swatch: [string, string, string];
  }> = [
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

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-chat">
      <div data-tauri-drag-region className="flex h-[52px] shrink-0 items-center border-b border-line px-6">
        <h2 className="text-[15px] font-semibold text-ink">偏好设置</h2>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
        <div className="mx-auto max-w-[680px] space-y-6">
          {/* Theme & Color mode */}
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

          {/* Font size */}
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
            <div className="mt-3 rounded-[9px] bg-chat p-3 border border-line">
              <div className="pro-bubble pro-bubble-in inline-block">正文排印实时预览：中英文混排清晰自然 12:30（tabular-nums）</div>
            </div>
          </section>

          {/* Hub & Runtime status */}
          <section className="rounded-[12px] border border-line bg-panel p-5">
            <div className="mb-4 flex items-center gap-2 text-[14px] font-semibold text-ink">
              <Server className="h-4 w-4 text-accent-ink" />
              <span>Hub 连接与账号状态</span>
            </div>

            <dl className="grid grid-cols-[120px_1fr] gap-y-2.5 text-[13px]">
              <dt className="text-ink-3">Hub 地址</dt>
              <dd className="tnum text-ink">{connection?.endpoint ?? "未连接"}</dd>
              <dt className="text-ink-3">当前账号</dt>
              <dd className="text-ink">{activeAccount?.displayName || activeAccount?.id || "-"}</dd>
              <dt className="text-ink-3">SSE 事件流</dt>
              <dd className="text-ink">{sseConnected ? "已连接（50ms rAF 批量合并）" : "重连中…"}</dd>
              {isDesktop && (
                <>
                  <dt className="text-ink-3">本机 Hub 状态</dt>
                  <dd className="tnum text-ink">{localHubStatus?.state ?? "running"}</dd>
                </>
              )}
            </dl>

            <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
              {isDesktop && connection?.local && (
                <>
                  <button
                    type="button"
                    disabled={hubBusy}
                    onClick={() => void handleRestartHub()}
                    className="flex h-8 items-center gap-1.5 rounded-[7px] bg-soft px-3 text-[12px] font-medium text-ink hover:bg-side-hover"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> 重启本机 Hub
                  </button>
                  <button
                    type="button"
                    disabled={hubBusy}
                    onClick={() => void handleStopHub()}
                    className="flex h-8 items-center gap-1.5 rounded-[7px] bg-soft px-3 text-[12px] font-medium text-ink hover:bg-side-hover"
                  >
                    停止本机 Hub
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={disconnectHub}
                className="flex h-8 items-center gap-1.5 rounded-[7px] bg-danger/10 px-3 text-[12px] font-medium text-danger hover:bg-danger/15"
              >
                <LogOut className="h-3.5 w-3.5" /> 断开并切换 Hub
              </button>
            </div>
          </section>

          {/* Engine diagnostics */}
          <section className="rounded-[12px] border border-line bg-panel p-5">
            <div className="mb-3 flex items-center gap-2 text-[14px] font-semibold text-ink">
              <Activity className="h-4 w-4 text-accent-ink" />
              <span>client-ui-pro 性能引擎指标</span>
            </div>
            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-[9px] bg-soft-2 p-3">
                <div className="tnum text-[18px] font-semibold text-ink">{threadsCount}</div>
                <div className="text-[11px] text-ink-3">O(1) 会话索引</div>
              </div>
              <div className="rounded-[9px] bg-soft-2 p-3">
                <div className="tnum text-[18px] font-semibold text-ink">{contactsCount}</div>
                <div className="text-[11px] text-ink-3">O(1) 联系人索引</div>
              </div>
              <div className="rounded-[9px] bg-soft-2 p-3">
                <div className="tnum text-[18px] font-semibold text-ink">
                  {batcherStats.eventsProcessed} / {batcherStats.batchesFlushed}
                </div>
                <div className="text-[11px] text-ink-3">SSE 合并事件 / 批次数</div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
});
