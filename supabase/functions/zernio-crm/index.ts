import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
const apiBase = "https://api.zernio.com/v2";
const supportedPlatforms = new Set(["facebook", "instagram", "tiktok", "whatsapp"]);

class RequestError extends Error {
  constructor(readonly status: number, readonly code: string, message = code) {
    super(message);
  }
}

function listFrom(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object");
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  if (Array.isArray(record.data)) return listFrom(record.data);
  if (Array.isArray(record.accounts)) return listFrom(record.accounts);
  if (Array.isArray(record.conversations)) return listFrom(record.conversations);
  return typeof record.id === "string" ? [record] : [];
}

function providerErrorCode(value: unknown): string {
  if (!value || typeof value !== "object") return "zernio_request_failed";
  const root = value as Record<string, unknown>;
  const error = root.error && typeof root.error === "object" ? root.error as Record<string, unknown> : root;
  return String(error.code || "zernio_request_failed");
}

function confirmsAccountInboxAccess(value: Record<string, unknown>, accountId: string): boolean {
  const meta = value.meta && typeof value.meta === "object" ? value.meta as Record<string, unknown> : null;
  if (!meta || Number(meta.accountsQueried) < 1 || Number(meta.accountsFailed) !== 0) return false;
  const accountListed = (item: unknown) => {
    if (typeof item === "string") return item === accountId;
    if (!item || typeof item !== "object") return false;
    const record = item as Record<string, unknown>;
    return String(record.accountId || record.id || "") === accountId;
  };
  const failed = Array.isArray(meta.failedAccounts) && meta.failedAccounts.some(accountListed);
  const skipped = Array.isArray(meta.accountsSkipped) && meta.accountsSkipped.some(accountListed);
  return !failed && !skipped;
}

