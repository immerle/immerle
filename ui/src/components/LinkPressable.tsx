import { GestureResponderEvent, Platform, Pressable, PressableProps, Text, TextProps } from 'react-native';
import { router } from 'expo-router';

/** On web, a click meant for the browser: open in a new tab or window, or download. */
function isBrowserClick(e: GestureResponderEvent): boolean {
  const m = e as unknown as { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean };
  return Platform.OS === 'web' && !!(m.metaKey || m.ctrlKey || m.shiftKey);
}

function follow(e: GestureResponderEvent, href: string, onPress?: () => void) {
  if (isBrowserClick(e)) return;
  if (Platform.OS === 'web') e.preventDefault();
  if (onPress) onPress();
  else router.push(href as never);
}

// react-native-web renders any element given an `href` as a real <a>.
const link = (href: string) => (Platform.OS === 'web' ? ({ href } as object) : null);

/**
 * A Pressable that goes to another screen. On web it is a real link: middle
 * click, "open in new tab" and "copy link" work. `onPress` replaces the plain
 * `router.push(href)`.
 */
export function LinkPressable({ href, onPress, ...props }: Omit<PressableProps, 'onPress'> & { href: string; onPress?: () => void }) {
  return <Pressable accessibilityRole="link" {...props} {...link(href)} onPress={(e) => follow(e, href, onPress)} />;
}

/** Same thing for a piece of text, such as an artist's name in a track row. */
export function TextLink({ href, className = '', ...props }: Omit<TextProps, 'onPress'> & { href?: string }) {
  if (!href) return <Text className={className} {...props} />;
  return (
    <Text
      accessibilityRole="link"
      suppressHighlighting
      className={`web:hover:underline ${className}`}
      {...props}
      {...link(href)}
      onPress={(e) => follow(e, href)}
    />
  );
}
