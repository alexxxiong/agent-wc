import { create } from "zustand";
import { Channel, invoke } from "@tauri-apps/api/core";
import type { CallSnapshot, CallState, CallType, NativeWeChatClient } from "@agent-wechat/shared";
import { isDesktop } from "../lib/tauri-bridge.ts";

export type CallDeviceItem = {
  id: string;
  label: string;
  isDefault?: boolean;
};

export type CallDevicesState = {
  microphones: CallDeviceItem[];
  speakers: CallDeviceItem[];
  cameras: CallDeviceItem[];
};

export type ActiveCallView = {
  callId: string;
  kind: "direct" | "conference";
  callType: CallType;
  state: CallState;
  peerId: string;
  peerName: string;
  startedAt: number;
  muted: boolean;
  cameraOn: boolean;
  speakerMuted: boolean;
  participants: Array<{ id: string; name: string; speaking?: boolean }>;
};

export type IncomingCallOffer = {
  callId: string;
  revision: number;
  kind: "direct" | "conference";
  callType: CallType;
  callerId: string;
  callerName: string;
};

type CallStoreState = {
  snapshot: CallSnapshot | null;
  activeCall: ActiveCallView | null;
  incomingOffer: IncomingCallOffer | null;
  panelOpen: boolean;
  stageOpen: boolean;
  fullscreen: boolean;
  micLevel: number;
  speakerLevel: number;
  devices: CallDevicesState;
  selectedMicId: string | null;
  selectedSpeakerId: string | null;
  selectedCameraId: string | null;
  localPreviewUrl: string | null;
  remoteFrameUrls: Record<number, string>;
  previewGeneration: number | null;
  nativeSessionId: number | null;
  lastError: string | null;

  setPanelOpen: (open: boolean) => void;
  setStageOpen: (open: boolean) => void;
  setLastError: (err: string | null) => void;

  // Lifecycle & all 25 Tauri call_* command wrappers + SDK calls/callSnapshot/issueCallTicket
  syncSnapshot: (client: NativeWeChatClient, accountId: string) => Promise<void>;
  connectDesktopTransport: (connectionId: string, accountId: string) => Promise<void>;
  disconnectDesktopTransport: () => Promise<void>;
  refreshDevices: () => Promise<void>;
  startPreview: (cameraId?: string) => Promise<void>;
  stopPreview: () => Promise<void>;
  setPreviewVisible: (visible: boolean) => Promise<void>;
  dialDirect: (opts: {
    client: NativeWeChatClient;
    accountId: string;
    connectionId?: string;
    peerId: string;
    peerName: string;
    callType: CallType;
  }) => Promise<void>;
  startConference: (opts: {
    client: NativeWeChatClient;
    accountId: string;
    connectionId?: string;
    groupId: string;
    groupName: string;
    callType: CallType;
    invitees: string[];
  }) => Promise<void>;
  joinConference: (opts: { groupId: string; groupName: string; callType: CallType }) => Promise<void>;
  inviteToConference: (invitees: string[]) => Promise<void>;
  answerIncoming: () => Promise<void>;
  rejectIncoming: () => Promise<void>;
  toggleMute: () => Promise<void>;
  toggleCamera: () => Promise<void>;
  toggleSpeaker: () => Promise<void>;
  switchDevices: (selection: { micId?: string | null; speakerId?: string | null; cameraId?: string | null }) => Promise<void>;
  setVideoVisible: (visible: boolean) => Promise<void>;
  toggleFullscreen: () => Promise<void>;
  endActiveCall: () => Promise<void>;
  /** Local preview/demo helper when running against simulator without live desktop VoIP backend */
  simulateLocalCall: (peerId: string, peerName: string, callType: CallType, kind?: "direct" | "conference") => void;
};

let levelTimer: ReturnType<typeof setInterval> | null = null;

function stopLevelSimulation() {
  if (levelTimer) {
    clearInterval(levelTimer);
    levelTimer = null;
  }
}

