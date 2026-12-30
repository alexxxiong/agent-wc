import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AtSign, FileText, Image as ImageIcon, Link2, ListChecks, MapPin, Mic, Paperclip, Send, Smile, Square, Sticker, UserRound, X } from "lucide-react";
import type { NativeGroupMember, NativeThread } from "@agent-wechat/shared";
import { useConnection } from "../lib/connection-context.tsx";
import { WECHAT_EMOJIS } from "../lib/emoji.ts";
import { upsertMessageInPages, type MessagePagesData } from "../lib/event-batcher.ts";
import { formatFileSize, isGroupThread, threadBadgeCount } from "../lib/format.ts";
import { usePerfRender } from "../lib/perf-monitor.ts";
import { threadReadManager } from "../lib/read-state-manager.ts";
import { createReadStateCacheAdapter, isThreadCurrentlySeen } from "../lib/read-state-runtime.ts";
import { useComposerStore } from "../store/composer-store.ts";
import { useUiStore } from "../store/ui-store.ts";

type StagedFile = {
  id: string;
  file: File;
  kind: "image" | "video" | "file" | "voice";
  previewUrl?: string;
};

type MentionEntry = {
  userId: string;
  label: string;
};

function classifyFile(file: File): "image" | "video" | "file" | "voice" {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("audio/")) return "voice";
  return "file";
}

