/* ============================================================================
   Dashboard core: Firebase, small helpers, form widgets, the page frame (sign-in, menu) and the page loader.
   Every dashboard page is a tiny index.html that calls start("<page>"). Files in this folder:
     core.js      this file (Firebase, helpers, widgets, page frame, styles)
     bill-docs.js  bill / enrolled act / public act document engine
     drafting.js overview, my proposals, bill drafter
     legislative.js review, committees, sessions and the floor, committee and floor votes
     recordkeeping.js bills, resolutions, public acts, MCL, MCL placement, administrative code, journals, calendar
   ============================================================================ */
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-app.js";
import {
  getAuth, setPersistence, browserLocalPersistence,
  createUserWithEmailAndPassword, signInWithEmailAndPassword, onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc as rawSetDoc, addDoc as rawAddDoc, updateDoc as rawUpdateDoc, deleteDoc as rawDeleteDoc,
  collection, query, where, orderBy, limit, startAfter, getDocs, serverTimestamp, writeBatch as rawWriteBatch
} from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

export const SITE = "https://legislature.migovt.org/";
export const BASE = new URL("../", import.meta.url).href;            // the /dashboard/ folder

/* ---------------------------------------------------------------- Firebase (project legislature-53807) */
const firebaseConfig = {
  apiKey:            "AIzaSyAsKLywhp_-JI6cccQHxs5gYicjKMXY0QE",
  authDomain:        "legislature-53807.firebaseapp.com",
  projectId:         "legislature-53807",
  storageBucket:     "legislature-53807.firebasestorage.app",
  messagingSenderId: "678393027963",
  appId:             "1:678393027963:web:a55088150ea412f335b1de"
};
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
await setPersistence(auth, browserLocalPersistence);
export { onAuthStateChanged, signOut, doc, getDoc, collection, query, where, orderBy, limit, startAfter, getDocs, serverTimestamp };

/* ---------------------------------------------------------------- Audit log
   Every write the dashboard makes goes through the wrappers below, which also record it in the auditLog collection:
   who did it, when, on which record, and each field's old and new value. Entries can only be added, never changed or deleted
   (see firestore.rules). Sign-ins, sign-outs, page visits and blocked attempts are logged too. */
export const AUDIT = "auditLog";
let ACTOR = null, PAGE = "";
const SID = Math.random().toString(36).slice(2, 10);
export const setActor = (a, page) => { ACTOR = a; if (page) PAGE = page; };
const SKIP = new Set(["updatedAt", "updatedBy", "createdAt", "createdBy", "lastLogin"]);
const flat = v => {
  if (v === undefined || v === null) return "";
  if (typeof v === "object" && typeof v._methodName === "string") return v._methodName === "serverTimestamp" ? "(server time)" : `(${v._methodName})`;
  if (typeof v.toDate === "function") { try { return v.toDate().toISOString(); } catch { /* fall through */ } }
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "string") return v;
  try { return JSON.stringify(v); } catch { return String(v); }
};
const clip = (s, n = 500) => s.length > n ? s.slice(0, n) + `… (${s.length.toLocaleString()} characters)` : s;
const diffOf = (was, now) => {
  const out = [];
  for (const k of Object.keys(now || {})) {
    if (SKIP.has(k)) continue;
    const a = flat(was && was[k]), b = flat(now[k]);
    if (a !== b && b !== "(server time)") out.push({ field: k, from: clip(a), to: clip(b) });
  }
  return out.slice(0, 40);
};
const nameOf = d => d ? String(d.title || d.name || d.actTitle || d.cite || (d.number != null ? "No. " + d.number : "") || "") : "";
const refParts = ref => ({ coll: ref.parent ? ref.parent.id : ref._c || "", id: ref.id, path: ref.path || `${ref._c}/${ref.id}` });
function entryFor(action, ref, snap, data, group) {
  if (!ACTOR) return null;
  const { coll, id, path } = refParts(ref);
  if (coll === AUDIT) return null;
  const was = snap && snap.exists && snap.exists() ? snap.data() : null;
  const act = action === "set" ? (was ? "update" : "create") : action;
  const changes = act === "delete" ? Object.keys(was || {}).filter(k => !SKIP.has(k)).slice(0, 40).map(k => ({ field: k, from: clip(flat(was[k])), to: "" })) : diffOf(was, data);
  const label = nameOf(act === "delete" ? was : { ...was, ...data });
  const st = changes.find(c => c.field === "status");
  const verb = { create: "Created", update: "Updated", delete: "Deleted", denied: "Blocked" }[act] || act;
  const detail = act === "update" ? (st ? `: status ${st.from || "none"} → ${st.to}` : changes.length ? ": " + changes.slice(0, 6).map(c => c.field).join(", ") + (changes.length > 6 ? ` and ${changes.length - 6} more` : "") : " (no field changes)") : "";
  return { at: serverTimestamp(), uid: ACTOR.uid, name: ACTOR.name, role: ACTOR.role, action: act, coll, docId: id, path, page: PAGE, session: SID, label, group: group || "",
    summary: `${verb} ${coll}/${id}${label ? " — " + label : ""}${detail}`, changes };
}
async function record(en) { if (!en) return; try { await rawAddDoc(collection(db, AUDIT), en); } catch (e) { console.warn("audit log:", e.code || e.message); } }
/* Record something that isn't a write: sign-in, sign-out, page view. */
export async function audit(action, summary, extra = {}) {
  if (!ACTOR) return;
  await record({ at: serverTimestamp(), uid: ACTOR.uid, name: ACTOR.name, role: ACTOR.role, action, coll: "", docId: "", path: "", page: PAGE, session: SID, label: "", group: "", summary, changes: [], ...extra });
}
const before = async ref => { try { return await getDoc(ref); } catch { return null; } };
const blocked = async (e, action, ref) => {
  if (e && e.code === "permission-denied" && ACTOR) { const en = entryFor(action, ref, null, {}); if (en) { en.action = "denied"; en.summary = `Blocked: ${action} ${en.path} (no permission)`; await record(en); } }
  throw e;
};
const drafts = new Map();                                            // autosaves: one entry per draft per 5 minutes
const quiet = en => en && en.coll === "drafts" && en.action === "update" && (Date.now() - (drafts.get(en.docId) || 0) < 300000 ? true : (drafts.set(en.docId, Date.now()), false));

export async function setDoc(ref, data, opts) {
  const snap = await before(ref);
  try { await rawSetDoc(ref, data, opts); } catch (e) { await blocked(e, "set", ref); }
  const en = entryFor("set", ref, snap, data); if (!quiet(en)) await record(en);
}
export async function updateDoc(ref, data, ...rest) {
  if (typeof data !== "object" || rest.length) return rawUpdateDoc(ref, data, ...rest);
  const snap = await before(ref);
  try { await rawUpdateDoc(ref, data); } catch (e) { await blocked(e, "update", ref); }
  const en = entryFor("update", ref, snap, data); if (!quiet(en)) await record(en);
}
export async function addDoc(coll, data) {
  let r; try { r = await rawAddDoc(coll, data); } catch (e) { await blocked(e, "create", doc(coll)); }
  await record(entryFor("create", r, null, data)); return r;
}
export async function deleteDoc(ref) {
  const snap = await before(ref);
  try { await rawDeleteDoc(ref); } catch (e) { await blocked(e, "delete", ref); }
  await record(entryFor("delete", ref, snap, null));
}
/* A batch that logs its own operations in the same commit, so the change and its log entry succeed or fail together. */
export function writeBatch(d) {
  const ops = [];
  const build = withLog => {
    const b = rawWriteBatch(d);
    ops.forEach(o => o.action === "delete" ? b.delete(o.ref) : o.action === "update" ? b.update(o.ref, o.data) : b.set(o.ref, o.data, o.opts));
    (withLog || []).forEach(en => b.set(doc(collection(db, AUDIT)), en));
    return b;
  };
  const w = {
    set(ref, data, opts) { ops.push({ action: "set", ref, data, opts }); return w; },
    update(ref, data) { ops.push({ action: "update", ref, data }); return w; },
    delete(ref) { ops.push({ action: "delete", ref }); return w; },
    async commit() {
      if (!ACTOR) return build().commit();
      const real = ops.filter(o => refParts(o.ref).coll !== AUDIT), snaps = await Promise.all(real.map(o => before(o.ref)));
      const group = "b" + Math.random().toString(36).slice(2, 9);
      const entries = real.map((o, i) => entryFor(o.action, o.ref, snaps[i], o.data, real.length > 1 ? group : "")).filter(en => en && !quiet(en));
      const atomic = ops.length + entries.length <= 490;
      try { await build(atomic ? entries : []).commit(); }
      catch (e) {
        if (e && e.code === "permission-denied" && atomic && entries.length) {          // the log rules may not be published yet: save the change anyway
          try { await build().commit(); console.warn("audit log: couldn't be written; publish the latest firestore.rules"); return; } catch (e2) { e = e2; }
        }
        if (real[0]) await blocked(e, "batch", real[0].ref);
        throw e;
      }
      if (!atomic) for (const en of entries) await record(en);
    }
  };
  return w;
}

/* Roles. Change someone's role by editing accounts/<uid>.role in the Firebase console. Keep ADMIN_ROLES in step with firestore.rules. */
export const PUBLIC_ROLE = "Public Member";
export const ROLES = ["Public Member", "Legislator", "Speaker", "Speaker Pro Tempore", "Clerk of the Legislature"];
export const ADMIN_ROLES = ["Speaker", "Speaker Pro Tempore", "Clerk of the Legislature"];
export const isAdminRole = role => ADMIN_ROLES.includes(role);

