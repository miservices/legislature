/* Running a floor session: call to order, attendance and quorum, invocation and pledge, journal, messages from the Governor,
   introduction of bills, reports of standing and select committees, motions and votes, announcements, recess and adjournment.
   Everything is written to the session's proceedings log (calendarEvents/<id>.run) and, for bills, to the bill's history. */
import { db, doc, writeBatch } from "./fb.js";
import { esc, asList, COMMITTEES } from "./util.js?v=2";
import { invalidate, stamp, dated, longDate, todayISO, addDays, legislatorOptions, BASE } from "./dash-core.js?v=3";
import * as P from "./dash-process.js?v=1";

const now = () => new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const strip = l => String(l).replace(/ — [A-Z][a-z]{2} \d{1,2}, \d{4}$/, "");
const blank = () => ({ status: "Not started", log: [], present: [], absent: [], excused: [], quorum: false });
export const getRun = e => ({ ...blank(), ...(e.run || {}), log: [...asList((e.run || {}).log)] });
export const runBadge = e => { const s = getRun(e).status; return s === "Not started" ? "" : `<span class="badge ${s === "In session" ? "b-green" : s === "Recess" ? "b-amber" : "b-gray"}">${esc(s)}</span>`; };
const add = (run, section, text, extra = {}) => run.log.push({ t: now(), section, text, ...extra });
const isSelect = n => /^(Special|Select)/i.test(n);

const MOTIONS = [
  { k: "Motion to recess", rule: "maj", effect: "recess" }, { k: "Motion to adjourn", rule: "maj", effect: "adjourn" },
  { k: "Motion to suspend the rules", rule: "2/3" }, { k: "Motion to table", rule: "maj" }, { k: "Motion to postpone", rule: "maj" },
  { k: "Motion to reconsider", rule: "maj" }, { k: "Motion to excuse a member", rule: "maj", effect: "excuse" },
  { k: "Motion for a call of the House", rule: "maj" }, { k: "Appeal of the decision of the chair", rule: "maj" }, { k: "Other motion", rule: "maj" }
];
const NO_QUORUM_OK = ["Motion to recess", "Motion to adjourn", "Motion for a call of the House", "Motion to excuse a member"];
const MSG_FROM = ["Governor", "Senate", "Secretary of State", "Attorney General", "Other"];

/* ---------------------------------------------------------------- dialogs */
function formModal({ title, sub = "", fields, ok = "Save" }) {
  return new Promise(resolve => {
    const opt = (o, val) => { const v = typeof o === "string" ? o : o.value, l = typeof o === "string" ? o : o.label; return `<option value="${esc(v)}" ${v === val ? "selected" : ""}>${esc(l)}</option>`; };
    const bg = P.modal(`<h3>${esc(title)}</h3>${sub ? `<p class="lead">${esc(sub)}</p>` : ""}${fields.map(f => `<div class="field"><label>${esc(f.label)}${f.req ? " *" : ""}</label>${
      f.type === "select" ? `<select id="f_${f.id}">${f.options.map(o => opt(o, f.value)).join("")}</select>`
      : f.type === "textarea" ? `<textarea id="f_${f.id}" rows="3">${esc(f.value || "")}</textarea>`
      : `<input id="f_${f.id}" value="${esc(f.value || "")}">`}${f.hint ? `<div class="hint">${esc(f.hint)}</div>` : ""}</div>`).join("")}
      <div class="form-actions"><button class="btn btn-primary" id="fmGo">${esc(ok)}</button><button class="btn btn-outline" id="fmX">Cancel</button></div>`);
    const done = v => { bg.remove(); resolve(v); };
    bg.querySelector("#fmX").onclick = () => done(null);
    bg.addEventListener("mousedown", e => { if (e.target === bg) done(null); });
    bg.querySelector("#fmGo").onclick = () => {
      const out = {}; for (const f of fields) { out[f.id] = bg.querySelector("#f_" + f.id).value.trim(); if (f.req && !out[f.id]) return alert(`${f.label} is required.`); }
      done(out);
    };
  });
}

