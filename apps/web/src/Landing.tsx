// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { ASSET, MANUAL_URL } from "./brand.js";
import { API_BASE } from "./api.js";
import { statsShown, type Stats } from "./landingStats.js";
import { Button, Icon, ManualLink, Receipt, TierChip, TIER_NAME, type IconName, type Tier } from "./ui/index.js";
import { APRS_CREDIT, APRS_MARK, APRS_NOT_AFFILIATED, OTHER_MARKS, OTHERS_NOT_AFFILIATED } from "./credits.js";

/**
 * The landing page — "Live on the air", the instance's front door. It opens with the header every APRScaching
 * site shares, on the contour lines of a map: the callsign that joins (or signs in; the steps are the same) beside
 * a find's receipt. Below it: the instance's own counts, the two ways in (the game and the Shack, each with its
 * public tour), a full-width band of the live map, the trust tiers, and the callsign field again. The longer
 * stories live on the project's own sites, aprscaching.com and aprscaching.org.
 * Images are made from the real app by apps/web/test/visual/landing-assets.mjs.
 */
export function Landing(props: {
  /** Open sign-in, on the callsign the visitor typed when there is one. */
  onSignIn: (call?: string) => void;
  onExplore: () => void;
  /** Taking over from the prerendered copy: the receipt's sequence carries on where that copy is. */
  resume?: boolean;
}) {
  // how far the page has come since it was opened, as a negative delay for the sequence's CSS animations
  const [skew] = useState(() => (props.resume ? `${-Math.round(performance.now())}ms` : "0ms"));
  return (
    <main className="landing" style={{ "--landing-skew": skew } as CSSProperties}>
      <Hero onSignIn={props.onSignIn} onExplore={props.onExplore} />
      <LiveStats />
      <Ways />
      <MapBand onExplore={props.onExplore} />
      <Trust />
      <section className="landing-deep landing-close" aria-labelledby="close-h">
        <div className="landing-terrain" aria-hidden="true" />
        <div className="landing-w landing-two">
          <div>
            <h2 id="close-h">Free in full. Open in full.</h2>
            <p>
              AGPL-3.0, and every instance links the code it runs. No analytics, no adverts, no third-party scripts, and
              positions expire. Donations buy recognition, never features.
            </p>
          </div>
          <JoinForm id="landing-call-close" onJoin={props.onSignIn} />
        </div>
      </section>
      <footer className="landing-footer">
        <div className="landing-w">
          <nav className="landing-footer-links" aria-label="Footer">
            <a href={`${API_BASE}/sitemap`}>Site map</a>
            <a href={`${API_BASE}/support`}>Support</a>
            <a href={MANUAL_URL} target="_blank" rel="noopener">
              Manual
            </a>
            <a href={`${API_BASE}/source`} rel="noopener">
              Source (AGPL-3.0)
            </a>
            <a href={`${API_BASE}/api/v1`}>Read API</a>
            <a href={`${API_BASE}/imprint`}>Imprint</a>
            <a href={`${API_BASE}/privacy`}>Privacy</a>
            <a href={`${API_BASE}/terms`}>Terms of use</a>
            <a href={`${API_BASE}/sitemap.xml`}>sitemap.xml</a>
          </nav>
          <div className="landing-fineprint">
            <p>
              {APRS_CREDIT} {APRS_MARK} {APRS_NOT_AFFILIATED}
            </p>
            <p>
              {OTHER_MARKS} {OTHERS_NOT_AFFILIATED}
            </p>
          </div>
        </div>
      </footer>
    </main>
  );
}

/** An image the asset script makes at two or three widths, as AVIF with a WebP fallback. */
function Shot(props: {
  name: string;
  widths: number[];
  ratio: [number, number];
  sizes: string;
  alt: string;
  eager?: boolean;
  className?: string;
}) {
  const set = (ext: string) => props.widths.map((w) => `/landing/${props.name}-${w}.${ext} ${w}w`).join(", ");
  const largest = props.widths[props.widths.length - 1];
  return (
    <picture className={props.className}>
      <source type="image/avif" srcSet={set("avif")} sizes={props.sizes} />
      <source type="image/webp" srcSet={set("webp")} sizes={props.sizes} />
      <img
        src={`/landing/${props.name}-${largest}.webp`}
        alt={props.alt}
        width={props.ratio[0]}
        height={props.ratio[1]}
        loading={props.eager ? "eager" : "lazy"}
        decoding="async"
        {...(props.eager ? { fetchPriority: "high" as const } : {})}
      />
    </picture>
  );
}

