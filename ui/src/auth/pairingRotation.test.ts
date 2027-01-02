import { createPairingRotation, PairingApi, PairingCode, PairingStatus, POLL_MS, RETRY_MS, ROTATE_MS, RotationState, rotateDelay } from './pairingRotation';

const notFound = () => Object.assign(new Error('not found'), { status: 404 });

/** A fake server: codes expire 3 minutes after creation, like the real one. */
function fakeServer() {
  let n = 0;
  const statuses = new Map<string, PairingStatus | 'gone'>();
  let reachable = true;
  const api: PairingApi = {
    create: jest.fn(async (): Promise<PairingCode> => {
      if (!reachable) throw new TypeError('Network request failed');
      const id = `p${++n}`;
      statuses.set(id, { status: 'pending' });
      return { id, code: `code-${n}`, username: 'alice', expiresAt: new Date(Date.now() + 3 * 60_000).toISOString() };
    }),
    status: jest.fn(async (id: string): Promise<PairingStatus> => {
      if (!reachable) throw new TypeError('Network request failed');
      const s = statuses.get(id);
      if (!s || s === 'gone') throw notFound();
      return s;
    }),
  };
  return {
    api,
    // Like the server, redeeming a code voids the user's other pending one.
    redeem: (id: string) => {
      for (const [other, s] of statuses) if (other !== id && s !== 'gone' && s.status === 'pending') statuses.set(other, 'gone');
      statuses.set(id, { status: 'redeemed', deviceId: 'tok-1', deviceName: 'Pixel' });
    },
    void: (id: string) => statuses.set(id, 'gone'),
    setReachable: (v: boolean) => {
      reachable = v;
    },
  };
}

function setup() {
  const server = fakeServer();
  const states: RotationState[] = [];
  const rotation = createPairingRotation(server.api, (s) => states.push(s));
  const last = () => states[states.length - 1];
  const shown = () => {
    const s = last();
    return s.kind === 'showing' ? s.pairing.id : s.kind;
  };
  return { server, rotation, states, last, shown };
}

// Lets the awaited fake requests settle between timer steps.
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const advance = async (ms: number) => {
  await jest.advanceTimersByTimeAsync(ms);
  await flush();
};

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('pairing rotation', () => {
  it('bounds the rotation delay even with a wrong clock', () => {
    const now = Date.parse('2027-01-01T00:00:00Z');
    expect(rotateDelay('2027-01-01T00:03:00Z', now)).toBe(ROTATE_MS);
    expect(rotateDelay('2027-01-01T00:01:30Z', now)).toBe(30_000);
    expect(rotateDelay('2026-12-31T00:00:00Z', now)).toBe(10_000);
    expect(rotateDelay('not a date', now)).toBe(ROTATE_MS);
  });

  it('shows a code and replaces it every two minutes', async () => {
    const { rotation, shown, server } = setup();
    rotation.setVisible(true);
    await flush();
    expect(shown()).toBe('p1');
    await advance(ROTATE_MS - 1000);
    expect(shown()).toBe('p1');
    await advance(1000);
    expect(shown()).toBe('p2');
    await advance(ROTATE_MS);
    expect(shown()).toBe('p3');
    expect(server.api.create).toHaveBeenCalledTimes(3);
    rotation.stop();
  });

  it('pauses while hidden and shows a fresh code on return', async () => {
    const { rotation, shown, server } = setup();
    rotation.setVisible(true);
    await flush();
    rotation.setVisible(false);
    expect(shown()).toBe('paused');
    await advance(10 * ROTATE_MS);
    expect(server.api.create).toHaveBeenCalledTimes(1);
    expect(server.api.status).not.toHaveBeenCalled();
    rotation.setVisible(true);
    await flush();
    expect(shown()).toBe('p2');
    rotation.stop();
  });

  it('keeps the displayed code across short absences, and still rotates it on time', async () => {
    const { rotation, shown, server } = setup();
    rotation.setVisible(true);
    await flush();
    for (let i = 0; i < 3; i++) {
      rotation.setVisible(false);
      await advance(10_000);
      rotation.setVisible(true);
      await flush();
      expect(shown()).toBe('p1');
    }
    expect(server.api.create).toHaveBeenCalledTimes(1);
    await advance(ROTATE_MS - 30_000);
    expect(shown()).toBe('p2');
    rotation.stop();
  });

  it('does not lose a code asked for just before being hidden', async () => {
    const { rotation, shown, server } = setup();
    rotation.setVisible(true);
    rotation.setVisible(false);
    await flush();
    expect(shown()).toBe('paused');
    rotation.setVisible(true);
    await flush();
    expect(shown()).toBe('p1');
    expect(server.api.create).toHaveBeenCalledTimes(1);
    rotation.stop();
  });

  it('reports a scan made while hidden as soon as it is shown again', async () => {
    const { rotation, last, server } = setup();
    rotation.setVisible(true);
    await flush();
    rotation.setVisible(false);
    server.redeem('p1');
    rotation.setVisible(true);
    await advance(0);
    expect(last().kind).toBe('redeemed');
  });

  it('gets a fresh code when the displayed one is voided', async () => {
    const { rotation, shown, server } = setup();
    rotation.setVisible(true);
    await flush();
    server.void('p1');
    await advance(POLL_MS);
    expect(shown()).toBe('p2');
    rotation.stop();
  });

  it('removes the code and retries while the server cannot be reached', async () => {
    const { rotation, shown, server } = setup();
    server.setReachable(false);
    rotation.setVisible(true);
    await flush();
    expect(shown()).toBe('offline');
    await advance(RETRY_MS);
    expect(shown()).toBe('offline');
    server.setReachable(true);
    await advance(RETRY_MS);
    expect(shown()).toBe('p1');

    server.setReachable(false);
    await advance(POLL_MS);
    expect(shown()).toBe('offline');
    server.setReachable(true);
    await advance(RETRY_MS);
    expect(shown()).toBe('p2');
    rotation.stop();
  });

  it('reports a scan of the displayed code', async () => {
    const { rotation, last, server } = setup();
    rotation.setVisible(true);
    await flush();
    await advance(ROTATE_MS);
    server.redeem('p2');
    await advance(POLL_MS);
    expect(last()).toEqual({ kind: 'redeemed', deviceId: 'tok-1', deviceName: 'Pixel' });
  });

  it('reports a scan of the previous code, which voids the displayed one, and stops', async () => {
    const { rotation, last, shown, server } = setup();
    rotation.setVisible(true);
    await flush();
    await advance(ROTATE_MS);
    expect(shown()).toBe('p2');
    server.redeem('p1');
    await advance(POLL_MS);
    expect(last()).toEqual({ kind: 'redeemed', deviceId: 'tok-1', deviceName: 'Pixel' });
    const calls = (server.api.create as jest.Mock).mock.calls.length;
    await advance(10 * ROTATE_MS);
    expect(server.api.create).toHaveBeenCalledTimes(calls);
    rotation.setVisible(true);
    expect(server.api.create).toHaveBeenCalledTimes(calls);
  });
});
