// Sends emails to associates (admin only), via Resend: reminders, weekly earnings and custom messages.
// Body: { type: "reminders" | "earnings" | "custom", recipients: [{email, kind?}], dry_run?, test_to? }
//   reminders: versions {agreement, w9, esign, privacy}; kinds "account" / "steps"
//   earnings:  week (YYYY-MM-DD) -> each person's pay summary for that week
//   custom:    subject, message (plain text) -> sent to the chosen people
import { createClient } from "npm:@supabase/supabase-js@2";

const PORTAL = "https://voslogisticstx.com/portal/";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const esc = (s: string) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

const STEP: Record<string, string> = {
  notices: "Agree to the e-sign and privacy notices",
  agreement: "Sign your contractor agreement",
  agreement_update: "Sign your updated contractor agreement (your pay plan or the agreement changed)",
  w9: "Fill in your W-9 (we need it to pay you)",
};

type Row = { email: string; name: string; kind: string; missing?: string[]; [k: string]: any };
const money = (n: number) => (n < 0 ? "−" : "") + "$" + Math.abs(Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function compose(r: Row, extra: any = {}) {
  const first = esc((r.name || "").trim().split(/\s+/)[0] || "there");
  const btn = (t: string) => `<p style="margin:22px 0"><a href="${PORTAL}" style="background:#2f5d1e;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;display:inline-block">${t}</a></p>`;
  const wrap = (body: string) => `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;line-height:1.5;color:#14181d;max-width:560px">${body}<p style="color:#5d6670;font-size:13px;margin-top:26px">VOS Logistics · Austin, TX<br>Questions? Just reply to this email.</p></div>`;
  if (r.kind === "account") {
    const subject = "Set up your VOS portal account";
    const html = wrap(`<p>Hi ${first},</p><p>VOS Logistics has an online portal for associates. Set up your account to:</p>
<ul><li>See your weekly pay, bonuses and rent</li><li>Book battery shifts</li><li>Sign your contractor agreement and W-9</li></ul>
${btn("Create my account")}
<p>Please sign up with this email address (<b>${esc(r.email)}</b>). If you'd rather use a different email, use the same phone number we have for you so your pay history links up automatically.</p>`);
    const text = `Hi ${first},\n\nVOS Logistics has an online portal for associates. Set up your account to see your weekly pay, book battery shifts, and sign your agreement and W-9.\n\nCreate your account: ${PORTAL}\n\nPlease sign up with this email address (${r.email}). If you use a different email, use the same phone number we have for you so your pay history links up.\n\nQuestions? Just reply to this email.\nVOS Logistics`;
    return { subject, html, text };
  }
  if (r.kind === "earnings") {
    const range = `${day(r.week_start)} – ${day(r.week_end)}`;
    const line = (k: string, v: string) => `<tr><td style="padding:6px 0;color:#5d6670">${k}</td><td style="padding:6px 0;text-align:right">${v}</td></tr>`;
    const rows = line("Tasks", String(r.tasks)) + line("Lime pay", money(r.gross)) + line("VOS rent", money(-r.rent)) +
      (Number(r.bonus) ? line("Bonus", money(r.bonus)) : "") + (Number(r.adjustment) ? line("Adjustment", money(r.adjustment)) : "") +
      `<tr><td style="padding:10px 0 0;border-top:1px solid #e3e6ea"><b>Your pay</b></td><td style="padding:10px 0 0;border-top:1px solid #e3e6ea;text-align:right"><b>${money(r.pay)}</b></td></tr>`;
    const subject = `Your VOS pay for ${range}: ${money(r.pay)}`;
    const html = wrap(`<p>Hi ${first},</p><p>Here's your pay for the week of <b>${range}</b>:</p><table style="width:100%;max-width:360px;border-collapse:collapse;font-size:15px">${rows}</table>` +
      (r.notes ? `<p style="color:#5d6670;font-size:13px">${esc(r.notes)}</p>` : "") + btn("See all my earnings"));
    const text = `Hi ${first},\n\nYour pay for ${range}:\nTasks: ${r.tasks}\nLime pay: ${money(r.gross)}\nVOS rent: ${money(-r.rent)}\n` +
      (Number(r.bonus) ? `Bonus: ${money(r.bonus)}\n` : "") + (Number(r.adjustment) ? `Adjustment: ${money(r.adjustment)}\n` : "") +
      `Your pay: ${money(r.pay)}\n${r.notes ? r.notes + "\n" : ""}\nSee all your earnings: ${PORTAL}\n\nQuestions? Just reply to this email.\nVOS Logistics`;
    return { subject, html, text };
  }
  if (r.kind === "custom") {
    const msg = String(extra.message || "").replace(/\{first\}/g, (r.name || "").trim().split(/\s+/)[0] || "there");
    const html = wrap(`<p>Hi ${first},</p>` + esc(msg).split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("") + (extra.link ? btn("Open my portal") : ""));
    const text = `Hi ${first},\n\n${msg}\n${extra.link ? "\nOpen your portal: " + PORTAL + "\n" : ""}\nQuestions? Just reply to this email.\nVOS Logistics`;
    return { subject: String(extra.subject || "A message from VOS Logistics"), html, text };
  }
  const steps = (r.missing || []).map((m) => STEP[m] || m);
  const subject = "Finish setting up your VOS account";
  const html = wrap(`<p>Hi ${first},</p><p>You're almost done setting up your VOS account. Please sign in and finish ${steps.length === 1 ? "this step" : "these steps"}:</p>
<ul>${steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>${btn("Open my portal")}<p>It only takes a few minutes. You'll need to finish these before you can book shifts and get paid through the portal.</p>`);
  const text = `Hi ${first},\n\nYou're almost done setting up your VOS account. Please sign in and finish:\n${steps.map((s) => "- " + s).join("\n")}\n\nOpen your portal: ${PORTAL}\n\nQuestions? Just reply to this email.\nVOS Logistics`;
  return { subject, html, text };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  const auth = req.headers.get("Authorization") ?? "";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const adm = await sb.rpc("is_admin");
  if (adm.error || !adm.data) return json({ error: "not_admin" }, 403);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "bad_json" }, 400); }
  const type = String(body.type || "reminders");
  let rows: Row[] = [];
  if (type === "reminders") {
    const v = body.versions || {};
    const list = await sb.rpc("admin_reminder_list", { p_agreement: v.agreement, p_w9: v.w9, p_esign: v.esign, p_privacy: v.privacy });
    if (list.error) return json({ error: list.error.message }, 500);
    rows = (list.data || []).filter((r: Row) => r.kind === "account" || (r.missing || []).length);
  } else if (type === "earnings") {
    const list = await sb.rpc("admin_week_pay", { p_week: body.week });
    if (list.error) return json({ error: list.error.message }, 500);
    rows = (list.data || []).map((r: any) => ({ ...r, kind: "earnings", week_start: body.week }));
  } else if (type === "custom") {
    if (!String(body.subject || "").trim() || !String(body.message || "").trim()) return json({ error: "Subject and message are required." }, 400);
    const list = await sb.rpc("admin_contacts");
    if (list.error) return json({ error: list.error.message }, 500);
    rows = (list.data || []).map((r: any) => ({ ...r, kind: "custom" }));
  } else return json({ error: "bad_type" }, 400);
  const keyOf = (kind: string, email: string) => (type === "reminders" ? kind + "|" : "") + String(email).toLowerCase();
  const want = new Set((body.recipients || []).map((x: any) => keyOf(String(x.kind), x.email)));
  let chosen = rows.filter((r) => want.has(keyOf(r.kind, r.email)));

  const testTo = body.test_to ? String(body.test_to).trim() : "";
  if (testTo) {
    // A sample sent to the admin only: one of each reminder kind, or the first chosen person.
    chosen = type === "reminders" ? [rows.find((r) => r.kind === "account"), rows.find((r) => r.kind === "steps")].filter(Boolean) as Row[]
      : (chosen.length ? chosen : rows).slice(0, 1);
  }
  const extra = { subject: body.subject, message: body.message, link: body.link !== false };
  const msgs = chosen.map((r) => ({ r, m: compose(r, extra) }));
  if (body.dry_run) return json({ preview: msgs.map(({ r, m }) => ({ email: r.email, kind: r.kind, subject: m.subject, html: m.html })) });

  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) return json({ error: "not_configured" }, 503);
  const st = await sb.from("portal_settings").select("email_reply_to,email_from_name").eq("id", true).maybeSingle();
  const fromName = (st.data?.email_from_name || "VOS Logistics").replace(/[<>"]/g, "");
  const from = `${fromName} <${Deno.env.get("EMAIL_FROM") || "team@voslogisticstx.com"}>`;
  const replyTo = st.data?.email_reply_to || undefined;
  if (!replyTo) return json({ error: "Add a reply-to email in Emails settings first, so associates' replies reach you." }, 400);

  const results: { email: string; kind: string; status: string; detail?: string }[] = [];
  for (let i = 0; i < msgs.length; i += 100) {
    const chunk = msgs.slice(i, i + 100);
    const payload = chunk.map(({ r, m }) => ({
      from, to: [testTo || r.email], subject: (testTo ? "[TEST] " : "") + m.subject, html: m.html, text: m.text,
      ...(replyTo ? { reply_to: replyTo } : {}),
    }));
    const res = await fetch("https://api.resend.com/emails/batch", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const out = await res.json().catch(() => ({}));
    chunk.forEach(({ r }, j) => {
      const ok = res.ok;
      results.push({ email: testTo || r.email, kind: r.kind, status: ok ? "sent" : "failed", detail: ok ? (out?.data?.[j]?.id || "") : (out?.message || res.statusText) });
    });
  }
  if (!testTo) await sb.from("email_log").insert(results.map((x) => ({ to_email: x.email, kind: type === "earnings" ? "earnings " + body.week : x.kind, status: x.status, detail: x.detail })));
  else await sb.from("email_log").insert(results.map((x) => ({ to_email: x.email, kind: "test-" + type, status: x.status, detail: x.detail })));
  return json({ results });
});
