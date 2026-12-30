import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { NativeStatus } from "@agent-wechat/shared";

export const isDesktop = isTauri();

export type DesktopSession = {
  id: string;
  endpoint: string;
  local: boolean;
  status?: NativeStatus;
  mediaStreamBaseUrl?: string;
};

export type LocalHubState = "idle" | "starting" | "running" | "stopped" | "crashed" | "failed" | "official_conflict";

export type LocalHubStatus = {
  state: LocalHubState;
  reason: string | null;
  leftover: boolean;
  portInUseByOther: boolean;
};

export type DesktopConnectionItem = {
  id: string;
  name: string;
  endpoint: string;
  local: boolean;
};

export type DesktopSettings = {
  connections: DesktopConnectionItem[];
  active: string | null;
  localPort: number;
  networkPort: number;
  networkEnabled: boolean;
  networkAddresses: string[];
  certificate: string | null;
  cliPath: string;
  notificationsEnabled: boolean;
  notificationSoundEnabled: boolean;
  notificationStatus: string;
  keepLocalHubRunning: boolean;
  localHubError: string | null;
  leftoverHub: boolean;
  localHubStatus?: LocalHubStatus;
};

export type DesktopBootstrap = {
  session: DesktopSession | null;
  settings: DesktopSettings;
};

const UPLOAD_CHUNK_BYTES = 256 * 1024;
const FRAME_DATA = 0;
const FRAME_END = 1;
const FRAME_ERROR = 2;

function serializeMultipart(form: FormData): { body: Blob; contentType: string } {
  const boundary = `----agentwechatpro-${crypto.randomUUID()}`;
  const quote = (value: string) => value.replace(/\r/g, "%0D").replace(/\n/g, "%0A").replace(/"/g, "%22");
  const parts: BlobPart[] = [];
  for (const [name, value] of form) {
    let header = `--${boundary}\r\nContent-Disposition: form-data; name="${quote(name)}"`;
    if (typeof value === "string") {
      parts.push(`${header}\r\n\r\n`, value.replace(/\r\n|\r|\n/g, "\r\n"), "\r\n");
    } else {
      header += `; filename="${quote(value.name)}"\r\nContent-Type: ${value.type || "application/octet-stream"}`;
      parts.push(`${header}\r\n\r\n`, value, "\r\n");
    }
  }
  parts.push(`--${boundary}--\r\n`);
  const contentType = `multipart/form-data; boundary=${boundary}`;
  return { body: new Blob(parts, { type: contentType }), contentType };
}

async function sendUploadChunk(id: string, chunk: Uint8Array): Promise<void> {
  const payload = chunk.byteOffset === 0 && chunk.byteLength === chunk.buffer.byteLength ? chunk : chunk.slice();
  await invoke("http_body_chunk", payload, {
    headers: { "x-upload-id": id },
  });
}

export function createDesktopFetch(session: DesktopSession): typeof fetch {
  return async (input, init) => {
    const multipart = init?.body instanceof FormData ? serializeMultipart(init.body) : undefined;
    if (multipart) {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      headers.set("Content-Type", multipart.contentType);
      init = { ...init, headers, body: null };
    }
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== new URL(session.endpoint).origin) {
      throw new Error("Unexpected hub origin");
    }
    const id = crypto.randomUUID();
    let finished = false;
    let ended = false;
    let waiting = false;
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    const queued: Uint8Array[] = [];
    const cleanup = () => request.signal.removeEventListener("abort", abort);
    const cancel = () => {
      if (!finished) {
        finished = true;
        cleanup();
        void invoke("http_cancel", { id }).catch(() => {});
      }
    };
    const abort = () => {
      cancel();
      try {
        controller?.error(request.signal.reason ?? new DOMException("Aborted", "AbortError"));
      } catch {
        // Ignore already-closed stream errors.
      }
    };
    const pump = () => {
      if (finished) return;
      if (waiting && queued.length) {
        waiting = false;
        const nextChunk = queued.shift();
        if (nextChunk) controller?.enqueue(nextChunk);
        void invoke("http_ack", { id }).catch(() => {});
      }
      if (ended && !queued.length) {
        finished = true;
        cleanup();
        controller?.close();
      }
    };
    request.signal.addEventListener("abort", abort, { once: true });
    try {
      request.signal.throwIfAborted();
      const body = !!multipart || request.body !== null;
      if (body) {
        await invoke("http_body_begin", { id });
        const sourceStream = multipart ? multipart.body.stream() : request.body;
        if (!sourceStream) throw new Error("Request body stream unavailable");
        const reader = sourceStream.getReader();
        try {
          for (;;) {
            request.signal.throwIfAborted();
            const next = await reader.read();
            if (next.done) break;
            for (let offset = 0; offset < next.value.length; offset += UPLOAD_CHUNK_BYTES) {
              request.signal.throwIfAborted();
              await sendUploadChunk(id, next.value.subarray(offset, offset + UPLOAD_CHUNK_BYTES));
            }
          }
        } finally {
          reader.releaseLock();
        }
      }
      const stream = new ReadableStream<Uint8Array>(
        {
          start(value) {
            controller = value;
          },
          pull() {
            waiting = true;
            pump();
          },
          cancel,
        },
        { highWaterMark: 0 },
      );
      const channel = new Channel<ArrayBuffer | number[]>();
      const interrupt = () => {
        cancel();
        controller?.error(new Error("The hub connection was interrupted"));
      };
      channel.onmessage = (packet) => {
        if (finished) return;
        let view: Uint8Array;
        if (packet instanceof ArrayBuffer) {
          view = new Uint8Array(packet);
        } else if (Array.isArray(packet)) {
          view = Uint8Array.from(packet);
        } else {
          interrupt();
          return;
        }
        if (view.byteLength === 0) {
          interrupt();
          return;
        }
        switch (view[0]) {
          case FRAME_DATA:
            queued.push(view.subarray(1));
            pump();
            break;
          case FRAME_END:
            ended = true;
            pump();
            break;
          default:
            interrupt();
        }
      };
      const headers = Object.fromEntries([...request.headers].filter(([name]) => name !== "authorization"));
      const head = await invoke<{ status: number; headers: Record<string, string> }>("http_request", {
        request: {
          id,
          connectionId: session.id,
          path: url.pathname + url.search,
          method: request.method,
          headers,
          body,
        },
        channel,
      });
      request.signal.throwIfAborted();
      if ([101, 204, 205, 304].includes(head.status) || request.method === "HEAD") {
        cancel();
        return new Response(null, head);
      }
      return new Response(stream, head);
    } catch (error) {
      cancel();
      throw error;
    }
  };
}

