import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { AlertCircle, Clock, ShieldAlert } from 'lucide-react-native';
import { MobileBottomSheet } from '../common/MobileBottomSheet';
import { deliveryApi } from '../../api/modules/delivery.api';
import { useAuthStore } from '../../store/useAuthStore';
import {
  describeReceiverDeclineError,
  validateReceiverDeclineReason,
} from '../../screens/main/deliverySosHandover';
import { BorderRadius, Colors, Spacing } from '../../constants/theme';

const PRESET_DECLINE_REASONS = [
  'Sai khoa / phòng nhận',
  'Sai vật phẩm giao nhận',
  'Chưa thể tiếp nhận lúc này',
  'Bao bì hoặc niêm phong cần kiểm tra lại',
] as const;

export interface DeliveryReceiverDeclineSheetProps {
  visible: boolean;
  jobId: string;
  authJobStepId: string;
  expectedReceiverAccountId: string;
  itemName?: string;
  destination?: string;
  expiresAt?: string | null;
  onClose: () => void;
  onDeclined: () => void;
}

export const DeliveryReceiverDeclineSheet: React.FC<DeliveryReceiverDeclineSheetProps> = ({
  visible,
  jobId,
  authJobStepId,
  expectedReceiverAccountId,
  itemName,
  destination,
  expiresAt,
  onClose,
  onDeclined,
}) => {
  const currentAccountId = useAuthStore((s) => s.user?.accountId);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!visible) return;
    setReason('');
    setError('');
    setIsSubmitting(false);
    setNowMs(Date.now());
  }, [visible, jobId, authJobStepId]);

  useEffect(() => {
    if (!visible || !expiresAt) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [visible, expiresAt]);

  const remainingSeconds = useMemo(() => {
    if (!expiresAt) return null;
    const targetMs = Date.parse(expiresAt);
    if (!Number.isFinite(targetMs)) return null;
    return Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
  }, [expiresAt, nowMs]);

  const trimmedLength = reason.trim().length;
  const isExpired = remainingSeconds === 0;
  const summaryCaption = [itemName, destination].filter(Boolean).join(' · ');

  const handleConfirmDecline = async () => {
    if (inFlightRef.current || isSubmitting) return;
    setError('');

    const actorId = String(currentAccountId || '').trim().toLowerCase();
    const expectedId = String(expectedReceiverAccountId || '').trim().toLowerCase();
    if (!actorId || !expectedId || actorId !== expectedId) {
      setError('Chỉ nhân viên nhận hàng được chỉ định mới có quyền từ chối đơn này.');
      return;
    }

    const validated = validateReceiverDeclineReason(reason);
    if (!validated.valid) {
      setError(validated.error);
      return;
    }

    inFlightRef.current = true;
    setIsSubmitting(true);
    try {
      const latestHandover = await deliveryApi.getSosHandover(jobId);
      if (!mountedRef.current) return;

      if (
        latestHandover.status === 'RETURNING_TO_SOS' ||
        latestHandover.status === 'AWAITING_SOS_HANDOVER' ||
        latestHandover.status === 'WAITING_FOR_LOCALIZATION'
      ) {
        onDeclined();
        return;
      }

      if (
        latestHandover.jobStatus !== 'RUNNING' ||
        latestHandover.currentStepCode !== 'AUTH_RECEIVER' ||
        latestHandover.currentJobStepId !== authJobStepId ||
        latestHandover.canDecline === false
      ) {
        setError(
          latestHandover.canDecline === false
            ? 'Đơn này không còn trong thời hạn cho phép từ chối nhận hàng.'
            : 'Bước xác thực người nhận đã kết thúc hoặc thay đổi.',
        );
        return;
      }

      await deliveryApi.declineDelivery(jobId, authJobStepId, validated.reason);
      if (!mountedRef.current) return;
      onDeclined();
    } catch (err) {
      if (!mountedRef.current) return;
      setError(describeReceiverDeclineError(err));
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setIsSubmitting(false);
    }
  };

  return (
    <MobileBottomSheet
      visible={visible}
      onClose={onClose}
      dismissEnabled={!isSubmitting}
      title="Từ chối nhận hàng"
      subtitle="Robot sẽ giữ khóa ngăn hàng và tự mang về phòng SOS"
    >
      {({ onScroll }) => (
        <ScrollView
          onScroll={onScroll}
          scrollEventThrottle={16}
          keyboardShouldPersistTaps="handled"
          bounces={false}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.content}
        >
          {!!summaryCaption && (
            <View style={styles.summaryBox}>
              <Text style={styles.summaryLabel}>Đơn hàng</Text>
              <Text style={styles.summaryText} numberOfLines={2}>
                {summaryCaption}
              </Text>
            </View>
          )}

          {remainingSeconds !== null && (
            <View style={[styles.timerPill, isExpired && styles.timerPillExpired]}>
              <Clock size={14} color={isExpired ? '#B91C1C' : '#B45309'} />
              <Text style={[styles.timerText, isExpired && styles.timerTextExpired]}>
                {isExpired
                  ? 'Cửa sổ 30 giây đã hết hạn'
                  : `Còn ${remainingSeconds} giây để xác thực hoặc từ chối`}
              </Text>
            </View>
          )}

          <View style={styles.safetyNotice}>
            <ShieldAlert size={18} color="#B45309" />
            <Text style={styles.safetyNoticeText}>
              Robot giữ nguyên khóa chốt Servo và chuyển đơn sang nhánh thu hồi tại phòng SOS.
            </Text>
          </View>

          <Text style={styles.sectionLabel}>Chọn nhanh lý do</Text>
          <View style={styles.presetGrid}>
            {PRESET_DECLINE_REASONS.map((preset) => {
              const selected = reason.trim() === preset;
              return (
                <TouchableOpacity
                  key={preset}
                  style={[styles.presetChip, selected && styles.presetChipSelected]}
                  disabled={isSubmitting}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setReason(preset);
                    setError('');
                  }}
                  activeOpacity={0.78}
                >
                  <Text style={[styles.presetChipText, selected && styles.presetChipTextSelected]}>
                    {preset}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.inputHeaderRow}>
            <Text style={styles.sectionLabel}>Lý do chi tiết (1–500 ký tự)</Text>
            <Text style={styles.counterText}>{trimmedLength}/500</Text>
          </View>
          <TextInput
            style={styles.textInput}
            value={reason}
            onChangeText={(value) => {
              setReason(value);
              if (error) setError('');
            }}
            multiline
            maxLength={500}
            editable={!isSubmitting}
            accessibilityLabel="Lý do từ chối nhận hàng"
            placeholder="Nhập lý do từ chối để nhân viên SOS nắm thông tin..."
            placeholderTextColor={Colors.textMuted}
            textAlignVertical="top"
          />

          {!!error && (
            <View style={styles.errorBox}>
              <AlertCircle size={16} color="#B91C1C" />
              <Text accessibilityRole="alert" style={styles.errorText}>
                {error}
              </Text>
            </View>
          )}

          <View style={styles.actions}>
            <TouchableOpacity
              style={styles.cancelButton}
              disabled={isSubmitting}
              accessibilityRole="button"
              onPress={onClose}
              activeOpacity={0.8}
            >
              <Text style={styles.cancelButtonText}>Quay lại</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.confirmButton,
                (isSubmitting || isExpired) && styles.confirmButtonDisabled,
              ]}
              disabled={isSubmitting || isExpired}
              accessibilityRole="button"
              accessibilityState={{ disabled: isSubmitting || isExpired, busy: isSubmitting }}
              onPress={() => {
                void handleConfirmDecline();
              }}
              activeOpacity={0.85}
            >
              {isSubmitting ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.confirmButtonText}>Xác nhận từ chối · Chuyển về SOS</Text>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      )}
    </MobileBottomSheet>
  );
};

