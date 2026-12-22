// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  toggleFavorite,
  rateCache,
  getCacheLogs,
  cacheShareUrl,
  cacheQrUrl,
  exportPath,
  getCacheAdoption,
  requestAdoption,
  cancelAdoptionRequest,
  keepCache,
  type CacheAdoptionState,
  type CacheDetail,
  type CacheRating,
  type Spot,
} from "../api.js";
import { webLink, type CacheLogEntry } from "@aprscaching/shared";
import { typeMeta } from "../cacheTypes.js";
import { ExportButton } from "../exports/ExportButton.js";
import { useFmt } from "../format.js";
import { maidenhead, haversine } from "../map/geo.js";
import { GLANCE_MAX_AGE_MS, isFresh, lastFix, locationSupport, requestFix } from "../geo/location.js";
import {
  Button,
  Panel,
  Badge,
  Icon,
  TierChip,
  MinTier,
  Disclosure,
  TIER_NAME,
  TIER_DESC,
  Hint,
  Receipt,
  Stat,
  LoadMore,
  useToast,
  useConfirm,
  copyText,
  type Tier,
  InfoTip,
  ManualLink,
} from "../ui/index.js";
import { StagesSection } from "../log/StagesSection.js";
import { LogForm } from "../log/LogForm.js";
import { NavigateCache } from "./NavigateCache.js";
import { countryLabel } from "./CountrySelect.js";
import { FindView } from "./FindView.js";
import { CacheMedia } from "./CacheMedia.js";
import { EditCachePanel } from "./EditCachePanel.js";
import { usePlatform } from "../platform/PlatformContext.js";
import type { OfflineFrom } from "../api.js";
import { syncNote } from "../log/syncNote.js";
import { TERMS } from "../terms.js";
import { ContentMenu } from "../moderation/ContentMenu.js";
import { PacketRoute } from "../packet/PacketRoute.js";
import { routeView } from "../packet/route.js";

/** A point on the globe. */
type LatLon = { lat: number; lon: number };

/**
 * Where the viewer is, when that is already known: the map's locate control, a recent reading, or —
 * only when location permission was granted before — a new one. It never prompts; an unknown position
 * shows nothing.
 */
function useKnownPosition(from: LatLon | null | undefined): LatLon | null {
  const [pos, setPos] = useState<LatLon | null>(null);
  useEffect(() => {
    if (from) return;
    const known = lastFix();
    if (known && isFresh(known, GLANCE_MAX_AGE_MS)) {
      setPos({ lat: known.lat, lon: known.lon });
      return;
    }
    if (locationSupport() || !navigator.permissions) return;
    const ac = new AbortController();
    navigator.permissions
      .query({ name: "geolocation" })
      .then((p) => (p.state === "granted" ? requestFix({ maxAgeMs: GLANCE_MAX_AGE_MS, signal: ac.signal }) : null))
      .then((g) => g && !ac.signal.aborted && setPos({ lat: g.lat, lon: g.lon }))
      .catch(() => {});
    return () => ac.abort();
  }, [from]);
  return from ?? pos;
}

/** Cache detail + logbook — operator layout; single primary action (Log a find). */
/** The base call of a callsign, without its SSID: an owner operating OE8APR-7 is the owner of OE8APR's cache. */
const baseOf = (cs: string) => cs.toUpperCase().split("-")[0] ?? "";

