import { Bookmark, Compass, Newspaper } from "lucide-react";
import { useUiStore } from "../store/ui-store.ts";

const META = {
  moments: {
    title: "朋友圈",
    icon: Compass,
    phase: "Phase 1 规划模块",
    desc: "朋友圈信息流、九宫格发布器、可见范围与相册将在 Phase 1 按 1:1 契约全面接入。",
  },
  official: {
    title: "公众号",
    icon: Newspaper,
    phase: "Phase 1 规划模块",
    desc: "公众号文章流、内置阅读器、服务通知与自定义三级菜单将在 Phase 1 全面接入。",
  },
  favorites: {
    title: "收藏",
    icon: Bookmark,
    phase: "Phase 1 规划模块",
    desc: "收藏分类筛选、标签管理与富媒体笔记编辑器将在 Phase 1 全面接入。P0 聊天消息右键「收藏」已接通真实接口。",
  },
} as const;

export function EcosystemPlaceholderView({ kind }: { kind: "moments" | "official" | "favorites" }) {
  const setActiveNav = useUiStore((s) => s.setActiveNav);
  const info = META[kind];
  const Icon = info.icon;

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-chat">
      <div data-tauri-drag-region className="flex h-[52px] shrink-0 items-center border-b border-line px-6">
        <h2 className="text-[15px] font-semibold text-ink">{info.title}</h2>
      </div>
      <div className="flex flex-1 items-center justify-center p-8">
        <div className="max-w-[400px] rounded-[14px] border border-line bg-panel p-6 text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-[12px] bg-accent-soft text-accent-ink">
            <Icon className="h-6 w-6" />
          </div>
          <span className="inline-block rounded-full bg-soft px-2.5 py-0.5 text-[11px] font-medium text-ink-2">{info.phase}</span>
          <h3 className="mt-2 text-[16px] font-semibold text-ink">{info.title}</h3>
          <p className="mt-1.5 text-[13px] leading-[1.6] text-ink-2">{info.desc}</p>
          <button
            type="button"
            onClick={() => setActiveNav("chats")}
            className="mt-5 h-9 rounded-[8px] px-5 text-[13px] font-medium"
            style={{ background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" }}
          >
            返回聊天主界面
          </button>
        </div>
      </div>
    </main>
  );
}
