import type { MessageSummary, NativeThread, NativeThreadMessage } from "@agent-wechat/shared";

const EXACT_PREVIEW_MAP: Record<string, string> = {
  photo: "[图片]",
  image: "[图片]",
  video: "[视频]",
  voice: "[语音]",
  "voice message": "[语音]",
  file: "[文件]",
  "file uploading": "[文件上传中]",
  attachment: "[附件]",
  sticker: "[表情]",
  location: "[位置]",
  "location sharing notice": "[位置共享]",
  "shared contact": "[名片]",
  "contact card": "[名片]",
  "channels contact card": "[视频号名片]",
  link: "[链接]",
  "shared link": "[链接]",
  share: "[分享]",
  "shared content": "[分享]",
  call: "[通话]",
  "video call": "[视频通话]",
  "voice call": "[语音通话]",
  transfer: "[转账]",
  "red packet": "[微信红包]",
  "split bill": "[群收款]",
  "mini program": "[小程序]",
  channels: "[视频号]",
  "video channel": "[视频号]",
  "channels live": "[视频号直播]",
  note: "[笔记]",
  "group note": "[群接龙]",
  "group announcement": "[群公告]",
  "chat history": "[聊天记录]",
  "forwarded messages": "[聊天记录]",
  notification: "[通知]",
  article: "[文章]",
  "official account": "[公众号]",
  "official account post": "[文章]",
  music: "[音乐]",
  "message recalled": "撤回了一条消息",
  "system message": "[系统消息]",
  "unsupported message": "[暂不支持的消息]",
  message: "[消息]",
};

const BRACKET_TAG_MAP: Record<string, string> = {
  notification: "[通知]",
  "official account": "[公众号]",
  article: "[文章]",
  photo: "[图片]",
  image: "[图片]",
  video: "[视频]",
  voice: "[语音]",
  "voice message": "[语音]",
  file: "[文件]",
  "file uploading": "[文件上传中]",
  attachment: "[附件]",
  sticker: "[表情]",
  transfer: "[转账]",
  "red packet": "[微信红包]",
  "split bill": "[群收款]",
  "chat history": "[聊天记录]",
  "chat history unavailable": "[聊天记录暂不可用]",
  "nested chat history unavailable": "[嵌套聊天记录暂不可用]",
  "nested chat history omitted: depth limit": "[嵌套聊天记录已省略]",
  "forwarded messages": "[聊天记录]",
  "mini program": "[小程序]",
  channels: "[视频号]",
  "video channel": "[视频号]",
  "channels live": "[视频号直播]",
  location: "[位置]",
  "location sharing notice": "[位置共享]",
  link: "[链接]",
  "shared link": "[链接]",
  share: "[链接]",
  "contact card": "[名片]",
  "shared contact": "[名片]",
  "channels contact card": "[视频号名片]",
  music: "[音乐]",
  "group note": "[群接龙]",
  "group announcement": "[群公告]",
  note: "[笔记]",
  call: "[通话]",
  "video call": "[视频通话]",
  "voice call": "[语音通话]",
  "message recalled": "撤回了一条消息",
  "system message": "[系统消息]",
  "unsupported message": "[暂不支持的消息]",
  media: "[媒体]",
  message: "[消息]",
};

const CHAT_HISTORY_KIND_MAP: Record<string, string> = {
  text: "[消息]",
  image: "[图片]",
  photo: "[图片]",
  video: "[视频]",
  voice: "[语音]",
  audio: "[语音]",
  file: "[文件]",
  sticker: "[表情]",
  location: "[位置]",
  link: "[链接]",
  share: "[链接]",
  chat_history: "[聊天记录]",
  mini_program: "[小程序]",
  contact_card: "[名片]",
  music: "[音乐]",
  channels: "[视频号]",
  channels_live: "[视频号直播]",
  note: "[笔记]",
  transfer: "[转账]",
  red_packet: "[微信红包]",
  unknown: "[消息]",
};

const TRANSFER_STATUS_SUFFIX_MAP: Record<string, string> = {
  pending: "待收款",
  accepted: "已收款",
  received: "已收款",
  refunded: "已退还",
  rejected: "已退还",
  expired: "已过期",
};

const CALL_OUTCOME_LINE_MAP: Record<string, string> = {
  "not connected": "未接通",
  canceled: "已取消",
  "call canceled by other user": "对方已取消",
  declined: "已拒绝",
  "call declined by other user": "对方已拒绝",
  "line busy": "对方忙线中",
  "not answered": "未接听",
  "already answered on another device": "已在其他设备接听",
  "declined on other device": "已在其他设备拒绝",
  "call ended": "通话已结束",
  "user can't accept calls": "对方不支持通话",
};

