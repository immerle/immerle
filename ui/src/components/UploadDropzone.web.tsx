import { useEffect, useRef } from 'react';
import { Text, View } from 'react-native';
import { Ionicon } from './Ionicon';
import { Button } from './ui';
import { useColors } from '../theme/colors';
import { useT } from '../i18n/store';
import { Entry, fromFileList, splitAudio, UploadItem, walkEntries } from '../utils/folderUpload';

/**
 * Web drag-and-drop zone for uploading audio files or whole folders (walked
 * recursively, e.g. an iTunes "Music" folder), plus buttons opening a file or a
 * folder picker. Non-audio files are left out client-side and counted (the
 * server validates again).
 */
// iOS Safari and some mobile browsers have no folder picker: only offer it where the input supports it.
const canPickFolder = () => typeof document !== 'undefined' && 'webkitdirectory' in document.createElement('input');

export function UploadDropzone({ onFiles, busy }: { onFiles: (files: UploadItem[], skipped: number) => void; busy?: boolean }) {
  const t = useT();
  const colors = useColors();
  const ref = useRef<View>(null);

  useEffect(() => {
    // On react-native-web a View's ref is the underlying DOM node.
    const node = ref.current as unknown as HTMLElement | null;
    if (!node) return;
    const prevent = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const onDrop = async (e: DragEvent) => {
      prevent(e);
      if (busy) return;
      // Entries must be taken synchronously: the DataTransfer is emptied once the handler yields.
      const entries = Array.from(e.dataTransfer?.items ?? [])
        .map((i) => i.webkitGetAsEntry?.() as Entry | null)
        .filter((x): x is Entry => !!x);
      const items = entries.length ? await walkEntries(entries) : fromFileList(e.dataTransfer?.files);
      const { audio, skipped } = splitAudio(items);
      if (audio.length) onFiles(audio, skipped);
    };
    node.addEventListener('dragover', prevent);
    node.addEventListener('drop', onDrop);
    return () => {
      node.removeEventListener('dragover', prevent);
      node.removeEventListener('drop', onDrop);
    };
  }, [onFiles, busy]);

  const pick = (folder: boolean) => {
    const input = document.createElement('input');
    input.type = 'file';
    if (folder) input.webkitdirectory = true;
    else {
      input.accept = 'audio/*';
      input.multiple = true;
    }
    input.onchange = () => {
      const { audio, skipped } = splitAudio(fromFileList(input.files));
      if (audio.length) onFiles(audio, skipped);
    };
    input.click();
  };

  return (
    <View ref={ref} className="items-center gap-2 rounded-xl border-2 border-dashed border-border bg-surface-alt px-4 py-8">
      <Ionicon name={busy ? 'hourglass-outline' : 'cloud-upload-outline'} size={32} color={colors.muted} />
      <Text className="text-center text-sm font-medium text-foreground">{busy ? t('media.local.uploading') : t('media.local.dropHere')}</Text>
      <Text className="text-center text-xs text-muted">{t('media.local.dropHint')}</Text>
      <View className="flex-row flex-wrap justify-center gap-2 pt-1">
        <Button size="sm" variant="secondary" icon="musical-notes-outline" title={t('media.local.chooseFiles')} disabled={busy} onPress={() => pick(false)} />
        {canPickFolder() ? (
          <Button size="sm" variant="secondary" icon="folder-open-outline" title={t('media.local.chooseFolder')} disabled={busy} onPress={() => pick(true)} />
        ) : null}
      </View>
    </View>
  );
}
