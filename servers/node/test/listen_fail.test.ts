// SPDX-License-Identifier: AGPL-3.0-or-later
// A listen that fails (its port held by another process, a port the user may not bind) ends the Node server
// with code 1 and a line naming the port and the error, before the schedules or the stray-error logger start:
// otherwise the error is logged as a stray one and the intervals keep a process alive that serves nothing, or
// serves plain http while its https listener is dead. Each start form runs server.ts: `pnpm start` through tsx
// with HOST set, the image's CMD through `node --import tsx` with neither HOST nor a socket (every interface), and
// Pocket's through `node --import tsx` with GATEWAY_SOCKET set. An HSTS value the listener cannot send ends it
// at boot the same way, rather than booting with no HSTS at all; a valid one reaches the https listener.
import { describe, it, expect, afterEach } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { killGroup } from "./helpers/proc.js";
import { hasOpenssl, makePki } from "./helpers/tls.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = path.join(HERE, "..");
const SERVER = path.join(PKG, "src/server.ts");
const TSX = path.join(PKG, "node_modules/.bin/tsx");

const running: ChildProcess[] = [];
const holders: net.Server[] = [];
const dirs: string[] = [];
afterEach(async () => {
  // each server runs in its own process group, so a failing case leaves no gateway behind
  for (const p of running.splice(0)) killGroup(p);
  for (const s of holders.splice(0)) await new Promise((r) => s.close(r));
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function tmp(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "acs-listen-"));
  dirs.push(d);
  return d;
}

/** A port this test holds itself: a listener on an ephemeral port of the address the gateway binds. */
async function heldPort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  holders.push(s);
  return (s.address() as net.AddressInfo).port;
}

async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const { port } = s.address() as net.AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

type Form = "tsx" | "image" | "pocket";

interface Run {
  child: ChildProcess;
  output: () => string;
  /** The exit code; rejects with the output when the server is up, or still running after a stray error. */
  exited: Promise<number | null>;
}

/** Start server.ts the way `form` does. */
function start(form: Form, env: Record<string, string>): Run {
  const dir = tmp();
  const [cmd, args] = form === "tsx" ? [TSX, [SERVER]] : [process.execPath, ["--import", "tsx", SERVER]];
  const child = spawn(cmd, args, {
    cwd: PKG,
    env: {
      PATH: process.env.PATH ?? "",
      // The held port is held on 127.0.0.1, which a listen on every interface (the image's) collides with too.
      ...(form === "image" ? {} : { HOST: "127.0.0.1" }),
      DB_PATH: path.join(dir, "gw.db"),
      MEDIA_DIR: path.join(dir, "media"),
      INGEST_SECRET: "listen-fail-ingest-secret-0123456789",
      UPDATE_CHECK: "0",
      DEVICEID_URL: "",
      FED_SYNC_INTERVAL_MS: "0",
      FED_RELAY_POLL_MS: "0",
      FED_MDNS: "off",
      ...(form === "pocket" ? { GATEWAY_SOCKET: path.join(dir, "run", "gateway.sock") } : {}),
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  running.push(child);
  let out = "";
  const exited = new Promise<number | null>((resolve, reject) => {
    let stray: NodeJS.Timeout | undefined;
    const seen = () => {
      // A stray-error line means the failure was swallowed; give the process a moment to exit anyway.
      if (!stray && /uncaughtException:/.test(out))
        stray = setTimeout(() => reject(new Error(`server kept running after a stray error:\n${out}`)), 3000);
    };
    child.stdout!.on("data", (d) => ((out += d), seen()));
    child.stderr!.on("data", (d) => ((out += d), seen()));
    child.on("exit", (code) => (clearTimeout(stray), resolve(code)));
  });
  return { child, output: () => out, exited };
}

/** Wait until the output matches `re`; rejects with the output if the server exits first. */
function waitFor(run: Run, re: RegExp): Promise<void> {
  return new Promise((resolve, reject) => {
    const check = () => re.test(run.output()) && resolve();
    run.child.stdout!.on("data", check);
    run.child.stderr!.on("data", check);
    run.child.on("exit", (code) => reject(new Error(`server exited ${code}:\n${run.output()}`)));
    check();
  });
}

function health(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port, path: "/health" }, (res) => (res.resume(), resolve(res.statusCode ?? 0)))
      .on("error", reject);
  });
}

