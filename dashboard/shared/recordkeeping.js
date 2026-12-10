/* Official record: bills and resolutions (the workflow), public acts, Michigan Compiled Laws, MCL placement,
   the Administrative Code, journals and the calendar. Exports: bills, resolutions, mountRecords, mountMcl, mountCodify. */
import {
  db, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc, collection, query, where, orderBy, limit, startAfter, getDocs, writeBatch, serverTimestamp, AUDIT,
  esc, asList, natCompare, badgeClass, tsDate, COMMITTEES, docEmbed, docVersionLinks, BILL_STATUSES, RES_STATUSES, BASE, SITE,
  todayISO, longDate, addDays, load, invalidate, stamp, dated, appendHistory, syncAmendments, writePublicAct,
  prepare, buildForm, fmt, headerHtml, factsHtml, proseHtml, docsHtml, auditHtml, prepActions, actionBarHtml, pickAction, chipPicker
} from "./core.js";
import { extractDirectives, billToActMd, applyDirective, cleanMd, fullDate, blocks, runsText, cleanRuns } from "./bill-docs.js";
import { loadEnv, votesHtml, panelHtml, runProcess, SPEAKER_ROLES, reslot, autoReferDue } from "./legislative.js";

/* ================================================================
   Record editors (public acts, orders, journals, calendar, admin code)
   ================================================================ */
const opt = (value, label) => ({ value: String(value), label });

const COLLECTIONS = {
  publicActs: {
    detail: {
      kind: "Public Act", num: r => `${r.year} PA ${r.number}`, public: r => `public-acts/#${r.number}`,
      facts: r => [["Signed", fmt(r.signedDate)], ["Effective", fmt(r.effectiveDate)],
        ["Source bill", r.billNumber ? `<a href="${SITE}bills/#${esc(r.billNumber)}">Bill No. ${esc(r.billNumber)}</a>` : ""]],
      prose: [["Summary", "description"], ["Act text", "text"]], docs: [["Open the enrolled act (Drive)", "driveUrl"]],
      related: async r => {
        const dl = docVersionLinks(r.docLinks, "../..");
        const secs = await load("mclSections"), list = asList(r.amends).map(c => { const x = secs.find(y => y.cite === c); return `<li><a href="${SITE}mcl/#${esc(c)}">MCL ${esc(c)}</a>${x ? " — " + esc(x.title) : ""}</li>`; });
        return (dl ? `<div class="sec"><h3 class="sub">Documents</h3><div class="docs-list">${dl}</div></div>` : "") + (list.length ? `<div class="sec"><h3 class="sub">Amends</h3><ul class="plain">${list.join("")}</ul></div>` : "");
      },
      actions: r => [
        ...(r.status === "In effect" ? [{ label: "Mark amended", set: { status: "Amended" } }] : []),
        ...(r.status !== "Repealed" ? [{ label: "Mark repealed", kind: "danger", confirm: "Mark this act as repealed?", set: { status: "Repealed" } }] : [{ label: "Restore to In effect", kind: "primary", set: { status: "In effect" } }]),
        ...(r.status === "Amended" ? [{ label: "Back to In effect", set: { status: "In effect" } }] : [])
      ]
    }, idField: "number", cols: ["number", "year", "title", "status"], sort: "number", filterBy: "status",
    fields: [
      { key: "number", label: "Public Act number", type: "number", req: true, auto: "number" },
      { key: "year", label: "Year", type: "number", req: true, default: () => new Date().getFullYear() },
      { key: "billNumber", label: "Source bill", type: "refs", single: true, cast: "number", from: "bills", full: true, placeholder: "Search bills…",
        option: b => opt(b.number, `Bill No. ${b.number} — ${b.title}`), hint: "Picking a bill also fills in the title and marks the bill enacted.",
        onPick: (val, root, env) => { const b = (env.look.bills || []).find(x => String(x.number) === String(val)); if (!b) return;
          const t = root.querySelector("#f_title"), d = root.querySelector("#f_description");
          if (t && !t.value) t.value = b.title || ""; if (d && !d.value) d.value = b.description || ""; } },
      { key: "title", label: "Title", req: true, full: true },
      { key: "status", label: "Status", type: "select", options: ["In effect", "Amended", "Repealed"], default: "In effect" },
      { key: "signedDate", label: "Signed", type: "date", default: "today" },
      { key: "effectiveDate", label: "Effective", type: "date", default: "today" },
      { key: "amends", label: "MCL sections it amends", type: "refs", from: "mclSections", full: true, placeholder: "Search by citation or title…",
        option: s => opt(s.cite, `MCL ${s.cite} — ${s.title}`), hint: "Each section picked gets this act added to its history automatically." },
      { key: "description", label: "Summary", type: "textarea", full: true }
    ],
    save: (batch, data, who) => writePublicAct(batch, data, who) },

  macRules: {
    detail: {
      kind: "Administrative rule", num: r => r.cite, public: r => `mac/#${encodeURIComponent(r.cite)}`,
      title: r => r.title, facts: r => [["Agency", esc(r.agency)]],
      prose: [["Text", "text"], ["History", "history"]],
      actions: r => [{ label: "Record amendment today", set: { history: ((r.history || "") + ` Amended ${fmt(todayISO())}.`).trim() } }]
    }, idField: "cite", cols: ["cite", "agency", "title"], sort: "cite", filterBy: "agency",
    fields: [
      { key: "cite", label: "Rule number (e.g. R 408.10101)", req: true },
      { key: "agency", label: "Agency", type: "refs", single: true, from: "macRules", req: true, placeholder: "Pick or type an agency…", free: true, option: r => r.agency ? opt(r.agency, r.agency) : null },
      { key: "title", label: "Title", req: true, full: true },
      { key: "text", label: "Text", type: "textarea", rows: 10, full: true },
      { key: "history", label: "History", type: "textarea", full: true }
    ] },


  journals: {
    detail: {
      kind: "Journal", num: r => `No. ${r.number}`, public: r => `journals/#${encodeURIComponent(r.number)}`,
      title: r => r.title || `Journal of ${fmt(r.date)}`, badge: r => r.sessionType,
      facts: r => [["Session date", fmt(r.date)]],
      prose: [["Highlights", "summary"]], docs: [["Open the full journal", "driveUrl"]],
      actions: (r, rows) => {
        const nums = rows.map(x => Number(x.number)).sort((a, b) => a - b), prev = rows.find(x => Number(x.number) === Number(r.number) - 1), next = rows.find(x => Number(x.number) === Number(r.number) + 1);
        return [...(prev ? [{ label: `← Journal ${prev.number}`, go: prev._id }] : []), ...(next ? [{ label: `Journal ${next.number} →`, go: next._id }] : []),
          { label: "Start next journal", kind: "primary", seed: { number: Math.max(...nums) + 1, date: todayISO(), sessionType: r.sessionType } }];
      }
    }, idField: "number", cols: ["number", "date", "sessionType"], sort: "number", filterBy: "sessionType",
    fields: [
      { key: "number", label: "Journal number", type: "number", req: true, auto: "number" },
      { key: "date", label: "Session date", type: "date", req: true, default: "today" },
      { key: "sessionType", label: "Session type", type: "select", options: ["Regular", "Special", "Organizational"], default: "Regular" },
      { key: "title", label: "Title (optional)", full: true },
      { key: "summary", label: "Highlights", type: "textarea", full: true },
      { key: "driveUrl", label: "Full journal (Google Drive link)", type: "url", full: true }
    ] },

  calendarEvents: {
    detail: {
      kind: "Calendar event", num: r => r.type, title: r => r.title, badge: () => "",
      facts: r => [["Date", fmt(r.date)], ["Time", [r.time, r.endTime].filter(Boolean).join(" – ")], ["Committee", esc(r.committee)], ["Location", esc(r.location)]],
      prose: [["Description", "description"]], docs: [["Open the agenda", "agendaUrl"]],
      actions: r => [
        { label: "Reschedule", kind: "primary", set: v => ({ date: v }), input: { type: "date", value: r.date, required: true } },
        { label: "Duplicate to next week", run: async (r2) => ({ copy: { ...strip(r2), date: addDays(r2.date, 7) } }) },
        { label: "Mark cancelled", kind: "danger", confirm: "Mark this event as cancelled?", set: { title: r.title.startsWith("CANCELLED") ? r.title : "CANCELLED: " + r.title } }
      ]
    }, idField: null, cols: ["date", "time", "type", "title"], sort: "date", filterBy: "type",
    chips: [{ label: "Upcoming", test: r => r.date >= todayISO(), asc: true }, { label: "Past", test: r => r.date < todayISO() }, { label: "All", test: () => true }],
    fields: [
      { key: "type", label: "Type", type: "select", options: ["Floor session", "Committee meeting", "Public hearing", "Other"], req: true, default: "Floor session" },
      { key: "committee", label: "Committee", type: "select", options: COMMITTEES, showIf: { key: "type", in: ["Committee meeting", "Public hearing"] } },
      { key: "title", label: "Title (leave blank to name it automatically)", full: true },
      { key: "date", label: "Date", type: "date", req: true, default: "today" },
      { key: "time", label: "Start time", type: "time", default: () => remember("time") },
      { key: "endTime", label: "End time", type: "time" },
      { key: "location", label: "Location", default: () => remember("location") },
      { key: "repeat", label: "Repeat weekly for (extra weeks)", type: "number", default: 0, hint: "0 = just this one. 4 creates this event plus the next four weeks.", newOnly: true },
      { key: "description", label: "Description", type: "textarea", full: true },
      { key: "agendaUrl", label: "Agenda (Google Drive link)", type: "url", full: true }
    ],
    /* One form can create many events and names them itself. */
    expand(data) {
      const base = { ...data }; const weeks = Math.max(0, Math.min(52, Number(data.repeat) || 0)); delete base.repeat;
      if (!base.title) base.title = base.type === "Floor session" ? "Floor session" : base.committee ? `${base.committee} — ${base.type.toLowerCase()}` : base.type;
      try { localStorage.setItem("dash.time", base.time || ""); localStorage.setItem("dash.location", base.location || ""); } catch {}
      return Array.from({ length: weeks + 1 }, (_, i) => ({ ...base, date: addDays(base.date, i * 7) }));
    } }
};
function remember(k) { try { return localStorage.getItem("dash." + k) || ""; } catch { return ""; } }


