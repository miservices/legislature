/* MCL placement: once a bill has passed, its sections appear here. Pick the chapter, the section number fills in
   (and can be changed), and saving writes them into the Michigan Compiled Laws. Amendments and repeals update the existing section. */
import { db, doc, getDoc, writeBatch } from "./fb.js";
import { esc, asList, natCompare } from "./util.js?v=2";
import { blocks, runsText, cleanRuns } from "./docs.js?v=4";
import { load, invalidate, stamp, dated, longDate, todayISO, appendHistory, chipPicker } from "./dash-core.js?v=3";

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