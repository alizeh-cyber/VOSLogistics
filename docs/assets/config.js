// Shared settings for the VOS portal pages (public values only; safe to publish).
window.VOS = {
  SUPABASE_URL: "https://xzlnzldolzqlhbqfgjeh.supabase.co",
  SUPABASE_KEY: "sb_publishable_NqaGDUXVR33CekpHZyntFg_f-i5FDGy",
  JOB_URL: "https://tinyurl.com/VOSLogisticsApply", // short link to the job page (same page, applications still go to admin)
  REFER_URL: "https://tinyurl.com/VOSLogisticsApply", // short link associates share to refer a friend
  // Current versions of the documents associates sign. Bump these when a form changes:
  // anyone who signed an older version is asked to sign again, and the new copy replaces the old one.
  AGREEMENT_VERSION: "waiver 2026-12-05 / contractor agreement 2026-12-05",
  W9_REV: "2024-03",
  SWAPS_ADVANCED: 40,
  SWAPS_BEGINNER: 25
};
window.vosClient = function () {
  return window.supabase.createClient(VOS.SUPABASE_URL, VOS.SUPABASE_KEY);
};
window.esc = function (s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
};
