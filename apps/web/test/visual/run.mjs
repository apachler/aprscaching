// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The visual and accessibility harness: renders the app's surfaces against the demo fixtures
 * (src/demo/fixtures.ts, `/?demo=app`) in the dark, light and Phosphor themes at a phone (390×844) and a
 * desktop (1280×800) viewport (`--views` picks others: narrow phones, a tablet, short and tall desktops), saves a
 * screenshot of each, runs axe-core (WCAG 2.0–2.2 A/AA) on each, and writes an HTML index beside them. The landing
 * also has its hero text measured against the rendered contour lines behind it, which axe cannot see (heroContrast).
 * Nothing leaves the machine: the built app is served locally and every third-party request is refused.
 *
 *   pnpm --filter @aprscaching/web build
 *   node apps/web/test/visual/run.mjs [--only map,detail] [--themes dark,light] [--views phone] [--no-shots]
 *
 * Output: apps/web/test/visual/out/ (gitignored): <surface>-<theme>-<view>.png, axe.json, index.html.
 * It exits non-zero when axe reports a serious or critical violation that is not in ALLOW below, so a CI job
 * can run it; screenshots are evidence for review, never compared pixel by pixel.
 * Browser: $CHROMIUM_PATH, else playwright-core's registry (`pnpm exec playwright-core install chromium`).
 */
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(HERE, "../../dist");
const OUT = path.join(HERE, "out");
const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

/** axe rules allowed to fail, each with the reason; keep it short and dated. */
const ALLOW = new Map([
  // MapLibre's canvas and its attribution control are third-party markup the app does not render
  ["region:.maplibregl-ctrl-attrib", "MapLibre's attribution control sits outside the app's landmarks"],
  [
    "target-size:summary",
    "MapLibre's compact attribution toggle is 24×24 (styles/surfaces/map.css); axe flags it while MapLibre is still laying the control out",
  ],
]);

const VIEWS = {
  phone: { width: 390, height: 844, isMobile: true, hasTouch: true },
  desktop: { width: 1280, height: 800 },
  // the layout sweep (`--views`): narrow phones, a short and a tall laptop, a tall desktop window
  "phone-320": { width: 320, height: 640, isMobile: true, hasTouch: true },
  "phone-340": { width: 340, height: 720, isMobile: true, hasTouch: true },
  "phone-360": { width: 360, height: 760, isMobile: true, hasTouch: true },
  // the compact rail's range (681–1023px), on a touch screen
  tablet: { width: 820, height: 1180, isMobile: true, hasTouch: true, kind: "tablet" },
  "desktop-600": { width: 1280, height: 600 },
  "desktop-1000": { width: 1280, height: 1000 },
  tall: { width: 1868, height: 1891 },
};
/** The views a run renders unless `--views` names others (CI runs these). */
const DEFAULT_VIEWS = ["phone", "desktop"];
/** A view's kind, for a surface's `views` list: the tablet, every phone-* view a phone, every other one a desktop. */
const kindOf = (view) => VIEWS[view].kind ?? (VIEWS[view].isMobile ? "phone" : "desktop");
const THEMES = ["dark", "light", "phosphor"];

/**
 * The surfaces: a persona, a query, and the steps that open it. `wait` is a selector that shows the surface
 * is up. Opening a surface uses the app's own deep links (?view=) or its own controls, like a person would.
 */
