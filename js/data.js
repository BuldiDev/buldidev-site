/*
 * BuldiDev — site content.
 * Edit this file to add social links or releases. No build step: save and reload.
 */
window.SITE = {
  name: "Buldi",
  role: "GameDev",
  bio: "I make games and open-source tools for Godot. Follow along wherever you hang out.",
  avatar: "assets/img/avatar-400.png",

  /* Social links, shown in this order. The first one with `primary: true` is highlighted.
   * icon: "itch" | "github" | "youtube" | "x" | "bluesky" | "discord" | "tiktok" | "instagram" | "mail" | "link" */
  links: [
    { label: "itch.io", handle: "buldidev.itch.io", url: "https://buldidev.itch.io", icon: "itch",
      note: "Games, assets & devlogs", primary: true },
    { label: "GitHub", handle: "@BuldiDev", url: "https://github.com/BuldiDev", icon: "github",
      note: "Open-source code" },
    { label: "YouTube", handle: "@BuldiDev", url: "https://www.youtube.com/@BuldiDev", icon: "youtube",
      note: "Videos" },
    { label: "TikTok", handle: "@buldidev", url: "https://www.tiktok.com/@buldidev", icon: "tiktok",
      note: "Short clips" },
    { label: "Instagram", handle: "@buldidev", url: "https://www.instagram.com/buldidev/", icon: "instagram",
      note: "Posts & reels" },
    // { label: "X",         handle: "@buldidev", url: "https://x.com/buldidev",              icon: "x",         note: "Dev updates" },
    // { label: "Bluesky",   handle: "@buldidev", url: "https://bsky.app/profile/buldidev",   icon: "bluesky",   note: "Dev updates" },
    // { label: "Discord",   handle: "Community", url: "https://discord.gg/xxxx",             icon: "discord",   note: "Come say hi" },
    // { label: "Email",     handle: "hello@…",   url: "mailto:hello@example.com",           icon: "mail",      note: "Work & collabs" },
  ],

  /* Latest releases are loaded live from your public itch.io RSS feeds.
   * New uploads show up automatically: nothing to edit here. */
  itch: {
    user: "buldidev",
    limit: 6,            // how many releases to show
    cacheMinutes: 30,    // browser cache, keeps the page fast
    categories: ["games", "game-assets", "tools", "game-mods", "soundtracks", "comics", "books", "physical-games", "misc"],
  },
};
