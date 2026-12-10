/* ============================================================================
   Public record browser for the Michigan Legislature site (the one helper the public pages share, next to shell.js).
   - Reads records from Firestore (project legislature-53807, public read) and shows a searchable list with a detail view.
   - startBrowser(config) drives Bills, Resolutions, Public Acts, Administrative Code and Journals.
   - startLaw({ mode }) drives the Michigan Compiled Laws ("mcl") and the Constitution ("constitution").
   Each page is a banner plus <div id="filters"></div><div id="content"></div> and a short module script.
   ============================================================================ */
import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-auth.js";
import { getFirestore, doc, getDoc, getDocs, collection, query, where, orderBy, limit, startAfter } from "https://www.gstatic.com/firebasejs/11.0.0/firebase-firestore.js";

export const SITE = "https://legislature.migovt.org/";
const app = getApps().length ? getApp() : initializeApp({
  apiKey: "AIzaSyAsKLywhp_-JI6cccQHxs5gYicjKMXY0QE", authDomain: "legislature-53807.firebaseapp.com", projectId: "legislature-53807",
  storageBucket: "legislature-53807.firebasestorage.app", messagingSenderId: "678393027963", appId: "1:678393027963:web:a55088150ea412f335b1de"
});
export const db = getFirestore(app);
export const auth = getAuth(app);
export { doc, getDoc, getDocs, collection, query, where, orderBy, limit, startAfter, onAuthStateChanged };

/* ---------------------------------------------------------------- helpers */
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const asList = v => Array.isArray(v) ? v.filter(x => x !== "" && x != null) : typeof v === "string" ? v.split(/\r?\n/).map(s => s.trim()).filter(Boolean) : [];
export const natCompare = (a, b) => String(a ?? "").localeCompare(String(b ?? ""), undefined, { numeric: true });
export const normSearch = s => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
export const fmtDate = iso => { const d = new Date(String(iso || "").slice(0, 10) + "T12:00:00"); return isNaN(d) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); };
export const todayISO = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const safeUrl = u => { try { const x = new URL(String(u).trim()); return /^https?:$/.test(x.protocol) ? x.href : ""; } catch { return ""; } };
export const docEmbed = (label, url) => { const u = safeUrl(url); return u ? `<a class="br-doc" href="${esc(u)}" target="_blank" rel="noopener">${esc(label)} &nearr;</a>` : ""; };
export const docVersionLinks = links => asList(links).map(l => l && l.id ? `<a class="br-doc" href="${SITE}document/#${esc(l.id)}">${esc(l.label || l.id)}</a>` : "").join("");
export function badgeClass(s) {
  const v = String(s || "").toLowerCase();
  if (/^(enacted|adopted|in effect|passed|active|regular)$/.test(v)) return "g";
  if (/^(awaiting governor|floor vote|pending|special|amended|submitted|tabled|in committee|introduced)$/.test(v)) return "a";
  if (/^(defeated|vetoed|repealed|rejected|emergency|rescinded)$/.test(v)) return "r";
  return "n";
}
const badge = s => s ? `<span class="br-b ${badgeClass(s)}">${esc(s)}</span>` : "";
/* Statute text: indent (a), (i), 1) and a) levels. */
const indent = l => { const t = l.trim(); return /^\([a-z]\)/.test(t) ? 1 : /^\([ivxlcdm]+\)/i.test(t) ? 2 : /^\d+\)/.test(t) ? 3 : /^[a-z]\)/.test(t) ? 4 : 0; };
/* Turn citations in already-escaped text into links: MCL 750.13 (and "MCL 750.1, 750.2 and 750.3"), 2026 PA 15, R 1.1.
   `known` (optional) is a Set of MCL cites that exist; when given, only those are linked. */
const MCLC = "\\d+[A-Za-z]*\\.\\d+[A-Za-z]*";
const MCL_RE = new RegExp("\\bMCL\\s+" + MCLC + "(?:\\([A-Za-z0-9]+\\))*(?:(?:\\s*,\\s*(?:and\\s+|or\\s+)?|\\s+(?:to|through|and|or)\\s+)" + MCLC + "(?:\\([A-Za-z0-9]+\\))*)*", "g");
export const linkCites = (html, known) => String(html)
  .replace(MCL_RE, m => m.replace(new RegExp("(MCL\\s+)?(" + MCLC + ")(?:\\([A-Za-z0-9]+\\))*", "g"), (all, pre, cite) =>
    known && !known.has(cite) ? all : `<a class="br-cite" href="/mcl/#${cite}">${all}</a>`))
  .replace(/\b(\d{4})\s+PA\s+(\d+)\b/g, (m, y, n) => `<a class="br-cite" href="/public-acts/#${y}-${n}">${m}</a>`)
  .replace(/\bR\s+(\d+\.\d+[a-z]*)\b/g, (m, r) => `<a class="br-cite" href="/mac/#${encodeURIComponent("R " + r)}">${m}</a>`);
export const lawText = (text, known) => String(text || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => `<div style="margin-left:${indent(l) * 25}px;margin-bottom:6px">${linkCites(esc(l), known)}</div>`).join("");