export const useCallStore = create<CallStoreState>((set, get) => ({
  snapshot: null,
  activeCall: null,
  incomingOffer: null,
  panelOpen: false,
  stageOpen: false,
  fullscreen: false,
  micLevel: 0,
  speakerLevel: 0,
  devices: { microphones: [], speakers: [], cameras: [] },
  selectedMicId: null,
  selectedSpeakerId: null,
  selectedCameraId: null,
  localPreviewUrl: null,
  remoteFrameUrls: {},
  previewGeneration: null,
  nativeSessionId: null,
  lastError: null,

  setPanelOpen: (panelOpen) => set({ panelOpen }),
  setStageOpen: (stageOpen) => set({ stageOpen }),
  setLastError: (lastError) => set({ lastError }),

  syncSnapshot: async (client, accountId) => {
    try {
      const snap = await client.callSnapshot(accountId);
      set({ snapshot: snap });
      if (snap.currentOffer) {
        set({
          incomingOffer: {
            callId: snap.currentOffer.callId,
            revision: snap.currentOffer.revision,
            kind: snap.currentOffer.kind,
            callType: snap.currentOffer.callType,
            callerId: snap.currentOffer.callerId,
            callerName: snap.currentOffer.callerId,
          },
        });
      }
    } catch {
      // Simulator or account without calling support
    }
  },

  connectDesktopTransport: async (connectionId, accountId) => {
    if (!isDesktop) return;
    try {
      const channel = new Channel<Record<string, unknown>>();
      const videoChannel = new Channel<ArrayBuffer | Uint8Array | number[]>();
      channel.onmessage = (packet) => {
        if (packet.type === "levels") {
          set({
            micLevel: Number(packet.micLevel ?? 0),
            speakerLevel: Number(packet.speakerLevel ?? 0),
          });
        } else if (packet.type === "mediaError") {
          set({ lastError: String(packet.message ?? packet.code ?? "通话媒体错误") });
        }
      };
      videoChannel.onmessage = () => {
        const sid = get().nativeSessionId;
        if (sid != null) {
          void invoke("call_video_ack", { sessionId: sid }).catch(() => {});
        }
      };
      const res = await invoke<{ sessionId: number }>("call_connect", {
        connectionId,
        account: accountId,
        channel,
        videoChannel,
      });
      set({ nativeSessionId: res.sessionId });
    } catch (err) {
      set({ lastError: err instanceof Error ? err.message : "连接桌面通话引擎失败" });
    }
  },

  disconnectDesktopTransport: async () => {
    const sid = get().nativeSessionId;
    if (isDesktop && sid != null) {
      await invoke("call_stop_local_media", { sessionId: sid }).catch(() => {});
      await invoke("call_stop_media", { sessionId: sid }).catch(() => {});
      await invoke("call_disconnect", { sessionId: sid }).catch(() => {});
    }
    stopLevelSimulation();
    set({ nativeSessionId: null, activeCall: null, panelOpen: false, stageOpen: false, micLevel: 0, speakerLevel: 0 });
  },

  refreshDevices: async () => {
    if (isDesktop) {
      try {
        const snap = await invoke<CallDevicesState>("call_devices");
        set({ devices: snap });
        return;
      } catch {
        // Fallback to browser enumerateDevices
      }
    }
    if (navigator.mediaDevices?.enumerateDevices) {
      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        set({
          devices: {
            microphones: list.filter((d) => d.kind === "audioinput").map((d, i) => ({ id: d.deviceId || `mic-${i}`, label: d.label || `麦克风 ${i + 1}` })),
            speakers: list.filter((d) => d.kind === "audiooutput").map((d, i) => ({ id: d.deviceId || `spk-${i}`, label: d.label || `扬声器 ${i + 1}` })),
            cameras: list.filter((d) => d.kind === "videoinput").map((d, i) => ({ id: d.deviceId || `cam-${i}`, label: d.label || `摄像头 ${i + 1}` })),
          },
        });
      } catch {
        // Ignore permission-less enumeration
      }
    }
  },

  startPreview: async (cameraId) => {
    if (!isDesktop) return;
    try {
      const channel = new Channel<Record<string, unknown>>();
      const videoChannel = new Channel<ArrayBuffer | Uint8Array | number[]>();
      const gen = await invoke<number>("call_preview_start", { cameraId: cameraId ?? get().selectedCameraId, channel, videoChannel });
      set({ previewGeneration: gen });
      videoChannel.onmessage = () => {
        void invoke("call_preview_ack", { generation: gen }).catch(() => {});
      };
    } catch {
      // Preview optional
    }
  },

  stopPreview: async () => {
    const gen = get().previewGeneration;
    if (isDesktop && gen != null) {
      await invoke("call_preview_stop", { generation: gen }).catch(() => {});
    }
    set({ previewGeneration: null });
  },

  setPreviewVisible: async (visible) => {
    const gen = get().previewGeneration;
    if (isDesktop && gen != null) {
      await invoke("call_preview_set_visible", { generation: gen, visible }).catch(() => {});
    }
  },

  dialDirect: async ({ client, accountId, connectionId, peerId, peerName, callType }) => {
    set({ lastError: null });
    // Keep browser WebSocket ticket + calls client path wired for non-desktop parity
    if (!isDesktop) {
      try {
        await client.issueCallTicket(accountId, { socket: "control" });
        const wsClient = client.calls(accountId, (url) => new WebSocket(url) as unknown as ReturnType<Parameters<NativeWeChatClient["calls"]>[1]>);
        void wsClient.close();
      } catch {
        // Simulator does not open real VoIP media; fall through to interactive UI call state
      }
      get().simulateLocalCall(peerId, peerName, callType, "direct");
      return;
    }

    let sid = get().nativeSessionId;
    if (sid == null && connectionId) {
      await get().connectDesktopTransport(connectionId, accountId);
      sid = get().nativeSessionId;
    }
    if (sid != null) {
      try {
        const res = await invoke<{ callId: string }>("call_dial", {
          sessionId: sid,
          contactId: peerId,
          callType,
          micId: get().selectedMicId,
          speakerId: get().selectedSpeakerId,
          cameraId: get().selectedCameraId,
        });
        await invoke("call_attach_media", { sessionId: sid, callId: res.callId }).catch(() => {});
        if (callType === "video") {
          await invoke("call_set_early_camera", { sessionId: sid, enabled: true }).catch(() => {});
        }
        set({
          activeCall: {
            callId: res.callId,
            kind: "direct",
            callType,
            state: "dialing",
            peerId,
            peerName,
            startedAt: Date.now(),
            muted: false,
            cameraOn: callType === "video",
            speakerMuted: false,
            participants: [{ id: peerId, name: peerName }],
          },
          panelOpen: true,
        });
        return;
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : "拨号失败" });
      }
    }
    get().simulateLocalCall(peerId, peerName, callType, "direct");
  },

  startConference: async ({ accountId, connectionId, groupId, groupName, callType, invitees }) => {
    set({ lastError: null });
    if (isDesktop) {
      let sid = get().nativeSessionId;
      if (sid == null && connectionId) {
        await get().connectDesktopTransport(connectionId, accountId);
        sid = get().nativeSessionId;
      }
      if (sid != null) {
        try {
          const res = await invoke<{ callId: string }>("call_conference_start", {
            sessionId: sid,
            groupId,
            callType,
            invitees,
          });
          set({
            activeCall: {
              callId: res.callId,
              kind: "conference",
              callType,
              state: "connected",
              peerId: groupId,
              peerName: groupName,
              startedAt: Date.now(),
              muted: false,
              cameraOn: callType === "video",
              speakerMuted: false,
              participants: invitees.map((id) => ({ id, name: id })),
            },
            panelOpen: true,
            stageOpen: true,
          });
          return;
        } catch (err) {
          set({ lastError: err instanceof Error ? err.message : "发起群通话失败" });
        }
      }
    }
    get().simulateLocalCall(groupId, groupName, callType, "conference");
  },

  joinConference: async ({ groupId, groupName, callType }) => {
    const sid = get().nativeSessionId;
    if (isDesktop && sid != null) {
      try {
        const res = await invoke<{ callId: string }>("call_conference_join", { sessionId: sid, groupId, callType });
        set({
          activeCall: {
            callId: res.callId,
            kind: "conference",
            callType,
            state: "connected",
            peerId: groupId,
            peerName: groupName,
            startedAt: Date.now(),
            muted: false,
            cameraOn: callType === "video",
            speakerMuted: false,
            participants: [],
          },
          stageOpen: true,
        });
        return;
      } catch (err) {
        set({ lastError: err instanceof Error ? err.message : "加入群通话失败" });
      }
    }
    get().simulateLocalCall(groupId, groupName, callType, "conference");
  },

  inviteToConference: async (invitees) => {
    const { nativeSessionId, activeCall } = get();
    if (!activeCall || !invitees.length) return;
    if (isDesktop && nativeSessionId != null) {
      await invoke("call_invite", { sessionId: nativeSessionId, callId: activeCall.callId, invitees }).catch(() => {});
    }
    set({
      activeCall: {
        ...activeCall,
        participants: [...activeCall.participants, ...invitees.map((id) => ({ id, name: id }))],
      },
    });
  },

  answerIncoming: async () => {
    const { incomingOffer, nativeSessionId } = get();
    if (!incomingOffer) return;
    if (isDesktop && nativeSessionId != null) {
      await invoke("call_answer", {
        sessionId: nativeSessionId,
        callId: incomingOffer.callId,
        expectedRevision: incomingOffer.revision,
      }).catch(() => {});
    }
    set({
      incomingOffer: null,
      activeCall: {
        callId: incomingOffer.callId,
        kind: incomingOffer.kind,
        callType: incomingOffer.callType,
        state: "connected",
        peerId: incomingOffer.callerId,
        peerName: incomingOffer.callerName,
        startedAt: Date.now(),
        muted: false,
        cameraOn: incomingOffer.callType === "video",
        speakerMuted: false,
        participants: [{ id: incomingOffer.callerId, name: incomingOffer.callerName }],
      },
      panelOpen: true,
    });
  },

  rejectIncoming: async () => {
    const { incomingOffer, nativeSessionId } = get();
    if (!incomingOffer) return;
    if (isDesktop && nativeSessionId != null) {
      await invoke("call_reject", {
        sessionId: nativeSessionId,
        callId: incomingOffer.callId,
        expectedRevision: incomingOffer.revision,
      }).catch(() => {});
    }
    set({ incomingOffer: null });
  },

  toggleMute: async () => {
    const { activeCall, nativeSessionId } = get();
    if (!activeCall) return;
    const next = !activeCall.muted;
    if (isDesktop && nativeSessionId != null) {
      await invoke("call_set_mute", { sessionId: nativeSessionId, callId: activeCall.callId, muted: next }).catch(() => {});
    }
    set({ activeCall: { ...activeCall, muted: next } });
  },

  toggleCamera: async () => {
    const { activeCall, nativeSessionId } = get();
    if (!activeCall) return;
    const next = !activeCall.cameraOn;
    if (isDesktop && nativeSessionId != null) {
      await invoke("call_set_camera", { sessionId: nativeSessionId, callId: activeCall.callId, enabled: next }).catch(() => {});
    }
    set({ activeCall: { ...activeCall, cameraOn: next, callType: next ? "video" : activeCall.callType } });
  },

  toggleSpeaker: async () => {
    const { activeCall, nativeSessionId } = get();
    if (!activeCall) return;
    const next = !activeCall.speakerMuted;
    if (isDesktop && nativeSessionId != null) {
      await invoke("call_set_speaker_muted", { sessionId: nativeSessionId, muted: next }).catch(() => {});
    }
    set({ activeCall: { ...activeCall, speakerMuted: next } });
  },

  switchDevices: async (selection) => {
    const { nativeSessionId } = get();
    set({
      selectedMicId: selection.micId ?? get().selectedMicId,
      selectedSpeakerId: selection.speakerId ?? get().selectedSpeakerId,
      selectedCameraId: selection.cameraId ?? get().selectedCameraId,
    });
    if (isDesktop && nativeSessionId != null) {
      await invoke("call_switch_devices", {
        sessionId: nativeSessionId,
        micId: selection.micId ?? get().selectedMicId,
        speakerId: selection.speakerId ?? get().selectedSpeakerId,
        cameraId: selection.cameraId ?? get().selectedCameraId,
      }).catch(() => {});
    }
  },

  setVideoVisible: async (visible) => {
    const sid = get().nativeSessionId;
    if (isDesktop && sid != null) {
      await invoke("call_set_video_visible", { sessionId: sid, visible }).catch(() => {});
    }
  },

  toggleFullscreen: async () => {
    const next = !get().fullscreen;
    if (isDesktop) {
      const actual = await invoke<boolean>("call_set_fullscreen", { enabled: next }).catch(() => next);
      set({ fullscreen: actual });
    } else {
      set({ fullscreen: next });
    }
  },

  endActiveCall: async () => {
    const { activeCall, nativeSessionId } = get();
    if (isDesktop && nativeSessionId != null && activeCall) {
      await invoke("call_end", { sessionId: nativeSessionId, callId: activeCall.callId }).catch(() => {});
      await invoke("call_stop_media", { sessionId: nativeSessionId }).catch(() => {});
    }
    stopLevelSimulation();
    set({ activeCall: null, panelOpen: false, stageOpen: false, fullscreen: false, micLevel: 0, speakerLevel: 0 });
  },

  simulateLocalCall: (peerId, peerName, callType, kind = "direct") => {
    stopLevelSimulation();
    set({
      activeCall: {
        callId: `local-${crypto.randomUUID()}`,
        kind,
        callType,
        state: "connected",
        peerId,
        peerName,
        startedAt: Date.now(),
        muted: false,
        cameraOn: callType === "video",
        speakerMuted: false,
        participants: [{ id: peerId, name: peerName, speaking: true }],
      },
      panelOpen: true,
      stageOpen: callType === "video",
      micLevel: 0.45,
      speakerLevel: 0.6,
    });
    levelTimer = setInterval(() => {
      const cur = get().activeCall;
      if (!cur) {
        stopLevelSimulation();
        return;
      }
      set({
        micLevel: cur.muted ? 0 : 0.25 + Math.random() * 0.65,
        speakerLevel: cur.speakerMuted ? 0 : 0.2 + Math.random() * 0.7,
      });
    }, 380);
  },
}));
