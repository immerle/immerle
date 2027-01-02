/**
 * Keeps a fresh QR login code on screen for as long as it is visible: a new
 * code every 2 minutes (each is valid 3), polling both the displayed code and
 * the one it replaced, so a scan just before a rotation is still reported. The
 * server only keeps those two, so a code is never asked for while the displayed
 * one is still good: it would void a code a phone is about to use.
 * Kept out of the screen so it can be tested with fake timers.
 */

export interface PairingCode {
  id: string;
  code: string;
  username: string;
  expiresAt: string;
}

export interface PairingStatus {
  status: 'pending' | 'redeemed';
  deviceId?: string;
  deviceName?: string;
}

export interface PairingApi {
  create: () => Promise<PairingCode>;
  /** Rejects with a `status: 404` error once the code expired or was voided. */
  status: (id: string) => Promise<PairingStatus>;
}

export type RotationState =
  | { kind: 'loading' }
  | { kind: 'showing'; pairing: PairingCode }
  /** The server did not answer: no code is shown and a new one is asked for soon. */
  | { kind: 'offline' }
  /** Hidden tab or app in the background: nothing is shown. */
  | { kind: 'paused' }
  | { kind: 'redeemed'; deviceId: string; deviceName: string };

export const ROTATE_MS = 2 * 60_000;
/** A displayed code keeps at least this long once replaced. */
const KEEP_VALID_MS = 60_000;
const MIN_ROTATE_MS = 10_000;
export const POLL_MS = 2_000;
export const RETRY_MS = 5_000;

const isNotFound = (e: unknown) => (e as { status?: number } | null)?.status === 404;

/** Rotation delay from the server's expiry, bounded so a wrong clock cannot loop. */
export function rotateDelay(expiresAt: string, now = Date.now()): number {
  const left = Date.parse(expiresAt) - now - KEEP_VALID_MS;
  return Number.isFinite(left) ? Math.min(ROTATE_MS, Math.max(MIN_ROTATE_MS, left)) : ROTATE_MS;
}

export interface PairingRotation {
  /** Starts (or resumes, with the same code unless it is due for a rotation) and pauses. */
  setVisible: (visible: boolean) => void;
  stop: () => void;
}

export function createPairingRotation(api: PairingApi, onChange: (state: RotationState) => void): PairingRotation {
  let current: PairingCode | null = null;
  let previous: PairingCode | null = null;
  let rotateAt = 0;
  let creating: Promise<void> | null = null;
  let timers: ReturnType<typeof setTimeout>[] = [];
  // Bumped on every refresh, pause and stop: answers to older requests are dropped.
  let generation = 0;
  let done = false;

  const reset = () => {
    generation++;
    timers.forEach(clearTimeout);
    timers = [];
    return generation;
  };
  const later = (fn: () => void, ms: number) => {
    timers.push(setTimeout(fn, ms));
  };

  const offline = () => {
    reset();
    current = previous = null;
    onChange({ kind: 'offline' });
    later(refresh, RETRY_MS);
  };

  // Shared and kept even if the screen was hidden meanwhile, so no code is lost.
  const create = () =>
    (creating ??= api
      .create()
      .then((next) => {
        if (current) previous = current;
        current = next;
        rotateAt = Date.now() + rotateDelay(next.expiresAt);
      })
      .finally(() => {
        creating = null;
      }));

  const show = (pairing: PairingCode, pollIn: number) => {
    onChange({ kind: 'showing', pairing });
    later(refresh, rotateAt - Date.now());
    later(poll, pollIn);
  };

  async function refresh() {
    const gen = reset();
    try {
      await create();
    } catch {
      if (gen === generation) offline();
      return;
    }
    if (gen === generation && current) show(current, POLL_MS);
  }

  async function poll() {
    const gen = generation;
    // The previous code first: redeeming it voids the displayed one.
    for (const p of [previous, current]) {
      if (!p) continue;
      let st: PairingStatus;
      try {
        st = await api.status(p.id);
      } catch (e) {
        if (gen !== generation) return;
        if (!isNotFound(e)) return offline();
        if (p === previous) {
          previous = null;
          continue;
        }
        // Voided: by a sign-out elsewhere, or because the previous code was
        // just redeemed, so that one stays watched.
        current = null;
        return void refresh();
      }
      if (gen !== generation) return;
      if (st.status === 'redeemed') {
        done = true;
        reset();
        onChange({ kind: 'redeemed', deviceId: st.deviceId ?? '', deviceName: st.deviceName ?? '' });
        return;
      }
    }
    later(poll, POLL_MS);
  }

  return {
    setVisible(visible) {
      if (done) return;
      if (visible) {
        if (current && Date.now() < rotateAt) {
          reset();
          // Checked at once: it may have been used while hidden.
          show(current, 0);
          return;
        }
        if (!current) onChange({ kind: 'loading' });
        void refresh();
      } else {
        reset();
        onChange({ kind: 'paused' });
      }
    },
    stop() {
      done = true;
      reset();
    },
  };
}
