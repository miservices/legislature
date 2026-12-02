/* The legislative process: referral, committee action, discharge, floor scheduling and votes, immediate effect, governor.
   Used by the bill pages and the Committees page. Every step writes the same kind of history line, e.g.
   "Reported from the Committee on Judiciary; passed; yeas 5, nays 2 — Nov 4, 2026". */
import { db, doc, writeBatch } from "./fb.js";
import { esc, asList, COMMITTEES } from "./util.js?v=2";
import { load, invalidate, stamp, dated, longDate, todayISO, legislatorOptions, syncAmendments } from "./dash-core.js?v=3";

export const REF_DAYS = 10;
const safe = async f => { try { return await f(); } catch { return null; } };
export const majority = n => Math.floor(n / 2) + 1;
export const twoThirds = n => Math.ceil(n * 2 / 3);
export const isOpen = e => !/^CANCELLED/i.test(e.title || "");
export const SPEAKER_ROLES = ["Speaker", "Deputy Speaker", "Speaker Pro Tempore"];

export async function loadEnv() {
  const [rosters, events, people] = await Promise.all([safe(() => load("committees", true)), safe(() => load("calendarEvents", true)), safe(() => legislatorOptions())]);
  return { rosters: rosters || [], events: events || [], people: [...new Set((people || []).map(p => p.value).filter(n => typeof n === "string" && n.trim()))] };
}
export const rosterOf = (env, name) => env.rosters.find(c => c.name === name) || { name, members: [] };
export const positionOf = (env, name, me) => ((rosterOf(env, name).members || []).find(m => m.name === me) || {}).position || "";
export const canAct = (env, r, acct, admin) => admin || ["Chair", "Vice Chair"].includes(positionOf(env, r.committee, acct.name));

export const floorSessions = env => env.events.filter(e => e.type === "Floor session" && isOpen(e));
export function nextRegular(env, from = todayISO()) {
  return floorSessions(env).filter(e => (e.sessionType || "Regular") === "Regular" && e.date >= from)
    .sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")))[0] || null;
}
export const hearingsFor = (env, r) => env.events.filter(e => ["Committee meeting", "Public hearing"].includes(e.type) && isOpen(e) && asList(e.bills).map(Number).includes(Number(r.number)))
  .sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));

/* Names that start out marked Absent in the next roll call (set by the session page from its attendance). */
let preset = [];
export const setPreset = a => { preset = a || []; };

/* ---------------------------------------------------------------- modals */
export function modal(html) {
  const bg = document.createElement("div"); bg.className = "modal-bg"; bg.innerHTML = `<div class="modal">${html}</div>`;
  document.body.appendChild(bg); return bg;
}
export function chooseModal({ title, label, options, value = "", ok = "Continue", sub = "" }) {
  return new Promise(resolve => {
    const bg = modal(`<h3>${esc(title)}</h3>${sub ? `<p class="lead">${esc(sub)}</p>` : ""}<div class="field"><label>${esc(label)}</label><select id="cmSel">${options.map(o => `<option value="${esc(o.value)}" ${o.value === value ? "selected" : ""}>${esc(o.label)}</option>`).join("")}</select></div>
      <div class="form-actions"><button class="btn btn-primary" id="cmGo">${esc(ok)}</button><button class="btn btn-outline" id="cmX">Cancel</button></div>`);
    const done = v => { bg.remove(); resolve(v); };
    bg.querySelector("#cmGo").onclick = () => done(bg.querySelector("#cmSel").value);
    bg.querySelector("#cmX").onclick = () => done(null);
    bg.addEventListener("mousedown", e => { if (e.target === bg) done(null); });
  });
}

/* Roll call: every voter listed, pick Yea / Nay / Abstain / Absent. Resolves with the result, or null if cancelled.
   rule(total) = votes needed. Without a voter list it falls back to typed-in totals. */
