import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

type PushDatabase = ReturnType<typeof createClient<any>>;

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function allowedPushEndpoint(value: unknown) {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const endpoint = new URL(value);
    const host = endpoint.hostname.toLowerCase();
    const allowedHost = host === "fcm.googleapis.com" || host.endsWith(".fcm.googleapis.com") ||
      host.endsWith(".push.services.mozilla.com") || host.endsWith(".push.apple.com") ||
      host.endsWith(".notify.windows.com");
    if (endpoint.protocol !== "https:" || !allowedHost || (endpoint.port && endpoint.port !== "443") || endpoint.username || endpoint.password) return null;
    return endpoint;
  } catch {
    return null;
  }
}

async function hashEndpoint(endpoint: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function getVapidKeys(db: PushDatabase) {
  const { data: existing, error: readError } = await db
    .from("web_push_application_keys")
    .select("public_key,private_key")
    .eq("singleton", true)
    .maybeSingle();
  if (readError) throw readError;
  if (existing) return existing as { public_key: string; private_key: string };

  // The application key pair is generated once, server-side, on first opt-in.
  // Only the public half is ever returned to a signed-in browser.
  const generated = webpush.generateVAPIDKeys();
  const { error: insertError } = await db.from("web_push_application_keys").upsert({
    singleton: true,
    public_key: generated.publicKey,
    private_key: generated.privateKey,
  }, { onConflict: "singleton", ignoreDuplicates: true });
  if (insertError) throw insertError;

  const { data: stored, error: storedError } = await db
    .from("web_push_application_keys")
    .select("public_key,private_key")
    .eq("singleton", true)
    .single();
  if (storedError || !stored) throw storedError || new Error("web_push_keypair_unavailable");
  return stored as { public_key: string; private_key: string };
}

async function authenticatedAccount(db: PushDatabase, userId: string, restaurantId: string) {
  return db.from("accounts")
    .select("auth_user_id")
    .eq("auth_user_id", userId)
    .eq("restaurant_id", restaurantId)
    .eq("is_active", true)
    .maybeSingle();
}

async function dispatchPush(db: PushDatabase, body: Record<string, unknown>) {
  const restaurantId = String(body.restaurant_id || "");
  const eventKey = String(body.event_key || "");
  const title = String(body.title || "").trim();
  const message = String(body.body || "").trim();
  const requestedUsers = Array.isArray(body.auth_user_ids) ? body.auth_user_ids : [];
  const authUserIds = [...new Set(requestedUsers.map(String))];
  const url = typeof body.url === "string" ? body.url : "/";
  const eventId = typeof body.event_id === "string" ? body.event_id.slice(0, 120) : "";

  if (!uuidPattern.test(restaurantId) || !/^[a-z0-9._-]{1,80}$/i.test(eventKey) ||
      !title || title.length > 90 || message.length > 220 || authUserIds.length > 100 ||
      authUserIds.some((id) => !uuidPattern.test(id)) || !url.startsWith("/") || url.startsWith("//") || url.includes("\\")) {
    return reply(400, { error: "push_dispatch_payload_invalid" });
  }
  if (!authUserIds.length) return reply(200, { sent: 0, failed: 0, removed: 0 });

  const { data: accounts, error: accountsError } = await db.from("accounts")
    .select("auth_user_id")
    .eq("restaurant_id", restaurantId)
    .eq("is_active", true)
    .in("auth_user_id", authUserIds);
  if (accountsError) return reply(500, { error: "push_recipient_lookup_failed" });
  const activeIds = (accounts || []).map((row: { auth_user_id: string }) => row.auth_user_id);
  if (!activeIds.length) return reply(200, { sent: 0, failed: 0, removed: 0 });

  const { data: subscriptions, error: subscriptionError } = await db.from("web_push_subscriptions")
    .select("id,auth_user_id,endpoint,endpoint_hash,p256dh,auth_secret")
    .eq("restaurant_id", restaurantId)
    .in("auth_user_id", activeIds)
    .limit(500);
  if (subscriptionError) return reply(500, { error: "push_subscription_lookup_failed" });
  if (!subscriptions?.length) return reply(200, { sent: 0, failed: 0, removed: 0 });

  const keys = await getVapidKeys(db);
  webpush.setVapidDetails("mailto:pos@bnw.cash", keys.public_key, keys.private_key);
  const notificationTag = eventId ? `bnw-${eventId}` : `bnw-${eventKey}-${crypto.randomUUID()}`;
  const payload = JSON.stringify({
    event_key: eventKey,
    title,
    body: message,
    url,
    tag: notificationTag,
  });
  let sent = 0;
  let failed = 0;
  let removed = 0;
  for (let offset = 0; offset < subscriptions.length; offset += 20) {
    const batch = subscriptions.slice(offset, offset + 20);
    await Promise.all(batch.map(async (subscription: Record<string, string>) => {
      try {
        await webpush.sendNotification({
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth_secret },
        }, payload, { TTL: 3600, urgency: "normal" });
        sent += 1;
      } catch (error) {
        const statusCode = Number((error as { statusCode?: number })?.statusCode || 0);
        if (statusCode === 404 || statusCode === 410) {
          const { error: deleteError } = await db.from("web_push_subscriptions").delete().eq("id", subscription.id);
          if (!deleteError) removed += 1;
        } else {
          failed += 1;
          console.warn("web_push_delivery_failed", { statusCode, eventKey });
        }
      }
    }));
  }
  return reply(200, { sent, failed, removed });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return reply(500, { error: "push_service_unavailable" });

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply(400, { error: "invalid_json" }); }
  const action = String(body.action || "");
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") || "";
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  // Server-to-server only. A normal signed-in browser cannot dispatch arbitrary messages.
  if (action === "dispatch") {
    if (token !== serviceKey) return reply(401, { error: "push_dispatch_forbidden" });
    try { return await dispatchPush(db, body); }
    catch (error) {
      console.error("web_push_dispatch_failed", (error as Error)?.message || "unknown_error");
      return reply(500, { error: "push_dispatch_failed" });
    }
  }

  if (!["public_key", "register", "unregister"].includes(action)) return reply(400, { error: "unknown_action" });
  if (!token) return reply(401, { error: "authentication_required" });
  const caller = createClient(url, anonKey, { global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data: { user }, error: userError } = await caller.auth.getUser(token);
  if (userError || !user) return reply(401, { error: "invalid_session" });
  const restaurantId = String(body.restaurant_id || "");
  if (!uuidPattern.test(restaurantId)) return reply(400, { error: "restaurant_id_invalid" });
  const { data: account, error: accountError } = await authenticatedAccount(db, user.id, restaurantId);
  if (accountError) return reply(500, { error: "account_validation_failed" });
  if (!account) return reply(403, { error: "active_restaurant_account_required" });

  if (action === "public_key") {
    try {
      const keys = await getVapidKeys(db);
      return reply(200, { public_key: keys.public_key });
    } catch (error) {
      console.error("web_push_keypair_unavailable", (error as Error)?.message || "unknown_error");
      return reply(500, { error: "push_service_unavailable" });
    }
  }

  const subscription = body.subscription as Record<string, unknown> | undefined;
  const endpoint = allowedPushEndpoint(action === "register" ? subscription?.endpoint : body.endpoint);
  if (!endpoint) return reply(400, { error: "push_endpoint_invalid" });
  const endpointHash = await hashEndpoint(endpoint.href);

  if (action === "unregister") {
    const { error } = await db.from("web_push_subscriptions")
      .delete()
      .eq("restaurant_id", restaurantId)
      .eq("auth_user_id", user.id)
      .eq("endpoint_hash", endpointHash);
    if (error) return reply(500, { error: "push_unsubscribe_failed" });
    return reply(200, { success: true });
  }

  const keys = subscription?.keys as Record<string, unknown> | undefined;
  const p256dh = typeof keys?.p256dh === "string" ? keys.p256dh : "";
  const authSecret = typeof keys?.auth === "string" ? keys.auth : "";
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(p256dh) || !/^[A-Za-z0-9_-]+={0,2}$/.test(authSecret) ||
      p256dh.length > 256 || authSecret.length > 256) return reply(400, { error: "push_subscription_keys_invalid" });
  const { count, error: countError } = await db.from("web_push_subscriptions")
    .select("id", { count: "exact", head: true })
    .eq("restaurant_id", restaurantId)
    .eq("auth_user_id", user.id);
  if (countError) return reply(500, { error: "push_subscription_limit_check_failed" });
  const { data: existingSubscription, error: existingError } = await db.from("web_push_subscriptions")
    .select("id")
    .eq("endpoint_hash", endpointHash)
    .maybeSingle();
  if (existingError) return reply(500, { error: "push_subscription_lookup_failed" });
  if (!existingSubscription && (count || 0) >= 25) return reply(429, { error: "push_device_limit_reached" });
  const userAgent = req.headers.get("user-agent")?.slice(0, 300) || null;
  const { error } = await db.from("web_push_subscriptions").upsert({
    restaurant_id: restaurantId,
    auth_user_id: user.id,
    endpoint_hash: endpointHash,
    endpoint: endpoint.href,
    p256dh,
    auth_secret: authSecret,
    user_agent: userAgent,
    updated_at: new Date().toISOString(),
  }, { onConflict: "endpoint_hash" });
  if (error) return reply(500, { error: "push_subscription_save_failed" });
  return reply(200, { success: true });
});