/* The four standing committees and two special committees. A bill's `committee` field holds one of these names. */
export const COMMITTEES = ["Judiciary Committee", "Government Operations Committee", "Oversight and Ethics Committee", "Public Safety and State Security Committee", "Appropriations Committee", "Administrative Rules Committee"];
export const SPECIAL_COMMITTEES = ["Appropriations Committee", "Administrative Rules Committee"];
export const slug = s => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const BILL_STATUSES = ["Introduced", "In committee", "Floor vote", "Awaiting governor", "Enacted", "Tabled", "Defeated", "Vetoed", "Repealed"];
export const RES_STATUSES = ["Introduced", "In committee", "Floor vote", "Adopted", "Tabled", "Defeated"];

/* ---------------------------------------------------------------- small helpers */
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const asList = v => Array.isArray(v) ? v.filter(x => x !== "" && x != null) : typeof v === "string" ? v.split(/\r?\n/).map(s => s.trim()).filter(Boolean) : [];
/* Natural sort that also understands Roman numerals, so Article IX comes after VIII (and IV.3 sorts by article, then section). */
const ROMAN = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
const romanValue = s => [...s].reduce((n, ch, i, a) => n + (ROMAN[ch] < (ROMAN[a[i + 1]] || 0) ? -ROMAN[ch] : ROMAN[ch]), 0);
export const natCompare = (a, b) => {
  a = String(a ?? ""); b = String(b ?? "");
  const ra = a.match(/^([IVXLCDM]+)(?:\.(.*))?$/), rb = b.match(/^([IVXLCDM]+)(?:\.(.*))?$/);
  if (ra && rb) return (romanValue(ra[1]) - romanValue(rb[1])) || (ra[2] || "").localeCompare(rb[2] || "", undefined, { numeric: true });
  return a.localeCompare(b, undefined, { numeric: true });
};
export const tsDate = t => t && typeof t.toDate === "function" ? t.toDate() : t && t.seconds ? new Date(t.seconds * 1000) : t instanceof Date ? t : null;
export const safeUrl = u => { try { const x = new URL(String(u).trim()); return /^https?:$/.test(x.protocol) ? x.href : ""; } catch { return ""; } };
export const docEmbed = (label, url) => { const u = safeUrl(url); return u ? `<a class="doc-link" href="${esc(u)}" target="_blank" rel="noopener">${esc(label)} &nearr;</a>` : ""; };
export const docVersionLinks = links => asList(links).map(l => l && l.id ? `<a class="doc-link" href="${SITE}document/#${esc(l.id)}" target="_blank" rel="noopener">${esc(l.label || l.id)}</a>` : "").join("");
export const docHref = id => `${SITE}document/#${id}`;
export function badgeClass(s) {
  const v = String(s || "").toLowerCase();
  if (/^(enacted|adopted|in effect|passed|approved|introduced|regular|active)$/.test(v)) return "b-green";
  if (/^(awaiting governor|floor vote|pending|special|amended|submitted|tabled|in committee)$/.test(v)) return "b-amber";
  if (/^(defeated|vetoed|repealed|rejected|emergency|rescinded|disapproved)$/.test(v)) return "b-red";
  return "b-gray";
}


/* ================================================================
   Small inputs: add/remove rows and a searchable chip picker
   ================================================================ */
export const todayISO = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const longDate = iso => { const d = new Date(String(iso).slice(0, 10) + "T12:00:00"); return isNaN(d) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); };
export const addDays = (iso, n) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

/* Rows of text/url inputs. Enter adds a row, pasting several lines splits them into rows. */
export function repeater(host, { values = [], placeholder = "", type = "text" } = {}) {
  host.classList.add("rep");
  const row = v => `<div class="rep-row"><input type="${type}" value="${esc(v)}" placeholder="${esc(placeholder)}"><button type="button" class="rep-x" data-rm aria-label="Remove">&times;</button></div>`;
  host.innerHTML = `<div class="rep-rows">${(values.length ? values : [""]).map(row).join("")}</div><button type="button" class="btn btn-outline btn-sm" data-add>+ Add</button>`;
  const rows = host.querySelector(".rep-rows");
  const addRow = (v = "", after) => {
    const t = document.createElement("div"); t.innerHTML = row(v);
    const el = t.firstChild; after ? after.after(el) : rows.append(el); el.querySelector("input").focus(); return el;
  };
  host.addEventListener("click", e => {
    if (e.target.closest("[data-add]")) addRow();
    const rm = e.target.closest("[data-rm]");
    if (rm) { const r = rm.closest(".rep-row"); if (rows.children.length > 1) r.remove(); else r.querySelector("input").value = ""; }
  });
  host.addEventListener("keydown", e => {
    if (e.key === "Enter" && e.target.matches(".rep-row input")) { e.preventDefault(); addRow("", e.target.closest(".rep-row")); }
  });
  host.addEventListener("paste", e => {
    const t = (e.clipboardData && e.clipboardData.getData("text")) || "";
    if (!/\r?\n/.test(t) || !e.target.matches(".rep-row input")) return;
    e.preventDefault();
    let cur = e.target.closest(".rep-row");
    t.split(/\r?\n/).map(s => s.trim()).filter(Boolean).forEach((s, i) => {
      if (i === 0 && !e.target.value) { e.target.value = s; } else cur = addRow(s, cur);
    });
  });
  return { get: () => [...rows.querySelectorAll("input")].map(i => i.value.trim()).filter(Boolean) };
}

/* Searchable picker that shows picks as chips.
   options: [{ value, label, sub? }]. allowFree lets the user add text that isn't an option. single keeps one value. */
export function chipPicker(host, { options = [], values = [], allowFree = false, single = false, placeholder = "Type to search…", onChange } = {}) {
  let sel = Array.isArray(values) ? values.map(String).filter(Boolean) : values ? [String(values)] : [];
  if (single) sel = sel.slice(0, 1);
  const label = v => (options.find(o => o.value === v) || {}).label || v;
  host.classList.add("pk");
  host.innerHTML = `<div class="pk-box"><span class="pk-chips"></span><input class="pk-in" autocomplete="off"></div><div class="pk-menu" hidden></div>`;
  const chips = host.querySelector(".pk-chips"), input = host.querySelector(".pk-in"), menu = host.querySelector(".pk-menu");
  let matches = [], hi = 0, free = "";

  const drawChips = () => {
    chips.innerHTML = sel.map((v, i) => `<span class="pk-chip">${esc(label(v))}<button type="button" data-rm="${i}" aria-label="Remove">&times;</button></span>`).join("");
    input.style.display = single && sel.length ? "none" : "";
    input.placeholder = sel.length ? "" : placeholder;
  };
  const drawMenu = () => {
    const q = input.value.trim().toLowerCase();
    matches = options.filter(o => !sel.includes(o.value) && (!q || (o.label + " " + (o.sub || "")).toLowerCase().includes(q))).slice(0, 8);
    hi = Math.min(hi, Math.max(matches.length - 1, 0));
    free = allowFree && q && !sel.some(s => s.toLowerCase() === q) && !options.some(o => o.label.toLowerCase() === q) ? input.value.trim() : "";
    menu.innerHTML = matches.map((o, i) => `<div class="pk-item ${i === hi ? "hi" : ""}" data-i="${i}">${esc(o.label)}${o.sub ? `<small>${esc(o.sub)}</small>` : ""}</div>`).join("")
      + (free ? `<div class="pk-item ${matches.length ? "" : "hi"}" data-free>Add “${esc(free)}”</div>` : "");
    menu.hidden = !menu.innerHTML;
  };
  const notify = () => onChange && onChange(single ? (sel[0] || "") : sel.slice());
  const add = v => {
    if (!v || sel.includes(v)) return;
    sel = single ? [v] : [...sel, v]; input.value = ""; drawChips(); menu.hidden = true; notify();
  };
  const remove = i => { sel.splice(i, 1); drawChips(); notify(); if (single) input.focus(); };

  input.addEventListener("input", () => { hi = 0; drawMenu(); });
  input.addEventListener("focus", drawMenu);
  input.addEventListener("blur", () => setTimeout(() => { menu.hidden = true; if (allowFree && input.value.trim()) add(input.value.trim()); }, 120));
  input.addEventListener("keydown", e => {
    if (e.key === "ArrowDown") { e.preventDefault(); hi = Math.min(hi + 1, matches.length - 1); drawMenu(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); hi = Math.max(hi - 1, 0); drawMenu(); }
    else if (e.key === "Enter" || (e.key === "," && allowFree)) {
      e.preventDefault();
      if (matches[hi] && (e.key === "Enter")) add(matches[hi].value);
      else if (free || input.value.trim()) add(free || input.value.trim());
    } else if (e.key === "Backspace" && !input.value && sel.length) remove(sel.length - 1);
  });
  menu.addEventListener("mousedown", e => {
    e.preventDefault();
    const it = e.target.closest(".pk-item"); if (!it) return;
    if (it.hasAttribute("data-free")) add(free); else add(matches[+it.dataset.i].value);
  });
  chips.addEventListener("click", e => { const b = e.target.closest("[data-rm]"); if (b) remove(+b.dataset.rm); });
  host.querySelector(".pk-box").addEventListener("click", () => input.focus());
  drawChips();
  return {
    get: () => single ? (sel[0] || "") : sel.slice(),
    set(v) { sel = Array.isArray(v) ? v.map(String) : v ? [String(v)] : []; drawChips(); }
  };
}

/* ================================================================
   Firestore helpers: cached reads, numbering, amendment bookkeeping
   ================================================================ */
const cache = {};
export async function load(coll, force = false) {
  if (!force && cache[coll]) return cache[coll];
  const snap = await getDocs(collection(db, coll));
  return (cache[coll] = snap.docs.map(d => ({ _id: d.id, ...d.data() })));
}
export const invalidate = (...names) => names.forEach(n => delete cache[n]);

