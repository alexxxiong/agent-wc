import { memo, useEffect, useState } from "react";
import { Maximize2, Mic, MicOff, Phone, PhoneIncoming, PhoneOff, Sliders, Video, VideoOff, Volume2, VolumeX, X } from "lucide-react";
import { useCallStore } from "../calls/call-store.ts";

function formatElapsed(startedAt: number): string {
  const sec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

/**
 * Compact dark mini call capsule anchored inside ChatHeader right side.
 * Never obscures the chat stream; clicking opens the 300px call control panel.
 */
export const CallMiniCapsule = memo(function CallMiniCapsule() {
  const activeCall = useCallStore((s) => s.activeCall);
  const micLevel = useCallStore((s) => s.micLevel);
  const speakerLevel = useCallStore((s) => s.speakerLevel);
  const panelOpen = useCallStore((s) => s.panelOpen);
  const setPanelOpen = useCallStore((s) => s.setPanelOpen);
  const [elapsed, setElapsed] = useState("00:00");

  useEffect(() => {
    if (!activeCall) return;
    setElapsed(formatElapsed(activeCall.startedAt));
    const timer = setInterval(() => setElapsed(formatElapsed(activeCall.startedAt)), 1000);
    return () => clearInterval(timer);
  }, [activeCall]);

  if (!activeCall) return null;

  const bars = [
    Math.max(4, Math.round(micLevel * 12)),
    Math.max(5, Math.round(speakerLevel * 14)),
    Math.max(4, Math.round(((micLevel + speakerLevel) / 2) * 12)),
  ];

  return (
    <button
      type="button"
      data-testid="call-mini-capsule"
      onClick={() => setPanelOpen(!panelOpen)}
      className="flex h-[30px] shrink-0 items-center gap-2 rounded-full bg-[#18181b] px-3 text-[12px] font-medium text-white shadow-sm transition hover:bg-[#27272a]"
      title="展开通话控制面板"
    >
      <span className="h-2 w-2 rounded-full bg-[#34d27b]" />
      <span className="flex h-3.5 items-center gap-[2px]">
        {bars.map((h, i) => (
          <span key={i} style={{ height: h }} className="w-[2px] rounded-full bg-[#34d27b] transition-all" />
        ))}
      </span>
      <span className="max-w-[96px] truncate">{activeCall.peerName}</span>
      <span className="tnum text-[11px] text-white/75">{elapsed}</span>
    </button>
  );
});

/**
 * 300px Call Control Panel + Full 1:1 / Group Video Stage + Incoming Call Banner.
 */
export const CallOverlays = memo(function CallOverlays() {
  const activeCall = useCallStore((s) => s.activeCall);
  const incomingOffer = useCallStore((s) => s.incomingOffer);
  const panelOpen = useCallStore((s) => s.panelOpen);
  const stageOpen = useCallStore((s) => s.stageOpen);
  const devices = useCallStore((s) => s.devices);
  const selectedMicId = useCallStore((s) => s.selectedMicId);
  const selectedSpeakerId = useCallStore((s) => s.selectedSpeakerId);
  const selectedCameraId = useCallStore((s) => s.selectedCameraId);
  const setPanelOpen = useCallStore((s) => s.setPanelOpen);
  const setStageOpen = useCallStore((s) => s.setStageOpen);
  const refreshDevices = useCallStore((s) => s.refreshDevices);
  const toggleMute = useCallStore((s) => s.toggleMute);
  const toggleCamera = useCallStore((s) => s.toggleCamera);
  const toggleSpeaker = useCallStore((s) => s.toggleSpeaker);
  const switchDevices = useCallStore((s) => s.switchDevices);
  const toggleFullscreen = useCallStore((s) => s.toggleFullscreen);
  const endActiveCall = useCallStore((s) => s.endActiveCall);
  const answerIncoming = useCallStore((s) => s.answerIncoming);
  const rejectIncoming = useCallStore((s) => s.rejectIncoming);

  const [deviceMenuOpen, setDeviceMenuOpen] = useState(false);
  const [elapsed, setElapsed] = useState("00:00");

  useEffect(() => {
    if (!activeCall) return;
    setElapsed(formatElapsed(activeCall.startedAt));
    const t = setInterval(() => setElapsed(formatElapsed(activeCall.startedAt)), 1000);
    return () => clearInterval(t);
  }, [activeCall]);

  useEffect(() => {
    if (panelOpen || stageOpen) void refreshDevices();
  }, [panelOpen, refreshDevices, stageOpen]);

  return (
    <>
      {/* Incoming call toast banner */}
      {incomingOffer && (
        <div
          data-testid="incoming-call-banner"
          className="pro-pop pro-shadow-pop fixed top-14 right-5 z-50 flex w-[300px] items-center gap-3 rounded-[14px] bg-[#18181b] p-3.5 text-white"
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#34d27b]/20 text-[#34d27b]">
            <PhoneIncoming className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-semibold">{incomingOffer.callerName}</div>
            <div className="text-[11px] text-white/70">{incomingOffer.callType === "video" ? "邀请视频通话…" : "邀请语音通话…"}</div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void rejectIncoming()}
              className="grid h-8 w-8 place-items-center rounded-full bg-danger text-white"
              title="挂断"
            >
              <PhoneOff className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void answerIncoming()}
              className="grid h-8 w-8 place-items-center rounded-full bg-[#34d27b] text-[#102016]"
              title="接听"
            >
              <Phone className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* 300px Call Control Panel anchored top-right */}
      {activeCall && panelOpen && !stageOpen && (
        <div
          data-testid="call-control-panel"
          className="pro-pop pro-shadow-pop fixed top-[58px] right-4 z-50 w-[300px] overflow-hidden rounded-[14px] bg-[#18181b] text-white"
        >
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div className="min-w-0">
              <div className="truncate text-[14px] font-semibold">{activeCall.peerName}</div>
              <div className="tnum text-[11px] text-white/65">
                {activeCall.callType === "video" ? "视频通话" : "语音通话"} · {elapsed}
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                title="展开通话舞台"
                onClick={() => setStageOpen(true)}
                className="grid h-7 w-7 place-items-center rounded-[7px] text-white/75 hover:bg-white/10 hover:text-white"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                className="grid h-7 w-7 place-items-center rounded-[7px] text-white/75 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2 px-4 py-4">
            <button
              type="button"
              data-testid="call-toggle-mute"
              onClick={() => void toggleMute()}
              className={`flex flex-col items-center gap-1 rounded-[10px] py-2 text-[11px] ${
                activeCall.muted ? "bg-white text-[#18181b]" : "bg-white/10 text-white hover:bg-white/15"
              }`}
            >
              {activeCall.muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              <span>{activeCall.muted ? "已静音" : "静音"}</span>
            </button>

            <button
              type="button"
              onClick={() => void toggleSpeaker()}
              className={`flex flex-col items-center gap-1 rounded-[10px] py-2 text-[11px] ${
                activeCall.speakerMuted ? "bg-white text-[#18181b]" : "bg-white/10 text-white hover:bg-white/15"
              }`}
            >
              {activeCall.speakerMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              <span>{activeCall.speakerMuted ? "无声" : "扬声器"}</span>
            </button>

            <button
              type="button"
              data-testid="call-toggle-camera"
              onClick={() => void toggleCamera()}
              className={`flex flex-col items-center gap-1 rounded-[10px] py-2 text-[11px] ${
                activeCall.cameraOn ? "bg-[#34d27b] text-[#102016]" : "bg-white/10 text-white hover:bg-white/15"
              }`}
            >
              {activeCall.cameraOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
              <span>{activeCall.cameraOn ? "关镜头" : "转视频"}</span>
            </button>

            <button
              type="button"
              data-testid="call-end-btn"
              onClick={() => void endActiveCall()}
              className="flex flex-col items-center gap-1 rounded-[10px] bg-danger py-2 text-[11px] text-white hover:brightness-110"
            >
              <PhoneOff className="h-4 w-4" />
              <span>挂断</span>
            </button>
          </div>

          <div className="border-t border-white/10 px-4 py-2.5">
            <button type="button" onClick={() => setDeviceMenuOpen((v) => !v)} className="flex items-center gap-1.5 text-[11px] text-white/75 hover:text-white">
              <Sliders className="h-3.5 w-3.5" /> 音视频设备选择
            </button>
            {deviceMenuOpen && (
              <div className="mt-2 space-y-1.5 text-[11px]">
                <select
                  value={selectedMicId ?? ""}
                  onChange={(e) => void switchDevices({ micId: e.target.value })}
                  className="h-7 w-full rounded bg-white/10 px-2 text-white outline-none"
                >
                  <option value="">默认麦克风</option>
                  {devices.microphones.map((d) => (
                    <option key={d.id} value={d.id} className="text-black">
                      {d.label}
                    </option>
                  ))}
                </select>
                <select
                  value={selectedSpeakerId ?? ""}
                  onChange={(e) => void switchDevices({ speakerId: e.target.value })}
                  className="h-7 w-full rounded bg-white/10 px-2 text-white outline-none"
                >
                  <option value="">默认扬声器</option>
                  {devices.speakers.map((d) => (
                    <option key={d.id} value={d.id} className="text-black">
                      {d.label}
                    </option>
                  ))}
                </select>
                <select
                  value={selectedCameraId ?? ""}
                  onChange={(e) => void switchDevices({ cameraId: e.target.value })}
                  className="h-7 w-full rounded bg-white/10 px-2 text-white outline-none"
                >
                  <option value="">默认摄像头</option>
                  {devices.cameras.map((d) => (
                    <option key={d.id} value={d.id} className="text-black">
                      {d.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Full 1:1 / Group Video Stage */}
      {activeCall && stageOpen && (
        <div data-testid="call-video-stage" className="fixed inset-0 z-50 flex flex-col bg-[#111214] text-white">
          <div className="flex h-[52px] items-center justify-between border-b border-white/10 px-5">
            <div>
              <span className="text-[14px] font-semibold">{activeCall.peerName}</span>
              <span className="tnum ml-2 text-[12px] text-white/65">{elapsed}</span>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => void toggleFullscreen()} className="rounded-[7px] bg-white/10 px-2.5 py-1 text-[12px] hover:bg-white/15">
                全屏
              </button>
              <button
                type="button"
                onClick={() => {
                  setStageOpen(false);
                  setPanelOpen(false);
                }}
                className="rounded-[7px] bg-white/10 px-2.5 py-1 text-[12px] hover:bg-white/15"
              >
                收起为胶囊
              </button>
            </div>
          </div>

          <div className="grid flex-1 place-items-center p-6">
            <div className="grid w-full max-w-[780px] grid-cols-1 gap-4 sm:grid-cols-2">
              {(activeCall.participants.length ? activeCall.participants : [{ id: activeCall.peerId, name: activeCall.peerName }]).map((p) => (
                <div key={p.id} className="flex h-[260px] flex-col items-center justify-center rounded-[16px] border border-white/10 bg-[#1c1d21]">
                  <div className="grid h-16 w-16 place-items-center rounded-full bg-white/10 text-[22px] font-semibold">{p.name.slice(0, 1)}</div>
                  <div className="mt-3 text-[14px] font-medium">{p.name}</div>
                  <div className="mt-1 text-[11px] text-white/55">{activeCall.cameraOn ? "视频连接中" : "语音通话中"}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex h-[84px] items-center justify-center gap-4 border-t border-white/10">
            <button
              type="button"
              onClick={() => void toggleMute()}
              className={`grid h-12 w-12 place-items-center rounded-full ${activeCall.muted ? "bg-white text-black" : "bg-white/15 text-white"}`}
            >
              {activeCall.muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>
            <button
              type="button"
              onClick={() => void toggleCamera()}
              className={`grid h-12 w-12 place-items-center rounded-full ${activeCall.cameraOn ? "bg-[#34d27b] text-[#102016]" : "bg-white/15 text-white"}`}
            >
              {activeCall.cameraOn ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
            </button>
            <button
              type="button"
              onClick={() => void toggleSpeaker()}
              className={`grid h-12 w-12 place-items-center rounded-full ${activeCall.speakerMuted ? "bg-white text-black" : "bg-white/15 text-white"}`}
            >
              {activeCall.speakerMuted ? <VolumeX className="h-5 w-5" /> : <Volume2 className="h-5 w-5" />}
            </button>
            <button type="button" onClick={() => void endActiveCall()} className="grid h-12 w-16 place-items-center rounded-full bg-danger text-white">
              <PhoneOff className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}
    </>
  );
});