export function voteModal({ title, sub = "", voters = [], rule = majority, ruleText = "a majority of the members serving", mover = null, ok = "Record vote" }) {
  return new Promise(resolve => {
    const manual = !voters.length;
    const bg = modal(`<div class="vote-modal"><h3>${esc(title)}</h3>${sub ? `<p class="lead">${esc(sub)}</p>` : ""}
      ${mover ? `<div class="field"><label>${esc(mover.label)}</label><select id="vMover"><option value="">—</option>${mover.options.map(n => `<option>${esc(n)}</option>`).join("")}</select></div>` : ""}
      <div class="vote-need" id="vNeed"></div>
      ${manual ? `<div class="grid2"><div class="field" style="grid-column:span 2"><label>Yeas</label><input id="vY" type="number" min="0"></div><div class="field" style="grid-column:span 2"><label>Nays</label><input id="vN" type="number" min="0"></div><div class="field" style="grid-column:span 2"><label>Members serving</label><input id="vT" type="number" min="1"></div></div>`
      : `<div class="vote-tools"><button type="button" class="btn btn-outline btn-sm" data-all="yea">Everyone yea</button><button type="button" class="btn btn-outline btn-sm" data-all="nay">Everyone nay</button><button type="button" class="btn btn-outline btn-sm" data-all="">Clear</button></div>
        <div class="vote-list">${voters.map((n, i) => `<div class="vote-row"><span class="vn">${esc(n)}</span><span class="vopts">${[["yea", "Yea"], ["nay", "Nay"], ["abstain", "Abstain"], ["absent", "Absent"]].map(([k, l]) => `<label class="vopt ${k}"><input type="radio" name="v${i}" value="${k}"><span>${l}</span></label>`).join("")}</span></div>`).join("")}</div>`}
      <div class="form-actions"><button class="btn btn-primary" id="vGo">${esc(ok)}</button><button class="btn btn-outline" id="vX">Cancel</button></div></div>`);
    const q = s => bg.querySelector(s);
    const read = () => {
      if (manual) { const y = +q("#vY").value || 0, n = +q("#vN").value || 0, t = +q("#vT").value || 0; return { yeas: [], nays: [], abstain: [], absent: [], y, n, total: t, need: t ? rule(t) : 0, passed: !!t && y >= rule(t) }; }
      const by = { yea: [], nay: [], abstain: [], absent: [] }; let unmarked = 0;
      voters.forEach((n, i) => { const c = bg.querySelector(`input[name=v${i}]:checked`); if (c) by[c.value].push(n); else unmarked++; });
      const t = voters.length, need = rule(t);
      return { yeas: by.yea, nays: by.nay, abstain: by.abstain, absent: [...by.absent], y: by.yea.length, n: by.nay.length, total: t, need, passed: by.yea.length >= need, unmarked };
    };
    const upd = () => { const v = read(); q("#vNeed").innerHTML = `<b>${v.y}</b> yea · <b>${v.n}</b> nay${v.unmarked ? ` · ${v.unmarked} not marked` : ""} &nbsp;|&nbsp; needs <b>${v.need || "?"}</b> of ${v.total || "?"} (${esc(ruleText)}) &nbsp;<span class="badge ${v.passed ? "b-green" : "b-red"}">${v.passed ? "Will pass" : "Will fail"}</span>`; };
    const done = v => { bg.remove(); resolve(v); };
    bg.addEventListener("change", upd); bg.addEventListener("input", upd);
    bg.addEventListener("click", e => {
      const a = e.target.closest("[data-all]"); if (!a) return;
      voters.forEach((_, i) => { const r = a.dataset.all ? bg.querySelector(`input[name=v${i}][value=${a.dataset.all}]`) : null; if (r) r.checked = true; else bg.querySelectorAll(`input[name=v${i}]`).forEach(x => x.checked = false); });
      upd();
    });
    q("#vX").onclick = () => done(null);
    q("#vGo").onclick = () => {
      const v = read();
      if (manual && !v.total) return alert("Enter how many members are serving.");
      if (v.unmarked && !confirm(`${v.unmarked} member${v.unmarked === 1 ? " has" : "s have"} no vote marked. Record them as absent?`)) return;
      if (v.unmarked) { voters.forEach((n, i) => { if (!bg.querySelector(`input[name=v${i}]:checked`)) v.absent.push(n); }); }
      v.mover = mover ? q("#vMover").value : ""; done(v);
    };
    voters.forEach((n, i) => { if (preset.includes(n)) { const r = bg.querySelector(`input[name=v${i}][value=absent]`); if (r) r.checked = true; } });
    upd();
  });
}

