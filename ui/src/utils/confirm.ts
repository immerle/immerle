import { Alert, Platform } from 'react-native';
import { i18n } from '../i18n';
import { ConfirmRequest, useConfirm } from '../stores/confirm';

/** Asks before a destructive action: in-app dialog on web, system alert on native. */
export function confirm(request: ConfirmRequest) {
  if (Platform.OS === 'web') {
    useConfirm.getState().ask(request);
    return;
  }
  Alert.alert(request.title, request.message, [
    { text: i18n.t('components.confirm.cancel'), style: 'cancel' },
    { text: request.confirmLabel, style: 'destructive', onPress: request.onConfirm },
  ]);
}
