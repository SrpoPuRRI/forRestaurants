import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store, max-age=0",
  "Pragma": "no-cache",
  "X-Content-Type-Options": "nosniff",
  "Content-Type": "application/json",
};
const json = (status: number, body: unknown, headers: HeadersInit = corsHeaders) =>
  new Response(JSON.stringify(body), { status, headers });
const bankKeys = new Set(["bank_account_1", "bank_account_2", "bank_account_3"]);
const bytesToBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const base64ToBytes = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const hex = (bytes: Uint8Array) => [...bytes].map((part) => part.toString(16).padStart(2, "0")).join("");
const randomHex = (length: number) => {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return hex(bytes);
};
const sha256 = async (value: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
const constantTimeEqual = (left: string, right: string) => {
  const length = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let index = 0; index < length; index++) diff |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  return diff === 0;
};

function clients() {
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) throw new Error("supabase_environment_missing");
  const anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const service = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  return { url, anonKey, anon, service };
}

async function encryptionKey() {
  const raw = Deno.env.get("PAYMENT_CREDENTIALS_MASTER_KEY") || "";
  if (!/^[0-9a-f]{64}$/i.test(raw)) throw new Error("payment_credentials_master_key_not_configured");
  return crypto.subtle.importKey("raw", Uint8Array.from(raw.match(/.{2}/g)!, (byte) => parseInt(byte, 16)), "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function encryptSecret(value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await encryptionKey();
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value));
  return { encryptedSecret: bytesToBase64(new Uint8Array(encrypted)), nonce: bytesToBase64(iv) };
}

async function decryptSecret(row: Record<string, unknown>) {
  const key = await encryptionKey();
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(String(row.encryption_nonce)) },
    key,
    base64ToBytes(String(row.encrypted_secret_key)),
  );
  return new TextDecoder().decode(plaintext);
}

async function authenticateAdmin(req: Request) {
  const { anon, anonKey, service } = clients();
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return { error: "authentication_required" as const };
  const { data: { user }, error: userError } = await anon.auth.getUser(token);
  if (userError || !user) return { error: "invalid_session" as const };
  const { data: account, error: accountError } = await service.from("accounts")
    .select("restaurant_id,is_active,role_ids")
    .eq("auth_user_id", user.id).maybeSingle();
  if (accountError) return { error: "account_lookup_failed" as const };
  if (!account?.is_active || !account.restaurant_id) return { error: "active_restaurant_account_required" as const };
  const roleIds = Array.isArray(account.role_ids) ? account.role_ids : [];
  const { data: roles, error: roleError } = await service.from("roles").select("key").in("id", roleIds);
  if (roleError) return { error: "role_lookup_failed" as const };
  if (!(roles || []).some((role) => role.key === "admin")) return { error: "administrator_required" as const };
  return { user, account, service, anonKey };
}

