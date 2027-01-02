import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-bnw-session-token, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: cors });
const normalize = (value: string) =>
  value.trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const validUsername = (value: string) => /^[a-z0-9._-]{1,49}$/.test(value);
const allowedPasswordSymbols = new Set(Array.from("!@#$%&*_-+."));
const validAccountPassword = (value: string) => value.length >= 6 && value.length <= 20 &&
  Array.from(value).every((character) => /^[A-Za-z0-9]$/.test(character) || allowedPasswordSymbols.has(character));
type ShiftAssignment = { location_hour_id: string; work_start_minute: number; work_minutes: number };

const sameStringSet = (left: unknown, right: unknown) => {
  const normalize = (value: unknown) => Array.isArray(value) ? [...new Set(value.map(String))].sort() : [];
  return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
};
const normalizeShiftAssignments = (value: unknown) => (Array.isArray(value) ? value : [])
  .map((item: any) => ({
    location_hour_id: String(item?.location_hour_id || ""),
    work_start_minute: Number(item?.work_start_minute),
    work_minutes: Number(item?.work_minutes),
  }))
  .sort((a, b) => a.location_hour_id.localeCompare(b.location_hour_id));
const sameShiftAssignments = (left: unknown, right: unknown) =>
  JSON.stringify(normalizeShiftAssignments(left)) === JSON.stringify(normalizeShiftAssignments(right));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const baseEmail = Deno.env.get("AUTH_EMAIL_BASE")?.toLowerCase();
  if (!baseEmail || !baseEmail.includes("@")) return reply(500, { error: "server_auth_email_not_configured" });

  const authorizationToken = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
  const token = authorizationToken || req.headers.get("x-bnw-session-token")?.trim();
  if (!token) return reply(401, { error: "authentication_required" });
  const caller = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data: { user }, error: userError } = await caller.auth.getUser(token);
  if (userError || !user) return reply(401, { error: "invalid_session" });
  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${serviceKey}` } },
  });

  const archiveInactiveUsername = async (username: string) => {
    const { data: previous, error } = await admin.from("accounts").select("auth_user_id")
      .eq("username", username).eq("is_active", false);
    if (error) return error.message;
    const domain = baseEmail.split("@")[1];
    for (const account of previous || []) {
      const { error: authError } = await admin.auth.admin.updateUserById(account.auth_user_id, {
        email: `inactive-${account.auth_user_id}@${domain}`,
        email_confirm: true,
        ban_duration: "876000h",
      });
      if (authError) return authError.message;
    }
    return null;
  };

  const { data: actor, error: actorError } = await admin.from("accounts")
    .select("auth_user_id,restaurant_id,role_ids,location_id,is_active")
    .eq("auth_user_id", user.id).maybeSingle();
  if (actorError) {
    console.error("staff_admin_actor_lookup_failed", actorError.message);
    return reply(500, { error: "admin_account_lookup_failed" });
  }
  if (!actor) return reply(403, { error: "active_restaurant_account_required" });
  const { data: restaurant, error: restaurantError } = await admin.from("restaurants")
    .select("status,available_role_ids")
    .eq("id", actor.restaurant_id).maybeSingle();
  if (restaurantError) {
    console.error("staff_admin_restaurant_lookup_failed", restaurantError.message);
    return reply(500, { error: "admin_restaurant_lookup_failed" });
  }
  const { data: adminRole } = await admin.from("roles").select("id").eq("key", "admin").maybeSingle();
  if (!actor.is_active || restaurant?.status !== "active")
    return reply(403, { error: "active_restaurant_account_required" });

  let body: Record<string, unknown>;
  let photo: File | null = null;
  try {
    if (req.headers.get("content-type")?.includes("multipart/form-data")) {
      const form = await req.formData();
      body = Object.fromEntries([...form.entries()].filter((entry): entry is [string, string] => typeof entry[1] === "string"));
      const candidate = form.get("photo");
      if (candidate instanceof File && candidate.size > 0) photo = candidate;
    } else {
      body = await req.json();
    }
  } catch { return reply(400, { error: "invalid_request_body" }); }
  const action = String(body.action ?? "");
  const actorIsAdmin = Boolean(adminRole?.id && (actor.role_ids || []).includes(adminRole.id));
  if (!actorIsAdmin)
    return reply(403, { error: "active_restaurant_admin_required" });
  const restaurantId = actor.restaurant_id;

  const { data: roleRows, error: rolesError } = await admin.from("roles")
    .select("id,key,name").order("sort_order");
  if (rolesError) return reply(500, { error: "role_catalog_unavailable" });
  const rolesById = new Map((roleRows || []).map((role) => [role.id, role]));
  const availableRoleIds = new Set<string>(restaurant.available_role_ids || []);

  const parseRoleIds = (input: unknown): string[] | null => {
    if (!Array.isArray(input) || input.length === 0 || input.some((id) => typeof id !== "string")) return null;
    const ids = [...new Set(input as string[])];
    if (ids.length !== input.length || ids.some((id) => !availableRoleIds.has(id) || !rolesById.has(id))) return null;
    const keys = ids.map((id) => rolesById.get(id)!.key);
    if (keys.includes("admin") || keys.includes("employee")) return ids.length === 1 ? ids : null;
    const allSpecificRoleIds = [...availableRoleIds].filter((id) =>
      !["admin", "employee"].includes(rolesById.get(id)?.key || ""),
    );
    if (allSpecificRoleIds.length && allSpecificRoleIds.every((id) => ids.includes(id))) {
      const employeeId = (roleRows || []).find((role) => role.key === "employee")?.id;
      if (!employeeId || !availableRoleIds.has(employeeId)) return null;
      return [employeeId];
    }
    return ids;
  };

  const parseShiftAssignments = (input: unknown): ShiftAssignment[] | null => {
    if (!Array.isArray(input) || input.length === 0) return null;
    const assignments: ShiftAssignment[] = [];
    const seen = new Set<string>();
    for (const value of input as any[]) {
      const id = String(value?.location_hour_id ?? "");
      const minutes = Number(value?.work_minutes);
      const workStartMinute = Number(value?.work_start_minute);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ||
          seen.has(id) || !Number.isInteger(minutes) || minutes < 1 || minutes > 1440 ||
          !Number.isInteger(workStartMinute) || workStartMinute < 0 || workStartMinute > 2879) return null;
      seen.add(id);
      assignments.push({ location_hour_id: id, work_start_minute: workStartMinute, work_minutes: minutes });
    }
    return assignments;
  };
  const parseHourlyRate = (input: unknown): number | null | "invalid" => {
    if (input === null || input === "" || typeof input === "undefined") return null;
    const value = Number(input);
    return Number.isFinite(value) && value >= 0 && value <= 100000 ? value : "invalid";
  };

  const replaceShiftAssignments = async (authUserId: string, locationId: string, assignments: ShiftAssignment[]) => {
    const { error } = await admin.rpc("staff_replace_account_shift_assignments", {
      p_auth_user_id: authUserId,
      p_restaurant_id: restaurantId,
      p_location_id: locationId,
      p_assignments: assignments,
    });
    return error;
  };

  const notifyAccountEvent = async (eventKey: string, message: string, accountId: string, stableEventId?: string) => {
    try {
      const response = await fetch(`${url.replace(/\/$/, "")}/functions/v1/push-notifications`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${serviceKey}`,
          "apikey": serviceKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action: "dispatch",
          restaurant_id: restaurantId,
          event_key: eventKey,
          // Repeated quick schedule edits replace one pending notification on
          // the same device instead of stacking identical alerts.
          event_id: stableEventId || (eventKey === "account.work_location_schedule_changed"
            ? `${eventKey}-${accountId}`
            : `${eventKey}-${accountId}-${crypto.randomUUID()}`),
          title: eventKey === "account.work_location_schedule_changed"
            ? "Turnos actualizados"
            : eventKey === "attendance.turn_started" ? "Turno iniciado" : "Accesos actualizados",
          body: message,
          url: "/",
          auth_user_ids: [accountId],
        }),
      });
      if (!response.ok) {
        console.warn("staff_account_notification_dispatch_failed", { eventKey, status: response.status });
        return;
      }
      const result = await response.json().catch(() => null);
      if (Number(result?.failed || 0) > 0)
        console.warn("staff_account_notification_delivery_failed", { eventKey, failed: Number(result.failed) });
    } catch (error) {
      // Push delivery is best effort: a temporary push-service issue must not
      // roll back an account change that was already committed successfully.
      console.warn("staff_account_notification_dispatch_failed", { eventKey, message: (error as Error)?.message || "unknown_error" });
    }
  };

  const shiftErrorResponse = (error: any) => {
    const message = String(error?.message || "");
    if (/account_shift_start_outside_period/.test(message))
      return reply(400, { error: "account_shift_start_outside_period" });
    if (/account_shift_duration_exceeds_period/.test(message))
      return reply(400, { error: "account_shift_duration_exceeds_period" });
    if (/account_shift_not_available|account_shift_location_mismatch/.test(message))
      return reply(400, { error: "selected_shift_is_no_longer_available_or_duration_invalid" });
    if (/account_shift_weekly_limit_exceeded/.test(message))
      return reply(400, { error: "account_shift_weekly_limit_exceeded" });
    if (/employee_requires_work_shift/.test(message)) return reply(400, { error: "employee_requires_valid_work_schedule" });
    return reply(400, { error: "account_shift_assignments_save_failed", detail: message });
  };

  const validateLocation = async (value: unknown, required: boolean) => {
    if (!value) return required ? null : "";
    if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) return null;
    const { data, error } = await admin.from("locations").select("id,restaurant_id")
      .eq("id", value).eq("restaurant_id", restaurantId).maybeSingle();
    if (error) {
      console.error("staff_admin_location_lookup_failed", { message: error.message, locationId: value });
      return null;
    }
    if (!data || data.restaurant_id !== restaurantId) {
      console.warn("staff_admin_location_rejected", {
        found: Boolean(data), belongsToRestaurant: data?.restaurant_id === restaurantId,
        locationId: value,
      });
      return null;
    }
    return data.id;
  };

  if (action === "create") {
    const username = normalize(String(body.username ?? ""));
    const displayName = String(body.display_name ?? "").trim();
    const password = String(body.password ?? "");
    const roleIds = parseRoleIds(body.role_ids);
    const isAdmin = Boolean(roleIds?.some((id) => rolesById.get(id)?.key === "admin"));
    // The selected role is authoritative. Ignore employee-only fields on an
    // admin payload so stale location/shift/rate values cannot reject it.
    const shifts = isAdmin ? [] : parseShiftAssignments(body.shift_assignments);
    const locationId = isAdmin ? "" : await validateLocation(body.location_id, true);
    if (!validUsername(username) || !displayName || !validAccountPassword(password))
      return reply(400, { error: "valid_username_display_name_and_password_required_valid_password" });
    if (!roleIds) return reply(400, { error: "choose_only_roles_enabled_for_restaurant" });
    const hourlyRate = isAdmin ? null : parseHourlyRate(body.hourly_rate);
    if (hourlyRate === "invalid") return reply(400, { error: "hourly_rate_invalid" });
    const { data: usernameMatch, error: usernameLookupError } = await admin.from("accounts").select("auth_user_id")
      .eq("username", username).eq("is_active", true).maybeSingle();
    if (usernameLookupError) return reply(500, { error: "username_lookup_failed" });
    if (usernameMatch) return reply(409, { error: "username_taken" });
    const archiveError = await archiveInactiveUsername(username);
    if (archiveError) return reply(500, { error: "inactive_username_archive_failed", detail: archiveError });
    if (shifts === null || (!isAdmin && shifts.length === 0))
      return reply(400, { error: "employee_requires_valid_work_schedule" });
    if (locationId === null) return reply(400, { error: "location_not_in_restaurant" });
    const [local, domain] = baseEmail.split("@");
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      email: `${local}+k-${username}@${domain}`,
      password,
      email_confirm: true,
      user_metadata: { account_type: "restaurant", username },
    });
    if (createError || !created.user) {
      if (/already registered|already been registered|already exists/i.test(createError?.message || "")) return reply(409, { error: "username_taken" });
      return reply(409, { error: createError?.message ?? "auth_user_creation_failed" });
    }
    const { error: insertError } = await admin.from("accounts").insert({
      auth_user_id: created.user.id,
      restaurant_id: restaurantId,
      role_ids: roleIds,
      schedule_ids: [],
      username,
      display_name: displayName,
      location_id: locationId || null,
      must_change_password: false,
    });
    if (insertError) {
      await admin.auth.admin.deleteUser(created.user.id);
      if (insertError.code === "23505") return reply(409, { error: "username_taken" });
      return reply(400, { error: insertError.message });
    }
    if (!isAdmin) {
      const shiftSaveError = await replaceShiftAssignments(created.user.id, locationId!, shifts!);
      if (shiftSaveError) {
        await admin.auth.admin.deleteUser(created.user.id);
        return shiftErrorResponse(shiftSaveError);
      }
      if (hourlyRate !== null) {
        const { error: rateError } = await admin.from("employee_hourly_rates").upsert({
          restaurant_id: restaurantId, auth_user_id: created.user.id, rate: hourlyRate, updated_at: new Date().toISOString(),
        }, { onConflict: "restaurant_id,auth_user_id" });
        if (rateError) {
          await admin.auth.admin.deleteUser(created.user.id);
          return reply(400, { error: "employee_hourly_rate_save_failed" });
        }
      }
    }
    return reply(201, {
      auth_user_id: created.user.id,
      username,
      role_ids: roleIds,
      roles: roleIds.map((id) => rolesById.get(id)?.name),
    });
  }

  const targetId = String(body.auth_user_id ?? "");
  const { data: target, error: targetError } = await admin.from("accounts")
    .select("auth_user_id,restaurant_id,role_ids,location_id,display_name,is_active")
    .eq("auth_user_id", targetId).eq("restaurant_id", restaurantId).maybeSingle();
  if (targetError) return reply(500, { error: "account_lookup_failed" });
  if (!target) return reply(404, { error: "account_not_found" });

  const hasAdminRole = (ids: string[]) => ids.some((id) => rolesById.get(id)?.key === "admin");
  if (action === "update_account_photo" || action === "delete_account_photo") {
    const accountId = String(body.auth_user_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(accountId)) return reply(400, { error: "invalid_account_photo_request" });
    const { data: photoTarget, error: photoTargetError } = await admin.from("accounts")
      .select("auth_user_id,restaurant_id,role_ids,avatar_path,is_active")
      .eq("auth_user_id", accountId).eq("restaurant_id", restaurantId).maybeSingle();
    if (photoTargetError) return reply(500, { error: "account_photo_target_lookup_failed" });
    if (!photoTarget || !photoTarget.is_active) return reply(404, { error: "active_account_not_found" });
    if (hasAdminRole(photoTarget.role_ids || []) && accountId !== user.id)
      return reply(403, { error: "cannot_change_another_admin_photo" });

    const safePrefix = `${restaurantId}/accounts/${accountId}/`;
    if (action === "update_account_photo") {
      if (!photo || !["image/png", "image/jpeg", "image/webp"].includes(photo.type) || photo.size > 5 * 1024 * 1024)
        return reply(400, { error: "account_photo_must_be_png_jpeg_or_webp_under_5mb" });
      const photoPath = `${safePrefix}${crypto.randomUUID()}`;
      const { error: uploadError } = await admin.storage.from("restaurant-assets")
        .upload(photoPath, photo, { contentType: photo.type, cacheControl: "3600", upsert: false });
      if (uploadError) return reply(400, { error: `account_photo_upload_failed: ${uploadError.message}` });
      const { error: updateError } = await admin.from("accounts").update({ avatar_path: photoPath })
        .eq("auth_user_id", accountId).eq("restaurant_id", restaurantId).eq("is_active", true);
      if (updateError) {
        await admin.storage.from("restaurant-assets").remove([photoPath]);
        return reply(400, { error: `account_photo_save_failed: ${updateError.message}` });
      }
      if (photoTarget.avatar_path?.startsWith(safePrefix)) {
        const { error: cleanupError } = await admin.storage.from("restaurant-assets").remove([photoTarget.avatar_path]);
        if (cleanupError) console.error("account_photo_storage_cleanup_failed", { restaurantId, accountId, message: cleanupError.message });
      }
      const { data: signed, error: signError } = await admin.storage.from("restaurant-assets").createSignedUrl(photoPath, 3600);
      if (signError) console.error("account_photo_signed_url_failed", { restaurantId, accountId, message: signError.message });
      return reply(200, { success: true, avatar_path: photoPath, avatar_url: signed?.signedUrl || null });
    }

    const oldPath = photoTarget.avatar_path;
    if (typeof oldPath !== "string" || !oldPath.startsWith(safePrefix))
      return reply(200, { success: true, removed: false });
    const { error: clearError } = await admin.from("accounts").update({ avatar_path: null })
      .eq("auth_user_id", accountId).eq("restaurant_id", restaurantId).eq("is_active", true);
    if (clearError) return reply(400, { error: `account_photo_clear_failed: ${clearError.message}` });
    const { error: removeError } = await admin.storage.from("restaurant-assets").remove([oldPath]);
    if (removeError) console.error("account_photo_storage_cleanup_failed", { restaurantId, accountId, message: removeError.message });
    return reply(200, { success: true, removed: true });
  }
  const countOtherAdmins = async () => {
    const { data, error } = await admin.from("accounts").select("auth_user_id,role_ids")
      .eq("restaurant_id", restaurantId).eq("is_active", true);
    if (error) throw error;
    return (data || []).filter((account) =>
      account.auth_user_id !== targetId && hasAdminRole(account.role_ids || [])
    ).length;
  };

  if (action === "delete") {
    if (hasAdminRole(target.role_ids || [])) {
      if (targetId !== user.id) return reply(400, { error: "cannot_deactivate_another_admin" });
      try { if (await countOtherAdmins() < 1) return reply(400, { error: "restaurant_must_keep_one_active_admin" }); }
      catch { return reply(500, { error: "admin_count_failed" }); }
    }
    const { data: authTarget, error: authLookupError } = await admin.auth.admin.getUserById(targetId);
    if (authLookupError || !authTarget.user?.email) return reply(500, { error: "auth_account_lookup_failed" });
    const domain = baseEmail.split("@")[1];
    const { error: banError } = await admin.auth.admin.updateUserById(targetId, {
      email: `inactive-${targetId}@${domain}`, email_confirm: true, ban_duration: "876000h",
    });
    if (banError) return reply(400, { error: banError.message });
    const { error } = await admin.from("accounts").update({ is_active: false }).eq("auth_user_id", targetId);
    if (error) {
      await admin.auth.admin.updateUserById(targetId, { email: authTarget.user.email, email_confirm: true, ban_duration: "none" });
      return reply(400, { error: error.message });
    }
    return reply(200, { success: true });
  }

  if (action === "update") {
    if (hasAdminRole(target.role_ids || [])) {
      if (targetId !== user.id) return reply(403, { error: "cannot_edit_another_admin" });
      if (typeof body.role_ids === "undefined") {
        const displayName = typeof body.display_name === "string" ? body.display_name.trim() : target.display_name;
        if (!displayName) return reply(400, { error: "display_name_required" });
        const { error: ownAdminUpdateError } = await admin.from("accounts")
          .update({ display_name: displayName }).eq("auth_user_id", user.id).eq("restaurant_id", restaurantId);
        if (ownAdminUpdateError) return reply(400, { error: "account_update_failed" });
        return reply(200, { success: true });
      }
      {
        const roleIds = parseRoleIds(body.role_ids);
        if (!roleIds) return reply(400, { error: "choose_only_roles_enabled_for_restaurant" });
        if (hasAdminRole(roleIds)) {
          if (roleIds.length !== (target.role_ids || []).length ||
              !(target.role_ids || []).every((id: string) => roleIds.includes(id)))
            return reply(400, { error: "admin_account_role_is_immutable" });
          const displayName = typeof body.display_name === "string" ? body.display_name.trim() : target.display_name;
          if (!displayName) return reply(400, { error: "display_name_required" });
          const { error: ownAdminUpdateError } = await admin.from("accounts")
            .update({ display_name: displayName }).eq("auth_user_id", user.id).eq("restaurant_id", restaurantId);
          if (ownAdminUpdateError) return reply(400, { error: "account_update_failed" });
          return reply(200, { success: true });
        }
        try { if (await countOtherAdmins() < 1) return reply(400, { error: "restaurant_must_keep_one_active_admin" }); }
        catch { return reply(500, { error: "admin_count_failed" }); }
      }
    }
    const update: Record<string, unknown> = {};
    if (typeof body.display_name === "string") {
      const displayName = body.display_name.trim();
      if (!displayName) return reply(400, { error: "display_name_required" });
      update.display_name = displayName;
    }
    if (typeof body.role_ids !== "undefined") {
      const roleIds = parseRoleIds(body.role_ids);
      if (!roleIds) return reply(400, { error: "choose_only_roles_enabled_for_restaurant" });
      if (targetId === user.id && roleIds.some((id) => rolesById.get(id)?.key === "admin"))
        return reply(400, { error: "admin_account_cannot_be_promoted_or_changed_through_employee_flow" });
      if (hasAdminRole(target.role_ids || []) && !hasAdminRole(roleIds)) {
        try { if (await countOtherAdmins() < 1) return reply(400, { error: "restaurant_must_keep_one_active_admin" }); }
        catch { return reply(500, { error: "admin_count_failed" }); }
      }
      update.role_ids = roleIds;
    }
    const resultingRoles = (update.role_ids as string[] | undefined) || target.role_ids || [];
    const resultingAdmin = hasAdminRole(resultingRoles);
    const hourlyRate = typeof body.hourly_rate === "undefined" ? undefined : parseHourlyRate(body.hourly_rate);
    if (hourlyRate === "invalid") return reply(400, { error: "hourly_rate_invalid" });
    const locationId = resultingAdmin
      ? null
      : await validateLocation(typeof body.location_id === "undefined" ? target.location_id : body.location_id, true);
    if (locationId === null && !resultingAdmin) return reply(400, { error: "location_not_in_restaurant" });
    const emptyShiftSelection = Array.isArray(body.shift_assignments) && body.shift_assignments.length === 0;
    const shifts = resultingAdmin ? [] : emptyShiftSelection ? [] : parseShiftAssignments(body.shift_assignments);
    if (!resultingAdmin && shifts === null)
      return reply(400, { error: "employee_requires_valid_work_schedule" });
    const { data: previousShiftRows, error: previousShiftsError } = await admin.from("account_shift_assignments")
      .select("location_hour_id,work_start_minute,work_minutes")
      .eq("auth_user_id", targetId)
      .eq("restaurant_id", restaurantId);
    if (previousShiftsError)
      console.warn("staff_account_previous_schedule_lookup_failed", { accountId: targetId, message: previousShiftsError.message });
    const locationChanged = (target.location_id || null) !== (locationId || null);
    const scheduleChanged = !previousShiftsError && !sameShiftAssignments(previousShiftRows || [], resultingAdmin ? [] : shifts || []);
    const workPlanChanged = locationChanged || scheduleChanged;
    let workingOccurrenceIdsBefore: Set<string> | null = null;
    if (target.is_active && workPlanChanged) {
      const { data: workingBefore, error: workingBeforeError } = await admin.from("attendance_shift_occurrences")
        .select("id").eq("auth_user_id", targetId).eq("status", "working")
        .is("cancelled_at", null).is("checked_out_at", null);
      if (workingBeforeError)
        console.warn("staff_account_active_shift_lookup_failed", { accountId: targetId, message: workingBeforeError.message });
      else workingOccurrenceIdsBefore = new Set((workingBefore || []).map((occurrence: { id: string }) => occurrence.id));
    }
    const { error: shiftSaveError } = await admin.rpc("staff_update_account_shift_assignments", {
      p_auth_user_id: targetId,
      p_restaurant_id: restaurantId,
      p_display_name: String(update.display_name ?? target.display_name),
      p_role_ids: resultingRoles,
      p_location_id: locationId,
      p_assignments: resultingAdmin ? [] : shifts,
    });
    if (shiftSaveError) return shiftErrorResponse(shiftSaveError);
    // Materialize/reconcile the just-saved assignment before the account list
    // is refreshed. A shift whose assigned start is already in progress and
    // does not require check-in must immediately report Working.
    const { error: attendanceRefreshError } = await admin.rpc("attendance_reconcile");
    if (attendanceRefreshError) {
      console.error("staff_account_attendance_reconcile_failed", { accountId: targetId, message: attendanceRefreshError.message });
    }
    let newlyWorkingOccurrenceId: string | null = null;
    if (workingOccurrenceIdsBefore && workPlanChanged) {
      const { data: workingAfter, error: workingAfterError } = await admin.from("attendance_shift_occurrences")
        .select("id,assignment_id").eq("auth_user_id", targetId).eq("status", "working")
        .is("cancelled_at", null).is("checked_out_at", null);
      if (workingAfterError)
        console.warn("staff_account_updated_active_shift_lookup_failed", { accountId: targetId, message: workingAfterError.message });
      else {
        const { data: assignedAfter, error: assignedAfterError } = await admin.from("account_shift_assignments")
          .select("id").eq("auth_user_id", targetId).eq("restaurant_id", restaurantId);
        if (assignedAfterError)
          console.warn("staff_account_updated_schedule_lookup_failed", { accountId: targetId, message: assignedAfterError.message });
        else {
          const assignedIds = new Set((assignedAfter || []).map((assignment: { id: string }) => assignment.id));
          newlyWorkingOccurrenceId = (workingAfter || [])
            .find((occurrence: { id: string; assignment_id: string }) =>
              !workingOccurrenceIdsBefore!.has(occurrence.id) && assignedIds.has(occurrence.assignment_id))?.id || null;
        }
      }
    }
    if (resultingAdmin) {
      await admin.from("employee_hourly_rates").delete().eq("restaurant_id", restaurantId).eq("auth_user_id", targetId);
    } else if (typeof hourlyRate !== "undefined") {
      if (hourlyRate === null) {
        const { error } = await admin.from("employee_hourly_rates").delete().eq("restaurant_id", restaurantId).eq("auth_user_id", targetId);
        if (error) return reply(400, { error: "employee_hourly_rate_save_failed" });
      } else {
        const { error } = await admin.from("employee_hourly_rates").upsert({ restaurant_id: restaurantId, auth_user_id: targetId, rate: hourlyRate, updated_at: new Date().toISOString() }, { onConflict: "restaurant_id,auth_user_id" });
        if (error) return reply(400, { error: "employee_hourly_rate_save_failed" });
      }
    }
    if (target.is_active) {
      const rolesChanged = !sameStringSet(target.role_ids || [], resultingRoles);
      const notifications: Promise<void>[] = [];
      if (locationChanged || scheduleChanged) notifications.push(notifyAccountEvent(
        "account.work_location_schedule_changed",
        "El administrador ajustó tu sede u horario.",
        targetId,
      ));
      if (rolesChanged) notifications.push(notifyAccountEvent(
        "account.roles_changed",
        "El administrador cambió tus espacios de trabajo.",
        targetId,
      ));
      if (newlyWorkingOccurrenceId) notifications.push(notifyAccountEvent(
        "attendance.turn_started",
        "Tu turno ha comenzado.",
        targetId,
        `attendance-turn-started-${targetId}-${newlyWorkingOccurrenceId}`,
      ));
      await Promise.all(notifications);
    }
    return reply(200, { success: true });
  }

  return reply(400, { error: "unknown_action" });
});