export const nextNumber = rows => rows.reduce((m, r) => Math.max(m, Number(r.number) || 0), 0) + 1;
/* Orders are numbered per year: 2026-1, 2026-2 … */
export function nextOrder(rows, year = new Date().getFullYear()) {
  const max = rows.reduce((m, r) => { const [y, n] = String(r.number).split("-"); return Number(y) === year ? Math.max(m, Number(n) || 0) : m; }, 0);
  return `${year}-${max + 1}`;
}

/* Everyone with a legislature role, for sponsor pickers. Only admins can read accounts; others get an empty list. */
export async function legislatorOptions() {
  try {
    const rows = await load("accounts");
    return rows.filter(a => a.role && a.role !== PUBLIC_ROLE && ROLES.includes(a.role) && a.role !== "Clerk of the Legislature")
      .map(a => ({ value: a.name, label: a.name, sub: a.role })).sort((a, b) => a.label.localeCompare(b.label));
  } catch { return []; }
}

export const stamp = who => ({ updatedAt: serverTimestamp(), updatedBy: who });
export const dated = text => `${text} — ${longDate(todayISO())}`;
export const appendHistory = (old, text) => (String(old || "").trim() + " " + text).trim();

/* Keep amendatoryBills ("594B" pending / "973A" enacted amendment / "12R" repeal) on the target bills in step with
   the amending bill's amendsActs / repealsActs lists and its status. Writes into `batch`. */
export async function syncAmendments(batch, bill, who) {
  const [bills, acts] = await Promise.all([load("bills"), load("publicActs")]);
  const n = String(bill.number), mine = new RegExp(`^${n}\\s*[A-Za-z]$`);
  const dead = ["Defeated", "Tabled", "Vetoed"].includes(bill.status), enacted = bill.status === "Enacted";
  const upd = new Map(bills.map(b => [b._id, { list: asList(b.amendatoryBills).filter(e => !mine.test(e)), fields: {}, changed: asList(b.amendatoryBills).some(e => mine.test(e)) }]));
  const actUpd = {};
  const targets = [...(bill.amendsActs || []).map(pa => [pa, "amend"]), ...(bill.repealsActs || []).map(pa => [pa, "repeal"])];
  for (const [pa, mode] of targets) {
    const target = bills.find(b => Number(b.paNumber) === Number(pa));
    if (target && !dead && target._id !== String(bill.number)) {
      const u = upd.get(target._id); u.list.push(`${n}${enacted ? (mode === "repeal" ? "R" : "A") : "B"}`); u.changed = true;
      if (enacted && mode === "repeal") u.fields.status = "Repealed";
    }
    const act = acts.find(a => Number(a.number) === Number(pa));
    if (act && enacted) actUpd[act._id] = { status: mode === "repeal" ? "Repealed" : "Amended" };
  }
  for (const [id, u] of upd) if (u.changed || Object.keys(u.fields).length) batch.update(doc(db, "bills", id), { amendatoryBills: u.list, ...u.fields, ...stamp(who) });
  for (const [id, f] of Object.entries(actUpd)) batch.update(doc(db, "publicActs", id), { ...f, ...stamp(who) });
  invalidate("bills", "publicActs");
}

/* Write a Public Act, add its citation to the history of every MCL section it amends, and mark the source bill enacted.
   merge keeps fields the form doesn't show (such as docLinks) when an existing act is edited. */
export async function writePublicAct(batch, data, who) {
  const id = String(data.number);
  batch.set(doc(db, "publicActs", id), { ...data, ...stamp(who) }, { merge: true });
  const cite = `${data.year} PA ${data.number}`, eff = data.effectiveDate || data.signedDate;
  const secs = await load("mclSections");
  for (const c of data.amends || []) {
    const s = secs.find(x => x.cite === c);
    if (s && !String(s.history || "").includes(cite))
      batch.update(doc(db, "mclSections", s._id), { history: appendHistory(s.history, `${cite}${eff ? ", Eff. " + longDate(eff) : ""}.`), ...stamp(who) });
  }
  if (data.billNumber) {
    const bills = await load("bills"), b = bills.find(x => Number(x.number) === Number(data.billNumber));
    if (b) batch.update(doc(db, "bills", b._id), { paNumber: Number(data.number), ...(b.status === "Repealed" ? {} : { status: "Enacted" }), ...stamp(who) });
  }
  invalidate("publicActs", "mclSections", "bills");
}

/* ================================================================
   Form builder: describe fields, get a form
   ================================================================ */
const plain = f => f.label.replace(/\s*\(.*\)/, "");

/* Load whatever the fields need (lookup collections, legislators) before the form is drawn. */
export async function prepare(fields, rows = []) {
  const env = { rows, look: {}, people: [] };
  const colls = [...new Set(fields.filter(f => f.from).map(f => f.from))];
  await Promise.all(colls.map(async c => { env.look[c] = await load(c); }));
  if (fields.some(f => f.type === "people")) env.people = await legislatorOptions();
  return env;
}

function optionsFor(f, env) {
  if (f.type === "people") return env.people;
  if (!f.from) return f.options ? f.options.map(o => ({ value: o, label: o })) : [];
  const seen = new Set();
  return (env.look[f.from] || []).map(r => f.option(r)).filter(o => o && o.value !== "" && !seen.has(o.value) && seen.add(o.value));
}

function initial(f, item, env, seed) {
  if (item && item[f.key] != null) return item[f.key];
  if (!item && seed && seed[f.key] != null) return seed[f.key];
  if (item) return f.type === "list" || f.type === "refs" ? [] : "";
  if (f.auto === "number") return nextNumber(env.rows);
  if (f.auto === "order") return nextOrder(env.rows);
  if (f.default === "today") return todayISO();
  return typeof f.default === "function" ? f.default(env) : (f.default ?? (f.type === "list" || f.type === "refs" ? [] : ""));
}

