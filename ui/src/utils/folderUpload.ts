/** Helpers for uploading whole folders (e.g. an iTunes "Music" folder) from the web. */

/** Same extensions the server accepts (internal/services/scanner/metadata.go). */
const AUDIO_EXT = /\.(mp3|flac|ogg|oga|opus|m4a|m4b|aac|wav|wma|aiff?|ape|wv)$/i;

/** A file to upload and its path relative to the dropped/picked folder. */
export interface UploadItem {
  file: File;
  path: string;
}

/** Splits picked/dropped files into uploadable audio and a count of skipped junk. */
export function splitAudio(items: UploadItem[]): { audio: UploadItem[]; skipped: number } {
  const audio = items.filter((i) => AUDIO_EXT.test(i.file.name));
  return { audio, skipped: items.length - audio.length };
}

/** Files from an `<input type=file>` (with or without `webkitdirectory`). */
export function fromFileList(list: FileList | null | undefined): UploadItem[] {
  return Array.from(list ?? []).map((file) => ({ file, path: file.webkitRelativePath || file.name }));
}

/** Minimal shape of the File and Directory Entries API we rely on. */
export interface Entry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (ok: (f: File) => void, err: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (ok: (e: Entry[]) => void, err: (e: unknown) => void) => void };
}

/**
 * Recursively collects the files under dropped entries. Directory readers hand
 * out entries in batches (100 in Chromium), so read until an empty batch.
 * Unreadable entries are skipped rather than failing the whole drop.
 */
export async function walkEntries(entries: Entry[]): Promise<UploadItem[]> {
  const out: UploadItem[] = [];
  const visit = async (entry: Entry): Promise<void> => {
    if (entry.isFile && entry.file) {
      const file = await new Promise<File | null>((ok) => entry.file!(ok, () => ok(null)));
      if (file) out.push({ file, path: entry.fullPath.replace(/^\/+/, '') || file.name });
    } else if (entry.isDirectory && entry.createReader) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise<Entry[]>((ok) => reader.readEntries(ok, () => ok([])));
        if (!batch.length) break;
        for (const child of batch) await visit(child);
      }
    }
  };
  for (const e of entries) await visit(e);
  return out;
}

/** Runs `worker` over `items` with at most `limit` in flight; stops picking new ones once aborted. */
export async function runPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>, signal?: AbortSignal) {
  let next = 0;
  const lane = async () => {
    while (next < items.length && !signal?.aborted) await worker(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}
