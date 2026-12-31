import { TextProps } from 'react-native';

/** Marks a Text as a heading for screen readers; on web it renders as h1, h2... */
export function heading(level: 1 | 2 | 3): TextProps {
  return { role: 'heading', 'aria-level': level } as TextProps;
}