function messagingVerification(platformValue: unknown, health: Record<string, unknown>, readable: boolean, verificationError: string) {
  const platform = normalizePlatform(platformValue);
  const tokenStatus = health.tokenStatus && typeof health.tokenStatus === "object"
    ? health.tokenStatus as Record<string, unknown> : {};
  const inbound = health.inboundActivity && typeof health.inboundActivity === "object"
    ? health.inboundActivity as Record<string, unknown> : {};
  const needsReconnect = tokenStatus.valid === false || Boolean(health.needsReconnect);
  const restriction = health.messagingRestriction ?? null;
  const whatsappBlocked = platform === "whatsapp" && JSON.stringify(health.platformConnection || {}).toLowerCase().includes("blocked");
  const inboundVerified = platform !== "tiktok" || Boolean(inbound.lastMessageAt);
  const ready = readable && !needsReconnect && health.status !== "error" && !restriction && !whatsappBlocked && inboundVerified;
  const permissionStatus = needsReconnect ? "reconnect_required"
    : ready ? "ready"
    : verificationError ? "verification_failed"
    : platform === "tiktok" && !inboundVerified ? "pending"
    : "restricted";
  return {
    ready,
    needsReconnect,
    permissionStatus,
    restriction,
    details: {
      health_status: String(health.status || "unknown"),
      messaging_restriction: restriction,
      whatsapp_send_blocked: whatsappBlocked,
      inbound_activity: inbound,
      issues: Array.isArray(health.issues) ? health.issues.slice(0, 10) : [],
      verification_error: verificationError || null,
    },
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const zernioKey = Deno.env.get("ZERNIO_API_KEY");
  if (!url || !anonKey || !serviceKey || !zernioKey) return reply(500, { error: "social_inbox_unavailable" });

  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return reply(401, { error: "authentication_required" });
  const caller = createClient(url, anonKey, { global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data: { user }, error: userError } = await caller.auth.getUser(token);
  if (userError || !user) return reply(401, { error: "invalid_session" });

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return reply(400, { error: "invalid_request" });
    body = parsed as Record<string, unknown>;
  } catch {
    return reply(400, { error: "invalid_json" });
  }

  const action = String(body.action || "");
  const restaurantId = String(body.restaurant_id || "");
  const locationId = String(body.location_id || "");
  if (!restaurantId || !locationId) return reply(400, { error: "restaurant_and_location_required" });

  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const [{ data: account, error: accountError }, { data: restaurant, error: restaurantError }, { data: location, error: locationError }] = await Promise.all([
    db.from("accounts").select("restaurant_id,location_id,role_ids,is_active").eq("auth_user_id", user.id).eq("restaurant_id", restaurantId).maybeSingle(),
    db.from("restaurants").select("name,needs,status").eq("id", restaurantId).maybeSingle(),
    db.from("locations").select("id,name,is_active").eq("id", locationId).eq("restaurant_id", restaurantId).maybeSingle(),
  ]);
  if (accountError || restaurantError || locationError) return reply(500, { error: "access_check_failed" });
  if (!account?.is_active || !restaurant || restaurant.status !== "active" || !location?.is_active) return reply(403, { error: "restaurant_access_denied" });
  if (!(restaurant.needs || []).includes("crm")) return reply(403, { error: "crm_not_enabled" });

  const roleIds = Array.isArray(account.role_ids) ? account.role_ids.map(String) : [];
  const { data: roles, error: roleError } = roleIds.length
    ? await db.from("roles").select("key").in("id", roleIds)
    : { data: [], error: null };
  if (roleError) return reply(500, { error: "role_check_failed" });
  const roleKeys = new Set((roles || []).map((role) => role.key));
  const isAdmin = roleKeys.has("admin");
  const isSocialManager = roleKeys.has("social_manager");
  if (!isAdmin && !isSocialManager) return reply(403, { error: "crm_role_required" });
  if (!isAdmin && account.location_id !== locationId) return reply(403, { error: "location_access_denied" });

  const providerRequest = async (path: string, method = "GET", data?: unknown, idempotencyKey?: string) => {
    const response = await fetch(`${apiBase}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${zernioKey}`,
        "Content-Type": "application/json",
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const code = providerErrorCode(result);
      console.warn("zernio_crm_provider_error", { status: response.status, code });
      throw new RequestError(502, code, "Zernio no pudo completar la operación.");
    }
    return result as Record<string, unknown>;
  };

  const ensureProfile = async () => {
    const { data: saved, error: readError } = await db.from("crm_zernio_profiles").select("zernio_profile_id").eq("restaurant_id", restaurantId).maybeSingle();
    if (readError) throw new RequestError(500, "profile_lookup_failed");
    if (saved?.zernio_profile_id) return saved.zernio_profile_id as string;
    const externalId = `restaurant-${restaurantId}`;
    const profiles = await providerRequest(`/profiles?externalId=${encodeURIComponent(externalId)}`);
    const existing = listFrom(profiles)[0];
    const profile = existing || await providerRequest("/profiles", "POST", {
      name: String(restaurant.name || "Restaurante"),
      externalId,
    }, crypto.randomUUID());
    const profileId = String(profile.id || "");
    if (!profileId) throw new RequestError(502, "zernio_profile_id_missing");
    const { error: saveError } = await db.from("crm_zernio_profiles").upsert({
      restaurant_id: restaurantId,
      zernio_profile_id: profileId,
    }, { onConflict: "restaurant_id" });
    if (saveError) throw new RequestError(500, "profile_save_failed");
    return profileId;
  };

  const getAttempt = async (connectionId: string) => {
    const { data, error } = await db.from("crm_zernio_connection_attempts")
      .select("id,restaurant_id,location_id,zernio_profile_id,zernio_connection_id,platform,status")
      .eq("restaurant_id", restaurantId).eq("location_id", locationId).eq("zernio_connection_id", connectionId).maybeSingle();
    if (error) throw new RequestError(500, "connection_lookup_failed");
    if (!data) throw new RequestError(404, "connection_not_found");
    return data;
  };

  const refreshAttempt = async (connectionId: string) => {
    const attempt = await getAttempt(connectionId);
    const result = await providerRequest(`/connections/${encodeURIComponent(connectionId)}`);
    const providerStatus = String(result.status || "");
    const knownStatus = ["awaiting_authorization", "awaiting_selection", "connected", "failed", "expired"].includes(providerStatus)
      ? providerStatus : "failed";
    const accountIds = Array.isArray(result.accountIds) ? result.accountIds.map(String).filter(Boolean) : [];
    const { error: attemptError } = await db.from("crm_zernio_connection_attempts").update({
      status: knownStatus,
      error_code: knownStatus === "failed" ? providerErrorCode(result.error) : null,
      updated_at: new Date().toISOString(),
    }).eq("id", attempt.id);
    if (attemptError) throw new RequestError(500, "connection_update_failed");

    const syncedAccounts = [];
    if (knownStatus === "connected") {
      for (const accountId of accountIds) {
        let health: Record<string, unknown> = {};
        let readable = false;
        let verificationError = "";
        try {
          health = await providerRequest(`/accounts/${encodeURIComponent(accountId)}/health-checks`, "POST");
          const inboxCheck = await providerRequest(`/conversations?accountId=${encodeURIComponent(accountId)}&limit=1`);
          if (!confirmsAccountInboxAccess(inboxCheck, accountId)) throw new RequestError(403, "messaging_access_unverified");
          readable = true;
        } catch (error) {
          verificationError = error instanceof RequestError ? error.code : "verification_failed";
        }
        const verification = messagingVerification(health.platform || attempt.platform, health, readable, verificationError);
        const { data: existingAccount, error: existingAccountError } = await db.from("crm_social_accounts")
          .select("restaurant_id,location_id").eq("zernio_account_id", accountId).maybeSingle();
        if (existingAccountError) throw new RequestError(500, "social_account_lookup_failed");
        if (existingAccount && existingAccount.restaurant_id !== restaurantId) {
          throw new RequestError(409, "social_account_already_assigned");
        }
        const { error: accountSaveError } = await db.from("crm_social_accounts").upsert({
          restaurant_id: restaurantId,
          location_id: existingAccount?.location_id || locationId,
          zernio_profile_id: attempt.zernio_profile_id,
          zernio_account_id: accountId,
          platform: normalizePlatform(health.platform || attempt.platform),
          username: String(health.username || ""),
          display_name: health.displayName == null ? null : String(health.displayName),
          account_status: "connected",
          needs_reconnect: verification.needsReconnect,
          messaging_readable: readable,
          messaging_ready: verification.ready,
          permission_status: verification.permissionStatus,
          permission_details: verification.details,
          last_verified_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }, { onConflict: "zernio_account_id" });
        if (accountSaveError) throw new RequestError(500, "social_account_save_failed");
        syncedAccounts.push({ id: accountId, ready: verification.ready, permission_status: verification.permissionStatus });
      }
    }
    return { status: knownStatus, accounts: syncedAccounts };
  };

  try {
    if (action === "start_connection") {
      if (!isAdmin) return reply(403, { error: "restaurant_admin_required" });
      const platform = String(body.platform || "");
      if (!supportedPlatforms.has(platform)) return reply(400, { error: "unsupported_platform" });
      const profileId = await ensureProfile();
      const connectionBody: Record<string, unknown> = { platform, profileId };
      if (platform === "facebook" || platform === "instagram") connectionBody.hostedSelection = true;
      if (platform === "whatsapp") {
        const origin = req.headers.get("Origin");
        const redirectUrl = String(body.redirect_url || "");
        try {
          const parsed = new URL(redirectUrl);
          const localDevelopment = parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname);
          if (!origin || parsed.origin !== origin || (parsed.protocol !== "https:" && !localDevelopment)) throw new Error("invalid_origin");
          connectionBody.signup = "hosted";
          connectionBody.brandName = "Black & White";
          connectionBody.language = "es";
          connectionBody.redirectUrl = parsed.toString();
        } catch {
          return reply(400, { error: "whatsapp_redirect_url_invalid" });
        }
      }
      const connection = await providerRequest("/connections", "POST", connectionBody, crypto.randomUUID());
      const connectionId = String(connection.id || "");
      const authUrl = String(connection.authUrl || "");
      if (!connectionId) throw new RequestError(502, "zernio_connection_response_invalid");
      const status = String(connection.status || "awaiting_authorization");
      const { error: saveError } = await db.from("crm_zernio_connection_attempts").insert({
        restaurant_id: restaurantId,
        location_id: locationId,
        zernio_profile_id: profileId,
        zernio_connection_id: connectionId,
        platform,
        status: ["awaiting_authorization", "awaiting_selection", "connected"].includes(status) ? status : "failed",
        created_by: user.id,
      });
      if (saveError) throw new RequestError(500, "connection_save_failed");
      if (status === "connected") {
        const refreshed = await refreshAttempt(connectionId);
        return reply(200, { connection_id: connectionId, status: refreshed.status, accounts: refreshed.accounts });
      }
      if (!authUrl) throw new RequestError(502, "zernio_connection_response_invalid");
      return reply(200, { connection_id: connectionId, auth_url: authUrl, status });
    }

    if (action === "assign_account") {
      if (!isAdmin) return reply(403, { error: "restaurant_admin_required" });
      const accountId = String(body.account_id || "");
      const targetLocationId = String(body.target_location_id || "");
      if (!accountId || !targetLocationId) return reply(400, { error: "account_and_location_required" });
      const { data: targetLocation, error: targetLocationError } = await db.from("locations").select("id")
        .eq("id", targetLocationId).eq("restaurant_id", restaurantId).eq("is_active", true).maybeSingle();
      if (targetLocationError) throw new RequestError(500, "location_lookup_failed");
      if (!targetLocation) throw new RequestError(404, "location_not_found");
      const { data: mappedAccount, error: mappedAccountError } = await db.from("crm_social_accounts")
        .select("id").eq("restaurant_id", restaurantId).eq("zernio_account_id", accountId).maybeSingle();
      if (mappedAccountError) throw new RequestError(500, "social_account_lookup_failed");
      if (!mappedAccount) throw new RequestError(404, "social_account_not_found");
      const { error: assignError } = await db.from("crm_social_accounts").update({
        location_id: targetLocationId,
        updated_at: new Date().toISOString(),
      }).eq("id", mappedAccount.id);
      if (assignError) throw new RequestError(500, "social_account_assignment_failed");
      return reply(200, { success: true });
    }

    if (action === "refresh_connection") {
      const connectionId = String(body.connection_id || "");
      if (!connectionId) return reply(400, { error: "connection_id_required" });
      return reply(200, await refreshAttempt(connectionId));
    }

    if (action === "sync_location") {
      if (!isAdmin) return reply(403, { error: "restaurant_admin_required" });
      const { data: attempts, error: attemptsError } = await db.from("crm_zernio_connection_attempts")
        .select("zernio_connection_id").eq("restaurant_id", restaurantId).eq("location_id", locationId)
        .in("status", ["awaiting_authorization", "awaiting_selection"]);
      if (attemptsError) throw new RequestError(500, "connection_list_failed");
      for (const attempt of attempts || []) await refreshAttempt(attempt.zernio_connection_id);

      const { data: accounts, error: accountsError } = await db.from("crm_social_accounts")
        .select("zernio_account_id,platform").eq("restaurant_id", restaurantId).eq("location_id", locationId);
      if (accountsError) throw new RequestError(500, "social_account_list_failed");
      for (const accountRow of accounts || []) {
        await refreshAttemptForAccount(accountRow.zernio_account_id, accountRow.platform);
      }
    }

    if (action === "list_channels" || action === "sync_location") {
      const [{ data: channels, error: channelError }, { data: attempts, error: attemptError }] = await Promise.all([
        db.from("crm_social_accounts").select("id,zernio_account_id,platform,username,display_name,account_status,needs_reconnect,messaging_readable,messaging_ready,permission_status,permission_details,last_verified_at")
          .eq("restaurant_id", restaurantId).eq("location_id", locationId).order("platform").order("username"),
        db.from("crm_zernio_connection_attempts").select("zernio_connection_id,platform,status,error_code,created_at")
          .eq("restaurant_id", restaurantId).eq("location_id", locationId).order("created_at", { ascending: false }).limit(10),
      ]);
      if (channelError || attemptError) throw new RequestError(500, "social_status_load_failed");
      return reply(200, { channels: channels || [], attempts: attempts || [] });
    }

    if (action === "list_conversations") {
      const { data: accounts, error: accountListError } = await db.from("crm_social_accounts")
        .select("id,zernio_account_id,platform,username,display_name,account_status,needs_reconnect,messaging_readable,messaging_ready,permission_status,permission_details,last_verified_at")
        .eq("restaurant_id", restaurantId).eq("location_id", locationId)
        .eq("messaging_ready", true).eq("account_status", "connected").eq("needs_reconnect", false);
      if (accountListError) throw new RequestError(500, "social_account_list_failed");
      const conversations: Record<string, unknown>[] = [];
      for (const row of accounts || []) {
        const result = await providerRequest(`/conversations?accountId=${encodeURIComponent(row.zernio_account_id)}&limit=50&include=unreadCount`);
        conversations.push(...listFrom(result));
      }
      conversations.sort((a, b) => new Date(String(b.updatedTime || b.updatedAt || "")).getTime() - new Date(String(a.updatedTime || a.updatedAt || "")).getTime());
      return reply(200, { conversations, channels: accounts || [], connected: (accounts || []).length });
    }

    if (action === "list_messages" || action === "send_message") {
      const conversationId = String(body.conversation_id || "");
      if (!conversationId) return reply(400, { error: "conversation_id_required" });
      const conversation = await providerRequest(`/conversations/${encodeURIComponent(conversationId)}`);
      const accountId = String(conversation.accountId || "");
      const { data: mappedAccount, error: mappedError } = await db.from("crm_social_accounts")
        .select("zernio_account_id,messaging_ready,account_status,needs_reconnect")
        .eq("restaurant_id", restaurantId).eq("location_id", locationId).eq("zernio_account_id", accountId).maybeSingle();
      if (mappedError) throw new RequestError(500, "social_account_lookup_failed");
      if (!mappedAccount || mappedAccount.account_status !== "connected" || mappedAccount.needs_reconnect || !mappedAccount.messaging_ready) {
        throw new RequestError(403, "conversation_access_denied");
      }
      if (action === "list_messages") {
        const result = await providerRequest(`/conversations/${encodeURIComponent(conversationId)}/messages?limit=100`);
        await providerRequest(`/conversations/${encodeURIComponent(conversationId)}/reads`, "POST");
        return reply(200, { messages: listFrom(result) });
      }
      if (!isSocialManager && !isAdmin) return reply(403, { error: "social_manager_role_required" });
      const message = String(body.message || "").trim();
      const idempotencyKey = String(body.idempotency_key || "");
      if (!message || message.length > 4000) return reply(400, { error: "message_length_invalid" });
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
        return reply(400, { error: "idempotency_key_invalid" });
      }
      const sent = await providerRequest("/messages", "POST", { conversationId, message }, idempotencyKey);
      return reply(200, { message_id: String(sent.messageId || ""), conversation_id: conversationId });
    }

    return reply(400, { error: "unknown_action" });
  } catch (error) {
    if (error instanceof RequestError) return reply(error.status, { error: error.code, message: error.message });
    console.error("zernio_crm_unexpected_error", error instanceof Error ? error.message : "unknown_error");
    return reply(500, { error: "social_inbox_operation_failed" });
  }

  async function refreshAttemptForAccount(accountId: string, platform: string) {
    let health: Record<string, unknown> = {};
    let readable = false;
    let verificationError = "";
    try {
      health = await providerRequest(`/accounts/${encodeURIComponent(accountId)}/health-checks`, "POST");
      const inboxCheck = await providerRequest(`/conversations?accountId=${encodeURIComponent(accountId)}&limit=1`);
      if (!confirmsAccountInboxAccess(inboxCheck, accountId)) throw new RequestError(403, "messaging_access_unverified");
      readable = true;
    } catch (error) {
      verificationError = error instanceof RequestError ? error.code : "verification_failed";
    }
    const verification = messagingVerification(health.platform || platform, health, readable, verificationError);
    const { error } = await db.from("crm_social_accounts").update({
      platform: normalizePlatform(health.platform || platform),
      username: String(health.username || ""),
      display_name: health.displayName == null ? null : String(health.displayName),
      account_status: "connected",
      needs_reconnect: verification.needsReconnect,
      messaging_readable: readable,
      messaging_ready: verification.ready,
      permission_status: verification.permissionStatus,
      permission_details: verification.details,
      last_verified_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("restaurant_id", restaurantId).eq("location_id", locationId).eq("zernio_account_id", accountId);
    if (error) throw new RequestError(500, "social_account_update_failed");
  }
});

function normalizePlatform(value: unknown): string {
  const platform = String(value || "").toLowerCase();
  if (platform === "facebook_page") return "facebook";
  if (platform === "instagram_business") return "instagram";
  if (platform === "tiktok_business") return "tiktok";
  if (platform === "whatsapp_business") return "whatsapp";
  if (!supportedPlatforms.has(platform)) throw new RequestError(502, "unsupported_connected_platform");
  return platform;
}
