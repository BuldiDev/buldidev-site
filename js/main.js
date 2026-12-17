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

  // Releases: js/releases.js, which the "Latest releases" workflow rebuilds from the itch.io profile
  var grid = document.getElementById("release-grid");
  var cfg = S.itch || {};
  var dateFmt = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" });

  if (cfg.user) document.getElementById("all-releases").href = "https://" + cfg.user + ".itch.io";

  function priceLabel(r) {
    return parseFloat(String(r.price || "").replace(/[^0-9.]/g, "")) ? r.price : "Free";
  }

  function renderReleases(items) {
    grid.textContent = "";
    if (!items.length) {
      grid.appendChild(el("li", { class: "release-empty", text: "Nothing here yet. New releases will show up automatically." }));
      return;
    }
    items.forEach(function (r, i) {
      var tags = [priceLabel(r)].concat(r.platforms || []);
      var created = Date.parse(r.created);
      var a = el("a", { class: "release", href: r.url, target: "_blank", rel: "noopener" }, [
        el("div", { class: "release__cover" }, [
          r.cover ? el("img", { src: r.cover, alt: "", loading: "lazy", width: "315", height: "250" }) : null,
        ]),
        el("div", { class: "release__body" }, [
          el("span", { class: "release__kind", text: (r.kind || "Release") + (created ? " · " + dateFmt.format(created) : "") }),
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

  renderReleases((window.RELEASES || []).slice(0, cfg.limit || 6));

  // Stagger the static reveal blocks
  Array.prototype.forEach.call(document.querySelectorAll(".profile .reveal"), function (n, i) {
    n.style.setProperty("--i", i);
  });
  var tail = document.querySelectorAll(".releases__head, .footer");
  Array.prototype.forEach.call(tail, function (n) { n.style.setProperty("--i", delay++); });
})();
