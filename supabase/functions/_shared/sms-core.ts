// Shared texting logic for the "sms" (admin) and "sms-inbound" (Twilio webhook) functions.
// Texts go out through Twilio. Secrets: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and either
// TWILIO_MESSAGING_SERVICE_SID (preferred, needed for A2P 10DLC) or TWILIO_FROM_NUMBER.
import { createClient, SupabaseClient } from "npm:@supabase/supabase-js@2";

export const SB_URL = Deno.env.get("SUPABASE_URL")!;
export const INBOUND_URL = SB_URL + "/functions/v1/sms-inbound";
const SID = () => Deno.env.get("TWILIO_ACCOUNT_SID") || "";
const TOKEN = () => Deno.env.get("TWILIO_AUTH_TOKEN") || "";
const MSID = () => Deno.env.get("TWILIO_MESSAGING_SERVICE_SID") || "";
const FROM = () => Deno.env.get("TWILIO_FROM_NUMBER") || "";

export const twilioReady = () => !!(SID() && TOKEN() && (MSID() || FROM()));
export const serviceDb = () => createClient(SB_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

export function e164(p: string | null | undefined): string | null {
  const d = String(p || "").replace(/\D/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d[0] === "1") return "+" + d;
  return null;
}
export const last10 = (p: string | null | undefined) => String(p || "").replace(/\D/g, "").slice(-10);

// The wording used until an admin saves their own in the Hiring tab.
export const DEFAULT_SCRIPT = {
  intro: "Hi {first}, this is VOS Logistics, Lime's operations partner in Austin. Thanks for applying to be a Field Operations Associate! Our first interview is a few quick questions by text (about 5–10 minutes). Is now a good time? Reply STOP to opt out of texts.",
  overview: "Great! Quick overview: you'd swap batteries and move Lime scooters around Austin. It's independent contractor (1099) work, paid weekly per task; full-time earns about $54k–$83k a year. It's 20+ hours a week in 4-hour shifts you pick in our app, including some nights and early mornings. Does that work for you?",
  musthaves: "Can you confirm each of these? 1) A truck, van, SUV, or a car with a rack or trailer 2) A valid driver's license and auto insurance 3) You can lift 50+ lbs 4) You're 18+ with a smartphone. Reply YES if all are true, or tell us which aren't.",
  closing: "Thanks {first}, that's everything! We'll review your answers and text you within 1–2 business days about next steps.",
};
export type Script = typeof DEFAULT_SCRIPT;

// The full list of texts, in order: intro, overview, must-haves, each saved interview question, closing.
export async function loadSteps(db: SupabaseClient): Promise<string[]> {
  const { data } = await db.from("portal_settings").select("text_interview, interview_questions").eq("id", true).maybeSingle();
  const s: Script = { ...DEFAULT_SCRIPT, ...((data?.text_interview as Partial<Script>) || {}) };
  const qs = Array.isArray(data?.interview_questions) ? (data!.interview_questions as { q?: string }[]).map((x) => String(x?.q || "").trim()).filter(Boolean) : [];
  return [s.intro, s.overview, s.musthaves, ...qs, s.closing].map((t) => String(t || "").trim()).filter(Boolean);
}
export function fill(t: string, app: { full_name?: string | null }) {
  const first = String(app.full_name || "").trim().split(/\s+/)[0] || "there";
  return t.replace(/\{first\}/g, first);
}

type App = { id: string; full_name: string; phone: string; status: string; sms_opted_out: boolean; ti_status: string | null; ti_step: number | null };
export type SendOpts = { auto?: boolean; step?: number | null; sentBy?: string | null; simulate?: boolean };

// Sends one text and records it. simulate = record it as a practice text without sending anything.
export async function sendSms(db: SupabaseClient, app: App, body: string, o: SendOpts = {}): Promise<{ ok: boolean; error?: string; id?: string }> {
  const to = e164(app.phone);
  if (!to) return { ok: false, error: "That phone number doesn't look like a US number." };
  if (app.sms_opted_out) return { ok: false, error: "This person replied STOP, so they can't be texted." };
  const text = String(body || "").trim();
  if (!text) return { ok: false, error: "The message is empty." };
  if (text.length > 1000) return { ok: false, error: "That message is too long (1,000 characters max)." };
  const row: Record<string, unknown> = { application_id: app.id, phone: to, direction: "out", body: text, auto: !!o.auto, step: o.step ?? null, sent_by: o.sentBy ?? null };
  if (o.simulate) {
    const r = await db.from("sms_messages").insert({ ...row, status: "simulated" }).select("id").single();
    return r.error ? { ok: false, error: r.error.message } : { ok: true, id: r.data.id };
  }
  if (!twilioReady()) return { ok: false, error: "not_connected" };
  const form = new URLSearchParams({ To: to, Body: text, StatusCallback: INBOUND_URL + "?kind=status" });
  if (MSID()) form.set("MessagingServiceSid", MSID()); else form.set("From", FROM());
  let sid: string | null = null, status = "failed", error: string | null = null;
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID()}/Messages.json`, {
      method: "POST", body: form,
      headers: { Authorization: "Basic " + btoa(SID() + ":" + TOKEN()), "Content-Type": "application/x-www-form-urlencoded" },
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok) { sid = j.sid; status = j.status || "queued"; }
    else error = (j.code ? j.code + ": " : "") + (j.message || "Twilio error " + res.status);
  } catch (e) { error = String((e as Error)?.message || e); }
  const r = await db.from("sms_messages").insert({ ...row, provider_sid: sid, status, error }).select("id").single();
  if (error) return { ok: false, error };
  return r.error ? { ok: false, error: r.error.message } : { ok: true, id: r.data.id };
}

export async function getApp(db: SupabaseClient, id: string): Promise<App | null> {
  const { data } = await db.from("job_applications").select("id, full_name, phone, status, sms_opted_out, ti_status, ti_step").eq("id", id).maybeSingle();
  return (data as App) || null;
}
const note = (db: SupabaseClient, id: string, text: string) => db.from("application_events").insert({ application_id: id, kind: "note", note: text });

// Sends the next text of the interview. After the closing text, the interview is marked done.
export async function advance(db: SupabaseClient, appId: string, simulate = false): Promise<{ ok: boolean; error?: string; done?: boolean }> {
  const app = await getApp(db, appId);
  if (!app || app.ti_status !== "running") return { ok: false, error: "The text interview isn't running." };
  const steps = await loadSteps(db);
  const next = (app.ti_step ?? -1) + 1;
  if (next >= steps.length) {
    await db.from("job_applications").update({ ti_status: "done" }).eq("id", appId);
    return { ok: true, done: true };
  }
  // Claim this step first, so two quick replies can't send the same question twice.
  let claim = db.from("job_applications").update({ ti_step: next }).eq("id", appId).eq("ti_status", "running");
  claim = app.ti_step == null ? claim.is("ti_step", null) : claim.eq("ti_step", app.ti_step);
  const { data: got } = await claim.select("id");
  if (!got?.length) return { ok: true };
  const s = await sendSms(db, app, fill(steps[next], app), { auto: true, step: next, simulate });
  if (!s.ok) {
    await db.from("job_applications").update({ ti_status: "stopped" }).eq("id", appId);
    await note(db, appId, "Text interview paused: " + (s.error === "not_connected" ? "texting isn't connected yet" : s.error));
    return { ok: false, error: s.error };
  }
  const last = next === steps.length - 1;
  const upd: Record<string, unknown> = {};
  if (last) {
    upd.ti_status = "done";
    if (["new", "contacted", "interview_scheduled"].includes(app.status)) { upd.status = "interviewed"; upd.status_changed_at = new Date().toISOString(); }
  }
  if (last) await db.from("job_applications").update(upd).eq("id", appId);
  if (last) await note(db, appId, "Text interview finished. Read their answers in Texts.");
  return { ok: true, done: last };
}

const STOP = /^\s*(stop|stopall|unsubscribe|cancel|end|quit|revoke|optout)\s*[.!]*\s*$/i;
const START = /^\s*(start|unstop|yes start)\s*[.!]*\s*$/i;

// Records a reply. If the interview is running and this is their first reply to the latest question, sends the next one.
export async function receive(db: SupabaseClient, from: string, body: string, sid: string | null, simulate = false, appId?: string) {
  let id = appId || null;
  if (!id) {
    const want = last10(from);
    const { data } = await db.from("job_applications").select("id, phone").order("applied_at", { ascending: false }).limit(2000);
    id = (data || []).find((a: { phone: string }) => last10(a.phone) === want)?.id || null;
  }
  const ins = await db.from("sms_messages").insert({ application_id: id, phone: e164(from) || from, direction: "in", body: String(body || ""), provider_sid: sid, status: simulate ? "simulated" : "received" }).select("id, created_at").single();
  if (ins.error) { if (ins.error.code === "23505") return { duplicate: true }; throw ins.error; }
  if (!id) return { matched: false };
  if (STOP.test(body)) {
    const app = await getApp(db, id);
    await db.from("job_applications").update({ sms_opted_out: true, ti_status: app?.ti_status === "running" ? "stopped" : app?.ti_status }).eq("id", id);
    await note(db, id, "Replied STOP: no more texts to this person.");
    return { matched: true, optedOut: true };
  }
  if (START.test(body)) {
    await db.from("job_applications").update({ sms_opted_out: false }).eq("id", id);
    await note(db, id, "Replied START: texts allowed again.");
    return { matched: true };
  }
  const app = await getApp(db, id);
  if (app?.ti_status !== "running") return { matched: true };
  const { data: prev } = await db.from("sms_messages").select("direction, auto, step").eq("application_id", id).neq("id", ins.data.id)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (prev && prev.direction === "out" && prev.auto && prev.step === app.ti_step) {
    const r = await advance(db, id, simulate);
    return { matched: true, advanced: r.ok, done: r.done };
  }
  return { matched: true };
}

// Twilio signs each webhook: base64(HMAC-SHA1(auth token, full URL + each POST field name and value, sorted by name)).
export async function validTwilioSignature(url: string, params: URLSearchParams, signature: string | null) {
  if (!signature || !TOKEN()) return false;
  const keys = [...new Set([...params.keys()])].sort();
  const data = url + keys.map((k) => k + params.get(k)).join("");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(TOKEN()), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
  const expected = btoa(String.fromCharCode(...mac));
  if (expected.length !== signature.length) return false;
  let diff = 0; for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}
