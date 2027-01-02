import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
});

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" });
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return reply(500, { error: "attendance_reminder_service_unavailable" });
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  // Supabase's Edge gateway verifies the JWT before this handler runs. Check
  // the verified service role claim rather than comparing two key env vars,
  // which can differ during Supabase's API-key rotation.
  try {
    const payload = token?.split(".")[1];
    if (!payload) throw new Error("token_missing_payload");
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")));
    if (claims.role !== "service_role") return reply(401, { error: "service_role_required" });
  } catch {
    return reply(401, { error: "service_role_required" });
  }

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const now = new Date();
  // GitHub scheduled workflows run on a five-minute cadence and can start
  // late. This operating window preserves one reminder per shift while
  // keeping the message close to the intended 15-minute lead time.
  const dueFrom = new Date(now.getTime() + 10 * 60_000).toISOString();
  const dueUntil = new Date(now.getTime() + 20 * 60_000).toISOString();
  const { data: due, error } = await admin.from("attendance_shift_occurrences")
    .select("id,auth_user_id,restaurant_id,scheduled_start")
    .eq("status", "pending").is("cancelled_at", null).is("checked_in_at", null)
    .is("reminder_15m_checked_at", null).gte("scheduled_start", dueFrom).lt("scheduled_start", dueUntil);
  if (error) return reply(500, { error: "attendance_reminder_lookup_failed" });

  let sent = 0;
  let skippedWorking = 0;
  let skippedStarted = 0;
  for (const occurrence of due || []) {
    // The scheduler or push service can start late. Once this exact shift has
    // started, an overdue heads-up is confusing, even if no reminder was sent.
    const occurrenceStart = new Date(occurrence.scheduled_start).getTime();
    if (!Number.isFinite(occurrenceStart) || occurrenceStart <= Date.now()) {
      await admin.from("attendance_shift_occurrences").update({ reminder_15m_checked_at: new Date().toISOString() })
        .eq("id", occurrence.id).eq("status", "pending").is("cancelled_at", null)
        .is("checked_in_at", null).is("reminder_15m_checked_at", null);
      skippedStarted += 1;
      continue;
    }

    const { data: active, error: activeError } = await admin.from("attendance_shift_occurrences")
      .select("id").eq("auth_user_id", occurrence.auth_user_id).eq("status", "working")
      .is("cancelled_at", null).is("checked_out_at", null)
      .lte("scheduled_start", now.toISOString()).gt("planned_end", now.toISOString()).limit(1);
    if (activeError) continue;

    if (active?.length) {
      await admin.from("attendance_shift_occurrences").update({ reminder_15m_checked_at: now.toISOString() })
        .eq("id", occurrence.id).eq("status", "pending").is("cancelled_at", null).is("reminder_15m_checked_at", null);
      skippedWorking += 1;
      continue;
    }

    // Recheck the target occurrence immediately before dispatch. Another
    // worker may have reconciled it from pending to working since the first
    // query, or its start time may have passed while this run was waiting.
    const { data: stillPending, error: targetError } = await admin.from("attendance_shift_occurrences")
      .select("id").eq("id", occurrence.id).eq("status", "pending").is("cancelled_at", null)
      .is("checked_in_at", null).is("reminder_15m_checked_at", null).gt("scheduled_start", new Date().toISOString())
      .maybeSingle();
    if (targetError) continue;
    if (!stillPending) {
      await admin.from("attendance_shift_occurrences").update({ reminder_15m_checked_at: new Date().toISOString() })
        .eq("id", occurrence.id).eq("status", "pending").is("cancelled_at", null)
        .is("checked_in_at", null).is("reminder_15m_checked_at", null);
      skippedStarted += 1;
      continue;
    }
    const { data: activeAgain, error: activeAgainError } = await admin.from("attendance_shift_occurrences")
      .select("id").eq("auth_user_id", occurrence.auth_user_id).eq("status", "working")
      .is("cancelled_at", null).is("checked_out_at", null)
      .lte("scheduled_start", new Date().toISOString()).gt("planned_end", new Date().toISOString()).limit(1);
    if (activeAgainError) continue;
    if (activeAgain?.length) {
      await admin.from("attendance_shift_occurrences").update({ reminder_15m_checked_at: new Date().toISOString() })
        .eq("id", occurrence.id).eq("status", "pending").is("cancelled_at", null)
        .is("checked_in_at", null).is("reminder_15m_checked_at", null);
      skippedWorking += 1;
      continue;
    }

    const { error: dispatchError } = await admin.functions.invoke("push-notifications", {
      body: {
        action: "dispatch",
        restaurant_id: occurrence.restaurant_id,
        auth_user_ids: [occurrence.auth_user_id],
        event_key: "attendance.turn_upcoming",
        event_id: `attendance-upcoming-${occurrence.id}`,
        title: "Próximo turno",
        body: "Tu turno comienza en aproximadamente 15 minutos.",
        url: "/",
      },
    });
    if (!dispatchError) {
      await admin.from("attendance_shift_occurrences").update({ reminder_15m_checked_at: now.toISOString() })
        .eq("id", occurrence.id).eq("status", "pending").is("cancelled_at", null).is("reminder_15m_checked_at", null);
      sent += 1;
    } else console.warn("attendance_upcoming_push_failed", { occurrenceId: occurrence.id, message: dispatchError.message });
  }
  return reply(200, { processed: due?.length || 0, sent, skipped_working: skippedWorking, skipped_started: skippedStarted });
});
