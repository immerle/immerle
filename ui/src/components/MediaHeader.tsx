import { ReactNode } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { heading } from '../utils/heading';
import { HeroBackdrop } from './HeroBackdrop';
import { WIDE_BREAKPOINT } from '../theme/layout';
import { text } from '../theme/text';

/**
 * Top of a playlist-like page. On desktop it matches the album page: cover on
 * the left, large title beside it, actions below. On mobile it stays centered.
 */
export function MediaHeader({
  cover,
  backdropUrl,
  tint,
  title,
  titleField,
  meta,
  badges,
  actions,
  fluid,
  children,
}: {
  cover: (size: number) => ReactNode;
  backdropUrl?: string;
  tint?: string;
  title: string;
  /** Shown in place of the title while it is being edited. */
  titleField?: ReactNode;
  meta: string;
  badges?: ReactNode;
  /** Buttons, the main one first. */
  actions?: ReactNode;
  /** Desktop: let the children span the page like the track list, instead of a readable text width. */
  fluid?: boolean;
  children?: ReactNode;
}) {
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;
  if (wide) {
    return (
      <View>
        <HeroBackdrop url={backdropUrl} tint={tint} height={300}>
          <View className="flex-row items-end gap-5 px-4 pb-5">
            <View className="rounded-md shadow-2xl">{cover(196)}</View>
            <View className="min-w-0 flex-1">
              {titleField ?? (
                <Text {...heading(1)} numberOfLines={2} className={text.heroWide}>
                  {title}
                </Text>
              )}
              <Text className="pt-3 text-sm text-white/90">{meta}</Text>
              {badges ? <View className="flex-row gap-2 pt-3">{badges}</View> : null}
            </View>
          </View>
        </HeroBackdrop>
        {actions ? <View className="flex-row items-center gap-5 px-4 py-4">{actions}</View> : null}
        {children ? <View className={`w-full px-4 pb-4 ${fluid ? '' : 'max-w-2xl'}`}>{children}</View> : null}
      </View>
    );
  }
  return (
    <View className="w-full items-center gap-3 px-4 pb-4 pt-2">
      {cover(180)}
      {titleField ? <View className="w-full">{titleField}</View> : <Text {...heading(1)} className="text-center text-2xl font-bold tracking-tight text-foreground">{title}</Text>}
      <Text className="text-center text-xs text-muted">{meta}</Text>
      {badges ? <View className="flex-row gap-2">{badges}</View> : null}
      {actions ? <View className="w-full flex-row-reverse items-center gap-5 pt-1">{actions}</View> : null}
      {children ? <View className="w-full">{children}</View> : null}
    </View>
  );
}
