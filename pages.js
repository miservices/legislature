/*
 * Michigan Legislature page builder.
 * Builds the Legislators roster, legislator profiles, the Committees overview and each
 * committee page from data.js. Also injects the styles these pages share.
 *
 * Each page loads:  shell.js  ->  data.js  ->  pages.js  and then calls one of
 *   LegPages.roster()  LegPages.profile()  LegPages.committees()  LegPages.committee("slug")
 */
(function () {
  "use strict";
  var BASE = "https://legislature.migovt.org/";
  var D = window.LEG || { legislators: [], committees: [] };

  /* ---------- styles ---------- */
  var CSS = [
    ".pb{background:linear-gradient(180deg,#0e2145,#091628);color:#fff;padding:30px 0 40px}",
    ".pb h1{color:#fff;font-size:clamp(32px,4.4vw,52px);margin-top:10px;letter-spacing:-.005em}",
    ".pb .sub{color:#c5d3e8;font-size:18px;max-width:64ch;margin-top:10px}",
    ".pb .row{display:flex;gap:28px;align-items:flex-end;justify-content:space-between;flex-wrap:wrap}",
    ".crumb{font-size:13.5px;color:#9fb3d1}.crumb a{color:#e8c777}.crumb i{font-style:normal;margin:0 8px;opacity:.55}",
    ".pgb{padding:6px 0 20px}",
    ".st{font:600 27px var(--head);color:var(--navy);margin:40px 0 18px;display:flex;align-items:center;gap:14px}",
    ".st:before{content:'';width:34px;height:4px;background:var(--gold2);flex:none}",
    ".st small{font:500 14px var(--ui);color:var(--muted);margin-left:auto}",
    ".bd{display:inline-block;font:700 11px var(--ui);letter-spacing:.12em;text-transform:uppercase;padding:4px 10px;border-radius:999px;white-space:nowrap}",
    ".bd.g{background:var(--gold2);color:var(--navy)}.bd.n{background:var(--navy);color:#fff}.bd.b{background:#dbe8fb;color:#17335f}.bd.o{background:#fff;color:var(--navy);border:1px solid var(--rule)}",
    ".chips{display:flex;flex-wrap:wrap;gap:6px}",
    ".chip{font:600 11.5px var(--ui);padding:3px 9px;border-radius:999px;background:#e8edf6;color:var(--navy);white-space:nowrap}",
    ".chip.sp{background:#dbe8fb;color:#17335f}.chip.ld{background:var(--goldl);color:#6b4d0e;box-shadow:inset 0 0 0 1px #e2cf9c}",
    /* people cards */
    ".gr{display:grid;grid-template-columns:repeat(4,1fr);gap:20px}",
    ".lc{display:flex;flex-direction:column;border:1px solid var(--rule);background:#fff;border-radius:20px;overflow:hidden;color:inherit;transition:transform .15s,box-shadow .15s}",
    "a.lc:hover{transform:translateY(-3px);box-shadow:0 12px 26px rgba(16,38,74,.15);text-decoration:none}",
    ".lc .ph,.lc img{height:190px;width:100%;object-fit:cover;border:0;border-bottom:4px solid var(--gold2);border-radius:0}",
    ".lc .lb{padding:14px 16px 18px;display:flex;flex-direction:column;gap:6px;flex:1}",
    ".lc b{font:600 21px var(--head);color:var(--navy);line-height:1.15}",
    ".lc em{font:700 11.5px var(--ui);letter-spacing:.14em;text-transform:uppercase;color:var(--gold);font-style:normal}",
    ".lc p{font-size:13.5px;color:var(--muted)}",
    ".lc .chips{margin-top:auto;padding-top:6px}",
    /* toolbar */
    ".tb{display:flex;gap:12px;flex-wrap:wrap;align-items:center;background:#fff;border:1px solid var(--rule);border-radius:16px;padding:12px;margin-bottom:20px}",
    ".tb input,.tb select{font:500 15.5px var(--ui);padding:11px 14px;border:1px solid var(--rule);border-radius:10px;background:#fff;color:var(--text);min-width:0}",
    ".tb input{flex:1 1 260px}.tb select{flex:0 1 280px}",
    ".tb .ct{margin-left:auto;font-size:14px;color:var(--muted);padding:0 6px}",
    ".empty{border:2px dashed var(--rule);border-radius:16px;padding:28px;text-align:center;color:var(--muted);background:#fff}",
    /* profile + committee layout */
    ".cols{display:grid;grid-template-columns:minmax(0,1fr) 330px;gap:32px;align-items:start}",
    ".card{background:#fff;border:1px solid var(--rule);border-radius:20px;padding:22px 24px}",
    ".card+.card{margin-top:20px}",
    ".card h2,.card h3{font:600 21px var(--head);color:var(--navy)}",
    ".card h3+*,.card h2+*{margin-top:12px}",
    ".dl{display:grid;grid-template-columns:auto 1fr;gap:10px 18px;font-size:14.5px}",
    ".dl dt{color:var(--muted);font-weight:600}.dl dd{color:var(--text);font-weight:600}",
    ".pf{display:grid;grid-template-columns:150px 1fr;gap:28px;align-items:end}",
    ".pf .ph,.pf img{width:150px;height:180px;border-radius:18px;border:3px solid var(--gold2);object-fit:cover}",
    ".as{display:flex;gap:16px;align-items:center;justify-content:space-between;border:1px solid var(--rule);border-radius:16px;padding:16px 18px;color:inherit;background:#fff}",
    "a.as:hover{border-color:var(--gold2);box-shadow:0 8px 20px rgba(16,38,74,.12);text-decoration:none}",
    ".as+.as{margin-top:12px}",
    ".as b{font:600 19px var(--head);color:var(--navy);display:block}.as small{font-size:13px;color:var(--muted)}",
    ".pn{display:flex;justify-content:space-between;gap:12px;margin-top:20px;font-weight:600;font-size:14.5px}",
    ".jl{list-style:none}.jl li{padding:9px 0 9px 26px;border-bottom:1px solid var(--line);position:relative}",
    ".jl li:last-child{border:0}.jl li:before{content:'';position:absolute;left:4px;top:17px;width:9px;height:9px;background:var(--gold2);border-radius:2px}",
    ".side a.sl{display:flex;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;color:var(--navy);font-weight:600;font-size:14.5px}",
    ".side a.sl:hover{background:var(--goldl);text-decoration:none}.side a.sl.on{background:var(--navy);color:#fff}",
    ".side .gt{font:700 11px var(--ui);letter-spacing:.14em;text-transform:uppercase;color:var(--muted);padding:12px 12px 4px}",
    ".sn{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}.sn a{padding:8px 16px;border-radius:999px;background:rgba(255,255,255,.1);color:#fff;font-weight:600;font-size:14px}",
    ".sn a:hover{background:var(--gold2);color:var(--navy);text-decoration:none}",
    /* committees overview */
    ".facts{display:grid;grid-template-columns:repeat(4,1fr);gap:16px}",
    ".fact{background:#fff;border:1px solid var(--rule);border-radius:18px;padding:18px 20px;border-top:4px solid var(--gold2)}",
    ".fact b{display:block;font:600 34px var(--head);color:var(--navy);line-height:1}.fact span{display:block;font-size:14px;color:var(--muted);margin-top:8px}",
    ".cg{display:grid;grid-template-columns:1fr 1fr;gap:20px}",
    ".cm{background:#fff;border:1px solid var(--rule);border-radius:22px;overflow:hidden;scroll-margin-top:20px;display:flex;flex-direction:column}",
    ".cm:before{content:'';height:6px;background:var(--gold2)}.cm.sp:before{background:#7fb0ea}",
    ".cm .in{padding:22px 24px 24px;display:flex;flex-direction:column;gap:12px;flex:1}",
    ".cm h3{font:600 25px var(--head);color:var(--navy);line-height:1.12}",
    ".cm .mt{font-size:13.5px;color:var(--muted);font-weight:600}",
    ".cm .lead2{display:grid;grid-template-columns:1fr 1fr;gap:10px}",
    ".cm .lead2 div{background:#f5f7fb;border-radius:12px;padding:10px 12px;font-size:12px;color:var(--muted);font-weight:700;letter-spacing:.1em;text-transform:uppercase}",
    ".cm .lead2 a{display:block;font:600 16px var(--head);color:var(--navy);letter-spacing:0;text-transform:none;margin-top:3px}",
    ".cm .mem{display:flex;flex-wrap:wrap;gap:6px}",
    ".cm .mem a{font-size:13px;font-weight:600;padding:4px 10px;border-radius:999px;background:#eef1f7;color:var(--navy)}",
    ".cm .mem a:hover{background:var(--goldl);text-decoration:none}",
    ".cm .go{margin-top:auto}",
    ".mx{overflow-x:auto;background:#fff;border:1px solid var(--rule);border-radius:18px}",
    ".mx table{border-collapse:collapse;width:100%;min-width:760px;font-size:14px}",
    ".mx th,.mx td{padding:9px 12px;text-align:center;border-bottom:1px solid var(--line)}",
    ".mx th{font:700 11.5px var(--ui);letter-spacing:.06em;text-transform:uppercase;color:var(--navy);background:#f5f7fb;position:sticky;top:0}",
    ".mx th a{color:var(--navy)}.mx th.sp{background:#e6effb}",
    ".mx td:first-child,.mx th:first-child{text-align:left;font-weight:600;position:sticky;left:0;background:#fff;z-index:1}",
    ".mx th:first-child{background:#f5f7fb}",
    ".mx tr:last-child td{border:0}",
    ".mk{display:inline-block;min-width:26px;padding:2px 7px;border-radius:999px;font:700 11px var(--ui)}",
    ".mk.m{background:#d8e0ee;color:var(--navy)}.mk.c{background:var(--gold2);color:var(--navy)}.mk.v{background:#f0dfae;color:#5a420c}",
    ".lg2{display:flex;gap:16px;flex-wrap:wrap;font-size:13px;color:var(--muted);margin-top:12px;align-items:center}",
    ".steps{counter-reset:s;display:grid;grid-template-columns:repeat(4,1fr);gap:16px;list-style:none}",
    ".steps li{counter-increment:s;background:#fff;border:1px solid var(--rule);border-radius:18px;padding:18px 18px 20px;position:relative}",
    ".steps li:before{content:counter(s);display:flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:50%;background:var(--navy);color:var(--gold2);font:700 16px var(--ui);margin-bottom:12px}",
    ".steps b{display:block;font:600 18px var(--head);color:var(--navy);margin-bottom:4px}.steps span{font-size:14px;color:var(--muted)}",
    ".tbl{width:100%;border-collapse:collapse;font-size:14.5px}.tbl th{text-align:left;font:700 11.5px var(--ui);letter-spacing:.1em;text-transform:uppercase;color:var(--muted);padding:8px 10px;border-bottom:2px solid var(--line)}",
    "@media(max-width:1000px){.gr{grid-template-columns:repeat(3,1fr)}.cols{grid-template-columns:1fr}.facts,.steps{grid-template-columns:1fr 1fr}.cg{grid-template-columns:1fr}}",
    "@media(max-width:640px){.gr{grid-template-columns:1fr 1fr;gap:12px}.lc .ph,.lc img{height:140px}.lc b{font-size:18px}.facts,.steps{grid-template-columns:1fr}.pf{grid-template-columns:110px 1fr;gap:16px}.pf .ph,.pf img{width:110px;height:140px}.tb .ct{margin-left:0}.st small{display:none}}"
  ].join("\n");
  var st = document.createElement("style");
  st.id = "pages-css";
  st.textContent = CSS;
  document.head.appendChild(st);

  /* ---------- helpers ---------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  var MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  function fmtDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
    if (!m) return "—";
    return MONTHS[+m[2] - 1] + " " + (+m[3]) + ", " + m[1];
  }
  function byId(id) { for (var i = 0; i < D.legislators.length; i++) if (D.legislators[i].id === id) return D.legislators[i]; return null; }
  function bySlug(s) { for (var i = 0; i < D.committees.length; i++) if (D.committees[i].slug === s) return D.committees[i]; return null; }
  function orderOf(c) { return c.type === "standing" ? 0 : 1; }
  function memberships(id) {
    return D.committees.filter(function (c) { return c.members.indexOf(id) > -1; }).map(function (c) {
      return { c: c, role: c.chair === id ? "Chair" : c.vice === id ? "Vice Chair" : "Member" };
    }).sort(function (a, b) { return orderOf(a.c) - orderOf(b.c); });
  }
  function pUrl(id) { return BASE + "legislators/profile.html?id=" + encodeURIComponent(id); }
  function cUrl(c) { return BASE + "committees/" + c.slug + "/"; }
  function typeLabel(c) { return c.type === "standing" ? "Standing committee" : "Special committee · voluntary"; }
  function photo(L, label) {
    return L.photo ? '<img src="' + esc(L.photo) + '" alt="' + esc(L.name) + '">' : '<div class="ph">' + (label || "Photo") + "</div>";
  }
  function setTitle(t) { document.title = t + " | Michigan Legislature"; }
  function mount() { return document.getElementById("main"); }

  function band(o) {
    var cr = '<nav class="crumb" aria-label="Breadcrumb"><a href="' + BASE + '">Home</a>';
    (o.crumbs || []).forEach(function (c) { cr += "<i>/</i>" + (c[1] ? '<a href="' + c[1] + '">' + esc(c[0]) + "</a>" : esc(c[0])); });
    cr += "</nav>";
    return '<section class="pb"><div class="w">' + cr + (o.html || "<h1>" + esc(o.title) + "</h1>" + (o.sub ? '<p class="sub">' + esc(o.sub) + "</p>" : "")) + (o.extra || "") + "</div></section>";
  }

  function chipsFor(id) {
    var m = memberships(id);
    return '<div class="chips">' + m.map(function (x) {
      return '<span class="chip ' + (x.c.type === "special" ? "sp " : "") + (x.role !== "Member" ? "ld" : "") + '">' + esc(x.c.short) + (x.role !== "Member" ? " · " + (x.role === "Chair" ? "Chair" : "Vice") : "") + "</span>";
    }).join("") + "</div>";
  }

  function legCard(L) {
    var o = L.office ? "<em>" + esc(L.office) + "</em>" : "<em>Legislator</em>";
    return '<a class="lc" href="' + pUrl(L.id) + '">' + photo(L) + '<div class="lb"><b>' + esc(L.name) + "</b>" + o + chipsFor(L.id) + "</div></a>";
  }

  function validate() {
    var w = [];
    if (D.legislators.length !== 16) w.push("Expected 16 legislators, found " + D.legislators.length);
    D.committees.forEach(function (c) {
      if (c.type === "standing" && c.members.length !== 8) w.push(c.name + " has " + c.members.length + " members (standing committees need 8)");
      if (c.type === "special" && c.members.length < 3) w.push(c.name + " has " + c.members.length + " members (special committees need at least 3)");
      if (c.members.indexOf(c.chair) < 0) w.push(c.name + ": chair is not a member");
      if (c.members.indexOf(c.vice) < 0) w.push(c.name + ": vice chair is not a member");
      c.members.forEach(function (id) { if (!byId(id)) w.push(c.name + ": unknown legislator id " + id); });
    });
    D.legislators.forEach(function (L) {
      var n = memberships(L.id).filter(function (x) { return x.c.type === "standing"; }).length;
      if (n !== 2) w.push(L.name + " sits on " + n + " standing committees (needs exactly 2)");
    });
    if (w.length && window.console) console.warn("Legislature data check:\n- " + w.join("\n- "));
    return w;
  }
  validate();

  /* ---------- Legislators roster ---------- */
  function roster() {
    setTitle("Legislators");
    var sorted = D.legislators.slice();
    var lead = ["Speaker", "Deputy Speaker", "Speaker Pro Tempore"].map(function (o) {
      return D.legislators.filter(function (L) { return L.office === o; })[0];
    }).filter(Boolean);

    var leadHtml = lead.map(function (L) {
      return '<a class="lc" href="' + pUrl(L.id) + '">' + photo(L, "Portrait") + '<div class="lb"><b>' + esc(L.name) + "</b><em>" + esc(L.office) + "</em>" +
        "<p>" + (L.office === "Speaker" ? "Presides over the Legislature and refers bills." : L.office === "Deputy Speaker" ? "Presides in the Speaker's absence." : "Presides when both are absent.") + "</p></div></a>";
    }).join("");
    var clerk = D.clerk || {};
    leadHtml += '<div class="lc">' + photo(clerk, "Portrait") + '<div class="lb"><b>' + esc(clerk.name || "Clerk") + "</b><em>Clerk of the Legislature</em><p>Keeps the journal and the record. Not a legislator.</p></div></div>";

    var opts = '<option value="">All committees</option>' + D.committees.map(function (c) {
      return '<option value="' + c.slug + '">' + esc(c.name) + (c.type === "special" ? " (special)" : "") + "</option>";
    }).join("");

    mount().innerHTML = band({ crumbs: [["Legislators"]], title: "Legislators", sub: "All " + D.legislators.length + " members of the " + D.session.split(" · ")[0] + ". Open a profile to see their committees and service." }) +
      '<div class="w pgb">' +
      '<h2 class="st">Leadership</h2><div class="gr">' + leadHtml + "</div>" +
      '<h2 class="st">All legislators</h2>' +
      '<div class="tb"><input id="lq" type="search" placeholder="Search by name" aria-label="Search legislators"><select id="lc" aria-label="Filter by committee">' + opts + '</select><span class="ct" id="lct"></span></div>' +
      '<div class="gr" id="lg"></div></div>';

    var q = document.getElementById("lq"), sel = document.getElementById("lc"), grid = document.getElementById("lg"), ct = document.getElementById("lct");
    function draw() {
      var t = q.value.trim().toLowerCase(), cs = sel.value, c = cs ? bySlug(cs) : null;
      var list = sorted.filter(function (L) {
        return (!t || L.name.toLowerCase().indexOf(t) > -1) && (!c || c.members.indexOf(L.id) > -1);
      });
      ct.textContent = list.length + " of " + sorted.length + " legislators";
      grid.innerHTML = list.length ? list.map(legCard).join("") : "";
      if (!list.length) grid.innerHTML = '<div class="empty" style="grid-column:1/-1">No legislators match that search.</div>';
    }
    q.addEventListener("input", draw); sel.addEventListener("change", draw);
    var pre = new URLSearchParams(location.search).get("committee");
    if (pre && bySlug(pre)) sel.value = pre;
    draw();
  }

  /* ---------- Legislator profile ---------- */
  function profile() {
    var id = new URLSearchParams(location.search).get("id");
    var L = byId(id);
    if (!L) {
      setTitle("Legislator not found");
      mount().innerHTML = band({ crumbs: [["Legislators", BASE + "legislators/"], ["Not found"]], title: "Legislator not found", sub: "We could not find that legislator." }) +
        '<div class="w pgb"><div class="empty">Try the <a href="' + BASE + 'legislators/">full roster</a>.</div></div>';
      return;
    }
    setTitle(L.name);
    var ms = memberships(L.id), standing = ms.filter(function (x) { return x.c.type === "standing"; }), special = ms.filter(function (x) { return x.c.type === "special"; });
    var idx = D.legislators.indexOf(L), prev = D.legislators[(idx + D.legislators.length - 1) % D.legislators.length], next = D.legislators[(idx + 1) % D.legislators.length];

    function asHtml(x) {
      return '<a class="as" href="' + cUrl(x.c) + '"><div><b>' + esc(x.c.name) + "</b><small>" + typeLabel(x.c) + " · " + x.c.members.length + " members</small></div>" +
        '<span class="bd ' + (x.role === "Chair" ? "g" : x.role === "Vice Chair" ? "g" : "o") + '">' + x.role + "</span></a>";
    }
    var head = '<div class="pf">' + photo(L, "Portrait") + "<div><h1>" + esc(L.name) + "</h1>" +
      '<div class="chips" style="margin-top:12px">' + (L.office ? '<span class="bd g">' + esc(L.office) + "</span>" : "") + '<span class="bd n" style="background:rgba(255,255,255,.14)">Legislator</span></div>' +
      '<p class="sub" style="margin-top:12px">Serving since ' + fmtDate(L.since) + "</p></div></div>";

    var main =
      '<div class="card"><h2>Committee assignments</h2>' +
      '<p style="color:var(--muted);font-size:14px;margin-top:6px">Every legislator sits on exactly two standing committees and may also volunteer for special committees.</p>' +
      '<div style="margin-top:14px"><div class="side"><div class="gt" style="padding-left:0">Standing committees</div></div>' + (standing.map(asHtml).join("") || '<div class="empty">None</div>') + "</div>" +
      '<div style="margin-top:18px"><div class="side"><div class="gt" style="padding-left:0">Special committees</div></div>' +
      (special.length ? special.map(asHtml).join("") : '<div class="empty">Not serving on a special committee.</div>') + "</div></div>" +
      '<div class="card"><h2>About</h2><p style="margin-top:10px;color:' + (L.bio ? "var(--text)" : "var(--muted)") + '">' + (L.bio ? esc(L.bio) : "No biography has been added yet.") + "</p></div>" +
      '<div class="card"><h2>Bills sponsored</h2><div class="empty" style="margin-top:12px">Bills this legislator introduces will be listed here. <a href="' + BASE + 'bills/">Search all bills</a>.</div></div>';

    var side =
      '<div class="card"><h3>At a glance</h3><dl class="dl">' +
      "<dt>Office</dt><dd>" + esc(L.office || "Legislator") + "</dd>" +
      "<dt>Serving since</dt><dd>" + fmtDate(L.since) + "</dd>" +
      "<dt>Session</dt><dd>" + esc(D.session.split(" · ")[0]) + "</dd>" +
      "<dt>Standing</dt><dd>" + standing.length + " committees</dd>" +
      "<dt>Special</dt><dd>" + (special.length ? special.length + (special.length === 1 ? " committee" : " committees") : "None") + "</dd></dl></div>" +
      '<div class="card"><h3>Committee leadership</h3><div style="margin-top:12px">' +
      (ms.filter(function (x) { return x.role !== "Member"; }).map(function (x) { return '<div style="margin-bottom:8px"><span class="bd g">' + x.role + '</span> <a href="' + cUrl(x.c) + '" style="font-weight:600;margin-left:6px">' + esc(x.c.name) + "</a></div>"; }).join("") || '<span style="color:var(--muted);font-size:14px">Does not chair a committee.</span>') + "</div></div>";

    mount().innerHTML = band({ crumbs: [["Legislators", BASE + "legislators/"], [L.name]], html: head }) +
      '<div class="w pgb" style="padding-top:32px"><div class="cols"><div>' + main + '</div><aside>' + side + "</aside></div>" +
      '<div class="pn"><a href="' + pUrl(prev.id) + '">← ' + esc(prev.name) + '</a><a href="' + BASE + 'legislators/">All legislators</a><a href="' + pUrl(next.id) + '">' + esc(next.name) + " →</a></div></div>";
  }

  /* ---------- Committees overview ---------- */
  function memberLinks(c) {
    return '<div class="mem">' + c.members.map(function (id) { var L = byId(id); return L ? '<a href="' + pUrl(id) + '">' + esc(L.name) + "</a>" : ""; }).join("") + "</div>";
  }
  function leadLinks(c) {
    var ch = byId(c.chair), vc = byId(c.vice);
    return '<div class="lead2"><div>Chair' + (ch ? '<a href="' + pUrl(ch.id) + '">' + esc(ch.name) + "</a>" : '<a>Vacant</a>') + "</div><div>Vice Chair" + (vc ? '<a href="' + pUrl(vc.id) + '">' + esc(vc.name) + "</a>" : '<a>Vacant</a>') + "</div></div>";
  }
  function cmCard(c) {
    return '<article class="cm ' + (c.type === "special" ? "sp" : "") + '" id="' + c.slug + '"><div class="in"><span class="bd ' + (c.type === "standing" ? "n" : "b") + '" style="align-self:flex-start">' + (c.type === "standing" ? "Standing" : "Special · Voluntary") + "</span>" +
      "<h3>" + esc(c.name) + '</h3><div class="mt">' + c.members.length + " members</div><p>" + esc(c.summary) + "</p>" + leadLinks(c) + memberLinks(c) +
      '<div class="go"><a class="btn" href="' + cUrl(c) + '">Open committee page</a></div></div></article>';
  }
  function committees() {
    setTitle("Committees");
    var std = D.committees.filter(function (c) { return c.type === "standing"; }), spc = D.committees.filter(function (c) { return c.type === "special"; });

    var cols = D.committees.map(function (c) { return '<th class="' + (c.type === "special" ? "sp" : "") + '"><a href="' + cUrl(c) + '">' + esc(c.short) + "</a></th>"; }).join("");
    var rows = D.legislators.map(function (L) {
      return "<tr><td><a href=\"" + pUrl(L.id) + '">' + esc(L.name) + "</a></td>" + D.committees.map(function (c) {
        if (c.members.indexOf(L.id) < 0) return "<td></td>";
        return c.chair === L.id ? '<td><span class="mk c">Chair</span></td>' : c.vice === L.id ? '<td><span class="mk v">Vice</span></td>' : '<td><span class="mk m">●</span></td>';
      }).join("") + "</tr>";
    }).join("");

    var steps = [
      ["Introduced", "Any legislator introduces a bill and recommends a committee for it."],
      ["Referred", "The Speaker refers it. With no referral after 10 days, it goes to the recommended committee."],
      ["Considered", "The committee takes it up. It needs a majority of the committee to report the bill."],
      ["Reported", "A reported bill goes to the next regular floor session. A bill that fails can be discharged by a majority of the Legislature."]
    ].map(function (s) { return "<li><b>" + s[0] + "</b><span>" + s[1] + "</span></li>"; }).join("");

    mount().innerHTML = band({ crumbs: [["Committees"]], title: "Committees", sub: "Four standing committees and two special committees do the detailed work on bills before they reach the floor." }) +
      '<div class="w pgb">' +
      '<div class="facts" style="margin-top:32px"><div class="fact"><b>' + std.length + "</b><span>Standing committees</span></div>" +
      '<div class="fact"><b>' + spc.length + "</b><span>Special committees, joined voluntarily</span></div>" +
      '<div class="fact"><b>8</b><span>Members on every standing committee</span></div>' +
      '<div class="fact"><b>2</b><span>Standing committees for each legislator</span></div></div>' +
      '<h2 class="st">Standing committees</h2><div class="cg">' + std.map(cmCard).join("") + "</div>" +
      '<h2 class="st">Special committees <small>Voluntary, at least 3 members</small></h2><div class="cg">' + spc.map(cmCard).join("") + "</div>" +
      '<h2 class="st">Who sits where</h2><div class="mx"><table><thead><tr><th>Legislator</th>' + cols + "</tr></thead><tbody>" + rows + "</tbody></table></div>" +
      '<div class="lg2"><span><span class="mk c">Chair</span> Chair</span><span><span class="mk v">Vice</span> Vice Chair</span><span><span class="mk m">●</span> Member</span></div>' +
      '<h2 class="st">How a bill moves through committee</h2><ol class="steps">' + steps + "</ol>" +
      '<h2 class="st">How committees are formed</h2><div class="card"><p>The Speaker proposes the committee roster and the full Legislature approves it by majority vote. Each committee has a chair and a vice chair. Every legislator sits on exactly two standing committees and may also join any special committee.</p></div>' +
      "</div>";
    if (location.hash) { var t = document.getElementById(location.hash.slice(1)); if (t) t.scrollIntoView(); }
  }

  /* ---------- Single committee ---------- */
  function committee(slug) {
    var c = bySlug(slug);
    if (!c) { mount().innerHTML = band({ crumbs: [["Committees", BASE + "committees/"], ["Not found"]], title: "Committee not found" }) + '<div class="w pgb"><div class="empty">See all <a href="' + BASE + 'committees/">committees</a>.</div></div>'; return; }
    setTitle(c.name);
    var ch = byId(c.chair), vc = byId(c.vice);
    var head = '<div class="row"><div><h1>' + esc(c.name) + '</h1><p class="sub">' + esc(c.summary) + "</p></div>" +
      '<div class="chips"><span class="bd g">' + typeLabel(c) + '</span><span class="bd n" style="background:rgba(255,255,255,.14)">' + c.members.length + " members</span></div></div>" +
      '<div class="sn"><a href="#about">About</a><a href="#members">Members</a><a href="#bills">Bills</a><a href="#meetings">Meetings</a></div>';

    function leader(L, role) {
      if (!L) return '<div class="lc"><div class="ph">Vacant</div><div class="lb"><b>Vacant</b><em>' + role + "</em></div></div>";
      return '<a class="lc" href="' + pUrl(L.id) + '">' + photo(L, "Portrait") + '<div class="lb"><b>' + esc(L.name) + "</b><em>" + role + "</em>" + (L.office ? "<p>" + esc(L.office) + "</p>" : "") + "</div></a>";
    }
    var members = c.members.map(byId).filter(Boolean).sort(function (a, b) {
      var ra = a.id === c.chair ? 0 : a.id === c.vice ? 1 : 2, rb = b.id === c.chair ? 0 : b.id === c.vice ? 1 : 2;
      return ra - rb || (a.name < b.name ? -1 : 1);
    });
    var rowsM = members.map(function (L) {
      var role = L.id === c.chair ? "Chair" : L.id === c.vice ? "Vice Chair" : "Member";
      return '<tr><td><a href="' + pUrl(L.id) + '" style="font-weight:600">' + esc(L.name) + "</a></td><td>" + esc(L.office || "Legislator") + '</td><td><span class="bd ' + (role === "Member" ? "o" : "g") + '">' + role + "</span></td></tr>";
    }).join("");

    var side = '<div class="card side"><h3>All committees</h3><div class="gt">Standing</div>' +
      D.committees.filter(function (x) { return x.type === "standing"; }).map(function (x) { return '<a class="sl ' + (x.slug === c.slug ? "on" : "") + '" href="' + cUrl(x) + '">' + esc(x.name) + "</a>"; }).join("") +
      '<div class="gt">Special</div>' + D.committees.filter(function (x) { return x.type === "special"; }).map(function (x) { return '<a class="sl ' + (x.slug === c.slug ? "on" : "") + '" href="' + cUrl(x) + '">' + esc(x.name) + "</a>"; }).join("") +
      '<div class="gt"> </div><a class="sl" href="' + BASE + 'committees/">Committees overview</a></div>' +
      '<div class="card"><h3>About this committee</h3><dl class="dl"><dt>Type</dt><dd>' + (c.type === "standing" ? "Standing" : "Special") + "</dd><dt>Members</dt><dd>" + c.members.length + "</dd>" +
      "<dt>Membership</dt><dd>" + (c.type === "standing" ? "Assigned" : "Voluntary") + "</dd><dt>To report</dt><dd>Majority vote</dd></dl></div>";

    mount().innerHTML = band({ crumbs: [["Committees", BASE + "committees/"], [c.name]], html: head }) +
      '<div class="w pgb" style="padding-top:12px"><div class="cols"><div>' +
      '<h2 class="st" id="about">About</h2><div class="card"><h3>Jurisdiction</h3><p style="margin-top:8px">' + esc(c.summary) + '</p><ul class="jl" style="margin-top:12px">' + c.areas.map(function (a) { return "<li>" + esc(a) + "</li>"; }).join("") + "</ul></div>" +
      '<h2 class="st" id="members">Members <small>' + c.members.length + " legislators</small></h2>" +
      '<div class="gr" style="grid-template-columns:repeat(2,1fr);max-width:560px">' + leader(ch, "Chair") + leader(vc, "Vice Chair") + "</div>" +
      '<div class="card" style="margin-top:20px;padding:10px 14px"><table class="tbl"><thead><tr><th>Name</th><th>Office</th><th>Role</th></tr></thead><tbody>' + rowsM + "</tbody></table></div>" +
      '<h2 class="st" id="bills">Bills before the committee</h2><div class="empty">Bills referred to this committee will be listed here. <a href="' + BASE + 'bills/">Search all bills</a>.</div>' +
      '<h2 class="st" id="meetings">Meetings and hearings</h2><div class="empty">Committee meetings and hearings appear on the <a href="' + BASE + 'calendar/">session calendar</a>.</div>' +
      "</div><aside>" + side + "</aside></div></div>";
    if (location.hash) { var t = document.getElementById(location.hash.slice(1)); if (t) t.scrollIntoView(); }
  }

  window.LegPages = { roster: roster, profile: profile, committees: committees, committee: committee, validate: validate };
})();