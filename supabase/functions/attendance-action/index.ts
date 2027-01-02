import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return reply(500, { error: "attendance_service_unavailable" });
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return reply(401, { error: "authentication_required" });
  const caller = createClient(url, anonKey, { global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data: { user }, error: userError } = await caller.auth.getUser(token);
  if (userError || !user?.email) return reply(401, { error: "invalid_session" });
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply(400, { error: "invalid_json" }); }
  const action = String(body.action ?? "");
  if (!["mark", "refresh_stay"].includes(action)) return reply(400, { error: "unknown_action" });
  let passwordVerified = action === "refresh_stay";
  if (action === "mark") {
    const password = String(body.password ?? "");
    if (!password) return reply(400, { error: "attendance_password_required" });
    // Reauthentication uses an isolated client: it never replaces the app's
    // session and the password is neither logged nor persisted.
    const verifier = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: verified, error: authError } = await verifier.auth.signInWithPassword({ email: user.email, password });
    if (authError || verified.user?.id !== user.id) return reply(401, { error: "attendance_password_invalid" });
    passwordVerified = true;
  }
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const dispatchTurnNotice = async (targetId: string, eventType: "check_in" | "check_out") => {
    try {
      await fetch(`${url.replace(/\/$/, "")}/functions/v1/push-notifications`, {
        method: "POST",
        headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "dispatch", restaurant_id: (await admin.from("accounts").select("restaurant_id").eq("auth_user_id", targetId).maybeSingle()).data?.restaurant_id,
          auth_user_ids: [targetId], event_key: eventType === "check_in" ? "attendance.turn_started" : "attendance.turn_completed",
          event_id: `attendance-${targetId}-${crypto.randomUUID()}`,
          title: eventType === "check_in" ? "Turno iniciado" : "Turno completado",
          body: eventType === "check_in" ? "Tu turno ha comenzado." : "Tu salida quedó registrada.", url: "/",
        }),
      });
    } catch (error) { console.warn("attendance_push_dispatch_failed", (error as Error)?.message || "unknown_error"); }
  };
  if (action === "mark") {
    const targetId = String(body.target_id ?? "");
    const eventType = String(body.event_type ?? "");
    if (!targetId || !["check_in", "check_out"].includes(eventType)) return reply(400, { error: "attendance_event_invalid" });
    const { data, error } = await admin.rpc("attendance_apply_mark", {
      p_actor_id: user.id,
      p_target_id: targetId,
      p_event_type: eventType,
      p_password_verified: passwordVerified,
    });
    if (error) return reply(400, { error: error.message?.split("\n")[0] || "attendance_mark_failed" });
    await dispatchTurnNotice(targetId, eventType as "check_in" | "check_out");
    return reply(200, { success: true, record_id: data });
  }
  if (action === "refresh_stay") {
    const { data, error } = await admin.rpc("attendance_refresh_stay", {
      p_actor_id: user.id,
      p_password_verified: passwordVerified,
    });
    if (error) return reply(400, { error: error.message?.split("\n")[0] || "attendance_refresh_failed" });
    return reply(200, { success: true, refresh_until: data });
  }
  return reply(400, { error: "unknown_action" });
});
