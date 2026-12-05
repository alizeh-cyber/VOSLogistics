/* The electronic records & signatures consent and the privacy notice.
   One copy of the wording, used by the dashboard (to accept) and /privacy/ (to read any time).
   When you change either text, bump its version below: every associate is asked to accept the
   new version once, the next time they open the dashboard. Nothing else needs to be re-signed. */
(function (root) {
  "use strict";
  var ESIGN_VERSION = "2026-12-05";
  var PRIVACY_VERSION = "2026-12-05";
  var PRIVACY_UPDATED = "December 5, 2026";

  var esignHtml =
    "<p>VOS Logistics would like to give you documents and get your signature electronically, through this portal, instead of on paper. By agreeing, you consent to:</p>" +
    "<ul>" +
    "<li><b>Signing electronically.</b> Your finger or mouse signature, typed initials, and checked boxes in this portal are your legal signature, just like signing on paper.</li>" +
    "<li><b>Getting records electronically.</b> This covers your Independent Contractor Agreement and Liability Waiver, Form W-9, pay statements, policy updates and other notices about working with VOS. We'll show them in this portal and/or send them to the email on your account.</li>" +
    "</ul>" +
    "<p><b>What you need:</b> a phone or computer with an up-to-date web browser, a way to open PDF files, and an email address. If that changes and you can no longer open your documents, tell us.</p>" +
    "<p><b>Paper copies:</b> you can ask VOS for a paper copy of any document at any time, free of charge.</p>" +
    "<p><b>Changing your mind:</b> you can withdraw this consent at any time by telling VOS (your lead or the VOS office). Withdrawing doesn't undo documents you've already signed. After that, we'll work with you on paper, which may take longer.</p>" +
    "<p><b>Keeping your contact info current:</b> update your email and phone in <i>My account</i> in this portal.</p>";

  var privacyHtml =
    "<p>This notice explains what personal information VOS Logistics (\"VOS\", \"we\") collects from job applicants and independent contractors, how we use it, and how we protect it. VOS is Lime's operations partner in Austin, Texas.</p>" +
    "<h3>What we collect</h3><ul>" +
    "<li><b>When you apply:</b> your name, phone, email, ZIP code, vehicle, availability, answers to our questions, and how you heard about us.</li>" +
    "<li><b>Your portal account:</b> your login email and password (the password is stored scrambled; we can't see it), name, phone and contact email.</li>" +
    "<li><b>To contract with you:</b> your home address, driver's license or state ID number, photos of your license or ID, your signature and initials, and the date and device/browser you signed with.</li>" +
    "<li><b>For taxes (Form W-9):</b> your legal name, business name if any, tax classification, mailing address, and Social Security number or EIN.</li>" +
    "<li><b>For scheduling and pay:</b> the shifts you book, the tasks and gross pay in Lime's weekly reports, your pay plan, fees, bonuses, referrals and pay history.</li>" +
    "</ul>" +
    "<h3>Why we use it</h3><ul>" +
    "<li>To review your application and contact you.</li>" +
    "<li>To confirm who you are, that you're 18 or older and that you can legally drive.</li>" +
    "<li>To make and keep records of our agreement with you.</li>" +
    "<li>To schedule shifts, calculate and send your pay, and track referral discounts.</li>" +
    "<li>To meet tax rules, including sending you and the IRS a Form 1099-NEC each year.</li>" +
    "<li>For safety, insurance, resolving disputes, preventing fraud, and following the law.</li>" +
    "</ul>" +
    "<p>We do <b>not</b> sell your personal information, and we don't use it for advertising.</p>" +
    "<h3>Who can see it</h3><ul>" +
    "<li><b>VOS administrators</b> (the owner and the payroll manager) who need it to run VOS.</li>" +
    "<li><b>Service providers</b> that run this portal for us: Supabase (database and file storage) and GitHub Pages (website hosting). They store the data for us and may not use it for anything else.</li>" +
    "<li><b>Lime</b>, only as needed to run operations, for example matching your Lime ops account to your tasks.</li>" +
    "<li><b>The IRS</b> (your 1099), and insurers, lawyers, accountants or government agencies when needed for the purposes above or when the law requires it.</li>" +
    "</ul>" +
    "<h3>How we protect it</h3>" +
    "<p>All data is stored encrypted and behind logins, and each person can see only their own records. Your Social Security number, driver's license number, ID photos and W-9 get an extra layer of encryption: they're encrypted on your device before upload and can only be opened by a VOS administrator who enters a private passphrase. Only the last 4 digits of these numbers are shown elsewhere. If a breach ever affects your sensitive information, we'll notify you as Texas law requires.</p>" +
    "<h3>How long we keep it</h3>" +
    "<p>We keep contractor records (agreements, W-9s, ID records and pay records) while you work with VOS and for at least 4 years after your last payment, as tax and contract law require. Job applications that don't lead to working with VOS are kept for up to 2 years. After that, we delete the records securely.</p>" +
    "<h3>Your choices</h3><ul>" +
    "<li>See and update your contact details any time in <i>My account</i>.</li>" +
    "<li>Ask us for a copy of your information, to correct something that's wrong, or to delete information we no longer need to keep.</li>" +
    "<li>Ask questions about this notice.</li>" +
    "</ul>" +
    "<p>To do any of these, contact your VOS lead or the VOS office.</p>" +
    "<h3>Changes to this notice</h3>" +
    "<p>If we change this notice, we'll ask you to review the new version in your portal. Last updated " + PRIVACY_UPDATED + ".</p>";

  root.VOS_NOTICES = {
    ESIGN_VERSION: ESIGN_VERSION, PRIVACY_VERSION: PRIVACY_VERSION, PRIVACY_UPDATED: PRIVACY_UPDATED,
    esignHtml: esignHtml, privacyHtml: privacyHtml,
    // Which current notices this person still needs to accept. sb = Supabase client.
    missing: async function (sb, uid) {
      var r = await sb.from("consents").select("kind,version,accepted_at").eq("user_id", uid);
      if (r.error) throw r.error;
      var have = {}; (r.data || []).forEach(function (c) { have[c.kind + "@" + c.version] = c; });
      var out = [];
      if (!have["esign@" + ESIGN_VERSION]) out.push("esign");
      if (!have["privacy@" + PRIVACY_VERSION]) out.push("privacy");
      return { missing: out, esign: have["esign@" + ESIGN_VERSION] || null, privacy: have["privacy@" + PRIVACY_VERSION] || null };
    }
  };
})(this);
