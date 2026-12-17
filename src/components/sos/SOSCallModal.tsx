import React, { useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Modal,
  Animated,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { Phone, PhoneOff, MapPin, Siren } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors } from '../../constants/theme';
import { alertApi } from '../../api/modules/alert.api';
import { IncomingSoundControl } from '../common/StaffWebSignals';
import {
  SOS_CALL_RING_INTERVAL_MS,
  stopSosAlertSignal,
  triggerSosAlertSignal,
} from '../../screens/main/sosAlertSignal';

interface SOSCallModalProps {
  visible: boolean;
  alertId?: string;
  robotName?: string;
  location?: string;
  timestamp?: string;
  onAccept: () => void;
  onDecline: () => void;
  onDismiss?: () => void;
}

export const SOSCallModal: React.FC<SOSCallModalProps> = ({
  visible,
  alertId,
  robotName = 'Robot chưa xác định',
  location = 'Khu chờ',
  timestamp,
  onAccept,
  onDecline,
  onDismiss,
}) => {
  const [isAccepting, setIsAccepting] = React.useState(false);
  const actionStarted = useRef(false);
  const ringTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const startAction = () => {
    if (!visible || actionStarted.current) return false;
    actionStarted.current = true;
    if (ringTimer.current !== null) clearInterval(ringTimer.current);
    ringTimer.current = null;
    return true;
  };
  // Pulse animation cho vòng chuông SOS
  const pulseAnim1 = useRef(new Animated.Value(1)).current;
  const pulseAnim2 = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (visible) {
      const loop1 = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim1, { toValue: 1.35, duration: 900, useNativeDriver: true }),
          Animated.timing(pulseAnim1, { toValue: 1, duration: 900, useNativeDriver: true }),
        ])
      );
      const loop2 = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim2, { toValue: 1.6, duration: 1200, useNativeDriver: true }),
          Animated.timing(pulseAnim2, { toValue: 1, duration: 1200, useNativeDriver: true }),
        ])
      );
      loop1.start();
      loop2.start();

      return () => {
        loop1.stop();
        loop2.stop();
      };
    }
  }, [visible]);

  useEffect(() => {
    if (!visible) {
      actionStarted.current = false;
      return;
    }
    if (actionStarted.current) return;
    void triggerSosAlertSignal('emergency');
    ringTimer.current = setInterval(() => {
      if (!actionStarted.current) void triggerSosAlertSignal('emergency');
    }, SOS_CALL_RING_INTERVAL_MS);
    return () => {
      if (ringTimer.current !== null) clearInterval(ringTimer.current);
      ringTimer.current = null;
      stopSosAlertSignal();
    };
  }, [visible]);

  return (
    <Modal visible={visible} animationType="fade" transparent={false} onRequestClose={() => {
      if (!startAction()) return;
      stopSosAlertSignal();
      (onDismiss ?? onDecline)();
    }}>
      <SafeAreaView style={styles.container}>
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.body}>
        {/* Vòng tròn hiệu ứng sóng âm SOS */}
        <View style={styles.pulseArea}>
          <Animated.View
            style={[
              styles.pulseCircleOuter,
              { transform: [{ scale: pulseAnim2 }] },
            ]}
          />
          <Animated.View
            style={[
              styles.pulseCircleMid,
              { transform: [{ scale: pulseAnim1 }] },
            ]}
          />
          <View style={styles.pulseCircleCenter}>
            <Siren size={40} color={Colors.danger} strokeWidth={1.8} />
          </View>
        </View>

        {/* Thông tin cuộc gọi */}
        <View style={styles.titleBox}>
          <Text style={styles.callTitle}>Cuộc gọi khẩn cấp</Text>
          <Text style={styles.callSubtitle}>Bệnh nhân bấm nút SOS</Text>
          <Text style={styles.robotIdText}>{robotName} · {timestamp || 'Vừa xong'}</Text>
        </View>

        <IncomingSoundControl />
        {/* Thẻ vị trí */}
        <View style={styles.locationCard}>
          <View style={styles.locationHeaderRow}>
            <MapPin size={17} color={Colors.danger} />
            <Text style={styles.locationHeaderText}>Vị trí đã ghi nhận</Text>
          </View>
          <View style={styles.locationBody}>
            <View style={styles.locationInfo}>
              <Text style={styles.locationZone}>{location}</Text>
            </View>
          </View>
        </View>

        </ScrollView>
        <View style={styles.actionRow}>
            <TouchableOpacity
              accessibilityRole="button"
              style={styles.declineBtn}
              onPress={() => {
                if (!startAction()) return;
                stopSosAlertSignal();
                onDecline();
              }}
              activeOpacity={0.8}
              disabled={isAccepting}
            >
              <PhoneOff size={19} color={Colors.danger} />
              <Text style={styles.declineText}>Từ chối</Text>
            </TouchableOpacity>

            <TouchableOpacity
              accessibilityRole="button"
              style={styles.acceptBtn}
              onPress={async () => {
                if (!startAction()) return;
                stopSosAlertSignal();
                if (alertId) {
                  setIsAccepting(true);
                  try {
                    await alertApi.acknowledgeAlert(alertId);
                  } catch (err) {
                    console.warn('Unable to acknowledge SOS alert.');
                  } finally {
                    setIsAccepting(false);
                  }
                }
                onAccept();
              }}
              activeOpacity={0.8}
              disabled={isAccepting}
            >
              {isAccepting ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Phone size={19} color="#FFFFFF" />
              )}
              <Text style={styles.acceptText}>{isAccepting ? 'Đang kết nối…' : 'Nghe máy'}</Text>
            </TouchableOpacity>
        </View>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFF2F4' },
  body: { alignItems: 'center', paddingHorizontal: 20, paddingTop: 48, paddingBottom: 22, gap: 20 },
  pulseArea: { width: 144, height: 144, alignItems: 'center', justifyContent: 'center' },
  pulseCircleOuter: { position: 'absolute', width: 100, height: 100, borderRadius: 50, backgroundColor: '#FCE5EB' },
  pulseCircleMid: { position: 'absolute', width: 90, height: 90, borderRadius: 45, backgroundColor: '#F9D5DF' },
  pulseCircleCenter: { width: 76, height: 76, borderRadius: 38, backgroundColor: '#F9D5DF', alignItems: 'center', justifyContent: 'center' },
  titleBox: { alignItems: 'center', gap: 5 },
  callTitle: { fontSize: 27, letterSpacing: -0.6, fontWeight: '700', color: Colors.textPrimary, textAlign: 'center' },
  callSubtitle: { fontSize: 15, color: Colors.textSecondary, textAlign: 'center' },
  robotIdText: { fontSize: 13, color: Colors.textSecondary, textAlign: 'center' },
  locationCard: { width: '100%', padding: 14, borderWidth: 1, borderColor: '#EBCFD7', borderRadius: 14, backgroundColor: Colors.surface },
  locationHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 6 },
  locationHeaderText: { color: Colors.textSecondary, fontSize: 12 },
  locationBody: { paddingLeft: 24 },
  locationInfo: { flex: 1 },
  locationZone: { color: Colors.textPrimary, fontSize: 16, fontWeight: '700' },
  actionRow: { flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 12, gap: 8, borderTopColor: '#F1D9DF', borderTopWidth: 1 },
  declineBtn: {
    flex: 1, flexDirection: 'row', minHeight: 48, alignItems: 'center', justifyContent: 'center', gap: 7,
    borderRadius: 10, backgroundColor: Colors.surface, borderWidth: 1, borderColor: '#EBCFD7',
  },
  declineText: { color: Colors.danger, fontWeight: '700', fontSize: 14 },
  acceptBtn: {
    flex: 1, flexDirection: 'row', minHeight: 48, alignItems: 'center', justifyContent: 'center', gap: 7,
    borderRadius: 10, backgroundColor: Colors.primary,
  },
  acceptText: { color: Colors.surface, fontWeight: '700', fontSize: 14 },
});