async function verifyPassword(user: { id: string; email?: string }, anonKey: string, password: unknown) {
  if (typeof password !== "string" || !password || !user.email) return false;
  const verifier = createClient(Deno.env.get("SUPABASE_URL")!, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await verifier.auth.signInWithPassword({ email: user.email, password });
  return !error && data.user?.id === user.id;
}

async function accountLocation(service: ReturnType<typeof createClient>, restaurantId: string, methodKey: string, locationId: string) {
  if (!bankKeys.has(methodKey)) return false;
  const { data: location } = await service.from("locations").select("id")
    .eq("id", locationId).eq("restaurant_id", restaurantId).eq("is_active", true).maybeSingle();
  if (!location) return false;
  const { data: availability } = await service.from("restaurant_payment_method_locations").select("location_id")
    .eq("restaurant_id", restaurantId).eq("method_key", methodKey).eq("location_id", locationId).maybeSingle();
  return Boolean(availability);
}

async function handleAdmin(req: Request) {
  const session = await authenticateAdmin(req);
  if ("error" in session) return json(session.error === "invalid_session" || session.error === "authentication_required" ? 401 : 403, { error: session.error });
  const { user, account, service, anonKey } = session;
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json(400, { error: "invalid_json" }); }
  const action = String(body.action || "");
  const methodKey = String(body.payment_method_key || "");
  if (!bankKeys.has(methodKey)) return json(400, { error: "payment_method_invalid" });
  const restaurantId = String(account.restaurant_id);
  const baseQuery = service.from("restaurant_payment_provider_credentials").select("*")
    .eq("restaurant_id", restaurantId).eq("payment_method_key", methodKey).eq("provider_key", "culqi");

  if (action === "status") {
    const { data, error } = await baseQuery.maybeSingle();
    if (error) return json(500, { error: "credential_status_failed" });
    return json(200, {
      configured: Boolean(data),
      environment: data?.environment || null,
      location_id: data?.location_id || null,
      webhook_ready: Boolean(data?.webhook_username && data?.webhook_password_sha256),
      webhook_url: data ? `${Deno.env.get("SUPABASE_URL")}/functions/v1/culqi-integration/webhook` : null,
      provider: "culqi",
    });
  }

  const { data: existing, error: existingError } = await baseQuery.maybeSingle();
  if (existingError) return json(500, { error: "credential_lookup_failed" });

  if (action === "save_key") {
    const secretKey = String(body.secret_key || "").trim();
    const locationId = String(body.location_id || "");
    if (!/^sk_(test|live)_[A-Za-z0-9_]+$/.test(secretKey)) return json(400, { error: "culqi_secret_key_format_invalid" });
    if (existing && !(await verifyPassword(user, anonKey, body.password))) return json(401, { error: "password_reauthentication_failed" });
    if (!(await accountLocation(service, restaurantId, methodKey, locationId))) return json(400, { error: "payment_method_location_required" });

    const validation = await fetch("https://api.culqi.com/v2/charges?limit=1", {
      headers: { Authorization: `Bearer ${secretKey}`, "Cache-Control": "no-cache" },
    });
    if (validation.status === 401) return json(400, { error: "culqi_key_rejected" });
    if (!validation.ok) return json(502, { error: "culqi_connection_check_failed", status: validation.status });
    await validation.body?.cancel();

    const encrypted = await encryptSecret(secretKey);
    const webhookUsername = `bw${randomHex(8)}`;
    const webhookPassword = randomHex(32);
    const webhookPasswordHash = await sha256(webhookPassword);
    const { data, error } = await service.from("restaurant_payment_provider_credentials").upsert({
      restaurant_id: restaurantId,
      payment_method_key: methodKey,
      provider_key: "culqi",
      location_id: locationId,
      environment: secretKey.startsWith("sk_live_") ? "live" : "test",
      encrypted_secret_key: encrypted.encryptedSecret,
      encryption_nonce: encrypted.nonce,
      encryption_key_version: 1,
      webhook_username: webhookUsername,
      webhook_password_sha256: webhookPasswordHash,
      webhook_created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }, { onConflict: "restaurant_id,payment_method_key,provider_key" }).select("id").single();
    if (error || !data) return json(500, { error: "credential_save_failed" });
    return json(200, {
      configured: true,
      environment: secretKey.startsWith("sk_live_") ? "live" : "test",
      webhook: {
        url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/culqi-integration/webhook`,
        username: webhookUsername,
        password: webhookPassword,
      },
    });
  }

  if (!existing) return json(404, { error: "culqi_credential_not_configured" });

  if (action === "reveal_key") {
    if (!(await verifyPassword(user, anonKey, body.password))) return json(401, { error: "password_reauthentication_failed" });
    try { return json(200, { secret_key: await decryptSecret(existing) }); }
    catch { return json(500, { error: "credential_decryption_failed" }); }
  }

  if (action === "rotate_webhook_auth") {
    if (!(await verifyPassword(user, anonKey, body.password))) return json(401, { error: "password_reauthentication_failed" });
    const webhookUsername = `bw${randomHex(8)}`;
    const webhookPassword = randomHex(32);
    const { error } = await service.from("restaurant_payment_provider_credentials").update({
      webhook_username: webhookUsername,
      webhook_password_sha256: await sha256(webhookPassword),
      webhook_created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }).eq("id", existing.id);
    if (error) return json(500, { error: "webhook_auth_rotation_failed" });
    return json(200, { webhook: {
      url: `${Deno.env.get("SUPABASE_URL")}/functions/v1/culqi-integration/webhook`,
      username: webhookUsername,
      password: webhookPassword,
    } });
  }

  if (action === "delete") {
    if (!(await verifyPassword(user, anonKey, body.password))) return json(401, { error: "password_reauthentication_failed" });
    const { error: disableError } = await service.from("restaurant_payment_methods").update({
      automatic_enabled: false,
      updated_at: new Date().toISOString(),
    }).eq("restaurant_id", restaurantId).eq("method_key", methodKey);
    if (disableError) return json(500, { error: "culqi_method_disable_failed" });
    const { error } = await service.from("restaurant_payment_provider_credentials").delete().eq("id", existing.id);
    if (error) return json(500, { error: "credential_delete_failed" });
    return json(200, { configured: false });
  }
  return json(400, { error: "unknown_action" });
}

function parseBasicAuth(req: Request) {
  const header = req.headers.get("Authorization") || "";
  const match = header.match(/^Basic\s+(.+)$/i);
  if (!match) return null;
  try {
    const decoded = atob(match[1]);
    const separator = decoded.indexOf(":");
    if (separator < 1) return null;
    return { username: decoded.slice(0, separator), password: decoded.slice(separator + 1) };
  } catch { return null; }
}

function eventData(event: Record<string, unknown>) {
  let data = event.data;
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch { return null; }
  }
  return data && typeof data === "object" ? data as Record<string, unknown> : null;
}

function unixDate(value: unknown, fallback: unknown) {
  const timestamp = Number(value ?? fallback);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return new Date().toISOString();
  return new Date(timestamp > 1_000_000_000_000 ? timestamp : timestamp * 1000).toISOString();
}

async function handleWebhook(req: Request) {
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
  const auth = parseBasicAuth(req);
  if (!auth) return json(401, { error: "webhook_authentication_required" }, { "WWW-Authenticate": "Basic realm=\"Black&White Culqi\"", "Content-Type": "application/json" });
  const { service } = clients();
  const { data: integration, error: integrationError } = await service.from("restaurant_payment_provider_credentials")
    .select("id,restaurant_id,payment_method_key,location_id,environment,encrypted_secret_key,encryption_nonce,encryption_key_version,webhook_password_sha256")
    .eq("provider_key", "culqi").eq("webhook_username", auth.username).maybeSingle();
  if (integrationError || !integration || !constantTimeEqual(await sha256(auth.password), integration.webhook_password_sha256))
    return json(401, { error: "webhook_authentication_failed" });

  let event: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > 256 * 1024) return json(413, { error: "webhook_payload_too_large" });
    event = JSON.parse(raw);
  } catch { return json(400, { error: "invalid_webhook_json" }); }
  if (event.type !== "charge.creation.succeeded") return json(200, { received: true, ignored: true });
  const data = eventData(event);
  const chargeId = String(data?.id || "");
  if (!/^chr_(test|live)_[A-Za-z0-9]+$/.test(chargeId)) return json(400, { error: "charge_id_invalid" });
  if ((integration.environment === "test") !== chargeId.includes("_test_")) return json(200, { received: true, ignored: true, reason: "environment_mismatch" });

  let secretKey: string;
  try { secretKey = await decryptSecret(integration); }
  catch { return json(500, { error: "credential_decryption_failed" }); }
  const response = await fetch(`https://api.culqi.com/v2/charges/${encodeURIComponent(chargeId)}`, {
    headers: { Authorization: `Bearer ${secretKey}`, "Cache-Control": "no-cache" },
  });
  if (!response.ok) {
    await response.body?.cancel();
    return json(response.status === 404 ? 503 : 502, { error: response.status === 404 ? "charge_not_yet_available" : "culqi_charge_verification_failed" });
  }
  let charge: Record<string, unknown>;
  try { charge = await response.json(); } catch { return json(502, { error: "culqi_charge_response_invalid" }); }
  if (charge.id !== chargeId || charge.currency_code !== "PEN" || charge.capture !== true || !Number.isInteger(Number(charge.amount)) || Number(charge.amount) <= 0)
    return json(200, { received: true, ignored: true, reason: "charge_not_captured_or_invalid" });

  const { data: accountLocationRow, error: locationError } = await service.from("locations").select("name")
    .eq("id", integration.location_id).eq("restaurant_id", integration.restaurant_id).eq("is_active", true).maybeSingle();
  if (locationError || !accountLocationRow) return json(500, { error: "culqi_location_unavailable" });
  const { data: method, error: methodError } = await service.from("restaurant_payment_methods")
    .select("enabled,automatic_enabled")
    .eq("restaurant_id", integration.restaurant_id)
    .eq("method_key", integration.payment_method_key).maybeSingle();
  if (methodError) return json(500, { error: "payment_method_lookup_failed" });
  if (!method?.enabled || !method.automatic_enabled) return json(200, { received: true, ignored: true, reason: "automatic_method_disabled" });
  const { data: availability, error: availabilityError } = await service.from("restaurant_payment_method_locations")
    .select("location_id")
    .eq("restaurant_id", integration.restaurant_id)
    .eq("method_key", integration.payment_method_key)
    .eq("location_id", integration.location_id).maybeSingle();
  if (availabilityError) return json(500, { error: "payment_location_lookup_failed" });
  if (!availability) return json(200, { received: true, ignored: true, reason: "payment_method_unavailable_at_location" });
  const { data: openSession, error: sessionError } = await service.from("cash_sessions").select("id")
    .eq("restaurant_id", integration.restaurant_id).eq("location_id", integration.location_id).eq("state", "open")
    .order("opened_at", { ascending: false }).limit(1).maybeSingle();
  if (sessionError) return json(500, { error: "cash_session_lookup_failed" });

  const providerOccurred = unixDate(charge.creation_date, event.creation_date);
  const amount = Number(charge.amount) / 100;
  const { error: insertError } = await service.from("cash_transactions").insert({
    restaurant_id: integration.restaurant_id,
    location_id: integration.location_id,
    cash_session_id: openSession?.id || null,
    paid_order_id: null,
    created_by: null,
    operator_name_snapshot: "Culqi",
    transaction_type: "provider",
    direction: "in",
    amount: amount.toFixed(2),
    payment_method_key: integration.payment_method_key,
    payment_mode: "automatic",
    source: "provider",
    source_key: `culqi:${integration.payment_method_key}:${chargeId}`,
    provider_key: "culqi",
    provider_transaction_id: chargeId,
    occurred_at: providerOccurred,
    metadata: {
      provider: "culqi",
      event_id: typeof event.id === "string" ? event.id : null,
      event_type: "charge.creation.succeeded",
      environment: integration.environment,
      currency_code: "PEN",
      captured: true,
    },
  });
  if (insertError && insertError.code !== "23505") return json(500, { error: "cash_transaction_insert_failed" });
  await service.from("restaurant_payment_provider_credentials").update({ last_webhook_at: new Date().toISOString() }).eq("id", integration.id);
  return json(200, { received: true, duplicate: insertError?.code === "23505" });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const url = new URL(req.url);
  if (url.pathname.endsWith("/webhook")) return handleWebhook(req);
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
  try { return await handleAdmin(req); }
  catch (error) {
    const message = error instanceof Error ? error.message : "internal_error";
    console.error("culqi_integration_failed", message);
    return json(500, { error: message === "payment_credentials_master_key_not_configured" ? message : "internal_error" });
  }
});
