import {
  buildAndroidIntentUrl,
  buildAppPairingUrl,
  buildPairingUrl,
  isInsecureRemote,
  isLoopbackUrl,
  parsePairingUrl,
} from './pairing';

const CODE = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ_-01234';

describe('pairing links', () => {
  it('round-trips the web link and the app link', () => {
    const web = buildPairingUrl('https://music.example.com/', 'alice', CODE);
    expect(web).toBe(`https://music.example.com/pair#user=alice&code=${CODE}`);
    const link = parsePairingUrl(web);
    expect(link).toEqual({ serverUrl: 'https://music.example.com', username: 'alice', code: CODE });
    expect(parsePairingUrl(buildAppPairingUrl(link!))).toEqual(link);
    expect(buildAndroidIntentUrl(link!)).toBe(
      `intent://pair?server=https%3A%2F%2Fmusic.example.com&user=alice&code=${CODE}#Intent;scheme=immerle;package=com.immerle.app;end`,
    );
  });

  it('keeps a server under a sub-path, a port and an unusual account name', () => {
    const web = buildPairingUrl('http://192.168.1.20:4533/immerle', 'jean.dupont@corp', CODE);
    expect(parsePairingUrl(web)).toEqual({ serverUrl: 'http://192.168.1.20:4533/immerle', username: 'jean.dupont@corp', code: CODE });
  });

  it.each([
    ['another scheme', `ftp://music.example.com/pair#user=alice&code=${CODE}`],
    ['javascript', `javascript:alert(1)//pair#user=alice&code=${CODE}`],
    ['embedded credentials', `https://real.server@evil.example/pair#user=alice&code=${CODE}`],
    ['a backslash', `https://evil.example\\@real.server/pair#user=alice&code=${CODE}`],
    ['a query string', `https://music.example.com/?x=1/pair#user=alice&code=${CODE}`],
    ['a short code', 'https://music.example.com/pair#user=alice&code=abc'],
    ['a code with bad characters', `https://music.example.com/pair#user=alice&code=${CODE.slice(1)}!`],
    ['a missing account', `https://music.example.com/pair#code=${CODE}`],
    ['a repeated key', `https://music.example.com/pair#user=alice&user=bob&code=${CODE}`],
    ['a hidden character in the account', `https://music.example.com/pair#user=ali%E2%80%AEce&code=${CODE}`],
    ['broken escaping', `https://music.example.com/pair#user=%E0%A4%A&code=${CODE}`],
    ['another page', `https://music.example.com/login#user=alice&code=${CODE}`],
    ['a hidden character in the server path', `immerle://pair?server=https%3A%2F%2Fmusic.example.com%2F%E2%80%AEmoc&user=alice&code=${CODE}`],
    ['an app link to another host',`immerle://pair?server=javascript%3Aalert(1)&user=alice&code=${CODE}`],
    ['an over-long input', `https://music.example.com/pair#user=alice&code=${CODE}&x=${'a'.repeat(3000)}`],
    ['plain text', 'hello'],
  ])('rejects %s', (_label, input) => {
    expect(parsePairingUrl(input)).toBeNull();
  });

  it('detects loopback addresses', () => {
    expect(isLoopbackUrl('http://localhost:4533')).toBe(true);
    expect(isLoopbackUrl('http://127.0.0.1')).toBe(true);
    expect(isLoopbackUrl('http://[::1]:4533')).toBe(true);
    expect(isLoopbackUrl('http://immerle.localhost')).toBe(true);
    expect(isLoopbackUrl('http://192.168.1.20:4533')).toBe(false);
    expect(isLoopbackUrl('https://music.example.com')).toBe(false);
  });

  it('flags plain http only outside the local network', () => {
    expect(isInsecureRemote('http://music.example.com')).toBe(true);
    expect(isInsecureRemote('http://203.0.113.5:4533')).toBe(true);
    expect(isInsecureRemote('https://music.example.com')).toBe(false);
    expect(isInsecureRemote('http://192.168.1.20:4533')).toBe(false);
    expect(isInsecureRemote('http://10.0.0.2')).toBe(false);
    expect(isInsecureRemote('http://nas.local')).toBe(false);
    expect(isInsecureRemote('http://nas:4533')).toBe(false);
    expect(isInsecureRemote('http://[fd12::1]:4533')).toBe(false);
  });
});
