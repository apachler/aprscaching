// SPDX-License-Identifier: AGPL-3.0-or-later
// stationFixes judges each owner-signed fix against each attested position's time-nearest fixes only. Its answer
// must be the direct judgement's, which asks every attested fix in the window about every signed fix: the two are
// compared here over generated worlds. The first worlds are scenes, each built to hold the one case a rule of the
// judgement needs (a nearest fix on each side, the later of two at one position, either end of the window, commanded
// beacons and signed fixes, tied fixes, the reach bound, two positions sharing one coordinate, another call's and an
// unattested fix, a read past the row limit), so every rule's fault changes the answer
// at the default size. Random worlds follow, holding ties, empty and inverted windows, stations with no attested fix,
// other calls and box-delivered sites.
import { describe, it, expect } from "vitest";
import { RECENT_LIMIT, outrunsSql, stationFixes } from "@aprscaching/gateway/track";
import { attestedSql } from "@aprscaching/gateway/provenance";
import type { Attestation } from "@aprscaching/gateway/attestedsites";
import type { PositionRow } from "@aprscaching/gateway/verify";
import type { Env } from "@aprscaching/gateway/env";
import { freshDbs } from "./helpers/db.js";

const SITE = "OE8XXX-10";
const BOX_SITE = "OE8BOX-10";
const CALL = "OE8OWN-9";
const T0 = 1_000_000;

/** The placing read with every signed fix judged against every attested fix in the window. */
async function directJudgement(
  env: Env,
  call: string,
  since: number,
  until: number,
  a: Attestation,
  ownerSigned: boolean,
  maxMps: number,
): Promise<{ fixes: PositionRow[]; placed: Set<number>; placing: number }> {
  const c = attestedSql(a, "c");
  const s = attestedSql(a, "s");
  const allowed = `(c.source = 'browser-rf' AND NOT EXISTS (
      SELECT 1 FROM positions s WHERE s.callsign = c.callsign AND s.ts >= ? AND s.ts <= ? AND s.commanded = 0
        AND ${s.sql} AND ${outrunsSql({ lat: "s.lat", lon: "s.lon", ts: "s.ts" }, { lat: "c.lat", lon: "c.lon", ts: "c.ts" }, maxMps, 0)}))`;
  const judged = ownerSigned ? [since, until, ...s.binds] : [];
  const placing = (
    await env.DB.prepare(
      `SELECT c.*, ${ownerSigned ? allowed : "0"} AS placed_by_owner FROM positions c
        WHERE c.callsign = ? AND c.ts >= ? AND c.ts <= ? AND c.commanded = 0
          AND (${c.sql} OR ${ownerSigned ? allowed : "0"})
        ORDER BY c.ts DESC, c.id DESC LIMIT ?`,
    )
      .bind(...judged, call, since, until, ...c.binds, ...judged, RECENT_LIMIT)
      .all<PositionRow & { placed_by_owner: number }>()
  ).results;
  const recent = (
    await env.DB.prepare(
      "SELECT * FROM positions WHERE callsign = ? AND ts >= ? AND ts <= ? ORDER BY ts DESC, id DESC LIMIT ?",
    )
      .bind(call, since, until, RECENT_LIMIT)
      .all<PositionRow>()
  ).results;
  const byId = new Map<number, PositionRow>();
  for (const p of [...recent, ...placing.map(({ placed_by_owner: _, ...p }) => p as PositionRow)]) byId.set(p.id, p);
  const fixes = [...byId.values()].sort((x, y) => y.ts - x.ts || y.id - x.id);
  return { fixes, placed: new Set(placing.filter((p) => p.placed_by_owner).map((p) => p.id)), placing: placing.length };
}

/** A seeded generator (mulberry32), so a failing world is named by its seed. */
function generator(seed: number) {
  let t = seed >>> 0;
  const next = () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!;
  return { next, pick };
}

interface World {
  call: string;
  since: number;
  until: number;
  a: Attestation;
  ownerSigned: boolean;
  maxMps: number;
}

/** `positions` rows, in the column order of {@link insert}. */
type Row = unknown[];

async function insert(env: Env, rows: Row[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 50) {
    const part = rows.slice(i, i + 50);
    await env.DB.prepare(
      `INSERT INTO positions (callsign, ts, lat, lon, heard_via, transport, igate_call, path, source, ingest_box, commanded)
       VALUES ${part.map(() => "(?,?,?,?,?,?,?,?,?,?,?)").join(",")}`,
    )
      .bind(...part.flat())
      .run();
  }
}