export function DetailPanel(props: {
  detail: CacheDetail;
  /** The viewer's position, when the map already knows it. */
  here?: LatLon | null;
  activating?: Spot | null;
  /** The offline pack this page was read from, when there is no connection. */
  offlineFrom?: OfflineFrom | null;
  onClose: () => void;
  onLogged: () => void;
  /** Open Logs to sync (a log saved offline that the instance refused is handled there). */
  onOutbox?: () => void;
  /** Counts the requests (the tab bar's Log or Note) to bring the log form into sight. */
  logFocus?: number;
  onSignIn: () => void;
}) {
  const { callsign } = usePlatform();
  const c = props.detail;
  const meta = typeMeta(c.type);
  const fmt = useFmt();
  const toast = useToast();
  const [fav, setFav] = useState({ on: c.favorited, count: c.favorites });
  const [rating, setRating] = useState(c.rating);
  useEffect(() => {
    setRating(c.rating);
  }, [c.id, c.rating]);
  const [editing, setEditing] = useState(false);
  useEffect(() => setEditing(false), [c.id]);
  const [finding, setFinding] = useState(false);
  // Log a find from the Find view: the log form below runs it, so the find takes the one log flow
  const [logRequest, setLogRequest] = useState(0);
  useEffect(() => {
    setFav({ on: c.favorited, count: c.favorites });
  }, [c.id, c.favorited, c.favorites]);
  // logbook paging: detail embeds the first page; older entries load on demand
  const [moreLogs, setMoreLogs] = useState<CacheLogEntry[]>([]);
  const [logCursor, setLogCursor] = useState<string | null>(c.logsCursor ?? null);
  const [logsMore, setLogsMore] = useState<boolean>(!!c.logsHasMore);
  const [logsLoading, setLogsLoading] = useState(false);
  useEffect(() => {
    setMoreLogs([]);
    setLogCursor(c.logsCursor ?? null);
    setLogsMore(!!c.logsHasMore);
  }, [c.id, c.logsCursor, c.logsHasMore]);
  // the cache on screen now: the sheet stays mounted when another cache opens in it, so a page of the
  // previous cache's logbook that answers late is dropped rather than appended under the new one
  const shownId = useRef(c.id);
  useEffect(() => {
    shownId.current = c.id;
  }, [c.id]);
  async function loadMoreLogs() {
    if (!logCursor || logsLoading) return;
    const id = c.id;
    setLogsLoading(true);
    try {
      const r = await getCacheLogs(id, logCursor);
      if (shownId.current !== id) return;
      setMoreLogs((m) => [...m, ...r.logs]);
      setLogCursor(r.nextCursor);
      setLogsMore(r.hasMore);
    } catch (e) {
      if (shownId.current === id) toast((e as Error).message, { kind: "error" });
    } finally {
      setLogsLoading(false);
    }
  }
  async function toggleFav() {
    if (callsign.length < 3) {
      toast("Sign in to give a favourite");
      props.onSignIn();
      return;
    }
    const want = !fav.on;
    setFav((f) => ({ on: want, count: f.count + (want ? 1 : -1) })); // optimistic
    try {
      const r = await toggleFavorite(c.id, callsign, want);
      setFav(r);
    } catch (e) {
      setFav({ on: c.favorited, count: c.favorites });
      toast((e as Error).message, { kind: "error" });
    }
  }
  const minTier: Tier = c.minTrust ?? "B"; // the site default minimum is B
  const sourceLink = webLink(c.sourceUrl); // only an http(s) address becomes a link
  const here = useKnownPosition(props.here);
  const away = here && c.lat != null && c.lon != null ? haversine(here.lat, here.lon, c.lat, c.lon) : null;
  const grid = c.lat != null && c.lon != null ? maidenhead(c.lat, c.lon, 10) : null;
  function copyCoords() {
    if (c.lat == null || c.lon == null) return;
    void copyText(`${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}`).then((ok) =>
      toast(ok ? "Coordinates copied" : "Copy failed — long-press the coordinates to copy"),
    );
  }
  if (editing && c.own)
    return (
      <EditCachePanel
        detail={c}
        onClose={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          props.onLogged();
        }}
      />
    );
  return (
    <Panel
      peek
      onClose={props.onClose}
      title={c.title}
      actions={
        <>
          {c.own && !props.offlineFrom && (
            <Button hint={`Edit the listing of ${c.code}`} onClick={() => setEditing(true)}>
              Edit
            </Button>
          )}
          <Button
            className={`heart${fav.on ? " on" : ""}`}
            hint={
              callsign.length < 3
                ? "Sign in to give this cache a favourite; the number counts every player's"
                : fav.on
                  ? "Take back your favourite"
                  : "Give this cache a favourite; the number counts every player's"
            }
            onClick={toggleFav}
          >
            {fav.on ? "♥" : "♡"} {fav.count}
          </Button>
          {!props.offlineFrom && (
            <ContentMenu
              target={{ kind: "cache", id: c.id, label: c.code }}
              own={!!c.own}
              removed={!!c.removed}
              onRemoved={props.onLogged}
              onRestored={props.onLogged}
            />
          )}
        </>
      }
    >
      {c.removed && (
        <p className="inline-note" role="status">
          <Icon name="alert" size={16} className="lead-ic" />
          The sysop removed this cache{c.removed.reason ? `: ${c.removed.reason}` : ""}. Only its owner and the sysop
          see it; it takes no logs and cannot be edited.
        </p>
      )}
      {props.offlineFrom && (
        <p className="inline-note" role="status">
          Offline copy from{" "}
          {props.offlineFrom.auto ? "the area you last browsed" : `the pack “${props.offlineFrom.name}”`}, refreshed{" "}
          {fmt.ago(Math.floor(props.offlineFrom.refreshedAt / 1000))}. Finds, favourites and ratings show once you are
          back online; a find you log now is saved and sent then.
        </p>
      )}
      {props.activating && (
        <div className="activating-now" role="status">
          <span className="pulse" aria-hidden="true" /> Being activated now by{" "}
          <strong className="mono">{props.activating.callsign}</strong>
          {props.activating.band ? (
            <span className="muted">
              {" "}
              · {props.activating.band}
              {props.activating.mode ? ` ${props.activating.mode}` : ""}
            </span>
          ) : null}
        </div>
      )}
      <div className="detail-meta" data-tour="cache">
        <span className="typechip" data-ctype={c.type}>
          <Icon name={meta.icon} size={14} cp437={meta.cog} /> {meta.label}
        </span>
        {c.source !== "native" && <span className="srcchip">imported · {c.sourceName ?? c.source}</span>}
        <span className="dataval">{c.code}</span>
      </div>
      <p className="muted mt-1">
        by {c.sourceOwner ? <span>{c.sourceOwner}</span> : <span className="mono">{c.ownerCall}</span>}
        {away != null && (
          <>
            {" · "}
            <span className="cache-away">{fmt.distance(away)} away</span>
          </>
        )}
      </p>
      {c.type === "aprs_living" && c.stationCall && (
        <p className="muted living-station">
          Rides on <span className="mono">{c.stationCall}</span>
          {" · "}
          {c.stationHeardAt
            ? `position from ${fmt.ago(c.stationHeardAt)}`
            : "no position yet: it shows where it was hidden"}
        </p>
      )}

      {(c.driveIn || c.country || c.tags.length > 0) && (
        <div className="badges cache-tags">
          {c.driveIn && (
            <span className="chip">
              <Icon name="car" cp437="" className="lead-ic" />
              Drive-in
            </span>
          )}
          {c.country && <span className="chip">{countryLabel(c.country)}</span>}
          {c.tags.map((t) => (
            <span key={t} className="chip">
              #{t}
            </span>
          ))}
        </div>
      )}

      {/* the page's one primary action, near the top; keyed per cache, like the stage list below: a log result, a
          note draft or a stage list belongs to the cache it was made for */}
      <LogForm
        key={`log-${c.id}`}
        cacheId={c.id}
        cacheCode={c.code}
        cacheLat={c.lat ?? null}
        cacheLon={c.lon ?? null}
        callsign={callsign}
        isOwner={!!callsign && baseOf(callsign) === baseOf(c.ownerCall)}
        cacheStatus={c.status}
        yourLog={c.yourLog}
        onLogged={props.onLogged}
        onSignIn={props.onSignIn}
        logRequest={logRequest}
        onOutbox={props.onOutbox}
        focusRequest={props.logFocus}
      />

      <div className="detail-stats">
        <Stat label="Difficulty">
          {c.difficulty} <span className="muted">/ 5</span>
        </Stat>
        <Stat label="Terrain">
          {c.terrain} <span className="muted">/ 5</span>
        </Stat>
        {rating.policy !== "off" && (
          <Stat label="Rating">
            {rating.avg != null ? (
              <>
                {rating.avg.toFixed(1)} <span className="muted">of {rating.count}</span>
              </>
            ) : (
              <span className="muted">none yet</span>
            )}
          </Stat>
        )}
      </div>

      <RatingWidget cacheId={c.id} callsign={callsign} rating={rating} onRated={setRating} onToast={toast} />

      {grid && (
        <div className="coordblock">
          <div className="coordblock-h">
            <span className="ulabel">Coordinates</span>
            <Button variant="icon-subtle" aria-label="Copy coordinates" onClick={copyCoords}>
              <Icon name="copy" size={16} />
            </Button>
          </div>
          <div className="coordblock-g">
            <span className="k">Lat, lon</span>
            <span className="v">
              {c.lat!.toFixed(4)}°, {c.lon!.toFixed(4)}°
            </span>
            <span className="k">Grid</span>
            <span className="v">{grid}</span>
          </div>
          <NavigateCache lat={c.lat!} lon={c.lon!} title={c.title} onFind={() => setFinding(true)} />
          {finding && (
            <FindView
              lat={c.lat!}
              lon={c.lon!}
              title={c.title}
              code={c.code}
              onClose={() => setFinding(false)}
              onLog={
                c.status === "active" && !(callsign && baseOf(callsign) === baseOf(c.ownerCall))
                  ? () => {
                      setFinding(false);
                      setLogRequest((n) => n + 1);
                    }
                  : undefined
              }
            />
          )}
        </div>
      )}

      {c.source !== "native" && (sourceLink || c.sourceAttribution) && (
        <div className="imported">
          <p>
            ⤓ Imported from <strong>{c.sourceName ?? c.source}</strong>
            {sourceLink && (
              <>
                {" · "}
                <a href={sourceLink} target="_blank" rel="noreferrer noopener">
                  view on {c.sourceName ?? "the source"} ↗
                </a>
              </>
            )}
          </p>
          {c.sourceAttribution && (
            <p className="imported-note">
              {c.sourceAttribution.map((part, i) =>
                part.href && /^https?:\/\//i.test(part.href) ? (
                  <a key={i} href={part.href} target="_blank" rel="noreferrer noopener">
                    {part.text}
                  </a>
                ) : (
                  <span key={i}>{part.text}</span>
                ),
              )}
            </p>
          )}
        </div>
      )}

      {/* imported places stay under their source's terms, so only native caches download as GPX */}
      <ShareCache
        code={c.code}
        title={c.title}
        gpx={c.source === "native" && c.status !== "archived" && c.lat != null && c.lon != null}
        onToast={toast}
      />

      <p>
        <strong>{c.finds}</strong> verified find{c.finds === 1 ? "" : "s"}
        {c.status !== "active" && (
          <>
            {" "}
            · <em>{c.status}</em>
          </>
        )}
        {c.needsMaintenance && (
          <Hint
            text={
              c.maintenanceReason === "flagged"
                ? "A finder flagged it for its owner. The owner's next maintenance log clears it."
                : "The last three find attempts were all DNFs, so the owner should check the cache. The next find clears it."
            }
          >
            <span className="warn"> · ⚠ needs maintenance</span>
          </Hint>
        )}
      </p>
      {c.description && <p className="desc">{c.description}</p>}
      <LatestFind logs={c.logs} />
      {c.hint && (
        <Disclosure label="Hint">
          <p>{c.hint}</p>
        </Disclosure>
      )}
      <Disclosure
        className="cache-verify"
        label={`Verification · ${TIER_NAME[minTier]}${minTier === "B" ? " or better" : ""}`}
      >
        <MinTier tier={minTier} />
        <p className="muted fine">
          Tier A, B and C say how a find was confirmed. <InfoTip text={TERMS.tier} label="What do the tiers mean?" />{" "}
          <ManualLink page="play/verification">How finds are verified</ManualLink>
        </p>
      </Disclosure>

      <CacheMedia
        cacheId={c.id}
        isOwner={!!c.own && !props.offlineFrom}
        offline={!!props.offlineFrom}
        onToast={toast}
      />

      {c.source === "native" && <AdoptionSection cacheId={c.id} code={c.code} onSignIn={props.onSignIn} />}

      {c.rendezvous.length > 0 && (
        <div className="rendezvous">
          <span className="ulabel">Rendezvous</span>
          <ul className="rdv-list">
            {c.rendezvous.map((r, i) => (
              <li key={`${r.withCacheId}-${r.ts}-${i}`}>
                <Icon name="handover" cp437="" className="lead-ic" />
                met <span className="mono">{r.withCall}</span>{" "}
                <span className="muted">· {r.day ? fmt.date(r.ts) : fmt.ago(r.ts)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {c.stageCount > 0 && <StagesSection key={`stages-${c.id}`} cacheId={c.id} callsign={callsign} />}

      {c.findsByMonth && c.findsByMonth.some((m) => m.n > 0) && (
        <div className="findstrend">
          <span className="ulabel">Finds over time</span>
          <div className="sparkline" role="img" aria-label="Verified finds per month">
            {c.findsByMonth.map((m) => {
              const max = Math.max(...c.findsByMonth!.map((x) => x.n), 1);
              return (
                <span
                  key={m.month}
                  className="spark-bar"
                  style={{ "--h": `${Math.max(10, (m.n / max) * 100)}%` } as CSSProperties}
                  title={`${m.month}: ${m.n}`}
                />
              );
            })}
          </div>
        </div>
      )}

      <div className="row between logbook-h">
        <h3 className="section-h m-0">Logbook</h3>
        <span className="ulabel">
          {c.finds} verified find{c.finds === 1 ? "" : "s"}
        </span>
      </div>
      {c.logs.length === 0 && <p className="muted">No logs yet — be the first to find it.</p>}
      {[...c.logs, ...moreLogs].map((l) => (
        <LogRow
          key={l.id}
          log={l}
          ago={fmt.ago(l.ts)}
          dist={l.distanceM != null ? fmt.distance(l.distanceM) : null}
          sync={syncNote(l, fmt.dateTime)}
          own={!!callsign && baseOf(callsign) === baseOf(l.loggerCall)}
          menu={!props.offlineFrom}
          onRemoved={props.onLogged}
        />
      ))}
      <LoadMore hasMore={logsMore} loading={logsLoading} onClick={loadMoreLogs} />
    </Panel>
  );
}

/**
 * The newest find in the logbook as a receipt: the packet's sender and path when one was scored, and why it earned
 * its tier. It shows only what the log holds; a logbook without a find shows nothing.
 */
function LatestFind(props: { logs: CacheLogEntry[] }) {
  const fmt = useFmt();
  const l = props.logs.find((x) => x.logType === "found");
  if (!l) return null;
  const tier: Tier = l.verified ? ((l.tier ?? "C") as Tier) : "C";
  const r = l.route;
  return (
    <section className="latest-find">
      <h3 className="section-h">Latest find</h3>
      <Receipt
        tier={tier}
        label={`The latest find, by ${l.loggerCall}`}
        heard={r ? (r.attested ? `RF · ${r.site ?? "attested receiver"}` : "APRS packet") : "Logged in the app"}
        when={fmt.ago(l.ts)}
      >
        <p>
          <b>{r?.src ?? l.loggerCall}</b>
          {r && `>${r.path}`}
        </p>
        <p>
          <i>{r ? routeView(r).why : TIER_DESC[tier]}</i>
        </p>
        {l.distanceM != null && (
          <p>
            <i>{fmt.distance(l.distanceM)} from the cache</i>
          </p>
        )}
      </Receipt>
    </section>
  );
}

/** Owner-gated 1–5 star rating: lets a permitted caller set or replace theirs, or says what it takes to rate. */
function RatingWidget(props: {
  cacheId: number;
  callsign: string;
  rating: CacheRating;
  onRated: (r: CacheRating) => void;
  onToast: (m: string) => void;
}) {
  const r = props.rating;
  const [hover, setHover] = useState(0);
  if (r.policy === "off") return null;
  async function rate(stars: number) {
    if (!r.canRate) return;
    try {
      const res = await rateCache(props.cacheId, stars, props.callsign || undefined);
      props.onRated(res.rating);
      props.onToast(`Rated ${stars}★`);
    } catch (e) {
      props.onToast((e as Error).message);
    }
  }
  const shown = hover || r.mine || 0;
  return (
    <div className="rating">
      {r.canRate ? (
        <div className="rating-stars" role="radiogroup" aria-label="Rate this cache" onMouseLeave={() => setHover(0)}>
          {[1, 2, 3, 4, 5].map((s) => (
            <Button
              key={s}
              type="button"
              role="radio"
              aria-checked={r.mine === s}
              aria-label={`${s} star${s === 1 ? "" : "s"}`}
              className={`star${s <= shown ? " on" : ""}`}
              onMouseEnter={() => setHover(s)}
              onClick={() => rate(s)}
            >
              ★
            </Button>
          ))}
          {r.mine ? <span className="muted fine">your rating</span> : null}
        </div>
      ) : (
        <p className="muted fine">
          {r.policy === "finders" ? "Log a verified find to rate this cache." : "Sign in to rate."}
        </p>
      )}
    </div>
  );
}

/**
 * A cache up for adoption: the sysop's public note and the one action open to the viewer — ask to adopt it
 * (a signed-in holder of a verified call), withdraw that request, or, for the owner, keep the cache.
 * Renders nothing for a cache that is not offered and has no request from the viewer.
 */
function AdoptionSection(props: { cacheId: number; code: string; onSignIn: () => void }) {
  const toast = useToast();
  const confirmDialog = useConfirm();
  const fmt = useFmt();
  const [st, setSt] = useState<CacheAdoptionState | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [inPlace, setInPlace] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const load = () => {
    setLoadErr(false);
    getCacheAdoption(props.cacheId)
      .then(setSt)
      .catch(() => setLoadErr(true));
  };
  useEffect(() => {
    setSt(null);
    setErr(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.cacheId]);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      toast(done);
      load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const keep = async () => {
    if (
      !(await confirmDialog({
        title: `Keep ${props.code}?`,
        message: "The adoption offer ends and any pending requests on your cache are cancelled.",
        confirmLabel: "Keep my cache",
      }))
    )
      return;
    await run(() => keepCache(props.cacheId), "You keep your cache");
  };

  if (loadErr) return null; // the rest of the detail stands on its own
  if (!st) return null;
  const pending = st.request?.status === "pending";
  if (!st.offer && !pending) return null;
  const noticeRunning = !!st.offer && st.offer.noticeEndsAt > Math.floor(Date.now() / 1000);
  return (
    <section className="adopt-card" aria-label="Up for adoption">
      <div className="row between">
        <span className="ulabel">Up for adoption</span>
        {noticeRunning && <Badge kind="warn">owner notice until {fmt.date(st.offer!.noticeEndsAt)}</Badge>}
      </div>
      {st.offer && <p className="m-0">{st.offer.note}</p>}
      {st.isOwner ? (
        <>
          <p className="muted fine">The sysop has offered your cache to the community. Keep it and the offer ends.</p>
          <div className="row">
            <Button variant="primary" disabled={busy} aria-busy={busy} onClick={() => void keep()}>
              {busy ? "Keeping…" : "Keep my cache"}
            </Button>
          </div>
        </>
      ) : pending ? (
        <>
          <p className="muted fine" role="status">
            Your request as <span className="mono">{st.request!.callsign}</span> is waiting for the sysop.
          </p>
          <Button
            variant="inline-danger"
            disabled={busy}
            onClick={() => void run(() => cancelAdoptionRequest(props.cacheId), "Request withdrawn")}
          >
            Withdraw my request
          </Button>
        </>
      ) : st.canRequest ? (
        <>
          <label className="row">
            <input type="checkbox" checked={inPlace} onChange={(e) => setInPlace(e.target.checked)} /> I have checked
            that the container is in place
          </label>
          <label className="adopt-note">
            <span className="muted fine">Note for the sysop (optional)</span>
            <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
          </label>
          <p className="muted fine">
            {inPlace
              ? "On approval the cache becomes yours and active again."
              : "On approval the cache becomes yours and stays archived until you edit it."}
          </p>
          <div className="row">
            <Button
              disabled={busy}
              aria-busy={busy}
              onClick={() =>
                void run(
                  () => requestAdoption(props.cacheId, inPlace, note.trim() || undefined),
                  "Request sent to the sysop",
                )
              }
            >
              {busy ? "Sending…" : "Request adoption"}
            </Button>
          </div>
        </>
      ) : (
        <p className="muted fine">
          {st.reason === "sign in to adopt a cache" ? (
            <Button variant="quiet" onClick={props.onSignIn}>
              Sign in to adopt this cache
            </Button>
          ) : (
            (st.reason ?? "").replace(/^./, (ch) => ch.toUpperCase())
          )}
          {st.reason?.startsWith("verify") && " — in Settings, under Account."}
        </p>
      )}
      {err && (
        <p className="error fine" role="alert">
          {err}
        </p>
      )}
    </section>
  );
}

/** Share funnel: copy the deep-link or print a QR for visitors to scan at the site. */
function ShareCache(props: { code: string; title: string; gpx: boolean; onToast: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const url = cacheShareUrl(props.code);
  const qr = cacheQrUrl(props.code, 256);
  return (
    <div className="sharecache">
      <div className="row gap-2">
        <Button
          onClick={() => {
            void copyText(url).then((ok) =>
              props.onToast(ok ? "Share link copied" : "Copy failed — copy the link from the QR view"),
            );
          }}
        >
          <Icon name="share" size={15} /> Copy link
        </Button>
        <Button onClick={() => setOpen((o) => !o)} aria-expanded={open} hint="Show a QR code that opens this cache">
          QR
        </Button>
        {props.gpx && (
          <ExportButton
            label="GPX"
            title="Download the cache as a GPX waypoint for a GPS unit"
            filename={`${props.code}.gpx`}
            path={() => exportPath.cacheGpx(props.code)}
          />
        )}
      </div>
      {open && (
        <div className="qrbox">
          <img src={qr} width={180} height={180} alt={`QR linking to ${props.code}`} />
          <div className="col">
            <a href={qr} download={`aprscache-${props.code}.svg`}>
              download SVG
            </a>
            <p className="muted fine">
              Print it at your station, shack or the cache site so visitors can scan and find{" "}
              <span className="mono">{props.code}</span>.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

function LogRow(props: {
  log: CacheLogEntry;
  ago: string;
  dist: string | null;
  sync: string | null;
  own: boolean;
  /** Show the More menu (Report, and Remove for the sysop); never on an offline copy. */
  menu: boolean;
  onRemoved: () => void;
}) {
  const l = props.log;
  const tier: Tier = l.logType === "found" && l.verified ? ((l.tier ?? "C") as Tier) : "C";
  const method = [
    l.logType === "found" && TIER_NAME[tier],
    props.dist,
    l.corroboratedBy && `via ${l.corroboratedBy}${l.corroboratedLaterAt ? ", confirmed later" : ""}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="logrow">
      {l.logType === "found" ? (
        <TierChip tier={tier} title={`${TIER_NAME[tier]} (Tier ${tier}): ${TIER_DESC[tier]}`} />
      ) : (
        <Badge kind={l.logType}>{l.logType}</Badge>
      )}
      <div className="logrow-t">
        <div className="logrow-h">
          <span className="call">{l.loggerCall}</span>
          {l.signerKey && (
            <Hint text="Signed on the finder's device with its own key">
              <span className="signed" role="img" aria-label="Device-signed">
                <Icon name="shield-check" size={14} />
              </span>
            </Hint>
          )}
          <span className="logrow-when">{props.ago}</span>
          {props.menu && (
            <ContentMenu
              target={{ kind: "log", id: l.id, label: `${l.logType} by ${l.loggerCall}` }}
              own={props.own}
              onRemoved={props.onRemoved}
            />
          )}
        </div>
        {method && <div className="logrow-method">{method}</div>}
        {l.needsMaintenance && <div className="logrow-method warn">⚠ flagged: needs maintenance</div>}
        {props.sync && <div className="logrow-method">{props.sync}</div>}
        {l.comment && <div className="logrow-note">{l.comment}</div>}
        {l.logType === "found" && (
          <Disclosure label="Packet route" className="logrow-route">
            <PacketRoute route={l.route} empty={noRoute(l)} note={routeNote(l, tier)} />
          </Disclosure>
        )}
      </div>
    </div>
  );
}

/** Why a found log has no packet route on record. */
function noRoute(l: CacheLogEntry): string {
  if (l.corroboratedBy)
    return `${l.corroboratedBy}, another instance, heard the finder on the air; the packet's route stays with that instance.`;
  if (l.verifyMethod === "app_geo")
    return "The finder's device location placed them at the cache; no packet was needed.";
  return "No packet from the finder near the cache is on record.";
}

/** What the route alone does not show: an attested hearing that still did not make the find Tier A. */
function routeNote(l: CacheLogEntry, tier: Tier): string | null {
  return l.route?.attested && tier !== "A"
    ? "An attested hearing alone is not enough: Tier A also needs a receiving station the finder does not control and a track that could reach the cache."
    : null;
}
