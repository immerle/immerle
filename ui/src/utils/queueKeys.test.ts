import { queueKeys } from './queueKeys';

describe('queueKeys', () => {
  it('keeps the key of a track that moves', () => {
    expect(queueKeys(['a', 'b', 'c'])[2]).toBe(queueKeys(['c', 'a', 'b'])[0]);
  });

  it('tells apart a track queued twice', () => {
    const keys = queueKeys(['a', 'b', 'a']);
    expect(new Set(keys).size).toBe(3);
  });
});
