/*
 * Dynamic legislator profile  (one page for every legislator):  /legislators/profile/?id=l03
 *
 * Everything on a profile comes from Firestore: project "legislature-53807", collection "legislators",
 * document id = the ?id= value in the URL.
 *
 * Fields on each legislators/{id} document:
 *   name       string   "Legislator 03"
 *   office     string   "Speaker" | "Deputy Speaker" | "Speaker Pro Tempore" | "" (optional)
 *   since      string   "2026-01-01"  (a Firestore timestamp also works)
 *   photo      string   image URL (optional)
 *   bio        string   biography (optional, line breaks are kept)
 *   committees array    of maps { slug: "judiciary", role: "Chair" | "Vice Chair" | "Member" }
 *                       (plain strings like "judiciary" or "judiciary:Chair" also work)
 *
 * Needs Firestore rules that allow public reads:  match /legislators/{id} { allow get: if true; }
 */
(function () {
  "use strict";
  var PROJECT = "legislature-53807";
  var COLLECTION = "legislators";

  /* Committee names and types. Update here if a committee is added, renamed or removed. */
  var COMMITTEES = {
    "judiciary":                    { name: "Judiciary", type: "standing" },
    "government-operations":        { name: "Government Operations", type: "standing" },
    "oversight-ethics":             { name: "Oversight and Ethics", type: "standing" },
    "public-safety-state-security": { name: "Public Safety and State Security", type: "standing" },
    "appropriations":               { name: "Appropriations", type: "special" },
    "administrative-rules":         { name: "Administrative Rules", type: "special" }
  };
  var SESSION = "1st Legislature";
  var MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

  var main = document.getElementById("main");
  var id = new URLSearchParams(location.search).get("id");

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function str(f, k) {
    var v = f[k];
    if (!v) return "";
    return v.stringValue != null ? v.stringValue : v.timestampValue != null ? v.timestampValue : "";
  }
  function fmtDate(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || "");
    return m ? MONTHS[+m[2] - 1] + " " + (+m[3]) + ", " + m[1] : "—";
  }
  function band(crumbLast, inner) {
    return '<section class="pb"><div class="w"><nav class="crumb" aria-label="Breadcrumb"><a href="/">Home</a><i>/</i><a href="/legislators/">Legislators</a><i>/</i>' +
      esc(crumbLast) + "</nav>" + inner + "</div></section>";
  }
  function message(title, text) {
    document.title = title + " | Michigan Legislature";
    main.innerHTML = band(title, "<h1>" + esc(title) + "</h1>") +
      '<div class="w pgb"><div class="empty" style="margin-top:32px">' + text + ' Go back to the <a href="/legislators/">full roster</a>.</div></div>';
  }

  main.innerHTML = band("Loading", "<h1>Loading profile…</h1>");
  if (!id) { message("Legislator not found", "No legislator was chosen."); return; }

  function parseCommittees(f) {
    var arr = f.committees && f.committees.arrayValue && f.committees.arrayValue.values || [];
    var out = [];
    arr.forEach(function (v) {
      var slug, role = "Member";
      if (v.mapValue && v.mapValue.fields) {
        slug = str(v.mapValue.fields, "slug"); role = str(v.mapValue.fields, "role") || "Member";
      } else if (v.stringValue) {
        var p = v.stringValue.split(":"); slug = p[0]; role = p[1] || "Member";
      }
      if (slug && COMMITTEES[slug]) out.push({ slug: slug, role: role, c: COMMITTEES[slug] });
    });
    out.sort(function (a, b) { return (a.c.type === "standing" ? 0 : 1) - (b.c.type === "standing" ? 0 : 1); });
    return out;
  }
  function assign(x) {
    var lead = x.role === "Chair" || x.role === "Vice Chair";
    return '<a class="as" href="/committees/' + x.slug + '/"><div><b>' + esc(x.c.name) + "</b><small>" +
      (x.c.type === "standing" ? "Standing committee" : "Special committee · voluntary") + '</small></div><span class="bd ' + (lead ? "g" : "o") + '">' + esc(x.role) + "</span></a>";
  }

  function render(f) {
    var name = str(f, "name") || id, office = str(f, "office"), since = fmtDate(str(f, "since")), photo = str(f, "photo"), bio = str(f, "bio");
    var cm = parseCommittees(f);
    var std = cm.filter(function (x) { return x.c.type === "standing"; }), spc = cm.filter(function (x) { return x.c.type === "special"; });
    var leads = cm.filter(function (x) { return x.role === "Chair" || x.role === "Vice Chair"; });
    document.title = name + " | Michigan Legislature";

    var pic = photo ? '<img src="' + esc(photo) + '" alt="' + esc(name) + '">' : '<div class="ph">Portrait</div>';
    var head = '<div class="pf">' + pic + "<div><h1>" + esc(name) + "</h1>" +
      '<div class="chips" style="margin-top:12px">' + (office ? '<span class="bd g">' + esc(office) + "</span>" : "") +
      '<span class="bd n" style="background:rgba(255,255,255,.14)">Legislator</span></div>' +
      '<p class="sub" style="margin-top:12px">Serving since ' + esc(since) + "</p></div></div>";

    main.innerHTML = band(name, head) +
      '<div class="w pgb" style="padding-top:32px"><div class="cols"><div>' +
      '<div class="card"><h2>Committee assignments</h2><p style="color:var(--muted);font-size:14px;margin-top:6px">Every legislator sits on exactly two standing committees and may also volunteer for special committees.</p>' +
      '<div style="margin-top:14px"><div class="side"><div class="gt" style="padding-left:0">Standing committees</div></div>' + (std.map(assign).join("") || '<div class="empty">No standing committees on record.</div>') + "</div>" +
      '<div style="margin-top:18px"><div class="side"><div class="gt" style="padding-left:0">Special committees</div></div>' + (spc.map(assign).join("") || '<div class="empty">Not serving on a special committee.</div>') + "</div></div>" +
      '<div class="card"><h2>About</h2><p style="margin-top:10px;white-space:pre-line;color:' + (bio ? "var(--text)" : "var(--muted)") + '">' + (bio ? esc(bio) : "No biography has been added yet.") + "</p></div>" +
      '<div class="card"><h2>Bills sponsored</h2><div class="empty" style="margin-top:12px">Bills this legislator introduces will be listed here. <a href="/bills/">Search all bills</a>.</div></div>' +
      "</div><aside>" +
      '<div class="card"><h3>At a glance</h3><dl class="dl"><dt>Office</dt><dd>' + esc(office || "Legislator") + "</dd><dt>Serving since</dt><dd>" + esc(since) +
      "</dd><dt>Session</dt><dd>" + SESSION + "</dd><dt>Standing</dt><dd>" + std.length + " committees</dd><dt>Special</dt><dd>" + (spc.length ? spc.length + (spc.length === 1 ? " committee" : " committees") : "None") + "</dd></dl></div>" +
      '<div class="card"><h3>Committee leadership</h3><div style="margin-top:12px">' +
      (leads.map(function (x) { return '<div style="margin-bottom:8px"><span class="bd g">' + esc(x.role) + '</span> <a href="/committees/' + x.slug + '/" style="font-weight:600;margin-left:6px">' + esc(x.c.name) + "</a></div>"; }).join("") ||
        '<span style="color:var(--muted);font-size:14px">Does not chair a committee.</span>') + "</div></div>" +
      '</aside></div><div class="pn"><span></span><a href="/legislators/">All legislators</a><span></span></div></div>';
  }

  var url = "https://firestore.googleapis.com/v1/projects/" + PROJECT + "/databases/(default)/documents/" + COLLECTION + "/" + encodeURIComponent(id);
  fetch(url).then(function (r) {
    if (r.status === 404) { message("Legislator not found", "There is no legislator with that ID."); return null; }
    if (!r.ok) throw new Error("status " + r.status);
    return r.json();
  }).then(function (d) {
    if (d) render(d.fields || {});
  }).catch(function () {
    message("Profile unavailable", "This profile could not be loaded right now. Please try again in a moment.");
  });
})();