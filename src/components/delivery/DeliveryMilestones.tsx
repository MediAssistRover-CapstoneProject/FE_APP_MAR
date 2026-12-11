import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Check, Circle, X } from 'lucide-react-native';
import type { DeliveryAuthenticationMethod, JobResponse } from '../../api/types';
import { Colors } from '../../constants/theme';
import { getDeliveryStepLabel } from '../../screens/main/deliveryHandoff';

const milestones: Record<string, string> = {
  AUTH_SENDER: 'Xác thực người gửi',
  PAYLOAD_SENDER: 'Đặt hàng vào ngăn',
  MOVE_RECEIVER: 'Vận chuyển đến điểm giao',
  AUTH_RECEIVER: 'Xác thực người nhận',
  PAYLOAD_RECEIVER: 'Lấy hàng và xác nhận',
};

const sosLabels: Record<string, string> = {
  PREPARE_SOS: 'Chuẩn bị thu hồi tại SOS', MOVE_SOS: 'Di chuyển tới điểm SOS',
  AUTH_SOS: 'Xác thực nhân viên SOS', UNLOCK_SOS: 'Mở ngăn hàng tại SOS',
  PAYLOAD_SOS: 'Nhận lại hàng tại SOS', CLOSE_SOS: 'Đóng ngăn hàng tại SOS',
  LOCK_SOS: 'Khóa ngăn hàng tại SOS', VERIFY_SOS: 'Kiểm tra ngăn hàng tại SOS',
};

const descriptions: Record<string, string> = {
  SUCCEEDED: 'Hoàn tất', COMPLETED: 'Hoàn tất', RUNNING: 'Đang thực hiện', IN_PROGRESS: 'Đang thực hiện',
  PENDING: 'Chưa thực hiện', READY: 'Sẵn sàng', INTERRUPTED: 'Đã gián đoạn', FAILED: 'Gặp lỗi',
  CANCELLED: 'Đã hủy', SKIPPED: 'Bỏ qua', SUSPENDED: 'Tạm dừng', TIMEOUT: 'Quá thời gian', EXPIRED: 'Đã hết hạn',
};

export function DeliveryMilestones({ job, method, robotName, destination }: {
  job: JobResponse; method: DeliveryAuthenticationMethod; robotName?: string; destination?: string;
}) {
  const entries = (job.steps || []).flatMap(step => {
    const code = step.stepCodeSnapshot || '';
    const running = step.status === 'RUNNING' || step.status === 'IN_PROGRESS';
    const failed = ['FAILED', 'INTERRUPTED', 'CANCELLED', 'TIMEOUT', 'EXPIRED'].includes(step.status);
    if (!milestones[code] && !running && !failed && !step.errorCode && step.jobStepId !== job.selectedJobStepId) return [];
    const title = milestones[code] || sosLabels[code] || getDeliveryStepLabel(code, method, step.stepTypeSnapshot).replace(/^\d+\.\s*/, '');
    return [{ step, title, running, failed }];
  }).sort((a, b) =>
    (a.step.executionSequenceNo ?? Number.MAX_SAFE_INTEGER) - (b.step.executionSequenceNo ?? Number.MAX_SAFE_INTEGER)
  );
  if (!entries.length) return null;

  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.heading}>Tiến trình giao hàng</Text>
      {entries.map(({ title, step, running, failed }, index) => {
        const completed = step.status === 'SUCCEEDED' || step.status === 'COMPLETED';
        const description = running && step.stepCodeSnapshot === 'MOVE_RECEIVER' && destination
          ? `${robotName || 'Robot'} đang đến ${destination}`
          : descriptions[step.status] ?? step.status;
        const simpleStatus = completed || step.status === 'PENDING';
        return (
          <View key={step.jobStepId} style={styles.row} accessible
            accessibilityLabel={`${title}, ${description}`}>
            <View style={styles.rail}>
              <View style={[styles.marker, completed && styles.complete, running && styles.running, failed && styles.failed]}>
                {failed
                  ? <X size={12} color={Colors.danger} />
                  : completed
                  ? <Check size={12} color={Colors.textInverse} strokeWidth={3} />
                  : running && <Circle size={7} fill={Colors.textInverse} strokeWidth={0} />}
              </View>
              {index < entries.length - 1 && <View style={styles.line} />}
            </View>
            <View style={styles.copy}>
              <Text style={[styles.title, running && styles.currentTitle]}>{title}</Text>
              {!simpleStatus && <Text style={styles.status}>{description}</Text>}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { paddingVertical: 8, borderBottomWidth: 1, borderColor: Colors.border },
  heading: { color: Colors.textPrimary, fontSize: 18, fontWeight: '700', marginBottom: 16 },
  row: { flexDirection: 'row', gap: 12 },
  rail: { width: 20, alignItems: 'center' },
  marker: { width: 17, height: 17, marginTop: 1, borderRadius: 9, borderWidth: 1.5, borderColor: '#91A5AE', alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.surface },
  complete: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  running: { backgroundColor: Colors.actionSurface, borderColor: Colors.actionSurface },
  failed: { backgroundColor: Colors.dangerSurface, borderColor: Colors.danger },
  line: { flex: 1, width: 1, backgroundColor: Colors.border },
  copy: { flex: 1, paddingBottom: 15, gap: 2 },
  title: { color: Colors.textPrimary, fontSize: 15, lineHeight: 20 },
  currentTitle: { color: Colors.primaryDark, fontWeight: '700' },
  status: { color: Colors.textSecondary, fontSize: 13, lineHeight: 18 },
});
