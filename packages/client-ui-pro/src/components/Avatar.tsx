import { memo, useEffect, useState } from "react";
import type { NativeThreadAvatarMember } from "@agent-wechat/shared";
import { parseEmojiSegments } from "../lib/emoji.ts";
import { avatarColor, avatarInitials } from "../lib/format.ts";
import { buildAvatarPath, resolveDirectMediaUrl, resolveImageSrc } from "../lib/media-url.ts";
import { useConnection } from "../lib/connection-context.tsx";

export const EmojiText = memo(function EmojiText({ text, className }: { text: string; className?: string }) {
  const segments = parseEmojiSegments(text);
  return (
    <span className={className}>
      {segments.map((seg, i) =>
        seg.kind === "emoji" ? (
          <span key={i} title={seg.code} className="inline-block align-[-2px] mx-[1px] text-[1.15em] leading-none">
            {seg.value}
          </span>
        ) : (
          <span key={i}>{seg.value}</span>
        ),
      )}
    </span>
  );
});

export const ProAvatar = memo(function ProAvatar({
  accountId,
  username,
  name,
  size = 40,
  radius = 6,
  isOwn = false,
  className = "",
}: {
  accountId: string | null;
  username?: string | null;
  name?: string | null;
  size?: number;
  radius?: number;
  isOwn?: boolean;
  className?: string;
}) {
  const { connection } = useConnection();
  const hubPath = accountId && username ? buildAvatarPath(accountId, username) : null;

  const directUrl = connection && hubPath ? resolveDirectMediaUrl(connection.mediaContext, hubPath) : null;
  const [src, setSrc] = useState<string | null>(directUrl);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (directUrl) {
      setSrc(directUrl);
      return;
    }
    if (!connection || !accountId || !hubPath || !username) {
      setSrc(null);
      return;
    }
    let cancelled = false;
    const cacheKey = `avatar:${accountId}:${username}`;
    void resolveImageSrc(connection.mediaContext, cacheKey, hubPath, () => connection.client.avatar(accountId, username)).then((url) => {
      if (!cancelled) setSrc(url);
    });
    return () => {
      cancelled = true;
    };
  }, [accountId, connection, directUrl, hubPath, username]);

  const bg = avatarColor(username || name || "wechat");
  const initials = avatarInitials(name, username ?? undefined);

  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden select-none font-medium text-white ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        backgroundColor: src && !failed ? "var(--av-bg)" : bg,
        fontSize: Math.max(11, Math.round(size * 0.4)),
      }}
    >
      {src && !failed ? (
        <img
          src={src}
          alt={name || username || "avatar"}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        initials
      )}
    </span>
  );
});

export const GroupAvatar = memo(function GroupAvatar({
  accountId,
  groupId,
  name,
  members,
  size = 40,
}: {
  accountId: string | null;
  groupId: string;
  name?: string | null;
  members?: NativeThreadAvatarMember[];
  size?: number;
}) {
  const tiles = (members ?? []).slice(0, 4);
  if (tiles.length < 2) {
    return <ProAvatar accountId={accountId} username={groupId} name={name} size={size} />;
  }
  const tileSize = Math.floor((size - 5) / 2);
  return (
    <span
      className="grid shrink-0 grid-cols-2 gap-[1px] overflow-hidden p-[2px]"
      style={{
        width: size,
        height: size,
        borderRadius: 6,
        backgroundColor: "var(--av-bg)",
      }}
    >
      {tiles.map((member) => (
        <ProAvatar key={member.id} accountId={accountId} username={member.id} name={member.displayName} size={tileSize} radius={2} />
      ))}
    </span>
  );
});
