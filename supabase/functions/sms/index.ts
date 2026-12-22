// Admin texting: send a text, start/stop/resume the automatic text interview, practice mode, script.
// Body: { action: "status" | "script" | "send" | "start" | "stop" | "resume" | "simulate_reply" | "mark_read", ... }
import { createClient } from "npm:@supabase/supabase-js@2";
import { advance, DEFAULT_SCRIPT, getApp, loadSteps, receive, sendSms, serviceDb, twilioReady } from "../_shared/sms-core.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const user = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const adm = await user.rpc("is_admin");
  if (adm.error || adm.data !== true) return json({ error: "Admins only." }, 403);
  const me = (await user.auth.getUser()).data.user?.id ?? null;
  const db = serviceDb();
  const b = await req.json().catch(() => ({}));
  const simulate = !!b.simulate;
  const msg = (e?: string) => e === "not_connected" ? "Texting isn't connected yet. Add the Twilio keys first." : e || "Something went wrong.";

  switch (b.action) {
    case "status":
      return json({ connected: twilioReady() });
    case "script":
      return json({ defaults: DEFAULT_SCRIPT, steps: await loadSteps(db) });
  }

  const app = b.application_id ? await getApp(db, String(b.application_id)) : null;
  if (!app) return json({ error: "Applicant not found." }, 404);
  if (!simulate && !twilioReady() && ["send", "start", "resume"].includes(b.action)) return json({ error: msg("not_connected"), not_connected: true }, 409);

  switch (b.action) {
    case "send": {
      const r = await sendSms(db, app, String(b.body || ""), { sentBy: me, simulate });
      return r.ok ? json({ ok: true }) : json({ error: msg(r.error) }, 400);
    }
    case "start": {
      const { data: a } = await db.from("job_applications").select("sms_consent").eq("id", app.id).single();
      if (!a?.sms_consent) {
        if (!b.consent_confirmed) return json({ error: "needs_consent" }, 409);
        await db.from("job_applications").update({ sms_consent: true, sms_consent_at: new Date().toISOString(), sms_consent_source: "confirmed by admin" }).eq("id", app.id);
      }
      if (app.ti_status === "running") return json({ error: "The text interview is already running." }, 409);
      await db.from("job_applications").update({ ti_status: "running", ti_step: null }).eq("id", app.id);
      await db.from("application_events").insert({ application_id: app.id, kind: "note", note: simulate ? "Started a practice text interview (nothing was sent)" : "Started the text interview" });
      const r = await advance(db, app.id, simulate);
      return r.ok ? json({ ok: true }) : json({ error: msg(r.error) }, 400);
    }
    case "stop":
      await db.from("job_applications").update({ ti_status: "stopped" }).eq("id", app.id);
      await db.from("application_events").insert({ application_id: app.id, kind: "note", note: "Stopped the text interview" });
      return json({ ok: true });
    case "resume": {
      // Sends the question they were on again, then carries on as replies come in.
      const back = app.ti_step == null || app.ti_step <= 0 ? null : app.ti_step - 1;
      await db.from("job_applications").update({ ti_status: "running", ti_step: back }).eq("id", app.id);
      const r = await advance(db, app.id, simulate);
      return r.ok ? json({ ok: true }) : json({ error: msg(r.error) }, 400);
    }
    case "simulate_reply": {
      const r = await receive(db, app.phone, String(b.body || ""), null, true, app.id);
      return json({ ok: true, ...r });
    }
    case "mark_read":
      await db.from("sms_messages").update({ read_at: new Date().toISOString() }).eq("application_id", app.id).eq("direction", "in").is("read_at", null);
      return json({ ok: true });
  }
  return json({ error: "Unknown action." }, 400);
});