/** The station's fix heard by the attested site's own TNC (`commanded`: a beacon this instance asked a box for). */
const attested = (ts: number, [lat, lon]: Spot, commanded = 0): Row => [
  CALL,
  ts,
  lat,
  lon,
  "rf",
  "tnc",
  SITE,
  "WIDE1-1",
  "firehose",
  null,
  commanded,
];
/** The owner's signed fix, sent through their browser bridge. */
const signedFix = (ts: number, [lat, lon]: Spot): Row => [
  CALL,
  ts,
  lat,
  lon,
  "rf",
  "browser-rf",
  null,
  "WIDE1-1",
  "browser-rf",
  null,
  0,
];
type Spot = [number, number];

/**
 * A scene's speed bound, in m/s: its positions lie 11 to 23 km apart, out of reach of an attested fix 2 s away and
 * within reach of one 98 s away.
 */
const SCENE_MPS = 1000;

interface Scene {
  rows: Row[];
  since: number;
  until: number;
  maxMps?: number;
  /** How many of its signed fixes the judgement places: the scene holds its case only while this holds. */
  placed?: number;
}

/**
 * Worlds built to hold the case one rule of the judgement needs, so each rule's fault changes the answer in the
 * first worlds rather than in the one a random draw happens to make. Each scene holds one decisive arrangement and
 * nothing else that could refuse its signed fixes; the generator moves it in place and time.
 */
const SCENES: [string, (next: () => number) => Scene][] = [
  [
    // an attested fix on either side of a signed one: each side's nearest judges
    "nearest on both sides",
    (next) => {
      const { t, p, far } = sceneBase(next);
      return {
        rows: [attested(t, p), signedFix(t - 1, far), signedFix(t + 1, far)],
        since: t - 10,
        until: t + 10,
        placed: 0,
      };
    },
  ],
  [
    "attested fix at the window's start",
    (next) => {
      const { t, p, far } = sceneBase(next);
      return { rows: [attested(t, p), signedFix(t + 1, far)], since: t, until: t + 10, placed: 0 };
    },
  ],
  [
    "attested fix at the window's end",
    (next) => {
      const { t, p, far } = sceneBase(next);
      return { rows: [attested(t, p), signedFix(t - 1, far)], since: t - 10, until: t, placed: 0 };
    },
  ],
  [
    // a commanded beacon proves nothing, so it refuses nothing
    "commanded beacon only",
    (next) => {
      const { t, p, far } = sceneBase(next);
      return { rows: [attested(t, p, 1), signedFix(t + 1, far)], since: t - 10, until: t + 10, placed: 1 };
    },
  ],
  [
    // two attested fixes at one position and second, and a signed fix that same second out of reach
    "tied attested fixes",
    (next) => {
      const { t, p, far } = sceneBase(next);
      return { rows: [attested(t, p), attested(t, p), signedFix(t, far)], since: t - 10, until: t + 10, placed: 0 };
    },
  ],
  [
    // with no move allowed, a signed fix at the attested fix's own position sits exactly on the bound and is placed
    "signed fix on the reach bound",
    (next) => {
      const { t, p } = sceneBase(next);
      return { rows: [attested(t, p), signedFix(t + 5, p)], since: t - 10, until: t + 10, maxMps: 0, placed: 1 };
    },
  ],
  [
    // A and B share a latitude: B's fix between A's two must not hide A's nearer one, which refuses the signed fix
    "positions sharing a latitude",
    (next) => {
      const { t, p } = sceneBase(next);
      const b: Spot = [p[0], p[1] + 0.2 + 0.1 * next()];
      return sharedCoordinate(t, p, b);
    },
  ],
  [
    "positions sharing a longitude",
    (next) => {
      const { t, p } = sceneBase(next);
      const b: Spot = [p[0] + 0.1 + 0.1 * next(), p[1]];
      return sharedCoordinate(t, p, b);
    },
  ],
  [
    // attested fixes a second outside either end of the window judge nothing: the signed fix stands unopposed
    "attested fixes only outside the window",
    (next) => {
      const { t, p, far } = sceneBase(next);
      return {
        rows: [attested(t - 1, p), attested(t + 11, p), signedFix(t, far), signedFix(t + 10, far)],
        since: t,
        until: t + 10,
        placed: 2,
      };
    },
  ],
  [
    // more fixes that place the cache than one read returns: the read keeps the newest; a few signed fixes among
    // them, placed and refused (each signed fix judged against every attested one is what costs the direct read)
    "past the row limit",
    (next) => {
      const { t, p, far } = sceneBase(next);
      const n = RECENT_LIMIT + 100;
      const rows = Array.from({ length: n }, (_, i) =>
        i % 60 ? attested(t + i, p) : signedFix(t + i, i % 120 ? p : far),
      );
      return { rows, since: t, until: t + n };
    },
  ],
  [
    // the earlier of two attested fixes at one position is within reach, the later one, 2 s after, is not: the later
    // spot judges a signed fix timed between the two
    "the later of two fixes at one position",
    (next) => {
      const { t, p, far } = sceneBase(next);
      return {
        rows: [attested(t, p), attested(t + 100, p), signedFix(t + 98, far)],
        since: t - 10,
        until: t + 110,
        placed: 0,
      };
    },
  ],
  [
    // another station's attested fix proves nothing about this one's position
    "attested fix of another call",
    (next) => {
      const { t, p, far } = sceneBase(next);
      const other = attested(t, p);
      other[0] = "OE8OWN-10";
      return { rows: [other, signedFix(t + 1, far)], since: t - 10, until: t + 10, placed: 1 };
    },
  ],
  [
    // the same fix arriving over APRS-IS naming the site is not attested, so it refuses nothing
    "unattested fix",
    (next) => {
      const { t, p, far } = sceneBase(next);
      const heard = attested(t, p);
      heard[4] = "aprs_is";
      heard[5] = "aprs-is";
      heard[7] = "WIDE1-1,qAR,OE8XXX-10";
      return { rows: [heard, signedFix(t + 1, far)], since: t - 10, until: t + 10, placed: 1 };
    },
  ],
  [
    // a signed fix the instance commanded is never placed by the owner, unopposed or not; the plain one beside it is
    "commanded signed fix",
    (next) => {
      const { t, far } = sceneBase(next);
      const commanded = signedFix(t, far);
      commanded[10] = 1;
      return { rows: [commanded, signedFix(t + 1, far)], since: t - 10, until: t + 10, placed: 1 };
    },
  ],
];

