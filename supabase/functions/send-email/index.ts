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
type Tpl = { subject: string; body: string; button: string };
const money = (n: number) => (n < 0 ? "−" : "") + "$" + Math.abs(Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// The wording used until an admin saves their own version in the Emails tab.
export const DEFAULTS: Record<string, Tpl> = {
  account: {
    subject: "Set up your VOS portal account",
    body: "Hi {first},\n\nVOS Logistics has an online portal for associates. Set up your account to:\n\n- See your weekly pay, bonuses and rent\n- Book battery shifts\n- Sign your contractor agreement and W-9\n\n{button}\n\nPlease sign up with this email address (**{email}**). If you'd rather use a different email, use the same phone number we have for you so your pay history links up automatically.",
    button: "Create my account",
  },
  steps: {
    subject: "Finish setting up your VOS account",
    body: "Hi {first},\n\nYou're almost done setting up your VOS account. Please sign in and finish:\n\n{steps}\n\n{button}\n\nIt only takes a few minutes. You'll need to finish these before you can book shifts and get paid through the portal.",
    button: "Open my portal",
  },
  earnings: {
    subject: "Your VOS pay for {week}: {pay}",
    body: "Hi {first},\n\nHere's your pay for the week of **{week}**:\n\n{pay_table}\n\n{notes}\n\n{button}",
    button: "See all my earnings",
  },
};

const BTN = (t: string) => `<p style="margin:22px 0"><a href="${PORTAL}" style="background:#2f5d1e;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;display:inline-block">${esc(t)}</a></p>`;
const FOOT_HTML = `<p style="color:#5d6670;font-size:13px;margin-top:26px">VOS Logistics · Austin, TX<br>Questions? Just reply to this email.</p>`;
const FOOT_TEXT = "\n\nQuestions? Just reply to this email.\nVOS Logistics";

function vars(r: Row) {
  const first = (r.name || "").trim().split(/\s+/)[0] || "there";
  const v: Record<string, string> = { first, name: (r.name || "").trim() || first, email: r.email };
  if (r.kind === "earnings") { v.week = `${day(r.week_start)} – ${day(r.week_end)}`; v.pay = money(r.pay); v.tasks = String(r.tasks); v.notes = r.notes || ""; }
  return v;
}
function payRows(r: Row): [string, string][] {
  const out: [string, string][] = [["Tasks", String(r.tasks)], ["Lime pay", money(r.gross)], ["VOS rent", money(-r.rent)]];
  if (Number(r.bonus)) out.push(["Bonus", money(r.bonus)]);
  if (Number(r.adjustment)) out.push(["Adjustment", money(r.adjustment)]);
  return out;
}

// Turns the plain-text template into an email. Blank lines split paragraphs, "- " lines become bullets,
// **text** is bold, and {first}, {email}, {week}, {pay}, {steps}, {pay_table}, {notes}, {button} are filled in.
export function render(t: Tpl, r: Row) {
  const v = vars(r);
  const fill = (s: string, html: boolean) => s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? (html ? esc(v[k]) : v[k]) : m));
  const inline = (s: string) => fill(esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>"), true);
  const steps = (r.missing || []).map((m) => STEP[m] || m);
  let usedButton = false;
  const html: string[] = [], text: string[] = [];
  for (const para of String(t.body || "").replace(/\r/g, "").split(/\n{2,}/)) {
    const p = para.trim(); if (!p) continue;
    if (p === "{button}") { if (t.button) { html.push(BTN(t.button)); text.push(`${t.button}: ${PORTAL}`); } usedButton = true; continue; }
    if (p === "{steps}") { if (steps.length) { html.push("<ul>" + steps.map((x) => `<li>${esc(x)}</li>`).join("") + "</ul>"); text.push(steps.map((x) => "- " + x).join("\n")); } continue; }
    if (p === "{pay_table}") {
      if (r.kind === "earnings") {
        const rows = payRows(r).map(([k, val]) => `<tr><td style="padding:6px 0;color:#5d6670">${k}</td><td style="padding:6px 0;text-align:right">${val}</td></tr>`).join("") +
          `<tr><td style="padding:10px 0 0;border-top:1px solid #e3e6ea"><b>Your pay</b></td><td style="padding:10px 0 0;border-top:1px solid #e3e6ea;text-align:right"><b>${money(r.pay)}</b></td></tr>`;
        html.push(`<table style="width:100%;max-width:360px;border-collapse:collapse;font-size:15px">${rows}</table>`);
        text.push(payRows(r).map(([k, val]) => `${k}: ${val}`).join("\n") + `\nYour pay: ${money(r.pay)}`);
      }
      continue;
    }
    const lines = p.split("\n");
    if (lines.every((l) => /^\s*[-•]\s+/.test(l))) {
      html.push("<ul>" + lines.map((l) => `<li>${inline(l.replace(/^\s*[-•]\s+/, ""))}</li>`).join("") + "</ul>");
      text.push(lines.map((l) => "- " + fill(l.replace(/^\s*[-•]\s+/, ""), false).replace(/\*\*/g, "")).join("\n"));
      continue;
    }
    const h = inline(p).trim(); if (!h || h === "<b></b>") continue;
    if (fill(p, false).trim() === "") continue;
    html.push(`<p${p === "{notes}" ? ' style="color:#5d6670;font-size:13px"' : ""}>${h.replace(/\n/g, "<br>")}</p>`);
    text.push(fill(p, false).replace(/\*\*/g, ""));
  }
  if (!usedButton && t.button) { html.push(BTN(t.button)); text.push(`${t.button}: ${PORTAL}`); }
  return {
    subject: fill(t.subject || "", false).replace(/\*\*/g, "").trim() || "A message from VOS Logistics",
    html: `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;line-height:1.5;color:#14181d;max-width:560px">${html.join("\n")}${FOOT_HTML}</div>`,
    text: text.join("\n\n") + FOOT_TEXT,
  };
}

