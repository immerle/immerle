import { View } from 'react-native';
import { QueueList } from '../src/components/QueueList';

/** The play queue as its own screen, on phones. Wide screens open `QueuePanel` instead. */
export default function Queue() {
  return (
    <View className="flex-1 bg-background pt-3">
      <QueueList />
    </View>
  );
}
