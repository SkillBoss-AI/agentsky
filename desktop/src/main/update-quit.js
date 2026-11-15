"use strict";

/** How long a call being recorded may hold a quit for an update: long enough for the recorder to end the call and
 *  write it to this Mac; the note is finished from that recording at the next launch. */
const UPDATE_QUIT_LIMIT_MS = 6000;

/** How long a quit for an update may take in all before the app exits so the installer can run. */
const UPDATE_EXIT_DEADLINE_MS = 10_000;

/**
 * Keeps a quit for an update from stalling the installer, which waits for this process to end and gives up when the
 * app is opened again meanwhile. `arm()` (called from `before-quit`) starts the deadline once while `installing()`;
 * when it passes and the app is still here, `release()` runs the quit's cleanup and `exit()` ends the process. A window
 * still keeping a draft (`waitingOnPerson()`) is never cut short: the deadline waits for it, and that window either
 * finishes and the quit goes on, or calls the quit off, which `disarm()` (or `installing()` turning false) honours.
 */
function updateQuitDeadline({ installing, waitingOnPerson = () => false, release, exit, deadlineMs = UPDATE_EXIT_DEADLINE_MS, recheckMs = 1000, timers = { setTimeout, clearTimeout } }) {
  let timer = null;
  let done = false;
  const fire = () => {
    timer = null;
    if (done || !installing()) return;
    if (waitingOnPerson()) {
      timer = timers.setTimeout(fire, recheckMs);
      timer?.unref?.();
      return;
    }
    done = true;
    try { release(); } finally { exit(0); }
  };
  return {
    arm() {
      if (timer || done || !installing()) return false;
      timer = timers.setTimeout(fire, deadlineMs);
      timer?.unref?.();
      return true;
    },
    disarm() {
      if (timer) timers.clearTimeout(timer);
      timer = null;
    },
  };
}

module.exports = { UPDATE_QUIT_LIMIT_MS, UPDATE_EXIT_DEADLINE_MS, updateQuitDeadline };
