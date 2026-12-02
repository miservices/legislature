/* Committees page: rosters (Speaker), hearings (chair), and the bills in each committee with their available actions. */
import { db, doc, writeBatch, collection } from "./fb.js";
import { esc, asList, COMMITTEES, slug } from "./util.js?v=2";
import { load, invalidate, stamp, longDate, todayISO, chipPicker } from "./dash-core.js?v=3";
import * as P from "./dash-process.js?v=1";

export async function mountCommittees(ctx) {
  const me = ctx.acct.name, admin = ctx.isAdmin;
  let env, bills = [], cur = "", tab = "bills", memberPick = null, billPick = null;
  const hash = id => history.replaceState(null, "", location.pathname + (id ? "#" + encodeURIComponent(id) : ""));
  const reload = async () => { [env, bills] = await Promise.all([P.loadEnv(), load("bills", true)]); };
  const names = () => [...new Set([...COMMITTEES, ...env.rosters.map(c => c.name)])];
  const inCom = n => bills.filter(b => b.committee === n && ["In committee", "Tabled"].includes(b.status)).sort((a, b) => a.number - b.number);
  const pos = n => P.positionOf(env, n, me);
  const manage = n => admin || ["Chair", "Vice Chair"].includes(pos(n));
  const head = (n, p) => (P.rosterOf(env, n).members || []).find(m => m.position === p);
  const nextHearing = n => env.events.filter(e => ["Committee meeting", "Public hearing"].includes(e.type) && e.committee === n && P.isOpen(e) && e.date >= todayISO()).sort((a, b) => a.date.localeCompare(b.date))[0];

  /* ---------------------------------------------------------------- list */
  function list() {
    cur = ""; hash("");
    ctx.panel.innerHTML = `<div class="card"><h2>Committees</h2><p class="lead">Open a committee to see its members, schedule a hearing, or act on the bills referred to it.</p>
      <div class="cm-grid">${names().map(n => {
        const h = nextHearing(n), ch = head(n, "Chair"), vc = head(n, "Vice Chair"), mem = (P.rosterOf(env, n).members || []).length, p = pos(n);
        return `<a class="cm-card" data-act="open" data-c="${esc(n)}"><b>${esc(n)}</b>
          <span>Chair: ${ch ? esc(ch.name) : "<i>not assigned</i>"}</span><span>Vice Chair: ${vc ? esc(vc.name) : "<i>not assigned</i>"}</span>
          <span>${mem} member${mem === 1 ? "" : "s"} · ${inCom(n).length} bill${inCom(n).length === 1 ? "" : "s"} in committee</span>
          <span>${h ? "Next hearing " + esc(longDate(h.date)) : "No hearing scheduled"}</span>${p ? `<em class="badge b-gold">You: ${esc(p)}</em>` : ""}</a>`;
      }).join("")}</div></div>`;
  }

  /* ---------------------------------------------------------------- detail */
  function detail(n, keep) {
    cur = n; if (!keep) tab = "bills"; hash(n);
    const ch = head(n, "Chair"), vc = head(n, "Vice Chair"), mem = P.rosterOf(env, n).members || [];
    ctx.panel.innerHTML = `<div class="card hdr"><div class="bar"><button class="btn btn-outline btn-sm" data-act="back">&larr; All committees</button></div>
        <h2 class="htitle">${esc(n)}</h2>
        <dl class="facts"><div><dt>Chair</dt><dd>${ch ? esc(ch.name) : "—"}</dd></div><div><dt>Vice Chair</dt><dd>${vc ? esc(vc.name) : "—"}</dd></div><div><dt>Members</dt><dd>${mem.length}</dd></div><div><dt>Bills in committee</dt><dd>${inCom(n).length}</dd></div></dl></div>
      <div class="card"><div class="tabs">${[["bills", "Bills"], ["hearings", "Hearings"], ["members", "Members"]].map(([k, l]) => `<button data-act="tab" data-t="${k}" class="${tab === k ? "on" : ""}">${l}</button>`).join("")}</div><div id="tabBody"></div></div>`;
    drawTab();
  }
  function drawTab() {
    const el = document.getElementById("tabBody"), n = cur;
    if (tab === "bills") {
      const list = inCom(n);
      el.innerHTML = list.length ? list.map(r => `<div class="prop" data-n="${esc(r._id)}"><div class="prop-top"><span><b>Bill No. ${esc(r.number)}</b> <span class="badge ${r.status === "Tabled" ? "b-amber" : "b-navy"}">${esc(r.status)}</span></span><a class="dlink" href="../bills/#${esc(r.number)}">Open the bill &rarr;</a></div>
          <h3>${esc(r.title)}</h3><div class="meta">${esc(r.sponsors || "")}${r.introducedDate ? " · Introduced " + esc(longDate(r.introducedDate)) : ""}</div>
          ${P.panelHtml(r, env, { acct: ctx.acct, admin, coll: "bills" })}</div>`).join("")
        : '<div class="empty-state">No bills are in this committee right now.</div>';
    } else if (tab === "hearings") drawHearings();
    else drawMembers();
  }

  /* ---------------------------------------------------------------- hearings */
  function drawHearings() {
    const el = document.getElementById("tabBody"), n = cur, today = todayISO();
    const hs = env.events.filter(e => ["Committee meeting", "Public hearing"].includes(e.type) && e.committee === n).sort((a, b) => (b.date + (b.time || "")).localeCompare(a.date + (a.time || "")));
    const nums = h => asList(h.bills).map(x => `<a href="../bills/#${esc(x)}">No. ${esc(x)}</a>`).join(", ");
    el.innerHTML = `${manage(n) ? `<div class="bar"><button class="btn btn-gold btn-sm" data-act="newHearing">+ Schedule a hearing</button></div>` : ""}
      ${hs.length ? `<table class="tbl"><thead><tr><th>Date</th><th>Time</th><th>Location</th><th>Bills considered</th><th></th></tr></thead><tbody>${hs.map(h => `<tr><td>${esc(longDate(h.date))}${h.date < today ? ' <span class="dim">(past)</span>' : ""}</td><td>${esc([h.time, h.endTime].filter(Boolean).join(" – "))}</td><td class="dim">${esc(h.location || "")}</td><td>${nums(h) || "—"}</td><td>${manage(n) ? `<button class="linkbtn" data-act="cancelHearing" data-id="${esc(h._id)}">Cancel</button>` : ""}</td></tr>`).join("")}</tbody></table>` : '<div class="empty-state">No hearings scheduled.</div>'}`;
  }
  function hearingForm() {
    const el = document.getElementById("tabBody"), n = cur, list = inCom(n).filter(b => b.status === "In committee");
    const mem = k => { try { return localStorage.getItem("dash." + k) || ""; } catch { return ""; } };
    el.innerHTML = `<h3>Schedule a hearing</h3><p class="lead">Every bill currently in the committee is selected. Remove any you do not want on the agenda.</p>
      <div class="grid2"><div class="field" style="grid-column:span 2"><label>Date *</label><input id="hDate" type="date" value="${todayISO()}"></div>
        <div class="field" style="grid-column:span 2"><label>Start time *</label><input id="hTime" type="time" value="${esc(mem("time") || "10:00")}"></div>
        <div class="field" style="grid-column:span 2"><label>End time</label><input id="hEnd" type="time"></div>
        <div class="field" style="grid-column:span 6"><label>Location *</label><input id="hLoc" value="${esc(mem("location"))}" placeholder="e.g. Committee Room A"></div>
        <div class="field" style="grid-column:span 6"><label>Bills being considered *</label><div id="hBills"></div><div class="hint">Search by number or title to add more.</div></div>
        <div class="field" style="grid-column:span 6"><label>Notes (optional)</label><textarea id="hNote" rows="2"></textarea></div></div>
      <div class="form-actions"><button class="btn btn-primary" data-act="saveHearing">Schedule hearing</button><button class="btn btn-outline" data-act="cancelForm">Cancel</button></div>`;
    billPick = chipPicker(document.getElementById("hBills"), { options: list.map(b => ({ value: String(b.number), label: `Bill No. ${b.number} — ${b.title}` })), values: list.map(b => String(b.number)), placeholder: "Add a bill…" });
  }

  /* ---------------------------------------------------------------- members */
  function drawMembers() {
    const el = document.getElementById("tabBody"), n = cur, mem = P.rosterOf(env, n).members || [];
    if (!admin) { el.innerHTML = mem.length ? `<table class="tbl"><thead><tr><th>Member</th><th>Position</th></tr></thead><tbody>${[...mem].sort((a, b) => ["Chair", "Vice Chair", "Member"].indexOf(a.position) - ["Chair", "Vice Chair", "Member"].indexOf(b.position)).map(m => `<tr><td>${esc(m.name)}</td><td>${esc(m.position)}</td></tr>`).join("")}</tbody></table>` : '<div class="empty-state">No members have been assigned yet.</div>'; return; }
    el.innerHTML = `<p class="lead">Pick the members, then choose the chair and vice chair from them. Only the Speaker's office can change a roster.</p>
      <div class="field"><label>Members</label><div id="mPick"></div></div>
      <div class="grid2"><div class="field" style="grid-column:span 3"><label>Chair</label><select id="mChair"></select></div><div class="field" style="grid-column:span 3"><label>Vice Chair</label><select id="mVice"></select></div></div>
      <div class="form-actions"><button class="btn btn-primary" data-act="saveRoster">Save roster</button></div>`;
    const fill = () => {
      const sel = memberPick.get(), chair = (mem.find(m => m.position === "Chair") || {}).name, vice = (mem.find(m => m.position === "Vice Chair") || {}).name;
      for (const [id, want] of [["mChair", chair], ["mVice", vice]]) {
        const s = document.getElementById(id), keep = s.value || want || "";
        s.innerHTML = `<option value="">—</option>${sel.map(x => `<option ${x === keep ? "selected" : ""}>${esc(x)}</option>`).join("")}`;
      }
    };
    memberPick = chipPicker(document.getElementById("mPick"), { options: env.people.map(p => ({ value: p, label: p })), values: mem.map(m => m.name), allowFree: !env.people.length, placeholder: "Add a legislator…", onChange: fill });
    fill();
  }

  async function saveRoster() {
    const n = cur, sel = memberPick.get(), chair = document.getElementById("mChair").value, vice = document.getElementById("mVice").value;
    if (chair && chair === vice) return ctx.flash("The chair and vice chair must be different people.", "err");
    const members = sel.map(x => ({ name: x, position: x === chair ? "Chair" : x === vice ? "Vice Chair" : "Member" }));
    const batch = writeBatch(db); batch.set(doc(db, "committees", slug(n)), { name: n, members, ...stamp(me) });
    await batch.commit(); invalidate("committees"); await reload(); detail(n, true); ctx.flash("Roster saved.");
  }
  async function saveHearing(btn) {
    const g = id => document.getElementById(id).value.trim(), date = g("hDate"), time = g("hTime"), loc = g("hLoc"), nums = billPick.get().map(Number);
    if (!date || !time || !loc) return ctx.flash("Date, time and location are required.", "err");
    if (!nums.length) return ctx.flash("Add at least one bill to the hearing.", "err");
    btn.disabled = true;
    try {
      try { localStorage.setItem("dash.time", time); localStorage.setItem("dash.location", loc); } catch {}
      const batch = writeBatch(db), note = g("hNote");
      batch.set(doc(collection(db, "calendarEvents")), { type: "Public hearing", committee: cur, title: `${cur} — hearing`, date, time, endTime: g("hEnd"), location: loc, bills: nums,
        description: `Bills considered: ${nums.map(x => "Bill No. " + x).join(", ")}.${note ? " " + note : ""}`, createdBy: me, ...stamp(me) });
      await batch.commit(); invalidate("calendarEvents"); await reload(); tab = "hearings"; detail(cur, true); ctx.flash("Hearing scheduled.");
    } catch (e) { console.error(e); btn.disabled = false; ctx.flash("Couldn't schedule: " + (e.code === "permission-denied" ? "you don't have permission." : e.message), "err"); }
  }

  ctx.on({
    open: b => detail(b.dataset.c),
    back: () => list(),
    tab(b) { tab = b.dataset.t; ctx.panel.querySelectorAll(".tabs button").forEach(x => x.classList.toggle("on", x === b)); drawTab(); },
    newHearing: hearingForm, cancelForm: () => drawTab(), saveRoster: b => { b.disabled = true; saveRoster().catch(e => { b.disabled = false; ctx.flash("Couldn't save: " + e.message, "err"); }); }, saveHearing,
    async cancelHearing(b) {
      if (!confirm("Cancel this hearing?")) return;
      try { const batch = writeBatch(db); batch.delete(doc(db, "calendarEvents", b.dataset.id)); await batch.commit(); invalidate("calendarEvents"); await reload(); drawTab(); ctx.flash("Hearing cancelled."); }
      catch (e) { ctx.flash("Couldn't cancel: " + e.message, "err"); }
    },
    async proc(b) {
      const card = b.closest("[data-n]"), r = bills.find(x => x._id === card.dataset.n); b.disabled = true;
      try {
        const msg = await P.run(b.dataset.k, r, env, { coll: "bills", who: me, btn: b });
        if (msg === null) { b.disabled = false; return; }
        await reload(); detail(cur, true); ctx.flash(msg);
      } catch (e) { console.error(e); b.disabled = false; ctx.flash(e.code === "permission-denied" ? "You don't have permission to do that." : e.message, "err"); }
    }
  });

  await reload();
  const h = decodeURIComponent(location.hash.slice(1));
  if (h && names().includes(h)) detail(h); else list();
}