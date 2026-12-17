import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { BellRing, ChevronRight, Sun, Volume2, WifiOff } from 'lucide-react-native';
import { Colors } from '../../constants/theme';
import { useWebAlertStore } from '../../store/useWebAlertStore';
import {
  playStaffTone, staffAudioStatus, testStaffAudio, vibrateWeb, watchStaffAudio,
} from '../../utils/staffAudio';

function useScreenLock(attempt: number) {
  const [state, setState] = useState<'off' | 'on' | 'failed'>('off');
  useEffect(() => {
    if (!attempt) {
      setState('off');
      return;
    }
    let disposed = false;
    let held: WakeLockSentinel | undefined;
    let pending = false;
    const refresh = async () => {
      if (disposed || document.hidden || pending || (held && !held.released)) return;
      pending = true;
      try {
        const lock = await navigator.wakeLock.request('screen');
        if (disposed || document.hidden) {
          void lock.release().catch(() => {});
          return;
        }
        held = lock;
        setState('on');
        lock.addEventListener('release', () => {
          if (!disposed && held === lock) {
            held = undefined;
            setState(document.hidden ? 'off' : 'failed');
          }
        }, { once: true });
      } catch {
        if (!disposed) setState('failed');
      } finally {
        pending = false;
      }
    };
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', refresh);
      void held?.release().catch(() => {});
    };
  }, [attempt]);
  return state;
}

function SoundButton({ incoming = false }: { incoming?: boolean }) {
  const status = useSyncExternalStore(watchStaffAudio, staffAudioStatus);
  // A touchend can unlock Safari before the matching click. Keep the target mounted.
  const [needed, setNeeded] = useState(status !== 'ready');
  useEffect(() => { if (status === 'locked') setNeeded(true); }, [status]);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState('');
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(''), 4500);
    return () => clearTimeout(timer);
  }, [result]);
  if (incoming && !needed && status === 'ready') return null;
  if (status === 'unsupported') {
    return <Text style={styles.warn} accessibilityRole="alert">Trình duyệt không hỗ trợ chuông.</Text>;
  }
  const test = async () => {
    setTesting(true);
    const vibration = vibrateWeb(120);
    const played = await testStaffAudio();
    setTesting(false);
    setResult(played ? (vibration ? 'Đã thử chuông và rung' : 'Đã thử chuông · Không có rung')
      : 'Chưa phát được tiếng. Chạm để thử lại.');
  };
  return (
    <TouchableOpacity onPress={() => void test()} accessibilityRole="button"
      disabled={testing} style={styles.button}>
      <Volume2 size={16} color={Colors.primaryDark} />
      <Text style={styles.label} accessibilityLiveRegion="polite">
        {testing ? 'Đang thử…' : result || (status === 'ready' ? 'Thử chuông' : 'Bật và thử chuông')}
      </Text>
    </TouchableOpacity>
  );
}

export function IncomingSoundControl() {
  return <SoundButton incoming />;
}

export function StaffWebSignals({ inbox, duty, openInbox }: {
  inbox: boolean; duty: boolean; openInbox: () => void;
}) {
  const status = useSyncExternalStore(watchStaffAudio, staffAudioStatus);
  const [showUnlock, setShowUnlock] = useState(status === 'locked');
  useEffect(() => {
    if (status === 'locked') {
      setShowUnlock(true);
      return;
    }
    const timer = setTimeout(() => setShowUnlock(false), 5500);
    return () => clearTimeout(timer);
  }, [status]);
  const [online, setOnline] = useState(navigator.onLine !== false);
  const [lockAttempt, setLockAttempt] = useState(0);
  const lock = useScreenLock(duty ? lockAttempt : 0);
  const { notice, alertsUnavailable, sessionsUnavailable } = useWebAlertStore();
  const alertIssue = !online ? 'Mất mạng. Chưa thể nhận thông báo.'
    : duty && alertsUnavailable ? 'Chưa cập nhật được cảnh báo SOS.'
    : duty && sessionsUnavailable ? 'Chưa kiểm tra được cuộc gọi SOS.' : '';
  const urgent = notice?.kind === 'emergency';

  useEffect(() => {
    if (!duty) setLockAttempt(0);
  }, [duty]);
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
            {urgent ? 'Cảnh báo khẩn cấp' : notice.kind === 'delivery' ? 'Có đơn giao mới' : 'Có cảnh báo mới'}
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
      {(inbox || (showUnlock && !notice)) && (
        <View style={styles.panel}>
          <View style={styles.row}>
            <SoundButton />
            {inbox && duty && !!navigator.wakeLock?.request && (
              <TouchableOpacity accessibilityRole="switch" accessibilityState={{ checked: lock === 'on' }}
                onPress={() => setLockAttempt(value => lock === 'on' ? 0 : value + 1)}
                style={[styles.button, lock === 'on' && styles.selected]}>
                <Sun size={16} color={Colors.primaryDark} />
                <Text style={styles.label}>{lock === 'on' ? 'Đang giữ sáng' : 'Giữ sáng'}</Text>
              </TouchableOpacity>
            )}
          </View>
          {inbox && (
            <Text style={styles.hint}>
              {typeof navigator.vibrate !== 'function' ? 'Trình duyệt không hỗ trợ rung. ' : ''}
              Mở trang và giữ màn hình sáng để nhận {duty ? 'SOS' : 'thông báo'}.
            </Text>
          )}
          {inbox && lock === 'failed' && (
            <Text style={styles.warn}>Không giữ sáng được. Kiểm tra chế độ tiết kiệm pin.</Text>
          )}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  panel: { paddingHorizontal: 12, paddingBottom: 4, backgroundColor: Colors.surfaceMuted },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    minHeight: 44, paddingHorizontal: 10, borderRadius: 12, flexShrink: 1 },
  selected: { backgroundColor: Colors.primaryLight },
  label: { fontSize: 13, fontWeight: '700', color: Colors.primaryDark, textAlign: 'center', flexShrink: 1 },
  hint: { fontSize: 12, color: Colors.textSecondary, textAlign: 'center', lineHeight: 16, paddingBottom: 3 },
  issue: { backgroundColor: Colors.dangerSurface, alignItems: 'center', justifyContent: 'center',
    flexDirection: 'row', gap: 8, padding: 8 },
  warn: { fontSize: 13, fontWeight: '600', color: Colors.danger, textAlign: 'center', flexShrink: 1 },
  banner: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, minHeight: 48, gap: 8 },
  bannerText: { flex: 1, color: '#fff', fontSize: 15, fontWeight: '700' },
  link: { color: '#fff', fontSize: 13, fontWeight: '600' },
});