function compose(r: Row, tpls: Record<string, Tpl>, extra: any = {}) {
  if (r.kind === "custom") {
    return render({ subject: String(extra.subject || ""), body: "Hi {first},\n\n" + String(extra.message || "") + (extra.link ? "\n\n{button}" : ""), button: extra.link ? "Open my portal" : "" }, r);
  }
  return render(tpls[r.kind] || DEFAULTS[r.kind], r);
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
  if (body.defaults) return json({ defaults: DEFAULTS });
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
  const tpls: Record<string, Tpl> = { ...DEFAULTS };
  const saved = await sb.from("email_templates").select("kind,subject,body,button");
  (saved.data || []).forEach((t: any) => { tpls[t.kind] = { subject: t.subject, body: t.body, button: t.button || "" }; });
  // The editor previews unsaved wording: { template: {kind, subject, body, button} } (preview only, never sent).
  if (body.dry_run && body.template && DEFAULTS[body.template.kind]) {
    const t = body.template; tpls[t.kind] = { subject: String(t.subject || ""), body: String(t.body || ""), button: String(t.button || "") };
    if (!chosen.length || !chosen.some((r) => r.kind === t.kind)) chosen = rows.filter((r) => r.kind === t.kind).slice(0, 1);
    chosen = chosen.filter((r) => r.kind === t.kind).slice(0, 1);
  }
  const msgs = chosen.map((r) => ({ r, m: compose(r, tpls, extra) }));
  if (body.dry_run) return json({ preview: msgs.map(({ r, m }) => ({ email: r.email, kind: r.kind, subject: m.subject, html: m.html })) });

  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) return json({ error: "not_configured" }, 503);
  const st = await sb.from("portal_settings").select("email_reply_to,email_from_name").eq("id", true).maybeSingle();
  const fromName = (st.data?.email_from_name || "VOS Logistics").replace(/[<>"]/g, "");
  const from = `${fromName} <${Deno.env.get("EMAIL_FROM") || "team@voslogisticstx.com"}>`;
  const replyTo = st.data?.email_reply_to || undefined;
  if (!replyTo) return json({ error: "Add a reply-to email in Emails settings first, so associates' replies reach you." }, 400);

  const results: { email: string; kind: string; status: string; detail?: string; subject?: string }[] = [];
  for (let i = 0; i < msgs.length; i += 100) {
    const chunk = msgs.slice(i, i + 100);
    const payload = chunk.map(({ r, m }) => ({
      from, to: [testTo || r.email], subject: (testTo ? "[TEST] " : "") + m.subject, html: m.html, text: m.text,
      ...(replyTo ? { reply_to: replyTo } : {}),
    }));
    const res = await fetch("https://api.resend.com/emails/batch", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const out = await res.json().catch(() => ({}));
    chunk.forEach(({ r, m }, j) => {
      const ok = res.ok;
      results.push({ email: testTo || r.email, kind: r.kind, subject: (testTo ? "[TEST] " : "") + m.subject, status: ok ? "sent" : "failed", detail: ok ? (out?.data?.[j]?.id || "") : (out?.message || res.statusText) });
    });
  }
  if (!testTo) await sb.from("email_log").insert(results.map((x) => ({ to_email: x.email, kind: type === "earnings" ? "earnings " + body.week : x.kind, subject: x.subject, status: x.status, detail: x.detail })));
  else await sb.from("email_log").insert(results.map((x) => ({ to_email: x.email, kind: "test-" + type, subject: x.subject, status: x.status, detail: x.detail })));
  return json({ results: results.map(({ subject, ...x }) => x) });
});
