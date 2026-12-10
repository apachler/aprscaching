// SPDX-License-Identifier: AGPL-3.0-or-later
// One transport failure must schedule exactly ONE reconnect. Retrying on both `error` and `close`
// (a socket failure emits both) would double the outstanding attempts each cycle — an exponential
// login storm against APRS-IS. Against a server that drops every connection, attempts must stay
// LINEAR in elapsed time.
//
// A lower bound ("it IS reconnecting") waits for the connection it counts rather than sleeping a fixed
// interval: on a busy machine the timers and the accept land late, and only the absence of the connection
// is the fault. A client that never reconnects leaves the wait pending, and the runner's own per-test limit
// turns that into a failure. The storm's upper bound is a count in a window and keeps its sleep: load makes
// fewer attempts, never more.
import { describe, it, expect } from "vitest";
import net from "node:net";
import { AprsIs } from "../src/aprsis.js";
import { AprsUplink } from "../src/uplink.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface CountingServer {
  port: number;
  count: () => number;
  /** Resolves once the server has accepted `n` connections; ask before the client starts connecting. */
  reached: (n: number) => Promise<void>;
  close: () => void;
}

/** A TCP server that counts accepted connections; `onConn` decides what happens to each one. */
function countingServer(onConn: (s: net.Socket) => void): Promise<CountingServer> {
  return new Promise((resolve) => {
    let n = 0;
    const waits: { want: number; done: () => void }[] = [];
    const srv = net.createServer((s) => {
      n++;
      for (const w of waits.splice(0)) {
        if (n >= w.want) w.done();
        else waits.push(w);
      }
      onConn(s);
    });
    srv.listen(0, "127.0.0.1", () => {
      resolve({
        port: (srv.address() as net.AddressInfo).port,
        count: () => n,
        reached: (want) => new Promise<void>((done) => waits.push({ want, done })),
        close: () => srv.close(),
      });
    });
  });
}

/** Accepts and immediately destroys every connection. */
const dropServer = () => countingServer((s) => s.destroy());

describe("reconnect is linear, never a storm", () => {
  it("AprsIs: ~1 attempt per retry interval against a dropping server", async () => {
    const srv = await dropServer();
    const is = new AprsIs({
      host: "127.0.0.1",
      port: srv.port,
      callsign: "N0CALL",
      passcode: "-1",
      filter: "t/m",
      retryMs: 40,
    });
    is.on("down", () => {});
    is.start();
    // the third connection proves it IS retrying; the 400 ms window (~10 retry cycles) bounds the rate
    await Promise.all([srv.reached(3), sleep(400)]);
    srv.close();
    // linear ⇒ ≈ 1 + 400/40 = 11 attempts; a double-retry storm would give 2^n ≫ 60 in the same window
    expect(srv.count()).toBeGreaterThanOrEqual(3);
    expect(srv.count()).toBeLessThanOrEqual(20); // …but linearly
  });

  it("AprsUplink: same guarantee", async () => {
    const srv = await dropServer();
    const up = new AprsUplink({
      host: "127.0.0.1",
      port: srv.port,
      serviceCall: "N0CALL",
      servicePass: "-1",
      retryMs: 40,
    });
    up.start();
    await Promise.all([srv.reached(3), sleep(400)]);
    srv.close();
    expect(srv.count()).toBeGreaterThanOrEqual(3);
    expect(srv.count()).toBeLessThanOrEqual(20);
  });
});

// A server that accepts the connection but then sends nothing (a half-dead uplink) must be
// detected via the idle timeout — the client tears the socket down and reconnects.
describe("a silently-dead uplink is detected and recycled", () => {
  it("AprsIs recycles a connection that goes idle", async () => {
    const srv = await countingServer(() => {
      /* accept, then send nothing, ever */
    });
    const is = new AprsIs({
      host: "127.0.0.1",
      port: srv.port,
      callsign: "N0CALL",
      passcode: "-1",
      filter: "t/m",
      retryMs: 20,
      idleMs: 60,
    });
    is.on("down", () => {});
    is.start();
    // a second connection means it did NOT sit forever on the first dead socket
    await srv.reached(2);
    srv.close();
    expect(srv.count()).toBeGreaterThanOrEqual(2);
  });
});
