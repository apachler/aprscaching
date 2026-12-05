// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * APRScaching node-gateway — the portable self-host runtime.
 *
 * Same handlers as the Bun server (imported from @aprscaching/gateway/app), wired to:
 *   • SQLite via the database shim (d1.ts)   • in-memory region rooms over `ws` (rooms.ts)
 *   • a node:http(s) <-> Web Request/Response bridge (listen.ts) • a nightly TTL interval
 *
 * Run: `pnpm --filter @aprscaching/node-gateway start`  (env: PORT, DB_PATH, INGEST_SECRET, OPERATOR_SECRET, …)
 * WEB_DIST (the built apps/web/dist) makes it serve the SPA on the same origin too, with no proxy in front.
 * HTTPS_PORT with TLS_CERT/TLS_KEY adds an https listener beside the plain one (listen.ts); SIGHUP reloads
 * its certificate, and HSTS opts that listener into Strict-Transport-Security. GATEWAY_SOCKET adds a Unix socket
 * for the local callers that carry a secret (unixsocket.ts).
 */
import type http from "node:http";
import type https from "node:https";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
// listen.ts loads the gateway's app module, which must evaluate before any of its submodules below:
// the gateway's modules import each other in a cycle that only resolves from app's side.
import { createGatewayServer, hstsFromEnv, listenTcp, readTls, reloadTls, tlsFromEnv } from "./listen.js";
import { federationConfigError } from "@aprscaching/gateway/federation";
import { stringEnvFrom, type Env } from "@aprscaching/gateway/env";
import { validateConfig } from "@aprscaching/shared";
import { RoomsCore } from "@aprscaching/gateway/rooms-core";
import { resolveServerSecrets } from "./secrets.js";
import { listenUnix } from "./unixsocket.js";
import { makeD1 } from "./d1.js";
import { migrate } from "./migrate.js";
import { makeFsMedia } from "./media.js";
import { fileTiles } from "./tiles.js";
import {
  fedSyncInterval,
  gitHead,
  guardOutboundFetches,
  logStrayErrors,
  relayPollInterval,
  roomNamespace,
  startFieldDiscovery,
  startSchedules,
} from "./host.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8787; // a blank/NaN PORT must not bind port 0
// HOST binds both listeners to one address (127.0.0.1 behind a reverse proxy on this machine, so the proxy is
// the only way in); unset, they listen on every interface.
const HOST = process.env.HOST?.trim() || undefined;
const DB_PATH = process.env.DB_PATH ?? path.resolve(HERE, "../data/aprscaching.db");
const MIGRATIONS_DIR = process.env.MIGRATIONS_DIR ?? path.resolve(HERE, "../../../db/migrations");
const MEDIA_DIR = process.env.MEDIA_DIR ?? path.resolve(HERE, "../data/media");
const WEB_DIST = process.env.WEB_DIST ? path.resolve(process.env.WEB_DIST) : undefined;

// Boot guard: a malformed setting (a port that is not a number, an unknown on/off value, JSON that does not
// parse) stops the start instead of falling back silently to a default the operator did not choose.
const CONFIG_PROBLEMS = validateConfig(process.env, ["gateway", "server"]);
if (CONFIG_PROBLEMS.length) {
  for (const p of CONFIG_PROBLEMS) console.error("FATAL: %s", p.message);
  console.error("See docs/reference/configuration.md for each setting's accepted values.");
  process.exit(1);
}

// Boot guards: a strong INGEST_SECRET, an OPERATOR_SECRET of its own if set, and SESSION_SECRET from
// the environment or generated once and kept beside the database (so a single box needs no setup).
const SECRETS = resolveServerSecrets(process.env, path.dirname(DB_PATH));
if (!SECRETS.ok) {
  console.error("FATAL: %s", SECRETS.error);
  process.exit(1);
}
if (SECRETS.sessionSource === "generated")
  console.log("SESSION_SECRET generated and kept in %s", path.dirname(DB_PATH));

// Boot guard: HTTPS_PORT needs its certificate and key; a half-configured listener must not boot as plain http.
const TLS_CONFIG = tlsFromEnv(process.env);
if (!TLS_CONFIG.ok) {
  console.error("FATAL: %s", TLS_CONFIG.error);
  process.exit(1);
}
const TLS = TLS_CONFIG.tls;
// Boot guard: an HSTS value the listener cannot send must not boot as no HSTS at all.
const HSTS_CONFIG = hstsFromEnv(process.env);
if (!HSTS_CONFIG.ok) {
  console.error("FATAL: %s", HSTS_CONFIG.error);
  process.exit(1);
}

// Boot guard: a registry whose authority key is not pinned cannot be verified, and federation
// would otherwise run on whatever DNS says. Refuse to start instead of failing open.
const fedConfigError = federationConfigError(process.env as unknown as Env);
if (fedConfigError) {
  console.error("FATAL: %s", fedConfigError);
  process.exit(1);
}