/** A scene's time, attested position and a position out of that fix's reach within 2 s. */
function sceneBase(next: () => number): { t: number; p: Spot; far: Spot } {
  const p: Spot = [47 + next(), 15 + next()];
  return { t: T0 + Math.floor(next() * 1000), p, far: [p[0] + 0.1 + 0.1 * next(), p[1]] };
}

/** Attested fixes at `a` 100 s apart with one at `b` between them, and a signed fix at `b` 2 s after `a`'s first. */
function sharedCoordinate(t: number, a: Spot, b: Spot): Scene {
  return {
    rows: [attested(t, a), attested(t + 1, b), attested(t + 100, a), signedFix(t + 2, b)],
    since: t - 10,
    until: t + 110,
    placed: 0,
  };
}

async function sceneWorld(
  env: Env,
  seed: number,
  build: (next: () => number) => Scene,
): Promise<World & { placed?: number }> {
  const s = build(generator(seed).next);
  await insert(env, s.rows);
  return {
    call: CALL,
    since: s.since,
    until: s.until,
    a: { shared: new Set([SITE]), byBox: new Map() },
    ownerSigned: true,
    maxMps: s.maxMps ?? SCENE_MPS,
    placed: s.placed,
  };
}

/**
 * Fills an empty database with one random world: a few fixed spots the station's attested fixes repeat, so a spot holds many
 * fixes at tied and spread times, beside stray positions, other calls, commanded beacons and signed fixes near and
 * far; some worlds hold more rows than one read returns.
 */