function formatDuration(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function localizeContactCardKind(cardKind: Extract<MessageSummary, { kind: "contact_card" }>["cardKind"]): string {
  switch (cardKind) {
    case "official_account":
      return "公众号名片";
    case "wecom":
      return "企业微信名片";
    case "customer_support":
      return "客服名片";
    case "photo_account":
      return "视频号名片";
    case "channels":
      return "视频号名片";
    default:
      return "名片";
  }
}

export function localizeTransferStatus(status: Extract<MessageSummary, { kind: "transfer" }>["status"], direction?: string | null): string {
  const outgoing = direction === "outgoing";
  switch (status) {
    case "pending":
    case "pending_delayed":
      return outgoing ? "待对方收款" : "待收款";
    case "accepted":
    case "accepted_delayed":
      return "已收款";
    case "rejected":
      return "已退还";
    case "expired":
      return "已过期";
    default:
      return "微信转账";
  }
}

export function localizeCallOutcome(summary: Extract<MessageSummary, { kind: "call" }>): string {
  if (summary.displayText?.trim()) {
    return localizePreviewText(summary.displayText.trim());
  }
  const duration = summary.durationSeconds && summary.durationSeconds > 0 ? formatDuration(summary.durationSeconds) : null;
  switch (summary.outcome) {
    case "connected":
      return duration ? `通话时长 ${duration}` : "通话已结束";
    case "not_connected":
      return "未接通";
    case "canceled":
      return "已取消";
    case "canceled_by_peer":
      return "对方已取消";
    case "declined":
      return "已拒绝";
    case "declined_by_peer":
      return "对方已拒绝";
    case "busy":
    case "busy_peer":
      return "对方忙线中";
    case "not_answered":
    case "not_answered_by_peer":
      return "未接听";
    case "answered_elsewhere":
      return "已在其他设备接听";
    case "declined_elsewhere":
      return "已在其他设备拒绝";
    case "ended":
      return duration ? `通话已结束 ${duration}` : "通话已结束";
    case "unsupported_by_peer":
      return "对方不支持通话";
    default:
      if (duration) return `通话时长 ${duration}`;
      return summary.media === "video" ? "视频通话" : summary.media === "voice" ? "语音通话" : "通话";
  }
}

function bracket(label: string, detail?: string | null): string {
  const trimmed = detail?.trim();
  return trimmed ? `[${label}] ${trimmed}` : `[${label}]`;
}

/**
 * Formats a structured `MessageSummary` into natural Chinese WeChat preview text.
 */
export function localizeMessageSummary(summary: MessageSummary, direction?: string | null): string {
  switch (summary.kind) {
    case "contact_card":
      return bracket(localizeContactCardKind(summary.cardKind), summary.nickname || summary.username);
    case "call":
      return bracket(summary.media === "video" ? "视频通话" : summary.media === "voice" ? "语音通话" : "通话");
    case "note":
      return bracket("笔记", summary.title || summary.excerpt);
    case "mini_program":
      return bracket("小程序", summary.title || summary.appName);
    case "channels_live":
      return bracket("视频号直播", [summary.hostName, summary.title].filter(Boolean).join("："));
    case "transfer": {
      const detail = [summary.amountText?.trim(), summary.status !== "unknown" ? localizeTransferStatus(summary.status, direction) : summary.memo?.trim()]
        .filter(Boolean)
        .join(" · ");
      return bracket("转账", detail);
    }
    case "red_packet":
      return bracket("微信红包", summary.greeting);
    case "split_bill":
      return bracket("群收款", summary.title);
    case "location_sharing":
      return bracket("位置共享", summary.title);
    case "file_upload":
      return bracket("文件", summary.filename);
    case "group_announcement":
      return bracket("群公告", summary.text);
    case "group_note":
      return bracket("群接龙", summary.title);
    case "official_account_articles": {
      const firstTitle = summary.items[0]?.title?.trim();
      const total = Math.max(summary.items.length, summary.totalCount ?? summary.items.length);
      if (total > 1) {
        return bracket("文章", firstTitle ? `${firstTitle} (+${total - 1})` : `${total} 篇文章`);
      }
      return bracket("文章", firstTitle || summary.accountName);
    }
    case "template_notification":
      return bracket("通知", summary.title || summary.subtitle || summary.accountName);
    case "pat":
      return summary.template || "";
    default:
      return "[消息]";
  }
}

function localizeSingleLine(line: string): string {
  const trimmed = line.trim();
  if (!trimmed) return line;

  const exactHit = EXACT_PREVIEW_MAP[trimmed.toLowerCase()];
  if (exactHit) return exactHit;

  const callOutcomeHit = CALL_OUTCOME_LINE_MAP[trimmed.toLowerCase()];
  if (callOutcomeHit) return callOutcomeHit;

  const durationMatch = trimmed.match(/^Duration\s+(\d{2}:\d{2}(?::\d{2})?)$/i);
  if (durationMatch) return `通话时长 ${durationMatch[1]}`;

  // Normalize leading `[Tag]` (and optional trailing text) case-insensitively.
  let out = line.replace(/^(\s*)\[([^\]]+)\](.*)$/, (full, lead: string, tag: string, rest: string) => {
    const mapped = BRACKET_TAG_MAP[tag.trim().toLowerCase()];
    if (!mapped) return full;
    return `${lead}${mapped}${rest}`;
  });

  // Normalize transfer status suffix after middle dot (`· Pending`, `· Received`, `· Accepted`, `· Refunded`, `· Expired`).
  out = out.replace(/(\s*·\s*)(Pending|Accepted|Received|Refunded|Rejected|Expired)\b/gi, (_m, sep: string, word: string) => {
    const mapped = TRANSFER_STATUS_SUFFIX_MAP[word.toLowerCase()];
    return mapped ? `${sep}${mapped}` : `${sep}${word}`;
  });

  // Normalize inline standalone `[Tag]` tokens that appear after a sender prefix like `Alice: [Photo]`.
  out = out.replace(/:\s*\[([^\]]+)\](?=\s|$)/g, (full, tag: string) => {
    const mapped = BRACKET_TAG_MAP[tag.trim().toLowerCase()];
    return mapped ? `: ${mapped}` : full;
  });

  // Normalize sender-prefixed bare English tokens like `Alice: Photo` or `Alice: Voice message`.
  const senderPrefixRe = new RegExp(
    "^([^:\\n]{1,40}:\\s*)(Photo|Image|Video|Voice message|File|Sticker|Location|" +
      "Shared contact|Shared link|Chat history|Transfer|Red Packet|Mini Program|" +
      "Channels Live|Message recalled|System message)$",
    "i",
  );
  out = out.replace(senderPrefixRe, (full, prefix: string, label: string) => {
    const mapped = EXACT_PREVIEW_MAP[label.toLowerCase()];
    return mapped ? `${prefix}${mapped}` : full;
  });

  return out;
}

