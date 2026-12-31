import { useEffect, useRef, useState } from 'react';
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

/** From this width on, the text and the buttons fit on one row. */
const ROW_MIN_WIDTH = 900;

export function UploadDropzone({ onFiles, busy }: { onFiles: (files: UploadItem[], skipped: number) => void; busy?: boolean }) {
  const t = useT();
  const colors = useColors();
  const ref = useRef<View>(null);
  // The zone's own width, not the window's: the sidebar and the queue panel take their share.
  const [wide, setWide] = useState(false);
  const [over, setOver] = useState(false);

  useEffect(() => {
    // On react-native-web a View's ref is the underlying DOM node.
    const node = ref.current as unknown as HTMLElement | null;
    if (!node) return;
    const prevent = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const onDragOver = (e: DragEvent) => {
      prevent(e);
      if (!busy) setOver(true);
    };
    const onDragLeave = (e: DragEvent) => {
      // Also fired when moving onto a child: only a real exit counts.
      if (!node.contains(e.relatedTarget as Node | null)) setOver(false);
    };
    const onDrop = async (e: DragEvent) => {
      prevent(e);
      setOver(false);
      if (busy) return;
      // Entries must be taken synchronously: the DataTransfer is emptied once the handler yields.
      const entries = Array.from(e.dataTransfer?.items ?? [])
        .map((i) => i.webkitGetAsEntry?.() as Entry | null)
        .filter((x): x is Entry => !!x);
      const items = entries.length ? await walkEntries(entries) : fromFileList(e.dataTransfer?.files);
      const { audio, skipped } = splitAudio(items);
      if (audio.length) onFiles(audio, skipped);
    };
    node.addEventListener('dragover', onDragOver);
    node.addEventListener('dragleave', onDragLeave);
    node.addEventListener('drop', onDrop);
    return () => {
      node.removeEventListener('dragover', onDragOver);
      node.removeEventListener('dragleave', onDragLeave);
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
    <View
      ref={ref}
      onLayout={(e) => setWide(e.nativeEvent.layout.width >= ROW_MIN_WIDTH)}
      className={`items-center rounded-xl border-2 border-dashed ${over ? 'border-primary bg-primary/10' : 'border-muted/40 bg-surface'} ${
        wide ? 'flex-row gap-4 p-5' : 'gap-2 px-4 py-8'
      }`}
    >
      <Ionicon name={busy ? 'hourglass-outline' : 'cloud-upload-outline'} size={32} color={over ? colors.primary : colors.muted} />
      <View className={wide ? 'min-w-0 flex-1 gap-1' : 'gap-2'}>
        <Text className={`text-sm font-medium text-foreground ${wide ? '' : 'text-center'}`}>{busy ? t('media.local.uploading') : t('media.local.dropHere')}</Text>
        <Text className={`text-xs text-muted ${wide ? '' : 'text-center'}`}>{t('media.local.dropHint')}</Text>
      </View>
      <View className={`flex-row flex-wrap gap-2 ${wide ? 'justify-end' : 'justify-center pt-1'}`}>
        <Button size="sm" variant="secondary" icon="musical-notes-outline" title={t('media.local.chooseFiles')} disabled={busy} onPress={() => pick(false)} />
        {canPickFolder() ? (
          <Button size="sm" variant="secondary" icon="folder-open-outline" title={t('media.local.chooseFolder')} disabled={busy} onPress={() => pick(true)} />
        ) : null}
      </View>
    </View>
  );
}
