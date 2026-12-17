import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { Alert as NativeAlert, AlertButton, AlertOptions } from 'react-native';
import { create } from 'zustand';
import { Colors } from '../../constants/theme';
import { playStaffTone, vibrateWeb } from '../../utils/staffAudio';

type AlertRequest = {
  id: number;
  title: string;
  message?: string;
  buttons: AlertButton[];
  options?: AlertOptions;
};

let nextId = 0;
const useAlerts = create<{ queue: AlertRequest[] }>(() => ({ queue: [] }));

export const Alert: Pick<typeof NativeAlert, 'alert'> = {
  alert(title, message, buttons, options) {
    const request: AlertRequest = {
      id: nextId++,
      title: title ?? '',
      message: message ?? undefined,
      buttons: buttons?.length ? buttons : [{ text: 'OK' }],
      options,
    };
    useAlerts.setState(({ queue }) => ({ queue: [...queue, request] }));
  },
};

export function AppAlertHost() {
  const alert = useAlerts((state) => state.queue[0]);
  React.useEffect(() => {
    // Skip confirmations, success messages and informational dialogs.
    if (alert && /^(lỗi|không thể|không có quyền|chưa kết nối|chưa xác nhận từ chối|thất bại|mất kết nối|hết thời gian|phiên đã hết)/i.test(alert.title.trim())) {
      playStaffTone('error');
      vibrateWeb([60, 60, 60]);
    }
  }, [alert]);
  if (!alert) return null;

  const close = (callback?: () => void) => {
    const { queue } = useAlerts.getState();
    if (queue[0] !== alert) return;
    useAlerts.setState({ queue: queue.slice(1) });
    callback?.();
  };

  const dismiss = () => {
    if (alert.options?.cancelable) {
      close(alert.options.onDismiss);
    } else {
      const cancel = alert.buttons.find((button) => button.style === 'cancel');
      if (cancel) close(() => cancel.onPress?.());
    }
  };

  const stacked = alert.buttons.length > 2;

  return (
    <Modal
      key={alert.id}
      transparent
      onRequestClose={dismiss}
      aria-labelledby="app-alert-title"
      aria-describedby={alert.message ? 'app-alert-message' : undefined}
    >
      <View style={styles.backdrop}>
        {alert.options?.cancelable && (
          <Pressable style={StyleSheet.absoluteFill} focusable={false} onPress={dismiss} />
        )}
        <View style={styles.card}>
          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
            <Text nativeID="app-alert-title" style={styles.title}>{alert.title}</Text>
            {!!alert.message && <Text nativeID="app-alert-message" style={styles.message}>{alert.message}</Text>}
          </ScrollView>
          <View style={!stacked && styles.buttonRow}>
            {alert.buttons.map((button, index) => (
              <Pressable
                key={index}
                accessibilityRole="button"
                onPress={() => close(() => button.onPress?.())}
                style={({ pressed }) => [
                  styles.button,
                  !stacked && styles.buttonInRow,
                  !stacked && index > 0 && styles.buttonDivider,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Text style={[
                  styles.buttonText,
                  button.style === 'cancel' && styles.cancelText,
                  button.style === 'destructive' && styles.destructiveText,
                ]}>
                  {button.text || 'OK'}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(16, 39, 53, 0.38)', padding: 24 },
  card: {
    width: '100%',
    maxWidth: 320,
    maxHeight: '100%',
    flexShrink: 1,
    overflow: 'hidden',
    borderRadius: 15,
    backgroundColor: Colors.surface,
  },
  body: { flexGrow: 0, flexShrink: 1 },
  bodyContent: { paddingTop: 20, paddingBottom: 20, paddingHorizontal: 20, gap: 6 },
  title: { color: Colors.textPrimary, fontSize: 18, fontWeight: '700', textAlign: 'center' },
  message: { color: Colors.textPrimary, fontSize: 15, lineHeight: 21, textAlign: 'center' },
  buttonRow: { flexDirection: 'row' },
  button: { minHeight: 48, justifyContent: 'center', alignItems: 'center', padding: 10, borderTopWidth: 1, borderColor: Colors.border },
  buttonInRow: { flex: 1 },
  buttonDivider: { borderLeftWidth: 1 },
  buttonText: { color: Colors.primary, fontSize: 16, textAlign: 'center' },
  cancelText: { fontWeight: '600' },
  destructiveText: { color: Colors.danger },
  buttonPressed: { backgroundColor: Colors.surfaceMuted },
});
