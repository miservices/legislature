/*
 * Michigan Legislature shared shell.
 * Injects the shared styles, top disclaimer bar, masthead, primary navigation and the footer.
 *
 * Usage (every page):
 *   <body>
 *     <script>window.ACTIVE_NAV = "home";</script>   // optional: home | legislature | laws | bills | resolutions | resources
 *     <script src="https://legislature.migovt.org/shell.js"></script>
 *     <main id="main"> ...page content... </main>
 *   </body>
 *
 * Change a menu or footer link in the NAV / FOOTER lists below and every page updates.
 */
(function () {
  var BASE = "https://legislature.migovt.org/";
  var SOS = "https://migovt.org/sos/executive-reorganization-orders/";
  var active = window.ACTIVE_NAV || "";

  var CSS = "*{box-sizing:border-box;margin:0;padding:0}[hidden]{display:none!important}\n:root{--navy:#10264a;--mid:#17335f;--gold:#b8892b;--gold2:#c9a24b;--goldl:#f4ecd8;--line:#d9dee7;--rule:#b3bccb;--bg:#eef0f4;--muted:#5a667a;--text:#1b2433;--dark:#091628;--ui:'Public Sans',system-ui,sans-serif;--head:'Source Serif 4',Georgia,serif}\nbody{font:16px/1.55 var(--ui);color:var(--text);background:#fff}a{color:#7a5a12;text-decoration:none}a:hover{text-decoration:underline}:focus-visible{outline:3px solid #c9a24b;outline-offset:2px}ul{list-style:none}\nh1,h2,h3{font-family:var(--head);color:var(--navy);font-weight:600;line-height:1.15}\n.w{max-width:1200px;margin:0 auto;padding-left:28px;padding-right:28px}.skip{position:absolute;left:-999px}.skip:focus{left:8px;top:8px;background:#fff;padding:8px 14px;z-index:99}\n.disc{background:var(--dark);color:#b9c8de;font-size:12.5px}.disc .w{display:flex;gap:10px;align-items:center;padding-top:7px;padding-bottom:7px}.disc b{flex:none;width:15px;height:15px;border:1.5px solid var(--gold2);color:var(--gold2);border-radius:50%;font:700 10px/12px var(--head);text-align:center}\n.brand{display:flex;gap:14px;align-items:center;color:inherit}.brand:hover{text-decoration:none}.brand b{display:block;font:600 27px/1.05 var(--head)}.brand small{display:block;font:700 10.5px var(--ui);letter-spacing:.2em;text-transform:uppercase;margin-top:4px;opacity:.8}\n.menu{display:flex;flex-wrap:wrap}.menu a{display:block;font:600 14.5px var(--ui);padding:0 17px;line-height:50px;color:inherit}.menu a:hover{background:rgba(255,255,255,.12);text-decoration:none}\n.ph{background:repeating-linear-gradient(135deg,#dfe4ec 0 14px,#e8ecf2 14px 28px);border:1px solid var(--rule);display:flex;align-items:center;justify-content:center;color:#7e8aa0;font:600 12px var(--ui);letter-spacing:.12em;text-transform:uppercase}\n.btn{display:inline-block;font:700 14.5px var(--ui);padding:11px 22px;background:var(--navy);color:#fff;border:1px solid var(--navy)}.btn:hover{background:var(--mid);text-decoration:none}.btn.g{background:var(--gold2);border-color:var(--gold2);color:var(--navy)}.btn.o{background:#fff;color:var(--navy)}\n.ft{background:var(--dark);color:#9fb3d1;font-size:14px;border-top:4px solid var(--gold2)}.ft .g{display:grid;grid-template-columns:1.5fr repeat(4,1fr);gap:32px;padding-top:42px;padding-bottom:34px}.ft h4{color:#fff;margin-bottom:10px}.ft li{margin-bottom:7px}.ft a{color:#c5d3e8}.ft .id b{display:block;color:#fff;font:600 21px var(--head);margin:12px 0 6px}.ft .base{border-top:1px solid #1c3358;font-size:12px;color:#7f94b5}.ft .base .w{display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;padding-top:14px;padding-bottom:14px}\n@media(max-width:1040px){.ft .g{grid-template-columns:1fr 1fr 1fr}.ft .id{grid-column:1/-1}}@media(max-width:640px){.w{padding-left:16px;padding-right:16px}.brand b{font-size:21px}.menu a{padding:0 11px;line-height:42px;font-size:13.5px}}\n.hd{background:var(--navy);color:#fff}.hd .top{text-align:center;padding:26px 16px 16px}.hd .brand{flex-direction:column;gap:10px;justify-content:center}.hd .brand b{font-size:38px;letter-spacing:.04em;text-transform:uppercase}.hd nav{border-top:1px solid #2c4a7a}.hd .menu{justify-content:center}\n.sec{padding-top:52px;padding-bottom:20px}.h{text-align:center;margin-bottom:28px}.h h2{font-size:30px}.h h2:after{content:'';display:block;width:64px;height:4px;background:var(--gold2);margin:12px auto 0}\n.hd nav{padding:0 12px}.menu a{border-radius:10px;margin:6px 2px;line-height:38px}\n.brand svg,.ft svg{border-radius:14px}\n.btn{border-radius:12px}\n.ft{border-radius:36px 36px 0 0;margin-top:34px}\n.menu>li{position:relative}.menu .chev{margin-left:4px;vertical-align:1px}\n.menu .dd{display:none;position:absolute;left:0;top:100%;min-width:260px;background:#fff;border:1px solid var(--rule);border-top:4px solid var(--gold2);border-radius:0 0 14px 14px;box-shadow:0 14px 28px rgba(9,22,40,.25);padding:6px;z-index:50;text-align:left}\n.menu .hasdd:hover>.dd,.menu .hasdd:focus-within>.dd{display:block}\n.menu .dd a{color:var(--navy);line-height:1.3;padding:10px 14px;margin:0;border-radius:8px;font-weight:600;font-size:14px}\n.menu .dd a:hover{background:var(--goldl);text-decoration:none}\n@media(max-width:640px){.menu .dd{min-width:220px}}\n.hd nav{border-bottom:4px solid var(--gold2)}\n.menu a.active{background:rgba(255,255,255,.14)}\n@media(max-width:640px){.hd .brand b{font-size:25px}.ft{border-radius:24px 24px 0 0}}";
  var LOGO = "<rect x=\"0\" y=\"0\" width=\"64\" height=\"64\" fill=\"#10264a\" opacity=\"1\"/><rect x=\"31.2\" y=\"1.5\" width=\"1.6\" height=\"6\" fill=\"#c9a24b\" opacity=\"1\"/><rect x=\"29.5\" y=\"7\" width=\"5\" height=\"6\" fill=\"#ffffff\" opacity=\"1\"/><path d=\"M17 29C17 17 23 12 32 12S47 17 47 29Z\" fill=\"#ffffff\" opacity=\"1\"/><rect x=\"15\" y=\"29\" width=\"34\" height=\"3.5\" fill=\"#c9a24b\" opacity=\"1\"/><rect x=\"17\" y=\"32.5\" width=\"30\" height=\"3\" fill=\"#ffffff\" opacity=\"1\"/><rect x=\"17.0\" y=\"36\" width=\"3\" height=\"14\" fill=\"#ffffff\" opacity=\"1\"/><rect x=\"22.4\" y=\"36\" width=\"3\" height=\"14\" fill=\"#ffffff\" opacity=\"1\"/><rect x=\"27.8\" y=\"36\" width=\"3\" height=\"14\" fill=\"#ffffff\" opacity=\"1\"/><rect x=\"33.2\" y=\"36\" width=\"3\" height=\"14\" fill=\"#ffffff\" opacity=\"1\"/><rect x=\"38.6\" y=\"36\" width=\"3\" height=\"14\" fill=\"#ffffff\" opacity=\"1\"/><rect x=\"44.0\" y=\"36\" width=\"3\" height=\"14\" fill=\"#ffffff\" opacity=\"1\"/><rect x=\"14\" y=\"50\" width=\"36\" height=\"3\" fill=\"#ffffff\" opacity=\"1\"/><rect x=\"10\" y=\"53.5\" width=\"44\" height=\"4\" fill=\"#c9a24b\" opacity=\"1\"/><rect x=\"6\" y=\"58\" width=\"52\" height=\"3\" fill=\"#ffffff\" opacity=\"1\"/>";

  var NAV = [
    { id: "home", label: "Home", href: BASE },
    { id: "legislature", label: "Legislature", href: BASE + "legislators/", items: [
      ["Legislators", BASE + "legislators/"], ["Committees", BASE + "committees/"],
      ["Calendar", BASE + "calendar/"], ["Journals", BASE + "journals/"] ] },
    { id: "laws", label: "Laws", href: BASE + "mcl/", items: [
      ["Michigan Compiled Laws", BASE + "mcl/"], ["Michigan Administrative Code", BASE + "mac/"],
      ["Public Acts (passed bills)", BASE + "public-acts/"], ["Executive Orders", SOS],
      ["Executive Reorganization Orders", SOS] ] },
    { id: "bills", label: "Bills", href: BASE + "bills/" },
    { id: "resolutions", label: "Resolutions", href: BASE + "resolutions/" },
    { id: "resources", label: "Other Resources", href: BASE + "resources/" }
  ];

  var FOOTER = [
    ["Legislature", [["Legislators", BASE + "legislators/"], ["Committees", BASE + "committees/"],
      ["Calendar", BASE + "calendar/"], ["Journals", BASE + "journals/"]]],
    ["Laws", [["Michigan Compiled Laws", BASE + "mcl/"], ["Michigan Administrative Code", BASE + "mac/"],
      ["Public Acts", BASE + "public-acts/"], ["Executive Orders", SOS], ["Executive Reorganization Orders", SOS]]],
    ["Bills and resolutions", [["Bills", BASE + "bills/"], ["Resolutions", BASE + "resolutions/"],
      ["Other Resources", BASE + "resources/"]]],
    ["Elsewhere", [["MiGOVT", "https://migovt.org/"], ["Michigan Courts", "https://judiciary.migovt.org/"]]]
  ];

  var DISCLAIMER = "This site is not a real legislature, does not have legal authority, and is not affiliated with or endorsed by any real legislative body or government agency.";
  var CHEV = '<svg class="chev" width="10" height="10" viewBox="0 0 24 24" aria-hidden="true"><polyline points="6 9 12 15 18 9" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function logo(size) {
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 64 64" role="img" aria-label="Michigan Legislature">' + LOGO + '</svg>';
  }

  /* ---- head: fonts, styles, favicon ---- */
  var head = document.head;
  function add(tag, attrs, text) {
    var el = document.createElement(tag);
    for (var k in attrs) el.setAttribute(k, attrs[k]);
    if (text) el.textContent = text;
    head.appendChild(el);
  }
  add("link", { rel: "preconnect", href: "https://fonts.googleapis.com" });
  add("link", { rel: "preconnect", href: "https://fonts.gstatic.com", crossorigin: "" });
  add("link", { rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Public+Sans:wght@400;500;600;700&family=Source+Serif+4:wght@500;600;700&display=swap" });
  add("style", { id: "shell-css" }, CSS);
  if (!document.querySelector('link[rel~="icon"]')) {
    add("link", { rel: "icon", type: "image/png", href: BASE + "legislature.png" });
  }

  /* ---- header ---- */
  var menu = NAV.map(function (n) {
    var cls = active === n.id ? ' class="active"' : "";
    if (!n.items) return '<li><a href="' + n.href + '"' + cls + '>' + n.label + '</a></li>';
    var sub = n.items.map(function (i) { return '<li><a href="' + i[1] + '">' + i[0] + '</a></li>'; }).join("");
    return '<li class="hasdd"><a href="' + n.href + '"' + cls + '>' + n.label + ' ' + CHEV + '</a><ul class="dd">' + sub + '</ul></li>';
  }).join("");

  var header =
    '<a class="skip" href="#main">Skip to main content</a>' +
    '<div class="disc" role="note"><div class="w"><b aria-hidden="true">i</b><span>' + DISCLAIMER + '</span></div></div>' +
    '<header class="hd"><div class="top"><a class="brand" href="' + BASE + '">' + logo(72) +
    '<span><b>Michigan Legislature</b><small>1ST LEGISLATURE - 2026 REGULAR SESSION</small></span></a></div>' +
    '<nav aria-label="Main"><ul class="menu">' + menu + '</ul></nav></header>';

  /* ---- footer ---- */
  var cols = FOOTER.map(function (c) {
    return '<div><h4>' + c[0] + '</h4><ul>' + c[1].map(function (l) { return '<li><a href="' + l[1] + '">' + l[0] + '</a></li>'; }).join("") + '</ul></div>';
  }).join("");
  var footer =
    '<footer class="ft"><div class="w g"><div class="id">' + logo(60) +
    '<b>Michigan Legislature</b>The unicameral legislature of the State of Michigan, meeting in Flint.</div>' + cols + '</div>' +
    '<div class="base"><div class="w"><span>&copy; 2026 Michigan Legislature</span><span>' + DISCLAIMER + '</span></div></div></footer>';

  /* ---- inject ---- */
  var me = document.currentScript;
  if (me && me.parentNode) me.insertAdjacentHTML("beforebegin", header);
  else document.body.insertAdjacentHTML("afterbegin", header);

  function addFooter() { document.body.insertAdjacentHTML("beforeend", footer); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", addFooter);
  else addFooter();
})();