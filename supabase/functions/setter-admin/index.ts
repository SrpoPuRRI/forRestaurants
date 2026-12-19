import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json" };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: cors });
const normalize = (s: string) => s.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const LOGO_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/svg+xml"]);
const MAX_LOGO_BYTES = 5 * 1024 * 1024;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return reply(401, { error: "authentication_required" });
  const caller = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data: { user }, error: authError } = await caller.auth.getUser(token);
  if (authError || !user) return reply(401, { error: "invalid_session" });
  const db = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    // The Edge Function also creates a caller client with the operator JWT.
    // Pin this client's Authorization header so Storage always uses service_role.
    global: { headers: { Authorization: `Bearer ${serviceKey}` } },
  });
  const authBaseEmail = Deno.env.get("AUTH_EMAIL_BASE")?.toLowerCase();
  const authEmailDomain = authBaseEmail?.includes("@") ? authBaseEmail.split("@")[1] : undefined;
  const archiveInactiveUsername = async (username: string) => {
    const { data: previous, error } = await db.from("accounts").select("auth_user_id")
      .eq("username", username).eq("is_active", false);
    if (error) return error.message;
    if (!authEmailDomain) return previous?.length ? "server_auth_email_not_configured" : null;
    for (const account of previous || []) {
      const { error: authError } = await db.auth.admin.updateUserById(account.auth_user_id, {
        email: `inactive-${account.auth_user_id}@${authEmailDomain}`, email_confirm: true, ban_duration: "876000h",
      });
      if (authError) return authError.message;
    }
    return null;
  };
  const { data: operator, error: operatorError } = await caller.from("platform_operators").select("auth_user_id").eq("auth_user_id", user.id).maybeSingle();
  if (operatorError) {
    console.error("platform_operator_lookup_failed", operatorError.message);
    return reply(500, { error: "platform_operator_lookup_failed" });
  }
  if (!operator) {
    console.warn("platform_operator_not_authorized", user.id);
    return reply(403, { error: "platform_operator_required" });
  }
  let body: Record<string, unknown>;
  let logo: File | null = null;
  let photo: File | null = null;
  try {
    if (req.headers.get("content-type")?.includes("multipart/form-data")) {
      const form = await req.formData();
      body = Object.fromEntries([...form.entries()].filter((entry): entry is [string, string] => typeof entry[1] === "string"));
      const candidate = form.get("logo");
      if (candidate instanceof File && candidate.size > 0) logo = candidate;
      const photoCandidate = form.get("photo");
      if (photoCandidate instanceof File && photoCandidate.size > 0) photo = photoCandidate;
    } else {
      body = await req.json();
    }
  } catch { return reply(400, { error: "invalid_request_body" }); }
  const action = String(body.action ?? "");
  const restaurantId = String(body.restaurant_id ?? "");
  if (action === "data_months") {
    if (!/^[0-9a-f-]{36}$/i.test(restaurantId)) return reply(400, { error: "invalid_restaurant_id" });
    const { data, error } = await db.rpc("setter_data_months", { p_restaurant_id: restaurantId });
    if (error) return reply(400, { error: `data_months_read_failed: ${error.message}` });
    return reply(200, { months: data || [], timezone: "America/Lima" });
  }
  if (action === "data_month") {
    if (!/^[0-9a-f-]{36}$/i.test(restaurantId)) return reply(400, { error: "invalid_restaurant_id" });
    const month = String(body.month ?? "");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return reply(400, { error: "invalid_month" });
    const [year, monthNumber] = month.split("-").map(Number);
    const start = new Date(`${month}-01T00:00:00-05:00`).toISOString();
    const end = new Date(Date.UTC(year, monthNumber, 1, 5)).toISOString();
    const monthRows = async (table: string, column: string) => {
      const rows: unknown[] = [];
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await db.from(table).select("*").eq("restaurant_id", restaurantId)
          .gte(column, start).lt(column, end).order(column, { ascending: true }).range(offset, offset + 999);
        if (error) throw new Error(`${table}_read_failed: ${error.message}`);
        rows.push(...(data || []));
        if (!data || data.length < 1000) break;
      }
      return rows;
    };
    const fetchByIds = async (table: string, column: string, ids: string[]) => {
      const rows: unknown[] = [];
      for (let index = 0; index < ids.length; index += 100) {
        const { data, error } = await db.from(table).select("*").eq("restaurant_id", restaurantId).in(column, ids.slice(index, index + 100));
        if (error) throw new Error(`${table}_read_failed: ${error.message}`);
        rows.push(...(data || []));
      }
      return rows;
    };
    try {
      const [orders, cashTransactions, cashSessionsOpened, cashSessionsClosed, attendanceOccurred, attendanceRecorded, history, correctionsByDate, createdOpenOrders, closedOpenOrders, kitchen, kitchenEvents, salon, salonLinks, printRuns, printJobs] = await Promise.all([
        monthRows("orders", "paid_at"), monthRows("cash_transactions", "occurred_at"), monthRows("cash_sessions", "opened_at"), monthRows("cash_sessions", "closed_at"), monthRows("attendance_records", "occurred_at"), monthRows("attendance_records", "recorded_at"), monthRows("restaurant_data_audit_events", "occurred_at"), monthRows("order_correction_events", "corrected_at"),
        monthRows("open_orders", "created_at"), monthRows("open_orders", "closed_at"), monthRows("kitchen_queue_entries", "queued_at"),
        monthRows("kitchen_queue_events", "happened_at"), monthRows("salon_service_entries", "queued_at"), monthRows("salon_open_order_links", "created_at"),
        monthRows("printing_flow_runs", "created_at"), monthRows("printing_jobs", "created_at"),
      ]);
      const openOrders = [...new Map([...createdOpenOrders, ...closedOpenOrders].map((row: any) => [row.id, row])).values()];
      const orderIds = (orders as any[]).map((row) => row.id);
      const items = await fetchByIds("order_items", "order_id", orderIds);
      const itemIds = (items as any[]).map((row) => row.id);
      const [addons, correctionsForOrders] = await Promise.all([
        fetchByIds("order_item_addons", "order_item_id", itemIds),
        fetchByIds("order_correction_events", "order_id", orderIds),
      ]);
      const attendance = [...new Map([...attendanceOccurred, ...attendanceRecorded].map((row: any) => [row.id, row])).values()];
      const cashSessions = [...new Map([...cashSessionsOpened, ...cashSessionsClosed].map((row: any) => [row.id, row])).values()];
      const corrections = [...new Map([...correctionsByDate, ...correctionsForOrders].map((row: any) => [row.id, row])).values()];
      return reply(200, { month, timezone: "America/Lima", sheets: {
        paid_orders: orders, cash_transactions: cashTransactions, cash_sessions: cashSessions, order_items: items, order_item_addons: addons, corrections,
        attendance, account_and_location_history: history, open_orders: openOrders,
        kitchen, kitchen_events: kitchenEvents, salon, salon_links: salonLinks,
        printing_runs: printRuns, printing_jobs: printJobs,
      }});
    } catch (error) {
      return reply(400, { error: error instanceof Error ? error.message : "data_month_export_read_failed" });
    }
  }
  if (action === "purge_data_month") {
    if (!/^[0-9a-f-]{36}$/i.test(restaurantId)) return reply(400, { error: "invalid_restaurant_id" });
    const month = String(body.month ?? "");
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return reply(400, { error: "invalid_month" });
    const monthStart = `${month}-01`;
    const { data, error } = await db.rpc("setter_purge_data_month_with_cash_transactions", { p_restaurant_id: restaurantId, p_month_start: monthStart });
    if (error) return reply(400, { error: `data_month_delete_failed: ${error.message}` });
    return reply(200, { success: true, result: data });
  }
  if (action === "printing_devices") {
    if (!/^[0-9a-f-]{36}$/i.test(restaurantId)) return reply(400, { error: "invalid_restaurant_id" });
    const { data: rows, error: devicesError } = await db.from("printing_devices")
      .select("id,hardware_key,model,display_name,serial_number,network_name,ip_address,tcp_port,connection_type,last_seen_at,operation_mode,created_at")
      .eq("restaurant_id", restaurantId).order("created_at", { ascending: true });
    if (devicesError) return reply(400, { error: `printing_devices_read_failed: ${devicesError.message}` });
    const ids = (rows || []).map((device) => device.id);
    const { data: takenJobs, error: jobsError } = ids.length
      ? await db.from("printing_jobs").select("device_id").eq("restaurant_id", restaurantId).in("device_id", ids).eq("status", "taken")
      : { data: [], error: null };
    if (jobsError) return reply(400, { error: `printing_activity_read_failed: ${jobsError.message}` });
    const takenIds = new Set((takenJobs || []).map((job) => job.device_id));
    const now = Date.now();
    const devices = (rows || []).map((device) => {
      const lastSeen = device.last_seen_at ? Date.parse(device.last_seen_at) : Number.NaN;
      const timeoutMs = takenIds.has(device.id) ? 7_000 : 15_000;
      return {
        ...device,
        is_active: Number.isFinite(lastSeen) && now - lastSeen <= timeoutMs,
        heartbeat_timeout_seconds: timeoutMs / 1000,
      };
    });
    return reply(200, { devices });
  }
  if (action === "delete_printing_device") {
    if (!/^[0-9a-f-]{36}$/i.test(restaurantId) || !/^[0-9a-f-]{36}$/i.test(String(body.device_id ?? "")))
      return reply(400, { error: "invalid_printing_device_request" });
    const { data, error } = await db.rpc("setter_delete_inactive_printing_device", {
      p_restaurant_id: restaurantId,
      p_device_id: String(body.device_id),
    });
    if (error) return reply(400, { error: `printing_device_delete_failed: ${error.message}` });
    if (!data?.deleted && data?.device?.is_active) return reply(409, { error: "printing_device_active", device: data.device });
    if (!data?.deleted) return reply(404, { error: "printing_device_not_found" });
    return reply(200, { success: true, deleted: true });
  }
  if (action === "logo_urls") {
    const ids = [...new Set(Array.isArray(body.restaurant_ids) ? body.restaurant_ids.map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id)) : [])];
    if (!ids.length) return reply(200, { logos: {} });
    const { data: rows, error } = await db.from("restaurants").select("id,logo_path").in("id", ids);
    if (error) return reply(400, { error: error.message });
    const paths = (rows || []).map((row) => row.logo_path).filter((path): path is string => typeof path === "string" && ids.some((id) => path.startsWith(`${id}/`)));
    if (!paths.length) return reply(200, { logos: {} });
    const { data: signed, error: signError } = await db.storage.from("restaurant-assets").createSignedUrls(paths, 3600);
    if (signError) return reply(400, { error: signError.message });
    const byPath = new Map((signed || []).map((item) => [item.path, item.signedUrl]));
    return reply(200, { logos: Object.fromEntries((rows || []).map((row) => [row.id, byPath.get(row.logo_path) || ""])) });
  }
  if (action === "account_photo_urls") {
    const ids = [...new Set(Array.isArray(body.restaurant_ids) ? body.restaurant_ids.map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id)) : [])];
    if (!ids.length) return reply(200, { avatars: {} });
    const { data: rows, error } = await db.from("accounts").select("auth_user_id,restaurant_id,avatar_path").in("restaurant_id", ids).not("avatar_path", "is", null);
    if (error) return reply(400, { error: `account_photo_read_failed: ${error.message}` });
    const validRows = (rows || []).filter((row) => row.avatar_path?.startsWith(`${row.restaurant_id}/accounts/${row.auth_user_id}/`));
    const paths = validRows.map((row) => row.avatar_path as string);
    if (!paths.length) return reply(200, { avatars: {} });
    const { data: signed, error: signError } = await db.storage.from("restaurant-assets").createSignedUrls(paths, 3600);
    if (signError) return reply(400, { error: `account_photo_sign_failed: ${signError.message}` });
    const byPath = new Map((signed || []).map((item) => [item.path, item.signedUrl]));
    return reply(200, { avatars: Object.fromEntries(validRows.map((row) => [row.auth_user_id, byPath.get(row.avatar_path!) || ""])) });
  }
  if (action === "password_change_audits") {
    const ids = [...new Set(Array.isArray(body.restaurant_ids) ? body.restaurant_ids.map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id)) : [])];
    if (!ids.length) return reply(200, { events: [] });
    const { data, error } = await db.from("account_password_change_events").select("id,restaurant_id,auth_user_id,username_snapshot,display_name_snapshot,changed_at,reviewed_at").in("restaurant_id", ids).order("changed_at", { ascending: false }).order("id", { ascending: false });
    if (error) return reply(400, { error: `password_change_audits_read_failed: ${error.message}` });
    const latestByAccount = new Map<string, any>();
    for (const event of data || []) if (event.auth_user_id && !latestByAccount.has(event.auth_user_id)) latestByAccount.set(event.auth_user_id, event);
    return reply(200, { events: [...latestByAccount.values()] });
  }
  if (action === "review_password_change") {
    const eventId = String(body.event_id ?? "");
    if (!/^[1-9][0-9]*$/.test(eventId) || !/^[0-9a-f-]{36}$/i.test(restaurantId)) return reply(400, { error: "invalid_password_audit_request" });
    const { data, error } = await db.from("account_password_change_events").update({ reviewed_at: new Date().toISOString(), reviewed_by: user.id }).eq("id", eventId).eq("restaurant_id", restaurantId).is("reviewed_at", null).select("id").maybeSingle();
    if (error) return reply(400, { error: `password_change_audit_update_failed: ${error.message}` });
    if (!data) return reply(404, { error: "password_change_audit_not_found_or_already_reviewed" });
    return reply(200, { success: true });
  }
  if (action === "account_lifecycle_audits") {
    const ids = [...new Set(Array.isArray(body.restaurant_ids) ? body.restaurant_ids.map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id)) : [])];
    if (!ids.length) return reply(200, { events: [] });
    const { data, error } = await db.from("account_lifecycle_events")
      .select("id,restaurant_id,auth_user_id,username_snapshot,display_name_snapshot,event_type,occurred_at")
      .in("restaurant_id", ids)
      .is("reviewed_at", null)
      .is("dismissed_by_password_change_at", null)
      .order("occurred_at", { ascending: false })
      .order("id", { ascending: false });
    if (error) return reply(400, { error: `account_lifecycle_audits_read_failed: ${error.message}` });
    return reply(200, { events: data || [] });
  }
  if (action === "review_account_lifecycle") {
    const eventId = String(body.event_id ?? "");
    if (!/^[1-9][0-9]*$/.test(eventId) || !/^[0-9a-f-]{36}$/i.test(restaurantId)) return reply(400, { error: "invalid_account_lifecycle_audit_request" });
    const { data, error } = await db.from("account_lifecycle_events")
      .update({ reviewed_at: new Date().toISOString(), reviewed_by: user.id })
      .eq("id", eventId)
      .eq("restaurant_id", restaurantId)
      .is("reviewed_at", null)
      .is("dismissed_by_password_change_at", null)
      .select("id")
      .maybeSingle();
    if (error) return reply(400, { error: `account_lifecycle_audit_update_failed: ${error.message}` });
    if (!data) return reply(404, { error: "account_lifecycle_audit_not_found_or_already_resolved" });
    return reply(200, { success: true });
  }
  if (action === "update_account_photo") {
    const accountId = String(body.auth_user_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(restaurantId) || !/^[0-9a-f-]{36}$/i.test(accountId)) return reply(400, { error: "invalid_account_photo_request" });
    if (!photo || !["image/png", "image/jpeg", "image/webp"].includes(photo.type) || photo.size > MAX_LOGO_BYTES) return reply(400, { error: "account_photo_must_be_png_jpeg_or_webp_under_5mb" });
    const { data: account, error: accountError } = await db.from("accounts").select("avatar_path").eq("auth_user_id", accountId).eq("restaurant_id", restaurantId).eq("is_active", true).maybeSingle();
    if (accountError || !account) return reply(404, { error: accountError?.message || "account_not_found" });
    const photoPath = `${restaurantId}/accounts/${accountId}/${crypto.randomUUID()}`;
    const { error: uploadError } = await db.storage.from("restaurant-assets").upload(photoPath, photo, { contentType: photo.type, cacheControl: "3600", upsert: false });
    if (uploadError) return reply(400, { error: `account_photo_upload_failed: ${uploadError.message}` });
    const { error: updateError } = await db.from("accounts").update({ avatar_path: photoPath }).eq("auth_user_id", accountId).eq("restaurant_id", restaurantId);
    if (updateError) {
      await db.storage.from("restaurant-assets").remove([photoPath]);
      return reply(400, { error: `account_photo_save_failed: ${updateError.message}` });
    }
    if (account.avatar_path?.startsWith(`${restaurantId}/accounts/${accountId}/`)) await db.storage.from("restaurant-assets").remove([account.avatar_path]);
    return reply(200, { success: true });
  }
  if (action === "delete_account_photo") {
    const accountId = String(body.auth_user_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(restaurantId) || !/^[0-9a-f-]{36}$/i.test(accountId)) return reply(400, { error: "invalid_account_photo_request" });
    const { data: account, error: accountError } = await db.from("accounts").select("avatar_path").eq("auth_user_id", accountId).eq("restaurant_id", restaurantId).maybeSingle();
    if (accountError || !account) return reply(404, { error: accountError?.message || "account_not_found" });
    const path = account.avatar_path;
    if (!path) return reply(200, { success: true, removed: false });
    if (!path.startsWith(`${restaurantId}/accounts/${accountId}/`)) return reply(400, { error: "account_photo_path_invalid" });
    const { error: clearError } = await db.from("accounts").update({ avatar_path: null }).eq("auth_user_id", accountId).eq("restaurant_id", restaurantId);
    if (clearError) return reply(400, { error: `account_photo_clear_failed: ${clearError.message}` });
    const { error: removeError } = await db.storage.from("restaurant-assets").remove([path]);
    if (removeError) console.error("account_photo_storage_cleanup_failed", { restaurantId, accountId, message: removeError.message });
    return reply(200, { success: true, removed: true, storage_cleaned: !removeError });
  }
  if (action === "update_restaurant") {
    const name = String(body.name ?? "").trim();
    const removeLogo = body.remove_logo === "true";
    if (!restaurantId || !name)
      return reply(400, { error: "invalid_restaurant_details" });
    if (logo && (!LOGO_MIME_TYPES.has(logo.type) || logo.size > MAX_LOGO_BYTES)) return reply(400, { error: "logo_must_be_png_jpeg_webp_or_svg_under_5mb" });
    if (logo && removeLogo) return reply(400, { error: "choose_logo_or_remove_logo" });
    const { data: current, error: readError } = await db.from("restaurants").select("id,logo_path").eq("id", restaurantId).maybeSingle();
    if (readError || !current) return reply(404, { error: readError?.message || "restaurant_not_found" });
    let logoPath: string | null | undefined;
    if (logo) {
      logoPath = `${restaurantId}/logo/${crypto.randomUUID()}`;
      const { error: uploadError } = await db.storage.from("restaurant-assets").upload(logoPath, logo, { contentType: logo.type, cacheControl: "3600", upsert: false });
      if (uploadError) {
        console.error("setter_restaurant_logo_upload_failed", { restaurantId, code: uploadError.name, message: uploadError.message });
        return reply(400, { error: `logo_storage_upload_failed: ${uploadError.message}` });
      }
    } else if (removeLogo) {
      logoPath = null;
    }
    const update: Record<string, unknown> = { name, updated_at: new Date().toISOString() };
    if (logoPath !== undefined) update.logo_path = logoPath;
    const { error: updateError } = await db.from("restaurants").update(update).eq("id", restaurantId);
    if (updateError) {
      if (logoPath) await db.storage.from("restaurant-assets").remove([logoPath]);
      console.error("setter_restaurant_update_failed", { restaurantId, code: updateError.code, message: updateError.message });
      return reply(400, { error: `restaurant_update_failed: ${updateError.message}` });
    }
    if (current.logo_path && current.logo_path !== logoPath && (logo || removeLogo)) await db.storage.from("restaurant-assets").remove([current.logo_path]);
    return reply(200, { success: true, logo_path: logoPath === undefined ? current.logo_path : logoPath });
  }
  if (action === "set_status") {
    if (!restaurantId || !["active", "deactivated"].includes(String(body.status))) return reply(400, { error: "invalid_status_request" });
    const { error } = await db.from("restaurants").update({ status: body.status, updated_at: new Date().toISOString() }).eq("id", restaurantId);
    return error ? reply(400, { error: error.message }) : reply(200, { success: true });
  }
  if (action === "create_account") {
    const username = normalize(String(body.username ?? ""));
    const displayName = String(body.display_name ?? "").trim();
    const password = String(body.password ?? "");
    const roleName = String(body.role_name ?? "");
    if (!restaurantId || !/^[a-z0-9._-]{1,49}$/.test(username) || !displayName || password.length < 6) return reply(400, { error: "valid_restaurant_username_name_and_password_required_min_6" });
    const { data: usernameMatch, error: usernameLookupError } = await db.from("accounts").select("auth_user_id").eq("username", username).eq("is_active", true).maybeSingle();
    if (usernameLookupError) return reply(500, { error: "username_lookup_failed" });
    if (usernameMatch) return reply(409, { error: "username_taken" });
    const archiveError = await archiveInactiveUsername(username);
    if (archiveError) return reply(500, { error: "inactive_username_archive_failed", detail: archiveError });
    const { data: restaurant } = await db.from("restaurants").select("id,status,available_role_ids").eq("id", restaurantId).maybeSingle();
    if (!restaurant || restaurant.status !== "active") return reply(400, { error: "restaurant_not_active" });
    const { data: role } = await db.from("roles").select("id,name,key").eq("name", roleName).maybeSingle();
    if (!role || !(restaurant.available_role_ids || []).includes(role.id)) return reply(400, { error: "role_not_enabled_for_restaurant" });
    const schedules = Array.isArray(body.schedules) ? body.schedules as Array<{weekday:number;starts_at:string;ends_at:string}> : [];
    const { data: location } = body.location_id ? await db.from("locations").select("id").eq("id", body.location_id).eq("restaurant_id", restaurantId).maybeSingle() : { data: null };
    if (role.key !== "admin" && (!body.location_id || !location || !schedules.length || schedules.some(s => !Number.isInteger(Number(s.weekday)) || Number(s.weekday)<0 || Number(s.weekday)>6 || !s.starts_at || !s.ends_at || s.starts_at>=s.ends_at)))
      return reply(400, { error: "employee_requires_valid_work_schedule" });
    if (role.key !== "admin") {
      const byDay = new Map<number, typeof schedules>();
      for (const schedule of schedules) byDay.set(Number(schedule.weekday), [...(byDay.get(Number(schedule.weekday)) || []), schedule]);
      for (const day of byDay.values()) {
        day.sort((a, b) => a.starts_at.localeCompare(b.starts_at));
        for (let index = 1; index < day.length; index++) if (day[index].starts_at < day[index - 1].ends_at)
          return reply(400, { error: "employee_work_schedules_overlap" });
      }
    }
    if (body.location_id && !location) return reply(400, { error: "location_not_in_restaurant" });
    const baseEmail = Deno.env.get("AUTH_EMAIL_BASE")?.toLowerCase();
    if (!baseEmail || !baseEmail.includes("@")) return reply(500, { error: "server_auth_email_not_configured" });
    const [local, domain] = baseEmail.split("@");
    const scheduleIds: string[] = [];
    for (const schedule of schedules) {
      const block = { weekday: Number(schedule.weekday), starts_at: schedule.starts_at, ends_at: schedule.ends_at };
      const { data: existing } = await db.from("account_schedules").select("id").eq("restaurant_id", restaurantId).match(block).maybeSingle();
      if (existing?.id) { scheduleIds.push(existing.id); continue; }
      const { data: inserted, error: scheduleError } = await db.from("account_schedules").insert({ restaurant_id: restaurantId, ...block }).select("id").single();
      if (scheduleError || !inserted?.id) return reply(400, { error: scheduleError?.message ?? "schedule_insert_failed" });
      scheduleIds.push(inserted.id);
    }
    const { data: created, error: createError } = await db.auth.admin.createUser({ email: `${local}+k-${username}@${domain}`, password, email_confirm: true, user_metadata: { account_type: "restaurant", username } });
    if (createError || !created.user) return reply(409, { error: createError?.message ?? "auth_user_creation_failed" });
    const { error: insertError } = await db.from("accounts").insert({ auth_user_id: created.user.id, restaurant_id: restaurantId, role_ids: [role.id], schedule_ids: scheduleIds, username, display_name: displayName, location_id: location?.id ?? null });
    if (insertError) { await db.auth.admin.deleteUser(created.user.id); return insertError.code === "23505" ? reply(409, { error: "username_taken" }) : reply(400, { error: insertError.message }); }
    return reply(201, { auth_user_id: created.user.id, username, role: role.name });
  }
  if (action === "delete_account") {
    const accountId = String(body.auth_user_id ?? "");
    const { data: target } = await db.from("accounts").select("auth_user_id,role_ids,is_active").eq("auth_user_id", accountId).eq("restaurant_id", restaurantId).maybeSingle();
    if (!target) return reply(404,{error:"account_not_found"});
    const { data: adminRole } = await db.from("roles").select("id").eq("key", "admin").maybeSingle();
    if (adminRole && (target.role_ids || []).includes(adminRole.id)) {
      const { data: admins } = await db.from("accounts").select("auth_user_id,role_ids").eq("restaurant_id",restaurantId).eq("is_active",true);
      if ((admins || []).filter((account) => account.auth_user_id !== accountId && (account.role_ids || []).includes(adminRole.id)).length < 1)
        return reply(400,{error:"restaurant_must_keep_one_active_admin"});
    }
    const { data: authTarget, error: authLookupError } = await db.auth.admin.getUserById(accountId);
    if (authLookupError || !authTarget.user?.email) return reply(500, { error: "auth_account_lookup_failed" });
    if (!authEmailDomain) return reply(500, { error: "server_auth_email_not_configured" });
    const { error: banError } = await db.auth.admin.updateUserById(accountId, { email: `inactive-${accountId}@${authEmailDomain}`, email_confirm: true, ban_duration: "876000h" });
    if (banError) return reply(400, { error: banError.message });
    const { error } = await db.from("accounts").update({ is_active: false }).eq("auth_user_id", accountId).eq("restaurant_id", restaurantId);
    if (error) { await db.auth.admin.updateUserById(accountId, { email: authTarget.user.email, email_confirm: true, ban_duration: "none" }); return reply(400, { error: error.message }); }
    return reply(200, { success: true });
  }
  return reply(400, { error: "unknown_action" });
});