async function world(env: Env, seed: number): Promise<World> {
  const { next, pick } = generator(seed);
  // spots are drawn from a few latitudes and a few longitudes, so two spots often share one coordinate and differ
  // in the other: only the whole position makes fixes interchangeable
  const lats = Array.from(
    { length: 1 + Math.floor(next() * 3) },
    () => 47 + pick([0, 0, 1e-4, 0.01, 0.1, 1, -1]) * next(),
  );
  const lons = Array.from({ length: 1 + Math.floor(next() * 3) }, () => 15 + pick([0, 0, 1e-4, 0.01, 0.5, 3]) * next());
  const spots = Array.from({ length: 1 + Math.floor(next() * 4) }, () => [pick(lats), pick(lons)]);
  const place = (): [number, number] =>
    next() < 0.7
      ? (pick(spots) as [number, number])
      : [47 + pick([0, 1e-4, 0.01, 0.1, 1, 5]) * next(), 15 + pick([0, 1e-4, 0.01, 0.5, 3]) * next()];
  // every 25th world holds more of the station's fixes in a wide window than one read returns
  const big = seed % 25 === 0;
  const n = big ? RECENT_LIMIT + 100 : Math.floor(next() * 60);
  const rows: unknown[][] = [];
  for (let i = 0; i < n; i++) {
    const signed = next() < 0.5;
    const [lat, lon] = place();
    rows.push([
      big ? CALL : pick([CALL, CALL, CALL, CALL, "oe8own-9", "OE8OWN", "OE8OWN-10"]),
      T0 + Math.floor(next() * 40) * pick([1, 1, 5, 30]),
      lat,
      lon,
      pick(["rf", "rf", "rf", "rf", "aprs_is"]),
      signed ? pick(["browser-rf", "browser-rf", "tnc"]) : pick(["tnc", "tnc", "tnc", "meshcom", "aprs-is"]),
      signed ? pick([null, "", SITE]) : pick([SITE, SITE, SITE, BOX_SITE, "oe8xxx-10", "", null, "OE8ZZZ-1"]),
      pick(["WIDE1-1", "WIDE1-1", "WIDE1-1,qAR,OE8XXX-10", "qAO,X", "qAC,X", null]),
      signed ? pick(["browser-rf", "browser-rf", "BROWSER-RF", null]) : pick(["firehose", "browser-rf", null]),
      pick([null, null, "", "box-1", "box-2"]),
      pick([0, 0, 0, 0, 0, 1]),
    ]);
  }
  await insert(env, rows);
  const since = big ? T0 : T0 + pick([-10, 0, 0, 5, 20, 39]);
  const w: World = {
    call: big ? CALL : pick([CALL, CALL, CALL, "oe8own-9", "OE8OWN"]),
    since,
    until: since + (big ? 2000 : pick([-1, 0, 1, 10, 40, 40, 2000])),
    a: pick([
      { shared: new Set([SITE]), byBox: new Map() },
      { shared: new Set([SITE]), byBox: new Map([["box-1", new Set([BOX_SITE])]]) },
      { shared: new Set<string>(), byBox: new Map() },
    ]),
    ownerSigned: next() < 0.85,
    // 0 refuses any move at all, so a signed fix at an attested fix's own position sits exactly on the bound
    maxMps: pick([0, 0.001, 1, 50, 300, 3000, 1e7]),
  };
  // an attested fix far from every spot on either end of the window, where an off-by-one bound would drop it
  for (const ts of [w.since, w.until])
    if (next() < 0.3)
      await env.DB.prepare(
        `INSERT INTO positions (callsign, ts, lat, lon, heard_via, transport, igate_call, path, source)
         VALUES (?, ?, ?, 15, 'rf', 'tnc', ?, 'WIDE1-1', 'firehose')`,
      )
        .bind(w.call, ts, 47 + pick([0.01, 0.1, 1, 5]), SITE)
        .run();
  return w;
}

describe("the station read's judgement of owner-signed fixes", () => {
  it("is the direct judgement's, over generated worlds", async () => {
    // the scenes first, then generated worlds; a failing world is named by its seed (and scene)
    const seeds = Number(process.env.JUDGE_WORLDS ?? 50);
    const seen = { placed: 0, refused: 0, limit: 0, noAttested: 0 };
    const freshDb = freshDbs();
    for (let seed = 1; seed <= seeds; seed++) {
      // each world's database is closed once it is judged, failing or not, so memory stays one world's whatever the
      // world count
      const db = freshDb();
      try {
        // the reads under test take only the database
        const env = { DB: db.DB } as unknown as Env;
        const scene = SCENES[seed - 1];
        const w: World & { placed?: number } = scene ? await sceneWorld(env, seed, scene[1]) : await world(env, seed);
        const at = scene ? `${seed} (${scene[0]})` : seed;
        const want = await directJudgement(env, w.call, w.since, w.until, w.a, w.ownerSigned, w.maxMps);
        const got = await stationFixes(env, w.call, w.since, w.until, w.a, w.ownerSigned, w.maxMps);
        expect({ at, fixes: got.fixes.map((p) => p.id) }).toEqual({ at, fixes: want.fixes.map((p) => p.id) });
        expect({ at, fixes: got.fixes }).toEqual({ at, fixes: want.fixes });
        expect({ at, placed: [...got.placed].sort() }).toEqual({ at, placed: [...want.placed].sort() });
        // a scene that no longer holds its case would leave its rule's fault green while every comparison agrees
        if (w.placed !== undefined) expect({ at, placed: want.placed.size }).toEqual({ at, placed: w.placed });
        const signed = want.fixes.filter((p) => p.source === "browser-rf" && !p.commanded).length;
        seen.placed += want.placed.size;
        seen.refused += w.ownerSigned ? signed - want.placed.size : 0;
        if (want.placing >= RECENT_LIMIT) seen.limit++;
        const att = attestedSql(w.a, "s");
        const anyAttested = await env.DB.prepare(
          `SELECT 1 AS x FROM positions s WHERE s.callsign = ? AND s.ts >= ? AND s.ts <= ? AND ${att.sql} LIMIT 1`,
        )
          .bind(w.call, w.since, w.until, ...att.binds)
          .first();
        if (w.ownerSigned && !anyAttested) seen.noAttested++;
      } finally {
        db.sqlite.close();
      }
    }
    // each side of the judgement occurred, so the comparison saw both answers and the edges it is meant to cover
    expect(seen.placed).toBeGreaterThan(0);
    expect(seen.refused).toBeGreaterThan(0);
    expect(seen.limit).toBeGreaterThan(0);
    expect(seen.noAttested).toBeGreaterThan(0);
  });
});
