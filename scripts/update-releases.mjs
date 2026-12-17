// Rebuilds js/releases.js from the public itch.io profile named in js/data.js.
// The profile lists a project as soon as it is public, while the itch.io RSS feeds
// only get it days later, once itch.io has indexed it.
// Run by .github/workflows/releases.yml, or by hand: node scripts/update-releases.mjs
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import vm from "node:vm";

const ROOT = new URL("../", import.meta.url);
const OUT = new URL("js/releases.js", ROOT);
const HEADER =
  "/* Latest releases, rebuilt from the public itch.io profile by scripts/update-releases.mjs.\n" +
  " * Do not edit by hand: the next run overwrites it. */\n";

const KIND = {
  "games": "Game", "game-assets": "Asset", "tools": "Tool", "game-mods": "Mod",
  "soundtracks": "Soundtrack", "comics": "Comic", "books": "Book",
  "physical-games": "Physical game", "misc": "Other",
};
const PLATFORM = { windows: "Windows", macos: "macOS", "mac os x": "macOS", linux: "Linux", android: "Android", ios: "iOS" };
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Runs one of the site's data scripts (they only assign to `window`) and returns what it set. */
async function readWindow(url) {
  const win = {};
  try { vm.runInNewContext(await readFile(url, "utf8"), { window: win }); } catch (e) { if (e.code !== "ENOENT") throw e; }
  return win;
}

async function get(url) {
  const res = await fetch(url, { redirect: "follow" });
  if (res.status === 429) {
    await res.body?.cancel();
    const header = res.headers.get("retry-after")?.trim();
    const delay = !header ? NaN : /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
    const error = new Error(url + " answered 429");
    error.retryAfter = Number.isNaN(delay) ? 30000 : Math.max(1000, delay);
    throw error;
  }
  if (!res.ok) throw new Error(url + " answered " + res.status);
  return res.text();
}

function decode(html) {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .trim();
}

function attr(tag, name) {
  const m = tag.match(new RegExp("\\b" + name + '="([^"]*)"'));
  return m ? decode(m[1]) : "";
}

/** The creator's own projects on their profile page, in the order the page shows them. */
function parseProfile(html, user) {
  const own = "https://" + user.toLowerCase() + ".itch.io/";
  const seen = new Set();
  const list = [];
  // every project on the page is a <div data-game_id="…"> cell; the ones bought or collected belong to other creators
  for (const cell of html.split(/<div (?=[^>]*\bdata-game_id=")/).slice(1)) {
    const id = Number(attr(cell.slice(0, cell.indexOf(">")), "data-game_id"));
    const link = cell.match(/<a\b([^>]*\bclass="title game_link"[^>]*)>([\s\S]*?)<\/a>/);
    if (!id || !link || seen.has(id)) continue;
    const url = attr(link[1], "href");
    if (!url.toLowerCase().startsWith(own)) continue;
    seen.add(id);

    const img = cell.match(/<img\b[^>]*>/);
    const text = cell.match(/<div\b[^>]*\bclass="game_text"[^>]*>([\s\S]*?)<\/div>/);
    const price = cell.match(/\bclass="price_value"[^>]*>([\s\S]*?)</);
    const platforms = [];
    if (/\bclass="web_flag"/.test(cell)) platforms.push("Web");
    for (const m of cell.matchAll(/\btitle="Download for ([^"]+)"/g)) {
      const name = PLATFORM[m[1].toLowerCase()] || decode(m[1]);
      if (!platforms.includes(name)) platforms.push(name);
    }
    list.push({
      id,
      title: decode(link[2]),
      url,
      cover: img ? attr(img[0], "data-lazy_src") || attr(img[0], "src") : "",
      description: text ? decode(text[1]) : "",
      price: price ? decode(price[1]) : "",
      platforms,
    });
  }
  return list;
}

/** What only the project's own page says: when it was published and what kind of thing it is. */
function parsePage(html) {
  const out = {};
  // older pages have no "Published" row; some carry a "Release date" the creator typed in, some have no date at all
  const date = (row) => html.match(new RegExp("<td>" + row + '</td><td><abbr title="(\\d{1,2}) ([A-Za-z]+) (\\d{4}) @ (\\d{1,2}):(\\d{2}) UTC"'));
  const published = date("Published") || date("Release date");
  if (published) {
    const month = MONTHS.indexOf(published[2].toLowerCase());
    if (month >= 0) out.created = new Date(Date.UTC(+published[3], month, +published[1], +published[4], +published[5])).toISOString();
  }
  // the breadcrumb starts with the section of itch.io the project is in ("https://itch.io/game-assets")
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    let data;
    try { data = JSON.parse(m[1]); } catch (e) { continue; }
    if (data["@type"] !== "BreadcrumbList") continue;
    const first = (data.itemListElement || []).find((i) => i.position === 1);
    const slug = first && first.item && String(first.item["@id"] || "").split("/").pop();
    if (KIND[slug]) out.kind = KIND[slug];
  }
  if (!out.kind) {
    const category = html.match(/<td>Category<\/td><td><a href="https:\/\/itch\.io\/([a-z-]+)"/);
    if (category && KIND[category[1]]) out.kind = KIND[category[1]];
  }
  return out;
}

