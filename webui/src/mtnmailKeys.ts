import { type AccountApiKey, type CreatedApiKey, validateApiKeyName } from "./jmap/apiKeys";
import type { JmapClient } from "./jmap/client";

export type MailboxKey = AccountApiKey & { creator?: "admin" | "mailbox" };
type KeyList = { locked: boolean; keys: MailboxKey[] };

// Use the active webmail identity even when a domain administrator is signed in in another tab.
async function request<T>(client: JmapClient, method: "GET" | "POST" | "DELETE", path = "", description?: string): Promise<T> {
  const response = await fetch(`/v1/me/api-keys${path}`, {
    method,
    credentials: "omit",
    mode: "same-origin",
    redirect: "error",
    cache: "no-store",
    headers: {
      Authorization: client.authorizationHeader(),
      "X-MTNMail-Webmail": "1",
      Accept: "application/json",
      ...(description ? { "Content-Type": "application/json" } : {}),
    },
    body: description ? JSON.stringify({ description }) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const result = await response.json().catch(() => null);
  if (response.status === 401) throw new Error("Sign out and sign back in with your full mailbox address to manage keys.");
  if (!response.ok || !result) throw new Error(result?.error || "MTNMail couldn’t manage your keys. Try again.");
  return result as T;
}

export function listMcpKeys(client: JmapClient): Promise<KeyList> {
  return request(client, "GET");
}

export async function createMcpKey(client: JmapClient, description: string): Promise<CreatedApiKey> {
  const key = await request<CreatedApiKey>(client, "POST", "", validateApiKeyName(description));
  if (!key.id || !key.secret?.startsWith("mtn_")) throw new Error("MTNMail didn’t return a usable MCP key. Refresh Settings to check your keys.");
  return key;
}

export async function revokeMcpKey(client: JmapClient, id: string): Promise<void> {
  const result = await request<{ ok: boolean }>(client, "DELETE", `/${encodeURIComponent(id)}`);
  if (!result.ok) throw new Error("MTNMail couldn’t confirm that the key was revoked. Refresh Settings to check.");
}