function attendanceModal(people, prev, need) {
  return new Promise(resolve => {
    const st = n => prev.present.includes(n) ? "present" : prev.excused.includes(n) ? "excused" : prev.absent.includes(n) ? "absent" : "";
    const bg = P.modal(`<div class="vote-modal"><h3>Roll call</h3><p class="lead">Mark each member. A quorum is a majority of the members elected and serving: <b>${need}</b> of ${people.length}.</p>
      <div class="vote-need" id="aNeed"></div>
      <div class="vote-tools"><button type="button" class="btn btn-outline btn-sm" data-all="present">Everyone present</button><button type="button" class="btn btn-outline btn-sm" data-all="">Clear</button></div>
      <div class="vote-list">${people.map((n, i) => `<div class="vote-row"><span class="vn">${esc(n)}</span><span class="vopts">${[["present", "Present", "y"], ["absent", "Absent", "x"], ["excused", "Excused", "a"]].map(([k, l, c]) => `<label class="vopt"><input type="radio" name="a${i}" value="${k}" ${st(n) === k ? "checked" : ""}><span class="${c}">${l}</span></label>`).join("")}</span></div>`).join("")}</div>
      <div class="form-actions"><button class="btn btn-primary" id="aGo">Record attendance</button><button class="btn btn-outline" id="aX">Cancel</button></div></div>`);
    const read = () => { const o = { present: [], absent: [], excused: [] }; people.forEach((n, i) => { const c = bg.querySelector(`input[name=a${i}]:checked`); (o[c ? c.value : "absent"]).push(n); }); return o; };
    const upd = () => { const r = read(); bg.querySelector("#aNeed").innerHTML = `<b>${r.present.length}</b> present · ${r.absent.length} absent · ${r.excused.length} excused &nbsp;<span class="badge ${r.present.length >= need ? "b-green" : "b-red"}">${r.present.length >= need ? "Quorum" : "No quorum"}</span>`; };
    bg.addEventListener("change", upd);
    bg.addEventListener("click", e => { const a = e.target.closest("[data-all]"); if (!a) return; people.forEach((_, i) => { const r = a.dataset.all ? bg.querySelector(`input[name=a${i}][value=${a.dataset.all}]`) : null; if (r) r.checked = true; else bg.querySelectorAll(`input[name=a${i}]`).forEach(x => x.checked = false); }); upd(); });
    const done = v => { bg.remove(); resolve(v); };
    bg.querySelector("#aX").onclick = () => done(null);
    bg.querySelector("#aGo").onclick = () => done(read());
    upd();
  });
}