const strip = r => { const { _id, updatedAt, updatedBy, ...rest } = r; return rest; };

export async function mountRecords(ctx) {
  const key = ctx.page.coll, cfg = COLLECTIONS[key], title = ctx.label, d = cfg.detail;
  let rows = [], cur = null, editing = null, form = null, acts = [], chip = 0;
  const hash = id => history.replaceState(null, "", location.pathname + location.search + (id ? "#" + encodeURIComponent(id) : ""));
  const idOf = r => r._id;

  /* ---------------------------------------------------------------- list */
  async function list() {
    cur = null; editing = null; hash("");
    rows = (await load(key, true)).slice();
    const filterOpts = cfg.filterBy ? [...new Set(rows.map(r => r[cfg.filterBy]).filter(Boolean))].sort(natCompare) : [];
    ctx.panel.innerHTML = `<div class="card"><div class="bar"><h2>${esc(title)}</h2><input id="recQ" placeholder="Search…">
      ${filterOpts.length ? `<select id="recF" class="bar-sel"><option value="">All</option>${filterOpts.map(o => `<option>${esc(o)}</option>`).join("")}</select>` : ""}
      <button class="btn btn-gold btn-sm" data-act="newRec">+ New</button></div>
      ${cfg.chips ? `<div class="chips" id="chips"></div>` : ""}<div id="recList"></div></div>`;
    document.getElementById("recQ").addEventListener("input", drawList);
    const f = document.getElementById("recF"); if (f) f.addEventListener("change", drawList);
    drawList();
  }
  function drawList() {
    const q = (document.getElementById("recQ").value || "").toLowerCase(), fv = (document.getElementById("recF") || {}).value;
    const c = cfg.chips && cfg.chips[chip];
    let shown = rows.filter(r => (!q || JSON.stringify(r).toLowerCase().includes(q)) && (!fv || r[cfg.filterBy] === fv));
    if (cfg.chips) {
      document.getElementById("chips").innerHTML = cfg.chips.map((x, i) => `<button class="chip ${i === chip ? "on" : ""}" data-act="chip" data-i="${i}">${esc(x.label)} <i>${shown.filter(x.test).length}</i></button>`).join("");
      shown = shown.filter(c.test);
    }
    shown.sort((a, b) => (c && c.asc ? 1 : -1) * natCompare(a[cfg.sort], b[cfg.sort]));
    const lab = k => cfg.fields.find(f => f.key === k).label.replace(/\s*\(.*\)/, "");
    document.getElementById("recList").innerHTML = shown.length
      ? `<table class="tbl click"><thead><tr>${cfg.cols.map(x => `<th>${esc(lab(x))}</th>`).join("")}</tr></thead><tbody>${shown.map(r =>
          `<tr data-act="viewRec" data-id="${esc(r._id)}">${cfg.cols.map(x => `<td>${esc(r[x] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table>`
      : '<div class="empty-state" style="padding:1rem 0">Nothing here yet. Use “+ New” to add one.</div>';
  }

  /* ---------------------------------------------------------------- detail */
  async function view(id) {
    rows = (await load(key, true)).slice(); cur = rows.find(r => r._id === id); editing = null;
    if (!cur) return list();
    hash(id);
    const r = cur;
    acts = await prepActions(d.actions ? d.actions(r, rows) : []);
    const related = d.related ? await d.related(r) : "";
    const body = proseHtml(r, d.prose || []) + docsHtml(r, d.docs || []) + related;
    ctx.panel.innerHTML = `<div class="card hdr">${headerHtml({ back: title, publicHref: d.public && d.public(r), kind: `${d.kind}${d.num ? " · " + d.num(r) : ""}`, badge: d.badge ? d.badge(r) : r.status, title: d.title ? d.title(r) : r.title })}
        ${factsHtml(d.facts ? d.facts(r) : [])}${actionBarHtml(acts)}</div>
      ${body ? `<div class="card">${body}</div>` : ""}
      <div class="card foot"><span>${auditHtml(r)}</span><span class="grow"></span>
        <button class="btn btn-outline btn-sm" data-act="editRec">Edit</button><button class="btn btn-danger btn-sm" data-act="deleteRec">Delete</button></div>`;
  }

  /* ---------------------------------------------------------------- form */
  async function openForm(item, seed) {
    editing = { id: item ? item._id : null };
    const fields = cfg.fields.filter(f => !(f.newOnly && item));
    const env = await prepare(fields, rows);
    form = buildForm(fields, item, env, { lockKey: cfg.idField, seed });
    ctx.panel.innerHTML = `<div class="card"><div class="bar"><button class="btn btn-outline btn-sm" data-act="cancelRec">&larr; Back</button><h2>${item ? "Edit" : "New"} — ${esc(d.kind || title)}</h2></div>
      <div id="recForm" class="grid2">${form.html}</div>
      <div class="form-actions"><button class="btn btn-primary" data-act="saveRec">Save</button>
        <button class="btn btn-outline" data-act="cancelRec">Cancel</button></div></div>`;
    form.init(document.getElementById("recForm"));
  }

  async function saveRec(btn) {
    const { data, errs } = form.collect(document.getElementById("recForm"));
    if (errs.length) return ctx.flash(errs[0], "err");
    const who = ctx.acct.name, existing = editing.id;
    btn.disabled = true;
    try {
      const batch = writeBatch(db); let newId = existing;
      if (cfg.expand) {
        cfg.expand(data).forEach(x => { batch.set(existing ? doc(db, key, existing) : doc(collection(db, key)), { ...x, ...stamp(who) }); });
      } else {
        const id = existing || String(data[cfg.idField]).trim().replace(/\//g, "-"); newId = id;
        if (!existing && rows.some(r => r._id === id)) { btn.disabled = false; return ctx.flash(`A record with that ${cfg.idField} already exists. Edit it instead.`, "err"); }
        if (cfg.save) await cfg.save(batch, { ...data }, who); else batch.set(doc(db, key, id), { ...data, ...stamp(who) });
      }
      await batch.commit(); invalidate(key);
      if (cfg.expand && !existing) { await list(); ctx.flash(Number(data.repeat) > 0 ? `Created ${Number(data.repeat) + 1} events.` : "Event created."); }
      else { await view(newId); ctx.flash("Saved."); }
    } catch (e) { console.error(e); btn.disabled = false; ctx.flash("Couldn't save: " + (e.code === "permission-denied" ? "you don't have permission." : e.message), "err"); }
  }

  ctx.on({
    chip(b) { chip = +b.dataset.i; drawList(); },
    viewRec: b => view(b.dataset.id),
    newRec: () => openForm(null),
    editRec: () => openForm(cur),
    saveRec,
    cancelRec: () => cur ? view(cur._id) : list(),
    back: () => list(),
    async runAct(btn) {
      const p = pickAction(ctx, acts, btn); if (!p) return;
      const { a, val } = p; btn.disabled = true;
      try {
        if (a.go) return view(a.go);
        if (a.seed) return openForm(null, a.seed);
        const batch = writeBatch(db), who = ctx.acct.name;
        if (a.run) { const out = await a.run(cur, val); if (out && out.copy) batch.set(doc(collection(db, key)), { ...out.copy, ...stamp(who) }); }
        if (a.set) batch.update(doc(db, key, cur._id), { ...(typeof a.set === "function" ? a.set(val, cur) : a.set), ...stamp(who) });
        await batch.commit(); invalidate(key);
        if (a.run) { await list(); ctx.flash("Done — copy created for next week."); } else { await view(cur._id); ctx.flash(`${a.label} — done.`); }
      } catch (e) { console.error(e); btn.disabled = false; ctx.flash("Couldn't do that: " + (e.code === "permission-denied" ? "you don't have permission." : e.message), "err"); }
    },
    async deleteRec() {
      if (!confirm("Delete this record permanently?")) return;
      try { await deleteDoc(doc(db, key, cur._id)); invalidate(key); await list(); ctx.flash("Deleted."); }
      catch (e) { ctx.flash("Couldn't delete: " + e.message, "err"); }
    }
  });
  ctx.panel.addEventListener("click", e => { const g = e.target.closest("[data-go]"); if (g) { e.preventDefault(); const t = rows.find(r => r._id === g.dataset.go); if (t) view(t._id); } });

  const h = decodeURIComponent(location.hash.slice(1));
  await list();
  if (h && rows.some(r => r._id === h)) await view(h);
  else if (new URLSearchParams(location.search).has("new")) openForm(null);
}


/* ================================================================
   Bills and resolutions
   ================================================================ */
async function mountWorkflow(ctx, kind) {
  const res = kind === "resolution", coll = res ? "resolutions" : "bills", word = res ? "Resolution" : "Bill", plural = res ? "resolutions" : "bills";
  const STATUSES = res ? RES_STATUSES : BILL_STATUSES, FINAL = res ? "Adopted" : "Awaiting governor";
  const who = ctx.acct.name;
  let rows = [], cur = null, form = null, pa = null, env = { rosters: [], events: [], people: [] };

  const byNum = n => rows.find(r => String(r.number) === String(n));
  const title = r => `${word} No. ${r.number}`;

  const detailFields = () => [
    { key: "title", label: "Title", req: true, full: true },
    { key: "sponsors", label: "Sponsors", type: "people", full: true, placeholder: "Pick a legislator or type a name…" },
    { key: "committee", label: "Committee", type: "select", options: COMMITTEES, span: 4 },
    { key: "introducedDate", label: "Introduced", type: "date", default: "today", span: 2 },
    { key: "description", label: "Description", type: "textarea", rows: 3, full: true }
  ];
  const docFields = () => res ? [] : [
    { key: "amendsActs", label: "Amends these public acts", type: "refs", cast: "number", from: "publicActs", placeholder: "Search public acts…", option: a => ({ value: String(a.number), label: `Public Act ${a.number} of ${a.year} — ${a.title}` }), hint: "Filled in from the bill's amendments; linked automatically on the amended act’s page." },
    { key: "repealsActs", label: "Repeals these public acts", type: "refs", cast: "number", from: "publicActs", placeholder: "Search public acts…", option: a => ({ value: String(a.number), label: `Public Act ${a.number} of ${a.year} — ${a.title}` }) }
  ];
  const newFields = () => [{ key: "number", label: `${word} number`, type: "number", req: true, auto: "number", span: 2 }, ...detailFields(), ...docFields()];
  let fs = "", tab = "timeline", form2 = null;
  const hash = id => history.replaceState(null, "", location.pathname + location.search + (id ? "#" + encodeURIComponent(id) : ""));

  /* ---------------------------------------------------------------- list */
  async function list() {
    cur = null; pa = null; hash("");
    rows = (await load(coll, true)).slice().sort((a, b) => Number(b.number) - Number(a.number));
    ctx.panel.innerHTML = `<div class="card"><div class="bar"><h2>${word}s</h2><input id="q" placeholder="Search number, title, sponsor…">
      <select id="fc" class="bar-sel"><option value="">All committees</option>${COMMITTEES.map(s => `<option>${esc(s)}</option>`).join("")}</select>
      <button class="btn btn-gold btn-sm" data-act="newItem">+ New</button></div>
      <div class="chips" id="chips"></div><div id="rows"></div></div>`;
    ["q", "fc"].forEach(id => document.getElementById(id).addEventListener(id === "q" ? "input" : "change", draw));
    draw();
  }
  function draw() {
    const q = document.getElementById("q").value.toLowerCase(), c = document.getElementById("fc").value;
    const base = rows.filter(r => (!q || [r.number, r.title, r.sponsors].join(" ").toLowerCase().includes(q)) && (!c || r.committee === c));
    const shown = base.filter(r => !fs || r.status === fs);
    const count = s => base.filter(r => r.status === s).length;
    document.getElementById("chips").innerHTML = [["", "All", base.length], ...STATUSES.map(s => [s, s, count(s)]).filter(x => x[2] || x[0] === fs)]
      .map(([v, l, n]) => `<button class="chip ${fs === v ? "on" : ""}" data-act="chip" data-s="${esc(v)}">${esc(l)} <i>${n}</i></button>`).join("");
    document.getElementById("rows").innerHTML = shown.length ? `<table class="tbl click"><thead><tr><th style="width:70px">No.</th><th>Title</th><th>Status</th><th>Sponsors</th><th>Committee</th></tr></thead><tbody>${shown.map(r =>
      `<tr data-act="open" data-id="${esc(r._id)}"><td><b>${esc(r.number)}</b></td><td>${esc(r.title)}</td><td><span class="badge ${badgeClass(r.status)}">${esc(r.status)}</span></td><td class="dim">${esc(r.sponsors || "—")}</td><td class="dim">${esc((r.committee || "—").replace(/^(Special )?Committee on /, ""))}</td></tr>`).join("")}</tbody></table>`
      : `<div class="empty-state" style="padding:1rem 0">No ${plural} match. Proposals from legislators arrive through <b>Review proposals</b>.</div>`;
  }

  /* ---------------------------------------------------------------- detail */
  const stepper = r => {
    const steps = res ? ["Introduced", "In committee", "Floor vote", "Adopted"] : ["Introduced", "In committee", "Floor vote", "Awaiting governor", "Enacted"];
    const ended = ["Tabled", "Defeated", "Vetoed", "Repealed"].includes(r.status), idx = steps.indexOf(r.status), last = steps.length - 1;
    return `<ol class="stepper">${steps.map((st, i) => {
      const done = ended ? i === 0 : (idx === last || i < idx), now = !ended && i === idx && idx !== last;
      return `<li class="${done ? "done" : now ? "now" : ""}"><span class="dot">${done ? "&#10003;" : i + 1}</span><span class="lbl">${esc(st)}</span></li>`;
    }).join("")}${ended ? `<li class="end"><span class="dot">!</span><span class="lbl">${esc(r.status)}</span></li>` : ""}</ol>`;
  };

  async function open(id, keepTab) {
    rows = (await load(coll, true)).slice(); cur = rows.find(r => r._id === id); pa = null;
    if (!cur) return list();
    env = await loadEnv();
    if (!keepTab) tab = "timeline";
    hash(id);
    const r = cur, hist = asList(r.history);
    const fenv = await prepare([...detailFields(), ...docFields()], rows);
    form = buildForm(detailFields(), r, fenv); form2 = buildForm(docFields(), r, fenv);
    ctx.panel.innerHTML = `
      <div class="card hdr"><div class="bar"><button class="btn btn-outline btn-sm" data-act="back">&larr; All ${plural}</button>
        <span class="grow"></span><a class="dlink" href="${SITE}${plural}/#${esc(r.number)}" target="_blank" rel="noopener">View public page &nearr;</a></div>
        <div class="hline"><span class="hnum">${esc(title(r))}</span><span class="badge ${badgeClass(r.status)}">${esc(r.status)}</span></div>
        <h2 class="htitle">${esc(r.title)}</h2>
        <div class="dmeta">${[r.sponsors && esc(r.sponsors), r.committee && esc(r.committee), r.introducedDate && "Introduced " + esc(longDate(r.introducedDate))].filter(Boolean).join(" &nbsp;·&nbsp; ")}
          ${!res && r.paNumber ? ` &nbsp;·&nbsp; <a href="${SITE}public-acts/#${esc(r.paNumber)}">Public Act ${esc(r.paNumber)}</a>` : ""}</div>
        ${stepper(r)}
        <div id="steps">${stepsHtml(r)}</div></div>
      <div class="card"><div class="tabs">
          <button data-act="tab" data-t="timeline" class="${tab === "timeline" ? "on" : ""}">Timeline <i>${hist.length}</i></button>
          <button data-act="tab" data-t="details" class="${tab === "details" ? "on" : ""}">Details</button>
          <button data-act="tab" data-t="docs" class="${tab === "docs" ? "on" : ""}">Documents${res ? "" : " &amp; amendments"}</button></div>
        <div class="pane" data-p="timeline" ${tab === "timeline" ? "" : "hidden"}>
          <div class="tl-edit">${hist.length ? hist.map((h, i) => `<div class="tl-row"><span class="dot"></span><span class="tl-t">${esc(h)}</span><button class="rep-x" data-act="delHist" data-i="${i}" title="Remove">&times;</button></div>`).join("") : '<div class="empty-state" style="padding:.5rem 0">No history yet.</div>'}</div>
          <div class="inline-add"><input id="note" placeholder="Add a note (e.g. Amendment offered by Rep. Nowak)"><button class="btn btn-outline btn-sm" data-act="addNote">Add note</button></div>${votesHtml(r)}</div>
        <div class="pane" data-p="details" ${tab === "details" ? "" : "hidden"}><div id="detail" class="grid2">${form.html}</div></div>
        <div class="pane" data-p="docs" ${tab === "docs" ? "" : "hidden"}>${previews(r)}<div id="docs" class="grid2">${form2.html}</div></div>
        <div class="form-actions" id="saveBar" ${tab === "timeline" ? "hidden" : ""}><button class="btn btn-primary" data-act="saveDetail">Save changes</button>
          <button class="btn btn-danger" data-act="deleteItem" style="margin-left:auto">Delete ${word.toLowerCase()}</button></div></div>`;
    form.init(document.getElementById("detail")); form2.init(document.getElementById("docs"));
  }

  const previews = r => {
    const links = docVersionLinks(r.docLinks, "../..");
    const legacy = docEmbed("Introduced text (Drive)", r.driveUrl) + asList(r.substituteUrls).map((u, i) => docEmbed(`Substitute ${i + 1} (Drive)`, u)).join("") + docEmbed("Enrolled text (Drive)", r.enrolledUrl);
    const final = ["Enacted", "Adopted", "Defeated", "Vetoed", "Repealed"].includes(r.status);
    return `<div class="sec"><h3 class="sub">Documents</h3>
      ${links ? `<div class="docs-list" style="margin-bottom:.6rem">${links}</div>` : '<p class="lead" style="margin:0 0 .6rem">No document text is on file for this ' + word.toLowerCase() + '.</p>'}
      ${legacy ? `<details class="legacy"><summary>Older Google Drive links</summary>${legacy}</details>` : ""}
      ${!final && (r.docLinks || []).length ? `<a class="btn btn-outline btn-sm" href="${BASE}drafter/?substitute=${esc(r.number)}">Write a substitute</a> <a class="btn btn-outline btn-sm" href="${BASE}drafter/?amended=${esc(r.number)}">Write an amended version</a>` : ""}</div>`;
  };

  /* The "what happens next" bar: only the buttons that make sense for the current status. */
  function stepsHtml(r) {
    return panelHtml(r, env, { acct: ctx.acct, admin: ctx.isAdmin, coll }) || legacySteps(r);
  }
  function legacySteps(r) {
    const s = r.status, committee = r.committee;
    const cm = `<select id="refer" class="bar-sel">${COMMITTEES.map(c => `<option ${c === committee ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>`;
    const tableLink = !["Tabled", "Defeated", "Vetoed", "Enacted", "Adopted", "Repealed"].includes(s) ? `<span class="grow"></span><button class="linkbtn" data-act="table">Table it</button>` : "";
    let body;
    if (s === "Introduced") body = `<b class="nx">Next</b>${cm}<button class="btn btn-primary btn-sm" data-act="refer">Refer to committee</button>`;
    else if (s === "In committee") body = `<b class="nx">Next</b><button class="btn btn-primary btn-sm" data-act="report">Report out to the floor</button><span class="or">or re-refer</span>${cm}<button class="btn btn-outline btn-sm" data-act="refer">Re-refer</button>`;
    else if (s === "Floor vote") body = `<b class="nx">Floor vote</b><label class="tally">Yeas <input id="yeas" type="number" min="0"></label><label class="tally">Nays <input id="nays" type="number" min="0"></label>
        <button class="btn btn-primary btn-sm" data-act="pass">${res ? "Adopted" : "Passed"}</button><button class="btn btn-danger btn-sm" data-act="defeat">Defeated</button>`;
    else if (s === "Awaiting governor") body = `<b class="nx">Governor</b><button class="btn btn-primary btn-sm" data-act="startEnact">Signed — enact as Public Act</button><button class="btn btn-danger btn-sm" data-act="veto">Vetoed</button>`;
    else if (s === "Tabled") body = `<b class="nx">Tabled</b><button class="btn btn-primary btn-sm" data-act="untable">Take from the table</button>`;
    else body = `<span class="done-note">${s === "Enacted" ? `Enacted as <a href="${SITE}public-acts/#${esc(r.paNumber)}">Public Act ${esc(r.paNumber || "")}</a>.` : `${esc(s)}.`} Nothing further to do.</span>`;
    return `<div class="actionbar">${body}${tableLink}</div>`;
  }

  /* Apply a transition: status + automatic timeline line, then keep amendment links in step. */
  async function transition(status, text, extra = {}) {
    const r = { ...cur, status, ...extra };
    const history = [...asList(cur.history), dated(text)];
    const batch = writeBatch(db);
    batch.update(doc(db, coll, cur._id), { status, history, ...extra, ...stamp(who) });
    if (!res) await syncAmendments(batch, { ...r, history }, who);
    await batch.commit(); invalidate(coll);
    await open(cur._id, true);
  }
  const tally = () => { const y = document.getElementById("yeas")?.value, n = document.getElementById("nays")?.value; return y !== "" && y != null && n !== "" && n != null ? `, ${y} yeas, ${n} nays` : ""; };
  const guard = fn => async b => { b.disabled = true; try { await fn(b); } catch (e) { console.error(e); b.disabled = false; ctx.flash("Couldn't save: " + (e.code === "permission-denied" ? "you don't have permission." : e.message), "err"); } };

  /* ---------------------------------------------------------------- new */
  async function newItem() {
    const fields = newFields();
    const env = await prepare(fields, rows);
    form = buildForm(fields, null, env);
    cur = null;
    ctx.panel.innerHTML = `<div class="card"><div class="bar"><button class="btn btn-outline btn-sm" data-act="back">&larr; Back</button><h2>New ${word.toLowerCase()}</h2></div>
      <p class="lead">Legislators’ own proposals come through <b>Review proposals</b>. Use this to enter one directly.</p>
      <div id="detail" class="grid2">${form.html}</div><div class="form-actions"><button class="btn btn-primary" data-act="saveNew">Introduce</button><button class="btn btn-outline" data-act="back">Cancel</button></div></div>`;
    form.init(document.getElementById("detail"));
  }

  ctx.on({
    back: () => list(),
    chip(b) { fs = b.dataset.s; draw(); },
    tab(b) {
      tab = b.dataset.t;
      ctx.panel.querySelectorAll(".tabs button").forEach(x => x.classList.toggle("on", x === b));
      ctx.panel.querySelectorAll(".pane").forEach(p => { p.hidden = p.dataset.p !== tab; });
      document.getElementById("saveBar").hidden = tab === "timeline";
    },
    open: b => open(b.dataset.id),
    newItem,
    refer: guard(async () => { const c = document.getElementById("refer").value; await transition("In committee", `Referred to the ${c}`, { committee: c }); }),
    report: guard(() => transition("Floor vote", `Reported from the ${cur.committee || "committee"}`)),
    pass: guard(() => transition(FINAL, res ? `Adopted by the Legislature${tally()}` : `Passed by the Legislature${tally()}`)),
    defeat: guard(() => transition("Defeated", `Failed on the floor${tally()}`)),
    veto: guard(() => transition("Vetoed", "Vetoed by the Governor")),
    table: guard(() => transition("Tabled", "Tabled")),
    untable: guard(() => transition(cur.committee ? "In committee" : "Introduced", "Taken from the table")),

    startEnact: () => enactForm(),
    proc: async b => {
      b.disabled = true;
      try {
        const msg = await runProcess(b.dataset.k, cur, env, { coll, who, btn: b });
        if (msg === null) { b.disabled = false; return; }
        await open(cur._id, true); ctx.flash(msg);
      } catch (e) { console.error(e); b.disabled = false; ctx.flash(e.code === "permission-denied" ? "You don't have permission to do that." : e.message, "err"); }
    },
    saveNew: guard(async b => {
      const { data, errs } = form.collect(document.getElementById("detail"));
      if (errs.length) { b.disabled = false; return ctx.flash(errs[0], "err"); }
      if (byNum(data.number)) { b.disabled = false; return ctx.flash(`${word} No. ${data.number} already exists.`, "err"); }
      const history = [dated(`Introduced${data.sponsors ? " by " + data.sponsors : ""}`), ...(data.committee ? [dated(`Referred to the ${data.committee}`)] : [])];
      const rec = { ...data, status: data.committee ? "In committee" : "Introduced", substituteUrls: data.substituteUrls || [], enrolledUrl: data.enrolledUrl || "", history };
      const batch = writeBatch(db); batch.set(doc(db, coll, String(rec.number)), { ...rec, ...stamp(who) });
      if (!res) await syncAmendments(batch, rec, who);
      await batch.commit(); invalidate(coll); await list(); ctx.flash(`${title(rec)} introduced.`);
    }),
    saveDetail: guard(async b => {
      const c1 = form.collect(document.getElementById("detail")), c2 = form2.collect(document.getElementById("docs"));
      const errs = [...c1.errs, ...c2.errs], data = { ...c1.data, ...c2.data };
      if (errs.length) { b.disabled = false; return ctx.flash(errs[0], "err"); }
      const rec = { ...cur, ...data }, batch = writeBatch(db);
      batch.update(doc(db, coll, cur._id), { ...data, ...stamp(who) });
      if (!res) await syncAmendments(batch, rec, who);
      await batch.commit(); invalidate(coll); await open(cur._id, true); ctx.flash("Saved.");
    }),
    addNote: guard(async b => {
      const t = document.getElementById("note").value.trim(); if (!t) { b.disabled = false; return; }
      await updateDoc(doc(db, coll, cur._id), { history: [...asList(cur.history), dated(t)], ...stamp(who) }); invalidate(coll); await open(cur._id, true);
    }),
    delHist: guard(async b => {
      const h = asList(cur.history); h.splice(+b.dataset.i, 1);
      await updateDoc(doc(db, coll, cur._id), { history: h, ...stamp(who) }); invalidate(coll); await open(cur._id, true);
    }),
    deleteItem: guard(async b => {
      if (!confirm(`Delete ${title(cur)} permanently?`)) { b.disabled = false; return; }
      const batch = writeBatch(db); batch.delete(doc(db, coll, cur._id));
      if (!res) await syncAmendments(batch, { ...cur, status: "Defeated" }, who);   // clears its links on other bills
      await batch.commit(); invalidate(coll); await list(); ctx.flash("Deleted.");
    }),
    cancelEnact: () => open(cur._id, true),
    confirmEnact: guard(async b => {
      const { data, errs } = pa.collect(document.getElementById("enact"));
      if (errs.length) { b.disabled = false; return ctx.flash(errs[0], "err"); }
      const acts = await load("publicActs", true);
      if (acts.some(a => Number(a.number) === Number(data.number))) { b.disabled = false; return ctx.flash(`Public Act ${data.number} already exists.`, "err"); }
      const sd = longDate(data.signedDate || todayISO());
      const history = [...asList(cur.history), (cur.vetoOverridden ? `Enacted over the Governor's veto — ${sd}` : `Signed into law by Governor — ${sd}`), `Filed with Secretary of State — ${sd}`, `Assigned ${data.year} PA ${data.number}${cur.immediateEffect ? " with immediate effect" : ""} — ${sd}`];
      const batch = writeBatch(db), n = Number(data.number), eff = data.effectiveDate || data.signedDate || todayISO(), ref = `bill-${cur.number}`;
      let warn = "", docLinks = (cur.docLinks || []).slice(), amendsActs = asList(cur.amendsActs).map(Number);
      const srcId = document.getElementById("enactSrc")?.value;
      if (srcId) {
        const src = await getDoc(doc(db, "documents", srcId));
        if (src.exists()) {
          const sd = src.data(), base = { ref, kind: "bill", number: Number(cur.number), actNumber: n, year: data.year, title: sd.title || "", action: sd.action || "create", target: sd.target || "", purpose: sd.purpose || "", sponsors: cur.sponsors || sd.sponsors || "", committee: cur.committee || sd.committee || "", date: sd.date || cur.introducedDate || "", signedDate: data.signedDate || eff, filedDate: data.signedDate || eff, effectiveDate: eff };
          batch.set(doc(db, "documents", `${ref}-enrolled`), { ...base, type: "enrolled", label: "Enrolled", md: cleanMd(sd.md), createdBy: who, updatedAt: serverTimestamp() });
          batch.set(doc(db, "documents", `act-${n}`), { ...base, type: "act", label: "Public Act (current)", title: sd.title || data.title || cur.title, md: billToActMd(sd.md, { year: data.year, number: n, date: eff }), amendedBy: [], updatedThrough: eff, createdBy: who, updatedAt: serverTimestamp() });
          docLinks = [...docLinks.filter(l => !/-enrolled$/.test(l.id)), { label: "Enrolled act", id: `${ref}-enrolled` }, { label: "Public act (current)", id: `act-${n}` }];
          /* amendments this act makes to other public acts */
          const byAct = {};
          extractDirectives(sd.md).forEach(d => (byAct[d.act] ||= []).push(d));
          const missing = [];
          for (const [actNo, dirs] of Object.entries(byAct)) {
            const t = await getDoc(doc(db, "documents", `act-${actNo}`));
            if (!t.exists()) { missing.push(actNo); continue; }
            let md = t.data().md; const verbs = { amend: [], repeal: [], add: [] };
            for (const d of dirs) { const r = applyDirective(md, d, { year: data.year, number: n, date: eff }); if (r.ok) { md = r.md; verbs[d.op].push(d.sec); } }
            const summary = [verbs.amend.length && `amended section${verbs.amend.length > 1 ? "s" : ""} ${verbs.amend.join(", ")}`, verbs.add.length && `added section${verbs.add.length > 1 ? "s" : ""} ${verbs.add.join(", ")}`, verbs.repeal.length && `repealed section${verbs.repeal.length > 1 ? "s" : ""} ${verbs.repeal.join(", ")}`].filter(Boolean).join("; ");
            batch.update(doc(db, "documents", `act-${actNo}`), { md, amendedBy: [...(t.data().amendedBy || []), { act: n, year: data.year, bill: Number(cur.number), summary, date: eff }], updatedThrough: eff, updatedAt: serverTimestamp() });
            if (!amendsActs.includes(Number(actNo))) amendsActs.push(Number(actNo));
          }
          if (missing.length) warn = ` Public Act${missing.length > 1 ? "s" : ""} ${missing.join(", ")} ${missing.length > 1 ? "have" : "has"} no digital text, so ${missing.length > 1 ? "their" : "its"} amendments were not applied.`;
        }
      }
      await writePublicAct(batch, { ...data, billNumber: Number(cur.number), status: "In effect", text: "", driveUrl: "", docLinks: docLinks.filter(l => /-enrolled$|^act-/.test(l.id)) }, who);
      batch.update(doc(db, coll, cur._id), { status: "Enacted", paNumber: n, history, docLinks, amendsActs, ...stamp(who) });
      await syncAmendments(batch, { ...cur, status: "Enacted", paNumber: n, history, amendsActs }, who);
      await batch.commit(); invalidate(coll, "publicActs", "mclSections");
      await open(cur._id, true); ctx.flash(`Public Act ${data.number} created.${warn}`, warn ? "err" : "ok");
    })
  });

  async function enactForm() {
    const fields = COLLECTIONS.publicActs.fields.filter(f => ["number", "year", "title", "signedDate", "effectiveDate", "amends", "description"].includes(f.key));
    const env = await prepare(fields, await load("publicActs", true));
    pa = buildForm(fields, null, env, { seed: { title: cur.title || "", description: cur.description || "", effectiveDate: cur.immediateEffect ? todayISO() : addDays(todayISO(), 14) } });
    const srcOpts = (cur.docLinks || []).filter(l => /^(bill|res)-\d+(-[sa]\d+)?$/.test(l.id));
    const mayCertify = SPEAKER_ROLES.includes(ctx.acct.role);
    document.getElementById("steps").innerHTML = `<div class="enact"><h3>Certify the signed bill</h3>
      <p class="lead">The Speaker certifies the bill once the Governor signs it. The Public Act number continues from the last one used, and the year is the current year. ${cur.immediateEffect ? "It takes immediate effect." : "It takes effect 14 days after enactment unless you change the date."} This also creates the enrolled act and the current public act text${(cur.docLinks || []).length ? ", and applies any amendments the bill makes to other acts" : ""}.</p>
      ${srcOpts.length ? `<div class="field"><label for="enactSrc">Text that passed</label><select id="enactSrc">${srcOpts.map((o, i) => `<option value="${esc(o.id)}" ${(cur.passedVersion ? o.id === cur.passedVersion : i === srcOpts.length - 1) ? "selected" : ""}>${esc(o.label)}</option>`).join("")}</select></div>` : '<div class="msg info">This bill has no digital text, so only the public act record is created.</div>'}
      <div id="enact" class="grid2">${pa.html}</div>
      ${mayCertify ? "" : '<div class="msg info">Only the Speaker (or the Speaker Pro Tempore) can certify a signed bill.</div>'}
      <div class="form-actions">${mayCertify ? '<button class="btn btn-primary" data-act="confirmEnact">Certify, file with the Secretary of State &amp; assign the Public Act</button>' : ""}<button class="btn btn-outline" data-act="cancelEnact">Cancel</button></div></div>`;
    pa.init(document.getElementById("enact"));
  }
  if (ctx.isAdmin) { try { await autoReferDue(ctx); await reslot(who); } catch (e) { console.error(e); } }
  env = await loadEnv();
  const h0 = decodeURIComponent(location.hash.slice(1));
  await list();
  if (h0 && rows.some(r => r._id === h0)) await open(h0);
  else if (new URLSearchParams(location.search).has("new")) newItem();
}


/* ================================================================
   Michigan Compiled Laws
   ================================================================ */
const chFields = K => [
  { key: "cite", label: K ? "Article numeral (e.g. IV)" : "Chapter number", req: true },
  { key: "title", label: "Title", req: true, full: true }
];

export const mountConstitution = ctx => mountMcl(ctx, "constitution");
export async function mountMcl(ctx, mode = "mcl") {
  const K = mode === "constitution", W = K ? "Article" : "Chapter", who = ctx.acct.name;
  let chapters = [], sections = [], chapter = "", form = null, editing = null, q = "", acts = [];
  const hash = id => history.replaceState(null, "", location.pathname + location.search + (id ? "#" + encodeURIComponent(id) : ""));

  const secNum = c => String(c).split(".").slice(1).join(".");
  const nextSec = ch => {
    const n = sections.filter(s => s.chapter === ch).map(s => parseInt(secNum(s.cite), 10)).filter(Number.isFinite);
    return n.length ? String(Math.max(...n) + 1) : "1";
  };
  const chOf = c => chapters.find(x => x.cite === c);
  const chLabel = c => { const x = chOf(c); return x ? `${x.kind === "constitution" ? "Article " + (x.article || x.cite) : "Chapter " + x.cite} — ${x.title}` : `${W} ${c}`; };
  const secLabel = s => K ? `Art. ${(chOf(s.chapter) || {}).article || s.chapter}, § ${secNum(s.cite)}` : `MCL ${s.cite}`;

  async function reload() {
    chapters = (await load("mclChapters", true)).filter(c => (c.kind === "constitution") === K).sort((a, b) => natCompare(a.cite, b.cite));
    const ids = new Set(chapters.map(c => c.cite));
    sections = (await load("mclSections", true)).map(s => ({ ...s, chapter: String(s.chapter || String(s.cite).split(".")[0]) })).filter(s => ids.has(s.chapter)).sort((a, b) => natCompare(a.cite, b.cite));
  }

  /* ---------------------------------------------------------------- browse */
  function browse() {
    editing = null; hash(chapter);
    const ch = chapter && chOf(chapter);
    ctx.panel.innerHTML = `<div class="card"><div class="bar"><h2>${K ? "Constitution of Michigan" : "Michigan Compiled Laws"}</h2>
        <input id="q" placeholder="Search ${K ? "articles" : "chapters"} and sections…" value="${esc(q)}">
        <button class="btn btn-outline btn-sm" data-act="newChapter">+ ${W}</button>
        <button class="btn btn-gold btn-sm" data-act="newSection">+ Section</button></div>
      <div class="crumbs"><a data-act="goAll">All ${K ? "articles" : "chapters"}</a>${ch ? ` &rsaquo; <b>${esc(chLabel(chapter))}</b> <a data-act="editChapter" class="small">Edit ${W.toLowerCase()}</a>` : ""}</div>
      <div id="list"></div></div>`;
    document.getElementById("q").addEventListener("input", e => { q = e.target.value; drawList(); });
    drawList();
  }
  function drawList() {
    const el = document.getElementById("list"), ql = q.trim().toLowerCase();
    if (ql) {
      const cm = chapters.filter(c => (c.cite + " " + c.title).toLowerCase().includes(ql));
      const sm = sections.filter(s => (s.cite + " " + s.title + " " + (s.text || "")).toLowerCase().includes(ql)).slice(0, 100);
      el.innerHTML = (cm.length ? `<div class="section-head">Chapters</div>${chTable(cm)}` : "") + (sm.length ? `<div class="section-head">Sections</div>${secTable(sm)}` : "") || '<div class="empty-state" style="padding:1rem 0">Nothing matched.</div>';
    } else if (chapter) {
      const sm = sections.filter(s => s.chapter === chapter);
      el.innerHTML = sm.length ? secTable(sm) : '<div class="empty-state" style="padding:1rem 0">No sections here yet. Use “+ Section”.</div>';
    } else {
      el.innerHTML = chapters.length ? chTable(chapters) : `<div class="empty-state" style="padding:1rem 0">No ${K ? "articles" : "chapters"} yet. Use “+ ${W}”.</div>`;
    }
  }
  const chTable = list => `<table class="tbl click"><thead><tr><th>${W}</th><th>Title</th><th>Sections</th></tr></thead><tbody>${list.map(c =>
    `<tr data-act="openChapter" data-c="${esc(c.cite)}"><td>${esc(c.kind === "constitution" ? "Art. " + (c.article || c.cite) : c.cite)}</td><td>${esc(c.title)}</td><td>${sections.filter(s => s.chapter === c.cite).length}</td></tr>`).join("")}</tbody></table>`;
  const secTable = list => `<table class="tbl click"><thead><tr><th>Section</th><th>Title</th></tr></thead><tbody>${list.map(s =>
    `<tr data-act="editSection" data-id="${esc(s._id)}"><td class="mono">${esc(K ? secLabel(s) : s.cite)}</td><td>${esc(s.title)}</td></tr>`).join("")}</tbody></table>`;

  /* ---------------------------------------------------------------- chapter form */
  async function chapterForm(item) {
    editing = { type: "chapter", id: item ? item._id : null };
    const CHF = chFields(K); form = buildForm(CHF, item, await prepare(CHF), { lockKey: "cite" });
    const n = item ? sections.filter(s => s.chapter === item.cite).length : 0;
    ctx.panel.innerHTML = `<div class="card"><div class="bar"><button class="btn btn-outline btn-sm" data-act="back">&larr; Back</button><h2>${item ? "Edit" : "New"} ${W.toLowerCase()}</h2></div>
      <div id="f" class="grid2">${form.html}</div>
      <div class="form-actions"><button class="btn btn-primary" data-act="saveChapter">Save</button>
        ${item ? `<button class="btn btn-danger" data-act="deleteChapter" style="margin-left:auto" ${n ? "disabled title='Remove its sections first'" : ""}>Delete ${W.toLowerCase()}</button>` : ""}</div></div>`;
    form.init(document.getElementById("f"));
  }

  /* ---------------------------------------------------------------- section form */
  async function sectionForm(item) {
    editing = { type: "section", id: item ? item._id : null, item };
    const fields = [
      ...(item ? [] : [
        { key: "chapter", label: W, type: "refs", single: true, from: "mclChapters", req: true, option: c => (c.kind === "constitution") === K ? { value: c.cite, label: chLabel(c.cite) } : null, full: true, placeholder: `Pick ${K ? "an article" : "a chapter"}…` },
        { key: "num", label: "Section number", req: true, default: () => nextSec(chapter), hint: "Filled in with the next free number." }
      ]),
      { key: "title", label: "Title", req: true, full: !!item },
      { key: "text", label: "Text (indent subsections with (a), (i), 1) …)", type: "textarea", rows: 14, full: true },
      { key: "history", label: "History", type: "textarea", rows: 2, full: true, hint: "Added to automatically when you record an amendment below." },
      { key: "notes", label: "Notes (one per line; shown on the public Notes tab)", type: "textarea", rows: 3, full: true }
    ];
    form = buildForm(fields, item || null, await prepare(fields), { seed: { chapter } });
    ctx.panel.innerHTML = `<div class="card"><div class="bar"><button class="btn btn-outline btn-sm" data-act="${item ? "cancelEdit" : "back"}">&larr; Back</button><h2>${item ? "Edit " + esc(secLabel(item)) : "New section"}</h2></div>
      <div id="f" class="grid2">${form.html}</div>
      <div class="form-actions"><button class="btn btn-primary" data-act="saveSection">Save</button><button class="btn btn-outline" data-act="${item ? "cancelEdit" : "back"}">Cancel</button></div></div>`;
    form.init(document.getElementById("f"));
  }

  /* ---------------------------------------------------------------- section view */
  async function sectionView(item) {
    editing = { type: "section", id: item._id, item }; chapter = item.chapter; hash(item.cite);
    const allActs = await load("publicActs", true);
    const by = allActs.filter(a => asList(a.amends).includes(item.cite)).sort((a, b) => b.number - a.number);
    acts = await prepActions([
      { label: "Edit", kind: "primary", edit: true },
      ...(K ? [] : [{ label: "Record amendment", amend: true, input: { type: "select", from: "publicActs", label: "by public act…", required: true, option: a => asList(a.amends).includes(item.cite) ? null : { value: a._id, label: `${a.year} PA ${a.number} — ${a.title}` } } }]),
      { label: "Delete", kind: "danger", del: true, confirm: `Delete ${secLabel(item)} permanently?` }
    ]);
    ctx.panel.innerHTML = `<div class="card hdr">${headerHtml({ back: chLabel(item.chapter), publicHref: `${K ? "constitution" : "mcl"}/#${item.cite}`, kind: secLabel(item), title: item.title, sub: esc(chLabel(item.chapter)) })}${actionBarHtml(acts)}</div>
      <div class="card"><div class="sec"><h3 class="sub">Text</h3><div class="prose-box pre law">${item.text ? esc(item.text) : "<i>No text yet.</i>"}</div></div>
        ${item.history ? `<div class="sec"><h3 class="sub">History</h3><div class="prose-box">${esc(item.history)}</div></div>` : ""}
        ${K ? "" : `<div class="sec"><h3 class="sub">Amended by</h3>${by.length ? `<ul class="plain">${by.map(a => `<li><a href="${SITE}public-acts/#${esc(a.number)}">${esc(a.year)} PA ${esc(a.number)}</a> — ${esc(a.title)}</li>`).join("")}</ul>` : '<p class="lead" style="margin:0">No public acts amend this section yet.</p>'}</div>`}</div>
      <div class="card foot">${auditHtml(item)}</div>`;
  }

  const guard = fn => async b => { if (b) b.disabled = true; try { await fn(b); } catch (e) { console.error(e); if (b) b.disabled = false; ctx.flash("Couldn't save: " + (e.code === "permission-denied" ? "you don't have permission." : e.message), "err"); } };

  ctx.on({
    goAll() { chapter = ""; q = ""; browse(); },
    back() { browse(); },
    openChapter(b) { chapter = b.dataset.c; q = ""; browse(); },
    newChapter: () => chapterForm(null),
    editChapter: () => chapterForm(chOf(chapter)),
    newSection: () => sectionForm(null),
    editSection(b) { return sectionView(sections.find(s => s._id === b.dataset.id)); },
    cancelEdit() { return sectionView(editing.item); },

    saveChapter: guard(async b => {
      const { data, errs } = form.collect(document.getElementById("f"));
      if (errs.length) { b.disabled = false; return ctx.flash(errs[0], "err"); }
      const id = editing.id || String(data.cite).trim().replace(/\//g, "-");
      if (!editing.id && chOf(data.cite)) { b.disabled = false; return ctx.flash(`That ${W.toLowerCase()} already exists.`, "err"); }
      const rec = { cite: data.cite, title: data.title, kind: K ? "constitution" : "chapter", ...(K ? { article: String(data.cite) } : {}) };
      const batch = writeBatch(db); batch.set(doc(db, "mclChapters", id), { ...rec, ...stamp(who) }); await batch.commit();
      invalidate("mclChapters"); await reload(); chapter = data.cite; browse(); ctx.flash(`${W} saved.`);
    }),
    deleteChapter: guard(async () => {
      if (!confirm(`Delete this ${W.toLowerCase()}?`)) return;
      await deleteDoc(doc(db, "mclChapters", editing.id)); invalidate("mclChapters"); await reload(); chapter = ""; browse(); ctx.flash(`${W} deleted.`);
    }),
    saveSection: guard(async b => {
      const { data, errs } = form.collect(document.getElementById("f"));
      if (errs.length) { b.disabled = false; return ctx.flash(errs[0], "err"); }
      const cite = editing.item ? editing.item.cite : `${data.chapter}.${String(data.num).trim()}`;
      if (!editing.item && sections.some(s => s.cite === cite)) { b.disabled = false; return ctx.flash(`${K ? "That section" : "MCL " + cite} already exists.`, "err"); }
      const rec = { cite, chapter: editing.item ? editing.item.chapter : String(data.chapter), title: data.title, text: data.text, history: data.history, notes: data.notes || "" };
      const batch = writeBatch(db); batch.set(doc(db, "mclSections", cite.replace(/\//g, "-")), { ...rec, ...stamp(who) }); await batch.commit();
      invalidate("mclSections"); await reload(); await sectionView(sections.find(x => x.cite === cite)); ctx.flash("Section saved.");
    }),
    runAct: guard(async btn => {
      const p = pickAction(ctx, acts, btn); if (!p) { btn.disabled = false; return; }
      const { a, val } = p, s = editing.item;
      if (a.edit) return sectionForm(s);
      if (a.del) { await deleteDoc(doc(db, "mclSections", s._id)); invalidate("mclSections"); await reload(); browse(); return ctx.flash("Section deleted."); }
      if (a.amend) {
        const act = (await load("publicActs")).find(x => x._id === val), cite = `${act.year} PA ${act.number}`;
        const batch = writeBatch(db);
        batch.update(doc(db, "mclSections", s._id), { history: appendHistory(s.history, `${cite}${act.effectiveDate ? ", Eff. " + longDate(act.effectiveDate) : ""}.`), ...stamp(who) });
        batch.update(doc(db, "publicActs", act._id), { amends: [...asList(act.amends), s.cite], ...stamp(who) });
        await batch.commit(); invalidate("mclSections", "publicActs"); await reload();
        await sectionView(sections.find(x => x._id === s._id)); ctx.flash(`Recorded ${cite}.`);
      }
    })
  });

  await reload();
  const h = decodeURIComponent(location.hash.slice(1)), hs = sections.find(x => x.cite === h);
  if (hs) await sectionView(hs); else { if (h && chOf(h)) chapter = h; browse(); }
}


export const bills = ctx => mountWorkflow(ctx, "bill");
export const resolutions = ctx => mountWorkflow(ctx, "resolution");


/* ================================================================
   MCL placement: once a bill has passed, place its sections in the Michigan Compiled Laws
   ================================================================ */

const plain = b => runsText(cleanRuns(b.runs)).trim();
const ENACT = /^Enacting\s+sec\./i, SECP = /^\s*Sec\.\s*\d+[A-Za-z]*\.\s*/;
const titleOf = t => { const s = t.replace(SECP, "").split(/(?<=[.;:])\s/)[0].replace(/[.:;]+$/, ""); return s.length > 70 ? s.slice(0, 67) + "..." : s; };

function parse(md) {
  const out = []; let cur = null, scope = null;
  for (const b of blocks(md)) {
    if (b.k === "dir") { if (cur && out[out.length - 1] === cur) out.pop(); cur = null; scope = { kind: b.op, act: b.act, sec: b.sec, lines: [] }; out.push(scope); continue; }
    if (b.k === "blank" || b.k === "chapter") { scope = null; cur = null; continue; }
    if (b.k !== "p") continue;
    const t = plain(b); if (!t) continue;
    if (scope) { scope.lines.push(t.replace(SECP, "")); continue; }
    if (ENACT.test(t)) { cur = null; continue; }
    if (b.sec) { cur = { kind: "new", sec: b.sec, lines: [t.replace(SECP, "")] }; out.push(cur); }
    else if (cur) cur.lines.push(t);
  }
  return out;
}

export async function mountCodify(ctx) {
  const me = ctx.acct.name;
  let bills = [], chapters = [], sections = [], acts = [], cur = null, rows = [], pickers = [], filter = 0;
  const secChapter = s => String(s.chapter || String(s.cite).split(".")[0]);
  const reload = async () => {
    [bills, chapters, sections, acts] = await Promise.all([load("bills", true), load("mclChapters", true), load("mclSections", true), load("publicActs", true)]);
    chapters = chapters.slice().sort((a, b) => natCompare(a.cite, b.cite));
  };
  const chLabel = c => `${c.kind === "constitution" ? "Art. " + (c.article || c.cite) : "Chapter " + c.cite} — ${c.title}`;
  const passed = () => bills.filter(b => ["Awaiting governor", "Enacted"].includes(b.status)).sort((a, b) => b.number - a.number);

  function list() {
    cur = null; history.replaceState(null, "", location.pathname);
    const all = passed(), shown = all.filter(b => filter === 1 || !b.codified);
    ctx.panel.innerHTML = `<div class="card"><h2>MCL placement</h2><p class="lead">When a bill passes, its sections show up here so they can be placed in the Michigan Compiled Laws. Choose the chapter and the section number fills in; you can change it.</p>
      <div class="chips seg">${["Not yet placed", "All passed bills"].map((l, i) => `<button class="chip ${filter === i ? "on" : ""}" data-act="filter" data-i="${i}">${l}</button>`).join("")}</div>
      ${shown.length ? `<table class="tbl click"><thead><tr><th style="width:70px">No.</th><th>Title</th><th>Status</th><th>MCL</th></tr></thead><tbody>${shown.map(b => `<tr data-act="open" data-id="${esc(b._id)}"><td><b>${esc(b.number)}</b></td><td>${esc(b.title)}</td><td>${b.status === "Enacted" ? `<span class="badge b-green">Enacted · PA ${esc(b.paNumber || "")}</span>` : '<span class="badge b-amber">Awaiting governor</span>'}</td><td>${b.codified ? '<span class="badge b-green">Placed</span>' : '<span class="badge b-gray">Not yet</span>'}</td></tr>`).join("")}</tbody></table>` : '<div class="empty-state">No passed bills are waiting for placement.</div>'}</div>`;
  }

  const nextNum = (ch, used) => {
    const n = [...sections.filter(s => secChapter(s) === ch).map(s => String(s.cite).split(".").slice(1).join(".")), ...used].map(x => parseInt(x, 10)).filter(Number.isFinite);
    return String(n.length ? Math.max(...n) + 1 : 1);
  };
  const usedIn = (ch, except) => rows.map((r, i) => r.place && i !== except && document.getElementById(`ch${i}`).value === ch ? document.getElementById(`num${i}`).value : null).filter(Boolean);
  function renumber(from) {
    let last = "";
    rows.forEach((r, i) => {
      if (!r.place) return;
      const sel = document.getElementById(`ch${i}`), num = document.getElementById(`num${i}`);
      if (i > from && !sel.dataset.touched && last) sel.value = last;
      if (sel.value) last = sel.value;
      if (i >= from && sel.value && !num.dataset.touched) num.value = nextNum(sel.value, usedIn(sel.value, i));
    });
  }

  async function open(bill, srcId) {
    cur = bill; history.replaceState(null, "", location.pathname + "#" + encodeURIComponent(bill._id));
    const vers = (bill.docLinks || []).filter(l => /^bill-\d+(-[sa]\d+)?$/.test(l.id));
    const id = srcId || bill.passedVersion || (vers.length ? vers[vers.length - 1].id : "");
    let md = "", srcDoc = null;
    if (id) { const s = await getDoc(doc(db, "documents", id)); if (s.exists()) { srcDoc = s.data(); md = srcDoc.md || ""; } }
    rows = parse(md); pickers = [];
    const act = bill.paNumber ? acts.find(a => Number(a.number) === Number(bill.paNumber)) : null, enacted = bill.status === "Enacted" && act;
    const guess = {}; String(srcDoc && srcDoc.purpose || "").replace(/section\s+(\S+?)\s+being\s+MCL\s+([\d.]+\w*)/gi, (_, s, c) => { guess[s] = c.replace(/\.$/, ""); });
    const chOpts = `<option value="">Choose a chapter…</option>${chapters.map(c => `<option value="${esc(c.cite)}">${esc(chLabel(c))}</option>`).join("")}`;
    ctx.panel.innerHTML = `<div class="card hdr"><div class="bar"><button class="btn btn-outline btn-sm" data-act="back">&larr; All passed bills</button></div>
        <div class="hline"><span class="hnum">Bill No. ${esc(bill.number)}</span>${enacted ? `<span class="badge b-green">${esc(act.year)} PA ${esc(act.number)}</span>` : '<span class="badge b-amber">Awaiting governor</span>'}</div>
        <h2 class="htitle">${esc(bill.title)}</h2>
        ${vers.length > 1 ? `<div class="field" style="max-width:320px;margin-top:.8rem"><label>Text that passed</label><select id="src">${vers.map(v => `<option value="${esc(v.id)}" ${v.id === id ? "selected" : ""}>${esc(v.label)}</option>`).join("")}</select></div>` : ""}
        ${enacted ? "" : '<div class="msg info" style="margin:1rem 0 0">This bill has passed but is not a Public Act yet. You can prepare the placement now; saving unlocks after the Governor signs and the Speaker certifies it.</div>'}</div>
      <div class="card"><h2>Sections</h2>${rows.length ? "" : '<div class="empty-state">This bill has no digital text with numbered sections, so there is nothing to place.</div>'}
        ${rows.map((r, i) => {
          r.place = r.kind === "new" || r.kind === "add";
          const head = r.kind === "new" ? `Sec. ${esc(r.sec)} <small>new section</small>` : r.kind === "add" ? `Adds section ${esc(r.sec)} to Public Act ${esc(r.act)}` : r.kind === "amend" ? `Amends section ${esc(r.sec)} of Public Act ${esc(r.act)}` : `Repeals section ${esc(r.sec)} of Public Act ${esc(r.act)}`;
          const text = r.lines.join("\n");
          return `<div class="prop cod-row"><div class="prop-top"><b>${head}</b></div>
            ${r.place ? `<div class="grid2"><div class="field" style="grid-column:span 4"><label>Chapter *</label><select id="ch${i}" data-i="${i}">${chOpts}</select></div><div class="field" style="grid-column:span 2"><label>Section number *</label><input id="num${i}" data-i="${i}" placeholder="auto"></div>
              <div class="field" style="grid-column:span 6"><label>Section title *</label><input id="tt${i}" value="${esc(titleOf(text))}"></div></div>`
            : `<div class="field"><label>MCL section *</label><div id="ms${i}"></div>${guess[r.sec] ? `<div class="hint">Matched from the bill: MCL ${esc(guess[r.sec])}</div>` : ""}</div>`}
            ${r.kind === "repeal" ? '<div class="proc-note">The section will be marked as repealed.</div>' : `<div class="field"><label>Text</label><textarea id="tx${i}" rows="${Math.min(10, Math.max(3, r.lines.length + 1))}">${esc(text)}</textarea></div>`}</div>`;
        }).join("")}
        ${rows.length ? `<div class="form-actions"><button class="btn btn-primary" data-act="save" ${enacted ? "" : "disabled"}>Place in the Michigan Compiled Laws</button></div>` : ""}</div>`;
    rows.forEach((r, i) => {
      if (r.place) return;
      pickers[i] = chipPicker(document.getElementById(`ms${i}`), { options: sections.map(s => ({ value: s._id, label: `MCL ${s.cite} — ${s.title}` })), single: true, placeholder: "Search sections…",
        values: (() => { const c = guess[r.sec], f = c && sections.find(s => s.cite === c); return f ? f._id : ""; })() });
    });
    if (rows.some(r => r.place) && !chapters.length) ctx.flash("There are no MCL chapters yet. Add one on the Michigan Compiled Laws page first.", "err");
  }

  async function save(btn) {
    const bill = cur, act = acts.find(a => Number(a.number) === Number(bill.paNumber)), eff = act.effectiveDate || act.signedDate || todayISO();
    const hist = (pre) => `${pre} ${act.year} PA ${act.number}, Eff. ${longDate(eff)}.`;
    const batch = writeBatch(db), cites = [], taken = new Set(sections.map(s => s.cite));
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i], tx = document.getElementById(`tx${i}`);
      if (r.place) {
        const ch = document.getElementById(`ch${i}`).value, num = document.getElementById(`num${i}`).value.trim(), title = document.getElementById(`tt${i}`).value.trim();
        if (!ch || !num || !title) throw new Error(`Section ${r.sec}: choose a chapter and fill in the number and title.`);
        const cite = `${ch}.${num}`; if (taken.has(cite)) throw new Error(`MCL ${cite} already exists. Change the section number.`);
        taken.add(cite);
        batch.set(doc(db, "mclSections", cite.replace(/\//g, "-")), { cite, chapter: ch, title, text: tx.value.trim(), history: `${act.year} PA ${act.number}, Eff. ${longDate(eff)}.`, ...stamp(me) });
      } else {
        const sid = pickers[i].get(), s = sections.find(x => x._id === sid);
        if (!s) throw new Error(`Section ${r.sec} of Public Act ${r.act}: pick the MCL section it changes.`);
        cites.push(s.cite);
        batch.update(doc(db, "mclSections", s._id), r.kind === "repeal" ? { text: "Repealed.", history: appendHistory(s.history, hist("Rep.")), ...stamp(me) } : { text: tx.value.trim(), history: appendHistory(s.history, hist("Am.")), ...stamp(me) });
      }
    }
    if (cites.length) batch.update(doc(db, "publicActs", act._id), { amends: [...new Set([...asList(act.amends), ...cites])], ...stamp(me) });
    batch.update(doc(db, "bills", bill._id), { codified: true, history: [...asList(bill.history), dated("Placed in the Michigan Compiled Laws")], ...stamp(me) });
    await batch.commit(); invalidate("mclSections", "publicActs", "bills");
  }

  ctx.on({
    filter(b) { filter = +b.dataset.i; list(); },
    open: b => open(bills.find(x => x._id === b.dataset.id)),
    back: () => list(),
    async save(b) {
      b.disabled = true;
      try { await save(b); await reload(); list(); ctx.flash("Placed in the Michigan Compiled Laws."); }
      catch (e) { console.error(e); b.disabled = false; ctx.flash(e.code === "permission-denied" ? "You don't have permission." : e.message, "err"); }
    }
  });
  ctx.panel.addEventListener("change", e => {
    const t = e.target;
    if (t.id === "src") return open(cur, t.value);
    if (/^ch\d+$/.test(t.id)) { t.dataset.touched = "1"; renumber(+t.dataset.i); }
    else if (/^num\d+$/.test(t.id)) t.dataset.touched = "1";
  });

  await reload();
  const h = decodeURIComponent(location.hash.slice(1)), b0 = h && bills.find(x => x._id === h);
  if (b0 && ["Awaiting governor", "Enacted"].includes(b0.status)) await open(b0); else list();
}

/* ================================================================
   Audit log: every change, sign-in, sign-out, page visit and blocked attempt, newest first
   ================================================================ */
const AU_CSS = `
.au-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;margin-bottom:18px}
.au-stat{background:#fff;border:1px solid var(--rule);border-top:3px solid var(--gold2);border-radius:14px;padding:14px 18px}.au-stat b{display:block;font:600 28px/1 "Source Serif 4",serif;color:var(--navy)}.au-stat span{font-size:12.5px;color:var(--mut)}
.au-tools{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:14px}
.au-tools input,.au-tools select{font:inherit;font-size:13.5px;padding:8px 12px;border:1px solid #b4bfd0;border-radius:99px;background:#fff;color:var(--ink)}
.au-tools input[type=search]{flex:1;min-width:220px}
.au-tools label{font-size:12.5px;color:var(--mut);display:flex;gap:6px;align-items:center}
.au-t{width:100%;border-collapse:collapse;font-size:13.5px}
.au-t th{font:700 10.5px "Public Sans",sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--mut);text-align:left;padding:8px 10px;border-bottom:2px solid #dde3ec;position:sticky;top:0;background:#fff}
.au-t td{padding:9px 10px;border-bottom:1px solid #edf0f5;vertical-align:top}
.au-t tr.r{cursor:pointer}.au-t tr.r:hover td{background:#f6f8fc}
.au-t .tm{white-space:nowrap;color:var(--ink)}.au-t .tm small{display:block;color:var(--mut)}
.au-t .who small{display:block;color:var(--mut)}
.au-d td{background:#f7f9fc;padding:14px 18px 16px}
.au-d table{width:100%;border-collapse:collapse;font-size:13px;margin-bottom:10px}.au-d th{font:700 10px "Public Sans",sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--mut);text-align:left;padding:4px 8px}
.au-d td.f{font-weight:700;color:var(--navy);width:150px}.au-d td.o{background:#fdf0f0;color:#8c2222;white-space:pre-wrap;word-break:break-word}.au-d td.n{background:#eaf6ef;color:#17583a;white-space:pre-wrap;word-break:break-word}
.au-d td{padding:6px 8px;border-bottom:1px solid #e3e8f0;background:transparent}
.au-meta{font-size:12px;color:var(--mut);display:flex;gap:16px;flex-wrap:wrap}
`;
export async function mountAudit(ctx) {
  if (!document.getElementById("au-css")) { const s = document.createElement("style"); s.id = "au-css"; s.textContent = AU_CSS; document.head.appendChild(s); }
  const PAGE = 500;
  let rows = [], last = null, done = false, shown = 100, open = new Set();
  const F = { q: "", who: "", action: "", coll: "", from: "", to: "", views: true };
  const AB = { create: "b-green", update: "b-navy", delete: "b-red", denied: "b-red", view: "b-gray", "sign-in": "b-gold", "sign-out": "b-gold" };
  const link = r => { const m = { bills: "bills", resolutions: "resolutions", publicActs: "public-acts", journals: "journals" }[r.coll]; return m && r.action !== "delete" ? `<a class="dlink" href="${SITE}${m}/#${esc(r.docId)}" target="_blank" rel="noopener">${esc(r.coll)}/${esc(r.docId)}</a>` : r.coll ? `<span class="mono">${esc(r.coll)}/${esc(r.docId)}</span>` : ""; };
  const when = d => d ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";
  const clock = d => d ? d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", second: "2-digit" }) : "";

  async function more() {
    const snap = await getDocs(last ? query(collection(db, AUDIT), orderBy("at", "desc"), startAfter(last), limit(PAGE)) : query(collection(db, AUDIT), orderBy("at", "desc"), limit(PAGE)));
    snap.docs.forEach(d => rows.push({ _id: d.id, ...d.data(), _at: tsDate(d.data().at) || (d.data().at ? new Date(d.data().at) : new Date()) }));
    last = snap.docs[snap.docs.length - 1] || last; if (snap.docs.length < PAGE) done = true;
  }
  const view = () => {
    const q = F.q.toLowerCase().trim(), from = F.from ? new Date(F.from + "T00:00:00") : null, to = F.to ? new Date(F.to + "T23:59:59") : null;
    return rows.filter(r => (F.views || r.action !== "view") && (!F.who || r.name === F.who) && (!F.action || r.action === F.action) && (!F.coll || r.coll === F.coll)
      && (!from || (r._at && r._at >= from)) && (!to || (r._at && r._at <= to))
      && (!q || [r.summary, r.name, r.role, r.coll, r.docId, r.page, r.label, ...(r.changes || []).flatMap(c => [c.field, c.from, c.to])].join(" ").toLowerCase().includes(q)));
  };
  function shell() {
    const day = Date.now() - 864e5;
    ctx.panel.innerHTML = `<div class="au-stats">
        <div class="au-stat"><b>${rows.length}${done ? "" : "+"}</b><span>Entries loaded</span></div>
        <div class="au-stat"><b>${new Set(rows.map(r => r.name)).size}</b><span>People</span></div>
        <div class="au-stat"><b>${rows.filter(r => r._at && +r._at > day && r.action !== "view").length}</b><span>Changes in the last 24 hours</span></div>
        <div class="au-stat"><b>${rows.filter(r => r.action === "denied").length}</b><span>Blocked attempts</span></div></div>
      <div class="card"><div class="au-tools">
        <input id="auq" type="search" placeholder="Search who, what, record or value…" value="${esc(F.q)}">
        <select id="auw"><option value="">Everyone</option>${[...new Set(rows.map(r => r.name))].filter(Boolean).sort().map(n => `<option ${n === F.who ? "selected" : ""}>${esc(n)}</option>`).join("")}</select>
        <select id="aua"><option value="">All actions</option>${["create", "update", "delete", "denied", "sign-in", "sign-out", "view"].map(a => `<option ${a === F.action ? "selected" : ""}>${a}</option>`).join("")}</select>
        <select id="auc"><option value="">All records</option>${[...new Set(rows.map(r => r.coll))].filter(Boolean).sort().map(c => `<option ${c === F.coll ? "selected" : ""}>${esc(c)}</option>`).join("")}</select>
        <label>From <input id="auf" type="date" value="${F.from}"></label><label>To <input id="aut" type="date" value="${F.to}"></label>
        <label><input id="auv" type="checkbox" ${F.views ? "checked" : ""}> Show page visits</label>
        <button class="btn btn-outline btn-sm" data-act="csv">Export CSV</button></div>
      <div id="auBody"></div></div>`;
    body();
  }
  function body() {
    const list = view(), el = document.getElementById("auBody"); if (!el) return;
    if (!list.length) { el.innerHTML = `<div class="empty-state">${rows.length ? "Nothing matches those filters." : "Nothing has been logged yet."}</div>${done ? "" : '<div style="text-align:center"><button class="btn btn-outline btn-sm" data-act="older">Load older entries</button></div>'}`; return; }
    el.innerHTML = `<div style="overflow-x:auto"><table class="au-t"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>What happened</th><th>Record</th></tr></thead><tbody>${list.slice(0, shown).map(r => {
      const ch = r.changes || [], isOpen = open.has(r._id);
      return `<tr class="r" data-act="toggle" data-id="${esc(r._id)}"><td class="tm">${esc(when(r._at))}<small>${esc(clock(r._at))}</small></td><td class="who"><b>${esc(r.name || "")}</b><small>${esc(r.role || "")}</small></td>
        <td><span class="badge ${AB[r.action] || "b-gray"}">${esc(r.action)}</span></td><td>${esc(r.summary || "")}${ch.length ? ` <span class="small">(${ch.length} field${ch.length === 1 ? "" : "s"})</span>` : ""}</td><td>${link(r)}</td></tr>
        ${isOpen ? `<tr class="au-d"><td colspan="5">${ch.length ? `<table><thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead><tbody>${ch.map(c => `<tr><td class="f">${esc(c.field)}</td><td class="o">${esc(c.from) || "<i>empty</i>"}</td><td class="n">${r.action === "delete" ? "<i>deleted</i>" : esc(c.to) || "<i>empty</i>"}</td></tr>`).join("")}</tbody></table>` : ""}
          <div class="au-meta"><span>Page: ${esc(r.page || "—")}</span><span>Path: <span class="mono">${esc(r.path || "—")}</span></span><span>Session: <span class="mono">${esc(r.session || "—")}</span></span>${r.group ? `<span>Batch: <span class="mono">${esc(r.group)}</span></span>` : ""}<span>User ID: <span class="mono">${esc(r.uid || "")}</span></span></div></td></tr>` : ""}`;
    }).join("")}</tbody></table></div>
      <div style="text-align:center;margin-top:14px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap"><span class="small" style="align-self:center">Showing ${Math.min(shown, list.length)} of ${list.length}</span>
        ${list.length > shown ? '<button class="btn btn-outline btn-sm" data-act="showMore">Show more</button>' : ""}${done ? "" : '<button class="btn btn-outline btn-sm" data-act="older">Load older entries</button>'}</div>`;
  }
  const csv = () => {
    const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`, lines = [["When", "Who", "Role", "Action", "Record", "Summary", "Page", "Changes"].map(q).join(",")];
    view().forEach(r => lines.push([r._at ? r._at.toISOString() : "", r.name, r.role, r.action, r.path, r.summary, r.page, (r.changes || []).map(c => `${c.field}: ${c.from} -> ${c.to}`).join(" | ")].map(q).join(",")));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" })); a.download = "audit-log.csv"; a.click();
  };
  ctx.panel.addEventListener("input", e => {
    const m = { auq: "q", auw: "who", aua: "action", auc: "coll", auf: "from", aut: "to" }[e.target.id];
    if (m) { F[m] = e.target.value; shown = 100; body(); } else if (e.target.id === "auv") { F.views = e.target.checked; body(); }
  });
  ctx.on({
    toggle(b) { const id = b.dataset.id; open.has(id) ? open.delete(id) : open.add(id); body(); },
    showMore() { shown += 100; body(); },
    async older(b) { b.disabled = true; try { await more(); shell(); } catch (e) { b.disabled = false; ctx.flash("Couldn't load: " + e.message, "err"); } },
    csv
  });
  ctx.panel.innerHTML = '<div class="card"><div class="skel" style="height:14px;width:50%"></div></div>';
  try { await more(); } catch (e) { console.error(e); ctx.panel.innerHTML = '<div class="msg err">The audit log couldn\'t be loaded. Publish the latest firestore.rules and try again.</div>'; return; }
  shell();
}