/* ---------------------------------------------------------------- writing */
async function commit(coll, r, patch, lines, who) {
  const history = [...asList(r.history), ...[].concat(lines).map(dated)];
  const batch = writeBatch(db);
  batch.update(doc(db, coll, r._id), { ...patch, history, ...stamp(who) });
  if (coll === "bills") await syncAmendments(batch, { ...r, ...patch, history }, who);
  await batch.commit(); invalidate(coll, "bills");
}
const tallyText = v => `${v.passed ? "passed" : "failed"}; yeas ${v.y}, nays ${v.n}`;
const rec = (kind, motion, v, c) => ({ kind, motion, committee: c || "", mover: v.mover || "", date: todayISO(), yeas: v.yeas, nays: v.nays, abstain: v.abstain, absent: v.absent, y: v.y, n: v.n, total: v.total, need: v.need, passed: v.passed });
const motionBy = (what, v) => `${what}${v.mover ? " by " + v.mover : ""}`;
const short = l => (String(l || "").match(/\(([^)]+)\)/) || [])[1] || l;
const floorPatch = env => { const s = nextRegular(env); return { floorDate: s ? s.date : "", floorSession: s ? s._id : "" }; };
const floorLine = env => { const s = nextRegular(env); return s ? `Sent to floor; scheduled for reading on ${longDate(s.date)}` : "Sent to floor; to be scheduled at the next regular session"; };

const REPORTS = {
  fav: { floor: true }, amd: { floor: true, ver: "Amended" }, sub: { floor: true, ver: "Substitute" },
  norec: { table: true }, amdnorec: { table: true, ver: "Amended" }, refer2: { refer: true }
};

