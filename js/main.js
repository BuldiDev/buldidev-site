/* Renders the content from js/data.js. Works without a server (file://). */
(function () {
  var S = window.SITE;
  if (!S) return;

  var ICONS = ["arrow", "itch", "github", "youtube", "tiktok", "instagram", "x", "bluesky", "discord", "mail", "link"];

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === "class") node.className = attrs[k];
      else if (k === "text") node.textContent = attrs[k];
      else node.setAttribute(k, attrs[k]);
    }
    (children || []).forEach(function (c) { if (c) node.appendChild(c); });
    return node;
  }

  function icon(name) {
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    var use = document.createElementNS(ns, "use");
    use.setAttribute("href", "#i-" + (ICONS.indexOf(name) >= 0 ? name : "link"));
    svg.appendChild(use);
    return svg;
  }

  function isExternal(url) { return /^https?:/i.test(url); }

  // Profile
  var nameEl = document.getElementById("name");
  if (S.name) nameEl.querySelector("span").textContent = S.name;
  if (S.role) document.getElementById("role").textContent = S.role;
  document.getElementById("bio").textContent = S.bio || "";
  if (S.avatar) document.getElementById("avatar").src = S.avatar;
  document.getElementById("year").textContent = new Date().getFullYear();

  var delay = 3; // stagger index after the profile block

  // Links
  var list = document.getElementById("link-list");
  list.textContent = ""; // index.html ships a pre-rendered copy (no layout jump); rebuild it from data.js
  (S.links || []).forEach(function (l) {
    var a = el("a", {
      class: "link" + (l.primary ? " link--primary" : ""),
      href: l.url,
    }, [
      el("span", { class: "link__icon" }, [icon(l.icon)]),
      el("span", { class: "link__text" }, [
        el("span", { class: "link__label", text: l.label }),
        el("span", { class: "link__meta" }, [
          l.handle ? el("span", { class: "link__handle", text: l.handle }) : null,
          l.note ? document.createTextNode((l.handle ? "  ·  " : "") + l.note) : null,
        ]),
      ]),
      el("span", { class: "link__go" }, [icon("arrow")]),
    ]);
    if (isExternal(l.url)) { a.target = "_blank"; a.rel = "noopener me"; }
    var li = el("li", {}, [a]);
    li.style.setProperty("--i", delay++);
    list.appendChild(li);
  });

  // Releases: loaded live from the public itch.io RSS feeds (they send CORS headers)
  var grid = document.getElementById("release-grid");
  var cfg = S.itch || {};
  var KIND = {
    "games": "Game", "game-assets": "Asset", "tools": "Tool", "game-mods": "Mod",
    "soundtracks": "Soundtrack", "comics": "Comic", "books": "Book",
    "physical-games": "Physical game", "misc": "Other",
  };
  var PLATFORM = { windows: "Windows", osx: "macOS", mac: "macOS", linux: "Linux", android: "Android", ios: "iOS", html5: "Web", web: "Web" };
  var CACHE_KEY = "itch-releases:" + cfg.user;
  var dateFmt = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" });

  if (cfg.user) document.getElementById("all-releases").href = "https://" + cfg.user + ".itch.io";

  function text(item, tag) {
    var n = item.getElementsByTagName(tag)[0];
    return n ? n.textContent.trim() : "";
  }

  function parseFeed(xml, category) {
    var doc = new DOMParser().parseFromString(xml, "application/xml");
    return Array.prototype.map.call(doc.getElementsByTagName("item"), function (item) {
      var descDoc = new DOMParser().parseFromString(text(item, "description"), "text/html");
      var platformsNode = item.getElementsByTagName("platforms")[0];
      var platforms = platformsNode
        ? Array.prototype.map.call(platformsNode.children, function (c) { return PLATFORM[c.tagName.toLowerCase()] || c.tagName; })
        : [];
      return {
        title: text(item, "plainTitle") || text(item, "title"),
        url: text(item, "link"),
        cover: text(item, "imageurl"),
        description: (descDoc.body.textContent || "").trim(),
        price: text(item, "price"),
        currency: text(item, "currency"),
        created: Date.parse(text(item, "createDate") || text(item, "pubDate")) || 0,
        kind: KIND[category] || "Release",
        platforms: platforms,
      };
    });
  }

  function priceLabel(r) {
    var n = parseFloat(String(r.price).replace(/[^0-9.]/g, ""));
    if (!n) return "Free";
    try { return new Intl.NumberFormat("en", { style: "currency", currency: r.currency || "USD" }).format(n); }
    catch (e) { return r.price; }
  }

  function renderReleases(items) {
    grid.textContent = "";
    grid.removeAttribute("aria-busy");
    if (!items.length) {
      grid.appendChild(el("li", { class: "release-empty", text: "Nothing here yet. New releases will show up automatically." }));
      return;
    }
    items.forEach(function (r, i) {
      var tags = [priceLabel(r)].concat(r.platforms);
      var a = el("a", { class: "release", href: r.url, target: "_blank", rel: "noopener" }, [
        el("div", { class: "release__cover" }, [
          r.cover ? el("img", { src: r.cover, alt: "", loading: "lazy", width: "315", height: "250" }) : null,
        ]),
        el("div", { class: "release__body" }, [
          el("span", { class: "release__kind", text: r.kind + (r.created ? " · " + dateFmt.format(r.created) : "") }),
          el("h3", { class: "release__title", text: r.title }),
          r.description ? el("p", { class: "release__desc", text: r.description }) : null,
          el("ul", { class: "release__tags", role: "list" }, tags.map(function (t) { return el("li", { text: t }); })),
        ]),
      ]);
      var li = el("li", {}, [a]);
      li.style.setProperty("--i", i);
      grid.appendChild(li);
    });
  }

  function renderError() {
    grid.textContent = "";
    grid.removeAttribute("aria-busy");
    var li = el("li", { class: "release-empty" }, [
      document.createTextNode("Couldn't load releases right now. "),
      el("a", { href: "https://" + cfg.user + ".itch.io", target: "_blank", rel: "noopener", text: "See them on itch.io" }),
    ]);
    grid.appendChild(li);
  }

  function readCache() {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY)); } catch (e) { return null; }
  }

  function loadReleases() {
    if (!cfg.user) return;
    var cached = readCache();
    var fresh = cached && Date.now() - cached.t < (cfg.cacheMinutes || 30) * 60000;
    if (cached && cached.items) renderReleases(cached.items);
    if (fresh) return;

    var cats = cfg.categories || Object.keys(KIND);
    Promise.all(cats.map(function (cat) {
      return fetch("https://itch.io/" + cat + "/newest/by-" + encodeURIComponent(cfg.user) + ".xml")
        .then(function (res) { if (!res.ok) throw new Error(res.status); return res.text(); })
        .then(function (xml) { return parseFeed(xml, cat); })
        .catch(function () { return null; });
    })).then(function (results) {
      if (results.every(function (r) { return r === null; })) {
        if (!cached) renderError();
        return;
      }
      var seen = {};
      var items = [].concat.apply([], results.filter(Boolean))
        .filter(function (r) { if (!r.url || seen[r.url]) return false; seen[r.url] = 1; return true; })
        .sort(function (a, b) { return b.created - a.created; })
        .slice(0, cfg.limit || 6);
      try { localStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), items: items })); } catch (e) {}
      renderReleases(items);
    });
  }

  // loading placeholders keep the layout stable while the feeds arrive
  grid.setAttribute("aria-busy", "true");
  for (var k = 0; k < 2; k++) {
    grid.appendChild(el("li", { class: "release release--loading", "aria-hidden": "true" }, [
      el("div", { class: "release__cover" }), el("div", { class: "release__body" }, [el("span"), el("span"), el("span")]),
    ]));
  }
  loadReleases();

  // Stagger the static reveal blocks
  Array.prototype.forEach.call(document.querySelectorAll(".profile .reveal"), function (n, i) {
    n.style.setProperty("--i", i);
  });
  var tail = document.querySelectorAll(".releases__head, .footer");
  Array.prototype.forEach.call(tail, function (n) { n.style.setProperty("--i", delay++); });
})();
