/**
 * Pure state machine for the live scanner's barcode lock.
 *
 * The live barcode pass accepts one detection as a verdict, then holds the
 * lock while that barcode stays in frame so the overlay doesn't flicker or
 * re-emit verdicts. The lock is released as soon as the frame has been
 * barcode-free for {@link RELEASE_AFTER_MS}, so pointing at the next container
 * produces a new verdict without hunting for a hidden Reset button.
 *
 * No React, no DOM, no timers: the caller passes `now` (performance.now()) and
 * every transition returns a new state object, so the whole module is
 * deterministic and unit-testable with a fake clock.
 */

/** How long the frame must be barcode-free before the lock releases (ms). */
export const RELEASE_AFTER_MS = 3000;

export interface BarcodeLockState {
  /** True while a verdict is held: no new barcode is accepted. */
  locked: boolean;
  /** When the current lock was accepted; null while unlocked. */
  lockedAt: number | null;
  /** When a barcode was last seen in a frame; refreshed while locked. */
  lastSeenAt: number | null;
}

/** Fresh, unlocked state (initial mount / manual reset). */
export function initialBarcodeLockState(): BarcodeLockState {
  return { locked: false, lockedAt: null, lastSeenAt: null };
}

/** True only while unlocked: a barcode detected now starts a new verdict. */
export function shouldAcceptBarcode(state: BarcodeLockState, _now: number): boolean {
  return !state.locked;
}

/**
 * Record a barcode in the current frame.
 *
 * - Unlocked: accepts the barcode — locks and stamps `lockedAt` and `lastSeenAt`.
 * - Locked: keeps the same `lockedAt` (the accepted verdict) and refreshes
 *   `lastSeenAt`, so keeping one barcode in frame holds the lock indefinitely.
 */
export function noteBarcodeSeen(state: BarcodeLockState, now: number): BarcodeLockState {
  return {
    locked: true,
    lockedAt: state.locked && state.lockedAt !== null ? state.lockedAt : now,
    lastSeenAt: now,
  };
}

/**
 * Record a frame with no barcode in it.
 *
 * Releases the lock once the frame has been barcode-free for at least
 * {@link RELEASE_AFTER_MS}, measured from the last frame that had a barcode.
 * Otherwise the state is returned unchanged. A no-op while unlocked.
 */
export function noteFrameWithoutBarcode(
  state: BarcodeLockState,
  now: number,
): BarcodeLockState {
  if (!state.locked) return state;
  const lastSeen = state.lastSeenAt ?? state.lockedAt;
  if (lastSeen === null || now - lastSeen >= RELEASE_AFTER_MS) {
    return initialBarcodeLockState();
  }
  return state;
}
