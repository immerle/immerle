import { ReactNode } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { heading } from '../utils/heading';
import { Ionicon } from './Ionicon';
import { useUI } from '../stores/ui';
import { useColors } from '../theme/colors';
import { WIDE_BREAKPOINT } from '../theme/layout';
import { useT } from '../i18n/store';
import { text } from '../theme/text';

/**
 * Shared chrome for admin sub-pages: a centered, max-width scroll container with
 * a page header on top and padded content below — keeping every
 * admin screen visually aligned with the Administration home.
 */
/** Shared max content width for every admin screen (home + sub-pages). */
export const ADMIN_MAX_WIDTH = 880;

export function AdminScroll({ header, children }: { header?: ReactNode; children: ReactNode }) {
  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      {/* The header bleeds full-width; the body is capped + centered. */}
      {/* Keep focused fields above the iOS keyboard, and let a tap on Save
          land while it is open instead of only dismissing it. */}
      <ScrollView
        contentContainerStyle={{ paddingBottom: 32 }}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
      >
        {header}
        <View style={{ maxWidth: ADMIN_MAX_WIDTH, width: '100%', alignSelf: 'center', paddingHorizontal: 16, paddingTop: 12, gap: 14 }}>
          {children}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

/**
 * Page header for settings and admin screens: a title, an optional subtitle and
 * actions. A back button shows on mobile; on desktop the global top bar already
 * handles it.
 */
export function AdminHeader({
  title,
  subtitle,
  trailing,
  showBack = true,
}: {
  title: string;
  subtitle?: string;
  trailing?: ReactNode;
  showBack?: boolean;
}) {
  const t = useT();
  const colors = useColors();
  const openDrawer = useUI((s) => s.openDrawer);
  const { width } = useWindowDimensions();
  const wide = width >= WIDE_BREAKPOINT;
  return (
    <View>
      <View
        style={{ maxWidth: ADMIN_MAX_WIDTH, width: '100%', alignSelf: 'center' }}
        className="flex-row items-center gap-3 px-4 pb-3 pt-5"
      >
        {showBack && !wide ? (
          <>
            {/* Mobile: a hamburger opens the admin sidebar drawer (the desktop
                page-nav), mirroring the persistent sidebar on wide screens. */}
            <Pressable accessibilityRole="button"
              onPress={openDrawer}
              accessibilityLabel={t('home.admin.title')}
              className="h-9 w-9 items-center justify-center rounded-full bg-surface-alt web:hover:brightness-hover active:opacity-70"
            >
              <Ionicon name="menu" size={20} color={colors.foreground} />
            </Pressable>
            <Pressable accessibilityRole="button"
              onPress={() => router.back()}
              accessibilityLabel={t('components.admin.back')}
              className="h-9 w-9 items-center justify-center rounded-full bg-surface-alt web:hover:brightness-hover active:opacity-70"
            >
              <Ionicon name="chevron-back" size={20} color={colors.foreground} />
            </Pressable>
          </>
        ) : null}
        <View className="flex-1">
          <Text {...heading(1)} className={text.page}>{title}</Text>
          {subtitle ? (
            <Text className="text-sm text-muted" numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {trailing}
      </View>
    </View>
  );
}

/** Icon in front of a settings group. Neutral: color is kept for the music areas and for states. */
export function IconTile({ icon, color }: { icon: string; color?: string }) {
  const colors = useColors();
  return (
    <View className="h-9 w-9 items-center justify-center rounded-md bg-surface-alt" style={color ? { backgroundColor: color + '22' } : undefined}>
      <Ionicon name={icon} size={18} color={color ?? colors.foreground} />
    </View>
  );
}

export function CardTitle({
  icon,
  color,
  title,
  trailing,
}: {
  icon: string;
  /** Only to show a state (running, up to date) or the color being picked. */
  color?: string;
  title: string;
  trailing?: ReactNode;
}) {
  return (
    <View className="flex-row items-center gap-2.5">
      <IconTile icon={icon} color={color} />
      <Text className={`flex-1 ${text.card}`}>{title}</Text>
      {trailing}
    </View>
  );
}
