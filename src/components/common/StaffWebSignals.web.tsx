import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { BellRing, ChevronRight, WifiOff } from 'lucide-react-native';
import { Colors } from '../../constants/theme';
import { useWebAlertStore } from '../../store/useWebAlertStore';
import { playStaffTone } from '../../utils/staffAudio';

function useSilentScreenWakeLock(active: boolean) {
  useEffect(() => {
    if (
      !active ||
      typeof navigator === 'undefined' ||
      typeof document === 'undefined' ||
      typeof navigator.wakeLock?.request !== 'function'
    ) {
      return;
    }
    let disposed = false;
    let held: WakeLockSentinel | undefined;
    let pending = false;

    const acquire = async () => {
      if (disposed || document.hidden || pending || (held && !held.released)) return;
      pending = true;
      try {
        const lock = await navigator.wakeLock.request('screen');
        if (disposed || document.hidden) {
          void lock.release().catch(() => {});
          return;
        }
        held = lock;
        lock.addEventListener(
          'release',
          () => {
            if (held === lock) held = undefined;
          },
          { once: true }
        );
      } catch {
        // Silent: retry automatically on next foreground visibility or user gesture
      } finally {
        pending = false;
      }
    };

    const onVisibility = () => {
      if (!document.hidden) void acquire();
    };
    const onGesture = () => {
      if (!held || held.released) void acquire();
    };

    void acquire();
    document.addEventListener('visibilitychange', onVisibility);
    if (typeof window !== 'undefined') {
      window.addEventListener('touchend', onGesture, { passive: true });
      window.addEventListener('click', onGesture, { passive: true });
    }
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (typeof window !== 'undefined') {
        window.removeEventListener('touchend', onGesture);
        window.removeEventListener('click', onGesture);
      }
      const current = held;
      held = undefined;
      void current?.release().catch(() => {});
    };
  }, [active]);
}

export function StaffWebSignals({ duty, openInbox }: {
  duty: boolean; openInbox: () => void;
}) {
  useSilentScreenWakeLock(duty);
  const [online, setOnline] = useState(navigator.onLine !== false);
  const { notice, alertsUnavailable, sessionsUnavailable } = useWebAlertStore();
  const alertIssue = !online ? 'Mất mạng. Chưa thể nhận thông báo.'
    : duty && alertsUnavailable ? 'Chưa cập nhật được cảnh báo SOS.'
    : duty && sessionsUnavailable ? 'Chưa kiểm tra được cuộc gọi SOS.' : '';
  const urgent = notice?.kind === 'emergency';

  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  useEffect(() => {
    if (alertIssue) playStaffTone('error');
  }, [alertIssue]);
  useEffect(() => {
    if (!notice || urgent) return;
    const timer = setTimeout(() => {
      if (useWebAlertStore.getState().notice === notice) useWebAlertStore.setState({ notice: null });
    }, 9000);
    return () => clearTimeout(timer);
  }, [notice, urgent]);

  const open = () => {
    notice?.open?.();
    useWebAlertStore.setState({ notice: null });
    openInbox();
  };
  return (
    <>
      {notice && (
        <TouchableOpacity accessibilityRole="button" onPress={open}
          style={[styles.banner, { backgroundColor: urgent ? Colors.danger : Colors.primary }]}>
          <BellRing size={18} color="#fff" />
          <Text style={styles.bannerText} accessibilityRole="alert">
            {notice.key?.startsWith('zone:') ? 'Có người vào vùng cấm' :
              urgent ? 'Cảnh báo khẩn cấp' : notice.kind === 'delivery' ? 'Có đơn giao mới' : 'Có cảnh báo mới'}
          </Text>
          <Text style={styles.link}>Xem ngay</Text>
          <ChevronRight size={16} color="#fff" />
        </TouchableOpacity>
      )}
      {!!alertIssue && (
        <View style={styles.issue} accessibilityRole="alert">
          <WifiOff size={16} color={Colors.danger} />
          <Text style={styles.warn}>{alertIssue}</Text>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  issue: { backgroundColor: Colors.dangerSurface, alignItems: 'center', justifyContent: 'center',
    flexDirection: 'row', gap: 8, padding: 8 },
  warn: { fontSize: 13, fontWeight: '600', color: Colors.danger, textAlign: 'center', flexShrink: 1 },
  banner: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, minHeight: 48, gap: 8 },
  bannerText: { flex: 1, color: '#fff', fontSize: 15, fontWeight: '700' },
  link: { color: '#fff', fontSize: 13, fontWeight: '600' },
});