/* ---------------------------------------------------------------- page */
export function html(e, c) {
  const { env, items, admin, acct, agendaHtml, cardHtml } = c, run = getRun(e), open = P.isOpen(e);
  const total = env.people.length, need = total ? P.majority(total) : 0;
  const started = run.status !== "Not started", live = run.status === "In session" && run.quorum && admin;
  if (!open) return "";
  if (!admin) return `<div class="card"><h2>Proceedings</h2>${logHtml(run)}</div>`;
  const dis = live ? "" : "disabled";
  const btn = (act, label, kind = "outline", extra = "", d = dis) => `<button class="btn btn-${kind} btn-sm" data-act="${act}" ${extra} ${d}>${esc(label)}</button>`;
  const ob = (n, title, body, note = "") => `<div class="ob"><div class="ob-h"><span class="ob-n">${n}</span><b>${esc(title)}</b></div>${note ? `<div class="proc-note">${note}</div>` : ""}<div class="ob-b">${body}</div></div>`;
  const ctl = run.status === "Not started" ? btn("f_call", "Call to order", "primary", "", "")
    : run.status === "In session" ? `${btn("f_roll", run.present.length ? "Update attendance" : "Take attendance", "primary", "", "")}${btn("f_recess", "Motion to recess", "outline", "", "")}${btn("f_adjourn", "Motion to adjourn", "danger", "", "")}`
    : run.status === "Recess" ? btn("f_reconvene", "Reconvene", "primary", "", "") : "";
  const quorumBox = !started ? "" : run.quorum ? `<div class="msg ok" style="margin:.6rem 0">Quorum established: ${run.present.length} of ${total} members present (${need} needed).</div>`
    : run.present.length || run.absent.length ? `<div class="msg err" style="margin:.6rem 0">No quorum: ${run.present.length} of ${total} present, ${need} needed. Only a motion to recess, adjourn or for a call of the House is in order.</div>` : `<div class="msg info" style="margin:.6rem 0">Take attendance to establish a quorum before any business.</div>`;
  const reported = n => items.filter(x => x.status === "In committee" && x.committee === n);
  const comList = sel => COMMITTEES.filter(n => isSelect(n) === sel).map(n => { const b = reported(n); return `<details data-k="${esc(n)}" ${c.openSet.has(n) ? "open" : ""}><summary><b>${esc(n)}</b> · ${b.length} bill${b.length === 1 ? "" : "s"} in committee</summary>${b.length ? b.map(x => cardHtml(x, "Committee reports", live)).join("") : '<div class="empty-state" style="padding:.6rem 0">No bills in this committee.</div>'}</details>`; }).join("");
  const intro = items.filter(x => x.status === "Introduced");
  const section = (n, title, b, note) => ob(n, title, b, note);
  return `<div class="card"><h2>Session</h2>
      <dl class="facts"><div><dt>Status</dt><dd>${runBadge(e) || '<span class="badge b-gray">Not started</span>'}</dd></div>${run.presiding ? `<div><dt>Presiding</dt><dd>${esc(run.presiding)}</dd></div>` : ""}${run.calledAt ? `<div><dt>Called to order</dt><dd>${esc(run.calledAt)}</dd></div>` : ""}</dl>
      ${quorumBox}<div class="proc-row">${ctl}</div>${run.status === "Adjourned" ? `<div class="msg info" style="margin:.6rem 0">This session has adjourned. The proceedings below are the record.</div>` : ""}</div>
    ${started && run.status !== "Adjourned" ? `<div class="card"><h2>Order of business</h2>${live ? "" : `<div class="msg info" style="margin:0 0 .8rem">${run.status === "Recess" ? "The session is in recess." : "Business can't be transacted until a quorum is present."}</div>`}
      ${section(1, "Invocation and Pledge of Allegiance", btn("f_prayer", "Record invocation and pledge"))}
      ${section(2, "Journal", btn("f_journal", "Approve the journal"))}
      ${section(3, "Messages from the Governor", btn("f_msg", "Add a message", "outline", 'data-from="Governor"'), "Appointments, vetoes, notices of signing and orders.")}
      ${section(4, "Other messages and communications", btn("f_msg", "Add a communication", "outline", 'data-from="Senate"'))}
      ${section(5, "Introduction and referral of bills", intro.length ? intro.map(x => cardHtml(x, "Introduction of bills", live)).join("") : '<div class="proc-note">No bills are waiting for referral.</div>')}
      ${section(6, "Reports of standing committees", comList(false), "Open a committee to report a bill, take no action, or move to discharge.")}
      ${section(7, "Reports of select committees", comList(true))}
      ${section(8, "Motions and resolutions", `<div class="proc-row">${btn("f_motion", "Offer a motion", "primary")}${btn("f_poo", "Point of order")}</div>`)}
      ${section(9, "Third reading and floor votes", agendaHtml(live))}
      ${section(10, "Announcements", btn("f_announce", "Add an announcement"))}</div>` : (run.status === "Not started" ? `<div class="card"><h2>Agenda</h2>${agendaHtml(false)}</div>` : "")}
    <div class="card"><div class="bar"><h2>Proceedings</h2><span class="grow"></span>${started ? btn("f_note", "Add a note", "outline", "", "") : ""}</div>${logHtml(run)}</div>`;
}
function logHtml(run) {
  if (!run.log.length) return '<div class="empty-state">Nothing has been recorded yet.</div>';
  return `<div class="plog">${run.log.map(l => { const names = [["Present", l.present], ["Absent", l.absent], ["Excused", l.excused], ["Yea", l.yeas], ["Nay", l.nays], ["Abstain", l.abstain]].filter(([, a]) => a && a.length);
    return `<div class="pl"><span class="pt">${esc(l.t || "")}</span><div><span class="ps">${esc(l.section || "")}</span> ${esc(l.text)}${names.length ? `<details class="votelog"><summary>Names</summary>${names.map(([k, a]) => `<p><b>${k}:</b> ${a.map(esc).join(", ")}</p>`).join("")}</details>` : ""}</div></div>`; }).join("")}</div>`;
}

