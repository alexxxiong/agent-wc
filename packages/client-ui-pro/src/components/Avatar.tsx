import { memo, useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { NativeApiError, type NativeThreadAvatarMember } from "@agent-wechat/shared";
import { avatarKey, avatarRefreshManager, ownAvatarKey, scheduleOwnAvatarRetry } from "../lib/avatar-runtime.ts";
import { parseEmojiSegments } from "../lib/emoji.ts";
import { avatarColor, avatarInitials } from "../lib/format.ts";
import { buildAvatarPath, buildOwnAvatarPath, resolveDirectMediaUrl, resolveImageSrc } from "../lib/media-url.ts";
import { useConnection } from "../lib/connection-context.tsx";

const NOOP_SUBSCRIBE = () => () => {};
const ZERO_REV = () => 0;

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
  roomId,
  name,
  size = 40,
  radius = 6,
  isOwn = false,
  className = "",
}: {
  accountId: string | null;
  username?: string | null;
  roomId?: string | null;
  name?: string | null;
  size?: number;
  radius?: number;
  isOwn?: boolean;
  className?: string;
}) {
  const { connection, activeAccount } = useConnection();
  const effectiveUsername = username || (isOwn && accountId === activeAccount?.id ? activeAccount?.username : null) || null;

  const subKey = accountId ? (isOwn ? ownAvatarKey(accountId) : effectiveUsername ? avatarKey(accountId, effectiveUsername) : null) : null;
  const subscribe = useCallback((listener: () => void) => (subKey ? avatarRefreshManager.subscribe(subKey, listener) : NOOP_SUBSCRIBE()), [subKey]);
  const rev = useSyncExternalStore(subscribe, subKey ? () => avatarRefreshManager.getRevision(subKey) : ZERO_REV);

  const hubPath = accountId ? (isOwn ? buildOwnAvatarPath(accountId) : effectiveUsername ? buildAvatarPath(accountId, effectiveUsername) : null) : null;
  const directUrl = connection && hubPath ? resolveDirectMediaUrl(connection.mediaContext, hubPath, rev) : null;

  const [src, setSrc] = useState<string | null>(directUrl);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (directUrl) {
      setSrc(directUrl);
      return;
    }
    if (!connection || !accountId || !hubPath) {
      setSrc(null);
      return;
    }
    if (!isOwn && !effectiveUsername) {
      setSrc(null);
      return;
    }
    let cancelled = false;
    let lastError: unknown = null;
    const cacheKey = isOwn ? `own-avatar:${accountId}` : `avatar:${accountId}:${effectiveUsername}`;
    const fetcher = isOwn ? () => connection.client.ownAvatar(accountId) : () => connection.client.avatar(accountId, effectiveUsername!);
    void resolveImageSrc(connection.mediaContext, cacheKey, hubPath, fetcher, {
      rev,
      onError: (err) => {
        lastError = err;
      },
    }).then((url) => {
      if (cancelled) return;
      if (url) {
        setSrc(url);
        return;
      }
      setSrc(null);
      if (isOwn) {
        // Retry transient startup lock/5xx errors on `/profile/avatar`, but never spin on `own_avatar_not_set`.
        const permanentMissing = lastError instanceof NativeApiError && lastError.code === "own_avatar_not_set";
        if (!permanentMissing) {
          scheduleOwnAvatarRetry(accountId);
        }
        return;
      }
      // On fresh/standalone native profiles, GET /avatars/{id} returns 404 media_not_cached
      // until POST /avatars/{id}/refresh downloads and caches the contact's real avatar.
      if (effectiveUsername) {
        void avatarRefreshManager.requestRefresh(connection.client, accountId, effectiveUsername, roomId ?? undefined);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [accountId, connection, directUrl, effectiveUsername, hubPath, isOwn, rev, roomId]);

  const handleImgError = useCallback(() => {
    setFailed(true);
    if (!connection || !accountId) return;
    if (isOwn) {
      scheduleOwnAvatarRetry(accountId);
      return;
    }
    if (effectiveUsername) {
      void avatarRefreshManager.requestRefresh(connection.client, accountId, effectiveUsername, roomId ?? undefined);
    }
  }, [accountId, connection, effectiveUsername, isOwn, roomId]);

  const bg = avatarColor(effectiveUsername || name || "wechat");
  const initials = avatarInitials(name, effectiveUsername ?? undefined);

  return (
    <span
      data-testid={effectiveUsername ? `avatar-${effectiveUsername}` : isOwn ? "avatar-own" : undefined}
      data-avatar-own={isOwn ? "true" : undefined}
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
          alt={name || effectiveUsername || "avatar"}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
          onError={handleImgError}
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
        <ProAvatar key={member.id} accountId={accountId} username={member.id} roomId={groupId} name={member.displayName} size={tileSize} radius={2} />
      ))}
    </span>
  );
});