const CSS = `
.br-bar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:4px 0 20px}
.br-bar input,.br-bar select{font:inherit;font-size:15px;padding:11px 18px;border:1px solid var(--rule);border-radius:99px;background:#fff;color:#1c2636}
.br-bar input{flex:1;min-width:240px}.br-bar input:focus,.br-bar select:focus{outline:2px solid var(--gold2);outline-offset:1px}
.br-bar .go{font:700 14.5px inherit;padding:11px 24px;border-radius:99px;border:1px solid var(--navy);background:var(--navy);color:#fff;cursor:pointer}
.br-count{font-size:13px;color:#5d6b80;margin:0 0 12px}
.br-list{display:grid;gap:12px}
.br-item{display:block;background:#fff;border:1px solid var(--rule);border-radius:18px;padding:16px 22px;color:inherit;transition:box-shadow .15s,border-color .15s}
.br-item:hover{border-color:var(--navy);box-shadow:0 8px 22px rgba(16,38,74,.1);text-decoration:none}
.br-top{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:4px}
.br-n{font:700 12px var(--ui,inherit);letter-spacing:.08em;text-transform:uppercase;color:var(--gold)}
.br-name{font:600 17px/1.35 "Source Serif 4",Georgia,serif;color:var(--navy)}
.br-meta{font-size:13px;color:#5d6b80;margin-top:3px}
.br-b{display:inline-block;font:700 11px inherit;letter-spacing:.04em;padding:3px 11px;border-radius:99px;background:#e8edf5;color:#34465f}
.br-b.g{background:#dcf1e5;color:#17583a}.br-b.a{background:#fbefcf;color:#6d4b00}.br-b.r{background:#f9dede;color:#8c2222}.br-b.n{background:#dbe5f5;color:var(--navy)}
.br-empty{padding:40px 0;text-align:center;color:#5d6b80}
.br-skel{background:linear-gradient(90deg,#edf0f5,#dde3ec,#edf0f5);background-size:200% 100%;border-radius:14px;height:76px;animation:brsk 1.2s infinite}@keyframes brsk{to{background-position:-200% 0}}
.br-back{display:inline-block;font-weight:600;font-size:14px;margin-bottom:14px;color:var(--navy)}
.br-card{background:#fff;border:1px solid var(--rule);border-radius:20px;padding:28px 32px}
.br-card h2.t{font:600 28px/1.25 "Source Serif 4",Georgia,serif;color:var(--navy);margin:6px 0 8px}
.br-sub{color:#5d6b80;font-size:14.5px}
.br-h{font:700 11px inherit;letter-spacing:.1em;text-transform:uppercase;color:var(--navy);margin:26px 0 10px;padding-bottom:7px;border-bottom:1px solid #e3e8f0}
.br-prose{background:#f7f9fc;border:1px solid #e0e6ef;border-left:3px solid var(--navy);border-radius:12px;padding:14px 18px;white-space:pre-wrap;line-height:1.7}
.br-law{line-height:1.7;font-size:16px}.br-cite{color:var(--navy);text-decoration:underline;text-decoration-color:#b8892b;text-underline-offset:3px;font-weight:600}.br-cite:hover{background:#f4ecd8}
.br-docs{display:flex;gap:8px;flex-wrap:wrap}
.br-doc{display:inline-flex;padding:8px 16px;border:1px solid #aab6c8;border-radius:99px;background:#f4f7fb;font-size:14px;font-weight:600;color:var(--navy)}
.br-doc:hover{background:#e4ebf6;border-color:var(--navy);text-decoration:none}
.br-kv{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px 24px;margin:16px 0 0;padding:16px 18px;background:#f4f6fa;border:1px solid #dde3ec;border-radius:14px}
.br-kv dt{font:700 10.5px inherit;letter-spacing:.08em;text-transform:uppercase;color:#5d6b80}.br-kv dd{margin:2px 0 0}
.br-trk{display:flex;margin:12px 0 4px;padding:16px 8px 8px;background:#f4f6fa;border:1px solid #dde3ec;border-radius:14px;overflow-x:auto}
.br-st{flex:1;min-width:96px;text-align:center;position:relative;font-size:12px;color:#8793a3}
.br-st:before{content:"";position:absolute;top:14px;left:-50%;width:100%;height:3px;background:#d5dce6}.br-st:first-child:before{display:none}
.br-st i{position:relative;z-index:1;display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;border-radius:50%;background:#fff;border:2px solid #c3ccd8;font:700 12px inherit;font-style:normal;color:#5d6b80}
.br-st span{display:block;margin-top:6px;font-weight:600}
.br-st.done i{background:var(--navy);border-color:var(--navy);color:#fff}.br-st.done:before,.br-st.cur:before{background:var(--navy)}.br-st.done,.br-st.cur{color:var(--navy)}
.br-st.cur i{background:var(--gold2);border-color:var(--gold);color:#2b1e00}
.br-st.fail i{background:#a32d2d;border-color:#a32d2d;color:#fff}.br-st.fail{color:#a32d2d}.br-st.fail:before{background:#a32d2d}.br-st.warn i{background:#d9a21b;border-color:#b8892b;color:#2b1e00}
.br-printdoc{display:none}
@page{size:letter;margin:.8in .9in .9in}
@media print{
  body :not(.br-printdoc):not(:has(.br-printdoc)):not(.br-printdoc *){display:none!important}
  html,body{background:#fff!important}
  .br-lay,.br-card{display:block!important;border:0!important;padding:0!important;margin:0!important;box-shadow:none!important;background:#fff!important;max-width:none!important;width:auto!important}
  .br-printdoc{display:block!important;color:#000;font:12pt/1.55 "Times New Roman",Times,"Liberation Serif",serif}
  .pd-head{text-align:center;margin-bottom:14pt}.pd-state{font-size:9.5pt;letter-spacing:.32em;text-transform:uppercase}
  .pd-name{font-size:21pt;font-weight:700;letter-spacing:.06em;text-transform:uppercase;margin:2pt 0 6pt}
  .pd-rule{border-top:2.2pt solid #000;border-bottom:.7pt solid #000;height:3pt}
  .pd-book{font-size:10.5pt;letter-spacing:.2em;text-transform:uppercase;margin-top:6pt;font-variant:small-caps}
  .pd-where{font-size:10.5pt;text-transform:uppercase;letter-spacing:.08em;color:#222;margin:18pt 0 2pt}
  .pd-cite{font-size:22pt;font-weight:700;line-height:1.15}
  .pd-cap{font-size:13pt;font-style:italic;margin:3pt 0 14pt;padding-bottom:9pt;border-bottom:.7pt solid #000}
  .pd-text{text-align:justify;hyphens:auto}.pd-text div{margin-bottom:7pt!important;orphans:3;widows:3}
  .pd-part{margin-top:18pt;break-inside:avoid}.pd-ph{font-size:10pt;font-weight:700;letter-spacing:.18em;text-transform:uppercase;border-bottom:.7pt solid #000;padding-bottom:2pt;margin-bottom:6pt}
  .pd-ol{margin:0;padding-left:20pt;font-size:11pt}.pd-ol li{margin-bottom:3pt}.pd-list{font-size:11pt;margin:0}
  .pd-t{width:100%;border-collapse:collapse;font-size:10.5pt}.pd-t th{text-align:left;border-bottom:.7pt solid #000;padding:2pt 6pt 3pt 0;font-size:9.5pt;letter-spacing:.08em;text-transform:uppercase}.pd-t td{padding:3pt 6pt 3pt 0;border-bottom:.3pt solid #999;vertical-align:top}
  .pd-foot{margin-top:26pt;border-top:.7pt solid #000;padding-top:5pt;font-size:9pt;text-align:center;color:#222}.pd-sim{margin-top:3pt;font-size:8pt;font-style:italic;color:#444}
}
@page{@top-center{content:"MICHIGAN LEGISLATURE";font:8pt "Times New Roman",serif;letter-spacing:.2em;color:#444}@bottom-center{content:"Page " counter(page) " of " counter(pages);font:9pt "Times New Roman",serif;color:#333}}
.br-tabs{display:flex;gap:2px;border-bottom:2px solid var(--navy);margin:20px 0 18px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none}.br-tabs::-webkit-scrollbar{display:none}.br-tabs button{font:600 14.5px inherit;border:0;background:none;padding:10px 16px;cursor:pointer;color:#5d6b80;border-bottom:3px solid transparent;white-space:nowrap}.br-tabs button:hover{color:var(--navy)}.br-tabs button.on{color:var(--navy);border-bottom-color:var(--gold2,#c8a24a)}.br-tabs i{font-style:normal;font-size:12px;background:#e6ebf3;color:#43526b;border-radius:99px;padding:1px 8px;margin-left:6px}
.br-pane{display:none}.br-pane.on{display:block}.br-lst{width:100%;border-collapse:collapse;font-size:14.5px}.br-lst th{text-align:left;font:700 11px inherit;letter-spacing:.1em;text-transform:uppercase;color:#5d6b80;padding:8px 12px;border-bottom:2px solid #dde3ec}.br-lst td{padding:11px 12px;border-bottom:1px solid #eef1f6;vertical-align:top}.br-lst tr:hover td{background:#f8fafd}.br-none{color:#8793a3;padding:6px 0}.br-notes{white-space:pre-wrap;font-size:15px;line-height:1.65}
.br-tl{border-left:2px solid var(--navy);margin-left:6px}
.br-tl div{position:relative;padding:8px 0 8px 18px;font-size:14.5px}.br-tl div:before{content:"";position:absolute;left:-7px;top:15px;width:10px;height:10px;border-radius:50%;background:#fff;border:2px solid var(--navy)}.br-tl div.last:before{background:var(--gold2);border-color:var(--gold)}
.br-note{margin:10px 0;padding:11px 14px;border-radius:12px;background:#fdf5df;border:1px solid #e8d08b;color:#6d4b00;font-size:14px}
.br-am{display:flex;gap:10px;padding:10px 14px;border:1px solid #dde3ec;border-radius:12px;margin-bottom:8px;font-size:14.5px}
.br-feat{display:flex;align-items:center;gap:16px;background:linear-gradient(135deg,#0e2145,#091628);color:#fff;border-radius:18px;padding:20px 26px;margin-bottom:24px}
.br-feat:hover{text-decoration:none;box-shadow:0 10px 26px rgba(16,38,74,.25)}
.br-feat b{font:600 20px "Source Serif 4",serif;display:block}.br-feat span{font-size:13.5px;color:#c5d3e8}.br-feat em{margin-left:auto;font-style:normal;font-weight:700;color:#e8c777}
.br-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
.br-ch{display:flex;gap:14px;align-items:flex-start;background:#fff;border:1px solid var(--rule);border-radius:18px;padding:16px 20px;color:inherit}
.br-ch:hover{border-color:var(--navy);box-shadow:0 8px 22px rgba(16,38,74,.1);text-decoration:none}
.br-ch .num{flex:none;min-width:54px;height:54px;padding:0 8px;border-radius:12px;background:var(--navy);color:var(--gold2);font:600 16px "Source Serif 4",serif;display:flex;align-items:center;justify-content:center}
.br-ch b{display:block;font-size:15px;color:#1c2636}.br-ch small{color:#5d6b80}
.br-tbl{background:#fff;border:1px solid var(--rule);border-radius:18px;overflow:hidden}
.br-row{display:grid;grid-template-columns:170px 1fr;border-bottom:1px solid #eef1f6;color:inherit}.br-row:last-child{border-bottom:0}.br-row:hover{background:#f6f8fc;text-decoration:none}
.br-row .c{padding:12px 18px;font-weight:700;color:var(--navy);background:#fafbfd;border-right:1px solid #eef1f6;font-size:14px}.br-row .t{padding:12px 18px;font-size:14.5px}
@media(max-width:700px){.br-row{grid-template-columns:1fr}.br-row .c{border-right:0}.br-card{padding:20px}}
.br-lay{display:grid;grid-template-columns:1fr 250px;gap:24px;align-items:start}@media(max-width:860px){.br-lay{grid-template-columns:1fr}}
.br-side{background:#fff;border:1px solid var(--rule);border-radius:18px;overflow:hidden}.br-side h4{margin:0;padding:10px 16px;background:var(--navy);color:#fff;font:700 12px inherit}
.br-side a{display:block;padding:11px 16px;border-bottom:1px solid #eef1f6;font-size:14px;color:#1c2636}.br-side a:last-child{border-bottom:0}.br-side a:hover{background:#f4f7fb;text-decoration:none}
.br-acts{display:flex;gap:10px;margin-top:22px;flex-wrap:wrap}
.br-btn{font:700 13.5px inherit;padding:9px 20px;border-radius:99px;border:1px solid #aab6c8;background:#fff;color:var(--navy);cursor:pointer}.br-btn:hover{background:#eef2f8}
`;
export function injectStyles() { if (document.getElementById("br-css")) return; const s = document.createElement("style"); s.id = "br-css"; s.textContent = CSS; document.head.appendChild(s); }