// ---- storage ----
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const sqlite = new Database(DB_PATH);
sqlite.pragma("journal_mode = WAL");
sqlite.pragma("foreign_keys = ON");
const ran = migrate(sqlite, MIGRATIONS_DIR);
console.log(ran.length ? `migrations applied: ${ran.join(", ")}` : "migrations up to date");

// ---- env (runtime-neutral bindings) ----
const rooms = new RoomsCore();
const env: Env = {
  DB: makeD1(sqlite),
  TILES: fileTiles(process.env.OFFLINE_TILES_PATH), // the offline map archive, when the operator provides one
  MEDIA: makeFsMedia(MEDIA_DIR),
  ROOMS: roomNamespace(rooms),
  ...stringEnvFrom(process.env), // forward EVERY config key, not a hand-picked subset
  ...SECRETS.secrets, // the checked ingest/operator secrets and the resolved session secret
  // AGPL §13 source: commit from env (an image bakes it in, possibly empty), else git (self-host-from-source)
  SOURCE_COMMIT: process.env.SOURCE_COMMIT || gitHead(),
};
guardOutboundFetches(env);

// ---- listeners: plain http, and https beside it when HTTPS_PORT is set ----
// Each listen is awaited and a failed one (the port held by another process, a port this user may not bind)
// ends the start with code 1: the schedules below keep the process alive, so a listener that failed silently
// would leave a gateway serving nothing, or serving plain http while its https port is dead.
async function listenOrExit(s: http.Server, port: number, scheme: string): Promise<void> {
  try {
    await listenTcp(s, port, HOST);
  } catch (e) {
    console.error("FATAL: cannot listen on port %s (%s): %s", port, scheme, (e as Error).message);
    process.exit(1);
  }
}

const TLS_CA_CERT = process.env.TLS_CA_CERT?.trim() || undefined;
const listenerBase = { env, rooms, webDist: WEB_DIST, caCert: TLS_CA_CERT };
let secure: https.Server | undefined;
if (TLS) {
  let pair: ReturnType<typeof readTls>;
  try {
    pair = readTls(TLS);
  } catch (e) {
    console.error("FATAL: cannot read TLS_CERT/TLS_KEY: %s", (e as Error).message);
    process.exit(1);
  }
  env.HTTPS_LISTENER_PORT = String(TLS.port);
  secure = createGatewayServer({ ...listenerBase, tls: pair, hsts: HSTS_CONFIG.hsts }) as https.Server;
  await listenOrExit(secure, TLS.port, "https");
  console.log("APRScaching node-gateway https on %s:%s", HOST ?? "", TLS.port);
  // A re-issued certificate (a hotspot that came back on another address) loads without a restart.
  process.on("SIGHUP", () => {
    try {
      reloadTls(secure!, TLS);
      console.log("SIGHUP — TLS certificate reloaded");
    } catch (e) {
      console.error("SIGHUP — TLS certificate not reloaded, the previous one stays: %s", (e as Error).message);
    }
  });
}
const server = createGatewayServer({ ...listenerBase, httpsPort: TLS?.port });

await listenOrExit(server, PORT, "http");
console.log(
  "APRScaching node-gateway listening on %s:%s  (db: %s)%s",
  HOST ?? "",
  PORT,
  DB_PATH,
  WEB_DIST ? `  (web: ${WEB_DIST})` : "",
);

// The Unix socket beside the TCP port, when GATEWAY_SOCKET names one: the same gateway, for the scripts and
// the ingest on this machine. It never redirects to https: no browser loads pages through it.
const SOCKET = process.env.GATEWAY_SOCKET?.trim();
const local = SOCKET ? createGatewayServer(listenerBase) : undefined;
if (local && SOCKET) {
  try {
    await listenUnix(local, SOCKET);
  } catch (e) {
    console.error("FATAL: cannot listen on GATEWAY_SOCKET: %s", (e as Error).message);
    process.exit(1);
  }
  console.log("APRScaching node-gateway listening on %s", SOCKET);
}

// Every listener is up: only now start what keeps the process alive and what logs stray errors.
startSchedules(env, fedSyncInterval(process.env), relayPollInterval(process.env));
// a Pocket station sets FED_MDNS in its .env; a server shape leaves it off
void startFieldDiscovery(env, PORT, false);

// ---- 24/7 process resilience ----
// One stray rejection must not kill an unattended gateway (there is no supervisor on a Pi by
// default): log and keep serving. SIGTERM/SIGINT close the listener, checkpoint SQLite (WAL) and
// exit cleanly so systemd/docker stops are never data-lossy.
logStrayErrors();
let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("%s received — closing gateway", signal);
  secure?.close();
  local?.close(); // closing removes the socket file
  server.close(() => {
    try {
      sqlite.pragma("wal_checkpoint(TRUNCATE)");
      sqlite.close();
    } catch (e) {
      console.error("db close:", e);
    }
    process.exit(0);
  });
  // a hung in-flight request must not block shutdown forever
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
