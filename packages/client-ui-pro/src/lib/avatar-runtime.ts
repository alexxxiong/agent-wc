import { AvatarRefreshManager, avatarKey, ownAvatarKey } from "./avatar-manager.ts";
import { clearMediaCacheEntry } from "./media-url.ts";

export { avatarKey, ownAvatarKey };

export const avatarRefreshManager = new AvatarRefreshManager({
  onRefreshed: (accountId, username) => {
    clearMediaCacheEntry(`avatar:${accountId}:${username}`);
  },
});

export function clearAvatarRuntimeCache(): void {
  avatarRefreshManager.clear();
}

export function bumpOwnAvatarCache(accountId: string): void {
  clearMediaCacheEntry(`own-avatar:${accountId}`);
  avatarRefreshManager.bumpOwnAvatar(accountId);
}

export function scheduleOwnAvatarRetry(accountId: string): boolean {
  return avatarRefreshManager.scheduleOwnRetry(accountId, () => {
    clearMediaCacheEntry(`own-avatar:${accountId}`);
  });
}