/* ---------------------------------------------------------------- actions */
export function handlers(api) {
  const { me, flash } = api;
  const people = () => api.env().people, E = () => api.cur(), R = () => getRun(E());
  const save = async (run, msg) => {
    const batch = writeBatch(db); batch.update(doc(db, "calendarEvents", E()._id), { run: JSON.parse(JSON.stringify(run)), ...stamp(me) });
    await batch.commit(); invalidate("calendarEvents"); await api.refresh(msg);
  };
  const wrap = fn => async b => { b.disabled = true; try { await fn(b); } catch (err) { console.error(err); flash(err.code === "permission-denied" ? "You don't have permission to do that." : err.message, "err"); } finally { if (b.isConnected) b.disabled = false; } };
  const presentNames = () => { const r = R(); return people().filter(n => r.present.includes(n)); };
  const pn = [{ value: "", label: "—" }];
  const peopleOpts = () => [...pn, ...people()];

  async function roll() {
    const run = R(), ppl = people(); if (!ppl.length) throw new Error("No legislators were found.");
    const need = P.majority(ppl.length), r = await attendanceModal(ppl, run, need); if (!r) return;
    Object.assign(run, r); run.quorum = r.present.length >= need;
    add(run, "Roll call", `${r.present.length} members present, ${r.absent.length} absent${r.excused.length ? `, ${r.excused.length} excused` : ""}. ${run.quorum ? "A quorum is present." : "No quorum is present."}`, { present: r.present, absent: r.absent, excused: r.excused });
    await save(run, run.quorum ? "Quorum established." : "No quorum yet.");
  }
  async function motion(only) {
    const run = R(), list = only ? MOTIONS.filter(m => m.k === only) : MOTIONS.filter(m => run.quorum || NO_QUORUM_OK.includes(m.k));
    const v = await formModal({ title: only || "Offer a motion", ok: "Continue", fields: [
      only ? null : { id: "type", label: "Motion", type: "select", options: list.map(m => m.k) },
      { id: "by", label: "Offered by", type: "select", options: peopleOpts(), req: true },
      { id: "second", label: "Supported by", type: "select", options: peopleOpts() },
      { id: "member", label: "Member (when excusing a member)", type: "select", options: peopleOpts() },
      { id: "text", label: only === "Motion to recess" ? "Recess until" : "Details", type: "textarea", hint: only ? "" : "The text of the motion, if any." },
      { id: "method", label: "How it was decided", type: "select", options: ["Voice vote", "Roll call"] },
      { id: "result", label: "Result (voice vote)", type: "select", options: ["Agreed to", "Not agreed to"] }].filter(Boolean) });
    if (!v) return;
    const t = MOTIONS.find(m => m.k === (only || v.type)); let vote = null, passed;
    if (v.method === "Roll call") {
      const two = t.rule === "2/3";
      P.setPreset([...run.absent, ...run.excused]);
      try { vote = await P.voteModal({ title: t.k, sub: v.text, voters: two ? people() : presentNames(), rule: two ? P.twoThirds : P.majority, ruleText: two ? "two-thirds of the members elected and serving" : "a majority of the members present" }); } finally { P.setPreset([]); }
      if (!vote) return; passed = vote.passed;
    } else passed = v.result === "Agreed to";
    const text = `${t.k} by ${v.by}${v.second ? `, supported by ${v.second}` : ""}${v.member ? ` (${v.member})` : ""}${v.text ? ` — ${v.text}` : ""}; ${passed ? "agreed to" : "not agreed to"}${vote ? `; yeas ${vote.y}, nays ${vote.n}` : " (voice vote)"}`;
    add(run, "Motions", text, vote ? { yeas: vote.yeas, nays: vote.nays, abstain: vote.abstain, absent: vote.absent } : {});
    if (passed && t.effect === "excuse" && v.member) { run.excused = [...new Set([...run.excused, v.member])]; run.absent = run.absent.filter(n => n !== v.member); run.present = run.present.filter(n => n !== v.member); }
    if (passed && t.effect === "recess") { run.status = "Recess"; run.recessUntil = v.text || ""; add(run, "Recess", `The ${E().sessionType === "Regular" || !E().sessionType ? "House" : "session"} recessed${v.text ? " until " + v.text : ""}`); }
    if (passed && t.effect === "adjourn") await adjourn(run);
    else await save(run, passed ? "Motion agreed to." : "Motion not agreed to.");
  }
  async function adjourn(run) {
    const e = E(), env = api.env(), next = P.nextRegular(env, addDays(e.date, 1)), left = api.items().filter(x => x.status === "Floor vote" && x.floorSession === e._id);
    run.status = "Adjourned"; run.adjournedAt = now();
    const batch = writeBatch(db);
    if (left.length) { for (const x of left) batch.update(doc(db, x._coll, x._id), { floorDate: next ? next.date : "", floorSession: next ? next._id : "", history: [...asList(x.history), dated(next ? `Rescheduled for reading on ${longDate(next.date)}` : "Floor vote carried over; to be scheduled at the next regular session")], ...stamp(me) });
      add(run, "Unfinished business", `${left.length} item${left.length === 1 ? "" : "s"} carried over${next ? " to " + longDate(next.date) : " to the next regular session"}`); }
    add(run, "Adjournment", `Adjourned at ${run.adjournedAt}${next ? `. Next regular session: ${longDate(next.date)}` : ""}`);
    batch.update(doc(db, "calendarEvents", e._id), { run: JSON.parse(JSON.stringify(run)), ...stamp(me) }); await batch.commit(); invalidate("calendarEvents", "bills", "resolutions"); await api.refresh("The session adjourned.");
  }

  return {
    f_call: wrap(async () => {
      const run = R(), pres = api.presiding(), v = await formModal({ title: "Call the session to order", ok: "Call to order", fields: [
        { id: "by", label: "Presiding officer", type: "select", options: pres.options, value: pres.def, req: true }, { id: "time", label: "Time", value: now(), req: true }] });
      if (!v) return;
      run.status = "In session"; run.presiding = v.by; run.calledAt = v.time; add(run, "Call to order", `Called to order by ${v.by} at ${v.time}`);
      await save(run); await roll();
    }),
    f_roll: wrap(roll),
    f_reconvene: wrap(async () => { const run = R(); run.status = "In session"; add(run, "Recess", `Reconvened at ${now()}`); await save(run, "Reconvened."); }),
    f_recess: wrap(() => motion("Motion to recess")), f_adjourn: wrap(() => motion("Motion to adjourn")), f_motion: wrap(() => motion()),
    f_poo: wrap(async () => {
      const v = await formModal({ title: "Point of order", fields: [{ id: "by", label: "Raised by", type: "select", options: peopleOpts(), req: true }, { id: "text", label: "Point of order", type: "textarea", req: true }, { id: "rule", label: "Ruling of the chair", type: "select", options: ["Well taken", "Not well taken"] }] });
      if (!v) return; const run = R(); add(run, "Motions", `Point of order by ${v.by}: ${v.text}. The chair ruled it ${v.rule.toLowerCase()}.`); await save(run, "Recorded.");
    }),
    f_prayer: wrap(async () => {
      const v = await formModal({ title: "Invocation and Pledge", fields: [{ id: "inv", label: "Invocation offered by", req: true }, { id: "pl", label: "Pledge of Allegiance led by", type: "select", options: peopleOpts() }] });
      if (!v) return; const run = R(); add(run, "Invocation", `Invocation offered by ${v.inv}${v.pl ? `; Pledge of Allegiance led by ${v.pl}` : "; Pledge of Allegiance recited"}`); await save(run, "Recorded.");
    }),
    f_journal: wrap(async () => {
      const v = await formModal({ title: "Journal", fields: [{ id: "of", label: "Journal of", value: longDate(todayISO()), req: true }, { id: "how", label: "Action", type: "select", options: ["Read and approved", "Reading dispensed with; approved", "Approved as corrected"] }] });
      if (!v) return; const run = R(); add(run, "Journal", `Journal of ${v.of}: ${v.how.toLowerCase()}`); await save(run, "Recorded.");
    }),
    f_msg: wrap(async b => {
      const gov = b.dataset.from === "Governor";
      const v = await formModal({ title: gov ? "Message from the Governor" : "Message or communication", ok: "Record", fields: [
        gov ? null : { id: "from", label: "From", type: "select", options: MSG_FROM.filter(x => x !== "Governor") },
        { id: "kind", label: "Type", type: "select", options: gov ? ["Appointment", "Veto message", "Notice of bill signing", "Executive order", "Executive reorganization order", "Other"] : ["Message", "Report", "Notice", "Other"] },
        { id: "sub", label: "Subject", req: true }, { id: "det", label: "Details", type: "textarea" }, { id: "disp", label: "Disposition", value: "Received and filed", req: true }].filter(Boolean) });
      if (!v) return; const run = R(); add(run, gov ? "Governor" : "Communications", `${v.kind} from ${gov ? "the Governor" : v.from}: ${v.sub}${v.det ? ` — ${v.det}` : ""}. ${v.disp}.`); await save(run, "Recorded.");
    }),
    f_announce: wrap(async () => { const v = await formModal({ title: "Announcement", fields: [{ id: "text", label: "Announcement", type: "textarea", req: true }] }); if (!v) return; const run = R(); add(run, "Announcements", v.text); await save(run, "Recorded."); }),
    f_note: wrap(async () => { const v = await formModal({ title: "Add a note", fields: [{ id: "text", label: "Note", type: "textarea", req: true }] }); if (!v) return; const run = R(); add(run, "Note", v.text); await save(run, "Recorded."); }),
    proc: wrap(async b => {
      const card = b.closest(".ag"), x = card && api.items().find(i => i._coll === card.dataset.coll && i._id === card.dataset.id); if (!x) return;
      const before = asList(x.history).length, run0 = R();
      P.setPreset([...run0.absent, ...run0.excused]);
      let msg; try { msg = await P.run(b.dataset.k, x, api.env(), { coll: x._coll, who: me, btn: b }); } finally { P.setPreset([]); }
      if (msg === null) return;
      await api.reload(); const x2 = api.items().find(i => i._coll === x._coll && i._id === x._id), run = R();
      const votes = asList(x2 && x2.votes), lastVote = votes.length > asList(x.votes).length ? votes[votes.length - 1] : null;
      asList(x2 && x2.history).slice(before).forEach((l, i) => add(run, card.dataset.sec || "Floor", `${x._word} No. ${x.number}: ${strip(l)}`, i === 0 && lastVote ? { yeas: lastVote.yeas, nays: lastVote.nays, abstain: lastVote.abstain, absent: lastVote.absent } : {}));
      await save(run, msg);
    })
  };
}