const styles = StyleSheet.create({
  content: {
    paddingBottom: Spacing.md,
    gap: 12,
  },
  summaryBox: {
    backgroundColor: Colors.surfaceMuted,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 2,
  },
  summaryLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  summaryText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  timerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  timerPillExpired: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
  },
  timerText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#B45309',
  },
  timerTextExpired: {
    color: '#B91C1C',
  },
  safetyNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: BorderRadius.md,
    padding: 12,
  },
  safetyNoticeText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
    color: '#92400E',
    fontWeight: '500',
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  presetGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  presetChip: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: '#FFFFFF',
  },
  presetChipSelected: {
    borderColor: '#DC2626',
    backgroundColor: '#FEF2F2',
  },
  presetChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  presetChipTextSelected: {
    color: '#B91C1C',
  },
  inputHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  counterText: {
    fontSize: 12,
    color: Colors.textMuted,
    fontVariant: ['tabular-nums'],
  },
  textInput: {
    minHeight: 88,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    lineHeight: 20,
    color: Colors.textPrimary,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: BorderRadius.md,
    padding: 10,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: '#B91C1C',
    fontWeight: '500',
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  cancelButton: {
    minHeight: 48,
    paddingHorizontal: 16,
    borderRadius: BorderRadius.md,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  confirmButton: {
    flex: 1,
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: BorderRadius.md,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmButtonDisabled: {
    opacity: 0.5,
  },
  confirmButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
    textAlign: 'center',
  },
});