const SURFACES = [
  { name: "landing", as: "out", query: "", wait: ".landing" },
  {
    name: "signin",
    as: "out",
    query: "",
    wait: ".landing",
    steps: [["click", "text=/^Sign in/i"]],
    after: "form, .signin",
  },
  // a join link from the landing's form or the project's sites: sign-in opens on the call, already checked
  { name: "join", as: "out", url: "/join?call=OE8APR&demo=app&as=out", wait: ".landing", after: "text=new account" },
  // the public tours: the app on demo data under their banner, with their coach marks
  { name: "tour-game", url: "/tour/game?t=1", wait: ".tour-banner", after: ".tour-card" },
  {
    name: "tour-game-log",
    url: "/tour/game?t=1",
    wait: ".tour-banner",
    steps: [["click", ".tour-actions button.primary"]],
    after: '.tour-scrim[data-anchored="true"]',
  },
  { name: "tour-shack", url: "/tour/shack?t=1", wait: ".tour-banner", after: ".tour-card" },
  // signed out because the callsign moved to its licensee: the notice says why and offers the data
  { name: "session-ended", as: "ended", query: "", wait: ".landing", after: "text=is no longer yours" },
  // an account with no passkey and no email: the bar over the map, and the warning in Settings → Account
  { name: "recovery", as: "fresh", query: "", wait: ".recovery-notice" },
  { name: "recovery-settings", as: "fresh", query: "?view=settings", wait: ".recovery-inline" },
  { name: "map", as: "user", query: "", wait: ".topbar" },
  // a shared view with the spots layer on: a park activation's card, with the button to the cache beside it
  {
    name: "spot",
    as: "user",
    query: "?v=spots",
    wait: ".spot-pin",
    steps: [["click", ".spot-pin"]],
    after: ".spot-card .spot-cta",
  },
  // the top bar's search field from 960px up; narrower screens open it in a sheet from the search button
  {
    name: "search",
    as: "user",
    query: "",
    views: ["desktop"],
    wait: ".topbar",
    steps: [["fill", ".topsearch input", "Schloss"]],
    after: ".search-pop",
  },
  {
    name: "search-sheet",
    as: "user",
    query: "",
    views: ["phone"],
    wait: ".topbar",
    steps: [
      ["click", ".search-ic"],
      ["fill", ".in-sheet .topsearch input", "Schloss"],
    ],
    after: ".in-sheet .search-pop",
  },
  // the phone's More sheet: every destination the rail has that is not a tab
  {
    name: "more",
    as: "user",
    query: "",
    views: ["phone"],
    wait: ".tabbar",
    steps: [["click", ".tabbar button[aria-haspopup=dialog]"]],
    after: ".more-list",
  },
  {
    name: "detail",
    as: "user",
    query: "?view=nearby",
    wait: ".ccard",
    steps: [["click", ".ccard >> nth=0"]],
    after: ".detail-meta",
  },
  // a Tier-A find's packet route, opened from its log: sender, digipeaters, the attested receiver
  {
    name: "detail-route",
    as: "user",
    query: "?view=nearby",
    wait: ".ccard",
    steps: [
      ["click", ".ccard:has-text('Schlossberg')"],
      ["click", ".logrow-route > button >> nth=0"],
    ],
    after: ".logrow .proute-hops",
  },
  // the owner's edit form, with its stages, from the cache the persona hid
  {
    name: "edit",
    as: "user",
    query: "?view=nearby",
    wait: ".ccard",
    steps: [
      ["click", ".ccard:has-text('Schlossberg')"],
      ["click", "role=button[name='Edit's]"],
    ],
    after: ".stage-edit-list",
  },
  // a living cache names the station it rides on
  {
    name: "living",
    as: "user",
    query: "?view=nearby",
    wait: ".ccard",
    steps: [["click", ".ccard:has-text('on the move')"]],
    after: ".living-station",
  },
  // My stations, with a living cache's rendezvous switch under its station
  {
    name: "mystations",
    as: "user",
    query: "?view=settings",
    wait: "text=My stations",
    steps: [
      ["click", "button:has-text('My stations')"],
      ["scroll", ".station-card .setrow"],
    ],
    after: ".station-card .setrow",
  },
  // My radio (browser): the transmit section and this tab's Recent transmissions
  {
    name: "myradio",
    as: "user",
    query: "?view=settings",
    wait: "text=My radio (browser)",
    steps: [
      ["click", "button:has-text('My radio (browser)')"],
      ["scroll", ".tx-log-block"],
    ],
    after: ".tx-log li",
  },
  { name: "nearby", as: "user", query: "?view=nearby" },
  { name: "filter", as: "user", query: "?view=filter" },
  { name: "alerts", as: "user", query: "?view=alerts" },
  { name: "hide", as: "user", query: "?view=hide" },
  // the hide form's radio coverage: the switch on, a typed pin inside the attested receiver's circle, the key
  {
    name: "hide-coverage",
    as: "user",
    query: "?view=hide",
    wait: ".coord-entry",
    steps: [
      ["click", "button[role=switch][aria-label='Radio coverage']"],
      ["fill", ".coord-entry input", "47.07600, 15.43900"],
      ["click", "button:has-text('Place pin')"],
      ["scroll", ".coverage-key"],
    ],
    after: ".coverage-line .inline-note",
  },
  // the first-run tour: it starts when a visitor explores the map, with the tour not yet seen
  {
    name: "tour",
    as: "out",
    query: "",
    tour: true,
    wait: ".landing",
    steps: [["click", "text=Explore the live map"]],
    after: "[role=dialog]",
  },
  { name: "filter", as: "user", query: "?view=filter" },
  { name: "activity", as: "user", query: "?view=activity" },
  { name: "messages", as: "user", query: "?view=messages" },
  {
    name: "compose",
    as: "user",
    query: "?view=messages",
    steps: [["click", "button:has-text('New message')"]],
  },
  { name: "ranks", as: "user", query: "?view=ranks" },
  { name: "profile", as: "user", query: "?view=profile" },
  { name: "settings", as: "user", query: "?view=settings" },
  // Help & credits, with the instance's About card and the bug-report link
  {
    name: "about",
    as: "user",
    query: "?view=settings",
    wait: ".panel",
    steps: [
      ["click", "button:has-text('Help & credits')"],
      ["scroll", ".about-facts"],
    ],
    after: ".about-facts",
  },
  { name: "offline", as: "user", query: "?view=offline" },
  // a new pack: the size switch under the locator, then the cache-type checkboxes
  {
    name: "newpack-size",
    as: "user",
    query: "?view=offline",
    wait: ".newpack",
    steps: [["scroll", ".newpack > p"]],
  },
  {
    name: "newpack",
    as: "user",
    query: "?view=offline",
    wait: ".newpack",
    steps: [
      ["click", "button:has-text('Only some cache types')"],
      ["scroll", ".pack-types"],
    ],
    after: ".pack-types",
  },
  { name: "shack", as: "user", query: "?view=shack" },
  { name: "terminal", as: "user", query: "?view=terminal" },
  { name: "bbs", as: "user", query: "?view=bbs" },
  { name: "tools", as: "user", query: "?view=tools" },
  // the packet decoder, a project tool installed from the bundled registry, opened the way its rail pin opens it,
  // with a sample decoded
  {
    name: "tools-decoder",
    as: "user",
    query: "?view=tools&tool=packet-decoder",
    tools: ["packet-decoder"],
    wait: ".tools-panel textarea",
    // pressed, not clicked: on the phone sheet a click's scroll-into-view never settles under the fixed clock
    steps: [
      ["press", "button:has-text('Use a sample')"],
      ["press", "button:text-is('Decode')"],
    ],
    after: ".tool-out",
  },
  { name: "rig", as: "user", query: "?view=rig" },
  { name: "station", as: "user", query: "?view=station&call=OE6XRR-9", wait: ".station-route" },
  { name: "admin", as: "sysop", query: "?view=admin" },
  // Instance settings, opened by the admin search: the imprint saved here, then retention's fields
  {
    name: "admin-settings",
    as: "sysop",
    query: "?view=admin",
    wait: ".panel .srch input",
    steps: [
      ["fill", ".panel .srch input", "imprint"],
      ["click", "button.group-toggle:has-text('Instance settings')"],
      ["scroll", ".iset"],
    ],
    after: ".iset",
  },
  {
    name: "admin-retention",
    as: "sysop",
    query: "?view=admin",
    wait: ".panel .srch input",
    steps: [
      ["fill", ".panel .srch input", "retention"],
      ["click", "button.group-toggle:has-text('Instance settings')"],
      ["scroll", ".iset-fields"],
    ],
    after: ".iset-fields",
  },
  // the nav rail with every Shack app and two tools pinned: the pinned section scrolls, the bottom group stays in view
  {
    name: "rail-pinned",
    as: "sysop",
    query: "?view=messages",
    views: ["desktop"],
    pins: ["terminal", "bbs", "tools", "rig", "node", "remote", "tool:packet-decoder", "tool:mheard"],
    tools: ["packet-decoder", "mheard"],
    wait: ".rail",
  },
  { name: "node", as: "sysop", query: "?view=node" },
  { name: "remote", as: "sysop", query: "?view=remote" },
  { name: "ui", as: "user", url: "/?demo=ui", wait: "main", fullPage: true },
  { name: "packet-harness", as: "user", url: "/?demo=packet", wait: "body" },
];

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1]?.split(",") : null;
}

