import { useUiStore } from "../store/ui-store.ts";

/**
 * Bi-directional hash router aligning all 24 canonical UI routes from `interfaces/ui/routes.txt`.
 */
export function buildCurrentRouteHash(serverId: string, accountId: string | null): string {
  const s = useUiStore.getState();
  const srv = encodeURIComponent(serverId || "local");
  if (!accountId) return `#/${srv}/accounts`;
  const acc = encodeURIComponent(accountId);

  if (s.newChatModalOpen) return `#/${srv}/${acc}/new-chat`;
  if (s.activeNav === "contacts") {
    if (s.contactsSubTab === "labels") return `#/${srv}/${acc}/contacts/labels`;
    if (s.contactsSubTab === "requests") return `#/${srv}/${acc}/contacts/requests`;
    return `#/${srv}/${acc}/contacts`;
  }
  if (s.activeNav === "favorites") {
    if (s.favoritesSubView.kind === "new") return `#/${srv}/${acc}/favorites/new`;
    if (s.favoritesSubView.kind === "detail") return `#/${srv}/${acc}/favorites/${s.favoritesSubView.favoriteId}`;
    return `#/${srv}/${acc}/favorites`;
  }
  if (s.activeNav === "moments") {
    if (s.momentsSubView.kind === "notices") return `#/${srv}/${acc}/moments/notices`;
    if (s.momentsSubView.kind === "album") return `#/${srv}/${acc}/moments/album/${encodeURIComponent(s.momentsSubView.username)}`;
    if (s.momentsSubView.kind === "post") return `#/${srv}/${acc}/moments/${encodeURIComponent(s.momentsSubView.postId)}`;
    return `#/${srv}/${acc}/moments`;
  }
  if (s.activeNav === "official") {
    if (s.selectedOfficialAccountId) return `#/${srv}/${acc}/official-accounts/${encodeURIComponent(s.selectedOfficialAccountId)}`;
    return `#/${srv}/${acc}/official-accounts`;
  }
  if (s.activeNav === "me") return `#/${srv}/${acc}/me`;
  if (s.activeNav === "settings") return `#/${srv}/${acc}/settings`;
  if (s.showMinimized) return `#/${srv}/${acc}/minimized`;

  if (s.activeThreadId) {
    const tid = encodeURIComponent(s.activeThreadId);
    if (s.lightbox?.items[s.lightbox.index]?.messageId) {
      return `#/${srv}/${acc}/chats/${tid}/media/${encodeURIComponent(s.lightbox.items[s.lightbox.index].messageId!)}`;
    }
    if (s.highlightMessageId) {
      return `#/${srv}/${acc}/chats/${tid}/message/${encodeURIComponent(s.highlightMessageId)}`;
    }
    if (s.infoDrawerOpen) return `#/${srv}/${acc}/chats/${tid}/info`;
    return `#/${srv}/${acc}/chats/${tid}`;
  }

  return `#/${srv}/${acc}/chats`;
}