export function buildForm(fields, item, env, { lockKey, seed } = {}) {
  const widgets = {};
  const html = fields.map(f => {
    const id = "f_" + f.key, v = initial(f, item, env, seed), locked = item && lockKey === f.key;
    let el;
    switch (f.type) {
      case "textarea": el = `<textarea id="${id}" rows="${f.rows || 4}">${esc(v)}</textarea>`; break;
      case "select": el = `<select id="${id}"><option value="">—</option>${f.options.map(o => `<option ${o === v ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`; break;
      case "list": case "refs": case "tags": case "people": el = `<div id="${id}" class="widget"></div>`; break;
      default: el = `<input id="${id}" type="${f.type || "text"}" value="${esc(v)}" ${locked ? "disabled" : ""} ${f.type === "number" ? 'step="any"' : ""}>`;
    }
    const span = f.full ? 6 : f.span || ({ number: 2, date: 2, time: 2, select: 3, text: 3, undefined: 3 }[f.type] ?? 6);
    return `<div class="field" data-field="${f.key}" style="grid-column:span ${span}"><label for="${id}">${esc(f.label)}${f.req ? " *" : ""}</label>${el}${f.hint ? `<div class="hint">${esc(f.hint)}</div>` : ""}</div>`;
  }).join("");

  function init(root) {
    for (const f of fields) {
      const host = root.querySelector(`#f_${f.key}`), v = initial(f, item, env, seed);
      if (f.type === "list") widgets[f.key] = repeater(host, { values: asList(v), type: f.itemType === "url" ? "url" : "text", placeholder: f.placeholder || (f.itemType === "url" ? "https://…" : "") });
      else if (f.type === "refs") widgets[f.key] = chipPicker(host, { options: optionsFor(f, env), values: f.single ? String(v ?? "") : asList(v).map(String), single: !!f.single, allowFree: !!f.free, placeholder: f.placeholder || "Type to search…", onChange: f.onPick && (val => f.onPick(val, root, env)) });
      else if (f.type === "tags" || f.type === "people") widgets[f.key] = chipPicker(host, { options: optionsFor(f, env), values: asList(typeof v === "string" ? v.split(",") : v), allowFree: true, placeholder: f.placeholder || (f.type === "people" ? "Type a name…" : "Type and press Enter…") });
    }
    const applyShow = () => {
      for (const f of fields) if (f.showIf) {
        const src = root.querySelector(`#f_${f.showIf.key}`), on = src && f.showIf.in.includes(src.value);
        root.querySelector(`[data-field="${f.key}"]`).style.display = on ? "" : "none";
      }
    };
    root.addEventListener("change", applyShow); applyShow();
  }

  function collect(root) {
    const data = {}, errs = [];
    for (const f of fields) {
      const wrap = root.querySelector(`[data-field="${f.key}"]`), hidden = wrap.style.display === "none";
      let v;
      if (widgets[f.key]) {
        v = widgets[f.key].get();
        if (f.cast === "number") v = Array.isArray(v) ? v.map(Number) : (v === "" ? null : Number(v));
        if (f.type === "list" && f.itemType === "url" && v.some(u => !safeUrl(u))) errs.push(`${plain(f)}: every link must be a valid URL.`);
        if (((f.type === "tags" || f.type === "people") && f.asString !== false) || (f.type === "refs" && f.asString)) v = v.join(", ");
      } else {
        const el = root.querySelector(`#f_${f.key}`); v = el.value.trim();
        if (f.type === "number") { v = v === "" ? null : Number(v); if (v !== null && isNaN(v)) errs.push(`${plain(f)} must be a number.`); }
        else if (f.type === "url" && v && !safeUrl(v)) errs.push(`${plain(f)} must be a valid link.`);
      }
      const empty = v === "" || v === null || (Array.isArray(v) && !v.length);
      if (f.req && empty && !hidden) errs.push(`${plain(f)} is required.`);
      data[f.key] = hidden ? (f.type === "list" || f.type === "refs" ? [] : "") : v;
    }
    return { data, errs };
  }
  return { html, init, collect };
}

/* ================================================================
   Detail-view building blocks
   ================================================================ */
export const fmt = d => d ? longDate(d) : "";

export function headerHtml({ back, publicHref, kind, badge, title, sub = "" }) {
  return `<div class="bar"><button class="btn btn-outline btn-sm" data-act="back">&larr; ${esc(back)}</button><span class="grow"></span>
      ${publicHref ? `<a class="dlink" href="${SITE}${publicHref}" target="_blank" rel="noopener">View public page &nearr;</a>` : ""}</div>
    <div class="hline"><span class="hnum">${esc(kind)}</span>${badge ? `<span class="badge ${badgeClass(badge)}">${esc(badge)}</span>` : ""}</div>
    <h2 class="htitle">${esc(title)}</h2>${sub ? `<div class="dmeta">${sub}</div>` : ""}`;
}
export function factsHtml(pairs) {
  const f = pairs.filter(([, v]) => v);
  return f.length ? `<dl class="facts">${f.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join("")}</dl>` : "";
}
export const proseHtml = (r, defs) => defs.filter(([, k]) => r[k]).map(([l, k]) =>
  `<div class="sec"><h3 class="sub">${esc(l)}</h3><div class="prose-box pre">${esc(r[k])}</div></div>`).join("");
export const docsHtml = (r, defs) => {
  const h = defs.map(([l, k]) => docEmbed(l, r[k])).join("");
  return h ? `<div class="sec"><h3 class="sub">Documents</h3>${h}</div>` : "";
};
export const auditHtml = r => {
  const t = tsDate(r.updatedAt);
  return r.updatedBy ? `<span class="audit">Last updated by ${esc(r.updatedBy)}${t ? " on " + esc(t.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })) : ""}</span>` : "";
};

/* Actions: { label, kind?, confirm?, set?, run?, go?, input?: {type:'select'|'date'|'time', from?, option?, required?, value?, label?} } */
export async function prepActions(acts) {
  for (const a of acts) if (a.input && a.input.from) {
    const rows = await load(a.input.from);
    a._opts = rows.map(a.input.option).filter(Boolean);
  }
  return acts;
}
export function actionBarHtml(acts, lead = "Actions") {
  if (!acts.length) return "";
  return `<div class="actionbar"><b class="nx">${esc(lead)}</b>${acts.map((a, i) => {
    const btn = `<button class="btn btn-${a.kind || "outline"} btn-sm" data-act="runAct" data-i="${i}">${esc(a.label)}</button>`;
    if (!a.input) return btn;
    const id = `ai_${i}`, t = a.input.type || "select";
    const ctl = t === "select"
      ? `<select id="${id}" class="bar-sel"><option value="">${esc(a.input.label || "Choose…")}</option>${(a._opts || []).map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join("")}</select>`
      : `<input id="${id}" type="${t}" value="${esc(a.input.value || "")}" class="bar-in">`;
    return `<span class="act-in">${ctl}${btn}</span>`;
  }).join("")}</div>`;
}
/* Validate/confirm a pressed action; returns { a, val } or null (after flashing why). */
export function pickAction(ctx, acts, btn) {
  const a = acts[+btn.dataset.i]; if (!a) return null;
  const el = document.getElementById(`ai_${btn.dataset.i}`), val = el ? el.value : undefined;
  if (a.input && a.input.required && !val) { ctx.flash("Choose a value first.", "err"); return null; }
  if (a.confirm && !confirm(typeof a.confirm === "function" ? a.confirm(val) : a.confirm)) return null;
  return { a, val };
}


/* ================================================================
   Shared proposal card (My proposals and Review proposals)
   ================================================================ */
export function propCard(p, mineView) {
  const when = tsDate(p.createdAt);
  return `<div class="prop">
    <div class="prop-top"><span><span class="badge b-navy">${esc(p.type)}</span> <span class="badge ${badgeClass(p.status)}">${esc(p.status)}${p.number ? " · No. " + esc(p.number) : ""}</span></span>
      <span class="meta">${esc(p.sponsorName || "")}${when ? " · " + esc(when.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })) : ""}</span></div>
    <h3>${esc(p.title)}</h3>
    ${p.description ? `<p>${esc(p.description)}</p>` : ""}
    <div class="meta" style="margin:6px 0">${p.committee ? "Recommended committee: " + esc(p.committee) : ""}</div>
    ${p.reviewNote ? `<div class="msg warn" style="margin:8px 0">${esc(p.reviewNote)}</div>` : ""}
    ${p.md ? `<a class="btn btn-outline btn-sm" href="${docHref("proposal/" + esc(p.id))}" target="_blank" rel="noopener">Read the ${esc(p.type.toLowerCase())} text &nearr;</a>` : ""}
    ${mineView && p.status === "Pending" ? `<div style="margin-top:12px"><button class="btn btn-danger btn-sm" data-act="withdraw" data-id="${esc(p.id)}">Withdraw</button></div>` : ""}
  </div>`;
}

/* ================================================================
   Page frame: styles, header, sign-in, menu
   ================================================================ */
const CSS = ":root{--navy:#10264a;--mid:#17335f;--gold:#b8892b;--gold2:#c9a24b;--goldl:#f4ecd8;--dark:#091628;--rule:#cdd5e1;--bg:#eef1f6;--ink:#1c2636;--mut:#5d6b80;--red:#a32d2d;--grn:#1f6b45}\n*{box-sizing:border-box}\nhtml,body{margin:0}\nbody{background:var(--bg);color:var(--ink);font:15px/1.55 \"Public Sans\",system-ui,sans-serif;-webkit-font-smoothing:antialiased}\na{color:#17448c;text-decoration:none}a:hover{text-decoration:underline}\n[hidden]{display:none!important}\nh1,h2,h3{font-family:\"Source Serif 4\",Georgia,serif;color:var(--navy);margin:0}\n.dh{background:linear-gradient(180deg,#0e2145,var(--dark));border-bottom:4px solid var(--gold2);color:#fff}\n.dh-in{max-width:1320px;margin:0 auto;padding:12px 24px;display:flex;align-items:center;gap:14px;flex-wrap:wrap}\n.dh img{width:38px;height:38px;border-radius:6px;background:#fff}\n.dh b{font:600 19px \"Source Serif 4\",Georgia,serif}\n.dh .tag{font:700 10.5px \"Public Sans\",sans-serif;letter-spacing:.12em;text-transform:uppercase;color:#e8c777;border:1px solid rgba(232,199,119,.5);border-radius:99px;padding:3px 10px}\n.dh .sp{flex:1}\n.dh a,.dh button{color:#dbe6f7;font:600 13px \"Public Sans\",sans-serif;background:none;border:0;cursor:pointer;padding:0}\n.dh a:hover,.dh button:hover{color:#fff;text-decoration:underline}\n.dh .who{font-size:13px;color:#c5d3e8}\n.dz{max-width:1320px;margin:0 auto;padding:24px 24px 64px}\n.dash{display:grid;grid-template-columns:244px minmax(0,1fr);gap:24px;align-items:start}\n@media(max-width:880px){.dash{grid-template-columns:1fr}}\n#panel{min-width:0}\n/* menu */\n.dnav{background:#fff;border:1px solid var(--rule);border-radius:16px;overflow:hidden;position:sticky;top:16px}\n.dnav .grp{padding:9px 18px;font:700 10.5px \"Public Sans\",sans-serif;letter-spacing:.11em;text-transform:uppercase;color:var(--navy);background:#f1f4f9;border-top:1px solid #e1e7f0;border-bottom:1px solid #e1e7f0}\n.dnav .grp:first-child{border-top:0}\n.dnav a{display:block;padding:9px 18px;font-size:14px;color:var(--ink);border-left:3px solid transparent;cursor:pointer}\n.dnav a:hover{background:#f4f7fb;text-decoration:none}\n.dnav a.on{background:var(--navy);color:#fff;font-weight:600;border-left-color:var(--gold2)}\n.dnav .vo{float:right;font:700 9.5px \"Public Sans\",sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#8793a3;border:1px solid #d5dce6;border-radius:99px;padding:1px 7px;margin-top:3px}.dnav a.on .vo{color:#e8c777;border-color:rgba(232,199,119,.5)}\n@media(max-width:880px){.dnav{position:static;display:flex;flex-wrap:wrap}.dnav .grp{width:100%}.dnav a{border-left:0}}\n/* cards */\n.card{background:#fff;border:1px solid var(--rule);border-radius:16px;padding:22px 26px;margin-bottom:18px}\n.card h2{font-size:21px;margin:0 0 12px}\n.card h3{font-size:16px;margin:0 0 6px}\n.card>h2:first-child{padding-bottom:12px;border-bottom:1px solid #e3e8f0;margin-bottom:16px}\n.card>.bar:first-child{padding-bottom:14px;border-bottom:1px solid #e3e8f0}\n.lead{font-size:14px;color:var(--mut);margin:0 0 14px}\n.signin-card{max-width:470px;margin:40px auto;text-align:center}\n.bar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px}\n.bar h2{margin:0!important;padding:0!important;border:0!important}\n.grow{flex:1}\n.muted,.dim,.small,.meta{color:var(--mut)}.small,.meta{font-size:12.5px}\n.mono{font-family:ui-monospace,Menlo,Consolas,monospace}\n.crumbs{font-size:13px;color:var(--mut);margin-bottom:10px}.crumbs a{cursor:pointer}\n.empty-state{padding:26px 0;text-align:center;color:var(--mut)}\n.skel{background:linear-gradient(90deg,#edf0f5,#dde3ec,#edf0f5);background-size:200% 100%;border-radius:6px;animation:sk 1.2s infinite}\n@keyframes sk{to{background-position:-200% 0}}\n/* buttons */\n.btn{display:inline-block;font:700 13.5px \"Public Sans\",sans-serif;padding:9px 18px;border-radius:99px;border:1px solid var(--navy);background:var(--navy);color:#fff;cursor:pointer;text-decoration:none!important;line-height:1.2}\n.btn:hover{background:var(--mid)}\n.btn:disabled{opacity:.5;cursor:default}\n.btn-sm{padding:6px 14px;font-size:13px}\n.btn-primary{background:var(--navy);border-color:var(--navy)}\n.btn-outline{background:#fff;color:var(--navy);border-color:#aab6c8}.btn-outline:hover{background:#eef2f8;border-color:var(--navy)}\n.btn-gold{background:var(--gold2);border-color:var(--gold);color:#2b1e00}.btn-gold:hover{background:#d6b155}\n.btn-danger{background:#fff;color:var(--red);border-color:#d9a3a3}.btn-danger:hover{background:#fbeeee}\n.linkbtn{border:0;background:none;color:#17448c;cursor:pointer;font:inherit;font-size:13px;padding:0;text-decoration:underline}\n.dlink{font-size:13px;font-weight:600}\n/* badges, messages */\n.badge{display:inline-block;font:700 11px \"Public Sans\",sans-serif;letter-spacing:.04em;padding:3px 10px;border-radius:99px;background:#e8edf5;color:#34465f;vertical-align:middle}\n.b-green{background:#dcf1e5;color:#17583a}.b-amber{background:#fbefcf;color:#6d4b00}.b-red{background:#f9dede;color:#8c2222}\n.b-navy{background:#dbe5f5;color:var(--navy)}.b-gold{background:var(--goldl);color:#6b4e00}.b-gray{background:#e8edf5;color:#44546b}\n.msg{padding:11px 14px;border-radius:10px;margin-bottom:14px;font-size:14px;border:1px solid}\n.msg.ok{background:#e8f6ee;border-color:#a9d9bd;color:#17583a}.msg.err{background:#fbeaea;border-color:#e4b0b0;color:#8c2222}\n.msg.info{background:#eaf1fb;border-color:#b6cbea;color:#1b3d70}.msg.warn{background:#fdf5df;border-color:#e8d08b;color:#6d4b00}\n/* forms */\n.grid2{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:0 16px}\n@media(max-width:700px){.grid2{grid-template-columns:1fr}.grid2>.field{grid-column:1!important}}\n.field{margin-bottom:14px}\n.field label,label.lbl{display:block;font:700 12px \"Public Sans\",sans-serif;letter-spacing:.03em;color:var(--ink);margin-bottom:5px}\n.field input,.field select,.field textarea,.bar-sel,.bar-in,.bar>input,.inline-add input,.cm-box select{width:100%;font:inherit;font-size:14px;padding:9px 12px;border:1px solid #b4bfd0;border-radius:10px;background:#fff;color:var(--ink)}\n.bar>input,.bar-sel,.bar-in{width:auto;min-width:200px}\n.field textarea{min-height:90px;line-height:1.55}\n.field input:focus,.field select:focus,.field textarea:focus,.bar>input:focus,.inline-add input:focus,.rep-row input:focus{outline:0;border-color:var(--navy);box-shadow:0 0 0 3px rgba(16,38,74,.14)}\n.hint{font-size:12px;color:var(--mut);margin-top:4px}\n.form-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px;padding-top:16px;border-top:1px solid #e3e8f0}\n.inline-add{display:flex;gap:8px;align-items:center;margin-top:14px}.inline-add input{flex:1}\n.pk{position:relative}\n.pk-box{display:flex;flex-wrap:wrap;gap:5px;border:1px solid #b4bfd0;border-radius:10px;padding:5px 7px;background:#fff;align-items:center;min-height:40px}\n.pk-box:focus-within{border-color:var(--navy);box-shadow:0 0 0 3px rgba(16,38,74,.14)}\n.pk-chips{display:contents}\n.pk-chip{display:inline-flex;align-items:center;gap:6px;background:#e4ebf6;color:var(--navy);border:1px solid #c5d3e8;border-radius:99px;padding:2px 10px;font-size:13px}\n.pk-chip button{border:0;background:none;cursor:pointer;color:var(--mut);font-size:15px;line-height:1;padding:0}.pk-chip button:hover{color:var(--red)}\n.pk .pk-in{flex:1;min-width:120px;width:auto;border:0;outline:0;box-shadow:none;padding:4px;background:transparent}\n.pk-menu{border:1px solid #b4bfd0;border-radius:10px;background:#fff;box-shadow:0 12px 30px rgba(16,38,74,.18);max-height:240px;overflow:auto;margin-top:4px;position:absolute;left:0;right:0;z-index:30}\n.pk-item{padding:8px 12px;cursor:pointer;border-bottom:1px solid #f0f2f6;font-size:13.5px}.pk-item small{display:block;color:var(--mut);font-size:11.5px}\n.pk-item:hover,.pk-item.hi{background:#eef2f8}\n.rep-rows{display:grid;gap:8px;margin-bottom:8px}\n.rep-row{display:flex;gap:8px;align-items:center;padding:6px;border:1px solid #dde3ec;border-radius:10px;background:#f7f9fc}\n.rep-row input{flex:1;min-width:140px;padding:6px 10px;border:1px solid #b4bfd0;border-radius:8px;font:inherit;font-size:13.5px}\n.rep-x{border:0;background:none;color:var(--mut);font-size:19px;line-height:1;cursor:pointer;padding:0 6px}.rep-x:hover{color:var(--red)}\n/* tables, tabs, chips */\n.tbl{width:100%;border-collapse:collapse;font-size:14px}\n.tbl th,.tbl td{padding:10px 10px;border-bottom:1px solid #edf0f5;text-align:left;vertical-align:top}\n.tbl th{font:700 10.5px \"Public Sans\",sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--mut)}\n.tbl.click tbody tr{cursor:pointer}.tbl tbody tr:hover td{background:#f6f8fc}\n.tabs{display:flex;gap:4px;flex-wrap:wrap;border-bottom:2px solid #dde3ec;margin:-4px 0 18px}\n.tabs button{border:0;background:none;padding:10px 16px;font:700 13.5px \"Public Sans\",sans-serif;color:var(--mut);cursor:pointer;border-bottom:3px solid transparent;margin-bottom:-2px}\n.tabs button:hover{color:var(--navy)}.tabs button.on{color:var(--navy);border-bottom-color:var(--gold2)}\n.tabs button i,.chip i{font-style:normal;font-size:11px;background:#e4e9f1;border-radius:99px;padding:1px 7px;margin-left:5px}\n.chips{display:flex;flex-wrap:wrap;gap:7px;margin:0 0 14px}\n.chip{font:600 13px \"Public Sans\",sans-serif;padding:6px 14px;background:#fff;color:var(--navy);border:1px solid #b4bfd0;border-radius:99px;cursor:pointer}\n.chip:hover{background:#f3f6fb}.chip.on{background:var(--navy);color:#fff;border-color:var(--navy)}.chip.on i{background:rgba(255,255,255,.2);color:#fff}\n.chips.seg{gap:0}.chips.seg .chip{border-radius:0;margin-left:-1px}.chips.seg .chip:first-child{border-radius:99px 0 0 99px;margin-left:0}.chips.seg .chip:last-child{border-radius:0 99px 99px 0}\n/* record detail */\n.hline{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:4px 0 6px}\n.hnum{font:700 12px \"Public Sans\",sans-serif;letter-spacing:.09em;text-transform:uppercase;color:#6b4e00}\n.htitle,.card h2.htitle{font:600 26px/1.25 \"Source Serif 4\",Georgia,serif;color:var(--navy);margin:0 0 6px;padding:0;border:0}\n.dmeta{color:var(--mut);font-size:13.5px}\n.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:14px 22px;margin:16px 0 0;padding:14px 16px;background:#f4f6fa;border:1px solid #dde3ec;border-radius:12px}\n.facts dt{font:700 10.5px \"Public Sans\",sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--mut);margin-bottom:2px}.facts dd{margin:0;font-size:14px}\n.actionbar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;background:#fbf6e6;border:1px solid #ecd9a0;border-left:4px solid var(--gold2);border-radius:10px;padding:11px 14px;margin-top:16px}\n.nx{font:700 11px \"Public Sans\",sans-serif;letter-spacing:.09em;text-transform:uppercase;color:var(--navy);margin-right:4px}\n.or,.done-note{font-size:13px;color:var(--mut)}.act-in{display:inline-flex;gap:6px;align-items:center}\n.tally{display:inline-flex;gap:6px;align-items:center;font-size:13px;font-weight:600}.tally input{width:70px;padding:6px 8px;border:1px solid #b4bfd0;border-radius:8px;font:inherit}\n.foot{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.audit{font-size:12.5px;color:var(--mut)}\n.section-head,.sub,h3.sub{font:700 11px \"Public Sans\",sans-serif!important;letter-spacing:.09em;text-transform:uppercase;color:var(--navy)!important;margin:22px 0 10px!important;padding-bottom:6px;border-bottom:1px solid #e3e8f0}\n.sec{margin-bottom:20px}\n.prose-box{background:#f7f9fc;border:1px solid #dde3ec;border-left:3px solid var(--navy);border-radius:10px;padding:14px 16px;white-space:pre-wrap;font-size:14px;line-height:1.7}\n.prose-box.pre{font:14.5px/1.7 Georgia,serif}\n.docs-list{display:flex;flex-wrap:wrap;gap:8px}\n.doc-link{display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border:1px solid #b4bfd0;border-radius:99px;background:#f4f7fb;font-size:13.5px;font-weight:600;color:var(--navy)}\n.doc-link:hover{background:#e4ebf6;border-color:var(--navy);text-decoration:none}\n.legacy{margin-top:10px;font-size:13px}.legacy summary{cursor:pointer;color:var(--mut);font-weight:600}\nul.plain{list-style:none;margin:0;padding:0}ul.plain li{padding:8px 0;border-bottom:1px solid #edf0f4;font-size:14px}ul.plain li:last-child{border-bottom:0}\n.amend-item{display:flex;gap:10px;padding:10px 12px;border:1px solid #dde3ec;border-radius:10px;background:#fafbfd;font-size:13.5px;margin-bottom:8px}\n/* progress + history */\n.stepper{list-style:none;display:flex;gap:4px;margin:16px 0;padding:16px 8px 10px;overflow-x:auto;background:#f4f6fa;border:1px solid #dde3ec;border-radius:12px}\n.stepper li{flex:1;min-width:92px;text-align:center;position:relative;font-size:12px;color:#8793a3}\n.stepper li:before{content:\"\";position:absolute;top:14px;left:-50%;width:100%;height:3px;background:#d5dce6}.stepper li:first-child:before{display:none}\n.stepper .dot{position:relative;z-index:1;display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:50%;background:#fff;border:2px solid #c3ccd8;color:var(--mut);font-size:12px;font-weight:700}\n.stepper .lbl{display:block;margin-top:6px;font-weight:600;line-height:1.25}\n.stepper li.done .dot{background:var(--navy);border-color:var(--navy);color:#fff}.stepper li.done:before,.stepper li.now:before{background:var(--navy)}\n.stepper li.now .dot{background:var(--gold2);border-color:var(--gold);color:#2b1e00}.stepper li.now,.stepper li.done{color:var(--navy)}\n.stepper li.end .dot{background:var(--red);border-color:var(--red);color:#fff}.stepper li.end{color:var(--red)}.stepper li.end:before{background:var(--red)}\n.tl-edit{border-left:2px solid var(--navy);margin-left:6px}\n.tl-row{display:flex;gap:10px;align-items:center;padding:9px 4px 9px 16px;border-bottom:1px solid #edf0f4;position:relative}\n.tl-row:last-child{border-bottom:0}.tl-row .dot{position:absolute;left:-6px;width:10px;height:10px;border-radius:50%;background:var(--navy);border:2px solid #fff}\n.tl-t{flex:1;font-size:14px}\n/* overview */\n.hello{display:flex;gap:16px;align-items:center;flex-wrap:wrap}\n.hello .who{display:flex;gap:14px;align-items:center}.hello .who b{display:block;font:600 20px \"Source Serif 4\",serif;color:var(--navy)}\n.hello .who .badge{margin-right:8px}\n.av{width:50px;height:50px;border-radius:50%;background:var(--navy);color:var(--gold2);border:2px solid var(--gold2);display:flex;align-items:center;justify-content:center;font:600 17px \"Source Serif 4\",serif;flex:none}\n.cm-box{margin-left:auto;min-width:250px}.cm-box label{display:block;font:700 11px \"Public Sans\",sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--navy);margin-bottom:5px}\n.cm-info{font-size:13px;margin-top:6px;min-height:20px}\n.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:14px;margin-bottom:18px}\n.stat{background:#fff;border:1px solid var(--rule);border-top:3px solid var(--gold2);border-radius:14px;padding:16px 18px;display:block;color:inherit}\na.stat:hover{box-shadow:0 6px 16px rgba(16,38,74,.12);text-decoration:none}.stat.hot{border-top-color:var(--red);background:#fffafa}\n.stat b{display:block;font:600 34px/1 \"Source Serif 4\",serif;color:var(--navy);margin-bottom:6px}.stat.hot b{color:var(--red)}.stat span{font-size:12.5px;color:var(--mut)}\n.two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}.two>.card{margin-bottom:18px}\n@media(max-width:760px){.two{grid-template-columns:1fr}}\n.qa{display:flex;flex-wrap:wrap;gap:8px}\n.up .when{display:block;font:700 11.5px \"Public Sans\",sans-serif;color:var(--navy);letter-spacing:.04em;text-transform:uppercase}\n/* proposals, process panels */\n.prop{border:1px solid var(--rule);border-left:4px solid var(--navy);border-radius:12px;padding:16px 18px;margin-bottom:14px;background:#fff}\n.prop h3{font-size:17px;margin:8px 0 4px}.prop p{font-size:14px;margin:4px 0 8px}\n.prop-top{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap}\n.prop .row{display:flex;gap:12px;align-items:flex-end;flex-wrap:wrap;margin-top:12px;padding-top:12px;border-top:1px solid #e6eaf0}.prop .row .field{margin:0}\n.proc{border:1px solid #dde3ec;border-left:3px solid var(--navy);background:#fafbfd;padding:14px 16px;margin:12px 0;border-radius:10px}\n.proc-info{font-size:14px;margin-bottom:8px}.proc-note{font-size:12.5px;color:var(--mut);margin:6px 0}\n.proc-row{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin:6px 0}\n.proc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:8px;margin-top:8px}\n.cm-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:14px}\n.cm-card{display:block;border:1px solid var(--rule);border-top:3px solid var(--navy);background:#fff;padding:16px;border-radius:12px;cursor:pointer;color:inherit}\n.cm-card:hover{border-top-color:var(--gold2);box-shadow:0 6px 16px rgba(16,38,74,.12);text-decoration:none}\n.cm-card>b{display:block;font:600 17px \"Source Serif 4\",serif;color:var(--navy);margin-bottom:6px}.cm-card>span{display:block;font-size:13.5px;color:var(--mut)}.cm-card>em{display:inline-block;margin-top:8px}\n.ob{border-top:1px solid #dde3ec;padding:14px 0}.ob:first-of-type{border-top:0}\n.ob-h{display:flex;align-items:center;gap:10px;margin-bottom:8px;font:600 16px \"Source Serif 4\",serif;color:var(--navy)}\n.ob-n{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:50%;background:var(--navy);color:#fff;font:600 12px \"Public Sans\",sans-serif}\n.ob-b details,details.votelog{border:1px solid #dde3ec;border-radius:10px;margin:8px 0;padding:8px 12px;background:#fff}\n.ob-b details>summary,details.votelog>summary{cursor:pointer}\n.plog{border-left:2px solid #dde3ec;margin-left:6px}.pl{display:flex;gap:14px;padding:7px 0 7px 14px;font-size:14px}\n.pt{flex:0 0 78px;color:var(--mut);font-variant-numeric:tabular-nums}\n.ps{display:inline-block;font:700 10.5px \"Public Sans\",sans-serif;text-transform:uppercase;letter-spacing:.05em;color:#6b4e00;margin-right:6px}\n/* dialogs and roll calls */\n.modal-bg{position:fixed;inset:0;background:rgba(9,22,40,.55);display:flex;align-items:center;justify-content:center;z-index:1000;padding:16px}\n.modal{background:#fff;border-top:4px solid var(--gold2);border-radius:14px;width:min(560px,100%);max-height:90vh;overflow:auto;padding:22px 24px;box-shadow:0 20px 60px rgba(0,0,0,.35)}\n.modal h3{font-size:20px;margin:0 0 10px}.vote-modal{width:min(660px,100%)}\n.vote-tools{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}\n.vote-list{border:1px solid #dde3ec;border-radius:10px;max-height:340px;overflow:auto}\n.vote-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 12px;border-bottom:1px solid #eef1f6;font-size:14px}.vote-row:last-child{border-bottom:0}\n.vopts{display:flex;gap:4px}.vopt{position:relative}.vopt input{position:absolute;opacity:0}\n.vopt span{display:inline-block;padding:3px 10px;border:1px solid #c0cada;border-radius:99px;font-size:12.5px;cursor:pointer;color:#475569;background:#fff}\n.vopt input:checked+span{font-weight:700}\n.vopt.yea input:checked+span,.vopt input:checked+span.y{background:#e3f4ea;border-color:#2e7d4f;color:#1b5e3a}\n.vopt.nay input:checked+span,.vopt input:checked+span.n{background:#fdecec;border-color:#a32d2d;color:#8a1f1f}\n.vopt.abstain input:checked+span,.vopt input:checked+span.a{background:#fff3da;border-color:var(--gold);color:#7a5a1a}\n.vopt.absent input:checked+span,.vopt input:checked+span.x{background:#eef1f6;border-color:#8a94a6;color:#475569}\n.vote-need{margin:10px 0;padding:9px 12px;background:#f4f6fa;border-left:3px solid var(--navy);font-size:14px;border-radius:0 8px 8px 0}\n/* drafter */\n.dr-list .row{display:flex;gap:12px;align-items:center;padding:12px 4px;border-bottom:1px solid #edf0f5;flex-wrap:wrap}\n.dr-list .row .t{flex:1;min-width:200px}.dr-list .row b{display:block;color:var(--navy)}.dr-list .row small{color:var(--mut)}\n.dr{margin:0}\n.dr-top{display:flex;gap:10px;align-items:center;flex-wrap:wrap;background:#fff;border:1px solid var(--rule);border-radius:14px 14px 0 0;padding:10px 14px}\n.dr-name{flex:1;min-width:180px;border:1px solid transparent!important;border-radius:8px;font:600 18px \"Source Serif 4\",serif!important;padding:5px 8px!important;background:transparent!important;color:var(--navy)}\n.dr-name:hover,.dr-name:focus{border-color:#c0cada!important;background:#fff!important;outline:0}\n.dr-state{font-size:12.5px;color:var(--mut);min-width:90px;text-align:right}.dr-state.err{color:var(--red)}\n.dr-tabs{display:flex;gap:4px;padding:0 14px;background:#fff;border:1px solid var(--rule);border-top:0}\n.dr-tabs button{border:0;background:none;padding:9px 16px;font:700 13.5px \"Public Sans\",sans-serif;color:var(--mut);cursor:pointer;border-bottom:3px solid transparent}\n.dr-tabs button.on{color:var(--navy);border-bottom-color:var(--gold2)}\n.dr-tool{display:flex;gap:2px;align-items:center;flex-wrap:wrap;background:#edf2fa;border:1px solid var(--rule);border-top:0;padding:6px 10px;position:sticky;top:0;z-index:5}\n.dr-tool button{min-width:32px;height:32px;border:0;background:transparent;border-radius:8px;font:600 14px \"Public Sans\",sans-serif;color:var(--ink);cursor:pointer;padding:0 10px}\n.dr-tool button:hover{background:#dbe4f3}.dr-tool button.on{background:#c7d6ef}\n.dr-tool .sep{width:1px;height:20px;background:#c3cfe3;margin:0 8px}.dr-tool .txt{font-weight:600;font-size:13px}\n.dr-body{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:16px;background:#e9edf3;border:1px solid var(--rule);border-top:0;border-radius:0 0 14px 14px;padding:18px;align-items:start}\n@media(max-width:980px){.dr-body{grid-template-columns:1fr}}\n.dr-paper{background:#fff;max-width:816px;width:100%;margin:0 auto;min-height:720px;box-shadow:0 1px 3px rgba(0,0,0,.2);padding:56px 64px 80px}\n.dr-head{text-align:center;font:700 34px/1 Arial,Helvetica,sans-serif;margin:0 0 6px;color:#111}\n.dr-sub{text-align:center;font-size:12.5px;color:#9ca3af;margin-bottom:22px}\n.dr-pre{font:15px/1.55 \"Courier New\",Courier,monospace;color:#555;margin-bottom:6px;padding:10px 14px;background:#f8f9fa;border-left:3px solid #d1d5db}.dr-pre b{color:#111}\n.dr-enact{text-align:center;font:700 16px \"Courier New\",Courier,monospace;margin:18px 0 12px}\n.ed{outline:none;min-height:420px;font:15px/1.65 \"Courier New\",Courier,monospace;color:#111;caret-color:var(--navy);white-space:pre-wrap;word-break:break-word}\n.ed>div{min-height:1.65em;text-indent:2.4em}.ed>div.cont{text-indent:0}\n.ed .dir{display:inline-block;text-indent:0;margin:2px 0;padding:2px 10px;border-radius:99px;background:#e0e7ff;color:#3730a3;font:600 12px \"Public Sans\",sans-serif;user-select:none;cursor:default}\n.ed .dir.ch{display:block;background:none;border-radius:0;padding:6px 0;margin:10px 0 2px;text-align:center;color:#111;font:700 15px \"Courier New\",monospace;text-transform:uppercase;text-decoration:underline;text-underline-offset:3px}\n.ed .dir.ch i{text-decoration:none;display:inline-block;margin-left:10px}\n.ed .dir i{font-style:normal;margin-left:8px;cursor:pointer;opacity:.6}.ed .dir i:hover{opacity:1}\n.ed.empty>div:first-child:before{content:\"Start typing, or press + Section to add the first numbered section.\";color:#9ca3af}\n.dr-side .card{margin-bottom:12px;padding:16px}\n.dr-side h3{font:700 11.5px \"Public Sans\",sans-serif;text-transform:uppercase;letter-spacing:.08em;color:var(--mut);margin:0 0 10px}\n.dr-prev{background:#e9edf3;border:1px solid var(--rule);border-top:0;border-radius:0 0 14px 14px;padding:18px}\n.dr-foot{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:14px}\n.bar-in-wrap{display:flex;gap:8px}\n";
const MIGOVT_LOGIN_URL = "https://migovt.org/login/";
const SITE_NAME = "Michigan Legislature Dashboard";

/* Every dashboard page. slug = folder under /dashboard/. admin = Speaker, Speaker Pro Tempore, Clerk only.
   coll = the Firestore collection a record-editor page manages. mod = [file, exported function]. */
export const PAGES = {
  overview:   { slug: "",             label: "Overview",         title: "Dashboard",         group: "Dashboard", sub: "Your account, committee assignments and what is coming up.", mod: ["./drafting.js", "overview"] },
  proposals:  { slug: "proposals/",   label: "My proposals",     group: "Dashboard", sub: "Bills and resolutions you have submitted.", mod: ["./drafting.js", "proposals"] },
  drafter:    { slug: "drafter/",     label: "Bill drafter",     group: "Dashboard", sub: "Write bills and resolutions here. Your work saves as you type; submit it when it is ready.", mod: ["./drafting.js", "mountDrafter"] },
  review:     { slug: "review/",      label: "Review proposals", group: "Dashboard", admin: true, sub: "Introduce new bills and refer them to committees. Anything not referred within 10 days goes to the committee the sponsor recommended.", mod: ["./legislative.js", "review"] },

  committees: { slug: "committees/",  label: "Committees",       group: "Legislative process", sub: "Rosters, hearings and the bills in each committee.", mod: ["./legislative.js", "mountCommittees"] },
  sessions:   { slug: "sessions/",    label: "Sessions",         group: "Legislative process", sub: "Regular, special and emergency floor sessions, their agendas and the roll call.", mod: ["./legislative.js", "mountSessions"] },

  bills:       { slug: "bills/",       label: "Bills",            group: "Official record", admin: true, coll: "bills", sub: "Move bills through the process; the timeline and links update themselves.", mod: ["./recordkeeping.js", "bills"] },
  resolutions: { slug: "resolutions/", label: "Resolutions",      group: "Official record", admin: true, coll: "resolutions", sub: "Move resolutions through the process; the timeline updates itself.", mod: ["./recordkeeping.js", "resolutions"] },
  codify:      { slug: "codify/",      label: "MCL placement",    group: "Official record", admin: true, sub: "Place the sections of passed bills in the Michigan Compiled Laws.", mod: ["./recordkeeping.js", "mountCodify"] },
  publicActs:  { slug: "public-acts/", label: "Public Acts",      group: "Official record", admin: true, coll: "publicActs", sub: "Create and edit public acts.", mod: ["./recordkeeping.js", "mountRecords"] },
  constitution:{ slug: "constitution/", label: "Constitution", title: "Constitution of Michigan", group: "Official record", admin: true, sub: "Articles and sections of the Constitution.", mod: ["./recordkeeping.js", "mountConstitution"] },
  mcl:         { slug: "mcl/",         label: "Compiled Laws",    title: "Michigan Compiled Laws", group: "Official record", admin: true, sub: "Chapters and sections of the Michigan Compiled Laws.", mod: ["./recordkeeping.js", "mountMcl"] },
  macRules:    { slug: "mac/",         label: "Administrative Code", group: "Official record", admin: true, coll: "macRules", sub: "Rules in the Michigan Administrative Code.", mod: ["./recordkeeping.js", "mountRecords"] },
  journals:    { slug: "journals/",    label: "Journals",         group: "Official record", admin: true, coll: "journals", sub: "Create and edit journals.", mod: ["./recordkeeping.js", "mountRecords"] },
  calendar:    { slug: "calendar/",    label: "Calendar",         group: "Official record", admin: true, coll: "calendarEvents", sub: "Floor sessions, hearings and committee meetings.", mod: ["./recordkeeping.js", "mountRecords"] },
  audit:       { slug: "audit/",       label: "Audit log",        title: "Audit log", group: "Administration", sub: "Every change, sign-in and page visit.", mod: ["./recordkeeping.js", "mountAudit"] }
};

/* Buttons that change records. On a view-only page they are hidden (and refused if triggered anyway); the Firestore rules enforce the same limits. */
const WRITE_ACTS = new Set(["refer", "veto", "untable", "table", "startEnact", "confirmEnact", "cancelEnact", "report", "pass", "defeat", "addNote", "delHist", "saveNew", "saveDetail", "newItem", "deleteItem",
  "newRec", "editRec", "saveRec", "deleteRec", "newChapter", "editChapter", "saveChapter", "deleteChapter", "newSection", "saveSection", "runAct", "save", "introduce", "reject"]);
function lockPanel(panel) {
  const sweep = () => {
    panel.querySelectorAll("[data-act]").forEach(b => { if (WRITE_ACTS.has(b.dataset.act)) b.hidden = true; });
    panel.querySelectorAll(".form-actions,.actionbar,.prop .row,.inline-add,#saveBar,.rep-x,.pk-chip button").forEach(x => { x.hidden = true; });
    panel.querySelectorAll(".field input,.field select,.field textarea,.rep-row input,.pk-in").forEach(x => { x.disabled = true; });
  };
  new MutationObserver(sweep).observe(panel, { childList: true, subtree: true });
  sweep();
}
const VIEW_NOTE = { bills: " Committee chairs and vice chairs can still record committee action on their own committee's bills.", resolutions: " Committee chairs and vice chairs can still record committee action on their own committee's resolutions." };

function frame() {
  document.head.insertAdjacentHTML("beforeend",
    `<meta name="robots" content="noindex,nofollow"><link rel="icon" type="image/png" href="${SITE}legislature.png">` +
    '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
    '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Public+Sans:wght@400;500;600;700&family=Source+Serif+4:wght@500;600;700&display=swap">');
  const st = document.createElement("style"); st.id = "dash-css"; st.textContent = CSS; document.head.appendChild(st);
  document.body.innerHTML = `<header class="dh"><div class="dh-in"><img src="${SITE}legislature.png" alt=""><b>Michigan Legislature</b><span class="tag">Dashboard</span><span class="sp"></span><span class="who" id="who"></span><a href="${SITE}">Public site</a></div></header><main class="dz"><div id="content"></div></main>`;
}

export async function startDash({ page, render }) {
  const entry = PAGES[page];
  frame();
  document.title = `${entry.title || entry.label} | Legislature Dashboard`;
  const root = document.getElementById("content");
  let acct = null, uid = null, signingIn = false;
  const view = html => { root.innerHTML = html; };

  const ctx = {
    page: entry, label: entry.label,
    get acct() { return acct; }, get uid() { return uid; },
    get isAdmin() { return isAdminRole(acct && acct.role); },
    /* Pages marked admin: true can be opened by every legislator, but only the Speaker's office can change anything on them. */
    get readOnly() { return !!entry.admin && !isAdminRole(acct && acct.role); },
    get panel() { return document.getElementById("panel"); },
    flash(msg, type = "ok") {
      const p = ctx.panel, old = p.querySelector(".flash"); if (old) old.remove();
      if (!msg) return;
      p.insertAdjacentHTML("afterbegin", `<div class="msg ${type} flash">${esc(msg)}</div>`);
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    /* Click delegation for the page's own [data-act] buttons. */
    on(handlers) {
      ctx.panel.addEventListener("click", e => {
        const b = e.target.closest("[data-act]");
        if (!b || !handlers[b.dataset.act]) return;
        if (ctx.readOnly && WRITE_ACTS.has(b.dataset.act)) return ctx.flash("Your role can view this page but not change it.", "warn");
        handlers[b.dataset.act](b);
      });
    }
  };

  const loading = msg => view(`<div class="card signin-card"><div class="skel" style="height:14px;width:60%;margin:0 auto 12px"></div><p class="lead" style="margin:0">${esc(msg)}</p></div>`);

  function renderSignIn(error) {
    document.getElementById("who").textContent = "";
    view(`<div class="card signin-card">
      <h2>Sign in</h2>
      <p class="lead">The dashboard is for members and staff of the Legislature. It uses your MiGOVT account to confirm who you are: you will go to MiGOVT to sign in, then come straight back here.</p>
      ${error ? `<div class="msg err">${esc(error)}</div>` : ""}
      <button class="btn btn-primary" style="width:100%;padding:12px" data-act="signin">Sign in with MiGOVT</button>
      <p class="lead" style="margin:16px 0 0;font-size:12.5px">New here? Signing in creates your account. It will not open the dashboard until the Clerk of the Legislature gives it a legislature role.</p>
    </div>`);
  }
  function renderNoAccess() {
    view(`<div class="card signin-card">
      <h2>You can't open the dashboard yet</h2>
      <p class="lead">Your account (<strong>${esc(acct.name)}</strong>) is a ${esc(acct.role || PUBLIC_ROLE)} account. The dashboard is only for legislators and legislature staff.</p>
      <div class="msg info">If you should have access, ask the Clerk of the Legislature to update your role.</div>
      <button class="btn btn-outline" data-act="signout">Sign out</button>
    </div>`);
  }
  function renderDash() {
    const admin = ctx.isAdmin, groups = {};
    Object.entries(PAGES).forEach(([k, p]) => (groups[p.group] ||= []).push([k, p]));
    document.getElementById("who").innerHTML = `${esc(acct.name)} · ${esc(acct.role)} · <button data-act="signout" style="text-decoration:underline">Sign out</button>`;
    view(`<div class="dash">
      <nav class="dnav">${Object.entries(groups).map(([g, items]) => `<div class="grp">${esc(g)}</div>${items.map(([k, p]) =>
        `<a href="${BASE + p.slug}" class="${k === page ? "on" : ""}">${esc(p.label)}${p.admin && !admin ? ' <span class="vo">view</span>' : ""}</a>`).join("")}`).join("")}</nav>
      <div><div id="panel"></div></div>
    </div>`);
    if (ctx.readOnly) {
      ctx.panel.insertAdjacentHTML("beforebegin", `<div class="msg info" style="margin-bottom:18px"><b>View only.</b> You can look at everything on this page, but only the Speaker, Speaker Pro Tempore and Clerk of the Legislature can make changes here.${esc(VIEW_NOTE[page] || "").replace(/^/, "")}</div>`);
      lockPanel(ctx.panel);
    }
    Promise.resolve(render(ctx)).catch(e => { console.error(e); ctx.panel.innerHTML = '<div class="msg err">Something went wrong loading this page. Reload and try again.</div>'; });
  }

  const actions = {
    signin() { location.href = MIGOVT_LOGIN_URL + "?redirect_uri=" + encodeURIComponent(location.href.split("?")[0].split("#")[0]) + "&site_name=" + encodeURIComponent(SITE_NAME); },
    async signout() { await audit("sign-out", `${acct.name} signed out`); try { sessionStorage.removeItem("dash.in"); } catch { /* ignore */ } setActor(null); await signOut(auth); acct = null; uid = null; renderSignIn(); }
  };
  document.body.addEventListener("click", e => {
    const b = e.target.closest("[data-act]");
    if (b && actions[b.dataset.act] && !(ctx.panel && ctx.panel.contains(b))) actions[b.dataset.act](b);
  });

  /* MiGOVT sends the person back with their identity in the address; that becomes a Firebase account (role "Public Member" until the Clerk changes it). */
  async function migovtSignIn(p) {
    const pin = String(p.pin);
    const authEmail = `${pin}@mipass.legislature.migovt.org`, password = `${pin}-legislature`;
    let cred;
    try { cred = await signInWithEmailAndPassword(auth, authEmail, password); }
    catch (e) {
      if (["auth/invalid-credential", "auth/user-not-found", "auth/invalid-login-credentials"].includes(e.code)) cred = await createUserWithEmailAndPassword(auth, authEmail, password);
      else throw e;
    }
    const ref = doc(db, "accounts", cred.user.uid), snap = await getDoc(ref);
    if (!snap.exists()) await setDoc(ref, { name: p.name, email: p.email || "", role: PUBLIC_ROLE, dob: p.dob || null, robloxUser: p.user || null, committees: [], createdAt: serverTimestamp(), lastLogin: serverTimestamp() });
    else await updateDoc(ref, { lastLogin: serverTimestamp() });
  }

  async function loadAccount(user) {
    uid = user.uid;
    try {
      const snap = await getDoc(doc(db, "accounts", uid));
      if (!snap.exists()) { await signOut(auth); return renderSignIn("We couldn't find your account. Please sign in with MiGOVT again."); }
      acct = snap.data();
    } catch (e) { console.error(e); return renderSignIn("Couldn't load your account. Please try again."); }
    if (acct.role && acct.role !== PUBLIC_ROLE && ROLES.includes(acct.role)) {
      setActor({ uid, name: acct.name, role: acct.role }, page);
      let first = true; try { first = !sessionStorage.getItem("dash.in"); sessionStorage.setItem("dash.in", "1"); } catch { /* ignore */ }
      if (first) audit("sign-in", `${acct.name} signed in as ${acct.role}`);
      renderDash();
      audit("view", `Opened ${entry.title || entry.label}`);
    } else renderNoAccess();
  }

  const qs = new URLSearchParams(location.search);
  const ret = qs.get("mipass_pin") && qs.get("mipass_name")
    ? { pin: qs.get("mipass_pin"), name: qs.get("mipass_name"), dob: qs.get("mipass_dob"), user: qs.get("mipass_user"), email: qs.get("mipass_email") } : null;
  if (ret) { signingIn = true; history.replaceState({}, "", location.pathname); }   // keep the PIN out of the address bar

  loading(ret ? "Signing you in…" : "Checking your sign-in…");
  onAuthStateChanged(auth, async user => {
    if (signingIn) return;
    user ? await loadAccount(user) : renderSignIn();
  });
  if (ret) {
    try { await migovtSignIn(ret); signingIn = false; await loadAccount(auth.currentUser); }
    catch (e) {
      console.error(e); signingIn = false;
      renderSignIn(e.code === "auth/email-already-in-use" ? "This MiGOVT account is already linked to a different sign-in. Contact the Clerk of the Legislature."
        : e.code === "permission-denied" || (e.message || "").includes("permissions") ? "Your account couldn't be created. Make sure the Firestore rules have been published."
        : "Sign-in failed. Please try again.");
    }
  }
}

/* Each page's index.html calls start("<page key>"); the page's code is loaded on demand. */
const BUILD = "20261210a";
/* A syntax error inside any file a page loads is reported without a file name. Load each shared file on its own to find the one that is damaged. */
async function diagnose(first) {
  const lines = [];
  for (const f of ["bill-docs.js", "legislative.js", "drafting.js", "recordkeeping.js"]) {
    let note = "";
    try { const r = await fetch(new URL("./" + f, import.meta.url) + "?t=" + Date.now(), { cache: "no-store" }), t = await r.text(); note = `${r.status}, ${t.length} characters, starts "${t.slice(0, 24).replace(/\s+/g, " ")}"`; } catch { note = "could not be fetched"; }
    try { await import("./" + f + "?probe=" + Date.now()); lines.push(`${f}: OK (${note})`); } catch (e) { lines.push(`${f}: FAILED with "${e.message}" (${note})`); }
  }
  return `A shared file could not be read (${first.message}). ` + lines.join(" | ");
}
export const start = page => startDash({ page, render: async ctx => { const [file, fn] = PAGES[page].mod; let m; try { m = await import(file + "?v=" + BUILD); } catch (e) { throw e instanceof SyntaxError ? new Error(await diagnose(e)) : e; }
      if (typeof m[fn] !== "function") throw new Error(file + " is out of date (missing " + fn + "; found: " + Object.keys(m).join(", ") + "). Re-upload it to /dashboard/shared/ and hard-refresh."); return m[fn](ctx); } });
