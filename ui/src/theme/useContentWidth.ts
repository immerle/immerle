import { useWindowDimensions } from 'react-native';
import { useUI } from '../stores/ui';
import { QUEUE_DOCK_MIN_WIDTH, QUEUE_PANEL_WIDTH } from './layout';

/** Width of the window left to the page once the queue panel has taken its column. */
export function useContentWidth(): number {
  const { width } = useWindowDimensions();
  const queueOpen = useUI((s) => s.queueOpen);
  return queueOpen && width >= QUEUE_DOCK_MIN_WIDTH ? width - QUEUE_PANEL_WIDTH : width;
}
