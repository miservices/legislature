/* Sessions page: regular, special and emergency floor sessions, and what is on each agenda.
   Floor sessions are calendar events of type "Floor session", so they also appear on the public calendar. */
import { db, doc, writeBatch, collection } from "./fb.js";
import { esc, asList, natCompare } from "./util.js?v=2";
import { load, invalidate, stamp, longDate, todayISO, addDays, chipPicker, BASE } from "./dash-core.js?v=3";
import { dated } from "./dash-core.js?v=3";
import * as P from "./dash-process.js?v=1";

const KINDS = ["Regular", "Special", "Emergency"];
export async function mountSessions(ctx) {
  const me = ctx.acct.name, admin = ctx.isAdmin;
  let events = [], items = [], cur = null, view = 0, pick = null;
  const hash = id => history.replaceState(null, "", location.pathname + (id ? "#" + encodeURIComponent(id) : ""));
  const kind = e => e.sessionType || "Regular";
  const reload = async () => {
    events = (await load("calendarEvents", true)).filter(e => e.type === "Floor session").sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
    const [b, r] = await Promise.all([load("bills", true), load("resolutions", true)]);
    items = [...b.map(x => ({ ...x, _coll: "bills", _word: "Bill" })), ...r.map(x => ({ ...x, _coll: "resolutions", _word: "Resolution" }))].filter(x => x.status === "Floor vote");
  };
  const agenda = e => items.filter(x => x.floorSession === e._id).sort((a, b) => a.number - b.number);
  const badge = e => `<span class="badge ${kind(e) === "Emergency" ? "b-red" : kind(e) === "Special" ? "b-amber" : "b-navy"}">${esc(kind(e))}</span>`;
  const memo = k => { try { return localStorage.getItem("dash." + k) || ""; } catch { return ""; } };

  /* ---------------------------------------------------------------- list */
  function list() {
    cur = null; hash("");
    const today = todayISO(), shown = events.filter(e => view === 0 ? e.date >= today : view === 1 ? e.date < today : true);
    if (view !== 0) shown.reverse();
    ctx.panel.innerHTML = `<div class="card"><div class="bar"><h2>Floor sessions</h2><span class="grow"></span>${admin ? '<button class="btn btn-gold btn-sm" data-act="newSession">+ Schedule a session</button>' : ""}</div>
      <p class="lead">Bills reported from committee are placed on the next regular session automatically. Special and emergency sessions are scheduled here, and you choose what goes on their agenda.</p>
      <div class="chips seg">${["Upcoming", "Past", "All"].map((l, i) => `<button class="chip ${view === i ? "on" : ""}" data-act="view" data-i="${i}">${l}</button>`).join("")}</div>
      ${shown.length ? `<table class="tbl click"><thead><tr><th>Date</th><th>Time</th><th>Type</th><th>Location</th><th>On the agenda</th></tr></thead><tbody>${shown.map(e => `<tr data-act="open" data-id="${esc(e._id)}"><td>${esc(longDate(e.date))}</td><td>${esc([e.time, e.endTime].filter(Boolean).join(" – "))}</td><td>${P.isOpen(e) ? badge(e) : '<span class="badge b-gray">Cancelled</span>'}</td><td class="dim">${esc(e.location || "")}</td><td>${agenda(e).length} item${agenda(e).length === 1 ? "" : "s"}</td></tr>`).join("")}</tbody></table>` : '<div class="empty-state">No sessions to show.</div>'}</div>`;
  }

  /* ---------------------------------------------------------------- detail */
  function detail(e) {
    cur = e; hash(e._id);
    const ag = agenda(e), open = P.isOpen(e);
    const free = items.filter(x => x.floorSession !== e._id);
    ctx.panel.innerHTML = `<div class="card hdr"><div class="bar"><button class="btn btn-outline btn-sm" data-act="back">&larr; All sessions</button></div>
        <div class="hline"><span class="hnum">Floor session</span>${open ? badge(e) : '<span class="badge b-gray">Cancelled</span>'}</div>
        <h2 class="htitle">${esc(longDate(e.date))}</h2>
        <dl class="facts"><div><dt>Time</dt><dd>${esc([e.time, e.endTime].filter(Boolean).join(" – ") || "—")}</dd></div><div><dt>Location</dt><dd>${esc(e.location || "—")}</dd></div>${e.description ? `<div><dt>Notes</dt><dd>${esc(e.description)}</dd></div>` : ""}</dl>
        ${admin && open ? `<div class="actionbar"><button class="btn btn-danger btn-sm" data-act="cancelSession">Cancel session</button><button class="btn btn-danger btn-sm" data-act="deleteSession">Delete</button></div>` : ""}</div>
      <div class="card"><h2>Agenda</h2>${ag.length ? `<table class="tbl"><thead><tr><th>No.</th><th>Title</th><th>Sponsors</th><th></th></tr></thead><tbody>${ag.map(x => `<tr><td>${esc(x._word)} ${esc(x.number)}</td><td>${esc(x.title)}</td><td class="dim">${esc(x.sponsors || "")}</td><td><a class="dlink" href="${BASE}${x._coll}/#${esc(x.number)}">Record vote &rarr;</a></td></tr>`).join("")}</tbody></table>` : '<div class="empty-state">Nothing is on the agenda yet.</div>'}
        ${admin && open && free.length ? `<div class="sec" style="margin-top:1.2rem"><h3 class="sub">Add to this agenda</h3><div id="addPick"></div><div class="form-actions" style="border:0;margin-top:.6rem;padding-top:0"><button class="btn btn-primary btn-sm" data-act="addAgenda">Add to agenda</button></div></div>` : ""}</div>`;
    if (admin && open && free.length) pick = chipPicker(document.getElementById("addPick"), { options: free.map(x => ({ value: x._coll + ":" + x._id, label: `${x._word} No. ${x.number} — ${x.title}${x.floorDate ? " (now " + longDate(x.floorDate) + ")" : ""}` })), placeholder: "Search bills awaiting a floor vote…" });
  }

  /* ---------------------------------------------------------------- form */
  function form() {
    cur = null;
    ctx.panel.innerHTML = `<div class="card"><div class="bar"><button class="btn btn-outline btn-sm" data-act="back">&larr; Back</button><h2>Schedule a session</h2></div>
      <div class="grid2"><div class="field" style="grid-column:span 2"><label>Type *</label><select id="sKind">${KINDS.map(k => `<option>${k}</option>`).join("")}</select></div>
        <div class="field" style="grid-column:span 2"><label>Date *</label><input id="sDate" type="date" value="${todayISO()}"></div>
        <div class="field" style="grid-column:span 1"><label>Start *</label><input id="sTime" type="time" value="${esc(memo("stime") || "10:00")}"></div>
        <div class="field" style="grid-column:span 1"><label>End</label><input id="sEnd" type="time"></div>
        <div class="field" style="grid-column:span 6"><label>Location *</label><input id="sLoc" value="${esc(memo("slocation") || "Legislative Chamber")}"></div>
        <div class="field" style="grid-column:span 6"><label>Reason / notes</label><textarea id="sNote" rows="2" placeholder="Why an emergency or special session is being called"></textarea></div>
        <div class="field" style="grid-column:span 2" id="sRepW"><label>Repeat weekly for (extra weeks)</label><input id="sRep" type="number" min="0" max="52" value="0"><div class="hint">0 = just this one.</div></div></div>
      <div class="form-actions"><button class="btn btn-primary" data-act="saveSession">Schedule</button><button class="btn btn-outline" data-act="back">Cancel</button></div></div>`;
    const k = document.getElementById("sKind"); k.onchange = () => { document.getElementById("sRepW").hidden = k.value !== "Regular"; };
  }
  async function save(btn) {
    const g = id => document.getElementById(id).value.trim(), type = g("sKind"), date = g("sDate"), time = g("sTime"), loc = g("sLoc");
    if (!date || !time || !loc) return ctx.flash("Date, start time and location are required.", "err");
    if (type === "Emergency" && !g("sNote")) return ctx.flash("Say why the emergency session is being called.", "err");
    btn.disabled = true;
    try {
      try { localStorage.setItem("dash.stime", time); localStorage.setItem("dash.slocation", loc); } catch {}
      const weeks = type === "Regular" ? Math.max(0, Math.min(52, Number(g("sRep")) || 0)) : 0, batch = writeBatch(db);
      for (let i = 0; i <= weeks; i++) batch.set(doc(collection(db, "calendarEvents")), { type: "Floor session", sessionType: type, title: type === "Regular" ? "Floor session" : `${type} floor session`, date: addDays(date, i * 7), time, endTime: g("sEnd"), location: loc, description: g("sNote"), createdBy: me, ...stamp(me) });
      await batch.commit(); invalidate("calendarEvents");
      const moved = type === "Regular" ? await P.reslot(me) : 0;
      await reload(); list(); ctx.flash(`Session${weeks ? "s" : ""} scheduled.${moved ? ` ${moved} item${moved === 1 ? "" : "s"} placed on the calendar.` : ""}`);
    } catch (e) { console.error(e); btn.disabled = false; ctx.flash("Couldn't schedule: " + (e.code === "permission-denied" ? "you don't have permission." : e.message), "err"); }
  }
  const find = id => events.find(e => e._id === id);

  ctx.on({
    view(b) { view = +b.dataset.i; list(); },
    open: b => detail(find(b.dataset.id)),
    back: () => list(), newSession: form, saveSession: save,
    async addAgenda(b) {
      const sel = pick.get(); if (!sel.length) return ctx.flash("Pick at least one item.", "err");
      b.disabled = true;
      try {
        const batch = writeBatch(db);
        for (const s of sel) { const [coll, id] = s.split(":"), x = items.find(i => i._coll === coll && i._id === id);
          batch.update(doc(db, coll, id), { floorDate: cur.date, floorSession: cur._id, history: [...asList(x.history), dated(`Scheduled for reading on ${longDate(cur.date)}`)], ...stamp(me) }); }
        await batch.commit(); invalidate("bills", "resolutions"); await reload(); detail(find(cur._id)); ctx.flash("Added to the agenda.");
      } catch (e) { b.disabled = false; ctx.flash("Couldn't add: " + e.message, "err"); }
    },
    async cancelSession() {
      if (!confirm("Cancel this session? Its agenda moves to the next regular session.")) return;
      try {
        const batch = writeBatch(db); batch.update(doc(db, "calendarEvents", cur._id), { title: "CANCELLED: " + (cur.title || "Floor session"), ...stamp(me) });
        await batch.commit(); invalidate("calendarEvents"); const n = await P.reslot(me); await reload(); list(); ctx.flash(`Session cancelled.${n ? ` ${n} item${n === 1 ? "" : "s"} moved.` : ""}`);
      } catch (e) { ctx.flash("Couldn't cancel: " + e.message, "err"); }
    },
    async deleteSession() {
      if (!confirm("Delete this session permanently?")) return;
      try { const batch = writeBatch(db); batch.delete(doc(db, "calendarEvents", cur._id)); await batch.commit(); invalidate("calendarEvents"); const n = await P.reslot(me); await reload(); list(); ctx.flash(`Session deleted.${n ? ` ${n} item${n === 1 ? "" : "s"} moved.` : ""}`); }
      catch (e) { ctx.flash("Couldn't delete: " + e.message, "err"); }
    }
  });

  await reload();
  if (admin) { try { const n = await P.reslot(me); if (n) await reload(); } catch (e) { console.error(e); } }
  const h = decodeURIComponent(location.hash.slice(1)), e0 = h && find(h);
  if (e0) detail(e0); else list();
}