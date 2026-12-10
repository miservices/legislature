/* Legislative process: committee and floor action, votes, the Review, Committees and Sessions pages.
   - referral, committee reports, discharge, floor votes, the Governor        (runProcess / panelHtml)
   - session proceedings: quorum, motions, floor business, adjournment        (floorHtml / floorHandlers)
   - pages: review (new proposals), mountCommittees, mountSessions */
import {
  db, doc, getDoc, getDocs, collection, updateDoc, writeBatch, serverTimestamp,
  esc, asList, COMMITTEES, SPECIAL_COMMITTEES, slug, tsDate, load, invalidate, stamp, dated, longDate, todayISO, addDays,
  chipPicker, legislatorOptions, syncAmendments, propCard, BASE, SITE
} from "./core.js";
import { extractDirectives } from "./bill-docs.js";


export const REF_DAYS = 10;
const safe = async f => { try { return await f(); } catch { return null; } };
export const majority = n => Math.floor(n / 2) + 1;
export const twoThirds = n => Math.ceil(n * 2 / 3);
export const isOpen = e => !/^CANCELLED/i.test(e.title || "");
export const SPEAKER_ROLES = ["Speaker", "Speaker Pro Tempore"];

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

export async function runProcess(key, r, env, o) {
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
  if (key === "override") {
    if (res) throw new Error("Resolutions are not sent to the Governor, so they cannot be vetoed.");
    if (r.status !== "Vetoed") throw new Error("Only a vetoed bill can be overridden.");
    const v = await voteModal({ title: `Override the veto: Bill No. ${r.number}`, sub: `${r.title}. Needs two-thirds of the members elected and serving.`, voters: env.people, rule: twoThirds, ruleText: "two-thirds of the members elected and serving", mover: { label: "Motion offered by", options: env.people } });
    if (!v) return null;
    const vr = rec("veto override", "Motion to override the veto", v);
    const head = `${motionBy("Motion to override the Governor's veto", v)}; ${tallyText(v)}`;
    if (!v.passed) { await commit(coll, r, { votes: votes(vr) }, head, who); return "The motion failed. The veto stands."; }
    await commit(coll, r, { votes: votes(vr), status: "Awaiting governor", vetoOverridden: true, presentedDate: r.presentedDate || todayISO() }, [head, "Veto overridden by the Legislature"], who);
    return "The veto was overridden. It can now be enacted as a Public Act without the Governor's signature.";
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
  if (s === "Vetoed" && !res) {
    const info = `<div class="proc-info">Vetoed by the Governor. The Legislature may override the veto by a two-thirds vote of the members elected and serving.</div>`;
    return wrap(admin ? `${info}<div class="proc-row">${b("override", "Override the veto", "primary")}</div>` : `${info}<div class="proc-note">The Speaker's office records a vote to override.</div>`);
  }
  if (s === "Awaiting governor" && !res && r.vetoOverridden) {
    const info = `<div class="proc-info"><span class="badge b-amber">Veto overridden</span> The Legislature overrode the Governor's veto by a two-thirds vote. The Governor's signature is not needed.</div>`;
    return wrap(admin ? `${info}<div class="proc-row"><button class="btn btn-primary btn-sm" data-act="startEnact">Enact as a Public Act over the veto</button></div>` : info);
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

/* ================================================================ floor session proceedings */

const now = () => new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const strip = l => String(l).replace(/ — [A-Z][a-z]{2} \d{1,2}, \d{4}$/, "");
const blank = () => ({ status: "Not started", log: [], present: [], absent: [], excused: [], quorum: false });
export const getRun = e => ({ ...blank(), ...(e.run || {}), log: [...asList((e.run || {}).log)] });
export const runBadge = e => { const s = getRun(e).status; return s === "Not started" ? "" : `<span class="badge ${s === "In session" ? "b-green" : s === "Recess" ? "b-amber" : "b-gray"}">${esc(s)}</span>`; };
const add = (run, section, text, extra = {}) => run.log.push({ t: now(), section, text, ...extra });
const isSelect = n => SPECIAL_COMMITTEES.includes(n);

const MOTIONS = [
  { k: "Motion to recess", rule: "maj", effect: "recess" }, { k: "Motion to adjourn", rule: "maj", effect: "adjourn" },
  { k: "Motion to suspend the rules", rule: "2/3" }, { k: "Motion to table", rule: "maj" }, { k: "Motion to postpone", rule: "maj" },
  { k: "Motion to reconsider", rule: "maj" }, { k: "Motion to excuse a member", rule: "maj", effect: "excuse" },
  { k: "Motion for a call of the Legislature", rule: "maj" }, { k: "Appeal of the decision of the chair", rule: "maj" }, { k: "Other motion", rule: "maj" }
];
const NO_QUORUM_OK = ["Motion to recess", "Motion to adjourn", "Motion for a call of the Legislature", "Motion to excuse a member"];
const MSG_FROM = ["Governor", "Senate", "Secretary of State", "Attorney General", "Other"];

/* ---------------------------------------------------------------- dialogs */
function formModal({ title, sub = "", fields, ok = "Save" }) {
  return new Promise(resolve => {
    const opt = (o, val) => { const v = typeof o === "string" ? o : o.value, l = typeof o === "string" ? o : o.label; return `<option value="${esc(v)}" ${v === val ? "selected" : ""}>${esc(l)}</option>`; };
    const bg = modal(`<h3>${esc(title)}</h3>${sub ? `<p class="lead">${esc(sub)}</p>` : ""}${fields.map(f => `<div class="field"><label>${esc(f.label)}${f.req ? " *" : ""}</label>${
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
    const bg = modal(`<div class="vote-modal"><h3>Roll call</h3><p class="lead">Mark each member. A quorum is a majority of the members elected and serving: <b>${need}</b> of ${people.length}.</p>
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
function floorHtml(e, c) {
  const { env, items, admin, acct, agendaHtml, cardHtml } = c, run = getRun(e), open = isOpen(e);
  const total = env.people.length, need = total ? majority(total) : 0;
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
    : run.present.length || run.absent.length ? `<div class="msg err" style="margin:.6rem 0">No quorum: ${run.present.length} of ${total} present, ${need} needed. Only a motion to recess, adjourn or for a call of the Legislature is in order.</div>` : `<div class="msg info" style="margin:.6rem 0">Take attendance to establish a quorum before any business.</div>`;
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
      ${section(7, "Reports of special committees", comList(true))}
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
function floorHandlers(api) {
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
    const need = majority(ppl.length), r = await attendanceModal(ppl, run, need); if (!r) return;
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
      setPreset([...run.absent, ...run.excused]);
      try { vote = await voteModal({ title: t.k, sub: v.text, voters: two ? people() : presentNames(), rule: two ? twoThirds : majority, ruleText: two ? "two-thirds of the members elected and serving" : "a majority of the members present" }); } finally { setPreset([]); }
      if (!vote) return; passed = vote.passed;
    } else passed = v.result === "Agreed to";
    const text = `${t.k} by ${v.by}${v.second ? `, supported by ${v.second}` : ""}${v.member ? ` (${v.member})` : ""}${v.text ? ` — ${v.text}` : ""}; ${passed ? "agreed to" : "not agreed to"}${vote ? `; yeas ${vote.y}, nays ${vote.n}` : " (voice vote)"}`;
    add(run, "Motions", text, vote ? { yeas: vote.yeas, nays: vote.nays, abstain: vote.abstain, absent: vote.absent } : {});
    if (passed && t.effect === "excuse" && v.member) { run.excused = [...new Set([...run.excused, v.member])]; run.absent = run.absent.filter(n => n !== v.member); run.present = run.present.filter(n => n !== v.member); }
    if (passed && t.effect === "recess") { run.status = "Recess"; run.recessUntil = v.text || ""; add(run, "Recess", `The ${E().sessionType === "Regular" || !E().sessionType ? "Legislature" : "session"} recessed${v.text ? " until " + v.text : ""}`); }
    if (passed && t.effect === "adjourn") await adjourn(run);
    else await save(run, passed ? "Motion agreed to." : "Motion not agreed to.");
  }
  async function adjourn(run) {
    const e = E(), env = api.env(), next = nextRegular(env, addDays(e.date, 1)), left = api.items().filter(x => x.status === "Floor vote" && x.floorSession === e._id);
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
      setPreset([...run0.absent, ...run0.excused]);
      let msg; try { msg = await runProcess(b.dataset.k, x, api.env(), { coll: x._coll, who: me, btn: b }); } finally { setPreset([]); }
      if (msg === null) return;
      await api.reload(); const x2 = api.items().find(i => i._coll === x._coll && i._id === x._id), run = R();
      const votes = asList(x2 && x2.votes), lastVote = votes.length > asList(x.votes).length ? votes[votes.length - 1] : null;
      asList(x2 && x2.history).slice(before).forEach((l, i) => add(run, card.dataset.sec || "Floor", `${x._word} No. ${x.number}: ${strip(l)}`, i === 0 && lastVote ? { yeas: lastVote.yeas, nays: lastVote.nays, abstain: lastVote.abstain, absent: lastVote.absent } : {}));
      await save(run, msg);
    })
  };
}

/* ================================================================ Committees page */
const CX_CSS = `
.cx-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;margin-bottom:18px}
.cx-stat{background:#fff;border:1px solid var(--rule);border-radius:16px;padding:16px 20px;display:flex;gap:14px;align-items:center}
.cx-stat i{flex:none;width:42px;height:42px;border-radius:12px;background:var(--goldl);color:#6b4e00;display:flex;align-items:center;justify-content:center;font-style:normal;font-size:20px}
.cx-stat b{display:block;font:600 28px/1 "Source Serif 4",serif;color:var(--navy)}.cx-stat span{font-size:12.5px;color:var(--mut)}
.cx-tools{display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-bottom:16px}
.cx-tools input{flex:1;min-width:220px;font:inherit;font-size:14px;padding:10px 16px;border:1px solid #b4bfd0;border-radius:99px;background:#fff}
.cx-tools input:focus{outline:0;border-color:var(--navy);box-shadow:0 0 0 3px rgba(16,38,74,.14)}
.cx-tools .chips{margin:0}
.cx-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:16px}
.cx-card{position:relative;display:flex;flex-direction:column;gap:12px;background:#fff;border:1px solid var(--rule);border-radius:18px;padding:20px 22px 18px;cursor:pointer;color:inherit;overflow:hidden;transition:box-shadow .15s,transform .15s,border-color .15s}
.cx-card:before{content:"";position:absolute;left:0;right:0;top:0;height:5px;background:var(--navy)}
.cx-card.sp:before{background:var(--gold2)}
.cx-card:hover{box-shadow:0 12px 28px rgba(16,38,74,.14);transform:translateY(-2px);border-color:var(--navy);text-decoration:none}
.cx-card.mine{background:linear-gradient(180deg,#fffdf6,#fff 60%)}
.cx-kind{font:700 10.5px "Public Sans",sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#6b4e00}
.cx-name{font:600 20px/1.25 "Source Serif 4",Georgia,serif;color:var(--navy);margin:2px 0 0}
.cx-ppl{display:grid;gap:8px}
.cx-p{display:flex;gap:10px;align-items:center;font-size:13.5px}
.cx-p small{display:block;font:700 10px "Public Sans",sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--mut);line-height:1.2}
.cx-p b{font-weight:600;color:var(--ink)}
.cx-av{flex:none;width:34px;height:34px;border-radius:50%;background:var(--navy);color:var(--gold2);display:flex;align-items:center;justify-content:center;font:600 12.5px "Source Serif 4",serif;border:2px solid #e8d9a7}
.cx-av.vc{background:#e4ebf6;color:var(--navy);border-color:#c5d3e8}.cx-av.none{background:#f1f4f9;color:#9aa7ba;border:2px dashed #c3ccd8}
.cx-av.lg{width:54px;height:54px;font-size:18px}
.cx-pills{display:flex;gap:6px;flex-wrap:wrap}
.cx-pill{font:600 12px "Public Sans",sans-serif;padding:4px 11px;border-radius:99px;background:#eef2f8;color:#34465f}
.cx-pill.am{background:#fbefcf;color:#6d4b00}.cx-pill.gr{background:#dcf1e5;color:#17583a}.cx-pill.go{background:var(--goldl);color:#6b4e00}
.cx-foot{margin-top:auto;padding-top:12px;border-top:1px solid #edf0f5;font-size:13px;color:var(--mut);display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap}
.cx-hero{background:linear-gradient(135deg,#0e2145,#091628);border-radius:20px;padding:24px 28px;color:#fff;margin-bottom:18px;border-bottom:4px solid var(--gold2)}
.cx-hero .back{background:rgba(255,255,255,.1);color:#dbe6f7;border:1px solid rgba(255,255,255,.25);font:600 13px "Public Sans",sans-serif;border-radius:99px;padding:6px 14px;cursor:pointer}
.cx-hero .back:hover{background:rgba(255,255,255,.2)}
.cx-hero h2{color:#fff;font:600 30px/1.2 "Source Serif 4",serif;margin:14px 0 4px;padding:0;border:0}
.cx-hero .kind{font:700 11px "Public Sans",sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#e8c777}
.cx-lead{display:flex;gap:28px;flex-wrap:wrap;margin-top:18px}
.cx-lead .cx-p{color:#dbe6f7}.cx-lead .cx-p small{color:#9fb3d3}.cx-lead .cx-p b{color:#fff;font-size:15px}
.cx-lead .cx-av{border-color:#e8c777}.cx-lead .cx-av.vc{background:#1d3a6b;color:#e8c777;border-color:#4c6ea8}.cx-lead .cx-av.none{background:rgba(255,255,255,.06);color:#9fb3d3;border-color:rgba(255,255,255,.3)}
.cx-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px;margin-top:20px}
.cx-tile{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.15);border-radius:14px;padding:12px 16px}
.cx-tile b{display:block;font:600 26px/1 "Source Serif 4",serif;color:#fff}.cx-tile span{font-size:12px;color:#b9c9e3}
.cx-next{display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin-top:18px;padding:14px 18px;border-radius:14px;background:rgba(232,199,119,.14);border:1px solid rgba(232,199,119,.4)}
.cx-next b{color:#fff}.cx-next span{color:#d3deef;font-size:13.5px}.cx-next .grow{flex:1;min-width:180px}
.cx-cols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}@media(max-width:860px){.cx-cols{grid-template-columns:1fr}}
.cx-sec{background:#fff;border:1px solid var(--rule);border-radius:16px;padding:18px 22px}
.cx-sec h3{font:700 11.5px "Public Sans",sans-serif;letter-spacing:.09em;text-transform:uppercase;color:var(--navy);margin:0 0 12px;padding-bottom:8px;border-bottom:1px solid #e3e8f0;display:flex;justify-content:space-between;align-items:center;gap:8px}
.cx-row{display:flex;gap:12px;align-items:center;padding:10px 0;border-bottom:1px solid #f0f2f6;font-size:14px}.cx-row:last-child{border-bottom:0}
.cx-row .t{flex:1;min-width:0}.cx-row .t b{display:block;color:var(--navy)}.cx-row .t small{color:var(--mut)}
.cx-date{flex:none;width:54px;text-align:center;border-radius:12px;background:var(--navy);color:#fff;padding:6px 0}
.cx-date small{display:block;font:700 10px "Public Sans",sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#e8c777}.cx-date b{font:600 22px/1.1 "Source Serif 4",serif}
.cx-date.past{background:#8793a3}.cx-date.past small{color:#e3e8f0}
.cx-bill{border:1px solid var(--rule);border-left:4px solid var(--navy);border-radius:14px;background:#fff;padding:16px 20px;margin-bottom:14px}
.cx-bill.tb{border-left-color:var(--gold2)}
.cx-bill h4{font:600 17px/1.35 "Source Serif 4",serif;color:var(--navy);margin:8px 0 3px}
.cx-btop{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.cx-btop .grow{flex:1}
.cx-hear{display:flex;gap:16px;border:1px solid var(--rule);border-radius:16px;background:#fff;padding:16px 20px;margin-bottom:12px}
.cx-hear .body{flex:1;min-width:0}.cx-hear h4{font:600 16px "Source Serif 4",serif;color:var(--navy);margin:0 0 3px}
.cx-agenda{margin:8px 0 0;padding:0;list-style:none;font-size:13.5px}.cx-agenda li{padding:5px 0;border-top:1px dashed #dde3ec}
.cx-mgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px}
.cx-m{display:flex;gap:12px;align-items:center;border:1px solid var(--rule);border-radius:14px;background:#fff;padding:12px 16px}
.cx-m.lead{background:#fffbef;border-color:#ecd9a0}.cx-m b{display:block;color:var(--navy)}.cx-m small{color:var(--mut)}
.cx-sh{font:700 11px "Public Sans",sans-serif;letter-spacing:.09em;text-transform:uppercase;color:var(--navy);margin:22px 0 10px;display:flex;align-items:center;gap:10px}.cx-sh:first-child{margin-top:0}.cx-sh:after{content:"";flex:1;height:1px;background:#dde3ec}
.cx-form{background:#f7f9fc;border:1px solid #dde3ec;border-radius:16px;padding:20px 22px;margin-bottom:18px}
.cx-form h3{margin:0 0 4px;font-size:18px}
`;
function cxStyles() { if (document.getElementById("cx-css")) return; const s = document.createElement("style"); s.id = "cx-css"; s.textContent = CX_CSS; document.head.appendChild(s); }
const initials = n => String(n || "?").replace(/^(Rep\.|Representative|Hon\.|Sen\.)\s+/i, "").split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join("") || "?";
const clock = t => { const m = String(t || "").match(/^(\d{1,2}):(\d{2})/); if (!m) return t || ""; const h = +m[1]; return `${h % 12 || 12}:${m[2]} ${h >= 12 ? "PM" : "AM"}`; };
const dayParts = iso => { const d = new Date(String(iso).slice(0, 10) + "T12:00:00"); return isNaN(d) ? { m: "", d: "" } : { m: d.toLocaleDateString("en-US", { month: "short" }), d: d.getDate() }; };
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const IN_COM = ["In committee", "Tabled"];

export async function mountCommittees(ctx) {
  cxStyles();
  const me = ctx.acct.name, admin = ctx.isAdmin;
  let env, items = [], cur = "", tab = "overview", memberPick = null, billPick = null, editing = null, editRoster = false;
  const F = { q: "", kind: "all", bills: "all" };
  const urlOf = () => location.pathname + (cur ? "#" + encodeURIComponent(cur) + (tab !== "overview" ? "|" + tab : "") : "");
  const sync = () => history.replaceState(null, "", urlOf());
  const reload = async () => {
    const [e, b, r] = await Promise.all([loadEnv(), load("bills", true), safe(() => load("resolutions", true))]);
    env = e; items = [...b.map(x => ({ ...x, _coll: "bills", _word: "Bill" })), ...(r || []).map(x => ({ ...x, _coll: "resolutions", _word: "Resolution" }))];
  };
  const names = () => [...new Set([...COMMITTEES, ...env.rosters.map(c => c.name)])];
  const special = n => SPECIAL_COMMITTEES.includes(n);
  const mems = n => rosterOf(env, n).members || [];
  const head = (n, p) => mems(n).find(m => m.position === p);
  const pos = n => positionOf(env, n, me);
  const manage = n => admin || ["Chair", "Vice Chair"].includes(pos(n));
  const inCom = n => items.filter(b => b.committee === n && IN_COM.includes(b.status)).sort((a, b) => (a._coll === b._coll ? 0 : a._coll === "bills" ? -1 : 1) || a.number - b.number);
  const reported = n => items.filter(b => b.committee === n && !IN_COM.includes(b.status) && b.status !== "Introduced").sort((a, b) => b.number - a.number);
  const hearings = n => env.events.filter(e => ["Committee meeting", "Public hearing"].includes(e.type) && e.committee === n && isOpen(e));
  const upcoming = n => hearings(n).filter(e => e.date >= todayISO()).sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
  const past = n => hearings(n).filter(e => e.date < todayISO()).sort((a, b) => (b.date + (b.time || "")).localeCompare(a.date + (a.time || "")));
  const scheduledNums = n => new Set(upcoming(n).flatMap(h => asList(h.bills).map(String)));
  const unscheduled = n => { const s = scheduledNums(n); return inCom(n).filter(b => b._coll === "bills" && b.status === "In committee" && !s.has(String(b.number))); };
  const hearingFor = (n, num) => upcoming(n).find(h => asList(h.bills).map(String).includes(String(num)));
  const alsoOn = (n, who) => names().filter(c => c !== n && mems(c).some(m => m.name === who));
  const av = (m, cls = "") => `<span class="cx-av ${m ? cls : "none"}">${m ? esc(initials(m.name)) : "?"}</span>`;
  const person = (label, m, cls) => `<div class="cx-p">${av(m, cls)}<div><small>${label}</small><b>${m ? esc(m.name) : "<i>Not assigned</i>"}</b></div></div>`;
  const when = h => `${esc(longDate(h.date))}${h.time ? " · " + esc(clock(h.time)) : ""}`;

  /* ---------------------------------------------------------------- list */
  function list() {
    cur = ""; sync();
    const all = names(), mine = all.filter(n => pos(n));
    const totalBills = all.reduce((s, n) => s + inCom(n).length, 0), hear = all.reduce((s, n) => s + upcoming(n).length, 0);
    ctx.panel.innerHTML = `
      <div class="cx-stats">
        <div class="cx-stat"><i>&#9776;</i><div><b>${all.length}</b><span>Committees</span></div></div>
        <div class="cx-stat"><i>&#9998;</i><div><b>${totalBills}</b><span>Items in committee</span></div></div>
        <div class="cx-stat"><i>&#128197;</i><div><b>${hear}</b><span>Upcoming hearings</span></div></div>
        <div class="cx-stat"><i>&#9733;</i><div><b>${mine.length}</b><span>Your committees</span></div></div>
      </div>
      <div class="cx-tools"><input id="cxq" type="search" placeholder="Search committees, chairs or members…" value="${esc(F.q)}" autocomplete="off" aria-label="Search committees">
        <div class="chips seg">${[["all", "All"], ["mine", "Mine"], ["bills", "Has bills"], ["special", "Special"]].map(([k, l]) => `<button class="chip ${F.kind === k ? "on" : ""}" data-act="kind" data-k="${k}">${l}</button>`).join("")}</div></div>
      <div id="cxList"></div>`;
    drawList();
  }
  function drawList() {
    const q = F.q.toLowerCase().trim(), el = document.getElementById("cxList"); if (!el) return;
    const rows = names().filter(n => {
      if (F.kind === "mine" && !pos(n)) return false;
      if (F.kind === "bills" && !inCom(n).length) return false;
      if (F.kind === "special" && !special(n)) return false;
      return !q || (n + " " + mems(n).map(m => m.name).join(" ")).toLowerCase().includes(q);
    });
    if (!rows.length) { el.innerHTML = `<div class="card"><div class="empty-state">${F.kind === "mine" ? "You aren't on a committee yet." : "No committees match."}</div></div>`; return; }
    el.innerHTML = `<div class="cx-grid">${rows.map(n => {
      const h = upcoming(n)[0], p = pos(n), c = inCom(n), un = unscheduled(n).length, tb = c.filter(b => b.status === "Tabled").length;
      return `<a class="cx-card ${special(n) ? "sp" : ""} ${p ? "mine" : ""}" data-act="open" data-c="${esc(n)}">
        <div><div class="cx-kind">${special(n) ? "Special committee" : "Standing committee"}</div><div class="cx-name">${esc(n)}</div></div>
        <div class="cx-ppl">${person("Chair", head(n, "Chair"))}${person("Vice Chair", head(n, "Vice Chair"), "vc")}</div>
        <div class="cx-pills"><span class="cx-pill">${plural(mems(n).length, "member")}</span><span class="cx-pill">${plural(c.length, "item")} in committee</span>
          ${un ? `<span class="cx-pill am">${un} need${un === 1 ? "s" : ""} a hearing</span>` : ""}${tb ? `<span class="cx-pill">${tb} tabled</span>` : ""}${p ? `<span class="cx-pill go">You: ${esc(p)}</span>` : ""}</div>
        <div class="cx-foot"><span>${h ? "Next hearing: <b>" + esc(longDate(h.date)) + "</b>" : "No hearing scheduled"}</span><span style="color:var(--navy);font-weight:600">Open &rarr;</span></div></a>`;
    }).join("")}</div>`;
  }

  /* ---------------------------------------------------------------- detail */
  function detail(n, keep) {
    cur = n; if (!keep) { tab = "overview"; editing = null; editRoster = false; } sync();
    const c = inCom(n), un = unscheduled(n), nx = upcoming(n)[0], p = pos(n);
    const tabs = [["overview", "Overview"], ["bills", `Bills <i>${c.length}</i>`], ["hearings", `Hearings <i>${upcoming(n).length}</i>`], ["members", `Members <i>${mems(n).length}</i>`], ["reported", `Reported out <i>${reported(n).length}</i>`]];
    ctx.panel.innerHTML = `<div class="cx-hero"><button class="back" data-act="back">&larr; All committees</button>
        <div class="kind" style="margin-top:14px">${special(n) ? "Special committee" : "Standing committee"}${p ? ` &middot; You: ${esc(p)}` : ""}</div><h2>${esc(n)}</h2>
        <div class="cx-lead">${person("Chair", head(n, "Chair"))}${person("Vice Chair", head(n, "Vice Chair"), "vc")}</div>
        <div class="cx-tiles"><div class="cx-tile"><b>${mems(n).length}</b><span>Members</span></div><div class="cx-tile"><b>${c.length}</b><span>In committee</span></div><div class="cx-tile"><b>${un.length}</b><span>Need a hearing</span></div><div class="cx-tile"><b>${reported(n).length}</b><span>Reported out</span></div></div>
        ${nx ? `<div class="cx-next"><div class="grow"><b>Next hearing: ${when(nx)}</b><br><span>${esc(nx.location || "Location to be announced")} &middot; ${plural(asList(nx.bills).length, "bill")} on the agenda</span></div>${manage(n) ? `<button class="btn btn-gold btn-sm" data-act="tab" data-t="hearings">Manage</button>` : ""}</div>`
          : manage(n) ? `<div class="cx-next"><div class="grow"><b>No hearing scheduled</b><br><span>${un.length ? plural(un.length, "bill") + " waiting for a hearing." : "Nothing is waiting for a hearing."}</span></div><button class="btn btn-gold btn-sm" data-act="newHearing">+ Schedule a hearing</button></div>` : ""}</div>
      <div class="card" style="padding-top:10px"><div class="tabs">${tabs.map(([k, l]) => `<button data-act="tab" data-t="${k}" class="${tab === k ? "on" : ""}">${l}</button>`).join("")}</div><div id="tabBody"></div></div>`;
    drawTab();
  }
  function drawTab() {
    const el = document.getElementById("tabBody"); if (!el) return;
    if (tab === "bills") drawBills(el); else if (tab === "hearings") drawHearings(el); else if (tab === "members") drawMembers(el); else if (tab === "reported") drawReported(el); else drawOverview(el);
  }
  const billLine = (r, n) => `<div class="cx-row"><div class="t"><b>${esc(r._word)} No. ${esc(r.number)}</b><small>${esc(r.title)}</small></div>${r.status === "Tabled" ? '<span class="badge b-amber">Tabled</span>' : ""}<a class="dlink" href="${SITE}${r._coll}/#${esc(r.number)}">Open &rarr;</a></div>`;

  function drawOverview(el) {
    const n = cur, un = unscheduled(n), ups = upcoming(n).slice(0, 3), rep = reported(n).slice(0, 5);
    el.innerHTML = `<div class="cx-cols"><div class="cx-sec"><h3>Needs a hearing ${manage(n) && un.length ? `<button class="btn btn-gold btn-sm" data-act="newHearing">+ Schedule</button>` : ""}</h3>
        ${un.length ? un.map(r => billLine(r, n)).join("") : '<div class="empty-state" style="padding:14px 0">Every bill in committee is already on a hearing agenda.</div>'}</div>
      <div class="cx-sec"><h3>Upcoming hearings</h3>${ups.length ? ups.map(h => { const d = dayParts(h.date); return `<div class="cx-row"><div class="cx-date"><small>${esc(d.m)}</small><b>${d.d}</b></div><div class="t"><b>${esc(clock(h.time) || "Time to be announced")}</b><small>${esc(h.location || "")} &middot; ${plural(asList(h.bills).length, "bill")}</small></div></div>`; }).join("") : '<div class="empty-state" style="padding:14px 0">No hearings scheduled.</div>'}</div>
      <div class="cx-sec" style="grid-column:1/-1"><h3>Recently reported out</h3>${rep.length ? rep.map(r => `<div class="cx-row"><div class="t"><b>${esc(r._word)} No. ${esc(r.number)}</b><small>${esc(r.title)}</small></div><span class="badge ${/enacted|adopted/i.test(r.status) ? "b-green" : /defeated|vetoed/i.test(r.status) ? "b-red" : "b-navy"}">${esc(r.status)}</span><a class="dlink" href="${SITE}${r._coll}/#${esc(r.number)}">Open &rarr;</a></div>`).join("") : '<div class="empty-state" style="padding:14px 0">Nothing has been reported out of this committee yet.</div>'}</div></div>`;
  }

  function drawBills(el) {
    const n = cur, all = inCom(n), s = scheduledNums(n);
    const view = all.filter(r => F.bills === "all" || (F.bills === "tabled" ? r.status === "Tabled" : F.bills === "res" ? r._coll === "resolutions" : F.bills === "unsched" ? unscheduled(n).includes(r) : r.status === "In committee"));
    const count = k => k === "all" ? all.length : k === "tabled" ? all.filter(r => r.status === "Tabled").length : k === "res" ? all.filter(r => r._coll === "resolutions").length : unscheduled(n).length;
    el.innerHTML = `<div class="chips">${[["all", "All"], ["unsched", "Needs a hearing"], ["tabled", "Tabled"], ["res", "Resolutions"]].map(([k, l]) => `<button class="chip ${F.bills === k ? "on" : ""}" data-act="bfilter" data-k="${k}">${l}<i>${count(k)}</i></button>`).join("")}</div>` +
      (view.length ? view.map(r => { const h = r._coll === "bills" ? hearingFor(n, r.number) : null;
        return `<div class="cx-bill ${r.status === "Tabled" ? "tb" : ""}" data-n="${esc(r._coll + ":" + r._id)}"><div class="cx-btop"><b class="hnum">${esc(r._word)} No. ${esc(r.number)}</b><span class="badge ${r.status === "Tabled" ? "b-amber" : "b-navy"}">${esc(r.status)}</span>
          ${h ? `<span class="cx-pill gr">Hearing ${esc(longDate(h.date))}</span>` : r._coll === "bills" && r.status === "In committee" ? '<span class="cx-pill am">Not yet scheduled</span>' : ""}<span class="grow"></span><a class="dlink" href="${SITE}${r._coll}/#${esc(r.number)}">Open the ${esc(r._word.toLowerCase())} &rarr;</a></div>
          <h4>${esc(r.title)}</h4><div class="meta">${esc(r.sponsors || "")}${r.introducedDate ? " · Introduced " + esc(longDate(r.introducedDate)) : ""}</div>
          ${panelHtml(r, env, { acct: ctx.acct, admin, coll: r._coll })}</div>`; }).join("")
        : '<div class="empty-state">Nothing here right now.</div>');
  }

  function drawHearings(el) {
    const n = cur, ups = upcoming(n), ps = past(n);
    const byNum = {}; items.filter(r => r._coll === "bills").forEach(r => { byNum[String(r.number)] = r; });
    const card = (h, isPast) => { const d = dayParts(h.date), nums = asList(h.bills);
      return `<div class="cx-hear"><div class="cx-date ${isPast ? "past" : ""}"><small>${esc(d.m)}</small><b>${d.d}</b></div><div class="body"><h4>${esc(longDate(h.date))}${h.time ? " · " + esc(clock(h.time)) + (h.endTime ? " – " + esc(clock(h.endTime)) : "") : ""}</h4>
        <div class="meta">${esc(h.location || "Location to be announced")} &middot; ${esc(h.type)}</div>
        ${nums.length ? `<ul class="cx-agenda">${nums.map(x => `<li><a href="${SITE}bills/#${esc(x)}"><b>Bill No. ${esc(x)}</b></a>${byNum[String(x)] ? " — " + esc(byNum[String(x)].title) : ""}</li>`).join("")}</ul>` : ""}
        ${h.description && !/^Bills considered:/.test(h.description) ? `<p class="meta" style="margin:8px 0 0">${esc(h.description.replace(/^Bills considered:[^.]*\.\s*/, ""))}</p>` : ""}</div>
        ${manage(n) && !isPast ? `<div style="display:grid;gap:6px;align-content:start"><button class="btn btn-outline btn-sm" data-act="editHearing" data-id="${esc(h._id)}">Edit</button><button class="btn btn-danger btn-sm" data-act="cancelHearing" data-id="${esc(h._id)}">Cancel</button></div>` : ""}</div>`; };
    el.innerHTML = `${manage(n) ? `<div class="bar"><button class="btn btn-gold btn-sm" data-act="newHearing">+ Schedule a hearing</button></div>` : ""}<div id="hForm"></div>
      <div class="cx-sh">Upcoming</div>${ups.length ? ups.map(h => card(h, false)).join("") : '<div class="empty-state" style="padding:14px 0">No upcoming hearings.</div>'}
      ${ps.length ? `<div class="cx-sh">Past</div>${ps.slice(0, 12).map(h => card(h, true)).join("")}` : ""}`;
    if (editing !== null) hearingForm(editing);
  }
  function hearingForm(id) {
    const n = cur, box = document.getElementById("hForm"); if (!box) { tab = "hearings"; return drawTab(); }
    const ex = id ? env.events.find(e => e._id === id) : null, pool = inCom(n).filter(b => b._coll === "bills" && b.status === "In committee");
    const pre = ex ? asList(ex.bills).map(String) : pool.map(b => String(b.number));
    const mem = k => { try { return localStorage.getItem("dash." + k) || ""; } catch { return ""; } };
    const opts = [...new Map([...pool, ...items.filter(b => b._coll === "bills" && pre.includes(String(b.number)))].map(b => [String(b.number), b])).values()];
    box.innerHTML = `<div class="cx-form"><h3>${ex ? "Edit hearing" : "Schedule a hearing"}</h3><p class="lead">${ex ? "Change the details or agenda." : "Every bill waiting in committee is on the agenda. Remove any you don't want."}</p>
      <div class="grid2"><div class="field" style="grid-column:span 2"><label>Date *</label><input id="hDate" type="date" value="${esc(ex ? ex.date : todayISO())}"></div>
        <div class="field" style="grid-column:span 2"><label>Start time *</label><input id="hTime" type="time" value="${esc(ex ? ex.time : mem("time") || "10:00")}"></div>
        <div class="field" style="grid-column:span 2"><label>End time</label><input id="hEnd" type="time" value="${esc(ex ? ex.endTime || "" : "")}"></div>
        <div class="field" style="grid-column:span 6"><label>Location *</label><input id="hLoc" value="${esc(ex ? ex.location || "" : mem("location"))}" placeholder="e.g. Committee Room A"></div>
        <div class="field" style="grid-column:span 6"><label>Bills on the agenda *</label><div id="hBills"></div><div class="hint">Search by number or title to add more.</div></div>
        <div class="field" style="grid-column:span 6"><label>Notes (optional)</label><textarea id="hNote" rows="2">${esc(ex && ex.description ? ex.description.replace(/^Bills considered:[^.]*\.\s*/, "") : "")}</textarea></div></div>
      <div class="form-actions"><button class="btn btn-primary" data-act="saveHearing">${ex ? "Save changes" : "Schedule hearing"}</button><button class="btn btn-outline" data-act="cancelForm">Cancel</button></div></div>`;
    billPick = chipPicker(document.getElementById("hBills"), { options: opts.map(b => ({ value: String(b.number), label: `Bill No. ${b.number} — ${b.title}` })), values: pre, placeholder: "Add a bill…" });
    box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function drawMembers(el) {
    const n = cur, m = mems(n), order = ["Chair", "Vice Chair", "Member"], sorted = [...m].sort((a, b) => order.indexOf(a.position) - order.indexOf(b.position) || a.name.localeCompare(b.name));
    const cards = sorted.length ? `<div class="cx-mgrid">${sorted.map(x => { const o = alsoOn(n, x.name);
      return `<div class="cx-m ${x.position !== "Member" ? "lead" : ""}">${av(x, x.position === "Vice Chair" ? "vc" : "")}<div><b>${esc(x.name)}</b><small>${esc(x.position)}${o.length ? " · also " + esc(o.map(c => c.replace(/ Committee$/, "")).join(", ")) : ""}</small></div></div>`; }).join("")}</div>` : '<div class="empty-state">No members have been assigned yet.</div>';
    el.innerHTML = `<div class="bar"><span class="cx-pill">${plural(m.length, "member")}</span><span class="cx-pill">Quorum: ${m.length ? majority(m.length) : "—"}</span><span class="grow"></span>${admin ? `<button class="btn btn-outline btn-sm" data-act="editRoster">${editRoster ? "Close editor" : "Edit roster"}</button>` : ""}</div>
      ${admin && editRoster ? `<div class="cx-form"><h3>Edit roster</h3><p class="lead">Pick the members, then choose the chair and vice chair from them. Only the Speaker's office can change a roster.</p>
        <div class="field"><label>Members</label><div id="mPick"></div></div>
        <div class="grid2"><div class="field" style="grid-column:span 3"><label>Chair</label><select id="mChair"></select></div><div class="field" style="grid-column:span 3"><label>Vice Chair</label><select id="mVice"></select></div></div>
        <div class="form-actions"><button class="btn btn-primary" data-act="saveRoster">Save roster</button><button class="btn btn-outline" data-act="editRoster">Cancel</button></div></div>` : ""}${cards}`;
    if (admin && editRoster) {
      const fill = () => {
        const sel = memberPick.get(), chair = (m.find(x => x.position === "Chair") || {}).name, vice = (m.find(x => x.position === "Vice Chair") || {}).name;
        for (const [id, want] of [["mChair", chair], ["mVice", vice]]) { const s = document.getElementById(id), keep = s.value || want || ""; s.innerHTML = `<option value="">—</option>${sel.map(x => `<option ${x === keep ? "selected" : ""}>${esc(x)}</option>`).join("")}`; }
      };
      memberPick = chipPicker(document.getElementById("mPick"), { options: env.people.map(p => ({ value: p, label: p })), values: m.map(x => x.name), allowFree: !env.people.length, placeholder: "Add a legislator…", onChange: fill });
      fill();
    }
  }

  function drawReported(el) {
    const rows = reported(cur);
    el.innerHTML = rows.length ? `<table class="tbl"><thead><tr><th>Item</th><th>Title</th><th>Status</th><th></th></tr></thead><tbody>${rows.map(r => `<tr><td><b>${esc(r._word)} No. ${esc(r.number)}</b></td><td>${esc(r.title)}</td><td><span class="badge ${/enacted|adopted/i.test(r.status) ? "b-green" : /defeated|vetoed/i.test(r.status) ? "b-red" : "b-navy"}">${esc(r.status)}</span></td><td><a class="dlink" href="${SITE}${r._coll}/#${esc(r.number)}">Open &rarr;</a></td></tr>`).join("")}</tbody></table>` : '<div class="empty-state">Nothing has been reported out of this committee yet.</div>';
  }

  /* ---------------------------------------------------------------- saving */
  async function saveRoster() {
    const n = cur, sel = memberPick.get(), chair = document.getElementById("mChair").value, vice = document.getElementById("mVice").value;
    if (chair && chair === vice) return ctx.flash("The chair and vice chair must be different people.", "err");
    const members = sel.map(x => ({ name: x, position: x === chair ? "Chair" : x === vice ? "Vice Chair" : "Member" }));
    const batch = writeBatch(db); batch.set(doc(db, "committees", slug(n)), { name: n, members, ...stamp(me) });
    await batch.commit(); invalidate("committees"); await reload(); editRoster = false; detail(n, true); ctx.flash("Roster saved.");
  }
  async function saveHearing(btn) {
    const g = id => document.getElementById(id).value.trim(), date = g("hDate"), time = g("hTime"), loc = g("hLoc"), nums = billPick.get().map(Number);
    if (!date || !time || !loc) return ctx.flash("Date, time and location are required.", "err");
    if (!nums.length) return ctx.flash("Add at least one bill to the hearing.", "err");
    btn.disabled = true;
    try {
      try { localStorage.setItem("dash.time", time); localStorage.setItem("dash.location", loc); } catch {}
      const batch = writeBatch(db), note = g("hNote");
      const data = { type: "Public hearing", committee: cur, title: `${cur} — hearing`, date, time, endTime: g("hEnd"), location: loc, bills: nums,
        description: `Bills considered: ${nums.map(x => "Bill No. " + x).join(", ")}.${note ? " " + note : ""}` };
      if (editing) batch.set(doc(db, "calendarEvents", editing), { ...data, ...stamp(me) }, { merge: true });
      else batch.set(doc(collection(db, "calendarEvents")), { ...data, createdBy: me, ...stamp(me) });
      await batch.commit(); invalidate("calendarEvents"); await reload(); const was = editing; editing = null; tab = "hearings"; detail(cur, true); ctx.flash(was ? "Hearing updated." : "Hearing scheduled.");
    } catch (e) { console.error(e); btn.disabled = false; ctx.flash("Couldn't save: " + (e.code === "permission-denied" ? "you don't have permission." : e.message), "err"); }
  }

  const openForm = id => { editing = id || ""; tab = "hearings"; if (!document.getElementById("hForm")) { sync(); detail(cur, true); } else { drawTab(); } };
  ctx.panel.addEventListener("input", e => { if (e.target.id === "cxq") { F.q = e.target.value; drawList(); } });
  ctx.on({
    open: b => detail(b.dataset.c),
    back: () => list(),
    kind(b) { F.kind = b.dataset.k; list(); },
    bfilter(b) { F.bills = b.dataset.k; drawTab(); },
    tab(b) { tab = b.dataset.t; editing = null; editRoster = false; sync(); ctx.panel.querySelectorAll(".tabs button").forEach(x => x.classList.toggle("on", x.dataset.t === tab)); drawTab(); ctx.panel.querySelector(".tabs").scrollIntoView({ block: "nearest" }); },
    newHearing: () => openForm(""), editHearing: b => openForm(b.dataset.id),
    cancelForm() { editing = null; drawTab(); },
    editRoster() { editRoster = !editRoster; drawTab(); },
    saveRoster: b => { b.disabled = true; saveRoster().catch(e => { b.disabled = false; ctx.flash("Couldn't save: " + e.message, "err"); }); },
    saveHearing,
    async cancelHearing(b) {
      if (!confirm("Cancel this hearing?")) return;
      try { const batch = writeBatch(db); batch.delete(doc(db, "calendarEvents", b.dataset.id)); await batch.commit(); invalidate("calendarEvents"); await reload(); detail(cur, true); ctx.flash("Hearing cancelled."); }
      catch (e) { ctx.flash("Couldn't cancel: " + e.message, "err"); }
    },
    async proc(b) {
      const card = b.closest("[data-n]"), [coll, id] = card.dataset.n.split(":"), r = items.find(x => x._coll === coll && x._id === id); b.disabled = true;
      try {
        const msg = await runProcess(b.dataset.k, r, env, { coll, who: me, btn: b });
        if (msg === null) { b.disabled = false; return; }
        await reload(); detail(cur, true); ctx.flash(msg);
      } catch (e) { console.error(e); b.disabled = false; ctx.flash(e.code === "permission-denied" ? "You don't have permission to do that." : e.message, "err"); }
    }
  });

  await reload();
  const [hn, ht] = decodeURIComponent(location.hash.slice(1)).split("|");
  if (hn && names().includes(hn)) { tab = ["overview", "bills", "hearings", "members", "reported"].includes(ht) ? ht : "overview"; detail(hn, true); } else list();
}

/* ================================================================ Sessions page */
const KINDS = ["Regular", "Special", "Emergency"];
export async function mountSessions(ctx) {
  const me = ctx.acct.name, admin = ctx.isAdmin;
  let openSet = new Set(), roles = [], events = [], items = [], env = { rosters: [], events: [], people: [] }, cur = null, view = 0, pick = null;
  const hash = id => history.replaceState(null, "", location.pathname + (id ? "#" + encodeURIComponent(id) : ""));
  const kind = e => e.sessionType || "Regular";
  const reload = async () => {
    events = (await load("calendarEvents", true)).filter(e => e.type === "Floor session").sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
    const [b, r] = await Promise.all([load("bills", true), load("resolutions", true)]);
    items = [...b.map(x => ({ ...x, _coll: "bills", _word: "Bill" })), ...r.map(x => ({ ...x, _coll: "resolutions", _word: "Resolution" }))].map(x => x);
    env = await loadEnv();
  };
  const ord = x => (x.agendaOrder == null ? 1e6 : x.agendaOrder);
  const agenda = e => items.filter(x => x.floorSession === e._id).sort((a, b) => ord(a) - ord(b) || a.number - b.number);
  const outcome = x => x.status === "Floor vote" ? '<span class="badge b-amber">Awaiting vote</span>' : x.status === "Defeated" ? '<span class="badge b-red">Failed</span>' : x.status === "Awaiting governor" ? '<span class="badge b-green">Passed</span>' : x.status === "Adopted" ? '<span class="badge b-green">Adopted</span>' : x.status === "Enacted" ? '<span class="badge b-green">Enacted</span>' : `<span class="badge b-gray">${esc(x.status)}</span>`;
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
      ${shown.length ? `<table class="tbl click"><thead><tr><th>Date</th><th>Time</th><th>Type</th><th>Location</th><th>On the agenda</th></tr></thead><tbody>${shown.map(e => `<tr data-act="open" data-id="${esc(e._id)}"><td>${esc(longDate(e.date))}</td><td>${esc([e.time, e.endTime].filter(Boolean).join(" – "))}</td><td>${isOpen(e) ? badge(e) + " " + runBadge(e) : '<span class="badge b-gray">Cancelled</span>'}</td><td class="dim">${esc(e.location || "")}</td><td>${agenda(e).length} item${agenda(e).length === 1 ? "" : "s"}</td></tr>`).join("")}</tbody></table>` : '<div class="empty-state">No sessions to show.</div>'}</div>`;
  }

  /* ---------------------------------------------------------------- detail */
  function detail(e) {
    cur = e; hash(e._id);
    const open = isOpen(e), free = items.filter(x => x.status === "Floor vote" && x.floorSession !== e._id);
    const outc = outcome;
    const card = (x, sec, live) => `<div class="prop ag" data-coll="${x._coll}" data-id="${esc(x._id)}" data-sec="${esc(sec)}">
        <div class="prop-top"><b>${esc(x._word)} No. ${esc(x.number)}</b> ${outc(x)} <span class="grow"></span><a class="dlink" href="${BASE}${x._coll}/#${esc(x._id)}">Open &rarr;</a></div>
        <div>${esc(x.title)}</div><div class="meta">${esc(x.sponsors || "")}</div>${live ? panelHtml(x, env, { acct: ctx.acct, admin, coll: x._coll }) : ""}${votesHtml(x)}</div>`;
    const agendaHtml = live => {
      const ag = agenda(e);
      return `${ag.length ? ag.map((x, n) => `<div class="prop ag" data-coll="${x._coll}" data-id="${esc(x._id)}" data-sec="Floor">
          <div class="prop-top"><b>${n + 1}. ${esc(x._word)} No. ${esc(x.number)}</b> ${outc(x)} <span class="grow"></span>${admin && open && ag.length > 1 ? `<button class="btn btn-outline btn-sm" data-act="up" ${n === 0 ? "disabled" : ""}>&uarr;</button><button class="btn btn-outline btn-sm" data-act="down" ${n === ag.length - 1 ? "disabled" : ""}>&darr;</button>` : ""}<a class="dlink" href="${BASE}${x._coll}/#${esc(x._id)}">Open &rarr;</a></div>
          <div>${esc(x.title)}</div><div class="meta">${esc(x.sponsors || "")}</div>
          ${live ? panelHtml(x, env, { acct: ctx.acct, admin, coll: x._coll }) : ""}${votesHtml(x)}</div>`).join("") : '<div class="empty-state">Nothing is on the agenda yet.</div>'}
        ${admin && open && free.length ? `<div class="sec" style="margin-top:1rem"><h3 class="sub">Add to this agenda</h3><div id="addPick"></div><div class="form-actions" style="border:0;margin-top:.6rem;padding-top:0"><button class="btn btn-primary btn-sm" data-act="addAgenda">Add to agenda</button></div></div>` : ""}`;
    };
    ctx.panel.innerHTML = `<div class="card hdr"><div class="bar"><button class="btn btn-outline btn-sm" data-act="back">&larr; All sessions</button></div>
        <div class="hline"><span class="hnum">Floor session</span>${open ? badge(e) : '<span class="badge b-gray">Cancelled</span>'} ${runBadge(e)}</div>
        <h2 class="htitle">${esc(longDate(e.date))}</h2>
        <dl class="facts"><div><dt>Time</dt><dd>${esc([e.time, e.endTime].filter(Boolean).join(" – ") || "—")}</dd></div><div><dt>Location</dt><dd>${esc(e.location || "—")}</dd></div>${e.description ? `<div><dt>Notes</dt><dd>${esc(e.description)}</dd></div>` : ""}</dl>
        ${admin && open && getRun(e).status === "Not started" ? `<div class="actionbar"><button class="btn btn-danger btn-sm" data-act="cancelSession">Cancel session</button><button class="btn btn-danger btn-sm" data-act="deleteSession">Delete</button></div>` : ""}</div>
      ${open ? floorHtml(e, { env: { ...env, people: env.people }, items, admin, acct: ctx.acct, agendaHtml, cardHtml: card, openSet }) : '<div class="card"><div class="empty-state">This session was cancelled.</div></div>'}`;
    const pe = document.getElementById("addPick");
    if (admin && open && free.length && pe) pick = chipPicker(pe, { options: free.map(x => ({ value: x._coll + ":" + x._id, label: `${x._word} No. ${x.number} — ${x.title}${x.floorDate ? " (now " + longDate(x.floorDate) + ")" : ""}` })), placeholder: "Search bills awaiting a floor vote…" });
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
      const moved = type === "Regular" ? await reslot(me) : 0;
      await reload(); list(); ctx.flash(`Session${weeks ? "s" : ""} scheduled.${moved ? ` ${moved} item${moved === 1 ? "" : "s"} placed on the calendar.` : ""}`);
    } catch (e) { console.error(e); btn.disabled = false; ctx.flash("Couldn't schedule: " + (e.code === "permission-denied" ? "you don't have permission." : e.message), "err"); }
  }
  async function move(b, d) {
    const ag = agenda(cur), k = ag.findIndex(x => x._id === b.closest(".ag").dataset.id), o = ag[k + d]; if (!o) return;
    const arr = ag.slice(); [arr[k], arr[k + d]] = [arr[k + d], arr[k]];
    const batch = writeBatch(db); arr.forEach((x, n) => batch.update(doc(db, x._coll, x._id), { agendaOrder: n }));
    try { await batch.commit(); invalidate("bills", "resolutions"); const id = cur._id; await reload(); detail(find(id)); } catch (e) { ctx.flash("Couldn't reorder: " + e.message, "err"); }
  }
  const find = id => events.find(e => e._id === id);

  const floor = floorHandlers({
    me, flash: ctx.flash, env: () => env, items: () => items, cur: () => find(cur._id),
    presiding: () => { const r = roles.filter(p => SPEAKER_ROLES.includes(p.sub)).map(p => p.value), options = r.length ? r : env.people, mine = ctx.acct.name;
      return { options, def: options.includes(mine) ? mine : (roles.find(p => p.sub === "Speaker") || {}).value || options[0] }; },
    reload: async () => { const id = cur._id; await reload(); cur = find(id); },
    refresh: async msg => { const id = cur._id; await reload(); detail(find(id)); if (msg) ctx.flash(msg); }
  });
  ctx.panel.addEventListener("toggle", e => { const k = e.target.dataset && e.target.dataset.k; if (k) e.target.open ? openSet.add(k) : openSet.delete(k); }, true);

  ctx.on({
    view(b) { view = +b.dataset.i; list(); },
    open: b => detail(find(b.dataset.id)),
    back: () => list(), newSession: form, saveSession: save,
    ...floor,
    startEnact: b => { const c = b.closest(".ag"); location.href = `${BASE}${c.dataset.coll}/#${encodeURIComponent(c.dataset.id)}`; },
    veto: b => { const c = b.closest(".ag"); location.href = `${BASE}${c.dataset.coll}/#${encodeURIComponent(c.dataset.id)}`; },
    up: b => move(b, -1), down: b => move(b, 1),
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
        await batch.commit(); invalidate("calendarEvents"); const n = await reslot(me); await reload(); list(); ctx.flash(`Session cancelled.${n ? ` ${n} item${n === 1 ? "" : "s"} moved.` : ""}`);
      } catch (e) { ctx.flash("Couldn't cancel: " + e.message, "err"); }
    },
    async deleteSession() {
      if (!confirm("Delete this session permanently?")) return;
      try { const batch = writeBatch(db); batch.delete(doc(db, "calendarEvents", cur._id)); await batch.commit(); invalidate("calendarEvents"); const n = await reslot(me); await reload(); list(); ctx.flash(`Session deleted.${n ? ` ${n} item${n === 1 ? "" : "s"} moved.` : ""}`); }
      catch (e) { ctx.flash("Couldn't delete: " + e.message, "err"); }
    }
  });

  await reload();
  try { roles = await legislatorOptions(); } catch {}
  if (admin) { try { const n = await reslot(me); if (n) await reload(); } catch (e) { console.error(e); } }
  const h = decodeURIComponent(location.hash.slice(1)), e0 = h && find(h);
  if (e0) detail(e0); else list();
}

/* ================================================================ Review proposals */
/* ================================================================
   Review proposals
   ================================================================ */
const isoOf = d => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const ageDays = p => { const t = tsDate(p.createdAt); return t ? Math.floor((Date.now() - t.getTime()) / 864e5) : 0; };

/* Create the bill/resolution record for a proposal and refer it to a committee. auto = the Speaker did not act within 10 days. */
export async function introduceProposal(ctx, p, { number, committee, auto }) {
  const coll = p.type === "Resolution" ? "resolutions" : "bills", res = coll === "resolutions";
  let num = Number(number);
  const taken = async n => (await getDoc(doc(db, coll, String(n)))).exists();
  if (!num && !auto) throw new Error("Enter a valid number.");
  if (!num || await taken(num)) {
    if (!auto) throw new Error(`${p.type} No. ${num} already exists. Pick a different number.`);
    const snap = await getDocs(collection(db, coll)); num = snap.docs.reduce((m, d) => Math.max(m, Number(d.data().number) || 0), 0) + 1;
  }
  const today = todayISO(), filed = tsDate(p.createdAt) ? isoOf(tsDate(p.createdAt)) : today, ref = (res ? "res-" : "bill-") + num;
  const batch = writeBatch(db), dirs = p.md ? extractDirectives(p.md) : [];
  const links = p.md ? [{ label: "Introduced", id: ref }] : [];
  const by = auto ? "the Legislature" : ctx.acct.name;
  batch.set(doc(db, coll, String(num)), {
    number: num, title: p.title, status: "In committee", committee, recommendedCommittee: p.committee || "", sponsors: p.sponsorName || "",
    introducedDate: filed, referredAt: today, description: p.description || p.purpose || "", driveUrl: "", docLinks: links,
    ...(res ? {} : { amendsActs: [...new Set(dirs.filter(d => d.op !== "repeal").map(d => d.act))], repealsActs: [] }),
    history: [`Introduced by ${p.sponsorName || "a legislator"} — ${longDate(filed)}`, `Referred to the ${committee}${auto ? " (the recommended committee; not referred within " + REF_DAYS + " days)" : ""} — ${longDate(today)}`],
    proposalId: p.id, updatedAt: serverTimestamp(), updatedBy: by
  });
  if (p.md) batch.set(doc(db, "documents", ref), {
    ref, type: "introduced", kind: res ? "resolution" : "bill", label: "Introduced", number: num, title: p.actTitle || "", action: p.action || "create", target: p.target || "",
    purpose: p.purpose || p.description || "", sponsors: p.sponsorName || "", committee, date: filed, md: p.md, createdBy: by, updatedAt: serverTimestamp()
  });
  if (!res && dirs.length) await syncAmendments(batch, { number: num, status: "In committee", amendsActs: [...new Set(dirs.filter(d => d.op !== "repeal").map(d => d.act))] }, by);
  batch.update(doc(db, "proposals", p.id), { status: "Introduced", number: num, committeeAssigned: committee, reviewedBy: by, reviewedAt: serverTimestamp() });
  await batch.commit(); invalidate("bills", "resolutions");
  return { num, coll };
}
/* Anything the Speaker has not referred within 10 days goes to the recommended committee. */
async function autoRefer(ctx, list) {
  let n = 0;
  for (const p of list.filter(x => x.status === "Pending" && x.committee && ageDays(x) >= REF_DAYS)) {
    try { await introduceProposal(ctx, p, { number: p.number || 0, committee: p.committee, auto: true }); n++; } catch (e) { console.error(e); }
  }
  return n;
}
export async function autoReferDue(ctx) {
  const snap = await getDocs(collection(db, "proposals"));
  return autoRefer(ctx, snap.docs.map(d => ({ id: d.id, ...d.data() })));
}

export async function review(ctx) {
  let byId = {};
  async function fetchAll() {
    const [ps, bs, rs] = await Promise.all([getDocs(collection(db, "proposals")), getDocs(collection(db, "bills")), getDocs(collection(db, "resolutions"))]);
    const maxOf = snap => snap.docs.reduce((m, d) => Math.max(m, Number(d.data().number) || 0), 0);
    const list = ps.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (tsDate(b.createdAt) || 0) - (tsDate(a.createdAt) || 0));
    return { list, maxB: maxOf(bs), maxR: maxOf(rs) };
  }
  async function draw() {
    ctx.panel.innerHTML = '<div class="card"><h2>Review proposals</h2><div id="rev"><div class="skel" style="height:14px;width:50%"></div></div></div>';
    try {
      let all = await fetchAll();
      if (ctx.isAdmin && await autoRefer(ctx, all.list)) all = await fetchAll();
      const { list } = all; let nb = all.maxB, nr = all.maxR;
      const numFor = p => p.number || (p.type === "Resolution" ? ++nr : ++nb);
      byId = Object.fromEntries(list.map(p => [p.id, p]));
      const pending = list.filter(p => p.status === "Pending"), done = list.filter(p => p.status !== "Pending");
      document.getElementById("rev").innerHTML =
        `<p class="lead">New bills wait here for the Speaker to refer them to a committee. If one is not referred within ${REF_DAYS} days, it goes to the committee the sponsor recommended.</p>` +
        (pending.length ? pending.map(p => { const left = REF_DAYS - ageDays(p); return `<div class="prop" data-id="${esc(p.id)}">
            ${propCard(p, false).replace(/^<div class="prop">|<\/div>$/g, "")}
            <div class="meta">${p.committee ? `Recommended: <b>${esc(p.committee)}</b>. ${left > 0 ? `Goes there automatically in ${left} day${left === 1 ? "" : "s"} if not referred.` : "Goes there automatically."}` : "No committee was recommended."}</div>
            <div class="row">
              <div class="field"><label>Number</label><input type="number" class="r_num" value="${numFor(p)}" style="width:100px"></div>
              <div class="field"><label>Refer to committee</label><select class="r_com">${COMMITTEES.map(c => `<option ${c === p.committee ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>
              <button class="btn btn-primary btn-sm" data-act="introduce" data-id="${esc(p.id)}">Refer to committee</button>
              <div class="field"><label>Reason (if rejecting)</label><input class="r_note" placeholder="Optional" style="width:200px"></div>
              <button class="btn btn-danger btn-sm" data-act="reject" data-id="${esc(p.id)}">Reject</button>
            </div></div>`; }).join("") : '<div class="empty-state" style="padding:1rem 0">Nothing is waiting for referral.</div>') +
        (done.length ? `<div class="section-head">Decided</div>${done.slice(0, 20).map(p => propCard(p, false)).join("")}` : "");
    } catch (e) { console.error(e); document.getElementById("rev").innerHTML = '<div class="msg err">Couldn\'t load proposals.</div>'; }
  }

  ctx.on({
    async introduce(btn) {
      const card = btn.closest(".prop"), p = byId[btn.dataset.id];
      const num = Number(card.querySelector(".r_num").value), com = card.querySelector(".r_com").value;
      if (!num || num < 1) return ctx.flash("Enter a valid number.", "err");
      btn.disabled = true;
      try { const r = await introduceProposal(ctx, p, { number: num, committee: com }); await draw(); ctx.flash(`${p.type} No. ${r.num} introduced and referred to the ${com}.`); }
      catch (e) { console.error(e); btn.disabled = false; ctx.flash(e.code === "permission-denied" ? "You don't have permission." : e.message, "err"); }
    },
    async reject(btn) {
      const note = btn.closest(".prop").querySelector(".r_note").value.trim();
      if (!confirm("Reject this proposal?")) return;
      try { await updateDoc(doc(db, "proposals", btn.dataset.id), { status: "Rejected", reviewNote: note, reviewedBy: ctx.acct.name, reviewedAt: serverTimestamp() }); await draw(); ctx.flash("Proposal rejected."); }
      catch (e) { ctx.flash("Couldn't reject: " + e.message, "err"); }
    }
  });
  await draw();
}