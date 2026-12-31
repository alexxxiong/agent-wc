import type { NativeWeChatClient } from "@agent-wechat/shared";

export type ManualSyncClient = Pick<NativeWeChatClient, "syncContacts" | "syncGroups">;

export type ManualAccountSyncOptions = {
  client: ManualSyncClient;
  accountId: string;
  invalidateQueries?: (queryKey: readonly unknown[]) => unknown;
  refreshAccounts?: () => unknown;
};

export type ManualAccountSyncResult = {
  ok: boolean;
  contactsSynced: boolean;
  groupsSynced: boolean;
  message: string;
};

function describeError(reason: unknown): string {
  if (reason instanceof Error && reason.message.trim()) return reason.message.trim();
  if (typeof reason === "string" && reason.trim()) return reason.trim();
  return "请求失败";
}

/**
 * Triggers concurrent contact + group metadata sync on the hub, then refreshes local
 * contacts, groups, threads, and account status caches.
 */
export async function runManualAccountSync(options: ManualAccountSyncOptions): Promise<ManualAccountSyncResult> {
  const { client, accountId, invalidateQueries, refreshAccounts } = options;

  const [contactsRes, groupsRes] = await Promise.allSettled([client.syncContacts(accountId), client.syncGroups(accountId)]);

  const contactsSynced = contactsRes.status === "fulfilled";
  const groupsSynced = groupsRes.status === "fulfilled";

  const refreshTasks: unknown[] = [];
  if (invalidateQueries) {
    refreshTasks.push(invalidateQueries(["contacts", accountId]), invalidateQueries(["groups", accountId]), invalidateQueries(["threads", accountId]));
  }
  if (refreshAccounts) {
    refreshTasks.push(refreshAccounts());
  }
  if (refreshTasks.length > 0) {
    await Promise.allSettled(refreshTasks);
  }

  if (contactsSynced && groupsSynced) {
    return {
      ok: true,
      contactsSynced: true,
      groupsSynced: true,
      message: "通讯录与会话状态同步完成",
    };
  }
  if (contactsSynced || groupsSynced) {
    const failedLabel = contactsSynced ? "群列表" : "通讯录";
    const err = contactsSynced ? describeError((groupsRes as PromiseRejectedResult).reason) : describeError((contactsRes as PromiseRejectedResult).reason);
    return {
      ok: true,
      contactsSynced,
      groupsSynced,
      message: `部分同步完成（${failedLabel}失败：${err}）`,
    };
  }

  const err = describeError((contactsRes as PromiseRejectedResult).reason);
  return {
    ok: false,
    contactsSynced: false,
    groupsSynced: false,
    message: `同步失败：${err}`,
  };
}