function findChromium() {
  if (process.env.CHROMIUM_PATH && existsSync(process.env.CHROMIUM_PATH)) return process.env.CHROMIUM_PATH;
  try {
    const p = chromium.executablePath();
    if (p && existsSync(p)) return p;
  } catch {
    /* no registry browser */
  }
  return null;
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
  ".jpg": "image/jpeg",
  ".avif": "image/avif",
};

function serve() {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url, "http://x");
      let file = path.join(DIST, decodeURIComponent(url.pathname));
      if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory())
        file = path.join(DIST, "index.html");
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" });
      res.end(readFileSync(file));
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

async function holdTheme(page, theme) {
  await page.evaluate((t) => {
    const html = document.documentElement;
    const apply = () => {
      if (html.dataset.theme !== t) html.dataset.theme = t;
    };
    apply();
    if (!window.__holdTheme) {
      window.__holdTheme = new MutationObserver(apply);
      window.__holdTheme.observe(html, { attributes: true, attributeFilter: ["data-theme"] });
    }
  }, theme);
}

async function open(page, origin, s, theme) {
  // the map opens on the fixtures' region (MapLibre keeps its position in the hash)
  const url = s.url
    ? `${origin}${s.url}&theme=${theme}`
    : `${origin}/${s.query || ""}${s.query ? "&" : "?"}demo=app&as=${s.as}${s.tour ? "&tour=1" : ""}${s.pins ? `&pins=${s.pins.join(",")}` : ""}${s.tools ? `&tools=${s.tools.join(",")}` : ""}#14/47.0725/15.4380`;
  // a fresh document for every surface: going to the URL the page already shows would keep the last surface's
  // state (an open sheet, a filled field) instead of loading it again
  await page.goto("about:blank");
  // the UI kit's frames are whole app instances, which never settle into network idle together
  await page.goto(url, { waitUntil: s.fullPage ? "load" : "networkidle", timeout: 60000 });
  await holdTheme(page, theme);
  if (s.wait) await page.waitForSelector(s.wait, { timeout: 15000 });
  for (const [kind, sel, value] of s.steps ?? []) {
    if (kind === "click") await page.click(sel, { timeout: 8000 });
    if (kind === "press") await page.locator(sel).first().press("Enter", { timeout: 8000 });
    if (kind === "fill") await page.fill(sel, value, { timeout: 8000 });
    if (kind === "scroll") await page.locator(sel).first().scrollIntoViewIfNeeded({ timeout: 8000 });
    await page.waitForTimeout(400);
  }
  if (s.after) await page.waitForSelector(s.after, { timeout: 8000 }).catch(() => {});
  if (s.fullPage) await page.waitForTimeout(6000); // the frames load whole app instances
  await page.waitForTimeout(800); // map tiles, fonts and transitions settle
  // one-shot animations (the landing's receipt) jump to their end, so nothing is measured half faded in
  await page.evaluate(() => {
    for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish();
  });
}

