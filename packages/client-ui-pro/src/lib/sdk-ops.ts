import type { NativeWeChatClient } from "@agent-wechat/shared";

/**
 * Operational SDK helpers for recovery, cancellation, retries, single-entity lookups,
 * media streaming and cursor acknowledgements.
 */
export async function inspectAndRecoverSend(client: NativeWeChatClient, accountId: string, sendId: string, idempotencyKey?: string) {
  try {
    return await client.send(accountId, sendId);
  } catch {
    if (idempotencyKey) return await client.sendByKey(accountId, idempotencyKey);
    throw new Error("Unable to inspect send");
  }
}

export async function cancelPendingSend(client: NativeWeChatClient, accountId: string, sendId: string) {
  return await client.cancelSend(accountId, sendId);
}

export async function inspectForwardOperation(client: NativeWeChatClient, accountId: string, idempotencyKey: string) {
  return await client.forwardByKey(accountId, idempotencyKey);
}

export async function cancelDownloadBundle(client: NativeWeChatClient, accountId: string, downloadId: string) {
  return await client.cancelMessageDownload(accountId, downloadId);
}

export async function inspectAndRetryMediaJob(client: NativeWeChatClient, accountId: string, jobId: string, reuseCompletedUpload = false) {
  const current = await client.job(accountId, jobId);
  if (current.state === "failed") {
    return await client.retryJob(accountId, jobId, { reuseCompletedUpload });
  }
  return current;
}

export async function cancelMediaJob(client: NativeWeChatClient, accountId: string, jobId: string) {
  return await client.cancelJob(accountId, jobId);
}

export async function fetchMediaAssetAndStream(client: NativeWeChatClient, accountId: string, assetId: string) {
  const meta = await client.mediaAsset(accountId, assetId);
  const stream = await client.mediaContentStream(accountId, assetId);
  return { meta, stream };
}

export async function prefetchMediaAssetsBatch(client: NativeWeChatClient, accountId: string, messageIds: string[]) {
  if (!messageIds.length) return { items: [] };
  return await client.mediaAssetsBatch(accountId, messageIds.slice(0, 40));
}

export async function refreshEntityAvatar(client: NativeWeChatClient, accountId: string, username: string) {
  return await client.refreshAvatar(accountId, username);
}

export async function loadMessageCardAvatar(client: NativeWeChatClient, accountId: string, messageId: string) {
  return await client.messageCardAvatar(accountId, messageId);
}

export async function loadSingleThreadAndMessage(client: NativeWeChatClient, accountId: string, threadId: string, messageId?: string) {
  const thread = await client.thread(accountId, threadId);
  const message = messageId ? await client.message(accountId, messageId) : null;
  return { thread, message };
}

export async function cancelAccountOperation(client: NativeWeChatClient, accountId: string, operationId: string) {
  return await client.cancelOperation(accountId, operationId);
}

export async function acknowledgeEventsCursor(client: NativeWeChatClient, accountId: string, cursor: string) {
  return await client.ack(accountId, "client-ui-pro", cursor);
}
