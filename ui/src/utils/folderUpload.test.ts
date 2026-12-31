import { Entry, runPool, splitAudio, walkEntries } from './folderUpload';

const file = (name: string) => ({ name }) as File;

function fileEntry(fullPath: string): Entry {
  const name = fullPath.split('/').pop()!;
  return { isFile: true, isDirectory: false, name, fullPath, file: (ok) => ok(file(name)) };
}

function dirEntry(fullPath: string, children: Entry[], batch = 2): Entry {
  return {
    isFile: false,
    isDirectory: true,
    name: fullPath.split('/').pop()!,
    fullPath,
    createReader: () => {
      let i = 0;
      return { readEntries: (ok) => ok(children.slice(i, (i += batch))) };
    },
  };
}

describe('splitAudio', () => {
  it('keeps the formats the server accepts and counts the rest', () => {
    const names = ['a.mp3', 'b.FLAC', 'c.m4a', 'd.aif', 'iTunes Library.itl', 'Folder.jpg', '.DS_Store', 'e.m4p', 'f.alac'];
    const { audio, skipped } = splitAudio(names.map((n) => ({ file: file(n), path: n })));
    expect(audio.map((i) => i.path)).toEqual(['a.mp3', 'b.FLAC', 'c.m4a', 'd.aif']);
    expect(skipped).toBe(5);
  });
});

describe('walkEntries', () => {
  it('walks nested folders across reader batches and keeps relative paths', async () => {
    const tree = dirEntry('/Music', [
      dirEntry('/Music/Artist', [
        dirEntry('/Music/Artist/Album', [fileEntry('/Music/Artist/Album/01.mp3'), fileEntry('/Music/Artist/Album/02.mp3'), fileEntry('/Music/Artist/Album/cover.jpg')]),
      ]),
      fileEntry('/Music/.DS_Store'),
      fileEntry('/Music/loose.flac'),
    ]);
    const items = await walkEntries([tree, fileEntry('/single.ogg')]);
    expect(items.map((i) => i.path)).toEqual([
      'Music/Artist/Album/01.mp3',
      'Music/Artist/Album/02.mp3',
      'Music/Artist/Album/cover.jpg',
      'Music/.DS_Store',
      'Music/loose.flac',
      'single.ogg',
    ]);
  });
});

describe('runPool', () => {
  it('caps concurrency and processes every item', async () => {
    let inFlight = 0;
    let peak = 0;
    const done: number[] = [];
    await runPool([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      done.push(n);
    });
    expect(peak).toBe(3);
    expect(done.sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('stops starting new work once aborted', async () => {
    const ctrl = new AbortController();
    const seen: number[] = [];
    await runPool([1, 2, 3, 4], 1, async (n) => {
      seen.push(n);
      if (n === 2) ctrl.abort();
    }, ctrl.signal);
    expect(seen).toEqual([1, 2]);
  });
});
