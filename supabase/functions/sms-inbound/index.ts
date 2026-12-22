// Twilio webhook: incoming texts (no ?kind) and delivery updates (?kind=status).
// Only requests signed with our Twilio auth token are accepted.
import { INBOUND_URL, receive, serviceDb, validTwilioSignature } from "../_shared/sms-core.ts";

const twiml = () => new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>', { headers: { "Content-Type": "text/xml" } });

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  const search = new URL(req.url).search;
  const params = new URLSearchParams(await req.text());
  if (!(await validTwilioSignature(INBOUND_URL + search, params, req.headers.get("X-Twilio-Signature")))) return new Response("Bad signature", { status: 403 });
  const db = serviceDb();
  if (new URL(req.url).searchParams.get("kind") === "status") {
    const sid = params.get("MessageSid"), st = params.get("MessageStatus");
    if (sid && st) {
      const code = params.get("ErrorCode");
      await db.from("sms_messages").update({ status: st, ...(code ? { error: "Twilio error " + code } : {}) }).eq("provider_sid", sid);
    }
    return new Response("ok");
  }
  try {
    await receive(db, params.get("From") || "", params.get("Body") || "", params.get("MessageSid"));
  } catch (e) {
    console.error("receive failed", e);
    return new Response("error", { status: 500 });
  }
  return twiml();
});