export async function desktopBootstrap(): Promise<DesktopSession | null> {
  return invoke<DesktopSession | null>("desktop_bootstrap");
}

export async function desktopStartLocal(): Promise<DesktopSession> {
  return invoke<DesktopSession>("desktop_local");
}

export async function desktopConnectRemote(input: { name: string; endpoint: string; key: string; fingerprint?: string | null }): Promise<DesktopSession> {
  return invoke<DesktopSession>("desktop_remote", input);
}

export async function desktopSelectHub(id: string): Promise<DesktopSession> {
  return invoke<DesktopSession>("desktop_select", { id });
}

export async function desktopGetSettings(): Promise<DesktopSettings> {
  return invoke<DesktopSettings>("desktop_settings");
}

export async function desktopRestartLocal(): Promise<DesktopSession> {
  return invoke<DesktopSession>("desktop_restart_local");
}

export async function desktopStopLocal(): Promise<void> {
  await invoke("desktop_stop_local");
}

let lastDesktopBadgeCount: number | null = null;
let desktopBadgeObserver: ((count: number) => void) | null = null;

export function setDesktopBadgeObserver(observer: ((count: number) => void) | null): void {
  desktopBadgeObserver = observer;
}

export function resetDesktopBadgeCache(): void {
  lastDesktopBadgeCount = null;
}

export async function desktopSetBadge(count: number): Promise<void> {
  const normalized = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  if (lastDesktopBadgeCount === normalized) return;
  lastDesktopBadgeCount = normalized;
  if (typeof document !== "undefined") {
    document.documentElement.dataset.desktopBadge = String(normalized);
  }
  desktopBadgeObserver?.(normalized);
  if (!isDesktop) return;
  try {
    await invoke("desktop_set_badge", { count: normalized });
  } catch {
    // Non-fatal if badge command is unsupported on a platform.
  }
}

export function subscribeDesktopHubStatus(onChange: (status: LocalHubStatus) => void): () => void {
  if (!isDesktop) return () => {};
  let stopped = false;
  const listening = listen<LocalHubStatus>("desktop-hub-status", (event) => {
    if (!stopped && event.payload) onChange(event.payload);
  });
  return () => {
    stopped = true;
    void listening.then((unlisten) => unlisten());
  };
}

