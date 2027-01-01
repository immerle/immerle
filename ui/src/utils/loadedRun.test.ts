import { loadedRun } from './loadedRun';

describe('loadedRun', () => {
  const items = ['a1', 'a2', undefined, undefined, 'q1', 'q2', 'q3', undefined];

  it('keeps the loaded rows around the played one, up to the holes', () => {
    expect(loadedRun(items, 5)).toEqual({ run: ['q1', 'q2', 'q3'], at: 1 });
    expect(loadedRun(items, 4)).toEqual({ run: ['q1', 'q2', 'q3'], at: 0 });
    expect(loadedRun(items, 1)).toEqual({ run: ['a1', 'a2'], at: 1 });
  });

  it('takes the whole list when it has no holes', () => {
    expect(loadedRun(['x', 'y', 'z'], 2)).toEqual({ run: ['x', 'y', 'z'], at: 2 });
  });
});