/**
 * Normalizes daemon-emitted English message previews, bracket prefixes (`[Notification]`, `[Article]`,
 * `[Transfer] ... · Pending`, `Photo`, etc.) and multiline call/summary fallbacks into natural Chinese.
 */
export function localizePreviewText(raw: string | null | undefined): string {
  if (!raw) return "";
  if (!raw.includes("\n")) {
    return localizeSingleLine(raw);
  }
  return raw
    .split("\n")
    .map((line) => localizeSingleLine(line))
    .join("\n");
}

export function localizeChatHistoryKind(kind: string | null | undefined): string {
  if (!kind) return "[消息]";
  return CHAT_HISTORY_KIND_MAP[kind.toLowerCase()] ?? "[消息]";
}

export function localizeLocalHubState(state: string | null | undefined): string {
  switch (state) {
    case "running":
      return "运行中";
    case "starting":
      return "启动中";
    case "stopped":
      return "已停止";
    case "idle":
      return "空闲";
    case "crashed":
      return "异常退出";
    case "failed":
      return "启动失败";
    case "official_conflict":
      return "与官方微信冲突";
    default:
      return state || "运行中";
  }
}

/**
 * Formats a thread's `lastMessage` into localized single-line Chinese preview text.
 */
export function formatThreadLastMessageText(lastMessage: NativeThreadMessage | null | undefined): string {
  if (!lastMessage) return "";
  if (lastMessage.summary && lastMessage.summary.kind !== "pat") {
    return localizeMessageSummary(lastMessage.summary, lastMessage.direction).replace(/\s+/g, " ").trim();
  }
  return localizePreviewText(lastMessage.text).replace(/\s+/g, " ").trim();
}

export function shouldShowGroupPreviewSender(thread: Pick<NativeThread, "kind" | "id" | "lastMessage">): boolean {
  const msg = thread.lastMessage;
  if (!msg?.senderName) return false;
  if (thread.kind !== "group" && !thread.id.endsWith("@chatroom")) return false;
  if (msg.type === 10000 || msg.type === 10002 || msg.summary?.kind === "pat") return false;
  return true;
}