const site = (await readWindow(new URL("js/data.js", ROOT))).SITE || {};
const user = site.itch && site.itch.user;
if (!user) throw new Error("js/data.js has no itch.user");

const before = (await readWindow(OUT)).RELEASES || [];
const known = new Map(before.map((r) => [r.id, r]));

async function getProfile(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await get(url);
    } catch (error) {
      if (error.retryAfter === undefined) throw error;
      // Leave time for project pages and the commit within the five-minute job.
      if (attempt === 1 && error.retryAfter <= 60000) {
        console.warn("itch.io rate limit; retrying in " + error.retryAfter / 1000 + "s");
        await sleep(error.retryAfter);
        continue;
      }
      if (!before.length) throw error;
      console.warn("::warning::itch.io rate limit (429). Keeping js/releases.js until the next run.");
      return null;
    }
  }
}

const profile = await getProfile("https://" + user + ".itch.io/");
if (profile === null) process.exit(0);
const found = parseProfile(profile, user);
if (!found.length && before.length) {
  // an empty profile after a full one is far more likely a page this script no longer reads than a creator with nothing left
  throw new Error("No project found on the profile page: js/releases.js left as it was");
}

for (const r of found) {
  const old = known.get(r.id);
  if (old && old.kind) {
    // its page was read on an earlier run, and neither of these changes afterwards
    r.kind = old.kind;
    if (old.created) r.created = old.created;
    continue;
  }
  try {
    Object.assign(r, parsePage(await get(r.url)));
  } catch (e) {
    console.warn("Could not read " + r.url + ": " + e.message); // listed anyway; the next run tries again
  }
}

// newest first; if a page gave no date, the order of the profile is kept (itch.io puts the newest first there too)
if (found.every((r) => r.created)) found.sort((a, b) => Date.parse(b.created) - Date.parse(a.created));

// the same fields in the same order on every run, so the file changes only when a release does
const list = found.map((r) => ({
  id: r.id, title: r.title, url: r.url, cover: r.cover, description: r.description,
  kind: r.kind || "", created: r.created || "", price: r.price, platforms: r.platforms,
}));
const text = HEADER + "window.RELEASES = " + JSON.stringify(list, null, 2) + ";\n";
let current = "";
try { current = await readFile(OUT, "utf8"); } catch (e) {}
if (text === current) {
  console.log("No change: " + list.length + " releases");
} else {
  await writeFile(OUT, text);
  console.log("Wrote js/releases.js: " + list.map((r) => r.title).join(" | "));
}