export async function run(key, r, env, o) {
  const { coll, who, btn } = o, res = coll === "resolutions", word = res ? "Resolution" : "Bill", c = r.committee;
  const root = btn && btn.closest(".proc, .actionbar"), sel = root && root.querySelector(".sel-com");
  const votes = x => [...(r.votes || []), x];
  const FINAL = res ? "Adopted" : "Awaiting governor";
  const members = () => (rosterOf(env, c).members || []).map(m => m.name);
  const clear = { noAction: false, reportFailed: false, canDischarge: false };

  if (key === "refer") {
    const to = sel && sel.value; if (!to) throw new Error("Choose a committee.");
    await commit(coll, r, { status: "In committee", committee: to, referredAt: todayISO(), ...clear }, `Referred to the ${to}`, who);
    return `Referred to the ${to}.`;
  }
  if (key === "untable") {
    await commit(coll, r, { status: c ? "In committee" : "Introduced", tabledReason: "", ...clear }, "Taken from the table", who);
    return "Taken from the table.";
  }
  if (key === "none") {
    if (!confirm(`Record that the ${c} took no action on this ${word.toLowerCase()}?`)) return null;
    await commit(coll, r, { noAction: true, canDischarge: true }, `The ${c} took no action`, who);
    return "Recorded. A motion to discharge the committee can now be offered.";
  }
  if (REPORTS[key]) {
    const def = REPORTS[key]; let ver = null, target = null;
    if (def.ver) {
      const list = (r.docLinks || []).filter(l => String(l.label).startsWith(def.ver));
      if (!list.length) throw new Error(`There is no ${def.ver === "Amended" ? "amended" : "substitute"} version on file yet. Write one first (Documents tab), then report it.`);
      const id = list.length === 1 ? list[0].id : await chooseModal({ title: `Which ${def.ver === "Amended" ? "amended" : "substitute"} version?`, label: "Version", options: list.map(l => ({ value: l.id, label: l.label })), value: list[list.length - 1].id });
      if (!id) return null; ver = list.find(l => l.id === id);
    }
    if (def.refer) {
      target = await chooseModal({ title: "Refer to which committee?", label: "Committee", options: COMMITTEES.filter(x => x !== c).map(x => ({ value: x, label: x })) });
      if (!target) return null;
    }
    const v = await voteModal({ title: `Committee vote: report ${word} No. ${r.number}`, sub: `${c}. A majority of the members serving is needed to report.`, voters: members(), ruleText: "a majority of the committee members serving" });
    if (!v) return null;
    const vr = rec("committee", "Motion to report", v, c);
    if (!v.passed) {
      await commit(coll, r, { votes: votes(vr), reportFailed: true, canDischarge: true }, `Motion to report from the ${c} failed; yeas ${v.y}, nays ${v.n}`, who);
      return "The motion did not get a majority of the committee, so it was not reported. A motion to discharge the committee can now be offered.";
    }
    const S = (r.docLinks || []).filter(l => String(l.label).startsWith("Substitute")).pop();
    const recLine = key === "fav" ? "Reported with favorable recommendation"
      : key === "amd" ? `Reported with recommendation as ${short(ver.label)}${S ? " in lieu of " + short(S.label) : ""}`
      : key === "sub" ? `Reported with the recommendation that ${short(ver.label)} be adopted`
      : key === "norec" ? "Reported without recommendation"
      : key === "amdnorec" ? `Reported with amendments (${short(ver.label)}) but without recommendation`
      : `Reported with the recommendation that the bill be referred to the ${target}`;
    const head = `Reported from the ${c}; ${tallyText(v)}`;
    const base = { votes: votes(vr), ...clear, reportedFrom: c, ...(ver ? { passedVersion: ver.id } : {}) };
    if (def.floor) { await commit(coll, r, { ...base, status: "Floor vote", ...floorPatch(env) }, [head, recLine, floorLine(env)], who); return "Reported. It is now on the floor calendar."; }
    if (def.table) { await commit(coll, r, { ...base, status: "Tabled", tabledReason: "Reported without recommendation" }, [head, recLine, "Tabled"], who); return "Reported without recommendation, so it was tabled."; }
    await commit(coll, r, { ...base, committee: target, referredAt: todayISO() }, [head, recLine, `Referred to the ${target}`], who);
    return `Referred to the ${target}.`;
  }
  if (key === "notreport") {
    const v = await voteModal({ title: `Vote on reporting ${word} No. ${r.number}`, sub: `${c}. Mark how each member voted on the motion to report it out.`, voters: members(), ruleText: "a majority of the committee members serving" });
    if (!v) return null;
    if (v.passed) throw new Error("A majority voted to report it. Use one of the report options instead.");
    await commit(coll, r, { votes: votes(rec("committee", "Motion to report", v, c)), reportFailed: true, canDischarge: true }, `The ${c} voted not to report; yeas ${v.y}, nays ${v.n}`, who);
    return "Recorded. A motion to discharge the committee can now be offered.";
  }
  if (key === "discharge") {
    const v = await voteModal({ title: `Motion to discharge the ${c}`, sub: "Needs a majority of the members elected and serving.", voters: env.people, ruleText: "a majority of the members elected and serving", mover: { label: "Motion offered by", options: env.people } });
    if (!v) return null;
    const vr = rec("discharge", "Motion to discharge", v, c);
    if (!v.passed) { await commit(coll, r, { votes: votes(vr) }, `${motionBy(`Motion to discharge the ${c}`, v)}; ${tallyText(v)}`, who); return "The motion to discharge failed."; }
    await commit(coll, r, { votes: votes(vr), status: "Floor vote", ...clear, ...floorPatch(env) }, [`${motionBy(`Motion to discharge the ${c}`, v)}; ${tallyText(v)}`, floorLine(env)], who);
    return "Discharged. It is now on the floor calendar.";
  }
  if (key === "immcons") {
    const v = await voteModal({ title: "Motion for immediate consideration", sub: "Needs two-thirds of the members elected and serving.", voters: env.people, rule: twoThirds, ruleText: "two-thirds of the members elected and serving", mover: { label: "Motion offered by", options: env.people } });
    if (!v) return null;
    await commit(coll, r, { votes: votes(rec("immediate consideration", "Motion for immediate consideration", v)), immediateConsideration: v.passed || !!r.immediateConsideration }, `${motionBy("Motion for immediate consideration", v)}; ${tallyText(v)}`, who);
    return v.passed ? "Immediate consideration approved." : "The motion failed.";
  }
  if (key === "floor") {
    const v = await voteModal({ title: `Floor vote: ${word} No. ${r.number}`, sub: r.title, voters: env.people, ruleText: "a majority of the members elected and serving" });
    if (!v) return null;
    const vr = rec("floor", res ? "Adoption" : "Passage", v);
    const lines = [`Read during floor vote; ${tallyText(v)}`, v.passed ? `${res ? "Adopted" : "Passed"} by the Legislature` : "Failed on the floor"];
    await commit(coll, r, { votes: votes(vr), status: v.passed ? FINAL : "Defeated" }, lines, who);
    return v.passed ? `${res ? "Adopted" : "Passed"}.` + (res ? "" : " Next: present it to the Governor.") : "It failed on the floor.";
  }
  if (key === "immediate") {
    const v = await voteModal({ title: "Motion for immediate effect", sub: "Needs two-thirds of the members elected and serving.", voters: env.people, rule: twoThirds, ruleText: "two-thirds of the members elected and serving", mover: { label: "Motion offered by", options: env.people } });
    if (!v) return null;
    await commit(coll, r, { votes: votes(rec("immediate effect", "Motion for immediate effect", v)), immediateEffect: v.passed || !!r.immediateEffect }, `${motionBy("Motion for immediate effect", v)}; ${tallyText(v)}`, who);
    return v.passed ? "Immediate effect approved." : "The motion failed.";
  }
  if (key === "present") {
    await commit(coll, r, { presentedDate: todayISO() }, "Presented to Governor", who);
    return "Presented to the Governor.";
  }
  if (key === "moveSession") {
    const list = floorSessions(env).filter(e => e.date >= todayISO()).sort((a, b) => a.date.localeCompare(b.date));
    if (!list.length) throw new Error("There are no upcoming sessions. Schedule one on the Sessions page.");
    const id = await chooseModal({ title: "Move to which session?", label: "Session", options: list.map(e => ({ value: e._id, label: `${longDate(e.date)}${e.time ? " " + e.time : ""} · ${e.sessionType || "Regular"}` })), value: r.floorSession });
    if (!id) return null; const s = list.find(e => e._id === id);
    await commit(coll, r, { floorDate: s.date, floorSession: s._id }, `Rescheduled for reading on ${longDate(s.date)}`, who);
    return "Moved.";
  }
  throw new Error("Unknown action.");
}