export const ChatComposer = memo(function ChatComposer({ thread, groupMembers }: { thread: NativeThread; groupMembers: NativeGroupMember[] }) {
  usePerfRender("ChatComposer");
  const { connection, activeAccountId } = useConnection();
  const queryClient = useQueryClient();
  const showToast = useUiStore((s) => s.showToast);
  const stickersPanelOpen = useUiStore((s) => s.stickersPanelOpen);
  const setStickersPanelOpen = useUiStore((s) => s.setStickersPanelOpen);
  const setGroupNoteModal = useUiStore((s) => s.setGroupNoteModal);
  const setSendCardModalThreadId = useUiStore((s) => s.setSendCardModalThreadId);
  const setSendLocationModalThreadId = useUiStore((s) => s.setSendLocationModalThreadId);
  const setSendShareModalThreadId = useUiStore((s) => s.setSendShareModalThreadId);

  // Atomic per-thread selectors so typing ONLY re-renders <ChatComposer>.
  const draft = useComposerStore((s) => s.drafts[thread.id] ?? "");
  const quote = useComposerStore((s) => s.quotes[thread.id] ?? null);
  const setDraft = useComposerStore((s) => s.setDraft);
  const clearDraft = useComposerStore((s) => s.clearDraft);
  const setQuote = useComposerStore((s) => s.setQuote);
  const addPendingSend = useComposerStore((s) => s.addPendingSend);
  const bindPendingSendIntent = useComposerStore((s) => s.bindPendingSendIntent);
  const resolvePendingSend = useComposerStore((s) => s.resolvePendingSend);
  const failPendingSend = useComposerStore((s) => s.failPendingSend);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const voiceFileInputRef = useRef<HTMLInputElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingActiveRef = useRef(false);

  const [emojiOpen, setEmojiOpen] = useState(false);
  const [recentCodes, setRecentCodes] = useState<string[]>(["[微笑]", "[捂脸]", "[旺柴]", "[强]", "[玫瑰]", "[庆祝]"]);
  const [stagedFiles, setStagedFiles] = useState<StagedFile[]>([]);
  const [mentions, setMentions] = useState<MentionEntry[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [recording, setRecording] = useState(false);
  const [sending, setSending] = useState(false);

  const isGroup = isGroupThread(thread);

  useEffect(() => {
    return () => {
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  const filteredMembers = useMemo(() => {
    if (!isGroup || mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return groupMembers.filter((m) => (m.displayName || m.username).toLowerCase().includes(q)).slice(0, 12);
  }, [groupMembers, isGroup, mentionQuery]);

  const stageFiles = (files: FileList | File[], forceKind?: StagedFile["kind"]) => {
    const incoming = [...files].slice(0, 9);
    const next: StagedFile[] = incoming.map((file) => {
      const kind = forceKind ?? classifyFile(file);
      return {
        id: crypto.randomUUID(),
        file,
        kind,
        previewUrl: kind === "image" ? URL.createObjectURL(file) : undefined,
      };
    });
    setStagedFiles((prev) => [...prev, ...next].slice(0, 9));
  };

  const removeStagedFile = (id: string) => {
    setStagedFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.id !== id);
    });
  };

  const insertEmoji = (code: string) => {
    const el = textareaRef.current;
    if (el) {
      const start = el.selectionStart ?? draft.length;
      const end = el.selectionEnd ?? draft.length;
      const next = `${draft.slice(0, start)}${code}${draft.slice(end)}`;
      setDraft(thread.id, next);
      requestAnimationFrame(() => {
        el.focus();
        const pos = start + code.length;
        el.setSelectionRange(pos, pos);
      });
    } else {
      setDraft(thread.id, draft + code);
    }
    setRecentCodes((prev) => [code, ...prev.filter((c) => c !== code)].slice(0, 9));
    setEmojiOpen(false);
  };

  const insertMention = (member: NativeGroupMember) => {
    const label = member.displayName || member.username;
    const token = `@${label}\u2005`;
    const replaced = draft.replace(/@[^\s@\u2005]*$/, token);
    setDraft(thread.id, replaced.endsWith(token) ? replaced : `${draft}${token}`);
    setMentions((prev) => (prev.some((m) => m.userId === member.username) ? prev : [...prev, { userId: member.username, label }]));
    setMentionQuery(null);
    textareaRef.current?.focus();
  };

  const scheduleTypingIndicator = (active: boolean) => {
    if (isGroup || !connection || !activeAccountId) return;
    if (active && !typingActiveRef.current) {
      typingActiveRef.current = true;
      void connection.client.setThreadTyping(activeAccountId, thread.id, true).catch(() => {});
    }
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    if (active) {
      typingTimerRef.current = setTimeout(() => {
        typingActiveRef.current = false;
        void connection.client.setThreadTyping(activeAccountId, thread.id, false).catch(() => {});
      }, 4500);
    } else if (typingActiveRef.current) {
      typingActiveRef.current = false;
      void connection.client.setThreadTyping(activeAccountId, thread.id, false).catch(() => {});
    }
  };

  const handleTextChange = (value: string) => {
    setDraft(thread.id, value);
    scheduleTypingIndicator(value.length > 0);
    if (isGroup) {
      const match = value.match(/@([^\s@\u2005]{0,24})$/);
      setMentionQuery(match ? match[1] : null);
    }
  };

  const handleVoiceToggle = async () => {
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      voiceFileInputRef.current?.click();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        for (const track of stream.getTracks()) track.stop();
        const blob = new Blob(recordChunksRef.current, { type: recorder.mimeType || "audio/webm" });
        if (blob.size > 0 && connection && activeAccountId) {
          const file = new File([blob], `voice-${Date.now()}.webm`, { type: blob.type });
          stageFiles([file], "voice");
          showToast("语音已录制，点击发送即可发出");
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      if (!isGroup && connection && activeAccountId) {
        void connection.client.setThreadTyping(activeAccountId, thread.id, true, { mode: "recording" }).catch(() => {});
      }
    } catch {
      // Fallback to picking an audio file when microphone permission is unavailable
      voiceFileInputRef.current?.click();
    }
  };

  const handleSend = async () => {
    if (!connection || !activeAccountId) return;
    const text = draft.trim();
    const filesToSend = stagedFiles.slice();
    if (!text && filesToSend.length === 0) return;
    if (sending && filesToSend.length > 0) return;

    const targetAccountId = activeAccountId;
    const targetThreadId = thread.id;
    const activeQuote = quote;
    const activeMentions = mentions.slice();

    setEmojiOpen(false);
    scheduleTypingIndicator(false);
    clearDraft(targetThreadId);
    setMentions([]);
    setMentionQuery(null);
    setStagedFiles([]);

    // Synchronously insert optimistic bubbles in the SAME frame (<16ms) before any async I/O.
    const mediaPendingItems = filesToSend.map((item) => {
      const localId = crypto.randomUUID();
      const label = item.kind === "image" ? "[图片]" : item.kind === "video" ? "[视频]" : item.kind === "voice" ? "[语音]" : `[文件] ${item.file.name}`;
      const pending = {
        localId,
        threadId: targetThreadId,
        kind: item.kind,
        text: label,
        createdAt: new Date().toISOString(),
        idempotencyKey: `media-${localId}`,
        status: "sending" as const,
        previewUrl: item.previewUrl,
        fileName: item.file.name,
      };
      addPendingSend(pending);
      return { item, pending };
    });

    let textPending: { localId: string; key: string } | null = null;
    if (text) {
      const localId = crypto.randomUUID();
      const key = `text-${localId}`;
      textPending = { localId, key };
      addPendingSend({
        localId,
        threadId: targetThreadId,
        kind: "text",
        text,
        createdAt: new Date().toISOString(),
        idempotencyKey: key,
        status: "sending",
        quote: activeQuote,
      });
    }

    if (threadBadgeCount(thread) > 0) {
      const readCache = createReadStateCacheAdapter(queryClient);
      void threadReadManager.markThreadRead({
        client: connection.client,
        cache: readCache,
        accountId: targetAccountId,
        threadId: targetThreadId,
        thread,
        isThreadStillSeen: () => isThreadCurrentlySeen(targetThreadId),
      });
    }

    if (filesToSend.length > 0) setSending(true);

    try {
      if (mediaPendingItems.length > 0) {
        try {
          const uploaded = await Promise.all(
            mediaPendingItems.map(async ({ item, pending }) => ({
              item,
              pending,
              source: await connection.client.upload(targetAccountId, item.file, item.file.name, item.file.type || "application/octet-stream"),
            })),
          );
          const allMediaBatchable = uploaded.length >= 2 && uploaded.every((u) => u.item.kind === "image" || u.item.kind === "video");
          if (allMediaBatchable) {
            await connection.client.sendMediaBatch(
              targetAccountId,
              {
                threadId: targetThreadId,
                items: uploaded.map((u) => ({ kind: u.item.kind as "image" | "video", sourceId: u.source.id })),
              },
              `batch-${crypto.randomUUID()}`,
            );
          } else {
            for (const u of uploaded) {
              await connection.client.sendMedia(
                targetAccountId,
                {
                  kind: u.item.kind,
                  threadId: targetThreadId,
                  sourceId: u.source.id,
                  standardSourceId: null,
                  thumbnailSourceId: null,
                  playSeconds: null,
                  durationMs: u.item.kind === "voice" ? 3000 : null,
                },
                u.pending.idempotencyKey,
              );
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : "附件发送失败";
          for (const { pending } of mediaPendingItems) {
            failPendingSend(targetThreadId, pending.localId, msg);
          }
          throw err;
        }
      }

      if (text && textPending) {
        const { localId, key } = textPending;
        try {
          const quoteRef = activeQuote
            ? {
                messageId: activeQuote.messageId,
                ...(activeQuote.partialText ? { partial: { text: activeQuote.partialText } } : {}),
              }
            : undefined;
          const usedMentions = isGroup ? activeMentions.filter((m) => text.includes(`@${m.label}\u2005`)) : [];
          const mentionsPayload = usedMentions.length ? { userIds: usedMentions.map((m) => m.userId) } : undefined;

          const intent = await connection.client.sendText(
            targetAccountId,
            targetThreadId,
            text,
            key,
            quoteRef || mentionsPayload ? { quote: quoteRef, mentions: mentionsPayload } : undefined,
          );
          bindPendingSendIntent(targetThreadId, localId, intent);

          // Re-read send intent once if `localMessageId` wasn't on the admission response (matches upstream session.ts).
          let committedMessageId = intent.localMessageId ?? null;
          if (!committedMessageId && intent.id) {
            const latestIntent = await connection.client.send(targetAccountId, intent.id).catch(() => null);
            if (latestIntent) {
              bindPendingSendIntent(targetThreadId, localId, latestIntent);
              committedMessageId = latestIntent.localMessageId ?? null;
            }
          }

          // Seamlessly replace optimistic bubble ONLY after canonical message is in cache (zero vanish, zero duplicate).
          if (committedMessageId) {
            const committed = await connection.client.message(targetAccountId, committedMessageId).catch(() => null);
            if (committed) {
              queryClient.setQueryData<MessagePagesData>(["messages", targetAccountId, targetThreadId], (existing) =>
                upsertMessageInPages(existing, committed),
              );
              resolvePendingSend(targetThreadId, localId);
            }
          }
        } catch (err) {
          failPendingSend(targetThreadId, localId, err instanceof Error ? err.message : "发送失败");
          throw err;
        }
      }

      void queryClient.invalidateQueries({ queryKey: ["messages", targetAccountId, targetThreadId] });
      void queryClient.invalidateQueries({ queryKey: ["threads", targetAccountId] });
    } catch (err) {
      showToast(err instanceof Error ? err.message : "发送失败");
    } finally {
      if (filesToSend.length > 0) setSending(false);
      textareaRef.current?.focus();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSend();
    } else if (e.key === "Escape") {
      setEmojiOpen(false);
      setMentionQuery(null);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...e.clipboardData.files];
    if (files.length > 0) {
      e.preventDefault();
      stageFiles(files);
    }
  };

  const canSend = draft.trim().length > 0 || stagedFiles.length > 0;

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer.files.length) stageFiles(e.dataTransfer.files);
      }}
      className={`relative flex h-[156px] shrink-0 flex-col border-t border-line bg-chat px-4 pt-1 pb-3 transition-colors ${dragOver ? "bg-accent-soft" : ""}`}
    >
      {/* Toolbar */}
      <div className="-ml-1 flex h-[36px] shrink-0 items-center gap-0.5">
        <button
          type="button"
          data-testid="emoji-picker-btn"
          title="系统小黄脸表情（106 个）"
          onClick={() => setEmojiOpen((o) => !o)}
          className={`grid h-8 w-8 place-items-center rounded-[8px] transition-colors ${
            emojiOpen ? "bg-accent-soft text-accent-ink" : "text-ink-2 hover:bg-soft hover:text-ink"
          }`}
        >
          <Smile className="h-[18px] w-[18px]" />
        </button>

        <button
          type="button"
          data-testid="stickers-panel-btn"
          title="自定义表情包与官方表情商店"
          onClick={() => setStickersPanelOpen(!stickersPanelOpen)}
          className={`grid h-8 w-8 place-items-center rounded-[8px] transition-colors ${
            stickersPanelOpen ? "bg-accent-soft text-accent-ink" : "text-ink-2 hover:bg-soft hover:text-ink"
          }`}
        >
          <Sticker className="h-[18px] w-[18px]" />
        </button>

        <button
          type="button"
          data-testid="attach-image-btn"
          title="发送图片或视频"
          onClick={() => imageInputRef.current?.click()}
          className="grid h-8 w-8 place-items-center rounded-[8px] text-ink-2 hover:bg-soft hover:text-ink"
        >
          <ImageIcon className="h-[18px] w-[18px]" />
        </button>

        <button
          type="button"
          data-testid="attach-file-btn"
          title="发送文件"
          onClick={() => fileInputRef.current?.click()}
          className="grid h-8 w-8 place-items-center rounded-[8px] text-ink-2 hover:bg-soft hover:text-ink"
        >
          <Paperclip className="h-[18px] w-[18px]" />
        </button>

        <button
          type="button"
          data-testid="voice-record-btn"
          title={recording ? "停止录音" : "录制语音或选择音频文件"}
          onClick={() => void handleVoiceToggle()}
          className={`grid h-8 w-8 place-items-center rounded-[8px] transition-colors ${
            recording ? "bg-danger/15 text-danger" : "text-ink-2 hover:bg-soft hover:text-ink"
          }`}
        >
          {recording ? <Square className="h-3.5 w-3.5 fill-current" /> : <Mic className="h-[18px] w-[18px]" />}
        </button>

        <div className="mx-1 h-4 w-px bg-line" />

        <button
          type="button"
          data-testid="send-card-btn"
          title="发送个人名片"
          onClick={() => setSendCardModalThreadId(thread.id)}
          className="grid h-8 w-8 place-items-center rounded-[8px] text-ink-2 hover:bg-soft hover:text-ink"
        >
          <UserRound className="h-[17px] w-[17px]" />
        </button>

        <button
          type="button"
          data-testid="send-location-btn"
          title="发送位置"
          onClick={() => setSendLocationModalThreadId(thread.id)}
          className="grid h-8 w-8 place-items-center rounded-[8px] text-ink-2 hover:bg-soft hover:text-ink"
        >
          <MapPin className="h-[17px] w-[17px]" />
        </button>

        <button
          type="button"
          data-testid="send-share-btn"
          title="发送链接分享卡片"
          onClick={() => setSendShareModalThreadId(thread.id)}
          className="grid h-8 w-8 place-items-center rounded-[8px] text-ink-2 hover:bg-soft hover:text-ink"
        >
          <Link2 className="h-[17px] w-[17px]" />
        </button>

        {isGroup && (
          <>
            <button
              type="button"
              data-testid="group-note-btn"
              title="发起群接龙"
              onClick={() => setGroupNoteModal({ threadId: thread.id })}
              className="grid h-8 w-8 place-items-center rounded-[8px] text-ink-2 hover:bg-soft hover:text-ink"
            >
              <ListChecks className="h-[17px] w-[17px]" />
            </button>
            <button
              type="button"
              title="提及群成员 (@)"
              onClick={() => {
                setDraft(thread.id, `${draft}@`);
                setMentionQuery("");
                textareaRef.current?.focus();
              }}
              className="grid h-8 w-8 place-items-center rounded-[8px] text-ink-2 hover:bg-soft hover:text-ink"
            >
              <AtSign className="h-[18px] w-[18px]" />
            </button>
          </>
        )}

        <input
          ref={imageInputRef}
          type="file"
          accept="image/*,video/*"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) stageFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) stageFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={voiceFileInputRef}
          type="file"
          accept="audio/*"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) stageFiles(e.target.files, "voice");
            e.target.value = "";
          }}
        />
      </div>

      {/* Quote chip */}
      {quote && (
        <div data-testid="composer-quote-chip" className="mb-1.5 flex shrink-0 items-center gap-2 rounded-[6px] bg-quote px-2.5 py-1 text-[12px] text-ink-2">
          {quote.partialText && <span className="shrink-0 rounded-[4px] bg-accent-soft px-1 text-[11px] text-accent-ink">部分引用</span>}
          <span className="min-w-0 flex-1 truncate">
            {quote.senderName}: {quote.previewText}
          </span>
          <button
            type="button"
            onClick={() => setQuote(thread.id, null)}
            className="grid h-4 w-4 place-items-center rounded-full text-ink-3 hover:bg-soft hover:text-ink"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Staged file chips */}
      {stagedFiles.length > 0 && (
        <div className="mb-1.5 flex shrink-0 flex-wrap gap-1.5">
          {stagedFiles.map((item) => (
            <div
              key={item.id}
              data-testid="staged-attachment-chip"
              className="flex h-8 items-center gap-2 rounded-[8px] border border-line bg-panel px-2 text-[12px]"
            >
              {item.previewUrl ? (
                <img src={item.previewUrl} alt={item.file.name} className="h-5 w-5 rounded-[3px] object-cover" />
              ) : item.kind === "voice" ? (
                <Mic className="h-4 w-4 text-accent-ink" />
              ) : (
                <FileText className="h-4 w-4 text-ink-2" />
              )}
              <span className="max-w-[140px] truncate text-ink">{item.file.name}</span>
              <span className="tnum text-[11px] text-ink-3">{formatFileSize(item.file.size)}</span>
              <button type="button" onClick={() => removeStagedFile(item.id)} className="text-ink-3 hover:text-ink">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Textarea */}
      <textarea
        ref={textareaRef}
        data-testid="composer-textarea"
        value={draft}
        onFocus={() => {
          if (connection && activeAccountId && threadBadgeCount(thread) > 0) {
            const readCache = createReadStateCacheAdapter(queryClient);
            void threadReadManager.markThreadRead({
              client: connection.client,
              cache: readCache,
              accountId: activeAccountId,
              threadId: thread.id,
              thread,
              isThreadStillSeen: () => isThreadCurrentlySeen(thread.id),
            });
          }
        }}
        onChange={(e) => handleTextChange(e.target.value)}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        placeholder="输入消息，Enter 发送，Shift+Enter 换行"
        className="min-h-0 flex-1 resize-none bg-transparent px-1 py-0.5 text-[14px] leading-[1.5] text-ink placeholder:text-ink-3 select-text focus:outline-none"
      />

      {/* Bottom action bar */}
      <div className="flex shrink-0 items-center justify-between pt-1">
        <span className="text-[11px] text-ink-3">
          {recording ? "正在录音… 再次点击麦克风结束" : dragOver ? "松开以添加附件" : "支持拖拽图片/文件、粘贴截图、语音与 @提及"}
        </span>
        <button
          type="button"
          data-testid="composer-send-btn"
          disabled={!canSend || sending}
          onClick={() => void handleSend()}
          className="flex h-[30px] items-center gap-1.5 rounded-[7px] px-4 text-[13px] font-medium transition-opacity disabled:opacity-45"
          style={canSend ? { background: "var(--pri-btn-bg)", color: "var(--pri-btn-fg)" } : { background: "var(--soft)", color: "var(--ink-3)" }}
        >
          <Send className="h-3.5 w-3.5" /> 发送
        </button>
      </div>

      {/* 106 System Smileys Popover */}
      {emojiOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setEmojiOpen(false)} />
          <div
            data-testid="emoji-picker-popover"
            className="pro-pop pro-shadow-pop absolute bottom-[162px] left-4 z-50 w-[376px] overflow-hidden rounded-[12px] bg-elev"
          >
            <div className="border-b border-line px-3 py-2 text-[12px] font-medium text-ink">微信系统表情（{WECHAT_EMOJIS.length}）</div>
            <div className="max-h-[268px] overflow-y-auto px-2 pb-2">
              <div className="px-1 pt-2 pb-1 text-[11px] text-ink-3">最近使用</div>
              <div className="grid grid-cols-9">
                {recentCodes.map((code) => {
                  const entry = WECHAT_EMOJIS.find((e) => e.code === code);
                  if (!entry) return null;
                  return (
                    <button
                      key={`rec-${code}`}
                      type="button"
                      title={entry.code}
                      onClick={() => insertEmoji(entry.code)}
                      className="h-9 rounded-[8px] text-[22px] leading-9 transition-transform hover:scale-110 hover:bg-soft"
                    >
                      {entry.emoji}
                    </button>
                  );
                })}
              </div>
              <div className="px-1 pt-2 pb-1 text-[11px] text-ink-3">全部小黄脸</div>
              <div className="grid grid-cols-9">
                {WECHAT_EMOJIS.map((item) => (
                  <button
                    key={item.code}
                    type="button"
                    data-testid={`emoji-${item.label}`}
                    title={`${item.label} ${item.code}`}
                    onClick={() => insertEmoji(item.code)}
                    className="h-9 rounded-[8px] text-[22px] leading-9 transition-transform hover:scale-110 hover:bg-soft"
                  >
                    {item.emoji}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Group @Mention Picker */}
      {mentionQuery !== null && filteredMembers.length > 0 && (
        <div className="pro-pop pro-shadow-pop absolute bottom-[162px] left-6 z-50 max-h-[220px] w-[240px] overflow-y-auto rounded-[11px] bg-elev p-1.5">
          <div className="px-2 py-1 text-[11px] text-ink-3">选择要提及的群成员</div>
          {filteredMembers.map((member) => (
            <button
              key={member.username}
              type="button"
              onClick={() => insertMention(member)}
              className="flex h-8 w-full items-center gap-2 rounded-[7px] px-2 text-left text-[13px] hover:bg-soft"
            >
              <span className="truncate text-ink">{member.displayName || member.username}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
});
