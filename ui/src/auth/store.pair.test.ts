import { useAuth } from './store';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null),
  setItem: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('./secureStore', () => {
  const items = new Map<string, string>();
  return {
    items,
    STORAGE_KEYS: { credentials: 'immerle.credentials.v1', session: 'immerle.session.v1' },
    getSecureItem: jest.fn(async (k: string) => items.get(k) ?? null),
    setSecureItem: jest.fn(async (k: string, v: string) => void items.set(k, v)),
    deleteSecureItem: jest.fn(async (k: string) => void items.delete(k)),
  };
});


const { items } = jest.requireMock('./secureStore') as { items: Map<string, string> };
const SERVER = 'https://music.example.com';
const CODE = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ_-01234';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** A fake server answering the calls a QR sign-in makes; records them. */
function serve(redeem: () => Response | Promise<Response>) {
  const calls: string[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const req = input as Request;
    const path = new URL(req.url).pathname;
    calls.push(`${req.method} ${path}`);
    if (path === '/api/v1/auth/pairings/redeem') return redeem();
    if (path === '/api/v1/capabilities') return json(200, { server: 'immerle', protocolVersion: '1.0.0', capabilities: { devicePairing: { version: 1 } } });
    if (path === '/api/v1/me') return json(200, { id: 'u1', username: 'alice', displayName: 'Alice', email: '', isAdmin: false, language: '', listenBrainzToken: '' });
    if (req.method === 'DELETE') return new Response(null, { status: 204 });
    return json(404, { error: { code: 'not_found', message: 'nope', params: {} } });
  });
  return calls;
}

beforeEach(() => {
  items.clear();
  useAuth.setState({ status: 'unauthenticated', client: null, displayName: null, error: null });
});
afterEach(() => jest.restoreAllMocks());

describe('QR sign-in', () => {
  it('saves the device token and enters the app', async () => {
    const calls = serve(() => json(201, { token: 'gsk_new', id: 'tok-1', username: 'alice' }));
    await useAuth.getState().pair({ serverUrl: SERVER, username: 'alice', code: CODE });
    const state = useAuth.getState();
    expect(state.status).toBe('authenticated');
    expect(state.client?.serverUrl).toBe(SERVER);
    expect(state.client?.has('devicePairing')).toBe(true);
    expect(JSON.parse(items.get('immerle.credentials.v1')!)).toEqual({ serverUrl: SERVER, username: 'alice', apiToken: 'gsk_new', tokenId: 'tok-1' });
    expect(calls[0]).toBe('POST /api/v1/auth/pairings/redeem');
    // The code is never written to storage.
    expect([...items.values()].join()).not.toContain(CODE);
  });

  it('revokes the token and saves nothing when the account is not the one confirmed', async () => {
    const calls = serve(() => json(201, { token: 'gsk_new', id: 'tok-1', username: 'mallory' }));
    await expect(useAuth.getState().pair({ serverUrl: SERVER, username: 'alice', code: CODE })).rejects.toThrow('pairing_account_mismatch');
    expect(calls).toContain('DELETE /api/v1/tokens/tok-1');
    expect(items.size).toBe(0);
    expect(useAuth.getState().status).toBe('unauthenticated');
  });

  it('says the code no longer works when the server refuses it', async () => {
    serve(() => json(401, { error: { code: 'invalid_pairing_code', message: 'no', params: {} } }));
    await expect(useAuth.getState().pair({ serverUrl: SERVER, username: 'alice', code: CODE })).rejects.toThrow('invalid_pairing_code');
    expect(items.size).toBe(0);
  });

  it('says the server did not answer when it cannot be reached', async () => {
    serve(() => {
      throw new TypeError('Network request failed');
    });
    await expect(useAuth.getState().pair({ serverUrl: SERVER, username: 'alice', code: CODE })).rejects.toThrow('server_unreachable');
    expect(items.size).toBe(0);
  });

  it('never replaces an existing session', async () => {
    const calls = serve(() => json(201, { token: 'gsk_new', id: 'tok-1', username: 'alice' }));
    useAuth.setState({ status: 'authenticated' });
    await expect(useAuth.getState().pair({ serverUrl: SERVER, username: 'alice', code: CODE })).rejects.toThrow('already_signed_in');
    expect(calls).toEqual([]);
  });
});