/* ---------------------------------------------------------------- panels */
export function panelHtml(r, env, { acct, admin, coll }) {
  const res = coll === "resolutions", id = esc(r._id), today = todayISO();
  const b = (k, label, kind = "outline", extra = "") => `<button class="btn btn-${kind} btn-sm" data-act="proc" data-k="${k}" ${extra}>${esc(label)}</button>`;
  const wrap = inner => `<div class="proc" data-id="${id}">${inner}</div>`;
  const s = r.status, c = r.committee;
  const flags = [r.reportFailed && "Not reported", r.noAction && "No action taken", r.immediateEffect && "Immediate effect", r.immediateConsideration && "Immediate consideration"].filter(Boolean).map(f => `<span class="badge b-amber">${esc(f)}</span>`).join(" ");

  if (s === "Introduced") {
    const rec = r.recommendedCommittee || "", due = r.introducedDate ? new Date(r.introducedDate + "T12:00:00") : null;
    if (due) due.setDate(due.getDate() + REF_DAYS);
    if (!admin) return wrap(`<div class="proc-info">Waiting for the Speaker to refer it to a committee${rec ? `. Recommended: <b>${esc(rec)}</b>` : ""}.</div>`);
    return wrap(`<div class="proc-row"><b class="nx">Refer</b><select class="bar-sel sel-com">${COMMITTEES.map(x => `<option ${x === (rec || c) ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>${b("refer", "Refer to committee", "primary")}</div>
      ${rec && due ? `<div class="proc-note">If it is not referred by ${esc(longDate(due.toISOString().slice(0, 10)))}, it goes to the recommended committee (${esc(rec)}).</div>` : ""}`);
  }
  if (s === "In committee") {
    const up = hearingsFor(env, r).find(h => h.date >= today), n = (rosterOf(env, c).members || []).length;
    const info = `<div class="proc-info"><b>${esc(c || "No committee")}</b> · ${up ? `Hearing ${esc(longDate(up.date))}${up.time ? " at " + esc(up.time) : ""}${up.location ? ", " + esc(up.location) : ""}` : "No hearing scheduled"} ${flags}</div>`;
    if (!canAct(env, r, acct, admin)) return wrap(info + `<div class="proc-note">Committee action is recorded by the chair, the vice chair or the Speaker.</div>`);
    return wrap(`${info}<div class="proc-note">Reporting needs a majority of the committee's ${n || "serving"} members.</div>
      <div class="proc-grid">${b("fav", "Report with favorable recommendation")}${b("amd", "Report with amendments, favorable recommendation")}${b("sub", "Report with recommendation that a substitute be adopted")}${b("norec", "Report without recommendation (tables it)")}${b("amdnorec", "Report with amendments, without recommendation")}${b("refer2", "Report with recommendation to refer to another committee")}${b("none", "Take no action")}${b("notreport", "Vote not to report out of committee")}</div>
      ${admin && r.canDischarge ? `<div class="proc-row"><b class="nx">Discharge</b><span class="proc-note" style="margin:0">The committee did not report it.</span>${b("discharge", "Motion to discharge the committee", "primary")}</div>` : ""}`);
  }
  if (s === "Tabled") {
    const can = admin || (c && canAct(env, r, acct, admin));
    return wrap(`<div class="proc-info"><b>Tabled</b>${r.tabledReason ? " · " + esc(r.tabledReason) : ""}</div>${can ? `<div class="proc-row">${b("untable", "Take from the table", "primary")}</div>` : ""}`);
  }
  if (s === "Floor vote") {
    const sess = r.floorSession ? env.events.find(e => e._id === r.floorSession) : null;
    const when = r.floorDate ? `Scheduled for reading on <b>${esc(longDate(r.floorDate))}</b>${sess && sess.sessionType && sess.sessionType !== "Regular" ? ` (${esc(sess.sessionType)} session)` : ""}` : "Not scheduled yet. It will be placed on the next regular session.";
    return wrap(`<div class="proc-info">${when} ${flags}</div>${admin ? `<div class="proc-row">${b("floor", "Record the floor vote", "primary")}${b("immcons", "Motion for immediate consideration")}${b("moveSession", "Change session")}</div>` : `<div class="proc-note">The Speaker's office records the floor vote.</div>`}`);
  }
  if (s === "Awaiting governor" && !res) {
    const steps = `<div class="proc-info">Passed by the Legislature ${flags}${r.presentedDate ? ` · Presented to the Governor ${esc(longDate(r.presentedDate))}` : ""}</div>`;
    if (!admin) return wrap(steps);
    return wrap(`${steps}<div class="proc-row">${r.presentedDate ? `<button class="btn btn-primary btn-sm" data-act="startEnact">The Governor signed it</button><button class="btn btn-danger btn-sm" data-act="veto">The Governor vetoed it</button>` : b("present", "Present to the Governor", "primary")}${r.immediateEffect ? "" : b("immediate", "Motion for immediate effect")}</div>`);
  }
  return "";
}

export function votesHtml(r) {
  const v = r.votes || []; if (!v.length) return "";
  return `<div class="sec"><h3 class="sub">Recorded votes</h3>${v.map(x => `<details class="votelog"><summary><b>${esc(x.motion)}</b>${x.committee ? " · " + esc(x.committee) : ""}${x.mover ? " · by " + esc(x.mover) : ""} · ${esc(longDate(x.date))} · ${x.y}–${x.n} <span class="badge ${x.passed ? "b-green" : "b-red"}">${x.passed ? "Passed" : "Failed"}</span></summary>${[["Yea", x.yeas], ["Nay", x.nays], ["Abstain", x.abstain], ["Absent", x.absent]].filter(([, a]) => a && a.length).map(([l, a]) => `<p><b>${l}:</b> ${a.map(esc).join(", ")}</p>`).join("") || '<p class="dim">Names were not recorded for this vote.</p>'}</details>`).join("")}</div>`;
}

/* Floor items that have no (valid) session yet get the next regular one. Returns how many moved. */
export async function reslot(who) {
  const [events, bills, resolutions] = await Promise.all([load("calendarEvents", true), load("bills", true), load("resolutions", true)]);
  const env = { events }, s = nextRegular(env); if (!s) return 0;
  const ok = new Set(floorSessions(env).map(e => e._id)), today = todayISO(), batch = writeBatch(db); let n = 0;
  for (const [coll, rows] of [["bills", bills], ["resolutions", resolutions]]) for (const r of rows) {
    if (r.status !== "Floor vote" || (r.floorSession && ok.has(r.floorSession) && r.floorDate >= today)) continue;
    batch.update(doc(db, coll, r._id), { floorDate: s.date, floorSession: s._id, history: [...asList(r.history), dated(`Scheduled for reading on ${longDate(s.date)}`)], ...stamp(who) }); n++;
  }
  if (n) { await batch.commit(); invalidate("bills", "resolutions"); }
  return n;
}