const forms: Form[] = ["tsx", "image", "pocket"];

describe.skipIf(process.platform !== "linux")("a failed listen ends the Node server", () => {
  describe.each(forms)("started through %s", (form) => {
    it("PORT held: exits 1 with a line naming the port and the error", async () => {
      const port = await heldPort();
      const run = start(form, { PORT: String(port) });
      expect(await run.exited).toBe(1);
      expect(run.output()).toMatch(new RegExp(`FATAL: cannot listen on port ${port} \\(http\\): .*EADDRINUSE`));
      expect(run.output()).not.toMatch(/uncaughtException/);
    });

    it.skipIf(!hasOpenssl)("HTTPS_PORT held: exits 1 with a line naming the port and the error", async () => {
      const [plain, secure] = [await freePort(), await heldPort()];
      const pki = makePki(["127.0.0.1"], tmp());
      const run = start(form, {
        PORT: String(plain),
        HTTPS_PORT: String(secure),
        TLS_CERT: pki.cert,
        TLS_KEY: pki.key,
      });
      expect(await run.exited).toBe(1);
      expect(run.output()).toMatch(new RegExp(`FATAL: cannot listen on port ${secure} \\(https\\): .*EADDRINUSE`));
      expect(run.output()).not.toMatch(/uncaughtException/);
      // the plain listener never came up on its own
      expect(run.output()).not.toMatch(/node-gateway listening on/);
    });
  });

  it("on a free port: serves /health and exits 0 on SIGTERM", async () => {
    const port = await freePort();
    const run = start("tsx", { PORT: String(port) });
    await waitFor(run, /node-gateway listening on /);
    expect(await health(port)).toBe(200);
    run.child.kill("SIGTERM");
    expect(await run.exited).toBe(0);
    expect(run.output()).toMatch(/SIGTERM received/);
  });
});

/** The Strict-Transport-Security header of /health on `url`'s listener, trusting `ca` for https. */
function stsOfHealth(url: string, ca?: string): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const opts = { agent: false as const, ...(ca ? { ca: fs.readFileSync(ca) } : {}) };
    (url.startsWith("https:") ? https : http)
      .get(`${url}/health`, opts, (res) => {
        res.resume();
        expect(res.statusCode).toBe(200);
        resolve(res.headers["strict-transport-security"] as string | undefined);
      })
      .on("error", reject);
  });
}

describe.skipIf(process.platform !== "linux")("HSTS on the Node server", () => {
  it.skipIf(!hasOpenssl)("HSTS=on: the https listener sends a year's max-age, the plain one none", async () => {
    const [plain, secure] = [await freePort(), await freePort()];
    const pki = makePki(["127.0.0.1"], tmp());
    const run = start("tsx", {
      PORT: String(plain),
      HTTPS_PORT: String(secure),
      TLS_CERT: pki.cert,
      TLS_KEY: pki.key,
      HSTS: "on",
    });
    await waitFor(run, /node-gateway listening on /);
    expect(await stsOfHealth(`https://127.0.0.1:${secure}`, pki.caCert)).toBe("max-age=31536000");
    expect(await stsOfHealth(`http://127.0.0.1:${plain}`)).toBeUndefined();
  });

  it.each(["yes", "on; includeSubDomains"])("HSTS=%s: exits 1 with a line naming the key", async (v) => {
    const run = start("tsx", { PORT: String(await freePort()), HSTS: v });
    expect(await run.exited).toBe(1);
    expect(run.output()).toMatch(/FATAL: HSTS must be off, on or a max-age in seconds/);
    expect(run.output()).not.toMatch(/node-gateway listening on/);
  });
});
