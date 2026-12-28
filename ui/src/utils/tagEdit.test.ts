import type { AdminTrack } from '../api/immerle/types';
import { buildEdit, readOnlyCounts, sharedValues } from './tagEdit';

const track = (over: Partial<AdminTrack>): AdminTrack => ({
  id: 'x', title: 'T', artist: 'A', album: 'Al', albumArtist: 'A', genre: 'Rock', year: 2001, track: 1, discNo: 1, tagsWritable: true, ...over,
});

describe('sharedValues', () => {
  it('keeps the values every track has and nulls the ones that differ', () => {
    const v = sharedValues([track({ title: 'One', track: 1 }), track({ title: 'Two', track: 2, genre: 'Pop' })]);
    expect(v.artist).toBe('A');
    expect(v.album).toBe('Al');
    expect(v.year).toBe('2001');
    expect(v.title).toBeNull();
    expect(v.trackNo).toBeNull();
    expect(v.genre).toBeNull();
  });

  it('treats a missing value and an empty one alike', () => {
    expect(sharedValues([track({ genre: undefined, year: 0 }), track({ genre: '', year: undefined })])).toMatchObject({ genre: '', year: '' });
  });
});

describe('buildEdit', () => {
  const values = { title: 'T', artist: ' New ', album: 'Al', albumArtist: '', genre: 'Pop', year: '', trackNo: '3', discNo: '2' };

  it('sends only the changed fields', () => {
    expect(buildEdit(values, ['artist', 'discNo'])).toEqual({ artist: 'New', discNo: 2 });
    expect(buildEdit(values, [])).toEqual({});
  });

  it('clears a number or a text the user emptied', () => {
    expect(buildEdit(values, ['year', 'albumArtist'])).toEqual({ year: 0, albumArtist: '' });
  });
});

describe('readOnlyCounts', () => {
  it('counts the tracks whose file keeps its tags, per reason', () => {
    expect(
      readOnlyCounts([track({}), track({ tagsWritable: false, tagsReadOnlyReason: 'read_only' }), track({ tagsWritable: false }), track({ tagsWritable: false, tagsReadOnlyReason: 'remote' })]),
    ).toEqual([['read_only', 2], ['remote', 1]]);
  });
});
