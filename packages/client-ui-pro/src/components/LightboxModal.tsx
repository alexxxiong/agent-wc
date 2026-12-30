import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Download, RotateCw, X, ZoomIn, ZoomOut } from "lucide-react";
import { useConnection } from "../lib/connection-context.tsx";
import { useUiStore } from "../store/ui-store.ts";

export function LightboxModal() {
  const lightbox = useUiStore((s) => s.lightbox);
  const closeLightbox = useUiStore((s) => s.closeLightbox);
  const showToast = useUiStore((s) => s.showToast);
  const { connection, activeAccountId } = useConnection();

  const [index, setIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [activeSrc, setActiveSrc] = useState<string>("");

  useEffect(() => {
    if (!lightbox) return;
    setIndex(lightbox.index);
    setZoom(1);
    setRotation(0);
  }, [lightbox]);

  const current = lightbox?.items[index] ?? null;

  useEffect(() => {
    if (!current) return;
    setActiveSrc(current.fullSrc || current.thumbSrc);
  }, [current]);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeLightbox();
      else if (e.key === "ArrowLeft") setIndex((i) => Math.max(0, i - 1));
      else if (e.key === "ArrowRight") setIndex((i) => Math.min(lightbox.items.length - 1, i + 1));
      else if (e.key === "+" || e.key === "=") setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))));
      else if (e.key === "-") setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeLightbox, lightbox]);

  if (!lightbox || !current) return null;

  const handleLoadOriginal = async () => {
    if (!connection || !activeAccountId || !current.messageId) return;
    try {
      const bin = await connection.client.messageImage(activeAccountId, current.messageId, { quality: "original" });
      const copy = new Uint8Array(bin.bytes.byteLength);
      copy.set(bin.bytes);
      const url = URL.createObjectURL(new Blob([copy], { type: bin.contentType || "image/jpeg" }));
      setActiveSrc(url);
      showToast("已加载原图");
    } catch {
      showToast("当前已是最高清晰度图片");
    }
  };

  const handleDownload = () => {
    const a = document.createElement("a");
    a.href = activeSrc;
    a.download = current.downloadName || "image.jpg";
    a.click();
    showToast("已开始下载图片");
  };

  return (
    <div data-testid="lightbox-modal" className="fixed inset-0 z-50 flex flex-col bg-[#08080a]/96 text-[#ededf0]">
      {/* Top toolbar */}
      <div className="flex h-[52px] shrink-0 items-center justify-between px-5">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-white">{current.senderName}</div>
          <div className="tnum text-[11px] text-[#9a9aa2]">{current.timestamp || current.title}</div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="lightbox-zoom-out"
            onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            className="grid h-8 w-8 place-items-center rounded-[8px] text-[#d8d8de] hover:bg-white/10 hover:text-white"
            title="缩小"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <span className="tnum w-11 text-center text-[11px] text-[#9a9aa2]">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            data-testid="lightbox-zoom-in"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
            className="grid h-8 w-8 place-items-center rounded-[8px] text-[#d8d8de] hover:bg-white/10 hover:text-white"
            title="放大"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            data-testid="lightbox-rotate"
            onClick={() => setRotation((r) => (r + 90) % 360)}
            className="grid h-8 w-8 place-items-center rounded-[8px] text-[#d8d8de] hover:bg-white/10 hover:text-white"
            title="旋转 90°"
          >
            <RotateCw className="h-4 w-4" />
          </button>
          {current.messageId && (
            <button
              type="button"
              onClick={() => void handleLoadOriginal()}
              className="mx-1 rounded-[7px] bg-white/10 px-2.5 py-1 text-[12px] text-white hover:bg-white/20"
            >
              查看原图
            </button>
          )}
          <button
            type="button"
            data-testid="lightbox-download"
            onClick={handleDownload}
            className="grid h-8 w-8 place-items-center rounded-[8px] text-[#d8d8de] hover:bg-white/10 hover:text-white"
            title="下载"
          >
            <Download className="h-4 w-4" />
          </button>
          <button
            type="button"
            data-testid="lightbox-close"
            onClick={closeLightbox}
            className="ml-1 grid h-8 w-8 place-items-center rounded-[8px] text-[#d8d8de] hover:bg-white/10 hover:text-white"
            title="关闭 (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main image stage */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-6">
        {lightbox.items.length > 1 && index > 0 && (
          <button
            type="button"
            onClick={() => setIndex((i) => i - 1)}
            className="absolute left-5 z-10 grid h-10 w-10 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
        )}

        <img
          src={activeSrc}
          alt={current.title}
          style={{
            transform: `scale(${zoom}) rotate(${rotation}deg)`,
            transition: "transform 200ms cubic-bezier(0.2, 0.8, 0.2, 1)",
          }}
          className="max-h-full max-w-full rounded-[8px] object-contain shadow-2xl"
        />

        {lightbox.items.length > 1 && index < lightbox.items.length - 1 && (
          <button
            type="button"
            onClick={() => setIndex((i) => i + 1)}
            className="absolute right-5 z-10 grid h-10 w-10 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Thumbnail strip */}
      {lightbox.items.length > 1 && (
        <div className="flex h-[78px] shrink-0 items-center justify-center gap-2 overflow-x-auto px-6">
          {lightbox.items.map((item, i) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setIndex(i);
                setZoom(1);
                setRotation(0);
              }}
              className={`h-[44px] w-[58px] shrink-0 overflow-hidden rounded-[6px] transition ${
                i === index ? "opacity-100 ring-2 ring-white" : "opacity-45 hover:opacity-80"
              }`}
            >
              <img src={item.thumbSrc} alt={item.title} className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
