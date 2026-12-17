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

async function encryptionKey(service: ReturnType<typeof createClient>) {
  const { data: existing, error: lookupError } = await service.from("payment_credential_crypto_config")
    .select("key_material").eq("key_id", 1).maybeSingle();
  if (lookupError) throw new Error("payment_credential_encryption_key_lookup_failed");
  let raw = existing?.key_material;
  if (!raw) {
    const candidate = randomHex(32);
    const { error: insertError } = await service.from("payment_credential_crypto_config")
      .insert({ key_id: 1, key_material: candidate, key_version: 1 });
    if (insertError && insertError.code !== "23505") throw new Error("payment_credential_encryption_key_store_failed");
    const { data: stored, error: storedError } = await service.from("payment_credential_crypto_config")
      .select("key_material").eq("key_id", 1).single();
    if (storedError || !stored) throw new Error("payment_credential_encryption_key_lookup_failed");
    raw = stored.key_material;
  }
  if (!/^[0-9a-f]{64}$/i.test(raw)) throw new Error("payment_credential_encryption_key_invalid");
  const bytes = Uint8Array.from(raw.match(/.{2}/g)!, (byte) => parseInt(byte, 16));
  return crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]);
}

async function encryptSecret(value: string, service: ReturnType<typeof createClient>) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await encryptionKey(service);
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value));
  return { encryptedSecret: bytesToBase64(new Uint8Array(encrypted)), nonce: bytesToBase64(iv) };
}

async function decryptSecret(row: Record<string, unknown>, service: ReturnType<typeof createClient>) {
  const key = await encryptionKey(service);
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
  return { user, account, service, anonKey, token };
}