function Hero(props: { onSignIn: (call?: string) => void; onExplore: () => void }) {
  return (
    <header className="landing-deep landing-hero">
      <div className="landing-terrain" aria-hidden="true">
        {/* a station inside a cache's circle, in the contour picture's own coordinates */}
        <svg viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
          <circle cx="1130" cy="300" r="92" />
          <path d="M1130 306c-5-13-17-19-17-33a17 17 0 0 1 34 0c0 14-12 20-17 33z" />
          <text x="1240" y="296">
            OE8APR-7
          </text>
          <text className="dim" x="1240" y="318">
            18 m from AC0001
          </text>
        </svg>
      </div>
      <div className="landing-w landing-nav">
        <img className="landing-nav-logo" src={ASSET.wordmark} alt="APRScaching" width={180} height={32} />
        <nav className="landing-nav-links" aria-label="APRScaching">
          <a href="https://aprscaching.com/" rel="noopener">
            Play
          </a>
          <a href="https://aprscaching.org/" rel="noopener">
            The Shack
          </a>
          <a
            href="/?view=map"
            aria-current="true"
            onClick={(e) => {
              e.preventDefault();
              props.onExplore();
            }}
          >
            Live map
          </a>
          <a href={MANUAL_URL} target="_blank" rel="noopener">
            Manual
          </a>
        </nav>
        <Cta to="join" onGo={() => props.onSignIn()}>
          Sign in
        </Cta>
      </div>
      <div className="landing-w landing-hero-grid">
        <div className="landing-hero-copy">
          <h1 className="landing-slogan">Geocaching, on the air.</h1>
          <p className="landing-sub">
            Hide a cache, hunt it down, and key the find over APRS. The radio network itself proves you were there.
          </p>
          <JoinForm id="landing-call" onJoin={props.onSignIn} />
          {/* a div, since a paragraph cannot hold the call to action's form */}
          <div className="landing-or">
            No licence yet?{" "}
            <Cta to="map" onGo={props.onExplore}>
              Explore the live map
            </Cta>
          </div>
        </div>
        <HeardFind />
      </div>
    </header>
  );
}

/**
 * A call to action that works in the prerendered copy, before the app has loaded: a form a tap submits, to the join
 * page (sign-in) or to the front page with `view=map` (the platform, opensPlatform). Once the app is up it does the
 * same in place.
 */
function Cta(props: { to: "join" | "map"; onGo: () => void; children: ReactNode }) {
  return (
    <form
      className="landing-cta-form"
      action={props.to === "join" ? "/join" : "/"}
      method="get"
      onSubmit={(e) => {
        e.preventDefault();
        props.onGo();
      }}
    >
      {props.to === "map" && <input type="hidden" name="view" value="map" />}
      <Button type="submit">{props.children}</Button>
    </form>
  );
}

/**
 * The callsign that joins: new or returning, sign-in takes it from here. It is a real form to `/join`, so the
 * prerendered copy works before the app has loaded; once the app is up it opens sign-in in place.
 */
function JoinForm(props: { id: string; onJoin: (call?: string) => void }) {
  return (
    <form
      className="landing-join"
      action="/join"
      method="get"
      onSubmit={(e) => {
        e.preventDefault();
        props.onJoin(String(new FormData(e.currentTarget).get("call") ?? "").trim());
      }}
    >
      <label htmlFor={props.id}>Your callsign</label>
      <span className="landing-join-row">
        <input
          id={props.id}
          name="call"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={8}
          placeholder="for example OE8APR"
          aria-describedby={`${props.id}-help`}
        />
        <Button variant="primary" type="submit">
          Join
        </Button>
      </span>
      <span className="landing-join-help" id={`${props.id}-help`}>
        New or returning, the same step signs you in, with a passkey or an email link.
      </span>
    </form>
  );
}

/** One find, heard on the air: the packet arrives line by line, then its tier. */
function HeardFind() {
  return (
    <div className="landing-receipt">
      <Receipt heard="RF · 144.800 MHz" when="10:42Z" tier="A" label="A find heard on the air and verified">
        <p className="landing-frame f1">
          <b>OE8APR-7</b>&gt;APZACG,WIDE1-1:
        </p>
        <p className="landing-frame f2">:OE8APR-15:FOUND AC0001</p>
        <p className="landing-frame f3">
          <i>heard direct by OE8XBM-10, the instance's own receiver</i>
        </p>
        <p className="landing-frame f4">
          <i>track plausible · 18 m from the cache</i>
        </p>
      </Receipt>
    </div>
  );
}

