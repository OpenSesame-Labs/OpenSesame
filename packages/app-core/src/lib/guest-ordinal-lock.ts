/** The cross-tab turn in which one guest label number is read and advanced. */
import { lockManager } from "../ports.js";

const GUEST_ORDINAL_LOCK = "opensesame-guest-ordinal";
/** A holder keeps this lock for one small read and write. */
const LOCK_WAIT_MS = 5_000;

/**
 * Run `inTurn` holding the ordinal lock, or `outOfTurn` when this browser has
 * no Web Locks or does not grant the lock in time. The lock only keeps two
 * tabs from showing the same `guest-N`; a frozen tab or a stuck lock manager
 * must not keep a person from starting as a guest. Exactly one of the two
 * runs: a grant that arrives after the wait is handed straight back.
 */
export function withGuestOrdinalLock<T>(
  inTurn: () => Promise<T>,
  outOfTurn: (reason: "no_locks" | "timed_out") => T,
): Promise<T> {
  const locks = lockManager();
  if (!locks) return Promise.resolve().then(() => outOfTurn("no_locks"));
  return new Promise<T>((resolve, reject) => {
    const controller = new AbortController();
    let waiting = true;
    const timer = setTimeout(() => {
      waiting = false;
      controller.abort();
      try {
        resolve(outOfTurn("timed_out"));
      } catch (error) {
        reject(error);
      }
    }, LOCK_WAIT_MS);
    locks
      .request(
        GUEST_ORDINAL_LOCK,
        { signal: controller.signal },
        async (): Promise<void> => {
          if (!waiting) return;
          waiting = false;
          clearTimeout(timer);
          resolve(await inTurn());
        },
      )
      .catch((error) => {
        clearTimeout(timer);
        reject(error);
      });
  });
}
