// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ChildProcess } from "node:child_process";

/**
 * Kill a child started with `detached: true` together with everything it started. tsx runs the server as a
 * child of its own, so a kill of the tsx process alone leaves the server running; the group is killed whether
 * or not its leader has already exited.
 */
export function killGroup(p: ChildProcess): void {
  if (p.pid === undefined) return;
  try {
    process.kill(-p.pid, "SIGKILL");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
  }
}
