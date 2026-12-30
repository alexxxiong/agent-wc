import { useLayoutEffect } from "react";

export type ComponentCommitStats = {
  commits: number;
  lastDurationMs: number;
  maxDurationMs: number;
};

export type ProPerfSnapshot = {
  components: Record<string, ComponentCommitStats>;
  lastThreadSwitchMs: number | null;
};

const stats: ProPerfSnapshot = {
  components: {},
  lastThreadSwitchMs: null,
};

export function recordRenderCommit(id: string, actualDuration: number): void {
  const prev = stats.components[id] ?? { commits: 0, lastDurationMs: 0, maxDurationMs: 0 };
  stats.components[id] = {
    commits: prev.commits + 1,
    lastDurationMs: Number(actualDuration.toFixed(3)),
    maxDurationMs: Number(Math.max(prev.maxDurationMs, actualDuration).toFixed(3)),
  };
}

/**
 * Production-safe render commit tracker (works in optimized Vite builds where
 * React `<Profiler>` is stripped). Measures render start -> commit layout time.
 */
export function usePerfRender(id: string): void {
  const start = performance.now();
  useLayoutEffect(() => {
    recordRenderCommit(id, Math.max(0.01, performance.now() - start));
  });
}

export function recordThreadSwitchDuration(durationMs: number): void {
  stats.lastThreadSwitchMs = Number(durationMs.toFixed(2));
}

export function resetPerfCounters(): void {
  for (const key of Object.keys(stats.components)) {
    stats.components[key] = { commits: 0, lastDurationMs: 0, maxDurationMs: 0 };
  }
  stats.lastThreadSwitchMs = null;
}

declare global {
  interface Window {
    __PRO_PERF__?: {
      snapshot: () => ProPerfSnapshot;
      reset: () => void;
    };
  }
}

if (typeof window !== "undefined") {
  window.__PRO_PERF__ = {
    snapshot: () => ({
      components: { ...stats.components },
      lastThreadSwitchMs: stats.lastThreadSwitchMs,
    }),
    reset: resetPerfCounters,
  };
}