export function tryDesktopProxyUrl(connectionId: string | undefined, hubPath: string, baseUrl: string | undefined, rev?: number): string | null {
  if (!connectionId || !baseUrl) return null;
  if (!hubPath.startsWith("/v1/") || hubPath.startsWith("//") || hubPath.includes("://")) return null;
  try {
    const base = new URL(baseUrl);
    const tokenPath = base.pathname.replace(/\/+$/, "");
    if (base.protocol !== "http:" || base.hostname !== "127.0.0.1" || !base.port || !/^\/[0-9a-f]{32,128}$/i.test(tokenPath)) {
      return null;
    }
    const parsed = new URL(hubPath, base.origin);
    if (parsed.origin !== base.origin || !parsed.pathname.startsWith("/v1/")) return null;
    parsed.searchParams.set("connectionId", connectionId);
    if (rev && Number.isInteger(rev) && rev > 0) {
      parsed.searchParams.set("rev", String(rev));
    }
    return `${base.origin}${tokenPath}${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

export async function saveDesktopDownload(connectionId: string, accountId: string, downloadId: string, name: string): Promise<boolean> {
  const path = `/v1/accounts/${encodeURIComponent(accountId)}/downloads/${encodeURIComponent(downloadId)}/content`;
  return invoke<boolean>("desktop_save_download", { connectionId, path, name });
}

export async function saveDesktopMediaAsset(connectionId: string, accountId: string, assetId: string, name: string): Promise<boolean> {
  const path = `/v1/accounts/${encodeURIComponent(accountId)}/media/${encodeURIComponent(assetId)}/content?representation=original`;
  return invoke<boolean>("desktop_save_download", { connectionId, path, name });
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isDesktop) {
    await invoke("plugin:opener|open_url", { url });
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export async function desktopKeepLocalHub(keep: boolean): Promise<DesktopSettings> {
  return invoke<DesktopSettings>("desktop_keep_local_hub", { keep });
}

export async function desktopStopLeftoverHub(): Promise<void> {
  await invoke("desktop_stop_leftover_hub");
}

export async function desktopCancelLocalStart(): Promise<void> {
  await invoke("desktop_cancel_local_start");
}

export async function desktopForgetHub(id: string): Promise<DesktopSettings> {
  return invoke<DesktopSettings>("desktop_forget", { id });
}

export async function desktopInstallCli(): Promise<string> {
  return invoke<string>("desktop_install_cli");
}

export async function desktopQuit(): Promise<void> {
  await invoke("desktop_quit");
}

export async function desktopNotificationsEnabled(enabled: boolean): Promise<DesktopSettings> {
  return invoke<DesktopSettings>("notifications_enabled", { enabled });
}

export async function desktopNotificationSoundEnabled(enabled: boolean): Promise<DesktopSettings> {
  return invoke<DesktopSettings>("notifications_sound_enabled", { enabled });
}

export async function desktopCopyToken(token: string): Promise<void> {
  if (isDesktop) {
    await invoke("desktop_copy_token", { token });
  } else {
    await navigator.clipboard?.writeText(token);
  }
}

export async function desktopSaveTokenFile(token: string, suggestedName?: string): Promise<boolean> {
  if (isDesktop) {
    return invoke<boolean>("desktop_save_token_file", { token, suggestedName });
  }
  const blob = new Blob([`${token}\n`], { type: "text/plain" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = suggestedName || "agent-wechat-token.txt";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}

export async function desktopRevealHubKey(id: string): Promise<string> {
  return invoke<string>("desktop_reveal", { id });
}

export async function desktopCopyHubKey(id: string): Promise<void> {
  await invoke("desktop_copy_key", { id });
}

export async function desktopExportHubKey(id: string): Promise<boolean> {
  return invoke<boolean>("desktop_export_key", { id });
}

export type DesktopUpdateStatus = {
  currentVersion: string;
  availableVersion: string | null;
  checking: boolean;
  installing: boolean;
  autoCheck: boolean;
  error: string | null;
};

export async function desktopUpdatesStatus(): Promise<DesktopUpdateStatus | null> {
  if (!isDesktop) return null;
  try {
    return await invoke<DesktopUpdateStatus>("updates_status");
  } catch {
    return null;
  }
}

export async function desktopUpdatesCheck(): Promise<DesktopUpdateStatus | null> {
  if (!isDesktop) return null;
  return invoke<DesktopUpdateStatus>("updates_check");
}

export async function desktopUpdatesInstall(): Promise<void> {
  if (!isDesktop) return;
  await invoke("updates_install");
}

export async function desktopUpdatesPreferences(autoCheck: boolean): Promise<DesktopUpdateStatus | null> {
  if (!isDesktop) return null;
  return invoke<DesktopUpdateStatus>("updates_preferences", { autoCheck });
}

export async function desktopAutostartEnabled(): Promise<boolean> {
  if (!isDesktop) return false;
  try {
    return await invoke<boolean>("plugin:autostart|is_enabled");
  } catch {
    return false;
  }
}

export async function desktopSetAutostart(enabled: boolean): Promise<void> {
  if (!isDesktop) return;
  await invoke(enabled ? "plugin:autostart|enable" : "plugin:autostart|disable");
}

export async function desktopSetLanguage(language: string): Promise<void> {
  if (!isDesktop) return;
  await invoke("desktop_language", { language });
}