async function main() {
  if (!existsSync(path.join(DIST, "index.html")))
    throw new Error("build the app first: pnpm --filter @aprscaching/web build");
  const exe = findChromium();
  if (!exe) {
    if (process.env.CI) throw new Error("no Chromium: pnpm exec playwright-core install --with-deps chromium");
    console.log("SKIP visual harness: no Chromium (set CHROMIUM_PATH or `pnpm exec playwright-core install chromium`)");
    return;
  }
  const only = arg("only");
  const themes = arg("themes") ?? THEMES;
  const views = arg("views") ?? DEFAULT_VIEWS;
  const unknown = views.filter((v) => !VIEWS[v]);
  if (unknown.length) throw new Error(`unknown view ${unknown.join(", ")}; known: ${Object.keys(VIEWS).join(", ")}`);
  const shots = !process.argv.includes("--no-shots");
  mkdirSync(OUT, { recursive: true });

  const server = await serve();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({
    executablePath: exe,
    args: ["--no-sandbox", "--use-gl=swiftshader", "--enable-unsafe-swiftshader"],
  });
  const results = [];
  try {
    for (const view of views) {
      for (const theme of themes) {
        const { kind: _kind, ...device } = VIEWS[view];
        const ctx = await browser.newContext({
          viewport: { width: device.width, height: device.height },
          deviceScaleFactor: 1,
          locale: "en-US",
          timezoneId: "Europe/Vienna",
          serviceWorkers: "block",
          colorScheme: theme === "light" ? "light" : "dark",
          ...device,
        });
        // third-party requests never leave: the map falls back to its offline graticule
        await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
        // the theme: the app's own setting (Phosphor; the rest read as the default), and after load the
        // attribute the token layer keys off, held against the app re-applying its own
        await ctx.addInitScript((t) => {
          try {
            if (!location.search.includes("tour=1")) localStorage.setItem("acs.tour.seen", "1");
            localStorage.setItem("acs.locale", JSON.stringify({ theme: t }));
            const pins = new URLSearchParams(location.search).get("pins");
            localStorage.setItem("acs.pins", JSON.stringify(pins ? pins.split(",") : []));
            // a station's sheet stays open only while the live-stations layer is on
            if (location.search.includes("view=station")) localStorage.setItem("acs.layer.stations", "1");
          } catch {
            /* storage refused */
          }
        }, theme);
        // the fixtures' clock (src/demo/fixtures.ts NOW), so "2 min ago" reads the same in every run
        await ctx.clock.setFixedTime(new Date(Date.UTC(2026, 9, 1, 14, 30)));
        const page = await ctx.newPage();
        for (const s of SURFACES) {
          if (only && !only.includes(s.name)) continue;
          if (s.views && !s.views.includes(kindOf(view))) continue;
          const id = `${s.name}-${theme}-${view}`;
          const row = { id, surface: s.name, theme, view, error: null, violations: [], layout: [] };
          try {
            await open(page, origin, s, theme);
            if (shots) await page.screenshot({ path: path.join(OUT, `${id}.png`), fullPage: !!s.fullPage });
            if (!s.fullPage) row.layout = await page.evaluate(layoutFindings);
            if (s.name === "landing") row.layout.push(...(await heroContrast(page)));
            await page.addScriptTag({ content: AXE });
            const r = await page.evaluate(() =>
              window.axe.run(document, {
                runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
                resultTypes: ["violations"],
              }),
            );
            row.violations = r.violations.map((v) => ({
              id: v.id,
              impact: v.impact,
              help: v.help,
              nodes: v.nodes.slice(0, 5).map((n) => n.target.join(" ")),
              count: v.nodes.length,
            }));
          } catch (e) {
            row.error = String(e.message ?? e).split("\n")[0];
          }
          results.push(row);
          const serious = row.violations.filter((v) => v.impact === "serious" || v.impact === "critical").length;
          console.log(
            `${row.error ? "ERR " : "    "}${id.padEnd(34)} ${row.error ?? `${row.violations.length} axe rules (${serious} serious/critical)`}`,
          );
          for (const f of row.layout) console.log(`      layout: ${f}`);
        }
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
  }
  if (process.argv.includes("--keyboard")) await keyboardWalk(exe, origin);
  server.close();

  writeFileSync(path.join(OUT, "axe.json"), JSON.stringify(results, null, 2));
  writeFileSync(path.join(OUT, "index.html"), indexHtml(results, shots));
  const blocking = results.flatMap((r) =>
    r.violations
      .filter(
        (v) => (v.impact === "serious" || v.impact === "critical") && !v.nodes.every((n) => ALLOW.has(`${v.id}:${n}`)),
      )
      .map((v) => `${r.id}: ${v.id} (${v.impact}) ${v.help}`),
  );
  const layout = results.flatMap((r) => r.layout.map((f) => `${r.id}: ${f}`));
  console.log(
    `\n${results.length} renders, ${results.filter((r) => r.error).length} errors, ${blocking.length} serious/critical axe findings, ${layout.length} layout findings → ${path.relative(process.cwd(), OUT)}/index.html`,
  );
  if (process.argv.includes("--strict") && (blocking.length || layout.length || results.some((r) => r.error)))
    process.exit(1);
}

/**
 * Layout findings, run in the page: the document scrolling at all (the shell spans the viewport, so a taller or
 * wider document is something escaping it: an empty band below the app, a sideways scroll on a phone), and a
 * control or text in a panel or sheet that reaches past the panel's own edge (a clipped field, a switch wider
 * than its card). Content inside a container that scrolls sideways on purpose (a table, a terminal) is not a
 * finding.
 */
function layoutFindings() {
  const out = [];
  const de = document.documentElement;
  if (de.scrollHeight > innerHeight + 1)
    out.push(`document is ${de.scrollHeight - innerHeight}px taller than the viewport`);
  if (de.scrollWidth > innerWidth + 1) out.push(`document is ${de.scrollWidth - innerWidth}px wider than the viewport`);
  const scrollsX = (el) => {
    for (let n = el.parentElement; n; n = n.parentElement) {
      const o = getComputedStyle(n).overflowX;
      if ((o === "auto" || o === "scroll") && n.scrollWidth > n.clientWidth) return true;
      if (n.matches(".panel, .sheet, .rail, .tabbar, .topbar")) return false;
    }
    return false;
  };
  // the words a control shows, leaving out a hint's tip and screen-reader text, which sit outside on purpose
  const textSpills = (el, r) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const host = t.parentElement;
      if (!t.textContent.trim() || host.closest(".sr-only, [role=tooltip], .tip")) continue;
      const hs = getComputedStyle(host);
      if (host !== el && (["absolute", "fixed"].includes(hs.position) || hs.transform !== "none")) continue;
      const range = document.createRange();
      range.selectNodeContents(t);
      const tr = range.getBoundingClientRect();
      if (tr.width && (tr.left < r.left - 1 || tr.right > r.right + 1)) return true;
    }
    return false;
  };
  const seen = new Set();
  for (const box of document.querySelectorAll(".panel, .sheet, .rail, .tabbar, .topbar")) {
    const b = box.getBoundingClientRect();
    if (!b.width || getComputedStyle(box).visibility === "hidden") continue;
    for (const el of box.querySelectorAll("button, input, select, textarea, label, a, p, h1, h2, h3, .seg, .muted")) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      // a control whose own words reach past its box: a label spilling out of its highlight or a squeezed button
      const spills = el.matches("button, a") && textSpills(el, r);
      if (!spills && r.right <= b.right + 1 && r.left >= b.left - 1) continue;
      if (el.closest(".sr-only") || scrollsX(el)) continue;
      const name = `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).join(".") : ""}`;
      const key = `${box.className.split(" ")[0]} ${name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const text = (el.textContent || el.getAttribute("placeholder") || "").trim().slice(0, 30);
      out.push(
        spills
          ? `${key} "${text}": its words reach past the control's edge`
          : `${key} "${text}" overflows its ${box.className.split(" ")[0]} by ${Math.round(Math.max(r.right - b.right, b.left - r.left))}px`,
      );
    }
  }
  // a panel or sheet is never wider than itself: a sideways scroll there is a row bleeding past its padding
  for (const p of document.querySelectorAll(".panel")) {
    if (!p.getClientRects().length) continue;
    if (p.scrollWidth > p.clientWidth + 1)
      out.push(`${p.className.split(" ")[0]} scrolls sideways by ${p.scrollWidth - p.clientWidth}px`);
    // the phone sheet's grip (its ::before) sits at the top of the padding: the first row starts below it
    const grip = getComputedStyle(p, "::before");
    const first = p.firstElementChild;
    if (grip.content !== "none" && grip.display !== "none" && first) {
      // measured as if scrolled to the top: a scrolled sheet carries its first row up past the grip on purpose
      const top = p.getBoundingClientRect().top + p.clientTop + parseFloat(getComputedStyle(p).paddingTop);
      const rowTop = first.getBoundingClientRect().top + p.scrollTop;
      if (first.getBoundingClientRect().height && rowTop < top - 1)
        out.push(`${p.className.split(" ")[0]}'s first row rides ${Math.round(top - rowTop)}px over the sheet's grip`);
    }
  }
  // the map's own controls and cards stay clear of the chrome over the map: a tap at a control's centre reaches it,
  // not the tab bar, the top bar or the rail (map markers pan under the chrome by design)
  for (const el of document.querySelectorAll(".mapwrap :is(button, a, input, select)")) {
    if (el.closest(".maplibregl-marker")) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(el).visibility === "hidden") continue;
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
    const hit = document.elementFromPoint(x, y);
    const chrome = hit?.closest(".tabbar, .topbar, .rail");
    if (chrome && !el.contains(hit)) {
      const name = `${el.tagName.toLowerCase()}.${String(el.className).trim().split(/\s+/).join(".")}`;
      out.push(
        `${name} "${(el.textContent || "").trim().slice(0, 30)}" is under the ${chrome.className.split(" ")[0]}`,
      );
    }
  }
  // a hinted badge's target (its box, transparent border included) overlaps no other control: where it does, a tap
  // there reaches whichever is drawn on top, and axe's target-size counts only the part left uncovered. Controls
  // are compared within the badge's own panel, sheet or dialog: the map's markers lie under it by design
  const controls = [...document.querySelectorAll("button, a[href], input, select, textarea, summary")]
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.width && r.height);
  for (const { el, r } of controls) {
    if (!el.matches("button.badge")) continue;
    const scope = el.closest(".panel, .sheet, dialog") ?? document.body;
    for (const o of controls) {
      if (o.el === el || o.el.contains(el) || el.contains(o.el) || !scope.contains(o.el)) continue;
      const w = Math.min(r.right, o.r.right) - Math.max(r.left, o.r.left);
      const h = Math.min(r.bottom, o.r.bottom) - Math.max(r.top, o.r.top);
      if (w > 0.5 && h > 0.5) {
        const name = (n) => `${n.tagName.toLowerCase()}.${String(n.className).trim().split(/\s+/).join(".")}`;
        out.push(`${name(el)} "${el.textContent.trim().slice(0, 30)}" overlaps ${name(o.el)} by ${Math.round(h)}px`);
        break;
      }
    }
  }
  // MapLibre writes a marker's position as the inline transform of the marker's root element, so a stylesheet
  // transform there never applies: a pin's shape is drawn by an element inside it
  const markers = [...document.querySelectorAll(".maplibregl-marker")];
  const ruleSets = (rules) =>
    [...rules].flatMap((r) => {
      if (r instanceof CSSMediaRule && !matchMedia(r.conditionText).matches) return [];
      const nested = r.cssRules ? ruleSets(r.cssRules) : [];
      return r instanceof CSSStyleRule ? [r, ...nested] : nested;
    });
  if (markers.length) {
    for (const sheet of document.styleSheets) {
      if (/maplibre/.test(sheet.href ?? "")) continue;
      let rules;
      try {
        rules = ruleSets(sheet.cssRules);
      } catch {
        continue; // a cross-origin sheet
      }
      for (const rule of rules) {
        const st = rule.style;
        if (!["transform", "rotate", "scale", "translate"].some((k) => st.getPropertyValue(k))) continue;
        let el;
        try {
          el = markers.find((m) => m.matches(rule.selectorText));
        } catch {
          continue; // a pseudo-element selector
        }
        if (el && !seen.has(rule.selectorText)) {
          seen.add(rule.selectorText);
          out.push(`${rule.selectorText} sets a transform on a MapLibre marker's root, which MapLibre overwrites`);
        }
      }
    }
  }
  // a cache pin is anchored at its root's bottom centre (markerLayers.ts), so that is where the teardrop's tip
  // points: the shape's lowest point sits on the cache's coordinate
  for (const pin of document.querySelectorAll(".maplibregl-marker.cache-pin")) {
    const shape = pin.querySelector(".cache-pin-shape");
    const r = pin.getBoundingClientRect();
    if (!shape || !r.width) continue;
    const s = shape.getBoundingClientRect();
    const dy = s.bottom - r.bottom;
    const dx = (s.left + s.right) / 2 - (r.left + r.right) / 2;
    if (Math.abs(dy) > 1 || Math.abs(dx) > 1) {
      out.push(`a cache pin's tip is ${Math.round(dx)}px, ${Math.round(dy)}px off its coordinate`);
      break;
    }
  }
  // a touch hit extension (styles/components/hittarget.css) on a control that is not positioned anchors to the
  // nearest positioned ancestor and covers it: taps meant for the controls beside it land on this one
  if (matchMedia("(pointer: coarse)").matches) {
    for (const el of document.querySelectorAll("button, a, [role=button], .sw")) {
      const after = getComputedStyle(el, "::after");
      if (after.content === "none" || after.position !== "absolute") continue;
      if (getComputedStyle(el).position !== "static" || !el.getClientRects().length) continue;
      const name = `${el.tagName.toLowerCase()}.${String(el.className).trim().split(/\s+/).join(".")}`;
      if (seen.has(name)) continue;
      seen.add(name);
      out.push(`${name}: its touch hit area is anchored to an ancestor (the control is position: static)`);
    }
  }
  return out.slice(0, 12);
}

