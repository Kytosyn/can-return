import { describe, expect, it } from "vitest";
import {
  RELEASE_AFTER_MS,
  initialBarcodeLockState,
  noteBarcodeSeen,
  noteFrameWithoutBarcode,
  shouldAcceptBarcode,
  type BarcodeLockState,
} from "./lock";

describe("scanner barcode lock", () => {
  it("accepts the first barcode and rejects a second one while locked", () => {
    let state = initialBarcodeLockState();
    expect(shouldAcceptBarcode(state, 0)).toBe(true);

    state = noteBarcodeSeen(state, 1000);
    expect(state.locked).toBe(true);
    expect(state.lockedAt).toBe(1000);
    expect(state.lastSeenAt).toBe(1000);

    // A different container right after the first detection is not accepted:
    // need a barcode-free frame for RELEASE_AFTER_MS first.
    expect(shouldAcceptBarcode(state, 1200)).toBe(false);
    expect(shouldAcceptBarcode(state, 3500)).toBe(false);
  });

  it("keeps the lock held past 5 s while a barcode is seen every 500 ms", () => {
    let state = initialBarcodeLockState();
    state = noteBarcodeSeen(state, 0);
    const acceptedAt = state.lockedAt;

    for (let t = 500; t <= 5000; t += 500) {
      // Same barcode kept in frame: refreshes lastSeenAt, never re-accepts.
      expect(shouldAcceptBarcode(state, t)).toBe(false);
      state = noteBarcodeSeen(state, t);
    }

    // Still locked 5 s in, and a different barcode is still refused.
    expect(state.locked).toBe(true);
    expect(state.lockedAt).toBe(acceptedAt);
    expect(state.lastSeenAt).toBe(5000);
    expect(shouldAcceptBarcode(state, 5100)).toBe(false);

    // One empty frame well past RELEASE_AFTER_MS finally releases it.
    state = noteFrameWithoutBarcode(state, 5000 + RELEASE_AFTER_MS + 100);
    expect(state.locked).toBe(false);
    expect(state.lockedAt).toBeNull();
    expect(state.lastSeenAt).toBeNull();
  });

  it("holds the lock while the frame is barcode-free for less than RELEASE_AFTER_MS", () => {
    let state = noteBarcodeSeen(initialBarcodeLockState(), 0);
    state = noteFrameWithoutBarcode(state, 1000);
    expect(state.locked).toBe(true);
    state = noteFrameWithoutBarcode(state, RELEASE_AFTER_MS - 1);
    expect(state.locked).toBe(true);
    // Exactly RELEASE_AFTER_MS is the release boundary.
    state = noteFrameWithoutBarcode(state, RELEASE_AFTER_MS);
    expect(state.locked).toBe(false);
  });

  it("releases the lock after 3.1 s with no barcode", () => {
    let state = noteBarcodeSeen(initialBarcodeLockState(), 10000);
    // Empty frames every 200 ms, as the detection loop produces them: every
    // frame under RELEASE_AFTER_MS since the last sighting keeps the lock.
    for (let t = 10200; t < 10000 + RELEASE_AFTER_MS; t += 200) {
      state = noteFrameWithoutBarcode(state, t);
      expect(state.locked).toBe(true);
    }
    state = noteFrameWithoutBarcode(state, 10000 + 3100);
    expect(state.locked).toBe(false);
    expect(state.lockedAt).toBeNull();
  });

  it("accepts a new barcode immediately after release", () => {
    let state = noteBarcodeSeen(initialBarcodeLockState(), 0);
    state = noteFrameWithoutBarcode(state, 3100);
    expect(state.locked).toBe(false);
    expect(shouldAcceptBarcode(state, 3100)).toBe(true);

    const now = 3100;
    expect(shouldAcceptBarcode(state, now)).toBe(true);
    state = noteBarcodeSeen(state, now);
    expect(state.locked).toBe(true);
    expect(state.lockedAt).toBe(now);
    expect(state.lastSeenAt).toBe(now);
    expect(shouldAcceptBarcode(state, now + 100)).toBe(false);
  });

  it("is a no-op on an unlocked state for barcode-free frames", () => {
    const state: BarcodeLockState = initialBarcodeLockState();
    expect(noteFrameWithoutBarcode(state, 5000)).toBe(state);
    expect(noteFrameWithoutBarcode(state, 99999).locked).toBe(false);
  });

  it("never releases a lock with no timestamp", () => {
    const orphan: BarcodeLockState = { locked: true, lockedAt: null, lastSeenAt: null };
    expect(noteFrameWithoutBarcode(orphan, 10 * RELEASE_AFTER_MS).locked).toBe(false);
  });

  it("treats RELEASE_AFTER_MS as the documented 3 s window", () => {
    expect(RELEASE_AFTER_MS).toBe(3000);
  });

  it("simulates the live loop: container A, 3.1 s away, container B", () => {
    let state = initialBarcodeLockState();
    const accepted: Array<{ t: number; barcode: string }> = [];
    const frame = (t: number, barcode: string | null) => {
      if (barcode) {
        const accept = shouldAcceptBarcode(state, t);
        state = noteBarcodeSeen(state, t);
        if (accept) accepted.push({ t, barcode });
      } else {
        state = noteFrameWithoutBarcode(state, t);
      }
    };

    // Container A held in frame for 1 s (one detection every 200 ms): exactly
    // one verdict, no repeats.
    for (let t = 0; t <= 1000; t += 200) frame(t, "8888001234567");
    expect(accepted).toEqual([{ t: 0, barcode: "8888001234567" }]);

    // Move away: barcode-free frames every 200 ms. Releases 3 s after the last
    // sighting (t = 4000), so by 4.1 s the live overlay's verdict is cleared.
    for (let t = 1200; t <= 4100; t += 200) frame(t, null);
    expect(state.locked).toBe(false);
    expect(accepted).toHaveLength(1);

    // Container B: accepted immediately, with no Reset button needed.
    frame(4300, "8888007654321");
    expect(state.locked).toBe(true);
    expect(accepted).toEqual([
      { t: 0, barcode: "8888001234567" },
      { t: 4300, barcode: "8888007654321" },
    ]);
  });
});
