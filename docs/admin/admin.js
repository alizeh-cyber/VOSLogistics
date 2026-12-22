/* VOS admin dashboard */
(function () {
  "use strict";
  var sb = vosClient();
  var $ = function (id) { return document.getElementById(id); };
  var app = $("app"), who = $("who");
  var session = null, tab = "apps";
  var DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  // Hiring stages, in order. Closed stages come last.
  var STAGES = [
    ["new", "New", "blue"], ["contacted", "Contacted", "amber"], ["interview_scheduled", "Interview scheduled", "amber"], ["interviewed", "Interviewed", "amber"],
    ["hired", "Hired", "green"], ["onboarding", "Onboarding", "green"], ["training_scheduled", "Training scheduled", "green"], ["trained", "Trained", "green"], ["active", "Active", "green"],
    ["no_response", "No response", "red"], ["not_a_fit", "Not a fit", "red"], ["withdrew", "Withdrew", "red"]];
  var OPEN_STAGES = ["new", "contacted", "interview_scheduled", "interviewed", "hired", "onboarding", "training_scheduled", "trained"];
  var APP_STATUS = {}; STAGES.forEach(function (x) { APP_STATUS[x[0]] = [x[1], x[2]]; });
  var ASSOC_STATUS = { pending: ["Waiting for approval", "amber"], approved: ["Approved", "green"], declined: ["Declined", "red"] };
  var data = { apps: [], assoc: [], waivers: [], types: [], settings: null, sched: [], plans: [], invites: [] };
  var schedWeek = 0;
  try { tab = localStorage.getItem("vosAdminTab") || "apps"; } catch (e) {}

  var TZ = "America/Chicago"; // VOS works in Austin time
  function fmtDate(s) { return s ? new Date(s).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: TZ }) : ""; }
  function fmtDateTime(s) { return s ? new Date(s).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ }) : ""; }
  function badge(map, k) { var v = map[k] || [k, ""]; return '<span class="badge ' + v[1] + '">' + esc(v[0]) + "</span>"; }
  function yn(b) { return b === true ? "Yes" : b === false ? "No" : "—"; }
  function list(a) { return a && a.length ? a.join(", ") : "—"; }
  function iso(d) { return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
  function mondayOf(d) { var x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
  function parseDate(s) { var p = s.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); }

  // ---------- Login ----------
  function showLogin(msg) {
    $("mainTabs").classList.add("hidden"); $("mainTabs").innerHTML = "";
    who.innerHTML = "";
    app.innerHTML = '<div class="card" style="max-width:440px;margin:30px auto"><div class="eyebrow">VOS Logistics</div><h1>Admin login</h1>' +
      '<form id="lf" novalidate><label for="le">Email</label><input type="email" id="le" autocomplete="email">' +
      '<label for="lp">Password</label><input type="password" id="lp" autocomplete="current-password">' +
      '<button class="btn block" style="margin-top:20px" id="lb">Log in</button><div class="error" id="lerr">' + esc(msg || "") + "</div></form></div>";
    $("lf").onsubmit = async function (e) {
      e.preventDefault();
      var btn = $("lb"); btn.disabled = true; $("lerr").textContent = "";
      var r = await sb.auth.signInWithPassword({ email: $("le").value.trim(), password: $("lp").value });
      btn.disabled = false;
      if (r.error) { $("lerr").textContent = "That email and password don't match."; return; }
      session = r.data.session; start();
    };
  }

  async function start() {
    if (!session || session.user.is_anonymous) { showLogin(); return; }
    var a = await sb.rpc("is_admin");
    if (!a.data) { await sb.auth.signOut(); session = null; showLogin("This account doesn't have admin access."); return; }
    var mine = await sb.from("associates").select("status").eq("user_id", session.user.id).maybeSingle();
    who.innerHTML = "<b>" + esc(session.user.email) + "</b>" +
      (mine.data && mine.data.status === "approved" ? '<a class="btn ghost sm" href="../portal/">My portal</a>' : "") +
      '<button class="btn ghost sm" id="lo">Log out</button>';
    $("lo").onclick = async function () { await sb.auth.signOut(); session = null; showLogin(); };
    $("mainTabs").classList.remove("hidden");
    app.innerHTML = '<div class="pagehead" id="pagehead"></div><div id="view"><p class="muted">Loading…</p></div>';
    await loadAll();
    draw();
  }

  async function loadAll() {
    var r = await Promise.all([
      sb.from("job_applications").select("*").order("applied_at", { ascending: false }),
      sb.from("associates").select("*").order("created_at", { ascending: false }),
      sb.from("waiver_signatures").select("id,signed_at,full_name,business_name,phone,email,home_address,waiver_version,pdf_path,user_id,pay_plan,id_number,id_number_enc,pdf_encrypted").order("signed_at", { ascending: false }),
      sb.from("shift_types").select("*").order("code"),
      sb.from("portal_settings").select("*").single(),
      sb.from("app_admins").select("user_id"),
      sb.from("pay_plans").select("*").order("sort"),
      sb.from("roster_invites").select("*").order("full_name"),
      sb.rpc("admin_pending_matches"),
      sb.from("id_documents").select("*"),
      sb.from("w9_forms").select("user_id,form_rev,legal_name,business_name,tax_class,tin_type,tin_last4,backup_withholding,pdf_path,signed_at,encrypted"),
      sb.from("vault_keys").select("id,created_at,updated_at").maybeSingle(),
      sb.from("consents").select("user_id,kind,version,accepted_at")
    ]);
    var admins = (r[5].data || []).map(function (x) { return x.user_id; });
    data.apps = r[0].data || [];
    data.admins = admins;
    data.assoc = (r[1].data || []).filter(function (a) { return !(admins.indexOf(a.user_id) >= 0 && a.status === "pending"); });
    data.waivers = r[2].data || [];
    data.types = r[3].data || [];
    data.settings = r[4].data;
    data.plans = r[6].data || [];
    data.invites = r[7].data || [];
    data.matches = {}; (r[8].data || []).forEach(function (m) { data.matches[m.user_id] = m; });
    data.ids = {}; (r[9].data || []).forEach(function (d) { data.ids[d.user_id] = d; });
    data.w9 = {}; (r[10].data || []).forEach(function (d) { data.w9[d.user_id] = d; });
    data.vault = r[11].data || null;
    data.consents = {}; (r[12].data || []).forEach(function (c) { (data.consents[c.user_id] = data.consents[c.user_id] || {})[c.kind + "@" + c.version] = c.accepted_at; });
  }
  function planLabel(code) { var p = data.plans.filter(function (x) { return x.code === code; })[0]; return p ? p.label : (code || "—"); }
  function planOptions(sel) { return data.plans.map(function (p) { return '<option value="' + esc(p.code) + '"' + (p.code === sel ? " selected" : "") + ">" + esc(p.label) + "</option>"; }).join(""); }
  function planTiers(code) { var p = data.plans.filter(function (x) { return x.code === code; })[0]; return p ? p.tiers.map(function (t) { return t.label + ": $" + Number(t.fee).toFixed(2); }).join(" · ") : ""; }

  function draw() {
    var pending = data.assoc.filter(function (a) { return a.status === "pending"; }).length;
    var newApps = data.apps.filter(function (a) { return a.status === "new"; }).length;
    var tabs = [["apps", "Hiring", newApps], ["roster", "Associates", pending], ["team", "Team list", 0], ["payroll", "Payroll", 0], ["referrals", "Referrals", 0], ["schedule", "Schedule", 0], ["waivers", "Waivers", 0], ["emails", "Emails", 0], ["settings", "Shift settings", 0], ["vault", "Security", vaultTodo()]];
    $("mainTabs").innerHTML = '<div class="navin">' + tabs.map(function (t) {
      return '<button class="atab' + (tab === t[0] ? " on" : "") + '" data-t="' + t[0] + '"' + (tab === t[0] ? ' aria-current="page"' : "") + ">" + t[1] + (t[2] ? '<span class="count">' + t[2] + "</span>" : "") + "</button>";
    }).join("") + (data.vault ? '<button class="vaultchip' + (VosVault.isUnlocked() ? " open" : "") + '" id="vaultChip" title="Encrypted ID numbers, ID photos and W-9s">' + (VosVault.isUnlocked() ? "🔓 Vault unlocked · Lock" : "🔒 Vault locked") + "</button>" : "") + "</div>";
    if ($("vaultChip")) $("vaultChip").onclick = function () { if (VosVault.isUnlocked()) VosVault.lock(); else ensureUnlocked().catch(function () {}); };
    var PAGES = {
      apps: ["Hiring", "Track each applicant from first contact to training."],
      roster: ["Associates", "Approve new accounts, set pay plans and manage access."],
      team: ["Team list", "People you've added. When they sign up, they get the pay plan listed here."],
      payroll: ["Payroll", "Upload Lime's weekly report. Everyone who worked sees it in their Pay tab."],
      referrals: ["Referrals", "$0.05 off per task ($0.10 on the $0.80 and $1.00 scales) for 3 months once both people reach 200 tasks."],
      schedule: ["Schedule", "Who's signed up for each shift, week by week."],
      waivers: ["Waivers", "Every signed contractor agreement and waiver."],
      emails: ["Emails", "Send reminders, weekly pay summaries or your own message to associates."],
      settings: ["Shift settings", "Daily shift times, spots per shift and sign-up rules."],
      vault: ["Security", "Extra encryption for driver's license numbers, ID photos and W-9s (SSNs)."]
    };
    $("pagehead").innerHTML = "<h1>" + esc(PAGES[tab][0]) + '</h1><p class="muted">' + esc(PAGES[tab][1]) + "</p>";
    if (!data.vault && tab !== "vault") {
      $("pagehead").innerHTML = '<div class="card warn" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;justify-content:space-between;margin-bottom:16px"><span><b>Action needed: set up the vault.</b> Until you do, associates can\'t sign agreements, upload IDs or fill out W-9s.</span><button class="btn" id="goVault">Set up the vault</button></div>' + $("pagehead").innerHTML;
      $("goVault").onclick = function () { tab = "vault"; try { localStorage.setItem("vosAdminTab", tab); } catch (e) {} draw(); window.scrollTo(0, 0); };
    }
    var on = $("mainTabs").querySelector(".atab.on"); if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest", inline: "nearest" });
    $("mainTabs").querySelectorAll("button").forEach(function (b) { b.onclick = function () { tab = b.dataset.t; try { localStorage.setItem("vosAdminTab", tab); } catch (e) {} draw(); }; });
    ({ apps: drawApps, roster: drawRoster, team: drawTeam, payroll: drawPayroll, referrals: drawReferrals, schedule: drawSchedule, waivers: drawWaivers, settings: drawSettings, emails: drawEmails, vault: drawVault })[tab]();
  }

  // ---------- Hiring pipeline (job applications) ----------
  var appQ = "", appF = "open", appOpen = {}, calWeek = 0;
  var NS_TYPES = [["interview", "Interview"], ["training", "Training"], ["follow_up", "Follow-up"]];
  function guessType(st) {
    if (["new", "contacted", "interview_scheduled", "interviewed"].indexOf(st) >= 0) return st === "new" || st === "contacted" ? "follow_up" : "interview";
    if (["hired", "onboarding", "training_scheduled", "trained"].indexOf(st) >= 0) return "training";
    return "follow_up";
  }
  function austinDay(d) { return new Date(d).toLocaleDateString("en-CA", { timeZone: TZ }); } // YYYY-MM-DD in Austin
  function austinTime(d) { return new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ }); }
  function calendarHtml() {
    var todayStr = austinDay(new Date());
    var t = parseDate(todayStr), mon = new Date(t); mon.setDate(t.getDate() - ((t.getDay() + 6) % 7) + calWeek * 7);
    var days = []; for (var i = 0; i < 7; i++) { var d = new Date(mon); d.setDate(mon.getDate() + i); days.push(d); }
    var first = iso(days[0]), last = iso(days[6]);
    var evs = data.apps.filter(function (a) { return a.next_step_at && ["no_response", "not_a_fit", "withdrew"].indexOf(a.status) < 0; })
      .map(function (a) { return { a: a, day: austinDay(a.next_step_at), type: a.next_step_type || guessType(a.status) }; })
      .filter(function (e) { return e.day >= first && e.day <= last; })
      .sort(function (x, y) { return new Date(x.a.next_step_at) - new Date(y.a.next_step_at); });
    var n = function (ty) { return evs.filter(function (e) { return e.type === ty; }).length; };
    var label = MON[days[0].getMonth()] + " " + days[0].getDate() + " – " + (days[6].getMonth() !== days[0].getMonth() ? MON[days[6].getMonth()] + " " : "") + days[6].getDate();
    var chip = function (e) {
      return '<button class="cev ' + e.type + '" data-goto="' + e.a.id + '" title="' + esc(e.a.full_name + " · " + (e.a.next_step || "") + " · " + austinTime(e.a.next_step_at)) + '">' +
        '<span class="cevt">' + esc(austinTime(e.a.next_step_at)) + "</span>" + '<span class="cevn">' + esc(shortName(e.a.full_name)) + "</span>" +
        '<span class="cevk">' + esc((NS_TYPES.filter(function (t) { return t[0] === e.type; })[0] || [0, ""])[1]) + "</span></button>";
    };
    var h = '<div class="card calcard"><div class="calhead"><div class="toolbar" style="margin:0"><button class="btn ghost sm" id="calPrev" aria-label="Previous week">‹</button>' +
      '<h2 style="margin:0;min-width:150px;text-align:center">' + label + '</h2><button class="btn ghost sm" id="calNext" aria-label="Next week">›</button>' +
      (calWeek !== 0 ? '<button class="btn ghost sm" id="calToday">This week</button>' : "") + "</div>" +
      '<div class="legend"><span class="lg interview">Interviews <b>' + n("interview") + '</b></span><span class="lg training">Trainings <b>' + n("training") + '</b></span><span class="lg follow_up">Follow-ups <b>' + n("follow_up") + "</b></span></div></div>";
    h += '<div class="calgrid">' + days.map(function (d, i) {
      var ds = iso(d), list = evs.filter(function (e) { return e.day === ds; });
      return '<div class="cday' + (ds === todayStr ? " today" : "") + (ds < todayStr ? " past" : "") + (list.length ? "" : " empty") + '"><div class="cdh"><span>' + DAYS[i] + '</span> <b>' + d.getDate() + "</b>" +
        (ds === todayStr ? ' <span class="badge green">Today</span>' : "") + "</div>" + (list.length ? list.map(chip).join("") : '<div class="cnone">—</div>') + "</div>";
    }).join("") + "</div>";
    if (!evs.length) h += '<p class="small muted" style="margin:10px 0 0">Nothing scheduled this week. Set a next step with a date on an applicant to see it here.</p>';
    return h + "</div>";
  }
  function guideHtml() {
    var open = window.innerWidth >= 1000;
    try { var g = localStorage.getItem("vosGuideOpen"); if (g !== null) open = g === "1"; } catch (e) {}
    var portal = new URL("../portal/", location.href).href;
    return '<details class="guide card"' + (open ? " open" : "") + ' id="guide"><summary><span class="gtitle">Phone interview guide</span><span class="tiny">About 10 minutes</span></summary><div class="gbody">' +
      '<ol class="gsteps">' +
      '<li><h4>Open the call</h4><p class="say">“Hi [name], this is [you] with VOS Logistics, Lime\'s operations partner in Austin. You applied for the Field Operations Associate role. Is now still a good time for a quick 10-minute call?”</p></li>' +
      '<li><h4>Explain the role (30 sec)</h4><ul>' +
        "<li>Swap batteries on Lime scooters, move scooters to busy areas, keep the fleet clean and safe.</li>" +
        "<li>Independent contractor (1099), paid per completed task, <b>paid weekly</b>. On-target earnings are <b>$54,000–$83,000 a year</b> for full-time (uncapped).</li>" +
        "<li><b>20+ hours a week</b>, in 4-hour shifts they pick in our app. Some shifts are nights and early mornings.</li></ul></li>" +
      '<li><h4>Confirm the must-haves</h4><ul class="checklist">' +
        "<li>Truck, van, SUV, or a car with a rack or trailer</li><li>Valid driver\'s license and auto insurance</li>" +
        "<li>Can lift 50+ lbs regularly</li><li>18 or older, has a smartphone</li><li>Can commit to 20+ hours a week</li></ul>" +
        '<p class="tiny">Any “no” here usually means it\'s not a fit right now.</p></li>' +
      '<li><h4 class="qhead">Ask 3–4 of these <button class="link tiny" id="qEdit">Edit questions</button></h4><div id="qBox">' + questionsHtml() + "</div></li>" +
      '<li><h4>Close and schedule training</h4>' +
        '<p><b>Good fit:</b> “Great! The next step is a hands-on training at the warehouse. Does [day] at [time] work for you?”</p><ul>' +
        "<li>In their card: set <b>Next step</b> to <b>Training</b> with the date and time, click <b>Save</b>, then move the stage to <b>Training scheduled</b>. It shows green on the calendar.</li>" +
        "<li>Tell them to bring: <b>reflective vest, work gloves, their vehicle and phone</b>.</li>" +
        "<li>Text them the portal link so they create an account and sign the agreement <b>before</b> training:</li></ul>" +
        '<div class="hrow" style="margin:6px 0 10px"><input type="text" readonly value="' + esc(portal) + '" id="gPortal"><button class="btn sm" id="gCopy">Copy link</button></div>' +
        '<p><b>Not a fit:</b> thank them for their time, set the stage to <b>Not a fit</b> and add a short note why.</p></li></ol>' +
      '<div class="flags"><b>Red flags</b><ul><li>No reliable vehicle or insurance</li><li>Can\'t commit to 20 hrs or a steady schedule</li><li>Vague answers about availability</li><li>Missed the scheduled call without a heads-up</li></ul></div>' +
      "</div></details>";
  }
  function questionsList() { var q = data.settings && data.settings.interview_questions; return Array.isArray(q) ? q : []; }
  function questionsHtml() {
    var qs = questionsList();
    return qs.length ? '<ul class="qs">' + qs.map(function (x) {
      return "<li><b>“" + esc(x.q) + "”</b>" + (x.listen ? "<span>Listen for: " + esc(x.listen) + "</span>" : "") + "</li>";
    }).join("") + "</ul>" : '<p class="tiny">No questions yet. Click “Edit questions” to add some.</p>';
  }
  function grow(el) { if (el.tagName === "TEXTAREA") { el.style.height = "auto"; el.style.height = el.scrollHeight + 2 + "px"; } }
  function questionsEditor() {
    var box = $("qBox"), rows = questionsList().map(function (x) { return { q: x.q, listen: x.listen || "" }; });
    function paint() {
      box.innerHTML = '<div class="qedit">' + rows.map(function (x, i) {
        return '<div class="qrow" data-i="' + i + '"><div class="qnum">' + (i + 1) + '</div><div class="qfields">' +
          '<textarea rows="2" data-f="q" placeholder="Question">' + esc(x.q) + "</textarea>" +
          '<span class="qlbl">Listen for (optional)</span><textarea rows="1" data-f="listen" placeholder="e.g. a steady weekly schedule">' + esc(x.listen) + "</textarea></div>" +
          '<div class="qbtns"><button class="link tiny" data-up="' + i + '"' + (i === 0 ? " disabled" : "") + ' title="Move up">↑</button>' +
          '<button class="link tiny" data-down="' + i + '"' + (i === rows.length - 1 ? " disabled" : "") + ' title="Move down">↓</button>' +
          '<button class="link tiny qdel" data-del="' + i + '" title="Remove">✕</button></div></div>';
      }).join("") + '<button class="btn ghost sm" id="qAdd">+ Add a question</button>' +
        '<div class="hrow" style="margin-top:10px"><span></span><button class="btn ghost sm" id="qCancel">Cancel</button><button class="btn sm" id="qSave">Save questions</button></div>' +
        '<div class="error" id="qErr"></div></div>';
      box.querySelectorAll(".qrow").forEach(function (r) {
        var i = +r.dataset.i;
        r.querySelectorAll("[data-f]").forEach(function (inp) { inp.oninput = function () { rows[i][inp.dataset.f] = inp.value; grow(inp); }; grow(inp); });
      });
      box.querySelectorAll("[data-up]").forEach(function (b) { b.onclick = function () { var i = +b.dataset.up; var t = rows[i - 1]; rows[i - 1] = rows[i]; rows[i] = t; paint(); }; });
      box.querySelectorAll("[data-down]").forEach(function (b) { b.onclick = function () { var i = +b.dataset.down; var t = rows[i + 1]; rows[i + 1] = rows[i]; rows[i] = t; paint(); }; });
      box.querySelectorAll("[data-del]").forEach(function (b) { b.onclick = function () { rows.splice(+b.dataset.del, 1); paint(); }; });
      $("qAdd").onclick = function () { rows.push({ q: "", listen: "" }); paint(); var t = box.querySelectorAll('textarea[data-f="q"]'); t[t.length - 1].focus(); };
      $("qCancel").onclick = function () { box.innerHTML = questionsHtml(); $("qEdit").hidden = false; };
      $("qSave").onclick = async function () {
        var clean = rows.map(function (x) { return { q: x.q.trim(), listen: x.listen.trim() }; }).filter(function (x) { return x.q; });
        var r = await sb.from("portal_settings").update({ interview_questions: clean, updated_at: new Date().toISOString() }).eq("id", true).select().single();
        if (r.error) { $("qErr").textContent = "Could not save: " + r.error.message; return; }
        data.settings = r.data; box.innerHTML = questionsHtml(); $("qEdit").hidden = false;
      };
    }
    $("qEdit").hidden = true; paint();
  }
  function bindGuide() {
    if ($("qEdit")) $("qEdit").onclick = function (e) { e.preventDefault(); questionsEditor(); };
    var g = $("guide"); if (!g) return;
    g.addEventListener("toggle", function () { try { localStorage.setItem("vosGuideOpen", g.open ? "1" : "0"); } catch (e) {} });
    $("gCopy").onclick = function () {
      var v = $("gPortal").value, b = $("gCopy");
      var done = function () { b.textContent = "Copied ✓"; setTimeout(function () { b.textContent = "Copy link"; }, 1500); };
      if (navigator.clipboard) navigator.clipboard.writeText(v).then(done, function () { $("gPortal").select(); });
      else { $("gPortal").select(); }
    };
  }
  function bindCalendar() {
    $("calPrev").onclick = function () { calWeek--; drawApps(); };
    $("calNext").onclick = function () { calWeek++; drawApps(); };
    if ($("calToday")) $("calToday").onclick = function () { calWeek = 0; drawApps(); };
    $("view").querySelectorAll("[data-goto]").forEach(function (b) { b.onclick = function () {
      var id = b.dataset.goto, a = data.apps.filter(function (x) { return x.id === id; })[0];
      appOpen[id] = true; appQ = "";
      if (appF !== "all" && !(appF === "open" && OPEN_STAGES.indexOf(a.status) >= 0) && appF !== a.status) appF = "all";
      drawApps().then(function () { var el = document.querySelector('details.app[data-id="' + id + '"]'); if (el) { el.open = true; el.scrollIntoView({ behavior: "smooth", block: "start" }); el.classList.add("flash"); setTimeout(function () { el.classList.remove("flash"); }, 1600); } });
    }; });
  }
  var appsSeq = 0, schedSeq = 0;
  async function drawApps() {
    var v = $("view"), mine = ++appsSeq;
    var pr = await sb.rpc("admin_applicant_progress");
    if (mine !== appsSeq || tab !== "apps") return; // a newer load has started; don't overwrite it
    data.progress = {}; (pr.data || []).forEach(function (x) { data.progress[x.application_id] = x; });
    await loadSmsCounts();
    if (mine !== appsSeq || tab !== "apps") return;
    var now = Date.now();
    var cnt = function (f) { return data.apps.filter(f).length; };
    var due = cnt(function (a) { return OPEN_STAGES.indexOf(a.status) >= 0 && a.next_step_at && new Date(a.next_step_at).getTime() < now + 864e5; });
    var chips = [["open", "All open", cnt(function (a) { return OPEN_STAGES.indexOf(a.status) >= 0; })], ["due", "Needs follow-up", due]]
      .concat(STAGES.map(function (st) { return [st[0], st[1], cnt(function (a) { return a.status === st[0]; })]; }))
      .concat([["all", "Everyone", data.apps.length]]);
    v.innerHTML = '<div class="hirelayout"><div class="hiremain">' + calendarHtml() + '<h2 class="sechead">Applicants</h2><div class="pipe">' + chips.map(function (c) {
        if (!c[2] && ["open", "all", "new"].indexOf(c[0]) < 0 && c[0] !== appF) return "";
        return '<button class="pstage' + (appF === c[0] ? " on" : "") + (c[0] === "due" && c[2] ? " warn" : "") + '" data-f="' + c[0] + '">' + esc(c[1]) + " <b>" + c[2] + "</b></button>";
      }).join("") + "</div>" +
      '<div class="toolbar"><input type="search" id="aq" placeholder="Search name, phone, email, ZIP…" value="' + esc(appQ) + '"><span class="muted small" id="acount"></span></div><div id="alist"></div>' +
      '</div><aside class="hireside">' + guideHtml() + tiSettingsHtml() + "</aside></div>";
    v.querySelectorAll(".pstage").forEach(function (b) { b.onclick = function () { appF = b.dataset.f; drawApps(); }; });
    bindCalendar(); bindGuide(); bindTiSettings();
    $("aq").oninput = function () { appQ = this.value; listApps(); };
    listApps();
  }
  function stageIdx(st) { for (var i = 0; i < STAGES.length; i++) if (STAGES[i][0] === st) return i; return -1; }
  function fmtWhen(s) { return s ? new Date(s).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ }) : ""; }
  // Austin-time helpers for the date/time box (works the same on any device's clock)
  function tzOffsetMin(d) { return (new Date(d.toLocaleString("en-US", { timeZone: TZ })) - new Date(d.toLocaleString("en-US", { timeZone: "UTC" }))) / 6e4; }
  function localInput(s) { if (!s) return ""; var d = new Date(s); return new Date(d.getTime() + tzOffsetMin(d) * 6e4).toISOString().slice(0, 16); }
  function fromLocalInput(v) { if (!v) return null; var g = new Date(v + ":00Z"); return new Date(g.getTime() - tzOffsetMin(g) * 6e4).toISOString(); }
  function checklist(a) {
    var p = data.progress[a.id] || {};
    var item = function (ok, label) { return '<span class="ck' + (ok ? " ok" : "") + '">' + (ok ? "✓" : "○") + " " + label + "</span>"; };
    return '<div class="checks">' + item(p.on_team_list, "Team list") + item(p.has_account, "Portal account") + item(p.agreement_signed, "Agreement signed") +
      item(p.shifts_booked > 0, "Shift booked" + (p.shifts_booked ? " (" + p.shifts_booked + ")" : "")) + item(p.tasks_done > 0, "Tasks done" + (p.tasks_done ? " (" + p.tasks_done + ")" : "")) + "</div>";
  }
  function listApps() {
    var q = appQ.trim().toLowerCase(), now = Date.now();
    var rows = data.apps.filter(function (a) {
      if (appF === "open" && OPEN_STAGES.indexOf(a.status) < 0) return false;
      if (appF === "due" && !(OPEN_STAGES.indexOf(a.status) >= 0 && a.next_step_at && new Date(a.next_step_at).getTime() < now + 864e5)) return false;
      if (["open", "due", "all"].indexOf(appF) < 0 && a.status !== appF) return false;
      if (!q) return true;
      return [a.full_name, a.phone, a.email, a.zip_code, a.vehicle_type, a.heard_from, a.notes, a.next_step].join(" ").toLowerCase().indexOf(q) >= 0;
    }).sort(function (x, y) {
      var dx = x.next_step_at ? new Date(x.next_step_at).getTime() : Infinity, dy = y.next_step_at ? new Date(y.next_step_at).getTime() : Infinity;
      return dx - dy || new Date(y.applied_at) - new Date(x.applied_at);
    });
    $("acount").textContent = rows.length + " shown";
    if (!rows.length) { $("alist").innerHTML = '<div class="card muted">' + (data.apps.length ? "Nobody here." : "No applications yet.") + "</div>"; return; }
    $("alist").innerHTML = rows.map(function (a) {
      var overdue = a.next_step_at && new Date(a.next_step_at).getTime() < now && OPEN_STAGES.indexOf(a.status) >= 0;
      var nxt = a.next_step || a.next_step_at ? '<span class="nextstep' + (overdue ? " late" : "") + '">' + (overdue ? "Overdue: " : (a.next_step_type === "interview" ? "Interview: " : a.next_step_type === "training" ? "Training: " : "Next: ")) + esc(a.next_step || "Follow up") + (a.next_step_at ? " · " + esc(fmtWhen(a.next_step_at)) : "") + "</span>" : "";
      return '<details class="app" data-id="' + a.id + '"' + (appOpen[a.id] ? " open" : "") + '><summary><span class="who2"><b>' + esc(a.full_name) + '</b> <span class="muted small">· ' + esc(a.phone) + " · applied " + fmtDate(a.applied_at) + "</span>" + (nxt ? "<br>" + nxt : "") + smsBadge(a) + "</span>" + badge(APP_STATUS, a.status) + "</summary>" +
        '<div class="appbody"><div class="stagebar">' + STAGES.slice(0, 9).map(function (st, i) { var cur = stageIdx(a.status); return '<span class="sb' + (i < cur && cur < 9 ? " done" : "") + (i === cur ? " cur" : "") + '" title="' + st[1] + '"></span>'; }).join("") + "</div>" +
        '<div class="grid2" style="margin-top:12px"><div>' +
          '<label style="margin-top:0">Stage</label><div class="hrow" style="gap:8px;align-items:center"><select data-stage="' + a.id + '">' + STAGES.map(function (st) { return '<option value="' + st[0] + '"' + (a.status === st[0] ? " selected" : "") + ">" + st[1] + "</option>"; }).join("") + "</select>" +
          (stageIdx(a.status) < 8 ? '<button class="btn sm" style="flex:0 0 auto" data-advance="' + a.id + '">Next stage →</button>' : "") + "</div>" +
          '<label>Next step</label><div class="hrow"><input type="text" data-nstext="' + a.id + '" placeholder="e.g. Interview call, Training at warehouse" value="' + esc(a.next_step || "") + '">' +
          '<select data-nstype="' + a.id + '" style="flex:0 0 auto;width:auto">' + NS_TYPES.map(function (t) { return '<option value="' + t[0] + '"' + ((a.next_step_type || guessType(a.status)) === t[0] ? " selected" : "") + ">" + t[1] + "</option>"; }).join("") + "</select></div>" +
          '<div class="hrow" style="gap:8px;margin-top:8px;align-items:center"><input type="datetime-local" data-nswhen="' + a.id + '" value="' + localInput(a.next_step_at) + '"><button class="btn ghost sm" style="flex:0 0 auto" data-nssave="' + a.id + '">Save</button><button class="link small" style="flex:0 0 auto" data-nsclear="' + a.id + '">Clear</button></div>' +
          '<label>Onboarding</label>' + checklist(a) +
          ((data.progress[a.id] || {}).on_team_list ? "" : (stageIdx(a.status) >= 4 && stageIdx(a.status) <= 8
            ? '<div class="addteam"><span class="small">Add to team list so their portal account is matched with this pay plan:</span><div class="hrow" style="gap:8px;margin-top:6px"><select data-tplan="' + a.id + '">' + planOptions("scale_100") + '</select><button class="btn sm" style="flex:0 0 auto" data-addteam="' + a.id + '">Add to team list</button></div></div>'
            : "")) +
          '<div class="toolbar" style="margin:14px 0 0"><a class="btn ghost sm" href="tel:' + esc(a.phone) + '">Call</a><a class="btn ghost sm" href="sms:' + esc(a.phone) + '">Text</a><a class="btn ghost sm" href="mailto:' + esc(a.email) + '">Email</a></div>' +
        "</div><div>" +
          '<label style="margin-top:0">Notes & history</label><div class="hrow" style="gap:8px"><input type="text" data-note="' + a.id + '" placeholder="Add a note (e.g. Left voicemail)"><button class="btn ghost sm" style="flex:0 0 auto" data-addnote="' + a.id + '">Add</button></div>' +
          '<div class="timeline" id="tl-' + a.id + '"><p class="tiny">Loading…</p></div>' +
        "</div></div>" + textsPanel(a) +
        '<details class="answers"><summary>Application answers</summary><dl class="kv" style="margin-top:10px"><dt>Email</dt><dd>' + esc(a.email) + "</dd><dt>Phone</dt><dd>" + esc(a.phone) + "</dd><dt>Home ZIP</dt><dd>" + esc(a.zip_code || "—") + "</dd>" +
        "<dt>Hours per week</dt><dd>" + esc(a.hours_per_week || a.max_hours || "—") + "</dd><dt>Days</dt><dd>" + esc(list(a.days_available)) + "</dd>" +
        "<dt>Times</dt><dd>" + esc(list(a.preferred_times)) + "</dd><dt>Earliest start</dt><dd>" + esc(a.start_date || "—") + "</dd>" +
        "<dt>Vehicle</dt><dd>" + esc(a.vehicle_type || yn(a.has_vehicle)) + "</dd><dt>License + insurance</dt><dd>" + yn(a.has_license_insurance) + "</dd>" +
        "<dt>Can lift 50+ lbs</dt><dd>" + yn(a.can_lift_50) + "</dd><dt>18 or older</dt><dd>" + yn(a.is_18_plus) + "</dd>" +
        "<dt>Heard about us</dt><dd>" + esc(a.heard_from || "—") + "</dd><dt>Anything else</dt><dd>" + esc(a.notes || "—") + "</dd>" +
        "<dt>Applied</dt><dd>" + esc(fmtDateTime(a.applied_at)) + "</dd></dl></details></div></details>";
    }).join("");
    var L = $("alist");
    L.querySelectorAll("details.app").forEach(function (d) {
      if (d.open) { loadTimeline(d.dataset.id); loadThread(d.dataset.id); }
      d.addEventListener("toggle", function () { appOpen[d.dataset.id] = d.open; if (d.open) { loadTimeline(d.dataset.id); loadThread(d.dataset.id); } });
    });
    bindTexts(L);
    async function upd(id, fields) {
      var r = await sb.from("job_applications").update(fields).eq("id", id).select().single();
      if (r.error) { alert("Could not save: " + r.error.message); return null; }
      data.apps = data.apps.map(function (a) { return a.id === id ? r.data : a; });
      appOpen[id] = true; refreshTabCounts(); drawApps(); return r.data;
    }
    function stageUpdate(a, st) {
      var u = { status: st, status_changed_at: new Date().toISOString() };
      if (st === "interview_scheduled") u.next_step_type = "interview";
      if (st === "training_scheduled") u.next_step_type = "training";
      return u;
    }
    L.querySelectorAll("select[data-stage]").forEach(function (sel) { sel.onchange = function () {
      var a = data.apps.filter(function (x) { return x.id === sel.dataset.stage; })[0]; upd(a.id, stageUpdate(a, sel.value));
    }; });
    L.querySelectorAll("[data-advance]").forEach(function (b) { b.onclick = function () {
      var a = data.apps.filter(function (x) { return x.id === b.dataset.advance; })[0], i = stageIdx(a.status);
      var nextSt = i >= 9 ? "contacted" : STAGES[Math.min(i + 1, 8)][0];
      upd(a.id, stageUpdate(a, nextSt));
    }; });
    L.querySelectorAll("[data-nssave]").forEach(function (b) { b.onclick = function () {
      var id = b.dataset.nssave, t = L.querySelector('[data-nstext="' + id + '"]').value.trim(), w = L.querySelector('[data-nswhen="' + id + '"]').value;
      var ty = L.querySelector('[data-nstype="' + id + '"]').value;
      upd(id, { next_step: t || null, next_step_at: fromLocalInput(w), next_step_type: (t || w) ? ty : null });
    }; });
    L.querySelectorAll("[data-nsclear]").forEach(function (b) { b.onclick = function () { upd(b.dataset.nsclear, { next_step: null, next_step_at: null, next_step_type: null }); }; });
    L.querySelectorAll("[data-addnote]").forEach(function (b) {
      var inp = L.querySelector('[data-note="' + b.dataset.addnote + '"]');
      var go = async function () {
        var t = inp.value.trim(); if (!t) return;
        var r = await sb.from("application_events").insert({ application_id: b.dataset.addnote, kind: "note", note: t });
        if (r.error) { alert("Could not add the note."); return; }
        inp.value = ""; loadTimeline(b.dataset.addnote);
      };
      b.onclick = go; inp.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); go(); } };
    });
    L.querySelectorAll("[data-addteam]").forEach(function (b) { b.onclick = async function () {
      var a = data.apps.filter(function (x) { return x.id === b.dataset.addteam; })[0];
      var plan = L.querySelector('[data-tplan="' + a.id + '"]').value;
      var r = await sb.from("roster_invites").insert({ email: a.email.trim().toLowerCase(), full_name: a.full_name, phone: a.phone || "", pay_plan: plan });
      if (r.error) { alert(r.error.code === "23505" ? "That email is already on the team list." : "Could not add: " + r.error.message); return; }
      await sb.from("application_events").insert({ application_id: a.id, kind: "note", note: "Added to team list (" + planLabel(plan) + ")" });
      await loadAll(); appOpen[a.id] = true; drawApps();
    }; });
  }
  // ---------- Texts (AI text interview) ----------
  var TI = { running: ["AI is interviewing", "ok"], handoff: ["Needs you", "warn"], done: ["AI interview finished", "ok"], stopped: ["AI stopped", ""] };
  async function loadSmsCounts() {
    data.sms = {};
    var r = await sb.from("sms_messages").select("application_id, direction, read_at").not("application_id", "is", null);
    (r.data || []).forEach(function (m) {
      var c = data.sms[m.application_id] = data.sms[m.application_id] || { n: 0, unread: 0 };
      c.n++; if (m.direction === "in" && !m.read_at) c.unread++;
    });
    if (!data.smsStatus) {
      var st = await sb.functions.invoke("sms", { body: { action: "status" } });
      data.smsStatus = st.data || { connected: false, ai: false };
    }
  }
  function smsBadge(a) {
    var c = (data.sms || {})[a.id] || {}, out = "";
    if (a.ti_status === "handoff") out += ' <span class="tibadge warn">Texts: needs you</span>';
    else if (a.ti_status === "running") out += ' <span class="tibadge ok">AI texting</span>';
    if (c.unread) out += ' <span class="tibadge new">' + c.unread + " new text" + (c.unread > 1 ? "s" : "") + "</span>";
    return out ? "<br>" + out : "";
  }
  function textsPanel(a) {
    var st = data.smsStatus || {}, ti = TI[a.ti_status], sum = a.ti_summary;
    var fitTxt = { strong: "Strong", possible: "Possible", concerns: "Some concerns", unclear: "Unclear yet" };
    var warn = !st.ai ? "The AI isn't connected yet (needs the Anthropic key). Nothing can run until it is." :
      !st.connected ? "Texting isn't connected yet, so only <b>practice runs</b> work: nothing is sent to anyone." : "";
    var running = a.ti_status === "running";
    return '<div class="texts" data-tid="' + a.id + '"><div class="texthead"><b>Texts</b>' + (ti ? ' <span class="tibadge ' + ti[1] + '">' + ti[0] + "</span>" : "") +
      (a.sms_opted_out ? ' <span class="tibadge warn">Replied STOP: can\'t text</span>' : "") + "</div>" +
      (a.ti_status === "handoff" && a.ti_handoff_reason ? '<p class="small tiwhy"><b>Why:</b> ' + esc(a.ti_handoff_reason) + " Reply below, or hand it back to the AI.</p>" : "") +
      (warn ? '<p class="tiny tiwarn">' + warn + "</p>" : "") +
      (sum ? '<div class="tisum"><div class="tiny" style="margin-bottom:4px"><b>AI summary for you</b> (never sent to them)' + (sum.fit ? " · Fit: <b>" + esc(fitTxt[sum.fit] || sum.fit) + "</b>" : "") + '</div><dl class="kv">' +
        "<dt>Must-haves</dt><dd>" + esc(sum.must_haves || "—") + "</dd><dt>Availability</dt><dd>" + esc(sum.availability || "—") + "</dd><dt>Notes</dt><dd>" + esc(sum.notes || "—") + "</dd></dl></div>" : "") +
      '<div class="thread" id="th-' + a.id + '"><p class="tiny">Loading…</p></div>' +
      '<div class="hrow" style="gap:8px;margin-top:8px"><textarea rows="2" data-smsbody="' + a.id + '" placeholder="' + (running ? "Typing here takes over from the AI" : "Write a text") + '"' + (a.sms_opted_out ? " disabled" : "") + '></textarea><button class="btn sm" style="flex:0 0 auto" data-smssend="' + a.id + '"' + (a.sms_opted_out ? " disabled" : "") + ">Send</button></div>" +
      '<div class="toolbar tibtns">' +
        (running ? '<button class="btn ghost sm" data-tistop="' + a.id + '">Stop the AI</button>'
          : a.ti_status === "handoff" || a.ti_status === "stopped" ? '<button class="btn ghost sm" data-tiresume="' + a.id + '">Hand back to the AI</button>'
          : a.ti_status === "done" ? '<span class="tiny">The AI interview is finished. You can keep texting them yourself above.</span>'
          : '<button class="btn sm" data-tistart="' + a.id + '"' + (a.sms_opted_out || !st.ai || !st.connected ? " disabled" : "") + ">Start AI text interview</button>") +
        (!a.ti_status ? '<button class="btn ghost sm" data-tipractice="' + a.id + '"' + (!st.ai ? " disabled" : "") + ">Practice run (sends nothing)</button>" : "") +
      "</div>" +
      '<div class="tisim" data-simbox="' + a.id + '" hidden><span class="tiny">Practice: type what the applicant might reply. Nothing is texted.</span><div class="hrow" style="gap:8px;margin-top:6px"><input type="text" data-simbody="' + a.id + '" placeholder="e.g. Yes now works!"><button class="btn ghost sm" style="flex:0 0 auto" data-simsend="' + a.id + '">Reply as them</button></div></div>' +
      '<div class="error" data-smserr="' + a.id + '"></div></div>';
  }
  function tiSettingsHtml() {
    var t = (data.settings && data.settings.text_interview) || {};
    return '<details class="card guide" id="tiSet"><summary><b>AI text interview settings</b></summary>' +
      '<p class="small muted">The AI sends this first text, then reads each reply and writes the next one. It asks your interview questions (above), checks the must-haves, answers questions from the job details, and writes a summary on the applicant\'s card. It never hires or turns anyone down, and if someone asks whether they\'re texting a bot, it says it\'s AI-assisted and offers a person.</p>' +
      '<label>First text</label><textarea rows="5" id="tiIntro" placeholder="Leave empty to use the standard text"></textarea><p class="tiny">{first} becomes their first name. Keep “VOS Logistics” and “Reply STOP to opt out”: phone carriers require them.</p>' +
      '<label>Extra instructions for the AI (optional)</label><textarea rows="3" id="tiNotes" placeholder="e.g. Mention we\'re hiring most for early-morning shifts."></textarea>' +
      '<div class="hrow" style="margin-top:8px"><span class="small" id="tiMsg"></span><button class="btn sm" style="flex:0 0 auto" id="tiSave">Save</button></div></details>';
  }
  async function bindTiSettings() {
    var box = $("tiSet"); if (!box) return;
    var t = (data.settings && data.settings.text_interview) || {};
    $("tiNotes").value = t.ai_notes || "";
    box.addEventListener("toggle", async function () {
      if (!box.open || $("tiIntro").value) return;
      var r = await sb.functions.invoke("sms", { body: { action: "script" } });
      if (r.data) $("tiIntro").value = (t.intro || r.data.defaults.intro);
    });
    $("tiSave").onclick = async function () {
      var intro = $("tiIntro").value.trim(), m = $("tiMsg");
      if (intro && (!/VOS/i.test(intro) || !/STOP/.test(intro))) { m.textContent = "Please keep “VOS” and “Reply STOP to opt out” in the first text."; return; }
      var r = await sb.from("portal_settings").update({ text_interview: { intro: intro || undefined, ai_notes: $("tiNotes").value.trim() }, updated_at: new Date().toISOString() }).eq("id", true).select().single();
      if (r.error) { m.textContent = "Could not save: " + r.error.message; return; }
      data.settings = r.data; m.textContent = "Saved ✓";
    };
  }
  var threadTimers = {}, practice = {};
  async function loadThread(id) {
    var box = $("th-" + id); if (!box) return;
    var r = await sb.from("sms_messages").select("*").eq("application_id", id).order("created_at");
    var ms = r.data || [];
    if (ms.some(function (m) { return m.status === "simulated"; })) practice[id] = true;
    var sim = document.querySelector('[data-simbox="' + id + '"]'), a = data.apps.filter(function (x) { return x.id === id; })[0];
    if (sim) sim.hidden = !(practice[id] && a && a.ti_status === "running");
    box.innerHTML = ms.length ? ms.map(function (m) {
      var who = m.direction === "in" ? "Them" : m.auto ? "AI" : "You";
      var st = m.status === "simulated" ? "practice" : m.error ? "not delivered" : m.direction === "out" && m.status && m.status !== "delivered" ? m.status : "";
      return '<div class="bub ' + m.direction + (m.auto ? " ai" : "") + '"><div>' + esc(m.body) + '</div><div class="tiny">' + who + " · " + esc(fmtDateTime(m.created_at)) + (st ? " · " + esc(st) : "") + (m.error ? ' <span title="' + esc(m.error) + '">ⓘ</span>' : "") + "</div></div>";
    }).join("") : '<p class="tiny">No texts yet.</p>';
    box.scrollTop = box.scrollHeight;
    if (ms.some(function (m) { return m.direction === "in" && !m.read_at; })) {
      await sb.functions.invoke("sms", { body: { action: "mark_read", application_id: id } });
      if (data.sms && data.sms[id]) data.sms[id].unread = 0;
    }
    clearTimeout(threadTimers[id]);
    threadTimers[id] = setTimeout(async function () {
      var d = document.querySelector('details.app[data-id="' + id + '"]');
      if (!d || !d.open || tab !== "apps") return;
      var before = a && a.ti_status, n = ms.length;
      var cur = await sb.from("job_applications").select("*").eq("id", id).single();
      var c2 = await sb.from("sms_messages").select("id", { count: "exact", head: true }).eq("application_id", id);
      if (cur.data && (cur.data.ti_status !== before || (c2.count || 0) !== n)) { data.apps = data.apps.map(function (x) { return x.id === id ? cur.data : x; }); appOpen[id] = true; drawApps(); }
      else loadThread(id);
    }, 12000);
  }
  function bindTexts(L) {
    var err = function (id, m) { var e = L.querySelector('[data-smserr="' + id + '"]'); if (e) e.textContent = m || ""; };
    var call = async function (id, body, btn) {
      err(id, ""); if (btn) { btn.disabled = true; btn.dataset.t = btn.textContent; btn.textContent = "Working…"; }
      var r = await sb.functions.invoke("sms", { body: Object.assign({ application_id: id }, body) });
      if (btn) { btn.disabled = false; btn.textContent = btn.dataset.t; }
      if (r.error) { var m = r.error.message; try { var j = await r.error.context.json(); m = j.error || m; } catch (e) {} return { error: m }; }
      return r.data || {};
    };
    var refresh = async function (id) {
      var cur = await sb.from("job_applications").select("*").eq("id", id).single();
      if (cur.data) data.apps = data.apps.map(function (x) { return x.id === id ? cur.data : x; });
      appOpen[id] = true; await drawApps();
    };
    L.querySelectorAll("[data-smssend]").forEach(function (b) { b.onclick = async function () {
      var id = b.dataset.smssend, t = L.querySelector('[data-smsbody="' + id + '"]'), a = data.apps.filter(function (x) { return x.id === id; })[0];
      if (!t.value.trim()) return;
      var res = await call(id, { action: "send", body: t.value, simulate: !!practice[id] }, b);
      if (res.error) { err(id, res.error); return; }
      t.value = ""; if (a.ti_status === "running") refresh(id); else loadThread(id);
    }; });
    var start = async function (b, sim) {
      var id = b.dataset.tistart || b.dataset.tipractice, a = data.apps.filter(function (x) { return x.id === id; })[0];
      var body = { action: "start", simulate: sim };
      if (!a.sms_consent && !sim) {
        if (!confirm(a.full_name + " didn't tick the box agreeing to texts on the job page.\n\nOnly start if they've told you (by phone, email or in person) that texting them is OK. Has " + a.full_name.split(" ")[0] + " agreed to get texts from VOS?")) return;
        body.consent_confirmed = true;
      }
      if (sim) body.consent_confirmed = true;
      if (!sim && !confirm("Text " + a.full_name + " at " + a.phone + " now? The AI will run the first interview and reply to them automatically.")) return;
      var res = await call(id, body, b);
      if (res.error) { err(id, res.error === "needs_consent" ? "They need to agree to texts first." : res.error); return; }
      practice[id] = sim; refresh(id);
    };
    L.querySelectorAll("[data-tistart]").forEach(function (b) { b.onclick = function () { start(b, false); }; });
    L.querySelectorAll("[data-tipractice]").forEach(function (b) { b.onclick = function () { start(b, true); }; });
    L.querySelectorAll("[data-tistop]").forEach(function (b) { b.onclick = async function () {
      var res = await call(b.dataset.tistop, { action: "stop" }, b); if (res.error) err(b.dataset.tistop, res.error); else refresh(b.dataset.tistop);
    }; });
    L.querySelectorAll("[data-tiresume]").forEach(function (b) { b.onclick = async function () {
      var id = b.dataset.tiresume;
      var res = await call(id, { action: "resume", simulate: !!practice[id] }, b); if (res.error) err(id, res.error); else refresh(id);
    }; });
    L.querySelectorAll("[data-simsend]").forEach(function (b) {
      var id = b.dataset.simsend, inp = L.querySelector('[data-simbody="' + id + '"]');
      var go = async function () {
        if (!inp.value.trim()) return;
        var box = $("th-" + id); if (box) box.insertAdjacentHTML("beforeend", '<div class="bub in"><div>' + esc(inp.value) + '</div><div class="tiny">Them · practice</div></div><p class="tiny" id="typing-' + id + '">The AI is writing…</p>');
        var res = await call(id, { action: "simulate_reply", body: inp.value }, b);
        if (res.error) { err(id, res.error); return; }
        inp.value = ""; refresh(id);
      };
      b.onclick = go; inp.onkeydown = function (e) { if (e.key === "Enter") { e.preventDefault(); go(); } };
    });
  }
  async function loadTimeline(id) {
    var box = $("tl-" + id); if (!box) return;
    var r = await sb.from("application_events").select("*").eq("application_id", id).order("at", { ascending: false });
    var ev = r.data || [];
    box.innerHTML = ev.length ? ev.map(function (e) {
      var what = e.kind === "applied" ? "Applied on the job page" : e.kind === "stage" ? "Stage → <b>" + esc((APP_STATUS[e.stage] || [e.stage])[0]) + "</b>" : e.kind === "next_step" ? "Next step: " + esc(e.note) : esc(e.note);
      return '<div class="ev ' + e.kind + '"><div class="evt">' + what + '</div><div class="tiny">' + esc(fmtDateTime(e.at)) + (e.by_name ? " · " + esc(e.by_name) : "") + "</div></div>";
    }).join("") : '<p class="tiny">No history yet.</p>';
  }
  function refreshTabCounts() {
    var pending = data.assoc.filter(function (a) { return a.status === "pending"; }).length;
    var newApps = data.apps.filter(function (a) { return a.status === "new"; }).length;
    $("mainTabs").querySelectorAll("button").forEach(function (b) {
      var c = b.querySelector(".count"); var n = b.dataset.t === "apps" ? newApps : b.dataset.t === "roster" ? pending : 0;
      if (c) { if (n) c.textContent = n; else c.remove(); } else if (n) { var s = document.createElement("span"); s.className = "count"; s.textContent = n; b.appendChild(s); }
    });
  }

  // ---------- Associates / roster ----------
  var rosterQ = "";
  function waiverFor(uid) { return data.waivers.filter(function (w) { return w.user_id === uid; })[0] || null; }
  function drawRoster() {
    var v = $("view");
    var pend = data.assoc.filter(function (a) { return a.status === "pending"; });
    var h = "";
    if (pend.length) {
      h += '<div class="card warn"><h2>Account requests (' + pend.length + ")</h2>" +
        '<p class="small muted">Check it\'s really them (for example, text them) before approving. Anyone can sign up with any email address.</p><ul class="list">' + pend.map(function (a) {
        var m = data.matches[a.user_id] || {};
        var match = m.on_list
          ? '<span class="badge green">On team list as ' + esc(m.list_name) + "</span>"
          : '<span class="badge amber">Not on team list</span>';
        return '<li style="flex-wrap:wrap"><span><b>' + esc(a.full_name) + "</b> " + match + '<br><span class="small muted">Login: ' + esc(m.login_email || a.email) + " · " + esc(a.phone) + " · requested " + fmtDate(a.created_at) + "</span></span>" +
          '<span class="toolbar" style="margin:0;flex-wrap:nowrap"><select data-reqplan="' + a.user_id + '" title="Pay plan">' + planOptions(m.on_list ? m.list_plan : "scale_100") + "</select>" +
          '<button class="btn sm" data-approve="' + a.user_id + '">Approve</button><button class="btn danger sm" data-decline="' + a.user_id + '">Decline</button></span></li>';
      }).join("") + "</ul></div>";
    }
    h += '<div class="rstats" id="rstats"></div>' +
      '<div class="card rostercard"><div class="toolbar" style="margin:0 0 12px"><input type="search" id="rq" placeholder="Search name, phone, email…" value="' + esc(rosterQ) + '"></div>' +
      '<div class="pipe" id="rfilters" style="margin-bottom:6px"></div><div id="rtable"></div></div>';
    v.innerHTML = h;
    v.querySelectorAll("[data-approve]").forEach(function (b) { b.onclick = function () {
      var sel = v.querySelector('select[data-reqplan="' + b.dataset.approve + '"]');
      setStatus(b.dataset.approve, "approved", sel ? sel.value : null);
    }; });
    v.querySelectorAll("[data-decline]").forEach(function (b) { b.onclick = function () { if (confirm("Decline this account? They won't be able to see the schedule.")) setStatus(b.dataset.decline, "declined"); }; });
    $("rq").oninput = function () { rosterQ = this.value; rosterTable(); };
    rosterTable();
    loadRosterActivity();
  }
  var rosterF = "all", rosterOpen = {}, rosterAct = null;
  async function loadRosterActivity() {
    var today = iso(new Date());
    var r = await Promise.all([
      sb.from("shift_signups").select("user_id,slot_id").gte("slot_id", today),
      sb.from("payroll_entries").select("email,lime_name,tasks,week_start,actual_pay,bonus,bonus_note"),
      sb.from("lime_names").select("lime_name,email"),
      sb.from("payroll_weeks").select("week_start,week_end").order("week_start", { ascending: false })
    ]);
    var up = {}, tasks = {}, lastWeek = {}, pay = {};
    (r[0].data || []).forEach(function (x) { up[x.user_id] = (up[x.user_id] || 0) + 1; });
    (r[1].data || []).forEach(function (x) {
      tasks[x.email] = (tasks[x.email] || 0) + x.tasks;
      if (!lastWeek[x.email] || x.week_start > lastWeek[x.email]) lastWeek[x.email] = x.week_start;
      (pay[x.email] = pay[x.email] || []).push(x);
    });
    var ends = {}; (r[3].data || []).forEach(function (w) { ends[w.week_start] = w.week_end; });
    var limeOf = {}; (r[2].data || []).forEach(function (l) { if (!limeOf[l.email]) limeOf[l.email] = l.lime_name; });
    rosterAct = { up: up, tasks: tasks, lastWeek: lastWeek, pay: pay, ends: ends, weeks: r[3].data || [], limeOf: limeOf, latest: (r[3].data || [])[0] || null };
    if (tab === "roster" && $("rtable")) rosterTable();
  }
  function earningsFor(a, login) {
    if (!rosterAct) return null;
    var emails = [login].concat(data.invites.filter(function (i) { return i.claimed_by === a.user_id; }).map(function (i) { return i.email; }));
    var seen = {}, rows = [];
    emails.forEach(function (e) { if (e && !seen[e]) { seen[e] = 1; rows = rows.concat(rosterAct.pay[e] || []); } });
    var today = austinDay(new Date()), ym = today.slice(0, 7), y = today.slice(0, 4), L = rosterAct.latest;
    var sum = function (f) { return rows.filter(f).reduce(function (t, x) { return t + Number(x.actual_pay); }, 0); };
    // A week counts toward the month/year it ends in (it's paid the following Wednesday).
    var end = function (x) { return rosterAct.ends[x.week_start] || x.week_start; };
    var lw = L ? rows.filter(function (x) { return x.week_start === L.week_start; }) : [];
    return {
      rows: rows, emails: emails.filter(Boolean),
      latest: L, week: lw.reduce(function (t, x) { return t + Number(x.actual_pay); }, 0), weekTasks: lw.reduce(function (t, x) { return t + x.tasks; }, 0),
      month: sum(function (x) { return end(x).slice(0, 7) === ym; }), monthName: ["January","February","March","April","May","June","July","August","September","October","November","December"][+ym.slice(5, 7) - 1],
      ytd: sum(function (x) { return end(x).slice(0, 4) === y; }), year: y,
      ytdBonus: rows.filter(function (x) { return end(x).slice(0, 4) === y; }).reduce(function (t, x) { return t + Number(x.bonus || 0); }, 0)
    };
  }
  function rosterState(a) {
    var w = waiverFor(a.user_id);
    if (a.status === "declined") return "removed";
    if (!w || w.pay_plan !== a.pay_plan || w.waiver_version !== VOS.AGREEMENT_VERSION) return "needs";
    return "active";
  }
  function initials(n) { var p = String(n || "").replace(/[^A-Za-z\s'-]/g, " ").trim().split(/\s+/).filter(Boolean); if (!p.length) return "?"; return (p[0][0] + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase(); }
  function rosterTable() {
    var q = rosterQ.trim().toLowerCase();
    var everyone = data.assoc.filter(function (a) { return a.status !== "pending"; });
    var isAdm = function (a) { return data.admins.indexOf(a.user_id) >= 0; };
    var counts = { all: everyone.length, active: 0, needs: 0, admins: 0, removed: 0 };
    everyone.forEach(function (a) { counts[rosterState(a)]++; if (isAdm(a)) counts.admins++; });
    $("rstats").innerHTML =
      '<div class="rstat"><b>' + counts.all + '</b><span>Associates</span></div>' +
      '<div class="rstat ok"><b>' + counts.active + '</b><span>Active</span></div>' +
      '<div class="rstat warn"><b>' + counts.needs + '</b><span>Need to sign</span></div>' +
      '<div class="rstat"><b>' + counts.admins + '</b><span>Admins</span></div>';
    var F = [["all", "All"], ["active", "Active"], ["needs", "Needs agreement"], ["admins", "Admins"], ["removed", "Removed"]];
    $("rfilters").innerHTML = F.map(function (f) {
      if (f[0] === "removed" && !counts.removed && rosterF !== "removed") return "";
      return '<button class="pstage' + (rosterF === f[0] ? " on" : "") + '" data-rf="' + f[0] + '">' + f[1] + " <b>" + counts[f[0]] + "</b></button>";
    }).join("");
    $("rfilters").querySelectorAll("[data-rf]").forEach(function (b) { b.onclick = function () { rosterF = b.dataset.rf; rosterTable(); }; });
    var rows = everyone.filter(function (a) {
      if (rosterF === "admins" && !isAdm(a)) return false;
      if (["active", "needs", "removed"].indexOf(rosterF) >= 0 && rosterState(a) !== rosterF) return false;
      var m = data.matches[a.user_id] || {};
      return !q || [a.full_name, a.phone, a.email, m.login_email].join(" ").toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) { return a.full_name.localeCompare(b.full_name); });
    if (!rows.length) { $("rtable").innerHTML = '<p class="muted" style="padding:14px 2px">' + (everyone.length ? "Nobody matches." : "No associates yet.") + "</p>"; return; }
    var letter = "", html = "";
    rows.forEach(function (a) {
      var L = (a.full_name.trim()[0] || "#").toUpperCase();
      if (L !== letter) { letter = L; html += '<div class="rletter">' + esc(L) + "</div>"; }
      var w = waiverFor(a.user_id), st = rosterState(a), m = data.matches[a.user_id] || {};
      var login = (m.login_email || a.email || "").toLowerCase();
      var tags = (st === "active" ? '<span class="badge green">Agreement signed</span>' : st === "needs" ? '<span class="badge amber">' + (w ? "Needs to re-sign" : "Needs to sign") + "</span>" : '<span class="badge red">Access removed</span>') +
        (st === "active" && !data.w9[a.user_id] ? '<span class="badge amber">W-9 missing</span>' : st === "active" && data.w9[a.user_id].form_rev !== VOS.W9_REV ? '<span class="badge amber">W-9 outdated</span>' : "") +
        '<span class="badge">' + esc(planLabel(a.pay_plan)) + "</span>" + (isAdm(a) ? '<span class="badge blue">Admin</span>' : "");
      var act = rosterAct ? { up: rosterAct.up[a.user_id] || 0, tasks: rosterAct.tasks[login] || 0, last: rosterAct.lastWeek[login] } : null;
      html += '<details class="rperson" data-uid="' + a.user_id + '"' + (rosterOpen[a.user_id] ? " open" : "") + ">" +
        '<summary><span class="avatar ' + st + '">' + esc(initials(a.full_name)) + '</span><span class="rwho"><b>' + esc(a.full_name) + '</b><span class="rsub">' + esc(a.phone || "No phone") + " · " + esc(a.email || login) + '</span></span><span class="rtags">' + tags + "</span></summary>" +
        '<div class="rbody">' +
          '<div class="rsec"><h4>Contact</h4><div class="toolbar" style="margin:0">' +
            (a.phone ? '<a class="btn ghost sm" href="tel:' + esc(a.phone) + '">Call ' + esc(a.phone) + '</a><a class="btn ghost sm" href="sms:' + esc(a.phone) + '">Text</a>' : "") +
            (a.email ? '<a class="btn ghost sm" href="mailto:' + esc(a.email) + '">Email</a>' : "") + "</div>" +
            '<p class="tiny" style="margin-top:6px">Logs in with ' + esc(login) + " · joined " + fmtDate(a.created_at) + "</p></div>" +
          '<div class="rsec"><h4>Pay plan</h4><select data-plan="' + a.user_id + '" style="max-width:320px">' + planOptions(a.pay_plan) + '</select><p class="tiny" style="margin-top:6px">' + esc(planTiers(a.pay_plan)) + "</p></div>" +
          (function () {
            var e = earningsFor(a, login);
            if (!e) return '<div class="rsec"><h4>Earnings</h4><p class="tiny">Loading…</p></div>';
            var wl = e.latest ? weekLabel(e.latest.week_start, e.latest.week_end).replace(/, \d{4}$/, "") : "";
            return '<div class="rsec rearn"><h4>Earnings <span class="tiny">(actual pay)</span></h4><div class="earn3">' +
              '<div><span>Latest week</span><b>' + money(e.week) + '</b><em>' + (e.latest ? esc(wl) + " · " + e.weekTasks + " tasks" : "No weeks uploaded yet") + "</em></div>" +
              '<div><span>This month</span><b>' + money(e.month) + "</b><em>" + esc(e.monthName) + "</em></div>" +
              '<div><span>Year to date</span><b>' + money(e.ytd) + "</b><em>" + esc(e.year) + (e.ytdBonus ? " · includes " + (e.ytdBonus < 0 ? "−" : "") + money(Math.abs(e.ytdBonus)) + " bonus" : "") + "</em></div></div></div>";
          })() +
          (function () {
            var e = earningsFor(a, login); if (!e) return "";
            var sg = function (n) { return (n < 0 ? "−" : "+") + money(Math.abs(n)); };
            var bl = e.rows.filter(function (x) { return +x.bonus; }).sort(function (p, q) { return q.week_start.localeCompare(p.week_start); });
            var tot = bl.reduce(function (t, x) { return t + Number(x.bonus); }, 0);
            return '<div class="rsec"><h4>Bonuses' + (bl.length ? ' <span class="tiny">(total ' + sg(tot) + ")</span>" : "") + "</h4>" +
              (bl.length ? '<table class="small" style="margin:0 0 8px"><tbody>' + bl.map(function (x) {
                return "<tr><td>" + esc(weekLabel(x.week_start, rosterAct.ends[x.week_start] || x.week_start).replace(/, \d{4}$/, "")) + '</td><td class="num"><b>' + sg(+x.bonus) + '</b></td><td class="tiny">' + esc(x.bonus_note || "") + "</td></tr>"; }).join("") + "</tbody></table>"
                : '<p class="tiny" style="margin:0 0 8px">No bonuses yet.</p>') +
              (rosterAct.weeks.length ? '<div class="hrow" style="gap:6px;flex-wrap:wrap"><select data-bnw="' + a.user_id + '" style="max-width:200px">' + rosterAct.weeks.map(function (w) { return '<option value="' + w.week_start + '">' + esc(weekLabel(w.week_start, w.week_end)) + "</option>"; }).join("") + "</select>" +
                '<input type="number" step="0.01" placeholder="Amount $" data-bna="' + a.user_id + '" style="max-width:120px"><input type="text" maxlength="120" placeholder="Reason (they see this)" data-bnn="' + a.user_id + '" style="max-width:220px">' +
                '<button class="btn sm" data-bnadd="' + a.user_id + '" data-login="' + esc(login) + '">Add bonus</button></div><p class="tiny" style="margin-top:4px">Adds to their pay for that week. Use a negative amount for a deduction.</p>'
                : '<p class="tiny">Upload a Lime week first to add a bonus.</p>') + "</div>";
          })() +
          '<div class="rsec"><h4>Documents</h4>' + (w
            ? '<p class="small" style="margin:0 0 6px">' + (st === "needs" ? '<b class="warnt">' + (w.pay_plan !== a.pay_plan ? "Signed under an older pay plan" : "Signed an older version of the agreement") + "</b> on " : "Signed ") + esc(fmtDate(w.signed_at)) + '</p>' + (w.home_address ? '<p class="small" style="margin:0 0 6px">Home address: ' + esc(w.home_address) + "</p>" : "") +
              '<p class="small" style="margin:0 0 6px">DL / ID #: <span class="mono">' + esc(VosVault.mask(w.id_number)) + "</span>" + (w.id_number_enc ? ' <button class="linkbtn" data-dl="' + esc(w.id) + '">Show</button>' : ' <span class="tiny muted">(not encrypted yet)</span>') + "</p>" +
              '<button class="btn ghost sm" data-wpdf="' + esc(w.pdf_path) + '" data-n="' + esc(a.full_name) + '">Download signed PDF</button>'
            : '<p class="small" style="margin:0">Not signed yet. They\'ll be asked to sign when they log in.</p>') +
            '<div class="toolbar" style="margin:10px 0 0;gap:6px">' + idButtons(a.user_id) + "</div>" +
            (data.ids[a.user_id] ? '<p class="tiny" style="margin-top:4px">ID uploaded ' + esc(fmtDate(data.ids[a.user_id].uploaded_at)) + "</p>" : "") +
            '<div class="toolbar" style="margin:10px 0 0;gap:6px">' + w9Button(a.user_id) + "</div>" + w9Line(a.user_id) + consentLine(a.user_id) + "</div>" +
          '<div class="rsec"><h4>Activity</h4>' + (act
            ? '<div class="ract"><div><b>' + act.up + '</b><span>upcoming shift' + (act.up === 1 ? "" : "s") + '</span></div><div><b>' + act.tasks + '</b><span>tasks on payroll</span></div><div><b>' + (act.last ? esc(fmtDate(act.last + "T12:00:00")) : "—") + "</b><span>last week worked</span></div></div>"
            : '<p class="tiny">Loading…</p>') + "</div>" +
          '<div class="rsec"><h4>Actions</h4><div class="toolbar" style="margin:0">' +
            '<button class="btn ghost sm" data-pw="' + a.user_id + '" data-n="' + esc(a.full_name) + '">Set temporary password</button>' +
            (isAdm(a) ? '<button class="btn ghost sm" data-unadmin="' + a.user_id + '" data-n="' + esc(a.full_name) + '">Remove admin</button>'
              : (a.status === "approved" ? '<button class="btn ghost sm" data-mkadmin="' + a.user_id + '" data-n="' + esc(a.full_name) + '">Make admin</button>' : "")) +
            (a.status === "approved" ? '<button class="btn danger sm" data-revoke="' + a.user_id + '">Remove access</button>' : '<button class="btn sm" data-reapprove="' + a.user_id + '">Restore access</button>') +
          "</div></div>" +
        "</div></details>";
    });
    $("rtable").innerHTML = html;
    var T = $("rtable");
    T.querySelectorAll("details.rperson").forEach(function (d) { d.addEventListener("toggle", function () { rosterOpen[d.dataset.uid] = d.open; }); });
    T.querySelectorAll("[data-wpdf]").forEach(function (b) { b.onclick = function () {
      openFile("waivers", b.dataset.wpdf, "VOS_Logistics_Agreement_and_Waiver_" + b.dataset.n.replace(/[^a-z0-9]+/gi, "_") + ".pdf", "save");
    }; });
    T.querySelectorAll("[data-dl]").forEach(function (b) { b.onclick = async function () {
      var w = data.waivers.filter(function (x) { return x.id === b.dataset.dl; })[0];
      try { await ensureUnlocked(); b.previousElementSibling.textContent = await VosVault.decryptText(w.id_number_enc); b.remove(); }
      catch (e) { if (e && e.code !== "cancelled") alert("Could not unlock that number."); }
    }; });
    T.querySelectorAll("[data-bnadd]").forEach(function (b) { b.onclick = async function () {
      var uid = b.dataset.bnadd, a = data.assoc.filter(function (x) { return x.user_id === uid; })[0];
      var ws = T.querySelector('[data-bnw="' + uid + '"]').value, amt = Math.round((+T.querySelector('[data-bna="' + uid + '"]').value || 0) * 100) / 100, note = T.querySelector('[data-bnn="' + uid + '"]').value.trim();
      if (!amt) { alert("Enter an amount."); return; }
      var e = earningsFor(a, b.dataset.login);
      var inWeek = e.rows.filter(function (x) { return x.week_start === ws; })[0];
      var email = inWeek ? inWeek.email : (e.rows[0] ? e.rows[0].email : e.emails.filter(function (m) { return rosterAct.limeOf[m]; })[0] || b.dataset.login);
      var lime = inWeek ? inWeek.lime_name : (rosterAct.limeOf[email] || (e.rows[0] && e.rows[0].lime_name) || "bonus:" + email);
      b.disabled = true;
      var x = await addBonus(ws, lime, email, amt, note);
      b.disabled = false;
      if (x.error) { alert("Could not save: " + x.error.message); return; }
      rosterOpen[uid] = true; await loadRosterActivity();
    }; });
    T.querySelectorAll("[data-revoke]").forEach(function (b) { b.onclick = function () { if (confirm("Remove this associate's access to the schedule? Their existing sign-ups stay until you remove them.")) setStatus(b.dataset.revoke, "declined"); }; });
    T.querySelectorAll("[data-mkadmin],[data-unadmin]").forEach(function (b) {
      b.onclick = async function () {
        var make = !!b.dataset.mkadmin, uid = b.dataset.mkadmin || b.dataset.unadmin;
        var msg = make
          ? "Make " + b.dataset.n + " an admin?\n\nThey'll see everything in /admin: applications, associates, pay plans, payroll, referrals and waivers. Only do this if you're sure this account really belongs to them."
          : "Remove admin access from " + b.dataset.n + "?";
        if (!confirm(msg)) return;
        var r = await sb.rpc("admin_set_admin", { target: uid, make: make });
        if (r.error) { alert(/self/.test(r.error.message) ? "You can't remove your own admin access." : "Could not change admin access."); return; }
        await loadAll(); draw();
      };
    });
    T.querySelectorAll("[data-pw]").forEach(function (b) {
      b.onclick = async function () {
        var words = ["Battery", "Scooter", "Charger", "Volt", "Lime", "Austin"];
        var suggestion = words[Math.floor(Math.random() * words.length)] + "-" + (1000 + Math.floor(Math.random() * 9000));
        var pw = prompt("Set a temporary password for " + b.dataset.n + " (8+ characters).\nText it to them; they can change it under My details.", suggestion);
        if (pw === null) return;
        if (pw.length < 8) { alert("Password must be at least 8 characters."); return; }
        var r = await sb.rpc("admin_set_password", { target: b.dataset.pw, new_password: pw });
        if (r.error) { alert("Could not set the password."); return; }
        alert("Done. " + b.dataset.n + "'s temporary password is: " + pw);
      };
    });
    T.querySelectorAll("select[data-plan]").forEach(function (sel) {
      var before = sel.value;
      sel.onchange = async function () {
        var w = waiverFor(sel.dataset.plan);
        if (w && !confirm("Change this pay plan to: " + planTiers(sel.value) + "?\n\nThey'll be asked to sign an updated agreement before booking more shifts.")) { sel.value = before; return; }
        var r = await sb.from("associates").update({ pay_plan: sel.value }).eq("user_id", sel.dataset.plan).select().single();
        if (r.error || r.data.pay_plan !== sel.value) { alert("Could not change the pay plan."); sel.value = before; return; }
        data.assoc = data.assoc.map(function (a) { return a.user_id === r.data.user_id ? r.data : a; });
        rosterOpen[r.data.user_id] = true; rosterTable();
      };
    });
    T.querySelectorAll("[data-reapprove]").forEach(function (b) { b.onclick = function () { setStatus(b.dataset.reapprove, "approved"); }; });
  }
  async function setStatus(uid, st, plan) {
    var r = await sb.from("associates").update({ status: st }).eq("user_id", uid).select().single();
    // On approval the database applies the team-list plan; if you picked a different one, save that too.
    if (!r.error && plan && r.data.pay_plan !== plan) r = await sb.from("associates").update({ pay_plan: plan }).eq("user_id", uid).select().single();
    if (r.error) { alert("Could not update the account."); return; }
    await loadAll();
    draw();
  }

  // ---------- Team list (pre-approved emails) ----------
  var teamQ = "";
  function drawTeam() {
    var v = $("view");
    v.innerHTML = '<div class="card"><h2>Pre-approved team list</h2><p class="small muted">When someone signs up with an email on this list, they get this pay plan automatically. Everyone else who signs up gets Scale A. Pay plans are private: each person only ever sees their own.</p>' +
      '<div class="toolbar"><input type="search" id="tq" placeholder="Search name, phone, email…" value="' + esc(teamQ) + '"><span class="muted small" id="tcount"></span></div><div class="tablewrap" id="ttable"></div></div>' +
      '<div class="card" id="srcCard"><h2>Where people came from</h2><p class="small muted">Set "Came from" for each person in the list above. Tasks, Lime pay and VOS cut are all-time totals from payroll.</p><div class="tablewrap" id="srcTable"><p class="muted">Loading…</p></div></div>' +
      '<div class="card"><h2>Add someone</h2><form id="addInv" novalidate><div class="row"><div><label for="inName">Full name</label><input type="text" id="inName" maxlength="80"></div>' +
      '<div><label for="inEmail">Email</label><input type="email" id="inEmail"></div><div><label for="inPhone">Phone</label><input type="tel" id="inPhone" maxlength="30"></div></div>' +
      '<label for="inPlan">Pay plan</label><select id="inPlan" style="max-width:340px">' + planOptions("scale_100") + "</select>" +
      '<p class="small muted" id="inTiers" style="margin-top:6px"></p><button class="btn" id="inBtn">Add to team list</button><div class="error" id="inErr"></div></form></div>' +
      '<div class="card"><h2>Pay plans</h2><ul class="list">' + data.plans.map(function (p) { return "<li><b>" + esc(p.label) + '</b><span class="small muted">' + esc(planTiers(p.code)) + "</span></li>"; }).join("") + "</ul></div>";
    var showTiers = function () { $("inTiers").textContent = planTiers($("inPlan").value); };
    $("inPlan").onchange = showTiers; showTiers();
    $("tq").oninput = function () { teamQ = this.value; teamTable(); };
    $("addInv").onsubmit = async function (e) {
      e.preventDefault();
      var err = $("inErr"); err.className = "error"; err.textContent = "";
      var row = { full_name: $("inName").value.trim(), email: $("inEmail").value.trim().toLowerCase(), phone: $("inPhone").value.trim(), pay_plan: $("inPlan").value };
      if (!row.full_name) { err.textContent = "Please enter a name."; return; }
      if (!/^\S+@\S+\.\S+$/.test(row.email)) { err.textContent = "Please enter a valid email."; return; }
      var r = await sb.from("roster_invites").insert(row).select().single();
      if (r.error) { err.textContent = r.error.code === "23505" ? "That email is already on the list." : "Could not add: " + r.error.message; return; }
      await loadAll(); draw();
    };
    teamTable();
    sb.rpc("admin_team_production").then(function (r) { data.prod = r.data || []; if ($("srcTable")) sourceTable(); });
  }
  var SOURCES = ["Indeed", "Craigslist", "Referral", "Jeff's network"];
  function sourceList() {
    var all = SOURCES.slice();
    data.invites.forEach(function (i) { if (i.source && all.indexOf(i.source) < 0) all.push(i.source); });
    return all;
  }
  function sourceOptions(cur) {
    return '<option value="">Not set</option>' + sourceList().map(function (x) { return '<option' + (x === cur ? " selected" : "") + ">" + esc(x) + "</option>"; }).join("") + '<option value="__new">+ Other…</option>';
  }
  function sourceTable() {
    var prod = {}, extra = { tasks: 0, gross: 0, cut: 0 };
    (data.prod || []).forEach(function (p) { if (p.invite_email) prod[p.invite_email] = p; else { extra.tasks += +p.tasks; extra.gross += +p.gross; extra.cut += +p.cut; } });
    var by = {}, order = sourceList().concat([""]);
    order.forEach(function (k) { by[k] = { n: 0, tasks: 0, gross: 0, cut: 0 }; });
    data.invites.forEach(function (i) {
      var b = by[i.source || ""], p = prod[i.email];
      b.n++; if (p) { b.tasks += +p.tasks; b.gross += +p.gross; b.cut += +p.cut; }
    });
    var T = { n: 0, tasks: 0, gross: 0, cut: 0 }, nf = function (n) { return Number(n).toLocaleString("en-US"); };
    var line = function (label, b, muted) {
      T.n += b.n || 0; T.tasks += b.tasks; T.gross += b.gross; T.cut += b.cut;
      return "<tr" + (muted ? ' class="muted"' : "") + "><td><b>" + esc(label) + "</b>" + (b.n != null ? " (" + b.n + ")" : "") + '</td><td class="num">' + nf(b.tasks) + '</td><td class="num">' + money(b.gross) + '</td><td class="num">' + money(b.cut) + "</td></tr>";
    };
    var body = order.filter(function (k) { return k || by[k].n; }).map(function (k) { return line(k || "Not set yet", by[k], !k); }).join("") +
      (extra.tasks ? line("Not on the team list", { n: null, tasks: extra.tasks, gross: extra.gross, cut: extra.cut }, true) : "");
    $("srcTable").innerHTML = '<table class="src-tot"><thead><tr><th>Came from (people)</th><th class="num">Tasks</th><th class="num">Lime pay</th><th class="num">VOS cut</th></tr></thead><tbody>' + body +
      '</tbody><tfoot><tr><th>Total (' + T.n + ')</th><th class="num">' + nf(T.tasks) + '</th><th class="num">' + money(T.gross) + '</th><th class="num">' + money(T.cut) + "</th></tr></tfoot></table>" +
      (extra.tasks ? '<p class="tiny muted" style="margin-top:6px">"Not on the team list" is payroll work under an email that isn\'t on the team list.</p>' : "");
  }
  function teamTable() {
    var q = teamQ.trim().toLowerCase();
    var rows = data.invites.filter(function (i) { return !q || [i.full_name, i.email, i.phone].join(" ").toLowerCase().indexOf(q) >= 0; });
    var joined = data.invites.filter(function (i) { return i.claimed_by; }).length;
    $("tcount").textContent = data.invites.length + " people · " + joined + " signed up";
    if (!rows.length) { $("ttable").innerHTML = '<p class="muted">Nobody matches.</p>'; return; }
    $("ttable").innerHTML = "<table><thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Pay plan</th><th>Came from</th><th>Portal account</th><th></th></tr></thead><tbody>" +
      rows.map(function (i) {
        return "<tr><td><b>" + esc(i.full_name) + "</b></td><td>" + esc(i.email) + "</td><td>" + esc(i.phone) + "</td>" +
          '<td><select data-inv="' + esc(i.email) + '" style="width:auto">' + planOptions(i.pay_plan) + "</select></td>" +
          '<td><select data-src="' + esc(i.email) + '" style="width:auto">' + sourceOptions(i.source) + "</select></td>" +
          "<td>" + (i.claimed_by ? '<span class="badge green">Signed up ' + fmtDate(i.claimed_at) + "</span>" : '<span class="badge">Not yet</span>') + "</td>" +
          '<td><button class="btn danger sm" data-del="' + esc(i.email) + '">Remove</button></td></tr>';
      }).join("") + "</tbody></table>";
    $("ttable").querySelectorAll("select[data-inv]").forEach(function (sel) {
      sel.onchange = async function () {
        var inv = data.invites.filter(function (i) { return i.email === sel.dataset.inv; })[0];
        if (inv.claimed_by && !confirm("Change " + inv.full_name + "'s pay plan to: " + planTiers(sel.value) + "?\n\nIf they've already signed, they'll be asked to sign an updated agreement.")) { sel.value = inv.pay_plan; return; }
        var r = await sb.from("roster_invites").update({ pay_plan: sel.value }).eq("email", inv.email).select().single();
        if (r.error) { alert("Could not change the pay plan."); sel.value = inv.pay_plan; return; }
        await loadAll(); teamTable();
      };
    });
    if ($("srcTable") && data.prod) sourceTable();
    $("ttable").querySelectorAll("select[data-src]").forEach(function (sel) {
      sel.onchange = async function () {
        var inv = data.invites.filter(function (i) { return i.email === sel.dataset.src; })[0], v = sel.value;
        if (v === "__new") { v = (prompt("Where did " + inv.full_name + " come from? (for example: Facebook, walk-in)") || "").trim().slice(0, 40); if (!v) { sel.value = inv.source || ""; return; } }
        var r = await sb.from("roster_invites").update({ source: v || null }).eq("email", inv.email).select().single();
        if (r.error) { alert("Could not save."); sel.value = inv.source || ""; return; }
        inv.source = v || null; teamTable();
      };
    });
    $("ttable").querySelectorAll("[data-del]").forEach(function (b) {
      b.onclick = async function () {
        if (!confirm("Remove " + b.dataset.del + " from the pre-approved list? (This doesn't remove an existing portal account.)")) return;
        var r = await sb.from("roster_invites").delete().eq("email", b.dataset.del);
        if (r.error) { alert("Could not remove."); return; }
        await loadAll(); teamTable();
      };
    });
  }

  // ---------- People (team list + portal accounts) ----------
  async function loadPeople() {
    var r = await sb.rpc("admin_people");
    data.people = r.data || [];
    return data.people;
  }
  function personName(email, fallback) { var p = (data.people || []).filter(function (x) { return x.email === email; })[0]; return p ? p.full_name : (email || fallback || ""); }
  function peopleOptions(sel, blank) {
    return (blank ? '<option value="">' + esc(blank) + "</option>" : "") + (data.people || []).map(function (p) {
      return '<option value="' + esc(p.email) + '"' + (p.email === sel ? " selected" : "") + ">" + esc(p.full_name) + " (" + esc(p.email) + ")</option>";
    }).join("");
  }
  function money(n) { return (n < 0 ? "−$" : "$") + Math.abs(Number(n || 0)).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  function weekLabel(a, b) { var x = parseDate(a), y = parseDate(b); return MON[x.getMonth()] + " " + x.getDate() + " – " + (y.getMonth() !== x.getMonth() ? MON[y.getMonth()] + " " : "") + y.getDate() + ", " + y.getFullYear(); }

  // ---------- Payroll ----------
  var payWeek = null;
  async function drawPayroll() {
    var v = $("view");
    v.innerHTML =
      '<div class="card"><label class="drop" id="drop" for="limePdf"><input type="file" id="limePdf" accept="application/pdf,.pdf">' +
        '<span class="drop-ic" aria-hidden="true">⬆</span><span><b>Upload this week\'s Lime report</b><em>Drop the "Logistics Provider Weekly Report" PDF here, or click to choose it</em></span></label>' +
        '<p class="small muted" id="upMsg" style="margin:10px 0 0"></p><div id="mapBox"></div><div class="error" id="upErr"></div>' +
        '<p class="tiny" style="margin:8px 0 0">Everyone in the report gets that week added to their pay. Uploading the same week again updates it and keeps bonuses and hand-set rent.</p></div>' +
      '<div class="card" id="overview"><h2>Overview</h2><p class="muted small">Loading…</p></div>' +
      '<div class="card"><div class="toolbar" style="justify-content:space-between"><h2 style="margin:0">Weekly payroll</h2><select id="weekSel" style="width:auto"></select></div><div id="payBox"><p class="muted">Loading…</p></div></div>' +
      '<div class="card" id="bonusCard"><h2>Bonuses</h2><p class="muted small">Loading…</p></div>';
    var peopleReady = loadPeople();
    var pick = async function (f) { if (!f) return; await peopleReady; handleUpload(f); };
    $("limePdf").onchange = function () { pick(this.files[0]); this.value = ""; };
    var dz = $("drop");
    ["dragenter", "dragover"].forEach(function (t) { dz.addEventListener(t, function (e) { e.preventDefault(); dz.classList.add("over"); }); });
    ["dragleave", "drop"].forEach(function (t) { dz.addEventListener(t, function (e) { e.preventDefault(); dz.classList.remove("over"); }); });
    dz.addEventListener("drop", function (e) { var f = e.dataTransfer.files[0]; if (f) pick(f); });
    await peopleReady;
    await loadWeeks();
  }
  async function loadWeeks() {
    var r = await sb.from("payroll_weeks").select("*").order("week_start", { ascending: false });
    var weeks = r.data || []; lastWeeks = weeks;
    drawOverview(weeks);
    drawBonuses(weeks);
    if (!weeks.length) { $("weekSel").innerHTML = ""; $("payBox").innerHTML = '<p class="muted">No weeks yet. Upload a Lime weekly report above.</p>'; return; }
    if (!payWeek || !weeks.some(function (w) { return w.week_start === payWeek; })) payWeek = weeks[0].week_start;
    $("weekSel").innerHTML = weeks.map(function (w) { return '<option value="' + w.week_start + '"' + (w.week_start === payWeek ? " selected" : "") + ">" + weekLabel(w.week_start, w.week_end) + "</option>"; }).join("");
    $("weekSel").onchange = function () { payWeek = this.value; drawWeek(weeks.filter(function (w) { return w.week_start === payWeek; })[0]); };
    drawWeek(weeks.filter(function (w) { return w.week_start === payWeek; })[0]);
  }
  // ---------- Overview: one chart (tasks or VOS cut) + the latest week's numbers ----------
  // VOS cut = what Lime paid for the team minus what VOS paid out for the work (fees kept).
  // Bonuses are kept out of the cut and shown as their own number.
  var ovSeq = 0, ovPts = [], ovMode = "cut";
  try { ovMode = localStorage.getItem("vosOvMode") || "cut"; } catch (e) {}
  function drawTeamTasks(weeks) { return drawOverview(weeks); }
  async function drawOverview(weeks) {
    var box = $("overview"); if (!box) return;
    var seq = ++ovSeq;
    if (!weeks.length) { box.innerHTML = '<h2>Overview</h2><p class="muted small">This fills in as you upload each week\'s Lime report.</p>'; return; }
    var shown = weeks.slice(0, 12).reverse();
    var e = await sb.from("payroll_entries").select("week_start,tasks,gross,rent_total,bonus,adjustment,adj_passthrough,actual_pay,lime_bonus,marketing_fee").gte("week_start", shown[0].week_start);
    if (seq !== ovSeq || !$("overview")) return;
    var by = {}, r2 = function (n) { return Math.round(n * 100) / 100; };
    (e.data || []).forEach(function (x) {
      var b = by[x.week_start] = by[x.week_start] || { gross: 0, bonus: 0, pay: 0, people: 0, lime: 0, mkt: 0, posb: 0, van: 0 };
      if (x.adj_passthrough) b.van -= +(x.adjustment || 0);
      b.gross += +x.gross; b.bonus += +x.bonus; b.pay += +x.actual_pay; b.lime += +(x.lime_bonus || 0); b.mkt += +(x.marketing_fee || 0); b.posb += Math.max(0, +x.bonus); if (x.tasks > 0) b.people++;
    });
    ovPts = shown.map(function (w) {
      var b = by[w.week_start] || { gross: 0, bonus: 0, pay: 0, people: 0, lime: 0, mkt: 0, posb: 0, van: 0 };
      // Van payments are taken out of pay but passed on to the van owner, so they aren't VOS earnings.
      var cut = r2(b.gross - (b.pay - b.bonus) - b.van);
      return { ws: w.week_start, range: weekLabel(w.week_start, w.week_end), label: fmtShort(w.week_start), tasks: w.lime_tasks || 0, people: b.people,
        gross: r2(b.gross), cut: cut, bonus: r2(b.bonus), posb: r2(b.posb), lime: r2(b.lime), mkt: r2(b.mkt), vosb: r2(b.lime - b.bonus - b.mkt), paid: r2(b.pay), pct: b.gross ? Math.round(cut / b.gross * 1000) / 10 : 0 };
    });
    ovPts.forEach(function (p) { p.earn = r2(p.cut + p.vosb); });
    var L = ovPts[ovPts.length - 1], P = ovPts.length > 1 ? ovPts[ovPts.length - 2] : null;
    var nf = function (n) { return Number(n).toLocaleString("en-US"); };
    var delta = function (a, b, isMoney) {
      if (!P || !b) return '<em>' + esc(L.range) + "</em>";
      var d = a - b, pc = Math.round(d / Math.abs(b) * 100);
      return '<em class="' + (d >= 0 ? "up" : "down") + '">' + (d >= 0 ? "▲ " : "▼ ") + (isMoney ? money(Math.abs(d)) : nf(Math.abs(d))) + " (" + Math.abs(pc) + "%) vs week before</em>";
    };
    var sum = function (k) { return ovPts.reduce(function (t, p) { return t + p[k]; }, 0); };
    box.innerHTML = '<div class="ov-head"><div><h2 style="margin:0">Overview</h2><p class="tiny" style="margin:2px 0 0">Latest week: ' + esc(L.range) + "</p></div>" +
      '<div class="ovseg" role="tablist"><button data-m="cut">VOS earnings</button><button data-m="tasks">Team tasks</button></div></div>' +
      '<div class="ov-stats">' +
        '<div><span>VOS earnings</span><b>' + money(L.earn) + "</b>" + delta(L.earn, P && P.earn, true) + '<em><i class="sw sw-cut"></i>Cut ' + money(L.cut) + ' + <i class="sw sw-bon"></i>bonus ' + money(L.vosb) + "</em></div>" +
        '<div><span>Team tasks</span><b>' + nf(L.tasks) + "</b>" + delta(L.tasks, P && P.tasks) + "</div>" +
        '<div><span>Lime paid for work</span><b>' + money(L.gross) + "</b><em>" + L.pct + "% kept by VOS · " + L.people + " people</em></div>" +
        '<div><span>VOS bonus</span><b>' + money(L.vosb) + "</b><em>Lime bonus " + money(L.lime) + " − associates " + money(L.bonus) + " − marketing " + money(L.mkt) + "</em></div>" +
      "</div>" +
      '<div class="tt-chart" id="ovChart" role="img"></div><div class="ov-legend" id="ovLegend"><span><i class="sw sw-cut"></i>VOS cut (fees kept)</span><span><i class="sw sw-bon"></i>VOS bonus (from Lime)</span></div>' +
      '<p class="tiny ov-foot">Last ' + ovPts.length + " weeks: <b>" + money(sum("cut")) + "</b> VOS cut · <b>" + nf(sum("tasks")) + "</b> tasks · <b>" + money(sum("vosb")) + "</b> VOS bonus · <b>" + money(sum("cut") + sum("vosb")) + "</b> VOS earnings in total. Click a bar to open that week.</p>" +
      '<details class="tt-table"><summary class="small">Show as table</summary><div class="tablewrap"><table><thead><tr><th>Week</th><th class="num">Tasks</th><th class="num">Lime paid</th><th class="num">VOS cut</th><th class="num">% kept</th><th class="num">Lime bonus</th><th class="num">Bonuses to associates</th><th class="num">Marketing</th><th class="num">VOS bonus</th><th class="num">VOS earnings</th><th class="num">Paid out</th></tr></thead><tbody>' +
        ovPts.slice().reverse().map(function (p) { return "<tr><td>" + esc(p.range) + '</td><td class="num">' + nf(p.tasks) + '</td><td class="num">' + money(p.gross) + '</td><td class="num"><b>' + money(p.cut) + '</b></td><td class="num">' + p.pct + '%</td><td class="num">' + money(p.lime) + '</td><td class="num">' + money(p.bonus) + '</td><td class="num">' + money(p.mkt) + '</td><td class="num">' + money(p.vosb) + '</td><td class="num"><b>' + money(p.cut + p.vosb) + '</b></td><td class="num">' + money(p.paid) + "</td></tr>"; }).join("") +
      "</tbody></table></div></details>";
    box.querySelectorAll(".ovseg button").forEach(function (b) { b.onclick = function () { ovMode = b.dataset.m; try { localStorage.setItem("vosOvMode", ovMode); } catch (e) {} renderOvChart(); }; });
    renderOvChart();
  }
  function renderOvChart() {
    var box = $("overview"); if (!box) return;
    box.querySelectorAll(".ovseg button").forEach(function (b) { var on = b.dataset.m === ovMode; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); });
    var cut = ovMode === "cut";
    ovPts.forEach(function (p) { p.value = cut ? p.earn : p.tasks; p.base = cut ? p.cut : p.tasks; });
    $("ovLegend").hidden = !cut;
    $("ovChart").setAttribute("aria-label", "Bar chart of " + (cut ? "VOS earnings (cut plus bonus)" : "team tasks") + " per week");
    barChart("ovChart", ovPts, cut ? function (v) { return "$" + Number(v).toLocaleString("en-US", { maximumFractionDigits: 0 }); } : function (v) { return Number(v).toLocaleString("en-US"); },
      cut ? "#2f5d8a" : "#3f7d1c", cut ? "#d08a1e" : null, function (p) {
        return "<b>" + esc(p.range) + "</b><br>" + (cut ? "VOS earnings <b>" + money(p.earn) + '</b><br><i class="sw sw-cut"></i>Cut ' + money(p.cut) + " (" + p.pct + "%)" + (p.vosb ? '<br><i class="sw sw-bon"></i>Bonus ' + money(p.vosb) : "") : Number(p.tasks).toLocaleString("en-US") + " tasks · " + p.people + " people") +
          (p.lime && !cut ? '<br><span class="muted">VOS bonus ' + money(p.vosb) + "</span>" : "") +
          (p.bonus ? '<br><span class="muted">Bonuses to associates ' + money(p.bonus) + "</span>" : "");
      });
  }
  function fmtShort(d) { var p = d.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString("en-US", { month: "short", day: "numeric" }); }
  function niceMax(v) { if (v <= 0) return 10; var m = Math.pow(10, Math.floor(Math.log10(v))), n = v / m; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * m; }
  // Simple bar chart: soft bars, latest week in full colour, hover for details, click to open the week.
  function barChart(id, pts, fmt, color, color2, tipHtml) {
    var el = $(id); if (!el || !pts.length) return;
    var W = el.clientWidth || 600, H = 200, Lp = 54, Rr = 4, T = 22, B = 24;
    el.dataset.w = W;
    var max = niceMax(Math.max.apply(null, pts.map(function (p) { return Math.max(0, p.value); })) * 1.05);
    var pw = W - Lp - Rr, ph = H - T - B, n = pts.length, slot = pw / Math.max(n, 4);
    var bw = Math.min(44, Math.max(8, slot * 0.56)), x0 = Lp + (pw - slot * n) / 2;
    var y = function (v) { return T + ph - v / max * ph; };
    var g = "";
    [0, 0.5, 1].forEach(function (f) {
      var yy = Math.round(y(max * f)) + 0.5;
      g += '<line x1="' + Lp + '" x2="' + (W - Rr) + '" y1="' + yy + '" y2="' + yy + '" stroke="' + (f ? "#f0f2f4" : "#dfe3e7") + '"/>' +
        '<text x="' + (Lp - 8) + '" y="' + (yy + 4) + '" text-anchor="end" class="tt-ax">' + fmt(max * f) + "</text>";
    });
    var step = Math.ceil(n / Math.max(1, Math.floor(pw / 60)));
    var bars = pts.map(function (p, i) {
      var cx = x0 + slot * i + slot / 2, top = y(Math.max(0, p.value)), h = Math.max(0, T + ph - top), r = Math.min(6, bw / 2, h), last = i === n - 1;
      var path = h > 0 ? "M" + (cx - bw / 2) + "," + (T + ph) + "V" + (top + r) + "Q" + (cx - bw / 2) + "," + top + " " + (cx - bw / 2 + r) + "," + top + "H" + (cx + bw / 2 - r) + "Q" + (cx + bw / 2) + "," + top + " " + (cx + bw / 2) + "," + (top + r) + "V" + (T + ph) + "Z" : "";
      var lab = (i % step === (n - 1) % step) ? '<text x="' + cx + '" y="' + (H - 6) + '" text-anchor="middle" class="tt-ax' + (last ? " tt-last" : "") + '">' + esc(p.label) + "</text>" : "";
      var va = cx + 34 > W - Rr ? "end" : "middle";
      var val = last ? '<text x="' + (va === "end" ? W - Rr : cx) + '" y="' + (top - 7) + '" text-anchor="' + va + '" class="tt-val">' + (p.value % 1 ? money(p.value) : fmt(p.value)) + "</text>" : "";
      // Stacked: whole bar in the second colour, the base part (e.g. VOS cut) drawn over it from the bottom.
      var stack = "";
      if (color2 && p.base != null && p.value > p.base && h > 0) {
        var bt = y(Math.max(0, p.base));
        var L0 = cx - bw / 2, R0 = cx + bw / 2, rr = Math.min(r, bt - top);
        var topSeg = "M" + L0 + "," + bt + "V" + (top + rr) + "Q" + L0 + "," + top + " " + (L0 + rr) + "," + top + "H" + (R0 - rr) + "Q" + R0 + "," + top + " " + R0 + "," + (top + rr) + "V" + bt + "Z";
        stack = (p.base > 0 ? '<path d="M' + L0 + "," + (T + ph) + "V" + bt + "H" + R0 + "V" + (T + ph) + 'Z" fill="' + color + '"/>' : "") + '<path d="' + topSeg + '" fill="' + color2 + '"/>';
      }
      return '<g class="tt-bar' + (last ? " last" : "") + '" data-i="' + i + '"><rect x="' + (x0 + slot * i) + '" y="0" width="' + slot + '" height="' + (T + ph) + '" fill="transparent"/>' +
        (stack || '<path d="' + path + '" fill="' + color + '"/>') + val + lab + "</g>";
    }).join("");
    el.innerHTML = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '">' + g + bars + '</svg><div class="tt-tip" hidden></div>';
    var tip = el.querySelector(".tt-tip");
    el.querySelectorAll(".tt-bar").forEach(function (b) {
      var p = pts[+b.dataset.i];
      b.addEventListener("mouseenter", function () {
        el.classList.add("hovering"); b.classList.add("hot");
        tip.innerHTML = tipHtml(p); tip.hidden = false;
        var bx = b.getBBox(); tip.style.left = Math.min(Math.max(bx.x + bx.width / 2 - 90, 0), W - 180) + "px"; tip.style.top = "-6px";
      });
      b.addEventListener("mouseleave", function () { tip.hidden = true; el.classList.remove("hovering"); b.classList.remove("hot"); });
      b.addEventListener("click", function () {
        var sel = $("weekSel"); if (!sel) return;
        sel.value = p.ws; sel.dispatchEvent(new Event("change"));
        sel.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    });
  }
  window.addEventListener("resize", function () {
    var el = $("ovChart"); if (el && Math.abs(el.clientWidth - (+el.dataset.w || 0)) > 8) renderOvChart();
  });

  // Adds a bonus to someone's pay for an uploaded week (adds to any bonus already there).
  async function addBonus(ws, lime, email, amt, note) {
    var ex = await sb.from("payroll_entries").select("bonus,bonus_note").eq("week_start", ws).eq("lime_name", lime).maybeSingle();
    if (ex.data) return sb.from("payroll_entries").update({ bonus: Math.round((+ex.data.bonus + amt) * 100) / 100, bonus_note: [ex.data.bonus_note, note].filter(Boolean).join(" · ") || null, updated_at: new Date().toISOString() }).eq("week_start", ws).eq("lime_name", lime);
    return sb.from("payroll_entries").insert({ week_start: ws, lime_name: lime, email: email, tasks: 0, gross: 0, fee_per_task: 0, fee_override: true, bonus: amt, bonus_note: note || null, manual: true });
  }
  // ---------- Bonuses (every bonus on record, plus a form to add one) ----------
  var lastWeeks = [];
  async function drawBonuses(weeks) {
    var box = $("bonusCard"); if (!box) return;
    weeks = weeks || lastWeeks;
    if (!weeks.length) { box.innerHTML = '<h2>Bonuses</h2><p class="muted small">Upload a Lime weekly report first, then you can add bonuses to that week.</p>'; return; }
    var r = await Promise.all([
      sb.from("payroll_entries").select("week_start,lime_name,email,bonus,bonus_note,manual,tasks,adjustment").neq("bonus", 0).order("week_start", { ascending: false }),
      sb.from("lime_names").select("lime_name,email")
    ]);
    if (!$("bonusCard")) return;
    var list = r[0].data || [], names = (r[1].data || []).slice().sort(function (a, b) { return personName(a.email).localeCompare(personName(b.email)); });
    var wk = {}; weeks.forEach(function (w) { wk[w.week_start] = w; });
    var yr = String(new Date().getFullYear()), tot = 0, totYr = 0;
    list.forEach(function (b) { tot += +b.bonus; if (wk[b.week_start] && wk[b.week_start].week_end.slice(0, 4) === yr) totYr += +b.bonus; });
    var sg = function (n) { return (n < 0 ? "−" : "+") + money(Math.abs(n)); };
    box.innerHTML = '<div class="ov-head"><div><h2 style="margin:0">Bonuses</h2><p class="tiny" style="margin:2px 0 0">Paid on top of that week\'s pay. Shown to the person as "Bonus". Not counted in VOS cut.</p></div><span class="pillstat">' + sg(totYr) + " this year</span></div>" +
      '<div class="bn-form">' +
        '<div><label for="bnWho">Person</label><select id="bnWho"><option value="">Choose…</option>' + names.map(function (n) { return '<option value="' + esc(n.lime_name) + '">' + esc(personName(n.email)) + "</option>"; }).join("") + "</select></div>" +
        '<div><label for="bnWeek">Week</label><select id="bnWeek">' + weeks.map(function (w) { return '<option value="' + w.week_start + '">' + weekLabel(w.week_start, w.week_end) + "</option>"; }).join("") + "</select></div>" +
        '<div><label for="bnAmt">Amount</label><input type="number" step="0.01" id="bnAmt" placeholder="$ 50"></div>' +
        '<div class="grow"><label for="bnNote">Reason they\'ll see</label><input type="text" id="bnNote" maxlength="120" placeholder="Weekend coverage"></div>' +
        '<div class="go"><button class="btn" id="bnAdd">Add bonus</button></div></div>' +
      '<div class="error" id="bnErr"></div><p class="tiny" style="margin:6px 0 0">Use a minus amount for a deduction.</p>' +
      (list.length ? '<details class="tt-table" style="margin-top:14px"' + (list.length <= 6 ? " open" : "") + '><summary class="small">History (' + list.length + ")</summary>" + '<div class="tablewrap" style="margin-top:8px"><table><thead><tr><th>Week</th><th>Name</th><th class="num">Bonus</th><th>Reason</th><th></th></tr></thead><tbody>' +
        list.map(function (b, i) { var w = wk[b.week_start];
          return "<tr><td>" + esc(w ? weekLabel(w.week_start, w.week_end) : b.week_start) + "</td><td><b>" + esc(personName(b.email)) + '</b></td><td class="num">' + sg(+b.bonus) + '</td><td class="small">' + esc(b.bonus_note || "") + '</td><td class="num"><button class="linkbtn" data-bnrm="' + i + '">Remove</button></td></tr>'; }).join("") +
        '</tbody><tfoot><tr><th colspan="2">Total</th><th class="num">' + sg(tot) + "</th><th></th><th></th></tr></tfoot></table></div></details>"
        : '<p class="muted small" style="margin-top:12px">No bonuses yet.</p>');
    if (payWeek) $("bnWeek").value = payWeek;
    $("bnAdd").onclick = async function () {
      var err = $("bnErr"); err.textContent = "";
      var ws = $("bnWeek").value, lime = $("bnWho").value, amt = Math.round((+$("bnAmt").value || 0) * 100) / 100, note = $("bnNote").value.trim();
      if (!lime) { err.textContent = "Choose who the bonus is for."; return; }
      if (!amt) { err.textContent = "Enter an amount."; return; }
      this.disabled = true;
      var x = await addBonus(ws, lime, names.filter(function (n) { return n.lime_name === lime; })[0].email, amt, note);
      this.disabled = false;
      if (x.error) { err.textContent = "Could not save: " + x.error.message; return; }
      drawBonuses(); drawTeamTasks(lastWeeks);
      if (payWeek === ws && wk[ws]) drawWeek(wk[ws]);
    };
    box.querySelectorAll("[data-bnrm]").forEach(function (btn) { btn.onclick = async function () {
      var b = list[+btn.dataset.bnrm];
      if (!confirm("Remove the " + sg(+b.bonus) + " bonus for " + personName(b.email) + "? Their pay for that week goes down by that amount.")) return;
      var x = b.manual && !b.tasks && !+b.adjustment
        ? await sb.from("payroll_entries").delete().eq("week_start", b.week_start).eq("lime_name", b.lime_name)
        : await sb.from("payroll_entries").update({ bonus: 0, bonus_note: null, updated_at: new Date().toISOString() }).eq("week_start", b.week_start).eq("lime_name", b.lime_name);
      if (x.error) { alert("Could not remove: " + x.error.message); return; }
      drawBonuses(); drawTeamTasks(lastWeeks);
      if (payWeek === b.week_start && wk[b.week_start]) drawWeek(wk[b.week_start]);
    }; });
  }

  // The Lime bonus for a week and where it went: associates, marketing, and what's left for VOS.
  function splitPanel(rows) {
    var r2 = function (n) { return Math.round(n * 100) / 100; };
    var lime = r2(rows.reduce(function (t, e) { return t + +(e.lime_bonus || 0); }, 0));
    var mk = r2(rows.reduce(function (t, e) { return t + +(e.marketing_fee || 0); }, 0));
    var bon = rows.filter(function (e) { return +e.bonus; });
    var asc = r2(bon.reduce(function (t, e) { return t + +e.bonus; }, 0));
    if (!lime && !mk) return "";
    var left = r2(lime - asc - mk), owners = rows.filter(function (e) { return +e.lime_bonus; }).map(function (e) { return esc(personName(e.email)); });
    var whole = Math.max(lime, asc + mk) || 1, pc = function (n) { return Math.max(0, n) / whole * 100 + "%"; };
    var sg = function (n) { return (n < 0 ? "−" : "") + money(Math.abs(n)); };
    return '<div class="split"><div class="split-head"><div><span class="k">Lime bonus this week</span><b class="big">' + money(lime) + '</b><span class="tiny">' + (owners.length ? "Paid to VOS on " + owners.join(" and ") + "'s account" : "") + "</span></div>" +
      (lime ? '<button class="btn sm" id="splitEdit">Split bonus</button>' : "") + "</div>" +
      '<div class="split-bar" role="img" aria-label="Associates ' + money(asc) + ", marketing " + money(mk) + ", VOS bonus " + sg(left) + '"><i class="c-asc" style="width:' + pc(asc) + '"></i><i class="c-mkt" style="width:' + pc(mk) + '"></i><i class="c-vos" style="width:' + pc(left) + '"></i></div>' +
      '<div class="split-rows">' +
        '<div><span><i class="sw sw-asc"></i>To associates</span><b>' + money(asc) + '</b><em>' + (bon.length ? bon.map(function (e) { return esc(personName(e.email).split(" ")[0]) + " " + sg(+e.bonus); }).join(" · ") : "Nobody yet") + "</em></div>" +
        '<div><span><i class="sw sw-mkt"></i>Marketing</span><b>' + money(mk) + "</b><em>Not part of anyone's pay</em></div>" +
        '<div class="' + (left < 0 ? "neg" : "") + '"><span><i class="sw sw-bon"></i>VOS bonus</span><b>' + sg(left) + "</b><em>" + (left < 0 ? "Over the Lime bonus; comes out of VOS cut" : "VOS earnings · admin only") + "</em></div>" +
      "</div></div>";
  }
  // Re-open the split popup for a week that's already uploaded, filled in with what's saved now.
  async function editSplit(w, rows) {
    var owners = rows.filter(function (e) { return +e.lime_bonus; }).map(function (e) { return { limeName: e.lime_name, limeBonus: +e.lime_bonus }; });
    if (!owners.length) return;
    var total = Math.round(owners.reduce(function (t, o) { return t + o.limeBonus; }, 0) * 100) / 100;
    var cur = rows.filter(function (e) { return +e.bonus > 0; });
    var mk = {}; rows.forEach(function (e) { if (+e.marketing_fee) mk[e.lime_name] = +e.marketing_fee; });
    var plan = await askBonusPlan({ weekStart: w.week_start, weekEnd: w.week_end, rows: rows.map(function (e) { return { limeName: e.lime_name }; }) }, owners, total,
      { lines: cur.map(function (e) { return { lime: e.lime_name, amt: +e.bonus, note: e.bonus_note || "" }; }), mk: mk });
    if (!plan) return;
    var by = {}; plan.lines.forEach(function (L) { var b = by[L.lime] = by[L.lime] || { amt: 0, notes: [], email: L.email }; b.amt += L.amt; if (L.note) b.notes.push(L.note); });
    var errs = [], now = new Date().toISOString(), q;
    for (var i = 0; i < cur.length; i++) { var e = cur[i]; if (by[e.lime_name]) continue;
      q = e.manual && !e.tasks && !+e.adjustment && !+e.lime_bonus ? await sb.from("payroll_entries").delete().eq("week_start", w.week_start).eq("lime_name", e.lime_name)
        : await sb.from("payroll_entries").update({ bonus: 0, bonus_note: null, updated_at: now }).eq("week_start", w.week_start).eq("lime_name", e.lime_name);
      if (q.error) errs.push(q.error.message); }
    for (var k in by) { var b = by[k], amt = Math.round(b.amt * 100) / 100, note = b.notes.join(" · ") || "Bonus";
      var has = rows.some(function (e) { return e.lime_name === k; });
      q = has ? await sb.from("payroll_entries").update({ bonus: amt, bonus_note: note, updated_at: now }).eq("week_start", w.week_start).eq("lime_name", k)
        : await sb.from("payroll_entries").insert({ week_start: w.week_start, lime_name: k, email: b.email, tasks: 0, gross: 0, fee_per_task: 0, fee_override: true, bonus: amt, bonus_note: note, manual: true });
      if (q.error) errs.push(q.error.message); }
    for (var j = 0; j < owners.length; j++) { var o = owners[j];
      q = await sb.from("payroll_entries").update({ marketing_fee: plan.mk[o.limeName] || 0, updated_at: now }).eq("week_start", w.week_start).eq("lime_name", o.limeName);
      if (q.error) errs.push(q.error.message); }
    if (errs.length) alert("Some changes didn't save: " + errs.join("; "));
    drawWeek(w); drawTeamTasks(lastWeeks); drawBonuses();
  }

  async function drawWeek(w) {
    var r = await sb.from("payroll_entries").select("*").eq("week_start", w.week_start);
    var rows = (r.data || []).sort(function (a, b) { return personName(a.email).localeCompare(personName(b.email)); });
    var T = { tasks: 0, gross: 0, rent: 0, bonus: 0, adj: 0, pay: 0, van: 0 };
    rows.forEach(function (e) { if (e.adj_passthrough) T.van -= +(e.adjustment || 0); T.tasks += e.tasks; T.gross += +e.gross; T.rent += +e.rent_total; T.bonus += +e.bonus; T.adj += +(e.adjustment || 0); T.pay += +e.actual_pay; });
    var h = '<p class="small muted">Uploaded ' + esc(fmtDateTime(w.uploaded_at)) + (w.source_file ? " from " + esc(w.source_file) : "") + ". Edit rent, bonus or adjustment in a box and press Enter or click away; earnings update right away. Adjustments are one-off corrections (for example, a past underpayment).</p>" +
      splitPanel(rows) +
      '<div class="tablewrap"><table class="pay"><thead><tr><th>Name</th><th>Lime name</th><th class="num">Tasks</th><th class="num">Gross pay</th><th class="num">Rent / task</th><th class="num">Rent total</th><th class="num">Bonus</th><th class="num">Adjustment</th><th class="num">Actual pay</th></tr></thead><tbody>' +
      rows.map(function (e) {
        var why = e.fee_override ? "Set by hand" : (planLabel(e.plan) + (e.referrals ? " − " + e.referrals + " referral" + (e.referrals > 1 ? "s" : "") : ""));
        return '<tr><td><b>' + esc(personName(e.email, e.lime_name)) + '</b>' + (e.manual ? ' <span class="badge">Added by hand</span>' : "") + '</td><td class="small muted">' + esc(e.lime_name) + '</td><td class="num">' + e.tasks + '</td><td class="num">' + money(e.gross) + "</td>" +
          '<td class="num"><input class="paycell" type="number" step="0.01" min="0" data-fee="' + esc(e.lime_name) + '" value="' + Number(e.fee_per_task).toFixed(2) + '"><div class="tiny">' + esc(why) +
          (e.fee_override ? ' · <button class="link tiny" data-auto="' + esc(e.lime_name) + '">use automatic</button>' : "") + "</div></td>" +
          '<td class="num">' + money(e.rent_total) + '</td><td class="num"><input class="paycell" type="number" step="0.01" data-bonus="' + esc(e.lime_name) + '" value="' + Number(e.bonus).toFixed(2) + '">' + (e.bonus_note ? '<div class="tiny">' + esc(e.bonus_note) + "</div>" : "") + "</td>" +
          '<td class="num"><input class="paycell" type="number" step="0.01" data-adj="' + esc(e.lime_name) + '" value="' + Number(e.adjustment || 0).toFixed(2) + '">' + (e.adjustment_note ? '<div class="tiny">' + esc(e.adjustment_note) + "</div>" : "") +
          (+e.adjustment < 0 || e.adj_passthrough ? '<label class="tiny" style="display:block;white-space:nowrap"><input type="checkbox" data-van="' + esc(e.lime_name) + '"' + (e.adj_passthrough ? " checked" : "") + '> Van payment</label>' : "") + "</td>" +
          '<td class="num"><b>' + money(e.actual_pay) + "</b></td></tr>";
      }).join("") +
      '</tbody><tfoot><tr><th>Total (' + rows.length + ' people)</th><th></th><th class="num">' + T.tasks + '</th><th class="num">' + money(T.gross) + '</th><th></th><th class="num">' + money(T.rent) + '</th><th class="num">' + money(T.bonus) + '</th><th class="num">' + money(T.adj) + '</th><th class="num">' + money(T.pay) + "</th></tr></tfoot></table></div>" +
      '<p class="small" style="margin-top:12px"><b>VOS cut: ' + money(T.gross - (T.pay - T.bonus) - T.van) + "</b> (fees kept" + (T.adj ? ", after adjustments" : "") + ")" + (T.van ? " · Van payments: " + money(T.van) + " (passed to the van owner, not VOS earnings)" : "") + (T.bonus ? " · Bonuses paid: " + money(T.bonus) + " (separate)" : "") + (w.lime_fee != null ? ' · Lime report total: ' + (w.lime_tasks || 0) + " tasks, " + money(w.lime_fee) : "") + "</p>" +
      '<div class="toolbar" style="margin:12px 0 0"><button class="btn ghost sm" id="recalc">Recalculate rent</button>' + (w.pdf_path ? '<button class="btn ghost sm" id="limeDl">Lime report (PDF)</button>' : "") + '<button class="btn ghost sm" id="csv">Download for Excel (CSV)</button><button class="btn danger sm" id="delWeek">Delete this week</button></div>';
    $("payBox").innerHTML = h;
    async function save(lime, upd) {
      upd.updated_at = new Date().toISOString();
      var x = await sb.from("payroll_entries").update(upd).eq("week_start", w.week_start).eq("lime_name", lime);
      if (x.error) alert("Could not save: " + x.error.message);
      drawWeek(w); drawTeamTasks(lastWeeks);
    }
    $("payBox").querySelectorAll("[data-fee]").forEach(function (i) { i.onchange = function () { save(i.dataset.fee, { fee_per_task: Math.max(0, +i.value || 0), fee_override: true }); }; });
    $("payBox").querySelectorAll("[data-bonus]").forEach(function (i) { i.onchange = function () { save(i.dataset.bonus, { bonus: +i.value || 0 }).then(function () { drawBonuses(); }); }; });
    if ($("splitEdit")) $("splitEdit").onclick = function () { editSplit(w, rows); };
    $("payBox").querySelectorAll("[data-van]").forEach(function (c) { c.onchange = function () {
      var e = rows.find(function (x) { return x.lime_name === c.dataset.van; }), upd = { adj_passthrough: c.checked };
      if (c.checked && !e.adjustment_note) upd.adjustment_note = "Van rental payment";
      if (!c.checked && e.adjustment_note === "Van rental payment") upd.adjustment_note = null;
      save(c.dataset.van, upd); }; });
    $("payBox").querySelectorAll("[data-adj]").forEach(function (i) { i.onchange = function () { save(i.dataset.adj, { adjustment: +i.value || 0 }); }; });
    $("payBox").querySelectorAll("[data-auto]").forEach(function (b) { b.onclick = async function () {
      await sb.from("payroll_entries").update({ fee_override: false }).eq("week_start", w.week_start).eq("lime_name", b.dataset.auto);
      await sb.rpc("payroll_recalc", { p_start: w.week_start }); drawWeek(w);
    }; });
    $("recalc").onclick = async function () { var x = await sb.rpc("payroll_recalc", { p_start: w.week_start }); if (x.error) alert("Could not recalculate."); drawWeek(w); };
    $("delWeek").onclick = async function () {
      if (!confirm("Delete the week of " + weekLabel(w.week_start, w.week_end) + "? It disappears from everyone's Earnings tab. You can upload the Lime report again to bring it back (bonuses would need re-entering).")) return;
      var x = await sb.from("payroll_weeks").delete().eq("week_start", w.week_start);
      if (x.error) { alert("Could not delete."); return; }
      await sb.rpc("referrals_refresh");
      payWeek = null; loadWeeks();
    };
    if ($("limeDl")) $("limeDl").onclick = async function () {
      var x = await sb.storage.from("lime-reports").createSignedUrl(w.pdf_path, 120, { download: w.source_file || "lime_report.pdf" });
      if (x.error) { alert("Could not get the PDF."); return; }
      location.href = x.data.signedUrl;
    };
    $("csv").onclick = function () {
      var q = function (s) { s = String(s == null ? "" : s); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
      var lines = [["Name", "Lime name", "Tasks", "Gross Pay", "Rent", "Rent Total", "Bonus", "Adjustment", "Actual Pay", "Lime bonus (to VOS)", "Marketing fee"]].concat(rows.map(function (e) {
        return [personName(e.email), e.lime_name, e.tasks, Number(e.gross).toFixed(2), Number(e.fee_per_task).toFixed(2), Number(e.rent_total).toFixed(2), Number(e.bonus).toFixed(2), Number(e.adjustment || 0).toFixed(2), Number(e.actual_pay).toFixed(2), Number(e.lime_bonus || 0).toFixed(2), Number(e.marketing_fee || 0).toFixed(2)];
      })).concat([["Total", "", T.tasks, T.gross.toFixed(2), "", T.rent.toFixed(2), T.bonus.toFixed(2), T.adj.toFixed(2), T.pay.toFixed(2)]]);
      var blob = new Blob([lines.map(function (l) { return l.map(q).join(","); }).join("\n")], { type: "text/csv" });
      var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "VOS_payroll_" + w.week_start + "_to_" + w.week_end + ".csv"; a.click();
    };
  }
  async function handleUpload(file) {
    var err = $("upErr"), msg = $("upMsg"); err.textContent = ""; $("mapBox").innerHTML = ""; msg.textContent = "Reading the report…";
    var rep;
    try { rep = await window.parseLimeReport(new Uint8Array(await file.arrayBuffer())); }
    catch (e) { console.error(e); msg.textContent = ""; err.textContent = "Couldn't read that PDF: " + (e.message || e); return; }
    var sumT = rep.rows.reduce(function (a, x) { return a + x.tasks + (x.bonusTasks || 0); }, 0), sumG = Math.round(rep.rows.reduce(function (a, x) { return a + x.gross + (x.limeBonus || 0); }, 0) * 100) / 100;
    var sumB = Math.round(rep.rows.reduce(function (a, x) { return a + (x.limeBonus || 0); }, 0) * 100) / 100;
    var check = rep.totalTasks == null || (sumT === rep.totalTasks && Math.abs(sumG - rep.totalFee) < 0.01);
    msg.textContent = "Week " + weekLabel(rep.weekStart, rep.weekEnd) + ": " + rep.rows.length + " people, " + sumT + " tasks, " + money(sumG) + (check ? " ✓ matches the report total" : "") + (sumB ? " · includes a " + money(sumB) + " Lime bonus paid to VOS (not added to anyone's pay)" : "");
    if (!check) { err.textContent = "The rows don't add up to the report total (" + rep.totalTasks + " tasks, " + money(rep.totalFee) + "). Please check the PDF or send it to your developer."; return; }
    var known = await sb.from("lime_names").select("*");
    var map = {}; (known.data || []).forEach(function (k) { map[k.lime_name] = k.email; });
    var unknown = rep.rows.filter(function (x) { return !map[x.limeName]; });
    if (!unknown.length) return importWithBonus(rep, file.name, file);
    function guess(n) {
      var first = n.toLowerCase().split(" ")[0];
      var m = (data.people || []).filter(function (p) { var f = p.full_name.toLowerCase().split(" ")[0]; return f === first || (first.length >= 3 && (f.indexOf(first) === 0 || first.indexOf(f) === 0)); });
      return m.length === 1 ? m[0].email : "";
    }
    $("mapBox").innerHTML = '<div class="card warn" style="margin-top:14px"><h3>Who is who? (only needed once per name)</h3><p class="small">These Lime names are new. Pick the person each one belongs to. Next time they\'ll be matched automatically.</p>' +
      unknown.map(function (x, i) {
        return '<div class="maprow" style="margin-top:10px"><div class="row" style="align-items:center"><div style="flex:0 0 140px"><b>' + esc(x.limeName) + '</b><div class="tiny">' + x.tasks + " tasks</div></div><div><select data-map=\"" + esc(x.limeName) + '" data-i="' + i + '">' + peopleOptions(guess(x.limeName), "Choose a person…") + '<option value="__new">+ Not in the system: add a new person…</option></select></div></div>' +
          '<div class="newp" id="newp' + i + '" hidden style="margin:8px 0 0;padding:12px 14px;border:1px dashed var(--line);border-radius:10px;background:#fff">' +
          '<p class="small muted" style="margin:0 0 6px">This adds them to the team list. When they create a portal account with this email, they\'ll see their pay automatically.</p>' +
          '<div class="row"><div><label for="npName' + i + '">Full name</label><input type="text" id="npName' + i + '" maxlength="80" value="' + esc(x.limeName) + '"></div>' +
          '<div><label for="npEmail' + i + '">Email</label><input type="email" id="npEmail' + i + '"></div>' +
          '<div><label for="npPhone' + i + '">Phone (optional)</label><input type="tel" id="npPhone' + i + '" maxlength="30"></div></div>' +
          '<label for="npPlan' + i + '">Pay plan</label><select id="npPlan' + i + '" style="max-width:340px">' + planOptions("scale_100") + "</select></div></div>";
      }).join("") +
      '<button class="btn" style="margin-top:14px" id="mapGo">Save and add the week</button></div>';
    $("mapBox").querySelectorAll("select[data-map]").forEach(function (s) {
      s.onchange = function () { var box = $("newp" + s.dataset.i); box.hidden = s.value !== "__new"; if (!box.hidden) $("npEmail" + s.dataset.i).focus(); };
    });
    $("mapGo").onclick = async function () {
      err.textContent = "";
      var picks = [], missing = [], adds = [], bad = [];
      $("mapBox").querySelectorAll("select[data-map]").forEach(function (s) {
        if (!s.value) { missing.push(s.dataset.map); return; }
        if (s.value === "__new") {
          var i = s.dataset.i, row = { full_name: $("npName" + i).value.trim(), email: $("npEmail" + i).value.trim().toLowerCase(), phone: $("npPhone" + i).value.trim(), pay_plan: $("npPlan" + i).value };
          if (!row.full_name || !/^\S+@\S+\.\S+$/.test(row.email)) { bad.push(s.dataset.map); return; }
          adds.push(row); picks.push({ lime_name: s.dataset.map, email: row.email, updated_at: new Date().toISOString() });
        } else picks.push({ lime_name: s.dataset.map, email: s.value, updated_at: new Date().toISOString() });
      });
      if (missing.length) { err.textContent = "Please choose a person for: " + missing.join(", "); return; }
      if (bad.length) { err.textContent = "Please enter a name and a valid email for the new person: " + bad.join(", "); return; }
      for (var k = 0; k < adds.length; k++) {
        var known = (data.people || []).some(function (p) { return p.email === adds[k].email; });
        if (known) continue; // already on the team: just link the Lime name to them
        var ins = await sb.from("roster_invites").insert(adds[k]);
        if (ins.error && ins.error.code !== "23505") { err.textContent = "Could not add " + adds[k].full_name + ": " + ins.error.message; return; }
      }
      var x = await sb.from("lime_names").upsert(picks);
      if (x.error) { err.textContent = "Could not save: " + x.error.message; return; }
      if ($("mapBox")) $("mapBox").innerHTML = "";
      if (adds.length) { await loadAll(); await loadPeople(); }
      importWithBonus(rep, file.name, file);
    };
  }
  // A report with a Lime bonus can't be added until the admin decides how the bonus is split (required step).
  async function importWithBonus(rep, fileName, file) {
    var owners = rep.rows.filter(function (x) { return x.limeBonus > 0; });
    if (!owners.length) return doImport(rep, fileName, file);
    var total = Math.round(owners.reduce(function (t, x) { return t + x.limeBonus; }, 0) * 100) / 100;
    // Re-uploading a week whose bonus was already split: keep what's there.
    var ex = await sb.from("payroll_entries").select("lime_bonus").eq("week_start", rep.weekStart).gt("lime_bonus", 0);
    var prev = (ex.data || []).reduce(function (t, x) { return t + +x.lime_bonus; }, 0);
    if (Math.abs(prev - total) < 0.005) return doImport(rep, fileName, file, null, " This week's Lime bonus was already split; use Split bonus on the week to change it.");
    var plan = await askBonusPlan(rep, owners, total);
    if (!plan) { if ($("upMsg")) $("upMsg").textContent = "Upload cancelled. Nothing was saved."; if ($("limePdf")) $("limePdf").value = ""; return; }
    return doImport(rep, fileName, file, plan);
  }
  async function askBonusPlan(rep, owners, total, pre) {
    var ln = await sb.from("lime_names").select("lime_name,email");
    var names = (ln.data || []).slice().sort(function (a, b) { return personName(a.email).localeCompare(personName(b.email)); });
    var emailOf = {}; names.forEach(function (n) { emailOf[n.lime_name] = n.email; });
    var inWeek = {}; rep.rows.forEach(function (x) { inWeek[x.limeName] = 1; });
    var opts = '<option value="">Choose a person…</option>' + names.map(function (n) { return '<option value="' + esc(n.lime_name) + '">' + esc(personName(n.email)) + (inWeek[n.lime_name] ? "" : " (not in this report)") + "</option>"; }).join("");
    var first = function (lime) { return personName(emailOf[lime] || lime).split(" ")[0]; };
    return new Promise(function (resolve) {
      var m = modal('<h2>' + (pre ? "Split this week\'s Lime bonus" : "Allocate this week\'s Lime bonus") + '</h2>' +
        '<p class="small">Week ' + esc(weekLabel(rep.weekStart, rep.weekEnd)) + ". Lime paid " + owners.map(function (o) { return "<b>" + money(o.limeBonus) + "</b> on " + esc(personName(emailOf[o.limeName] || o.limeName)) + "'s account"; }).join(" and ") +
        ". " + (pre ? "Change who gets a bonus and how much goes to marketing." : "Allocate bonuses to associates and the marketing fee before this week is added.") + " Whatever is left is VOS\'s bonus.</p>" +
        '<h3 class="sep-h" style="margin-top:14px">Give to associates</h3><div id="baLines"></div>' +
        '<button type="button" class="linkbtn" id="baMore" style="margin-top:6px">+ Add another person</button>' +
        owners.map(function (o) { return '<h3 class="sep-h">Marketing fee</h3><div class="hrow" style="gap:8px;align-items:center"><input type="number" step="0.01" min="0" data-bamk="' + esc(o.limeName) + '" placeholder="$ 0.00" style="max-width:140px" value="' + (pre && pre.mk[o.limeName] ? pre.mk[o.limeName].toFixed(2) : "") + '"><span class="tiny">Recorded separately; not part of anyone\'s pay.</span></div>'; }).join("") +
        '<div class="ba-sum" id="baSum"></div><div class="error" id="baErr"></div>' +
        '<div class="toolbar" style="margin:14px 0 0;justify-content:flex-end"><button type="button" class="btn ghost" id="baCancel">' + (pre ? "Cancel" : "Cancel upload") + '</button><button type="button" class="btn" id="baGo">' + (pre ? "Save" : "Save and add the week") + '</button></div>');
      var lines = m.querySelector("#baLines");
      var addLine = function (v) {
        var d = document.createElement("div"); d.className = "ba-line";
        d.innerHTML = '<select class="baWho">' + opts + '</select><input type="number" step="0.01" min="0" class="baAmt" placeholder="$ amount"><input type="text" class="baNote" maxlength="120" placeholder="Reason they\'ll see" value="Bonus"><button type="button" class="linkbtn baX" aria-label="Remove line">✕</button>';
        if (v) { d.querySelector(".baWho").value = v.lime; d.querySelector(".baAmt").value = v.amt.toFixed(2); d.querySelector(".baNote").value = v.note; }
        d.querySelector(".baX").onclick = function () { d.remove(); upd(); };
        d.querySelectorAll("input,select").forEach(function (i) { i.oninput = upd; i.onchange = upd; });
        lines.appendChild(d);
      };
      var read = function () {
        var L = [], bad = "";
        lines.querySelectorAll(".ba-line").forEach(function (d) {
          var who = d.querySelector(".baWho").value, amt = Math.round((+d.querySelector(".baAmt").value || 0) * 100) / 100, note = d.querySelector(".baNote").value.trim();
          if (!who && !amt) return;
          if (!who) bad = "Choose who each amount is for."; else if (!(amt > 0)) bad = "Enter an amount for " + first(who) + ".";
          else L.push({ lime: who, email: emailOf[who], amt: amt, note: note || "Bonus" });
        });
        var mk = {}, mkT = 0;
        m.querySelectorAll("[data-bamk]").forEach(function (i) { var v = Math.round((+i.value || 0) * 100) / 100; if (v < 0) bad = "Marketing fee can't be negative."; if (v) { mk[i.dataset.bamk] = v; mkT += v; } });
        var given = L.reduce(function (t, x) { return t + x.amt; }, 0);
        return { lines: L, mk: mk, given: Math.round(given * 100) / 100, mkT: Math.round(mkT * 100) / 100, bad: bad };
      };
      var upd = function () {
        var r = read(), left = Math.round((total - r.given - r.mkT) * 100) / 100;
        m.querySelector("#baSum").innerHTML = '<div><span>Lime bonus</span><b>' + money(total) + '</b></div><div><span>To associates</span><b>' + money(r.given) + '</b></div><div><span>Marketing</span><b>' + money(r.mkT) + '</b></div><div class="' + (left < 0 ? "neg" : "") + '"><span>VOS bonus</span><b>' + (left < 0 ? "−" : "") + money(Math.abs(left)) + "</b></div>" +
          '<p class="tiny" style="grid-column:1/-1;margin:4px 0 0">' + (left < 0 ? (pre ? "That's more than the Lime bonus; the extra comes out of VOS cut." : "That's more than the Lime bonus. Lower an amount.") : "The rest is VOS's bonus. It counts as VOS earnings and only shows in the admin console.") + "</p>";
        return left;
      };
      m.querySelectorAll("[data-bamk]").forEach(function (i) { i.oninput = upd; });
      if (pre && pre.lines.length) pre.lines.forEach(addLine); else addLine();
      upd();
      m.querySelector("#baMore").onclick = function () { addLine(); upd(); };
      m.querySelector("#baCancel").onclick = function () { m.remove(); resolve(null); };
      m.querySelector("#baGo").onclick = function () {
        var r = read(), left = upd(), err = m.querySelector("#baErr");
        if (r.bad) { err.textContent = r.bad; return; }
        if (left < -0.004 && !pre) { err.textContent = "The amounts add up to more than the Lime bonus (" + money(total) + ")."; return; }
        if (left < -0.004 && !confirm("That's " + money(-left) + " more than the Lime bonus. The extra comes out of VOS cut. Save anyway?")) return;
        if (!r.lines.length && !pre && !confirm("Give none of the " + money(total) + " Lime bonus to associates this week?")) return;
        m.remove(); resolve(r);
      };
    });
  }
  async function doImport(rep, fileName, file, plan, extraMsg) {
    var err = $("upErr");
    var r = await sb.rpc("payroll_import", { p_start: rep.weekStart, p_end: rep.weekEnd, p_rows: rep.rows, p_file: fileName, p_lime_tasks: rep.totalTasks, p_lime_fee: rep.totalFee });
    if (r.error) { if ($("upErr")) $("upErr").textContent = "Could not add the week: " + r.error.message; else alert("Could not add the week: " + r.error.message); return; }
    var planErr = [];
    if (plan) {
      for (var i = 0; i < plan.lines.length; i++) {
        var L = plan.lines[i], b = await addBonus(rep.weekStart, L.lime, L.email, L.amt, L.note);
        if (b.error) planErr.push(personName(L.email) + ": " + b.error.message);
      }
      for (var k in plan.mk) {
        var mu = await sb.from("payroll_entries").update({ marketing_fee: plan.mk[k], updated_at: new Date().toISOString() }).eq("week_start", rep.weekStart).eq("lime_name", k);
        if (mu.error) planErr.push("Marketing fee: " + mu.error.message);
      }
      extraMsg = planErr.length ? " Some bonus lines didn't save (" + planErr.join("; ") + "). Add them under Bonuses." : " Lime bonus allocated: " + money(plan.given) + " to associates" + (plan.mkT ? ", " + money(plan.mkT) + " marketing" : "") + ".";
    }
    // Keep a copy of the Lime report PDF with the week (admins only).
    var stored = false;
    if (file) {
      var path = rep.weekStart + "/" + fileName.replace(/[^\w.\-]+/g, "_");
      var up = await sb.storage.from("lime-reports").upload(path, file, { upsert: true, contentType: "application/pdf" });
      if (!up.error) { var pw = await sb.from("payroll_weeks").update({ pdf_path: path }).eq("week_start", rep.weekStart); stored = !pw.error; }
    }
    if (!$("upMsg")) return; // you switched tabs while it was saving; the week is saved
    $("upMsg").textContent = "Added: week " + weekLabel(rep.weekStart, rep.weekEnd) + " for " + r.data.length + " people. Their Earnings tabs are updated." + (stored ? " The PDF is saved with this week." : " (The PDF copy couldn't be saved. Try uploading it again.)") + (extraMsg || "");
    $("limePdf").value = ""; payWeek = rep.weekStart; loadWeeks();
  }

  // ---------- Referrals ----------
  async function drawReferrals() {
    var v = $("view");
    v.innerHTML = '<div class="card"><h2>Add a referral</h2><p class="small muted">Add it as soon as someone is referred. The discount starts automatically the Monday after <b>both</b> the referrer and the referred person have reached <b>200 tasks</b> (counted from the Lime reports you upload), then lasts 3 months: $0.05 off per task for the referrer ($0.10 if they\'re on the $0.80 or $1.00 scale). Referrals add up.</p>' +
      '<form id="refForm" novalidate><div class="row"><div><label for="refBy">Who referred</label><select id="refBy"></select></div>' +
      '<div><label for="refWho">Who they referred</label><select id="refWho"></select></div></div>' +
      '<p class="small muted" style="margin:8px 0 0">New person not in the list yet? Add them in <b>Team list</b> first.</p>' +
      '<div id="refByInfo" class="small" style="margin-top:10px"></div>' +
      '<label style="display:flex;gap:10px;align-items:flex-start;font-weight:400;margin-top:14px"><input type="checkbox" id="refPast" style="margin-top:4px"><span>They already passed 200 tasks before payroll was on this site. Start the discount on a set date instead.</span></label>' +
      '<div id="refDateBox" class="hidden" style="max-width:220px"><label for="refDate">Discount starts</label><input type="date" id="refDate"></div>' +
      '<button class="btn" style="margin-top:16px">Add referral</button><div class="error" id="refErr"></div></form></div>' +
      '<div class="card"><h2>Referral discounts</h2><div class="tablewrap" id="refList"><p class="muted">Loading…</p></div></div>';
    await loadPeople();
    $("refBy").innerHTML = peopleOptions("", "Choose a person…");
    $("refWho").innerHTML = peopleOptions("", "Choose a person…");
    $("refDate").value = iso(new Date());
    $("refPast").onchange = function () { $("refDateBox").classList.toggle("hidden", !this.checked); };
    $("refBy").onchange = async function () {
      var box = $("refByInfo"); box.innerHTML = "";
      if (!this.value) return;
      var t = await sb.rpc("admin_person_tasks", { p_email: this.value }); var x = (t.data && t.data[0]) || { payroll_tasks: 0, prior_tasks: 0 };
      var total = x.payroll_tasks + x.prior_tasks;
      box.innerHTML = total >= 200
        ? '<span class="badge green">' + esc(personName(this.value)) + " has 200+ tasks on record</span>"
        : '<span class="badge amber">' + esc(personName(this.value)) + " has " + total + " / 200 tasks on record</span>" +
          '<label style="display:flex;gap:10px;align-items:flex-start;font-weight:400;margin-top:8px"><input type="checkbox" id="refPrior" style="margin-top:4px"><span>They had already done 200+ tasks before payroll was on this site</span></label>';
    };
    $("refForm").onsubmit = async function (e) {
      e.preventDefault();
      var err = $("refErr"); err.className = "error"; err.textContent = "";
      var by = $("refBy").value, who = $("refWho").value, past = $("refPast").checked;
      if (!by) { err.textContent = "Choose who made the referral."; return; }
      if (!who) { err.textContent = "Choose who they referred."; return; }
      if (by === who) { err.textContent = "Someone can't refer themselves."; return; }
      if (past && !$("refDate").value) { err.textContent = "Choose the start date."; return; }
      var row = { referrer_email: by, referred_email: who, referred_name: personName(who), mode: past ? "manual" : "tasks", starts_on: past ? $("refDate").value : null, ends_on: null };
      if ($("refPrior") && $("refPrior").checked) {
        var bl = await sb.from("person_baselines").upsert({ email: by, prior_tasks: 200, updated_at: new Date().toISOString() });
        if (bl.error) { err.textContent = "Could not save: " + bl.error.message; return; }
      }
      var r = await sb.from("referrals").insert(row).select().single();
      if (r.error) { err.textContent = "Could not add: " + r.error.message; return; }
      if (past) await recalcWeeksBetween(r.data.starts_on, r.data.ends_on);
      else await sb.rpc("referrals_refresh");
      err.className = "notice";
      err.textContent = past ? "Added. " + personName(by) + "'s discount runs until " + fmtDate(r.data.ends_on + "T12:00:00") + "."
        : "Added. " + personName(by) + "'s discount starts automatically once both of them have reached 200 tasks.";
      $("refWho").value = ""; $("refByInfo").innerHTML = ""; $("refPast").checked = false; $("refDateBox").classList.add("hidden");
      await loadPeople(); listReferrals();
    };
    listReferrals();
  }
  async function recalcWeeksBetween(a, b) {
    var w = await sb.from("payroll_weeks").select("week_start").gte("week_start", a).lt("week_start", b);
    for (var i = 0; i < (w.data || []).length; i++) await sb.rpc("payroll_recalc", { p_start: w.data[i].week_start });
  }
  async function listReferrals() {
    var r = await sb.rpc("admin_referrals");
    var refs = r.data || [], today = iso(new Date());
    var summary = (data.people || []).filter(function (p) { return p.referrals > 0; }).map(function (p) {
      return '<li><span><b>' + esc(p.full_name) + "</b> · " + p.referrals + " active referral" + (p.referrals > 1 ? "s" : "") + '</span><span class="small">' + esc(planLabel(p.plan)) + " → <b>$" + Number(p.fee_now).toFixed(2) + " per task</b> now</span></li>";
    }).join("");
    $("refList").innerHTML = (summary ? '<ul class="list" style="margin-bottom:16px">' + summary + "</ul>" : "") +
      (refs.length ? "<table><thead><tr><th>Referrer</th><th>Referred</th><th>Status</th><th>Starts</th><th>Ends</th><th></th></tr></thead><tbody>" + refs.map(function (x) {
        var status;
        if (!x.starts_on) {
          var t = x.referred_tasks || 0, rt = x.referrer_tasks || 0, parts = [];
          if (t < 200) parts.push(esc(personName(x.referred_email)) + ": " + t + " / 200");
          if (rt < 200) parts.push(esc(personName(x.referrer_email)) + " (referrer): " + rt + " / 200");
          status = '<span class="badge amber">Waiting</span><div class="tiny">' + parts.join("<br>") + "</div>" +
            (rt < 200 ? '<button class="link tiny" data-prior="' + esc(x.referrer_email) + '">Referrer already had 200+ before payroll</button>' : "");
        } else if (x.starts_on > today) status = '<span class="badge blue">Starts ' + fmtDate(x.starts_on + "T12:00:00") + "</span>";
        else if (x.ends_on > today) status = '<span class="badge green">Active</span>';
        else status = '<span class="badge">Ended</span>';
        return "<tr><td><b>" + esc(personName(x.referrer_email)) + "</b></td><td>" + esc(x.referred_email ? personName(x.referred_email) : x.referred_name) + "</td><td>" + status +
          (x.mode === "manual" ? '<div class="tiny">Start date set by hand</div>' : "") + "</td><td>" + (x.starts_on ? fmtDate(x.starts_on + "T12:00:00") : "—") + "</td><td>" + (x.ends_on ? fmtDate(x.ends_on + "T12:00:00") : "—") +
          '</td><td><button class="btn danger sm" data-delref="' + x.id + '" data-a="' + (x.starts_on || "") + '" data-b="' + (x.ends_on || "") + '">Delete</button></td></tr>';
      }).join("") + "</tbody></table>" : '<p class="muted">No referrals yet.</p>');
    $("refList").querySelectorAll("[data-prior]").forEach(function (b) {
      b.onclick = async function () {
        if (!confirm(personName(b.dataset.prior) + " had already done 200+ tasks before payroll was on this site?")) return;
        var x = await sb.from("person_baselines").upsert({ email: b.dataset.prior, prior_tasks: 200, updated_at: new Date().toISOString() });
        if (x.error) { alert("Could not save."); return; }
        await sb.rpc("referrals_refresh"); await loadPeople(); listReferrals();
      };
    });
    $("refList").querySelectorAll("[data-delref]").forEach(function (b) {
      b.onclick = async function () {
        if (!confirm("Delete this referral? If its discount already applied, the referrer's rent goes back up for those weeks.")) return;
        var x = await sb.from("referrals").delete().eq("id", b.dataset.delref);
        if (x.error) { alert("Could not delete."); return; }
        if (b.dataset.a) await recalcWeeksBetween(b.dataset.a, b.dataset.b);
        await loadPeople(); listReferrals();
      };
    });
  }

  // ---------- Schedule ----------
  function slotsOf(t) {
    var l = [];
    for (var n = 1; n <= t.advanced_seats; n++) l.push(n === 1 ? "" : "-" + n);
    for (var m = 1; m <= t.beginner_seats; m++) l.push(m === 1 ? "-t" : "-t" + m);
    return l;
  }
  function shortName(n) { var p = String(n || "").trim().split(/\s+/); return p.length > 1 ? p[0] + " " + p[p.length - 1][0] + "." : p[0]; }
  // Same layout as the associates' Battery Schedule (week tabs, day tabs, shift cards), plus admin tools.
  var schedDay = null;
  async function drawSchedule() {
    var v = $("view");
    var startMon = mondayOf(parseDate(data.settings.schedule_start)), thisMon = mondayOf(new Date());
    var homeMon = thisMon > startMon ? thisMon : startMon;
    var weekMon = function (w) { var d = new Date(homeMon); d.setDate(d.getDate() + w * 7); return d; };
    var mon = weekMon(schedWeek), sun = new Date(mon); sun.setDate(sun.getDate() + 6);
    var todayIso = iso(new Date());
    var days = []; for (var i = 0; i < 7; i++) { var d0 = new Date(mon); d0.setDate(d0.getDate() + i); days.push(d0); }
    if (schedDay === null) { schedDay = 0; days.forEach(function (d, i) { if (iso(d) === todayIso) schedDay = i; }); }
    var wlabel = function (w) {
      var a = weekMon(w), z = new Date(a); z.setDate(z.getDate() + 6);
      var rel = a.getTime() === thisMon.getTime() ? "This week" : a.getTime() - thisMon.getTime() === 7 * 864e5 ? "Next week" : a.getTime() - thisMon.getTime() === -7 * 864e5 ? "Last week" : "Week of " + MON[a.getMonth()] + " " + a.getDate();
      return rel + " (" + MON[a.getMonth()] + " " + a.getDate() + "–" + (z.getMonth() !== a.getMonth() ? MON[z.getMonth()] + " " : "") + z.getDate() + ")";
    };
    var first = Math.min(schedWeek, Math.max(schedWeek - 1, 0)), wks = [first, first + 1, first + 2];
    if (wks.indexOf(schedWeek) < 0) wks = [schedWeek - 1, schedWeek, schedWeek + 1];
    v.innerHTML =
      '<div class="card"><div class="toolbar" style="justify-content:space-between;margin:0 0 8px"><h2 style="margin:0">Battery Schedule</h2><div class="schedstats" id="wstats"></div></div>' +
      '<div class="tabs" id="weeks"><button class="tab" id="pw" aria-label="Earlier weeks">‹</button>' +
        wks.map(function (w) { return '<button class="tab' + (w === schedWeek ? " on" : "") + '" data-w="' + w + '">' + wlabel(w) + "</button>"; }).join("") +
        '<button class="tab" id="nw" aria-label="Later weeks">›</button></div>' +
      '<div class="tabs" id="dtabs">' + days.map(function (d, i) { return '<button class="tab' + (i === schedDay ? " on" : "") + '" data-d="' + i + '">' + DAYS[i] + " " + d.getDate() + '<span class="dc" data-dc="' + iso(d) + '"></span></button>'; }).join("") + "</div>" +
      '<div id="slots"><p class="muted">Loading…</p></div></div>' +
      '<div class="card"><h2>Who\'s working this week</h2><div id="wwho"></div></div>';
    $("weeks").querySelectorAll("[data-w]").forEach(function (b) { b.onclick = function () { schedWeek = +b.dataset.w; schedDay = null; drawSchedule(); }; });
    $("pw").onclick = function () { schedWeek--; schedDay = null; drawSchedule(); };
    $("nw").onclick = function () { schedWeek++; schedDay = null; drawSchedule(); };
    $("dtabs").querySelectorAll("[data-d]").forEach(function (b) { b.onclick = function () { schedDay = +b.dataset.d; drawSchedule(); }; });

    var mineS = ++schedSeq;
    var r = await sb.rpc("schedule_between", { d1: iso(mon), d2: iso(sun) });
    if (tab !== "schedule" || mineS !== schedSeq) return;
    if (r.error) { $("slots").innerHTML = '<p class="error">Could not load the schedule.</p>'; return; }
    var by = {}; (r.data || []).forEach(function (x) { by[x.slot_id] = x; });
    var types = data.types.filter(function (t) { return t.active; });
    var dayN = function (di) { return Object.keys(by).filter(function (k) { return k.slice(0, 10) === di; }).length; };
    $("dtabs").querySelectorAll("[data-dc]").forEach(function (el) { var n = dayN(el.dataset.dc); el.textContent = " · " + n + "/" + data.settings.day_cap; });

    // Shift cards for the chosen day
    var dd = days[schedDay], di = iso(dd), now = new Date();
    var html = '<p class="small muted" style="margin:0 0 10px">' + DAYS[schedDay] + " " + MON[dd.getMonth()] + " " + dd.getDate() + ": " + dayN(di) + " of " + data.settings.day_cap + " spots taken</p>";
    if (di < data.settings.schedule_start) { var sd = parseDate(data.settings.schedule_start); html += '<div class="slot muted">The schedule opens ' + DAYS[(sd.getDay() + 6) % 7] + ", " + MON[sd.getMonth()] + " " + sd.getDate() + ".</div>"; }
    else html += types.map(function (t) {
      var st = new Date(dd); st.setHours(+t.code.slice(0, 2), +t.code.slice(2), 0, 0); var closed = st < now;
      return '<div class="slot"><div class="time">' + DAYS[schedDay] + " " + MON[dd.getMonth()] + " " + dd.getDate() + ", " + esc(t.start_label) + '</div><div class="back">Back by ' + esc(t.end_label) + "</div>" +
        slotsOf(t).map(function (suf) {
          var id = di + "-" + t.code + suf, x = by[id], tr = suf.indexOf("-t") === 0;
          var tag = tr ? '<span class="tag">BEGINNER · 25</span>' : "";
          if (x) return '<div class="seat' + (tr ? " trainee" : "") + '"><span>' + tag + esc(x.full_name) + "</span>" +
            '<button class="btn danger sm" data-rm="' + esc(id) + '" data-name="' + esc(x.full_name) + '" data-when="' + esc(DAYS[schedDay] + " " + MON[dd.getMonth()] + " " + dd.getDate() + ", " + t.start_label) + '">Remove</button></div>';
          return '<div class="seat open' + (tr ? " trainee" : "") + '"><span' + (tr ? "" : ' style="color:var(--muted)"') + ">" + tag + (closed ? "Closed" : "Open") + "</span></div>";
        }).join("") + "</div>";
    }).join("");
    $("slots").innerHTML = html;

    // Week totals and who's working
    var total = 0, open = 0, people = {};
    days.forEach(function (d) { var x = iso(d); types.forEach(function (t) { slotsOf(t).forEach(function (suf) {
      var s2 = by[x + "-" + t.code + suf];
      if (s2) { total++; people[s2.user_id] = people[s2.user_id] || { name: s2.full_name, n: 0 }; people[s2.user_id].n++; }
      else if (x >= todayIso && x >= data.settings.schedule_start) open++;
    }); }); });
    var list = Object.keys(people).map(function (k) { return people[k]; }).sort(function (a, b) { return b.n - a.n || a.name.localeCompare(b.name); });
    $("wstats").innerHTML = '<span class="badge green">' + total + " sign-up" + (total === 1 ? "" : "s") + '</span><span class="badge">' + list.length + " people</span>" +
      '<span class="badge' + (open ? " amber" : "") + '">' + open + " open spot" + (open === 1 ? "" : "s") + "</span>";
    $("wwho").innerHTML = list.length
      ? '<div class="tablewrap"><table><thead><tr><th>Name</th><th class="num">Shifts</th><th class="num">Hours</th><th>20-hr min.</th></tr></thead><tbody>' + list.map(function (p) {
          return "<tr><td><b>" + esc(p.name) + '</b></td><td class="num">' + p.n + '</td><td class="num">' + p.n * 4 + "</td><td>" +
            (p.n >= 5 ? '<span class="badge green">Minimum met</span>' : '<span class="badge amber">' + (5 - p.n) + " short</span>") + "</td></tr>";
        }).join("") + "</tbody></table></div>"
      : '<p class="muted">Nobody has signed up for this week yet.</p>';

    $("slots").querySelectorAll("[data-rm]").forEach(function (b) {
      b.onclick = async function () {
        if (!confirm("Remove " + b.dataset.name + " from " + b.dataset.when + "?")) return;
        var x = await sb.from("shift_signups").delete().eq("slot_id", b.dataset.rm).select();
        if (x.error || !x.data.length) alert("Could not remove that sign-up.");
        drawSchedule();
      };
    });
  }

  // ---------- Waivers ----------
  var wQ = "", wShowOld = false;
  function drawWaivers() {
    var v = $("view");
    v.innerHTML = '<div class="card"><h2>Signed agreements and waivers</h2><div class="toolbar"><input type="search" id="wq" placeholder="Search name, phone, email, address…" value="' + esc(wQ) + '"><label class="small" style="display:flex;align-items:center;gap:6px;margin:0;font-weight:500"><input type="checkbox" id="wold"' + (wShowOld ? " checked" : "") + '> Show replaced copies</label><span class="muted small" id="wcount"></span></div><div class="tablewrap" id="wt"></div></div>';
    $("wq").oninput = function () { wQ = this.value; wTable(); };
    $("wold").onchange = function () { wShowOld = this.checked; wTable(); };
    wTable();
  }
  function wTable() {
    var q = wQ.trim().toLowerCase();
    // Each person's newest signature replaces their older ones; older copies are kept but hidden unless asked for.
    var seen = {}, replaced = {};
    data.waivers.forEach(function (w) { if (!w.user_id) return; if (seen[w.user_id]) replaced[w.id] = true; else seen[w.user_id] = true; });
    var nOld = Object.keys(replaced).length;
    var rows = data.waivers.filter(function (w) { return (wShowOld || !replaced[w.id]) && (!q || [w.full_name, w.phone, w.email, w.home_address, w.business_name].join(" ").toLowerCase().indexOf(q) >= 0); });
    $("wcount").textContent = rows.length + " shown" + (nOld && !wShowOld ? " · " + nOld + " replaced cop" + (nOld === 1 ? "y" : "ies") + " hidden" : "");
    if (!rows.length) { $("wt").innerHTML = '<p class="muted">No waivers found.</p>'; return; }
    $("wt").innerHTML = "<table><thead><tr><th>Signed</th><th>Name</th><th>Phone</th><th>Email</th><th>Home address</th><th>Version</th><th>Portal account</th><th>ID</th><th>W-9</th><th></th></tr></thead><tbody>" +
      rows.map(function (w) {
        var a = w.user_id ? data.assoc.filter(function (x) { return x.user_id === w.user_id; })[0] : null;
        var cur = w.waiver_version === VOS.AGREEMENT_VERSION;
        return "<tr" + (replaced[w.id] ? ' style="opacity:.55"' : "") + "><td>" + esc(fmtDateTime(w.signed_at)) + (replaced[w.id] ? '<br><span class="badge">Replaced</span>' : !cur ? '<br><span class="badge amber">Older version</span>' : "") + "</td><td><b>" + esc(w.full_name) + "</b></td><td>" + esc(w.phone) + "</td><td>" + esc(w.email) + "</td>" +
          '<td class="small">' + (w.home_address ? esc(w.home_address) : '<span class="muted">Not given</span>') + "</td>" +
          '<td class="small">' + esc(w.waiver_version.replace("waiver 2026-11-20 / ", "")) + "</td><td>" + (a ? esc(a.full_name) : '<span class="muted">Not linked</span>') + "</td>" +
          '<td><div class="toolbar" style="margin:0;gap:6px">' + (w.user_id && !replaced[w.id] ? idButtons(w.user_id) : '<span class="muted small">—</span>') + "</div></td>" +
          '<td><div class="toolbar" style="margin:0;gap:6px">' + (w.user_id && !replaced[w.id] ? w9Button(w.user_id) : '<span class="muted small">—</span>') + "</div></td>" +
          '<td><button class="btn ghost sm" data-pdf="' + esc(w.pdf_path) + '" data-n="' + esc(w.full_name) + '">Download PDF</button></td></tr>';
      }).join("") + "</tbody></table>";
    $("wt").querySelectorAll("[data-pdf]").forEach(function (b) {
      b.onclick = function () {
        openFile("waivers", b.dataset.pdf, "VOS_Logistics_Agreement_and_Waiver_" + b.dataset.n.replace(/[^a-z0-9]+/gi, "_") + ".pdf", "save");
      };
    });
  }

  // ---------- Shift settings ----------
  // ---------- Emails (reminders, weekly pay, custom messages) ----------
  var emMode = "reminders", emWeek = null;
  async function drawEmails() {
    var v = $("view"), s = data.settings || {};
    v.innerHTML = '<div class="card"><h2>Email settings</h2><div class="row" style="max-width:620px">' +
      '<div><label for="emFrom">Sender name</label><input type="text" id="emFrom" maxlength="60" value="' + esc(s.email_from_name || "VOS Logistics") + '"></div>' +
      '<div><label for="emReply">Replies go to</label><input type="email" id="emReply" maxlength="200" placeholder="you@example.com" value="' + esc(s.email_reply_to || "") + '"></div></div>' +
      '<p class="small muted" style="margin:6px 0 0">Emails come from team@voslogisticstx.com. When an associate hits Reply, it goes to the address above.</p>' +
      '<button class="btn ghost sm" style="margin-top:12px" id="emSave">Save</button><span class="small" id="emSaved" style="margin-left:10px"></span></div>' +
      '<div class="card"><div class="ov-head"><h2 style="margin:0">Send an email</h2><div class="ovseg" role="tablist">' +
        [["reminders", "Reminders"], ["earnings", "Weekly pay"], ["custom", "Your own message"]].map(function (m) { return '<button data-em="' + m[0] + '"' + (emMode === m[0] ? ' class="on"' : "") + ">" + m[1] + "</button>"; }).join("") +
      '</div></div><div id="emBody"><p class="muted">Loading…</p></div>' +
      '<div class="toolbar" style="margin:16px 0 0;flex-wrap:wrap"><button class="btn ghost" id="emPrev">Preview</button><button class="btn ghost" id="emTest">Send a test to me</button><button class="btn" id="emSend">Send</button></div>' +
      '<div class="error" id="emErr"></div><div class="notice" id="emOk"></div></div>' +
      '<div class="card" id="emLogCard"><h2>Sent emails</h2><p class="muted">Loading…</p></div>';
    drawEmailLog();
    $("emSave").onclick = async function () {
      var reply = $("emReply").value.trim();
      if (reply && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(reply)) { $("emSaved").textContent = "That reply-to email doesn't look right."; return; }
      var r = await sb.from("portal_settings").update({ email_from_name: $("emFrom").value.trim() || "VOS Logistics", email_reply_to: reply || null, updated_at: new Date().toISOString() }).eq("id", true).select().single();
      if (r.error) { $("emSaved").textContent = "Could not save: " + r.error.message; return; }
      data.settings = r.data; $("emSaved").textContent = "Saved.";
    };
    v.querySelectorAll("[data-em]").forEach(function (b) { b.onclick = function () { emMode = b.dataset.em; drawEmails(); }; });
    var box = $("emBody"), rows = [], key = function (r) { return (r.kind || "") + "|" + r.email; };
    var lastLog = {};
    var logs = await sb.from("email_log").select("to_email,kind,sent_at").eq("status", "sent").order("sent_at", { ascending: false }).limit(2000);
    (logs.data || []).forEach(function (l) { var k = l.kind + "|" + l.to_email; if (!lastLog[k]) lastLog[k] = l.sent_at; });
    var sent = function (kind, email) { var t = lastLog[kind + "|" + email]; return t ? '<span class="badge">Emailed ' + esc(fmtDate(t)) + "</span>" : ""; };
    var listHtml = function (groups) {
      return groups.map(function (g) {
        if (!g.rows.length) return "";
        return '<h3 class="sep-h em-h"><span>' + esc(g.title) + ' <span class="tiny">(' + g.rows.length + ')</span> <button class="linkbtn tiny" data-all="' + g.id + '">Select all</button> · <button class="linkbtn tiny" data-none="' + g.id + '">None</button></span>' +
          (g.tpl ? '<button class="btn ghost sm" data-tpl="' + g.tpl + '">✎ Edit this email</button>' : "") + "</h3>" +
          '<div class="em-list">' + g.rows.map(function (r) {
            var i = rows.indexOf(r);
            return '<label class="em-row"><input type="checkbox" data-i="' + i + '" data-g="' + g.id + '"' + (r._on ? " checked" : "") + '><span class="em-name"><b>' + esc(r.name || r.email) + '</b> <span class="tiny">' + esc(r.email) + "</span></span>" +
              '<span class="em-info">' + r._info + "</span></label>";
          }).join("") + "</div>";
      }).join("") || '<p class="muted">Nobody to email here right now.</p>';
    };
    var bindList = function () {
      box.querySelectorAll("input[data-i]").forEach(function (c) { c.onchange = function () { rows[+c.dataset.i]._on = c.checked; count(); }; });
      box.querySelectorAll("[data-all],[data-none]").forEach(function (b) { b.onclick = function (e) { e.preventDefault(); var on = !!b.dataset.all, g = b.dataset.all || b.dataset.none;
        box.querySelectorAll('input[data-g="' + g + '"]').forEach(function (c) { c.checked = on; rows[+c.dataset.i]._on = on; }); count(); }; });
      count();
    };
    var count = function () { var n = rows.filter(function (r) { return r._on; }).length; $("emSend").textContent = n ? "Send to " + n + (n === 1 ? " person" : " people") : "Send"; $("emSend").disabled = !n; };
    var STEP = { notices: "e-sign & privacy", agreement: "agreement", agreement_update: "updated agreement", w9: "W-9" };
    var versions = { agreement: VOS.AGREEMENT_VERSION, w9: VOS.W9_REV, esign: VOS_NOTICES.ESIGN_VERSION, privacy: VOS_NOTICES.PRIVACY_VERSION };
    if (emMode === "reminders") {
      var r = await sb.rpc("admin_reminder_list", { p_agreement: versions.agreement, p_w9: versions.w9, p_esign: versions.esign, p_privacy: versions.privacy });
      if (r.error) { box.innerHTML = '<p class="error">Could not load: ' + esc(r.error.message) + "</p>"; return; }
      rows = (r.data || []).filter(function (x) { return x.kind === "account" || (x.missing || []).length; });
      rows.forEach(function (x) { x._on = true; x._info = (x.kind === "steps" ? "Needs: " + x.missing.map(function (m) { return STEP[m] || m; }).join(", ") : (x.last_week ? "Last worked " + esc(fmtDate(x.last_week + "T12:00:00")) : "Hasn't worked yet")) + " " + sent(x.kind, x.email); });
      box.innerHTML = '<p class="small muted">"Create your account" goes to people on the team list who haven\'t signed up. "Finish your steps" lists exactly what each person still needs to do.</p>' +
        listHtml([{ id: "a", tpl: "account", title: "Create your account", rows: rows.filter(function (x) { return x.kind === "account"; }) }, { id: "s", tpl: "steps", title: "Finish your steps", rows: rows.filter(function (x) { return x.kind === "steps"; }) }]);
    } else if (emMode === "earnings") {
      var wk = await sb.from("payroll_weeks").select("week_start,week_end").order("week_start", { ascending: false });
      var weeks = wk.data || []; if (!weeks.length) { box.innerHTML = '<p class="muted">Upload a Lime weekly report first.</p>'; count(); return; }
      if (!emWeek || !weeks.some(function (w) { return w.week_start === emWeek; })) emWeek = weeks[0].week_start;
      var p = await sb.rpc("admin_week_pay", { p_week: emWeek });
      if (p.error) { box.innerHTML = '<p class="error">Could not load: ' + esc(p.error.message) + "</p>"; return; }
      rows = (p.data || []).map(function (x) { x.kind = "earnings"; var already = lastLog["earnings " + emWeek + "|" + x.email]; x._on = !already;
        x._info = x.tasks + " tasks · <b>" + money(x.pay) + "</b>" + (Number(x.bonus) ? " · bonus " + money(x.bonus) : "") + " " + (already ? '<span class="badge">Emailed ' + esc(fmtDate(already)) + "</span>" : ""); return x; });
      box.innerHTML = '<label for="emWk">Week</label><select id="emWk" style="width:auto">' + weeks.map(function (w) { return '<option value="' + w.week_start + '"' + (w.week_start === emWeek ? " selected" : "") + ">" + weekLabel(w.week_start, w.week_end) + "</option>"; }).join("") + "</select>" +
        '<p class="small muted">Each person gets their own pay for that week: tasks, Lime pay, rent, any bonus or adjustment, and total. People already emailed for this week are unticked.</p>' +
        listHtml([{ id: "e", tpl: "earnings", title: "Worked this week", rows: rows }]);
      $("emWk").onchange = function () { emWeek = this.value; drawEmails(); };
    } else {
      var c = await sb.rpc("admin_contacts");
      if (c.error) { box.innerHTML = '<p class="error">Could not load: ' + esc(c.error.message) + "</p>"; return; }
      rows = (c.data || []).map(function (x) { x.kind = "custom"; x._on = false; x._info = (x.has_account ? "Has an account" : "No account yet") + (x.last_week ? " · last worked " + esc(fmtDate(x.last_week + "T12:00:00")) : ""); return x; });
      rows.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
      box.innerHTML = '<label for="emSubj">Subject</label><input type="text" id="emSubj" maxlength="120" placeholder="Schedule change this weekend">' +
        '<label for="emMsg">Message</label><textarea id="emMsg" rows="6" maxlength="5000" placeholder="Write your message. It starts with &quot;Hi {first name},&quot; automatically."></textarea>' +
        '<label style="display:flex;gap:8px;align-items:center;font-weight:400;margin-top:8px"><input type="checkbox" id="emLink" checked> Add an "Open my portal" button</label>' +
        '<p class="small muted" style="margin:10px 0 0">Choose who gets it: <button class="linkbtn" data-pick="all">Everyone</button> · <button class="linkbtn" data-pick="acct">People with an account</button> · <button class="linkbtn" data-pick="recent">Worked in the last 4 weeks</button> · <button class="linkbtn" data-pick="none">Nobody</button></p>' +
        listHtml([{ id: "c", title: "People", rows: rows }]);
      var cut = new Date(Date.now() - 28 * 864e5).toISOString().slice(0, 10);
      box.querySelectorAll("[data-pick]").forEach(function (b) { b.onclick = function () { var m = b.dataset.pick;
        rows.forEach(function (x) { x._on = m === "all" || (m === "acct" && x.has_account) || (m === "recent" && x.last_week && x.last_week >= cut); });
        box.querySelectorAll("input[data-i]").forEach(function (cb) { cb.checked = rows[+cb.dataset.i]._on; }); count(); }; });
    }
    bindList();
    box.querySelectorAll("[data-tpl]").forEach(function (b) { b.onclick = function () { editTemplate(b.dataset.tpl, versions); }; });
    var payload = function (extra) {
      var b = { type: emMode, versions: versions, week: emWeek, recipients: rows.filter(function (x) { return x._on; }).map(function (x) { return { email: x.email, kind: x.kind }; }) };
      if (emMode === "custom") { b.subject = $("emSubj").value.trim(); b.message = $("emMsg").value.trim(); b.link = $("emLink").checked; }
      return Object.assign(b, extra || {});
    };
    var call = async function (body) {
      var err = $("emErr"), ok = $("emOk"); err.textContent = ""; ok.textContent = "";
      if (emMode === "custom" && (!body.subject || !body.message)) { err.textContent = "Write a subject and a message first."; return null; }
      var r = await sb.functions.invoke("send-email", { body: body });
      if (r.error) {
        var m = r.error.message; try { var j = await r.error.context.json(); m = j.error || m; } catch (e) {}
        err.textContent = m === "not_configured" ? "The email service isn't connected yet. Finish the Resend setup, then try again." : "Couldn't send: " + m;
        return null;
      }
      return r.data;
    };
    $("emPrev").onclick = async function () {
      var b = payload({ dry_run: true }); if (!b.recipients.length && emMode !== "reminders") { $("emErr").textContent = "Tick at least one person to preview."; return; }
      var d = await call(b); if (!d) return;
      if (!d.preview.length) { $("emErr").textContent = "Tick at least one person to preview."; return; }
      var i = 0;
      var m = modal('<h2 id="pvT"></h2><p class="small muted" id="pvTo"></p><iframe id="pvF" title="Email preview" style="width:100%;height:420px;border:1px solid var(--line);border-radius:8px;background:#fff"></iframe>' +
        '<div class="toolbar" style="margin:12px 0 0;justify-content:space-between"><span><button class="btn ghost sm" id="pvP">‹ Previous</button> <button class="btn ghost sm" id="pvN">Next ›</button></span><button class="btn" id="pvX">Close</button></div>');
      var show = function () { var p = d.preview[i]; m.querySelector("#pvT").textContent = p.subject; m.querySelector("#pvTo").textContent = "To " + p.email + " · " + (i + 1) + " of " + d.preview.length; m.querySelector("#pvF").srcdoc = p.html; };
      m.querySelector("#pvP").onclick = function () { i = (i - 1 + d.preview.length) % d.preview.length; show(); };
      m.querySelector("#pvN").onclick = function () { i = (i + 1) % d.preview.length; show(); };
      m.querySelector("#pvX").onclick = function () { m.remove(); };
      show();
    };
    $("emTest").onclick = async function () {
      var me = session && session.user && session.user.email; if (!me) return;
      this.disabled = true; var d = await call(payload({ test_to: me })); this.disabled = false;
 if (d) drawEmailLog();
      if (d) $("emOk").textContent = d.results.length ? "Sent a test to " + me + " (" + d.results.length + " email" + (d.results.length > 1 ? "s" : "") + "). Check your inbox." + (d.results.some(function (x) { return x.status !== "sent"; }) ? " Some failed: " + d.results.map(function (x) { return x.detail; }).join("; ") : "") : "Nothing to send.";
    };
    $("emSend").onclick = async function () {
      var b = payload(); var n = b.recipients.length; if (!n) return;
      if (!confirm("Send " + (n === 1 ? "this email to 1 person" : "these emails to " + n + " people") + "?")) return;
      this.disabled = true; var d = await call(b); this.disabled = false;
      if (!d) return;
      var bad = d.results.filter(function (x) { return x.status !== "sent"; });
      if (bad.length) $("emErr").textContent = bad.length + " didn't send: " + bad.map(function (x) { return x.email + " (" + x.detail + ")"; }).join(", ");
      var good = d.results.length - bad.length;
      if (good) { $("emOk").textContent = "Sent " + good + " email" + (good > 1 ? "s" : "") + "."; setTimeout(drawEmails, 1500); } else drawEmailLog();
    };
  }

  // Every email sent from the Emails tab, newest first.
  var logFilter = "all", logSearch = "", logShow = 25;
  async function drawEmailLog() {
    var card = $("emLogCard"); if (!card) return;
    var rr = await Promise.all([sb.from("email_log").select("sent_at,to_email,kind,subject,status,detail").order("sent_at", { ascending: false }).limit(1000), sb.rpc("admin_contacts")]);
    var r = rr[0], names = {}; (rr[1].data || []).forEach(function (c) { names[c.email] = c.name; });
    if (!$("emLogCard")) return;
    if (r.error) { card.innerHTML = '<h2>Sent emails</h2><p class="error">Could not load: ' + esc(r.error.message) + "</p>"; return; }
    var all = r.data || [];
    var label = function (k) {
      if (/^test-/.test(k)) return "Test to yourself";
      if (/^earnings /.test(k)) return "Weekly pay · " + fmtShort(k.slice(9));
      return { account: "Create your account", steps: "Finish your steps", custom: "Your own message" }[k] || k;
    };
    var nameOf = function (e) { var n = names[e] || personName(e); return n && n !== e ? n : ""; };
    var draw = function () {
      var q = logSearch.trim().toLowerCase();
      var rows = all.filter(function (x) {
        if (logFilter === "real" && /^test-/.test(x.kind)) return false;
        if (logFilter === "test" && !/^test-/.test(x.kind)) return false;
        if (logFilter === "failed" && x.status === "sent") return false;
        return !q || [x.to_email, nameOf(x.to_email), x.subject, label(x.kind)].join(" ").toLowerCase().indexOf(q) >= 0;
      });
      var failed = all.filter(function (x) { return x.status !== "sent"; }).length;
      card.innerHTML = '<div class="ov-head"><div><h2 style="margin:0">Sent emails</h2><p class="tiny" style="margin:2px 0 0">' + all.length + " total" + (failed ? ' · <span style="color:var(--err)">' + failed + " failed</span>" : "") + "</p></div>" +
        '<div class="toolbar" style="margin:0;gap:8px"><input type="search" id="logQ" placeholder="Search name, email or subject" value="' + esc(logSearch) + '" style="width:220px">' +
        '<select id="logF" style="width:auto">' + [["all", "All"], ["real", "Sent to associates"], ["test", "Tests"], ["failed", "Failed"]].map(function (o) { return '<option value="' + o[0] + '"' + (logFilter === o[0] ? " selected" : "") + ">" + o[1] + "</option>"; }).join("") + "</select></div></div>" +
        (rows.length ? '<div class="tablewrap" style="margin-top:12px"><table class="em-log"><thead><tr><th>When</th><th>To</th><th>Email</th><th>Subject</th><th>Status</th></tr></thead><tbody>' +
          rows.slice(0, logShow).map(function (x) { var n = nameOf(x.to_email);
            return "<tr><td>" + esc(fmtDateTime(x.sent_at)) + "</td><td>" + (n ? "<b>" + esc(n) + '</b><div class="tiny">' + esc(x.to_email) + "</div>" : esc(x.to_email)) + "</td><td>" + esc(label(x.kind)) + "</td><td>" + esc(x.subject || "") + "</td><td>" +
              (x.status === "sent" ? '<span class="badge green">Sent</span>' : '<span class="badge" style="color:var(--err)">Failed</span><div class="tiny">' + esc(x.detail || "") + "</div>") + "</td></tr>"; }).join("") +
          "</tbody></table></div>" + (rows.length > logShow ? '<button class="btn ghost sm" id="logMore" style="margin-top:10px">Show more (' + (rows.length - logShow) + " left)</button>" : "")
          : '<p class="muted" style="margin-top:12px">' + (all.length ? "No emails match." : "No emails sent yet. They'll show up here.") + "</p>");
      $("logF").onchange = function () { logFilter = this.value; logShow = 25; draw(); };
      $("logQ").oninput = function () { logSearch = this.value; logShow = 25; var pos = this.selectionStart; draw(); var i = $("logQ"); i.focus(); try { i.setSelectionRange(pos, pos); } catch (e) {} };
      if ($("logMore")) $("logMore").onclick = function () { logShow += 50; draw(); };
    };
    draw();
  }

  // Edit the wording of an automatic email, with a live preview using a real person's details.
  async function editTemplate(kind, versions) {
    var NAMES = { account: "Create your account", steps: "Finish your steps", earnings: "Weekly pay" };
    var HELP = {
      account: "<code>{first}</code> first name · <code>{email}</code> the email they should sign up with · <code>{button}</code> where the button goes",
      steps: "<code>{first}</code> first name · <code>{steps}</code> their list of unfinished steps · <code>{button}</code> where the button goes",
      earnings: "<code>{first}</code> first name · <code>{week}</code> the week · <code>{pay}</code> their total · <code>{pay_table}</code> the pay breakdown · <code>{notes}</code> bonus/adjustment notes · <code>{button}</code> where the button goes"
    };
    var d = await sb.functions.invoke("send-email", { body: { defaults: true } });
    var def = d.data && d.data.defaults && d.data.defaults[kind];
    if (!def) { alert("Couldn't load the email. Please try again."); return; }
    var cur = await sb.from("email_templates").select("subject,body,button,updated_at").eq("kind", kind).maybeSingle();
    var t = cur.data || def;
    var m = modal('<h2>Edit email: ' + esc(NAMES[kind]) + '</h2>' +
      '<p class="small muted">' + (cur.data ? "Last changed " + esc(fmtDateTime(cur.data.updated_at)) + "." : "This is the original wording.") + ' Changes apply to every email of this type sent after you save.</p>' +
      '<div class="tpl-grid"><div>' +
        '<label for="tSubj">Subject</label><input type="text" id="tSubj" maxlength="160">' +
        '<label for="tBody">Message</label><textarea id="tBody" rows="14" maxlength="6000"></textarea>' +
        '<label for="tBtn">Button text <span class="tiny">(leave empty for no button)</span></label><input type="text" id="tBtn" maxlength="40">' +
        '<p class="tiny" style="margin-top:10px">Fill-ins: ' + HELP[kind] + '.<br>Leave a blank line between paragraphs. Start lines with <code>- </code> for bullets. Put <code>**</code> around words for <b>bold</b>.</p>' +
      '</div><div><div class="tiny" id="tTo">Preview</div><div class="tiny" id="tSubjPv" style="font-weight:600;color:var(--ink);margin:2px 0 6px"></div><iframe id="tPv" title="Email preview" style="width:100%;height:460px;border:1px solid var(--line);border-radius:8px;background:#fff"></iframe></div></div>' +
      '<div class="error" id="tErr"></div>' +
      '<div class="toolbar" style="margin:14px 0 0;justify-content:space-between;flex-wrap:wrap"><button class="btn ghost sm" id="tReset">Reset to original wording</button><span style="display:flex;gap:8px"><button class="btn ghost" id="tCancel">Cancel</button><button class="btn" id="tSave">Save</button></span></div>');
    m.querySelector(".vbox").classList.add("wide", "tpl-box");
    var subj = m.querySelector("#tSubj"), body = m.querySelector("#tBody"), btn = m.querySelector("#tBtn");
    var fillIn = function (x) { subj.value = x.subject; body.value = x.body; btn.value = x.button || ""; };
    fillIn(t);
    var timer = null, seq = 0;
    var preview = async function () {
      var my = ++seq;
      var req = { dry_run: true, type: kind === "earnings" ? "earnings" : "reminders", versions: versions, week: emWeek, recipients: [],
        template: { kind: kind, subject: subj.value, body: body.value, button: btn.value } };
      var r = await sb.functions.invoke("send-email", { body: req });
      if (my !== seq || !m.isConnected) return;
      var p = r.data && r.data.preview && r.data.preview[0];
      if (!p) { m.querySelector("#tTo").textContent = "Nobody to preview with right now (no one currently gets this email)."; m.querySelector("#tPv").srcdoc = ""; return; }
      m.querySelector("#tTo").textContent = "Preview with " + p.email + "'s details";
      m.querySelector("#tSubjPv").textContent = p.subject;
      m.querySelector("#tPv").srcdoc = p.html;
    };
    var later = function () { clearTimeout(timer); timer = setTimeout(preview, 500); };
    [subj, body, btn].forEach(function (i) { i.oninput = later; });
    preview();
    m.querySelector("#tCancel").onclick = function () { m.remove(); };
    m.querySelector("#tReset").onclick = function () { if (confirm("Go back to the original wording? Click Save afterwards to keep it.")) { fillIn(def); preview(); } };
    m.querySelector("#tSave").onclick = async function () {
      var err = m.querySelector("#tErr"); err.textContent = "";
      if (!subj.value.trim() || !body.value.trim()) { err.textContent = "The subject and message can't be empty."; return; }
      if (kind === "steps" && body.value.indexOf("{steps}") < 0 && !confirm("The message doesn't include {steps}, so people won't see which steps they still need to do. Save anyway?")) return;
      if (kind === "earnings" && body.value.indexOf("{pay_table}") < 0 && body.value.indexOf("{pay}") < 0 && subj.value.indexOf("{pay}") < 0 && !confirm("The email doesn't include {pay_table} or {pay}, so people won't see their pay. Save anyway?")) return;
      var same = subj.value === def.subject && body.value === def.body && btn.value === (def.button || "");
      var x = same ? await sb.from("email_templates").delete().eq("kind", kind)
        : await sb.from("email_templates").upsert({ kind: kind, subject: subj.value.trim(), body: body.value.replace(/\r/g, ""), button: btn.value.trim(), updated_at: new Date().toISOString() });
      if (x.error) { err.textContent = "Could not save: " + x.error.message; return; }
      m.remove();
      if ($("emOk")) $("emOk").textContent = "Saved. New \"" + NAMES[kind] + "\" emails will use this wording.";
    };
  }

  function drawSettings() {
    var v = $("view"), s = data.settings;
    v.innerHTML = '<div class="card"><h2>Schedule settings</h2><div class="row" style="max-width:520px">' +
      '<div><label for="ss">New schedule opens on</label><input type="date" id="ss" value="' + esc(s.schedule_start) + '"></div>' +
      '<div><label for="dc">Max sign-ups per day</label><input type="number" id="dc" min="1" max="99" value="' + esc(s.day_cap) + '"></div></div>' +
      '<label style="display:flex;gap:10px;align-items:flex-start;margin-top:18px;font-weight:400"><input type="checkbox" id="aa"' + (s.auto_approve ? " checked" : "") + ' style="margin-top:4px">' +
      '<span><b>New sign-ups: approve automatically</b><br><span class="small muted">On: new accounts go straight to signing their agreement (team-list people get their listed pay plan, everyone else gets Scale A). Off: new accounts wait in Associates → Account requests for you to approve.</span></span></label>' +
      '<button class="btn" style="margin-top:16px" id="saveS">Save settings</button><div class="error" id="sErr"></div></div>' +
      '<div class="card"><h2>Daily shifts</h2><p class="small muted">These shifts repeat every day. Changing seats only affects new sign-ups. Turning a shift off hides it from associates.</p>' +
      '<div class="tablewrap"><table><thead><tr><th>Start (24h)</th><th>Starts</th><th>Back by</th><th>Advanced spots</th><th>Beginner spots</th><th>On</th></tr></thead><tbody id="tt"></tbody></table></div>' +
      '<div class="toolbar" style="margin-top:14px"><button class="btn ghost" id="addT">Add a shift</button><button class="btn" id="saveT">Save shifts</button></div><div class="error" id="tErr"></div></div>';
    var types = data.types.map(function (t) { return Object.assign({}, t); });
    function rowsHtml() {
      $("tt").innerHTML = types.map(function (t, i) {
        return '<tr data-i="' + i + '"><td>' + (t._new ? '<input type="text" maxlength="4" placeholder="1730" data-f="code" value="' + esc(t.code) + '" style="width:80px">' : "<b>" + esc(t.code) + "</b>") + "</td>" +
          '<td><input type="text" data-f="start_label" value="' + esc(t.start_label) + '" style="width:110px"></td>' +
          '<td><input type="text" data-f="end_label" value="' + esc(t.end_label) + '" style="width:110px"></td>' +
          '<td><input type="number" min="0" max="9" data-f="advanced_seats" value="' + t.advanced_seats + '" style="width:70px"></td>' +
          '<td><input type="number" min="0" max="9" data-f="beginner_seats" value="' + t.beginner_seats + '" style="width:70px"></td>' +
          '<td><input type="checkbox" data-f="active"' + (t.active ? " checked" : "") + "></td></tr>";
      }).join("");
    }
    rowsHtml();
    $("addT").onclick = function () { types.push({ _new: true, code: "", start_label: "", end_label: "", advanced_seats: 1, beginner_seats: 0, active: true }); rowsHtml(); };
    $("saveS").onclick = async function () {
      var r = await sb.from("portal_settings").update({ schedule_start: $("ss").value, day_cap: +$("dc").value, auto_approve: $("aa").checked, updated_at: new Date().toISOString() }).eq("id", true).select().single();
      if (r.error) { $("sErr").className = "error"; $("sErr").textContent = "Could not save: " + r.error.message; return; }
      data.settings = r.data; $("sErr").className = "notice"; $("sErr").textContent = "Saved.";
    };
    $("saveT").onclick = async function () {
      var err = $("tErr"); err.className = "error"; err.textContent = "";
      $("tt").querySelectorAll("tr").forEach(function (tr) {
        var t = types[+tr.dataset.i];
        tr.querySelectorAll("[data-f]").forEach(function (inp) {
          var f = inp.dataset.f;
          t[f] = inp.type === "checkbox" ? inp.checked : inp.type === "number" ? +inp.value : inp.value.trim();
        });
      });
      for (var i = 0; i < types.length; i++) {
        var t = types[i];
        if (!/^[0-2][0-9][0-5][0-9]$/.test(t.code) || +t.code.slice(0, 2) > 23) { err.textContent = "Start (24h) must look like 0915 or 1730."; return; }
        if (!t.start_label || !t.end_label) { err.textContent = "Please fill in the start and back-by times."; return; }
      }
      var payload = types.map(function (t) { return { code: t.code, start_label: t.start_label, end_label: t.end_label, advanced_seats: t.advanced_seats, beginner_seats: t.beginner_seats, active: t.active }; });
      var r = await sb.from("shift_types").upsert(payload).select();
      if (r.error) { err.textContent = "Could not save: " + r.error.message; return; }
      data.types = r.data.sort(function (a, b) { return a.code.localeCompare(b.code); });
      err.className = "notice"; err.textContent = "Saved."; types = data.types.map(function (t) { return Object.assign({}, t); }); rowsHtml();
    };
  }

  // ---------- ID photos ----------
  function idButtons(uid) {
    var d = uid && data.ids && data.ids[uid];
    if (!d) return '<span class="badge amber">No ID on file</span>';
    return '<button class="btn ghost sm" data-idview="' + esc(d.front_path) + '">View ID front</button>' +
      (d.back_path ? '<button class="btn ghost sm" data-idview="' + esc(d.back_path) + '">View back</button>' : "");
  }
  var TAXCLASS = { individual: "Individual / sole proprietor", c_corp: "C corporation", s_corp: "S corporation", partnership: "Partnership", trust_estate: "Trust / estate", llc: "LLC", other: "Other" };
  function w9Button(uid) {
    var d = uid && data.w9 && data.w9[uid];
    if (!d) return '<span class="badge amber">No W-9 yet</span>';
    return '<button class="btn ghost sm" data-w9="' + esc(d.pdf_path) + '" data-n="' + esc(d.legal_name) + '">Download W-9</button>';
  }
  function consentLine(uid) {
    var c = data.consents[uid] || {}, N = VOS_NOTICES;
    function one(label, k, v) {
      var t = c[k + "@" + v];
      return label + ": " + (t ? "accepted " + esc(fmtDate(t)) : '<b class="warnt">not yet</b>');
    }
    return '<p class="tiny" style="margin-top:8px">' + one("E-sign consent", "esign", N.ESIGN_VERSION) + " · " + one("Privacy notice", "privacy", N.PRIVACY_VERSION) + "</p>";
  }
  function w9Line(uid) {
    var d = uid && data.w9 && data.w9[uid];
    if (!d) return "";
    return '<p class="tiny" style="margin-top:4px">W-9 signed ' + esc(fmtDate(d.signed_at)) + " · " + esc(d.legal_name) + (d.business_name ? " (" + esc(d.business_name) + ")" : "") +
      " · " + esc(TAXCLASS[d.tax_class] || d.tax_class) + " · " + (d.tin_type === "ein" ? "EIN" : "SSN") + " ending " + esc(d.tin_last4) +
      (d.backup_withholding ? ' · <b class="warnt">Subject to backup withholding</b>' : "") + "</p>";
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-w9]"); if (!b) return;
    e.preventDefault();
    openFile("w9s", b.dataset.w9, "VOS_W9_" + (b.dataset.n || "").replace(/[^a-z0-9]+/gi, "_") + ".pdf", "save");
  });
  // Clicks on any "View ID" button anywhere in admin show the photo (decrypted in this browser if needed).
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-idview]"); if (!b) return;
    e.preventDefault();
    openFile("ids", b.dataset.idview, "VOS_ID", "view");
  });

  // ---------- Vault (extra encryption) ----------
  function vaultTodo() {
    if (!data.vault) return 1;
    return data.waivers.filter(function (w) { return !w.id_number_enc; }).length +
      Object.keys(data.ids || {}).filter(function (k) { return !data.ids[k].encrypted; }).length +
      Object.keys(data.w9 || {}).filter(function (k) { return !data.w9[k].encrypted; }).length;
  }
  // Locking/unlocking only refreshes the lock button (and the Security tab), so the page doesn't jump.
  VosVault.onChange(function () {
    if (!data.vault) return;
    if (tab === "vault") { draw(); return; }
    var c = $("vaultChip"); if (!c) return;
    var un = VosVault.isUnlocked();
    c.className = "vaultchip" + (un ? " open" : ""); c.textContent = un ? "🔓 Vault unlocked · Lock" : "🔒 Vault locked";
  });
  function modal(html) {
    var m = document.createElement("div");
    m.className = "vmodal"; m.innerHTML = '<div class="vbox" role="dialog" aria-modal="true">' + html + "</div>";
    document.body.appendChild(m);
    return m;
  }
  function ensureUnlocked() {
    if (VosVault.isUnlocked()) return Promise.resolve();
    if (!data.vault) { alert("Set up the vault first in the Security tab."); return Promise.reject({ code: "cancelled" }); }
    return new Promise(function (resolve, reject) {
      var m = modal('<h2>Unlock the vault</h2><p class="small muted">Enter the VOS vault passphrase to see encrypted ID numbers, ID photos and W-9s. It stays unlocked in this tab until you lock it, close the tab, or after 30 minutes of not using it.</p>' +
        '<form id="vuForm"><input type="password" id="vuPass" autocomplete="current-password" placeholder="Vault passphrase"><div class="error" id="vuErr"></div>' +
        '<div class="toolbar" style="margin:12px 0 0"><button class="btn" id="vuBtn">Unlock</button><button type="button" class="btn ghost" id="vuCancel">Cancel</button></div></form>');
      $("vuPass").focus();
      $("vuCancel").onclick = function () { m.remove(); reject({ code: "cancelled" }); };
      $("vuForm").onsubmit = async function (e) {
        e.preventDefault();
        var btn = $("vuBtn"); btn.disabled = true; btn.textContent = "Unlocking…"; $("vuErr").textContent = "";
        try { await VosVault.unlock(sb, $("vuPass").value); m.remove(); resolve(); }
        catch (err) { $("vuErr").textContent = err && err.code === "wrong_passphrase" ? "That passphrase isn't right." : "Could not unlock. Please try again."; btn.disabled = false; btn.textContent = "Unlock"; }
      };
    });
  }
  function saveBlob(blob, name) {
    var u = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(u); }, 60000);
  }
  async function openFile(bucket, path, name, mode) {
    try {
      var r = await sb.storage.from(bucket).download(path);
      if (r.error) throw r.error;
      var blob = r.data;
      if (await VosVault.isEncryptedBlob(blob)) { await ensureUnlocked(); blob = await VosVault.decryptBlob(blob); }
      if (mode === "view" && /^image\//.test(blob.type)) {
        var u = URL.createObjectURL(blob);
        var m = modal('<div class="toolbar" style="margin:0 0 10px;justify-content:space-between"><b>ID photo</b><button class="btn ghost sm" id="vClose">Close</button></div><img src="' + u + '" alt="ID photo" style="max-width:100%;max-height:75vh;display:block;margin:0 auto;border-radius:8px">');
        $("vClose").onclick = function () { m.remove(); URL.revokeObjectURL(u); };
        m.onclick = function (e) { if (e.target === m) { m.remove(); URL.revokeObjectURL(u); } };
      } else {
        saveBlob(blob, /\.[a-z]{3,4}$/i.test(name) ? name : name + (blob.type === "application/pdf" ? ".pdf" : ".jpg"));
      }
    } catch (e) {
      if (e && e.code === "cancelled") return;
      console.error(e); alert("Could not open that file.");
    }
  }
  function drawVault() {
    var v = $("view");
    if (!data.vault) {
      v.innerHTML = '<div class="card warn"><h2>Set up the vault</h2>' +
        "<p>Choose a <b>vault passphrase</b>. Once it's set, driver's license numbers, ID photos and W-9s are encrypted on each associate's phone before upload, and can only be opened by someone who types this passphrase here.</p>" +
        '<ul class="small"><li>Use at least 12 characters. A short sentence works well, like <i>battery vans start at six</i>.</li><li>Share it only with Jeff, in person or through a password manager. Never by text or email.</li><li><b>Save it in a password manager.</b> If it&rsquo;s lost, encrypted records can never be opened again by anyone, including us.</li></ul>' +
        '<form id="vsForm" style="max-width:460px"><label for="vsP1">Vault passphrase</label><input type="password" id="vsP1" autocomplete="new-password">' +
        '<label for="vsP2">Type it again</label><input type="password" id="vsP2" autocomplete="new-password">' +
        '<label class="check" style="font-weight:400"><input type="checkbox" id="vsOk"> I saved this passphrase somewhere safe. I understand it can\'t be recovered if lost.</label>' +
        '<button class="btn" style="margin-top:14px" id="vsBtn">Create the vault</button><div class="error" id="vsErr"></div></form></div>';
      $("vsForm").onsubmit = async function (e) {
        e.preventDefault();
        var p1 = $("vsP1").value, p2 = $("vsP2").value, err = $("vsErr"); err.textContent = "";
        if (p1.length < 12) { err.textContent = "Use at least 12 characters."; return; }
        if (p1 !== p2) { err.textContent = "The two passphrases don't match."; return; }
        if (!$("vsOk").checked) { err.textContent = "Please confirm you've saved the passphrase."; return; }
        var btn = $("vsBtn"); btn.disabled = true; btn.textContent = "Creating…";
        try { await VosVault.setup(sb, p1); await loadAll(); draw(); }
        catch (x) { console.error(x); err.textContent = "Could not create the vault. Please try again."; btn.disabled = false; btn.textContent = "Create the vault"; }
      };
      return;
    }
    var todoW = data.waivers.filter(function (w) { return !w.id_number_enc; });
    var todoI = Object.keys(data.ids).filter(function (k) { return !data.ids[k].encrypted; });
    var todoT = Object.keys(data.w9).filter(function (k) { return !data.w9[k].encrypted; });
    var todo = todoW.length + todoI.length + todoT.length;
    var un = VosVault.isUnlocked();
    v.innerHTML = '<div class="card ' + (un ? "ok" : "") + '"><h2>' + (un ? "🔓 Vault unlocked" : "🔒 Vault locked") + "</h2>" +
      '<p class="small muted">Set up ' + esc(fmtDate(data.vault.created_at)) + (data.vault.updated_at && data.vault.updated_at !== data.vault.created_at ? " · passphrase last changed " + esc(fmtDate(data.vault.updated_at)) : "") + ". " +
      (un ? "Unlocked in this browser tab only. It locks itself after 30 minutes of not being used." : "Unlock to view ID numbers, ID photos and W-9s.") + "</p>" +
      '<button class="btn' + (un ? " ghost" : "") + '" id="vToggle">' + (un ? "Lock now" : "Unlock") + "</button></div>" +
      (todo ? '<div class="card warn"><h2>Encrypt older records</h2><p>These were saved before the vault existed and aren\'t encrypted yet:</p><ul class="small">' +
        (todoW.length ? "<li>" + todoW.length + " signed agreement" + (todoW.length === 1 ? "" : "s") + " with a full ID number (the number and the PDF)</li>" : "") +
        (todoI.length ? "<li>" + todoI.length + " ID photo set" + (todoI.length === 1 ? "" : "s") + "</li>" : "") +
        (todoT.length ? "<li>" + todoT.length + " W-9" + (todoT.length === 1 ? "" : "s") + "</li>" : "") +
        '</ul><p class="small muted">Each one is encrypted, checked by unlocking it again, and only then is the unencrypted copy deleted.</p><button class="btn" id="vMigrate">Encrypt them now</button><div class="notice" id="vLog"></div></div>'
        : '<div class="card"><h2>All records encrypted</h2><p class="small muted">Every ID number, ID photo and W-9 on file is encrypted.</p></div>') +
      '<div class="card"><h2>Change passphrase</h2><form id="vcForm" style="max-width:460px"><label for="vcOld">Current passphrase</label><input type="password" id="vcOld" autocomplete="current-password">' +
      '<label for="vcNew">New passphrase</label><input type="password" id="vcNew" autocomplete="new-password"><label for="vcNew2">Type the new one again</label><input type="password" id="vcNew2" autocomplete="new-password">' +
      '<button class="btn ghost" style="margin-top:14px" id="vcBtn">Change passphrase</button><div class="error" id="vcErr"></div></form></div>';
    $("vToggle").onclick = function () { if (VosVault.isUnlocked()) VosVault.lock(); else ensureUnlocked().catch(function () {}); };
    if ($("vMigrate")) $("vMigrate").onclick = async function () {
      var btn = this, log = $("vLog");
      try { await ensureUnlocked(); } catch (e) { return; }
      btn.disabled = true; btn.textContent = "Encrypting…";
      try { await encryptExisting(function (m) { log.textContent = m; }); await loadAll(); draw(); }
      catch (e) { console.error(e); log.className = "error"; log.textContent = "Stopped: " + (e && e.message ? e.message : "something went wrong") + ". Nothing unencrypted was deleted for the item that failed. You can try again."; btn.disabled = false; btn.textContent = "Try again"; }
    };
    $("vcForm").onsubmit = async function (e) {
      e.preventDefault();
      var o = $("vcOld").value, n1 = $("vcNew").value, n2 = $("vcNew2").value, err = $("vcErr"); err.className = "error"; err.textContent = "";
      if (n1.length < 12) { err.textContent = "Use at least 12 characters."; return; }
      if (n1 !== n2) { err.textContent = "The new passphrases don't match."; return; }
      try { await VosVault.changePassphrase(sb, o, n1); await loadAll(); draw(); var ok = $("vcErr"); ok.className = "notice"; ok.textContent = "Passphrase changed. Tell Jeff the new one."; }
      catch (x) { err.textContent = x && x.code === "wrong_passphrase" ? "The current passphrase isn't right." : "Could not change it. Please try again."; }
    };
  }
  async function sameBytes(a, b) {
    var x = new Uint8Array(await a.arrayBuffer()), y = new Uint8Array(await b.arrayBuffer());
    if (x.length !== y.length) return false;
    for (var i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
  }
  async function sealAndCheck(blob, meta) {
    var sealed = await VosVault.encryptBlob(sb, blob, meta);
    if (!(await sameBytes(await VosVault.decryptBlob(sealed), blob))) throw new Error("encryption check failed");
    return sealed;
  }
  async function putSealed(bucket, path, sealed) {
    var u = await sb.storage.from(bucket).upload(path, sealed, { contentType: "application/octet-stream", upsert: false });
    if (u.error) throw u.error;
  }
  async function encryptExisting(log) {
    var stamp = Date.now();
    var ws = data.waivers.filter(function (w) { return !w.id_number_enc; });
    for (var i = 0; i < ws.length; i++) {
      var w = ws[i]; log("Agreement " + (i + 1) + " of " + ws.length + "…");
      var enc = await VosVault.encryptText(sb, w.id_number);
      if ((await VosVault.decryptText(enc)) !== w.id_number) throw new Error("encryption check failed");
      var newPath = null;
      if (!w.pdf_encrypted) {
        var dl = await sb.storage.from("waivers").download(w.pdf_path); if (dl.error) throw dl.error;
        var sealed = await sealAndCheck(dl.data, { name: "agreement.pdf", type: "application/pdf" });
        newPath = "enc/" + w.pdf_path.replace(/\.pdf$/i, "") + "-" + stamp + ".enc";
        await putSealed("waivers", newPath, sealed);
      }
      var r = await sb.rpc("admin_vault_store_waiver", { p_id: w.id, p_masked: VosVault.mask(w.id_number), p_enc: enc, p_pdf_path: newPath });
      if (r.error) throw r.error;
      if (newPath) await sb.storage.from("waivers").remove([w.pdf_path]);
    }
    var ids = Object.keys(data.ids).filter(function (k) { return !data.ids[k].encrypted; });
    for (var j = 0; j < ids.length; j++) {
      var d = data.ids[ids[j]], paths = { front: d.front_path, back: d.back_path }, out = {};
      log("ID photos " + (j + 1) + " of " + ids.length + "…");
      for (var side in paths) {
        if (!paths[side]) { out[side] = null; continue; }
        var f = await sb.storage.from("ids").download(paths[side]); if (f.error) throw f.error;
        var s2 = await sealAndCheck(f.data, { name: side, type: f.data.type });
        out[side] = d.user_id + "/" + stamp + "-" + side + ".enc";
        await putSealed("ids", out[side], s2);
      }
      var r2 = await sb.rpc("admin_vault_store_id", { p_user: d.user_id, p_front: out.front, p_back: out.back });
      if (r2.error) throw r2.error;
      await sb.storage.from("ids").remove([paths.front, paths.back].filter(Boolean));
    }
    var ts = Object.keys(data.w9).filter(function (k) { return !data.w9[k].encrypted; });
    for (var t = 0; t < ts.length; t++) {
      var x = data.w9[ts[t]]; log("W-9 " + (t + 1) + " of " + ts.length + "…");
      var g = await sb.storage.from("w9s").download(x.pdf_path); if (g.error) throw g.error;
      var s3 = await sealAndCheck(g.data, { name: "W9.pdf", type: "application/pdf" });
      var p3 = x.user_id + "/" + stamp + "_W9.enc";
      await putSealed("w9s", p3, s3);
      var r3 = await sb.rpc("admin_vault_store_w9", { p_user: x.user_id, p_path: p3 });
      if (r3.error) throw r3.error;
      await sb.storage.from("w9s").remove([x.pdf_path]);
    }
    log("Done. Everything is encrypted.");
  }

  // ---------- Phone-friendly tables: label each cell with its column heading ----------
  function labelTables(root) {
    (root || document).querySelectorAll("table:not(.schedgrid)").forEach(function (t) {
      var heads = Array.prototype.map.call(t.querySelectorAll("thead th"), function (th) { return th.textContent.trim(); });
      if (!heads.length) return;
      t.classList.add("resp");
      t.querySelectorAll("tbody tr, tfoot tr").forEach(function (tr) {
        Array.prototype.forEach.call(tr.children, function (td, i) { if (!td.hasAttribute("data-label")) td.setAttribute("data-label", heads[i] || ""); });
      });
    });
  }
  var labelT = null;
  new MutationObserver(function () { clearTimeout(labelT); labelT = setTimeout(function () { labelTables($("app")); }, 30); })
    .observe(document.getElementById("app"), { childList: true, subtree: true });

  // ---------- Start ----------
  sb.auth.getSession().then(function (r) { session = r.data.session; start(); });
})();