async function verifyPassword(user: { id: string; email?: string }, anonKey: string, password: unknown) {
  if (typeof password !== "string" || !password || !user.email) return false;
  const verifier = createClient(Deno.env.get("SUPABASE_URL")!, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await verifier.auth.signInWithPassword({ email: user.email, password });
  return !error && data.user?.id === user.id;
}

async function validAccountLocations(reader: ReturnType<typeof createClient>, restaurantId: string, values: unknown) {
  const submitted = Array.isArray(values) ? values : typeof values === "string" ? [values] : [];
  const ids = [...new Set(submitted.map((value) => String(value).trim()).filter(Boolean))];
  if (!ids.length) return { error: "payment_method_location_required" as const };
  if (ids.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) {
    return { error: "payment_method_location_invalid" as const };
  }
  // Filter by restaurant first, then check active state explicitly. This keeps
  // validation errors distinguishable (and avoids conflating query failures
  // with an empty selection).
  const { data, error } = await reader.from("locations").select("id,is_active")
    .eq("restaurant_id", restaurantId).in("id", ids);
  if (error) {
    console.error("culqi_location_validation_failed", { reason: "database_query_failed", requested_count: ids.length, code: error.code });
    return { error: "payment_location_validation_failed" as const };
  }
  const rows = data || [];
  if (rows.length !== ids.length || rows.some((location) => !location.is_active)) {
    console.warn("culqi_location_validation_failed", { reason: "inactive_or_outside_restaurant", requested_count: ids.length, matched_count: rows.length });
    return { error: "payment_method_location_invalid" as const };
  }
  return { ids };
}

async function handleAdmin(req: Request) {
  const session = await authenticateAdmin(req);
  if ("error" in session) return json(session.error === "invalid_session" || session.error === "authentication_required" ? 401 : 403, { error: session.error });
  const { user, account, service, anonKey, token } = session;
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json(400, { error: "invalid_json" }); }
  const action = String(body.action || "");
  const methodKey = String(body.payment_method_key || "");
  const restaurantId = String(account.restaurant_id);
  if (action === "list_observation_events") return handleObservationEvents(service, restaurantId, methodKey);
  if (action === "inspect_charge") return handleInspectCharge(service, restaurantId, methodKey, String(body.charge_id || ""));
  if (!bankKeys.has(methodKey)) return json(400, { error: "payment_method_invalid" });
  const baseQuery = service.from("restaurant_payment_provider_credentials").select("*")
    .eq("restaurant_id", restaurantId).eq("payment_method_key", methodKey).eq("provider_key", "culqi");

  if (action === "status") {
    const { data, error } = await baseQuery.maybeSingle();
    if (error) return json(500, { error: "credential_status_failed" });
    return json(200, {
      configured: Boolean(data),
      environment: data?.environment || null,
      location_id: data?.location_id || null,
      location_ids: data?.location_ids || (data?.location_id ? [data.location_id] : []),
      webhook_ready: Boolean(data?.webhook_username && data?.webhook_password_sha256),
      can_manage: data?.credential_owner_id === user.id,
      last_webhook_at: data?.last_webhook_at || null,
      webhook_url: data ? `${Deno.env.get("SUPABASE_URL")}/functions/v1/culqi-integration/webhook` : null,
      provider: "culqi",
    });
  }

  const { data: existing, error: existingError } = await baseQuery.maybeSingle();
  if (existingError) return json(500, { error: "credential_lookup_failed" });

  if (action === "save_key") {
    const secretKey = String(body.secret_key || "").trim();
    const submittedLocations = Array.isArray(body.location_ids) && body.location_ids.length
      ? body.location_ids
      : body.location_id ? [body.location_id] : body.location_ids;
    // The database grants location reads to authenticated restaurant members,
    // not to service_role. Reuse the verified administrator JWT so RLS applies
    // the normal restaurant scope without widening database privileges.
    const locationReader = createClient(Deno.env.get("SUPABASE_URL")!, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const locationValidation = await validAccountLocations(locationReader, restaurantId, submittedLocations);
    if (!/^sk_(test|live)_[A-Za-z0-9_]+$/.test(secretKey)) return json(400, { error: "culqi_secret_key_format_invalid" });
    if (existing && existing.credential_owner_id !== user.id) return json(403, { error: "credential_owner_required" });
    if (existing && !(await verifyPassword(user, anonKey, body.password))) return json(401, { error: "password_reauthentication_failed" });
    if (!("ids" in locationValidation)) return json(400, { error: locationValidation.error });
    const locationIds = locationValidation.ids;
    const locationId = locationIds[0];

    let validation: Response;
    try {
      validation = await fetch("https://api.culqi.com/v2/charges?limit=1", {
        headers: { Authorization: `Bearer ${secretKey}`, "Cache-Control": "no-cache" },
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      const timedOut = error instanceof DOMException && error.name === "TimeoutError";
      return json(502, { error: timedOut ? "culqi_connection_timeout" : "culqi_connection_unreachable" });
    }
    if (validation.status === 401) return json(400, { error: "culqi_key_rejected" });
    if (!validation.ok) return json(502, { error: "culqi_connection_check_failed", status: validation.status });
    await validation.body?.cancel();

    const encrypted = await encryptSecret(secretKey, service);
    const webhookUsername = `bw${randomHex(8)}`;
    // CulqiPanel limits webhook authentication passwords to 20 characters.
    // Twenty cryptographically random hexadecimal characters remain safe for
    // Basic Auth and fit that limit.
    const webhookPassword = randomHex(10);
    const webhookPasswordHash = await sha256(webhookPassword);
    const { data, error } = await service.from("restaurant_payment_provider_credentials").upsert({
      restaurant_id: restaurantId,
      payment_method_key: methodKey,
      provider_key: "culqi",
      credential_owner_id: user.id,
      location_id: locationId,
      location_ids: locationIds,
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

  if (!existing && action !== "delete") return json(404, { error: "culqi_credential_not_configured" });

  if (action === "set_locations") {
    // Location reads must use the authenticated admin JWT because service_role
    // has intentionally not been granted access to public.locations.
    const locationReader = createClient(Deno.env.get("SUPABASE_URL")!, anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const locationValidation = await validAccountLocations(locationReader, restaurantId, body.location_ids);
    if (!("ids" in locationValidation)) return json(400, { error: locationValidation.error });
    const locationIds = locationValidation.ids;
    const { error } = await service.from("restaurant_payment_provider_credentials").update({
      location_id: locationIds[0], location_ids: locationIds, updated_at: new Date().toISOString(),
    }).eq("id", existing.id);
    if (error) return json(500, { error: "payment_location_update_failed" });
    return json(200, { location_ids: locationIds });
  }

  if (action === "reveal_key") {
    if (existing.credential_owner_id !== user.id) return json(403, { error: "credential_owner_required" });
    if (!(await verifyPassword(user, anonKey, body.password))) return json(401, { error: "password_reauthentication_failed" });
    try { return json(200, { secret_key: await decryptSecret(existing, service) }); }
    catch { return json(500, { error: "credential_decryption_failed" }); }
  }

  if (action === "rotate_webhook_auth") {
    if (existing.credential_owner_id !== user.id) return json(403, { error: "credential_owner_required" });
    if (!(await verifyPassword(user, anonKey, body.password))) return json(401, { error: "password_reauthentication_failed" });
    const webhookUsername = `bw${randomHex(8)}`;
    const webhookPassword = randomHex(10);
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
    if (existing && existing.credential_owner_id !== user.id) return json(403, { error: "credential_owner_required" });
    if (!(await verifyPassword(user, anonKey, body.password))) return json(401, { error: "password_reauthentication_failed" });
    const { error } = await service.rpc("disconnect_culqi_payment_method", {
      p_restaurant_id: restaurantId,
      p_method_key: methodKey,
      p_credential_id: existing?.id ?? null,
    });
    if (error) {
      // Keep deletion recoverable if the atomic RPC is missing or its schema
      // cache is stale. These service-role writes are individually idempotent;
      // retries finish the cleanup without touching historical transactions.
      const { error: credentialError } = await service.from("restaurant_payment_provider_credentials")
        .delete().eq("restaurant_id", restaurantId).eq("payment_method_key", methodKey).eq("provider_key", "culqi");
      if (credentialError) {
        const databaseCode = /^[0-9A-Z]{5}$/.test(String(credentialError.code || "")) ? String(credentialError.code) : "unknown";
        console.error("culqi_credential_disconnect_failed", { stage: "credential_delete", code: databaseCode });
        return json(500, { error: "credential_delete_failed", database_code: databaseCode });
      }

      const { data: restaurant, error: restaurantReadError } = await service.from("restaurants")
        .select("payment_configuration").eq("id", restaurantId).maybeSingle();
      if (restaurantReadError || !restaurant) {
        const databaseCode = /^[0-9A-Z]{5}$/.test(String(restaurantReadError?.code || "")) ? String(restaurantReadError.code) : "unknown";
        console.error("culqi_credential_disconnect_failed", { stage: "restaurant_read", code: databaseCode });
        return json(500, { error: "restaurant_configuration_read_failed", database_code: databaseCode });
      }
      const configuration = restaurant.payment_configuration && typeof restaurant.payment_configuration === "object"
        ? { ...restaurant.payment_configuration as Record<string, unknown> }
        : {};
      const accounts = configuration.bank_accounts && typeof configuration.bank_accounts === "object"
        ? { ...configuration.bank_accounts as Record<string, unknown> } : {};
      const colors = configuration.colors && typeof configuration.colors === "object"
        ? { ...configuration.colors as Record<string, unknown> } : {};
      delete accounts[methodKey];
      delete colors[methodKey];
      configuration.bank_accounts = accounts;
      configuration.colors = colors;
      const { error: configurationError } = await service.from("restaurants")
        .update({ payment_configuration: configuration }).eq("id", restaurantId);
      if (configurationError) {
        const databaseCode = /^[0-9A-Z]{5}$/.test(String(configurationError.code || "")) ? String(configurationError.code) : "unknown";
        console.error("culqi_credential_disconnect_failed", { stage: "restaurant_update", code: databaseCode });
        return json(500, { error: "restaurant_configuration_update_failed", database_code: databaseCode });
      }
      const { error: methodError } = await service.from("restaurant_payment_methods")
        .delete().eq("restaurant_id", restaurantId).eq("method_key", methodKey);
      if (methodError) {
        const databaseCode = /^[0-9A-Z]{5}$/.test(String(methodError.code || "")) ? String(methodError.code) : "unknown";
        console.error("culqi_credential_disconnect_failed", { stage: "method_delete", code: databaseCode });
        return json(500, { error: "payment_method_delete_failed", database_code: databaseCode });
      }
      console.warn("culqi_credential_disconnect_recovered", { rpc_code: error.code || "unknown", method_key: methodKey });
    }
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

function collectIdentifierCandidates(charge: Record<string, unknown>) {
  const terminalCandidates: Array<{ field: string; value: string; kind: string }> = [];
  const productCandidates: Array<{ field: string; value: string; kind: string }> = [];
  const seen = new Set<string>();
  const terminalKey = /terminal|device|pos|reader|serial|machine|equipment|dispositivo|equipo/i;
  const productKey = /product|producto/i;
  const add = (path: string, raw: unknown, kind: string) => {
    if (typeof raw !== "string" && typeof raw !== "number") return;
    const value = String(raw).trim();
    if (!value || value.length > 160 || !/^[A-Za-z0-9._:-]+$/.test(value)) return;
    const key = `${kind}:${path}:${value}`;
    if (seen.has(key)) return;
    seen.add(key);
    (kind === "posible_id_producto" ? productCandidates : terminalCandidates).push({ field: path, value, kind });
  };
  const visit = (value: unknown, path: string, depth: number, inheritedKind = "") => {
    if (depth > 7 || !value || typeof value !== "object") return;
    const entries = Array.isArray(value) ? value.map((item, index) => [String(index), item] as const) : Object.entries(value as Record<string, unknown>);
    for (const [key, child] of entries) {
      const fieldPath = `${path}.${key}`;
      const nextKind = productKey.test(key) || inheritedKind === "posible_id_producto"
        ? "posible_id_producto"
        : terminalKey.test(key) || inheritedKind === "posible_id_terminal" ? "posible_id_terminal" : "";
      if (nextKind) add(fieldPath, child, nextKind);
      // An `id` nested within a terminal/product object is a candidate even if
      // Culqi uses a less familiar key for that object.
      if (key.toLowerCase() === "id" && inheritedKind) add(fieldPath, child, inheritedKind);
      visit(child, fieldPath, depth + 1, nextKind || inheritedKind);
    }
  };
  visit(charge, "charge", 0);
  return {
    terminal_candidates: terminalCandidates,
    product_candidates: productCandidates,
  };
}

async function inspectCharge(service: ReturnType<typeof clients>["service"], restaurantId: string, methodKey: string, chargeId: string, tx: Record<string, unknown>) {
  if (!/^chr_(test|live)_[A-Za-z0-9]+$/.test(chargeId)) return { status: 400, body: { error: "culqi_charge_reference_invalid" } };
  const { data: integration, error: integrationError } = await service.from("restaurant_payment_provider_credentials")
    .select("id,environment,encrypted_secret_key,encryption_nonce,encryption_key_version")
    .eq("restaurant_id", restaurantId).eq("payment_method_key", methodKey).eq("provider_key", "culqi").maybeSingle();
  if (integrationError) return { status: 500, body: { error: "culqi_credential_lookup_failed" } };
  if (!integration) return { status: 409, body: { error: "culqi_integration_not_configured" } };
  if ((integration.environment === "test") !== chargeId.includes("_test_")) return { status: 409, body: { error: "culqi_charge_environment_mismatch" } };

  let secretKey: string;
  try { secretKey = await decryptSecret(integration, service); }
  catch { return { status: 500, body: { error: "credential_decryption_failed" } }; }
  let response: Response;
  try {
    response = await fetch(`https://api.culqi.com/v2/charges/${encodeURIComponent(chargeId)}`, {
      headers: { Authorization: `Bearer ${secretKey}`, "Cache-Control": "no-cache" },
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    return { status: 503, body: { error: timedOut ? "culqi_charge_inspection_timeout" : "culqi_charge_inspection_unreachable" } };
  }
  if (!response.ok) {
    await response.body?.cancel();
    return { status: response.status === 404 ? 404 : 502, body: { error: response.status === 404 ? "culqi_charge_not_available_in_api" : "culqi_charge_inspection_failed", status: response.status } };
  }
  let charge: Record<string, unknown>;
  try { charge = await response.json(); } catch { return { status: 502, body: { error: "culqi_charge_response_invalid" } }; }
  if (charge.id !== chargeId) return { status: 502, body: { error: "culqi_charge_identity_mismatch" } };
  const candidates = collectIdentifierCandidates(charge);
  const amountInCents = Number(charge.amount);
  return {
    status: 200,
    body: {
      charge: {
        id: chargeId,
        occurred_at: unixDate(charge.creation_date, tx.occurred_at),
        amount: Number.isFinite(amountInCents) ? amountInCents / 100 : Number(tx.amount),
        currency_code: typeof charge.currency_code === "string" ? charge.currency_code : null,
        captured: charge.capture === true,
        status: typeof charge.outcome === "object" && charge.outcome !== null
          ? String((charge.outcome as Record<string, unknown>).type || "") || null : null,
      },
      ...candidates,
      documentation_check: {
        public_charge_schema_documents_terminal_id: false,
        culqi_panel_pos_sales_displays_terminal_id: true,
        message: "CulqiPanel muestra un ID de terminal para ventas POS, pero el esquema público del cargo no documenta ese campo. Todo valor encontrado es provisional hasta compararlo con esta venta en CulqiPanel.",
      },
    },
  };
}

async function handleObservationEvents(service: ReturnType<typeof clients>["service"], restaurantId: string, methodKey: string) {
  if (!bankKeys.has(methodKey)) return json(400, { error: "payment_method_invalid" });
  const { data, error } = await service.from("cash_transactions")
    .select("id,amount,payment_method_key,provider_transaction_id,occurred_at,metadata")
    .eq("restaurant_id", restaurantId).eq("payment_method_key", methodKey)
    .eq("provider_key", "culqi").eq("source", "provider").is("location_id", null)
    .order("occurred_at", { ascending: false }).limit(20);
  if (error) return json(500, { error: "culqi_observation_events_lookup_failed" });
  return json(200, { events: (data || []).map((row) => ({
    id: row.id,
    charge_id: row.provider_transaction_id,
    amount: Number(row.amount),
    occurred_at: row.occurred_at,
    currency_code: (row.metadata as Record<string, unknown> | null)?.currency_code || "PEN",
    captured: (row.metadata as Record<string, unknown> | null)?.captured === true,
  })) });
}

async function handleInspectCharge(service: ReturnType<typeof clients>["service"], restaurantId: string, methodKey: string, chargeId: string) {
  if (!bankKeys.has(methodKey)) return json(400, { error: "payment_method_invalid" });
  if (!/^chr_(test|live)_[A-Za-z0-9]+$/.test(chargeId)) return json(400, { error: "culqi_charge_reference_invalid" });
  const { data: tx, error: txError } = await service.from("cash_transactions")
    .select("id,restaurant_id,payment_method_key,provider_key,provider_transaction_id,amount,occurred_at,location_id")
    .eq("restaurant_id", restaurantId).eq("payment_method_key", methodKey)
    .eq("provider_key", "culqi").eq("provider_transaction_id", chargeId).maybeSingle();
  if (txError) return json(500, { error: "culqi_transaction_lookup_failed" });
  if (!tx || tx.location_id !== null) return json(404, { error: "culqi_observation_event_not_found" });
  const result = await inspectCharge(service, restaurantId, methodKey, chargeId, tx);
  return json(result.status, result.body);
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
    .select("id,restaurant_id,payment_method_key,location_id,location_ids,environment,encrypted_secret_key,encryption_nonce,encryption_key_version,webhook_password_sha256")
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
  try { secretKey = await decryptSecret(integration, service); }
  catch { return json(500, { error: "credential_decryption_failed" }); }
  let response: Response;
  try {
    response = await fetch(`https://api.culqi.com/v2/charges/${encodeURIComponent(chargeId)}`, {
      headers: { Authorization: `Bearer ${secretKey}`, "Cache-Control": "no-cache" },
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    console.error("culqi_charge_verification_unreachable", { charge_id: chargeId, timed_out: timedOut });
    return json(503, { error: timedOut ? "culqi_charge_verification_timeout" : "culqi_charge_verification_unreachable" });
  }
  if (!response.ok) {
    await response.body?.cancel();
    return json(response.status === 404 ? 503 : 502, { error: response.status === 404 ? "charge_not_yet_available" : "culqi_charge_verification_failed" });
  }
  let charge: Record<string, unknown>;
  try { charge = await response.json(); } catch { return json(502, { error: "culqi_charge_response_invalid" }); }
  if (charge.id !== chargeId || charge.currency_code !== "PEN" || charge.capture !== true || !Number.isInteger(Number(charge.amount)) || Number(charge.amount) <= 0)
    return json(200, { received: true, ignored: true, reason: "charge_not_captured_or_invalid" });
  const locationIds = Array.isArray(integration.location_ids) && integration.location_ids.length
    ? [...new Set(integration.location_ids.map(String))] : [String(integration.location_id)];
  if (!locationIds.length || locationIds.some((id) => !/^[0-9a-f-]{36}$/i.test(id)))
    return json(500, { error: "culqi_locations_invalid" });
  const { data: activeLocations, error: locationError } = await service.from("locations").select("id")
    .eq("restaurant_id", integration.restaurant_id).eq("is_active", true).in("id", locationIds);
  if (locationError || (activeLocations || []).length !== locationIds.length)
    return json(500, { error: "culqi_location_unavailable" });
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
    .in("location_id", locationIds);
  if (availabilityError) return json(500, { error: "payment_location_lookup_failed" });
  const availableLocationIds = new Set((availability || []).map((row) => String(row.location_id)));
  if (locationIds.some((id) => !availableLocationIds.has(id)))
    return json(200, { received: true, ignored: true, reason: "payment_method_unavailable_at_location" });

  const providerOccurred = unixDate(charge.creation_date, event.creation_date);
  const amount = Number(charge.amount) / 100;
  const { error: insertError } = await service.from("cash_transactions").insert({
    restaurant_id: integration.restaurant_id,
    location_id: null,
    cash_session_id: null,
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
      shared_location_ids: locationIds,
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
    // Surface only a known, non-sensitive internal code. Never include request
    // data, credentials, provider response bodies, or stack traces in the reply.
    const safeCodes = new Set([
      "supabase_environment_missing",
      "payment_credential_encryption_key_lookup_failed",
      "payment_credential_encryption_key_store_failed",
      "payment_credential_encryption_key_invalid",
    ]);
    return json(500, { error: safeCodes.has(message) ? message : "internal_error" });
  }
});