const STAT_LABEL: Record<keyof Stats, string> = {
  caches: "caches hidden here",
  findsOnAirThisWeek: "finds heard on the air this week",
  stationsHeardLastHour: "stations heard in the last hour",
};
const STAT_KEYS = Object.keys(STAT_LABEL) as (keyof Stats)[];

/** The instance's own numbers from the read API; a skeleton while they load, nothing if they cannot. */
function LiveStats() {
  const [stats, setStats] = useState<Stats | null | "failed">(null);
  useEffect(() => {
    const ac = new AbortController();
    fetch(`${API_BASE}/api/v1/stats`, { signal: ac.signal })
      .then((r) => (r.ok ? (r.json() as Promise<Stats>) : Promise.reject(new Error(String(r.status)))))
      .then(setStats)
      .catch((e: unknown) => {
        if ((e as Error).name !== "AbortError") setStats("failed");
      });
    return () => ac.abort();
  }, []);
  if (stats === "failed") return null;
  const n = (v: number) => new Intl.NumberFormat("en").format(v);
  const items: [string, ReactNode][] = stats
    ? statsShown(stats).map(([k, v]) => [STAT_LABEL[k], n(v)])
    : STAT_KEYS.map((k) => [STAT_LABEL[k], null]);
  if (items.length === 0) return null;
  return (
    <div className="landing-stats">
      <dl className="landing-w" aria-busy={stats === null}>
        {items.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value ?? <span className="landing-skel" aria-hidden="true" />}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function MapBand(props: { onExplore: () => void }) {
  return (
    <section className="landing-band-map" id="map" aria-labelledby="map-h">
      <div className="landing-map-frame">
        <Shot
          name="map-band"
          widths={[800, 1600]}
          ratio={[1600, 620]}
          sizes="100vw"
          alt="The live map around Graz: caches of several types over the street map"
        />
      </div>
      <div className="landing-w">
        <div className="landing-deep landing-band-copy">
          <h2 id="map-h">One live map</h2>
          <p>
            Caches, the stations around you, and how every find was confirmed. Off-grid packs keep it working without
            signal.
          </p>
          <Cta to="map" onGo={props.onExplore}>
            Explore the live map
          </Cta>
          <p className="landing-attrib">Map © OpenFreeMap, © OpenMapTiles, © OpenStreetMap contributors</p>
        </div>
      </div>
    </section>
  );
}

const WAYS: { icon: IconName; title: string; line: string; tour: string; tourLabel: string; site: string }[] = [
  {
    icon: "map",
    title: "Play",
    line: "Hide caches, hunt them by map, bearing or locator, and key the find over APRS from the spot.",
    tour: "/tour/game",
    tourLabel: "Take the game tour",
    site: "aprscaching.com",
  },
  {
    icon: "radio",
    title: "Operate",
    line: "The Shack: a packet terminal, a BBS, messages, signal decoders and rig control, with your own radio.",
    tour: "/tour/shack",
    tourLabel: "Take the Shack tour",
    site: "aprscaching.org",
  },
];

/** The two ways in. Each tour is the real app on demo data, so a visitor tries it before joining. */
function Ways() {
  return (
    <section className="landing-w landing-section" id="ways" aria-labelledby="ways-h">
      <h2 id="ways-h">Play the game, or run your station</h2>
      <ul className="landing-ways">
        {WAYS.map((w) => (
          <li key={w.title}>
            <Icon name={w.icon} size={32} />
            <h3>{w.title}</h3>
            <p>{w.line}</p>
            <span className="landing-way-links">
              <a className="landing-way-tour" href={w.tour}>
                {w.tourLabel}
              </a>
              <a href={`https://${w.site}/`} rel="noopener">
                More on {w.site}
              </a>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const TIERS: [Tier, string][] = [
  ["A", "The instance's own receiver heard the finder on the air at the cache. A copy from the internet never counts."],
  ["B", "The finder's own device was at the cache when the find was logged."],
  ["C", "On record. Nothing independent placed the finder at the cache."],
];

function Trust() {
  return (
    <section className="landing-w landing-section landing-two" id="trust" aria-labelledby="trust-h">
      <div>
        <h2 id="trust-h">Every find says how it was confirmed</h2>
        <ManualLink className="landing-more" page="reference/trust-model">
          How verification works
        </ManualLink>
      </div>
      <ul className="landing-tiers">
        {TIERS.map(([t, line]) => (
          <li key={t}>
            <TierChip tier={t} lg />
            <div>
              <h3>{TIER_NAME[t]}</h3>
              <p>{line}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
