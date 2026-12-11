import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { CheckCheck, Ellipsis, RefreshCw } from 'lucide-react-native';
import { Colors } from '../../constants/theme';
import { MobileBottomSheet } from '../common/MobileBottomSheet';

type Props = {
  unreadCount: number;
  onMarkAllRead: () => void;
  onRefresh: () => void;
  refreshing: boolean;
};

export function NotificationHeaderMenu({ unreadCount, onMarkAllRead, onRefresh, refreshing }: Props) {
  const isFocused = useIsFocused();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!isFocused) setOpen(false);
  }, [isFocused]);

  return <>
    <TouchableOpacity style={styles.trigger} accessibilityRole="button" accessibilityLabel="Tùy chọn thông báo"
      accessibilityState={{ expanded: open }} onPress={() => setOpen(true)}>
      <Ellipsis size={22} color={Colors.textPrimary} />
    </TouchableOpacity>
    <MobileBottomSheet title="Tùy chọn thông báo" visible={open && isFocused} onClose={() => setOpen(false)}>
      <View>
        <TouchableOpacity style={styles.row} accessibilityRole="button" disabled={!unreadCount}
          accessibilityState={{ disabled: !unreadCount }} onPress={() => { setOpen(false); onMarkAllRead(); }}>
          <CheckCheck size={19} color={unreadCount ? Colors.primary : Colors.textMuted} />
          <Text style={[styles.label, !unreadCount && styles.disabled]}>Đánh dấu tất cả đã đọc</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.row} accessibilityRole="button" disabled={refreshing}
          accessibilityState={{ disabled: refreshing, busy: refreshing }} onPress={() => { setOpen(false); onRefresh(); }}>
          <RefreshCw size={18} color={refreshing ? Colors.textMuted : Colors.primary} />
          <Text style={[styles.label, refreshing && styles.disabled]}>Làm mới thông báo</Text>
        </TouchableOpacity>
      </View>
    </MobileBottomSheet>
  </>;
}

const styles = StyleSheet.create({
  trigger: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  row: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 8 },
  label: { color: Colors.textPrimary, fontSize: 16, fontWeight: '600', flexShrink: 1 },
  disabled: { color: Colors.textMuted, opacity: 0.65 },
});