/**
 * The landing hero's text against the contour lines behind it, from pixels: the text is made transparent, the page is
 * captured, and each line box's pixels are measured against the text's own colour. A finding is a line whose
 * 2nd-percentile contrast is under WCAG AA (4.5:1, or 3:1 for large text), so a stray bright pixel does not count
 * but a bright band does.
 */
async function heroContrast(page) {
  const vp = page.viewportSize();
  const heroH = await page.evaluate(() => {
    document.querySelector(".landing").scrollTop = 0;
    return Math.ceil(document.querySelector(".landing-hero").getBoundingClientRect().bottom);
  });
  if (heroH > vp.height) await page.setViewportSize({ width: vp.width, height: heroH });
  await page.waitForTimeout(300);
  const targets = await page.evaluate(() => {
    const out = [];
    const sel =
      ".landing-slogan, .landing-sub, .landing-join label, .landing-join-help, .landing-or, .landing-nav-links a, .landing-cta-form > button";
    for (const el of document.querySelectorAll(`.landing-hero :is(${sel})`)) {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = w.nextNode(); t; t = w.nextNode()) {
        if (!t.textContent.trim()) continue;
        const cs = getComputedStyle(t.parentElement);
        if (cs.visibility === "hidden") continue;
        const range = document.createRange();
        range.selectNodeContents(t);
        const rects = [...range.getClientRects()]
          .filter((r) => r.width > 1 && r.height > 1)
          .map((r) => [r.left, r.top, r.width, r.height]);
        const px = parseFloat(cs.fontSize);
        const large = px >= 24 || (Number(cs.fontWeight) >= 700 && px >= 18.66);
        if (rects.length) out.push({ text: t.textContent.trim().slice(0, 30), color: cs.color, large, rects });
      }
    }
    return out;
  });
  const hide = await page.addStyleTag({
    content: ".landing-hero, .landing-hero * { color: transparent !important; text-shadow: none !important; }",
  });
  await page.waitForTimeout(150);
  const png = (await page.screenshot()).toString("base64");
  await hide.evaluate((n) => n.remove());
  const found = await page.evaluate(
    async ({ png, targets }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${png}`;
      await img.decode();
      const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      const lum = (r, gg, b) => 0.2126 * lin(r) + 0.7152 * lin(gg) + 0.0722 * lin(b);
      const probe = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", {
        willReadFrequently: true,
      });
      const out = [];
      for (const t of targets) {
        probe.clearRect(0, 0, 1, 1);
        probe.fillStyle = t.color;
        probe.fillRect(0, 0, 1, 1);
        const L = lum(...probe.getImageData(0, 0, 1, 1).data);
        const ratios = [];
        for (const [x, y, w, h] of t.rects) {
          const x0 = Math.max(0, Math.round(x)),
            y0 = Math.max(0, Math.round(y));
          const ww = Math.min(c.width - x0, Math.round(w)),
            hh = Math.min(c.height - y0, Math.round(h));
          if (ww <= 0 || hh <= 0) continue;
          const d = g.getImageData(x0, y0, ww, hh).data;
          for (let i = 0; i < d.length; i += 4) {
            const Lb = lum(d[i], d[i + 1], d[i + 2]);
            ratios.push((Math.max(L, Lb) + 0.05) / (Math.min(L, Lb) + 0.05));
          }
        }
        if (!ratios.length) continue;
        ratios.sort((a, b) => a - b);
        const p2 = ratios[Math.floor(ratios.length * 0.02)];
        const min = t.large ? 3 : 4.5;
        if (p2 < min)
          out.push(`hero text "${t.text}" reaches ${p2.toFixed(2)}:1 over the contour lines (needs ${min}:1)`);
      }
      return out;
    },
    { png, targets },
  );
  await page.setViewportSize(vp);
  return found;
}

/**
 * The keyboard walk: Tab through a surface from the top and record, for each stop, what has focus, its
 * accessible name and whether a focus indicator is drawn (an outline or a box-shadow that differs from the
 * unfocused element). Written to out/keyboard.json; a stop with no indicator or no name is a finding.
 */
async function keyboardWalk(exe, origin) {
  const walks = [
    { name: "map", as: "user", query: "", view: "desktop", tabs: 30 },
    // the compact rail: every destination a Tab stop with its name
    { name: "map", as: "user", query: "", view: "tablet", tabs: 30 },
    { name: "nearby", as: "user", query: "?view=nearby", view: "phone", tabs: 25 },
    { name: "settings", as: "user", query: "?view=settings", view: "desktop", tabs: 30 },
    { name: "landing", as: "out", query: "", view: "desktop", tabs: 20 },
  ];
  const browser = await chromium.launch({
    executablePath: exe,
    args: ["--no-sandbox", "--use-gl=swiftshader", "--enable-unsafe-swiftshader"],
  });
  const out = [];
  for (const w of walks) {
    // Reduced motion: each stop is measured right after its Tab, and a smooth scroll (the landing's) would still
    // be moving the focused element into view, so it would read as off screen.
    const { width, height } = VIEWS[w.view];
    const ctx = await browser.newContext({
      viewport: { width, height },
      locale: "en-US",
      serviceWorkers: "block",
      reducedMotion: "reduce",
    });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
    await ctx.addInitScript(() => localStorage.setItem("acs.tour.seen", "1"));
    const page = await ctx.newPage();
    await page.goto(`${origin}/${w.query}${w.query ? "&" : "?"}demo=app&as=${w.as}#14/47.0725/15.4380`, {
      waitUntil: "networkidle",
    });
    await page.waitForTimeout(800);
    const stops = [];
    for (let i = 0; i < w.tabs; i++) {
      await page.keyboard.press("Tab");
      stops.push(
        await page.evaluate(() => {
          const el = document.activeElement;
          if (!el || el === document.body) return { tag: "body" };
          // the ring may be drawn by the element or by a wrapper through :focus-within (a search field)
          const drawn = (n) => {
            const cs = getComputedStyle(n);
            return (
              (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) ||
              (cs.boxShadow && cs.boxShadow !== "none")
            );
          };
          const ring = [el, el.parentElement, el.parentElement?.parentElement].some((n) => n && drawn(n));
          const r = el.getBoundingClientRect();
          const name =
            el.getAttribute("aria-label") ||
            el.getAttribute("title") ||
            el.textContent?.trim().slice(0, 40) ||
            el.getAttribute("placeholder") ||
            "";
          return {
            tag: el.tagName.toLowerCase(),
            cls: String(el.className).slice(0, 40),
            name,
            ring,
            w: Math.round(r.width),
            h: Math.round(r.height),
            visible: r.width > 0 && r.top < innerHeight && r.bottom > 0,
          };
        }),
      );
    }
    out.push({ walk: `${w.name}-${w.view}`, stops });
    const bad = stops.filter((s) => s.tag !== "body" && (!s.ring || !s.name || !s.visible));
    console.log(
      `keyboard ${w.name}-${w.view}: ${stops.length} stops, ${bad.length} without a visible ring, a name or on screen`,
    );
    await ctx.close();
  }
  await browser.close();
  writeFileSync(path.join(OUT, "keyboard.json"), JSON.stringify(out, null, 2));
}

function indexHtml(results, shots) {
  const esc = (s) =>
    String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const rows = results
    .map(
      (r) =>
        `<section><h2>${esc(r.id)}</h2>${r.error ? `<p class=err>${esc(r.error)}</p>` : ""}${shots && !r.error ? `<img loading=lazy src="${esc(r.id)}.png" alt="${esc(r.surface)} in the ${esc(r.theme)} theme at the ${esc(r.view)} size">` : ""}<ul>${r.violations.map((v) => `<li><b>${esc(v.impact)}</b> ${esc(v.id)} — ${esc(v.help)} (${v.count}): <code>${esc(v.nodes.join(" | "))}</code></li>`).join("")}</ul></section>`,
    )
    .join("\n");
  return `<!doctype html><meta charset=utf-8><title>APRScaching visual + axe harness</title><style>body{font:14px system-ui;margin:16px;background:#111;color:#eee}img{max-width:100%;max-height:70vh;border:1px solid #444}section{margin:0 0 32px}.err{color:#f88}code{color:#9cf}</style><h1>Visual + axe harness</h1>${rows}`;
}

await main();