const skeleton = () => Array.from({ length: 6 }, () => '<div class="br-skel" style="margin-bottom:12px"></div>').join("");
const empty = msg => `<div class="br-empty">${msg}</div>`;

/* ---------------------------------------------------------------- generic list + detail browser */
export async function startBrowser(cfg) {
  injectStyles();
  const content = document.getElementById("content"), bar = document.getElementById("filters");
  content.innerHTML = skeleton();
  let rows = [];
  try { rows = (await getDocs(collection(db, cfg.collection))).docs.map(d => ({ _id: d.id, ...d.data() })); }
  catch (e) { console.error(e); content.innerHTML = empty("These records couldn't be loaded right now. Please try again shortly."); return; }

  const idOf = cfg.idOf || (r => r._id);
  const byId = {}; rows.forEach(r => { byId[String(idOf(r))] = r; });
  const sort = cfg.sort || ((a, b) => natCompare(idOf(b), idOf(a)));
  const defs = (cfg.filters || []).map((f, i) => ({ ...f, id: "flt" + i, options: f.options || [...new Set(rows.map(f.get).filter(Boolean))].sort(natCompare) }));
  bar.className = "br-bar";
  bar.innerHTML = `<input id="q" type="search" placeholder="${esc(cfg.placeholder || "Search…")}" autocomplete="off" aria-label="Search">` +
    defs.map(f => `<select id="${f.id}" aria-label="${esc(f.label)}"><option value="">${esc(f.label)}</option>${f.options.map(o => `<option value="${esc(o)}">${esc(o)}</option>`).join("")}</select>`).join("");

  const filtered = () => {
    const terms = bar.querySelector("#q").value.trim().split(/\s+/).map(normSearch).filter(Boolean);
    return rows.filter(r => {
      for (const f of defs) { const v = bar.querySelector("#" + f.id).value; if (v && String(f.get(r) || "").toLowerCase() !== v.toLowerCase()) return false; }
      if (!terms.length) return true;
      const hay = normSearch(cfg.searchText(r));
      return terms.every(t => hay.includes(t));
    }).sort(sort);
  };
  function showList() {
    bar.hidden = false;
    const data = filtered();
    if (!rows.length) { content.innerHTML = empty(cfg.emptyText || "Nothing has been published here yet."); return; }
    if (!data.length) { content.innerHTML = empty("Nothing matched your search."); return; }
    content.innerHTML = `<div class="br-count">${data.length} ${esc(cfg.noun)}${data.length === 1 ? "" : "s"}</div><div class="br-list">` + data.map(r => {
      const v = cfg.row(r);
      return `<a class="br-item" href="#${encodeURIComponent(idOf(r))}"><div class="br-top"><span class="br-n">${esc(v.num)}</span>${badge(v.badge)}</div><div class="br-name">${esc(v.name)}</div>${v.meta ? `<div class="br-meta">${esc(v.meta)}</div>` : ""}</a>`;
    }).join("") + "</div>";
  }
  function route() {
    const r = byId[decodeURIComponent(location.hash.replace(/^#/, ""))];
    if (r) { bar.hidden = true; content.innerHTML = `<a class="br-back" href="#">&larr; Back to ${esc(cfg.back)}</a><div class="br-card">${cfg.detail(r, { byId, rows })}</div>`; }
    else showList();
    window.scrollTo(0, 0);
  }
  bar.addEventListener("input", () => { if (location.hash) history.replaceState(null, "", location.pathname + location.search); showList(); });
  window.addEventListener("hashchange", route);
  route();
}

const timeline = hist => `<div class="br-tl">${hist.length ? hist.map((h, i) => `<div class="${i === hist.length - 1 ? "last" : ""}">${esc(h)}</div>`).join("") : '<div style="color:#8793a3">No history available.</div>'}</div>`;

/* ---------------------------------------------------------------- Bills and Resolutions */
export const BILL_STATUSES = ["Introduced", "In committee", "Floor vote", "Awaiting governor", "Enacted", "Tabled", "Defeated", "Vetoed", "Repealed"];
export const RES_STATUSES = ["Introduced", "In committee", "Floor vote", "Adopted", "Tabled", "Defeated"];
const lc = s => String(s || "").toLowerCase();

export function billsConfig(kind) {
  const res = kind === "resolution", word = res ? "Resolution" : "Bill";
  const steps = res ? ["Introduced", "In committee", "Floor vote", "Adopted"] : ["Introduced", "In committee", "Floor vote", "Awaiting governor", "Enacted"];
  const num = r => `${word} No. ${r.number}` + (!res && ["enacted", "repealed"].includes(lc(r.status)) && r.paNumber ? ` (Public Act ${r.paNumber})` : "");
  const st = (cls, mark, label) => `<div class="br-st ${cls}"><i>${mark}</i><span>${label}</span></div>`;

  function tracker(r) {
    const s = lc(r.status), first = st("done", "&#10003;", "Introduced");
    if (s === "defeated") return `<div class="br-trk">${first}${st("fail", "&times;", "Defeated")}</div>`;
    if (s === "vetoed") return `<div class="br-trk">${first}${st("fail", "&times;", "Vetoed")}</div>`;
    if (s === "tabled") return `<div class="br-trk">${first}${st("warn", "!", "Tabled")}</div>`;
    if (s === "repealed") return `<div class="br-trk">${st("done", "&#10003;", "Enacted")}${st("fail", "&times;", "Repealed")}</div>`;
    const cur = steps.findIndex(x => lc(x) === s), last = steps.length - 1, finished = cur === last;
    return `<div class="br-trk">${steps.map((x, i) => { const c = i < cur || (finished && i === cur) ? "done" : i === cur ? "cur" : ""; return st(c, c === "done" ? "&#10003;" : i + 1, x); }).join("")}</div>`;
  }
  function amendments(r, ctx) {
    const items = asList(r.amendatoryBills).map(e => {
      const m = e.match(/^(\d+)\s*([A-Za-z])$/); if (!m) return "";
      const n = m[1], sfx = m[2].toUpperCase(), other = ctx.byId[n];
      if (sfx === "B") return `<div class="br-am"><span class="br-b a">Pending</span><span>Bill No. ${esc(n)} has been introduced to amend this act. <a href="#${n}">View bill &rarr;</a></span></div>`;
      if (sfx === "A") { const pa = other && other.paNumber; return `<div class="br-am"><span class="br-b g">Enacted</span><span>This act has been amended by Bill No. ${esc(n)}${pa ? ` (Public Act ${esc(pa)})` : ""}. ${pa ? `<a href="${SITE}public-acts/#${esc(pa)}">View amending act &rarr;</a>` : `<a href="#${n}">View bill &rarr;</a>`}</span></div>`; }
      if (sfx === "R") return `<div class="br-am"><span class="br-b r">Repealed</span><span>This act has been repealed by Bill No. ${esc(n)}. <a href="#${n}">View bill &rarr;</a></span></div>`;
      return "";
    }).join("");
    return items;
  }
  function docs(r, hasAmend) {
    let h = docVersionLinks(r.docLinks) + docEmbed("Introduced text", r.driveUrl);
    const subs = asList(r.substituteUrls); subs.forEach((u, i) => { h += docEmbed(`Substitute${subs.length > 1 ? ` (${i + 1})` : ""}`, u); });
    if (r.enrolledUrl) { h += docEmbed(res ? "Adopted text" : "Enrolled text", r.enrolledUrl); if (hasAmend) h += '<div class="br-note" style="flex-basis:100%">This enrolled text reflects the act as originally passed. It may be outdated due to the amendments listed below.</div>'; }
    return h || '<span style="color:#8793a3">No documents available.</span>';
  }
  return {
    collection: res ? "resolutions" : "bills", back: res ? "Resolutions" : "Bills", noun: res ? "resolution" : "bill",
    placeholder: res ? "Search by resolution number, title, or sponsor…" : "Search by bill number, public act, title, or sponsor…",
    idOf: r => String(r.number ?? r._id), sort: (a, b) => Number(b.number) - Number(a.number),
    filters: [{ label: "All statuses", get: r => r.status, options: res ? RES_STATUSES : BILL_STATUSES }, { label: "All committees", get: r => r.committee }],
    searchText: r => [r.number, r.paNumber, r.title, r.status, r.committee, r.sponsors, r.description].join(" "),
    row: r => ({ num: num(r), badge: r.status, name: String(r.title || "").toUpperCase(), meta: [r.committee, r.sponsors].filter(Boolean).join(" · ") }),
    detail: (r, ctx) => {
      const am = res ? "" : amendments(r, ctx), hist = asList(r.history);
      return `<div class="br-n">${esc(num(r))}</div><h2 class="t">${esc(r.title)}</h2>
        <div class="br-sub">${r.sponsors ? `<b>Sponsors:</b> ${esc(r.sponsors)}` : ""}${r.introducedDate ? `${r.sponsors ? " · " : ""}Introduced ${esc(fmtDate(r.introducedDate))}` : ""}${!res && r.paNumber ? ` · <a href="${SITE}public-acts/#${esc(r.paNumber)}">Public Act ${esc(r.paNumber)}</a>` : ""}</div>
        <div class="br-h" style="margin-top:20px">Status</div>${tracker(r)}
        ${r.committee ? `<div class="br-sub" style="margin-top:12px">Committee: <b>${esc(r.committee)}</b></div>` : ""}
        ${r.description ? `<div class="br-h">Description</div><div class="br-prose">${esc(r.description)}</div>` : ""}
        <div class="br-h">Documents</div><div class="br-docs">${docs(r, !!am)}</div>
        ${am ? `<div class="br-h">Amendments to this act</div>${am}` : ""}
        <div class="br-h">Legislative timeline</div>${timeline(hist)}`;
    }
  };
}

/* ---------------------------------------------------------------- simple record pages (public acts, MAC, journals) */
export function docConfig(s) {
  const bf = s.badge === false ? null : (s.badge || "status");
  return {
    collection: s.collection, back: s.back, noun: s.noun, placeholder: s.placeholder, idOf: s.idOf, sort: s.sort, filters: s.filters,
    searchText: r => [s.num(r), s.name(r), r.status, r.description, r.text, ...(s.searchKeys || []).map(k => r[k])].join(" "),
    row: r => ({ num: s.num(r), badge: bf ? r[bf] : "", name: s.name(r), meta: s.meta ? s.meta(r) : "" }),
    detail: (r, ctx) => {
      const kv = (s.fields || []).map(f => { const v = r[f.key]; return v === undefined || v === null || v === "" ? "" : `<div><dt>${esc(f.label)}</dt><dd>${esc(f.type === "date" ? fmtDate(v) : v)}</dd></div>`; }).join("");
      const hist = asList(r.history);
      return `<div class="br-n">${esc(s.num(r))}</div><h2 class="t">${esc(s.name(r))}</h2>${bf && r[bf] ? badge(r[bf]) : ""}
        ${kv ? `<dl class="br-kv">${kv}</dl>` : ""}${s.extra ? s.extra(r, ctx) : ""}
        ${r.description ? `<div class="br-h">Summary</div><div class="br-prose">${esc(r.description)}</div>` : ""}
        ${r.text ? `<div class="br-h">Text</div><div class="br-law">${lawText(r.text)}</div>` : ""}
        ${r.driveUrl ? `<div class="br-h">Document</div><div class="br-docs">${docEmbed(s.docLabel || "Open the full document", r.driveUrl)}</div>` : ""}
        ${s.history !== false && hist.length ? `<div class="br-h">History</div>${timeline(hist)}` : ""}`;
    }
  };
}

/* ---------------------------------------------------------------- Michigan Compiled Laws and the Constitution */
export async function startLaw({ mode }) {
  injectStyles();
  const constMode = mode === "constitution";
  const content = document.getElementById("content"), bar = document.getElementById("filters");
  content.innerHTML = skeleton();
  const chapters = {}, sections = {};
  try {
    (await getDocs(collection(db, "mclChapters"))).docs.forEach(d => { const x = d.data(), c = String(x.cite || d.id); chapters[c] = { ...x, cite: c }; });
    (await getDocs(collection(db, "mclSections"))).docs.forEach(d => { const x = d.data(), c = String(x.cite || d.id); sections[c] = { ...x, cite: c, chapter: String(x.chapter || c.split(".")[0]) }; });
  } catch (e) { console.error(e); content.innerHTML = empty("This couldn't be loaded right now. Please try again shortly."); return; }
  let acts = [];
  try { acts = (await getDocs(collection(db, "publicActs"))).docs.map(d => ({ id: d.id, ...d.data() })); } catch (e) { console.error(e); }
  const isConst = c => !!chapters[c] && chapters[c].kind === "constitution";
  const inMode = c => isConst(c) === constMode;
  const chList = Object.keys(chapters).filter(inMode).sort(natCompare);
  const secList = Object.keys(sections).filter(s => inMode(sections[s].chapter)).sort(natCompare);
  const roman = c => (chapters[c] && chapters[c].article) || c;
  const chTitle = c => (chapters[c] && chapters[c].title) || "";
  const secsOf = c => secList.filter(s => sections[s].chapter === c);
  const secNum = cite => { const last = cite.split(".").pop(), n = parseInt(last, 10); return isNaN(n) ? last : String(n); };
  const label = cite => { const c = sections[cite] ? sections[cite].chapter : cite.split(".")[0]; return isConst(c) ? `Art. ${roman(c)}, § ${secNum(cite)}` : `MCL ${cite}`; };
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const homeName = constMode ? "Constitution" : "Compiled Laws";

  bar.className = "br-bar";
  bar.innerHTML = `<input id="q" type="search" placeholder="${constMode ? "Try “Article V”, “governor”, or “1963”…" : "Try “750.32”, “firearms”, or a chapter title…"}" autocomplete="off" aria-label="Search"><button class="go" id="go" type="button">Look up</button>`;

  const crumbs = parts => `<div class="br-sub" style="margin-bottom:14px"><a href="#">${homeName}</a>${parts.map(p => ` / ${p.href != null ? `<a href="#${p.href}">${p.label}</a>` : `<b>${p.label}</b>`}`).join("")}</div>`;
  const chapterCard = c => { const k = isConst(c); return `<a class="br-ch" href="#${esc(c)}"><div class="num">${esc(k ? roman(c) : c)}</div><div><b>${esc(k ? "Article " + roman(c) + " — " + chTitle(c) : chTitle(c) || "Untitled chapter")}</b><small>${plural(secsOf(c).length, "section")}</small></div></a>`; };
  const rowHtml = s => `<a class="br-row" href="#${esc(s)}"><span class="c">${esc(label(s))}</span><span class="t">${esc(sections[s].title || "")}</span></a>`;
  const banner = (n, title, sub) => `<div class="br-feat" style="cursor:default"><div style="font:600 34px 'Source Serif 4',serif;color:#e8c777">${esc(n)}</div><div><b>${esc(title)}</b><span>${esc(sub)}</span></div></div>`;

  function viewIndex() {
    if (!chList.length) return empty(constMode ? "The Constitution has not been added yet." : "No chapters are available yet.");
    return `<div class="br-count">${plural(chList.length, constMode ? "article" : "chapter")} · ${plural(secList.length, "section")}</div><div class="br-grid">${chList.map(chapterCard).join("")}</div>`;
  }
  function viewChapter(c) {
    if (!chapters[c] || !inMode(c)) return crumbs([{ label: "Not found" }]) + empty(`${esc(c)} could not be found.`);
    const k = isConst(c), list = secsOf(c);
    return crumbs([{ label: k ? "Article " + esc(roman(c)) : "Chapter " + esc(c) }]) +
      banner(k ? roman(c) : c, k ? "Article " + roman(c) + " — " + chTitle(c) : chTitle(c), `${plural(list.length, "section")} codified`) +
      (list.length ? `<div class="br-tbl">${list.map(rowHtml).join("")}</div>` : empty("No sections have been codified here yet."));
  }
  /* The printed copy: a letterhead, the section in book type, then its history, amendments and notes. Hidden on screen. */
  function printDoc(cite, s, hist, amend, cited, noteRows) {
    const c = s.chapter, k = isConst(c), when = new Date().toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
    const part = (title, body) => body ? `<div class="pd-part"><div class="pd-ph">${title}</div>${body}</div>` : "";
    const ol = a => `<ol class="pd-ol">${a.map(x => `<li>${esc(x)}</li>`).join("")}</ol>`;
    return `<div class="br-printdoc">
      <div class="pd-head"><div class="pd-state">State of Michigan</div><div class="pd-name">Michigan Legislature</div><div class="pd-rule"></div><div class="pd-book">${k ? "Constitution of Michigan" : "Michigan Compiled Laws"}</div></div>
      <div class="pd-where">${k ? `Article ${esc(roman(c))}` : `Chapter ${esc(c)}`}${chTitle(c) ? ` &mdash; ${esc(chTitle(c))}` : ""}</div>
      <div class="pd-cite">${esc(label(cite))}</div>
      <div class="pd-cap">${esc(s.title || "")}</div>
      <div class="pd-text">${lawText(s.text, new Set(secList)).replace(/ class="br-cite"/g, "") || "<p>No text is on file for this section.</p>"}</div>
      ${part("History", hist.length ? ol(hist) : "")}
      ${part("Amendments", amend.length ? `<table class="pd-t"><thead><tr><th>Public Act</th><th>Title</th><th>Effective</th></tr></thead><tbody>${amend.map(a => `<tr><td>${esc(a.year ? a.year + " PA " + a.number : a.id)}</td><td>${esc(a.title || "")}</td><td>${esc(actDate(a))}</td></tr>`).join("")}</tbody></table>` : "")}
      ${part("Notes", noteRows.length ? ol(noteRows) : "")}
      ${part("Cited by", cited.length ? `<p class="pd-list">${cited.map(x => esc(label(x))).join("; ")}</p>` : "")}
      <div class="pd-foot"><div><b>${esc(label(cite))}</b> &middot; Rendered ${esc(when)}</div><div>Legislature of Michigan &middot; legislature.migovt.org/${k ? "constitution" : "mcl"}/#${esc(cite)}</div><div class="pd-sim">This is a simulation. It is not a real legislature, has no legal authority, and is not affiliated with any real government body.</div></div>
    </div>`;
  }
  /* History, amendments, cited-by and notes, each in its own tab. */
  const splitHistory = h => String(h || "").split(/\n+/).flatMap(l => l.split(/\.\s+(?=\d{4}\s+PA\b)/)).map(x => x.trim().replace(/\.?$/, ".")).filter(x => x.length > 1);
  const actDate = a => a.effectiveDate ? new Date(a.effectiveDate + "T12:00:00").toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }) : "";
  function sectionTabs(cite, s) {
    const hist = splitHistory(s.history), isArr = v => Array.isArray(v) ? v : v ? [v] : [];
    const amend = acts.filter(a => isArr(a.amends).map(String).includes(cite)).sort((x, y) => (y.year - x.year) || (Number(y.number) - Number(x.number)));
    const esc2 = x => String(x).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), re = new RegExp("(^|[^0-9.])" + esc2(cite) + "(?![0-9]|\\.[0-9])");
    const cited = secList.filter(c => c !== cite && re.test(sections[c].text || ""));
    const noteRows = String(s.notes || "").split(/\r?\n/).map(x => x.trim()).filter(Boolean), notes = noteRows.length ? "1" : "";
    const tab = (k, name, n, on) => `<button type="button" data-tab="${k}" class="${on ? "on" : ""}">${name}${n != null ? `<i>${n}</i>` : ""}</button>`;
    return `<div class="br-tabs" role="tablist">${tab("text", "Text", null, true)}${tab("hist", "History", hist.length)}${tab("amend", "Amendments", amend.length)}${tab("cited", "Cited by", cited.length)}${tab("notes", "Notes", noteRows.length)}</div>
      <div class="br-pane on" data-pane="text"><div class="br-law">${lawText(s.text, new Set(secList)) || '<p style="color:#8793a3">No text is on file for this section.</p>'}</div></div>
      <div class="br-pane" data-pane="hist">${hist.length ? `<table class="br-lst"><thead><tr><th>#</th><th>History</th></tr></thead><tbody>${hist.map((h, i) => `<tr><td style="width:44px;color:#8793a3">${i + 1}</td><td>${esc(h)}</td></tr>`).join("")}</tbody></table>` : '<div class="br-none">No history is on file for this section.</div>'}</div>
      <div class="br-pane" data-pane="amend">${amend.length ? `<table class="br-lst"><thead><tr><th>Public Act</th><th>Title</th><th>Effective</th></tr></thead><tbody>${amend.map(a => `<tr><td style="white-space:nowrap"><a href="/public-acts/#${esc(a.number != null && a.year ? a.year + "-" + a.number : a.id)}">${esc(a.year ? a.year + " PA " + a.number : a.id)}</a></td><td>${esc(a.title || "")}</td><td style="white-space:nowrap">${esc(actDate(a))}</td></tr>`).join("")}</tbody></table>` : '<div class="br-none">No public act has amended this section.</div>'}</div>
      <div class="br-pane" data-pane="cited">${cited.length ? `<table class="br-lst"><thead><tr><th>Section</th><th>Title</th></tr></thead><tbody>${cited.map(c => `<tr><td style="white-space:nowrap"><a href="#${esc(c)}">${esc(label(c))}</a></td><td>${esc(sections[c].title || "")}</td></tr>`).join("")}</tbody></table>` : '<div class="br-none">No other section refers to this one.</div>'}</div>
      <div class="br-pane" data-pane="notes">${noteRows.length ? `<table class="br-lst"><thead><tr><th>#</th><th>Note</th></tr></thead><tbody>${noteRows.map((n, i) => `<tr><td style="width:44px;color:#8793a3">${i + 1}</td><td>${esc(n)}</td></tr>`).join("")}</tbody></table>` : '<div class="br-none">There are no notes on this section.</div>'}</div></div>
      ${printDoc(cite, s, hist, amend, cited, noteRows)}`;
  }
  function viewSection(cite) {
    const s = sections[cite];
    if (!s || !inMode(s.chapter)) return crumbs([{ label: "Not found" }]) + empty(`${esc(cite)} could not be found.`);
    const c = s.chapter, k = isConst(c), sib = secsOf(c), i = sib.indexOf(cite), prev = i > 0 ? sib[i - 1] : null, next = i < sib.length - 1 ? sib[i + 1] : null;
    return crumbs([{ label: k ? "Article " + esc(roman(c)) : "Chapter " + esc(c), href: esc(c) }, { label: esc(label(cite)) }]) + `
      <div class="br-lay"><div class="br-card"><span class="br-b n">${esc(label(cite))}</span><h2 class="t">${esc(s.title || "")}</h2>
        ${sectionTabs(cite, s)}
        <div class="br-acts"><button class="br-btn" data-print="${esc(cite)}">Print</button><button class="br-btn" data-copy="${esc(cite)}">Copy link</button></div></div>
      <aside class="br-side"><h4>${k ? "Article " + esc(roman(c)) : "In this chapter"}</h4>
        ${prev ? `<a href="#${esc(prev)}">&larr; ${esc(label(prev))}</a>` : ""}<a href="#${esc(c)}">All sections</a>${next ? `<a href="#${esc(next)}">${esc(label(next))} &rarr;</a>` : ""}</aside></div>`;
  }
  function viewSearch(q) {
    const l = q.toLowerCase().trim();
    const chM = l ? chList.filter(c => (chTitle(c) + " " + (isConst(c) ? "article " + roman(c) : "")).toLowerCase().includes(l) || c === q) : [];
    const secAll = l ? secList.filter(s => (sections[s].title || "").toLowerCase().includes(l) || (sections[s].text || "").toLowerCase().includes(l) || s === q || label(s).toLowerCase().includes(l)) : [];
    const secM = secAll.slice(0, 60), total = chM.length + secAll.length;
    let h = crumbs([{ label: `Search results for “${esc(q)}”` }]) + `<div class="br-count">${plural(total, "result")}</div>`;
    if (!total) return h + empty("Nothing matched. Try a different keyword" + (constMode ? "." : ", or a citation like <b>750.32</b>."));
    if (chM.length) h += `<div class="br-h">${constMode ? "Articles" : "Chapters"}</div><div class="br-grid">${chM.map(chapterCard).join("")}</div>`;
    if (secM.length) h += `<div class="br-h">Sections</div><div class="br-tbl">${secM.map(rowHtml).join("")}</div>` + (secAll.length > 60 ? '<p class="br-sub" style="margin-top:10px">Showing the first 60 matches. Try a more specific search.</p>' : "");
    return h;
  }
  function route() {
    const h = decodeURIComponent(location.hash.replace(/^#/, ""));
    content.innerHTML = !h ? viewIndex() : h.startsWith("search:") ? viewSearch(h.slice(7)) : h.includes(".") ? viewSection(h) : viewChapter(h);
    window.scrollTo(0, 0);
  }
  const go = () => { const q = document.getElementById("q").value.trim(); if (q) location.hash = "search:" + encodeURIComponent(q); };
  document.getElementById("go").addEventListener("click", go);
  document.getElementById("q").addEventListener("keydown", e => { if (e.key === "Enter") go(); });
  content.addEventListener("click", e => {
    const cp = e.target.closest("[data-copy]");
    if (cp) { navigator.clipboard && navigator.clipboard.writeText(location.origin + location.pathname + "#" + cp.dataset.copy); const t = cp.textContent; cp.textContent = "Copied"; setTimeout(() => cp.textContent = t, 1400); return; }
    const tb = e.target.closest("[data-tab]");
    if (tb) { const card = tb.closest(".br-card"); card.querySelectorAll("[data-tab]").forEach(b => b.classList.toggle("on", b === tb)); card.querySelectorAll("[data-pane]").forEach(p => p.classList.toggle("on", p.dataset.pane === tb.dataset.tab)); return; }
    if (e.target.closest("[data-print]")) window.print();
  });
  window.addEventListener("hashchange", route);
  route();
}