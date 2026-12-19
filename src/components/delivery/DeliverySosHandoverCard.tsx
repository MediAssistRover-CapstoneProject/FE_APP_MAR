import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { CheckCircle2, Clock, PackageCheck, RefreshCw, ShieldCheck } from 'lucide-react-native';
import { deliveryApi, type DeliverySosHandover } from '../../api/modules/delivery.api';
import { dispatchApi } from '../../api/modules/dispatch.api';
import type { JobResponse } from '../../api/types';
import {
  canConfirmSosOpen,
  describeSosHandoverError,
  handoverConfirmation,
  handoverLabels,
  milestoneLabels,
  openHandoverStep,
  sosResponseKey,
} from '../../screens/main/deliverySosHandover';

type Snapshot = { view: DeliverySosHandover; job: JobResponse | null };

const hints: Record<string, string> = {
  AUTH_SOS: 'Kiểm tra robot đã dừng đúng tại phòng SOS rồi bấm xác nhận mở khóa ngăn hàng trên ứng dụng (không dùng QR).',
  UNLOCK_SOS: 'Chờ robot mở khóa Servo ngăn hàng...',
  PAYLOAD_SOS: 'Đối chiếu danh sách và lấy đủ hàng trước khi xác nhận.',
  CLOSE_SOS: 'Đóng nắp ngăn hàng và rút tay khỏi cơ cấu khóa.',
  LOCK_SOS: 'Chờ robot khóa Servo ngăn hàng...',
  VERIFY_SOS: 'Kiểm tra trực tiếp nắp ngăn hàng đã khóa chắc.',
};

function formatMilestoneTime(iso?: string | null): string {
  if (!iso) return '';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  try {
    return new Date(ms).toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      day: '2-digit',
      month: '2-digit',
    });
  } catch {
    return '';
  }
}

export function DeliverySosHandoverCard({
  jobId,
  responderAccountId,
  onRecovered,
}: {
  jobId: string;
  responderAccountId?: string;
  onRecovered?: () => void;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [acceptedOpenStepId, setAcceptedOpenStepId] = useState('');
  const [acceptedStepId, setAcceptedStepId] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const generation = useRef(0);
  const pollPending = useRef(false);
  const acting = useRef(false);
  const paused = useRef(false);
  const recoveredNotifiedRef = useRef(false);
  const onRecoveredRef = useRef(onRecovered);

  useEffect(() => {
    onRecoveredRef.current = onRecovered;
  }, [onRecovered]);

  const load = useCallback(async (): Promise<Snapshot> => {
    const view = await deliveryApi.getSosHandover(jobId);
    if (view.jobId !== jobId) throw new Error('Trạng thái bàn giao không khớp với đơn đang mở.');
    const needsJobDetail =
      Boolean(responderAccountId?.trim()) &&
      view.status === 'AWAITING_SOS_HANDOVER' &&
      ['PAYLOAD_SOS', 'CLOSE_SOS', 'VERIFY_SOS'].includes(view.currentStepCode || '') &&
      openHandoverStep(view, Date.now());
    const job = needsJobDetail ? await dispatchApi.getJobDetail(jobId).catch(() => null) : null;
    return { view, job };
  }, [jobId, responderAccountId]);

  const refresh = useCallback(async () => {
    if (pollPending.current || acting.current) return;
    const request = ++generation.current;
    pollPending.current = true;
    try {
      const next = await load();
      if (request !== generation.current) return;
      setSnapshot(next);
      setNow(Date.now());
      setError('');
      const st = next.view.status;
      paused.current = ['RECOVERED_AT_SOS', 'MANUALLY_RECOVERED', 'CANCELLED'].includes(st);
      if ((st === 'RECOVERED_AT_SOS' || st === 'MANUALLY_RECOVERED') && !recoveredNotifiedRef.current) {
        recoveredNotifiedRef.current = true;
        onRecoveredRef.current?.();
      }
    } catch (err) {
      if (request !== generation.current) return;
      setSnapshot(null);
      setError(describeSosHandoverError(err));
      paused.current = [403, 404].includes((err as { status?: number })?.status || 0);
    } finally {
      if (request === generation.current) pollPending.current = false;
    }
  }, [load]);

  useEffect(() => {
    recoveredNotifiedRef.current = false;
    paused.current = false;
    void refresh();
    const poll = setInterval(() => {
      if (!paused.current) void refresh();
    }, 4000);
    return () => {
      generation.current++;
      pollPending.current = false;
      clearInterval(poll);
    };
  }, [refresh]);

  const view = snapshot?.view;
  useEffect(() => {
    if (!view?.currentStepExpiresAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [view?.currentStepExpiresAt]);

  useEffect(() => {
    setActionError('');
  }, [view?.currentJobStepId, view?.status]);

  const canOpen = canConfirmSosOpen(view, responderAccountId);
  const confirm = view ? handoverConfirmation(view, snapshot.job, now, responderAccountId) : null;
  const openAcceptedForCurrentStep = Boolean(view?.currentJobStepId && acceptedOpenStepId === view.currentJobStepId);
  const stepAcceptedForCurrentStep = Boolean(view?.currentJobStepId && acceptedStepId === view.currentJobStepId);

  const act = async () => {
    if (acting.current || !responderAccountId?.trim() || !view?.currentJobStepId || (!canOpen && !confirm)) return;
    const request = ++generation.current;
    acting.current = true;
    pollPending.current = false;
    setBusy(true);
    setActionError('');
    try {
      const next = await load();
      if (request !== generation.current) return;
      setSnapshot(next);
      const id = next.view.currentJobStepId;
      if (!id || id !== view.currentJobStepId || next.view.currentStepCode !== view.currentStepCode) {
        throw new Error('DELIVERY_SOS_STEP_CHANGED');
      }
      if (canOpen) {
        if (!canConfirmSosOpen(next.view, responderAccountId)) {
          throw new Error('DELIVERY_SOS_HANDOVER_NOT_ACTIVE');
        }
        await deliveryApi.confirmSosHandoverOpen(jobId, id);
        if (request === generation.current) setAcceptedOpenStepId(id);
      } else if (confirm) {
        const action = handoverConfirmation(next.view, next.job, Date.now(), responderAccountId);
        if (!action || JSON.stringify(action.payload) !== JSON.stringify(confirm.payload)) {
          throw new Error('Danh sách hàng đã thay đổi. Vui lòng đối chiếu lại.');
        }
        await deliveryApi.respondJobStep(id, action.payload, sosResponseKey(id, responderAccountId, action.payload));
        if (request === generation.current) setAcceptedStepId(id);
      }
    } catch (err) {
      if (request === generation.current) {
        setActionError(describeSosHandoverError(err));
      }
    } finally {
      if (request === generation.current) {
        acting.current = false;
        setBusy(false);
        void refresh();
      }
    }
  };

  const expiresMs = view?.currentStepExpiresAt ? Date.parse(view.currentStepExpiresAt) : NaN;
  const seconds = Number.isFinite(expiresMs) ? Math.max(0, Math.ceil((expiresMs - now) / 1000)) : null;
  const isAuthStep = view?.status === 'AWAITING_SOS_HANDOVER' && view.currentStepCode === 'AUTH_SOS';
  const isRecovered = view?.status === 'RECOVERED_AT_SOS';
  const isManualRecovered = view?.status === 'MANUALLY_RECOVERED';
  const buttonLabel = !responderAccountId?.trim()
    ? null
    : canOpen
    ? openAcceptedForCurrentStep
      ? null
      : 'Xác nhận mở thùng nhận hàng'
    : !stepAcceptedForCurrentStep
    ? confirm?.label || null
    : null;

  const history = Array.isArray(view?.history) ? view!.history : [];

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={[styles.iconWrap, isRecovered || isManualRecovered ? styles.iconWrapSuccess : undefined]}>
          {isRecovered || isManualRecovered ? (
            <CheckCircle2 size={20} color="#0F766E" />
          ) : isAuthStep ? (
            <ShieldCheck size={20} color="#116B76" />
          ) : (
            <PackageCheck size={20} color="#116B76" />
          )}
        </View>
        <View style={styles.flex}>
          <Text accessibilityRole="header" style={styles.title}>
            {view ? handoverLabels[view.status] : 'Thu hồi hàng tại SOS'}
          </Text>
          {!!view?.endpointName && <Text style={styles.endpoint}>Điểm thu hồi · {view.endpointName}</Text>}
        </View>
      </View>

      {!view && !error && <ActivityIndicator color="#116B76" />}

      {view?.status === 'AWAITING_SOS_HANDOVER' && (
        <Text style={styles.text}>{hints[view.currentStepCode || ''] || 'Đang chờ bước bàn giao tiếp theo.'}</Text>
      )}

      {isRecovered && (
        <View style={styles.recoveredBox}>
          <Text style={styles.recoveredTitle}>Hoàn tất thu hồi tại SOS (RECOVERED_AT_SOS)</Text>
          <Text style={styles.recoveredText}>
            Nhân viên trực SOS đã kiểm nhận và khóa lại thùng hàng an toàn. Robot sẽ tự động tiếp tục lịch tuần tra nếu đủ điều kiện an toàn.
          </Text>
        </View>
      )}

      {isManualRecovered && (
        <View style={styles.recoveredBox}>
          <Text style={styles.recoveredTitle}>Đã đối soát và thu hồi thủ công</Text>
          <Text style={styles.recoveredText}>
            Hàng đã được lấy khỏi ngăn và đối soát xong bởi quản trị viên / nhân viên trực.
          </Text>
        </View>
      )}

      {isAuthStep && !canOpen && !openAcceptedForCurrentStep && (
        <View style={styles.waitBox}>
          <Clock size={16} color="#92400E" />
          <Text style={styles.waitText}>
            Đang chờ nhân viên trực phòng SOS đã check-in xác nhận mở ngăn trên ứng dụng.
          </Text>
        </View>
      )}

      {view?.status === 'AWAITING_SOS_HANDOVER' && seconds !== null && (
        <Text style={styles.timerText}>
          {seconds > 0
            ? `Cửa sổ bước hiện tại còn ${seconds} giây`
            : isAuthStep
            ? 'Hệ thống tự động duy trì thời gian chờ mở ngăn tại phòng SOS khi thùng còn niêm phong.'
            : 'Bước đã hết hạn. Đang chờ máy chủ cập nhật.'}
        </Text>
      )}

      {isAuthStep && openAcceptedForCurrentStep && (
        <View style={styles.acceptedBox}>
          <ActivityIndicator size="small" color="#116B76" />
          <Text style={styles.acceptedText}>
            Đã gửi lệnh mở ngăn (HTTP 202) — Đang chờ Robot mở khóa Servo...
          </Text>
        </View>
      )}

      {confirm?.payload.responseType === 'PAYLOAD_CONFIRMED' && (
        <View style={styles.itemList}>
          <Text style={styles.itemListTitle}>Danh sách hàng cần thu hồi</Text>
          {confirm.payload.data.items.map((item: any, i: number) => (
            <Text key={i} style={styles.itemRow}>
              • {item.item_name || item.itemName || item.item_code || item.itemCode} · {item.quantity} {item.unit || ''}
            </Text>
          ))}
        </View>
      )}

      {!!buttonLabel && (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          style={[styles.button, busy && styles.buttonBusy]}
          onPress={() => { void act(); }}
        >
          {busy ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <Text style={styles.buttonText}>{buttonLabel}</Text>
          )}
        </Pressable>
      )}

      {!!acceptedStepId && view?.currentJobStepId === acceptedStepId && (
        <Text style={styles.text}>Đã gửi xác nhận. Đang chờ bước tiếp theo...</Text>
      )}

      {!!(error || actionError) && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error || actionError}
        </Text>
      )}

      {history.length > 0 && (
        <View style={styles.historyBox}>
          <Text style={styles.historyTitle}>Lịch sử bàn giao & thu hồi</Text>
          {history.map((m, idx) => {
            const label = milestoneLabels[m.kind] || m.kind;
            const time = formatMilestoneTime(m.at);
            const meta = [m.actor, m.location].filter(Boolean).join(' · ');
            return (
              <View key={`${m.kind}-${m.at}-${idx}`} style={[styles.historyRow, idx > 0 && styles.historyDivider]}>
                <View style={styles.historyDot} />
                <View style={styles.flex}>
                  <Text style={styles.historyLabel}>{label}</Text>
                  {(time || meta) && (
                    <Text style={styles.historyMeta}>{[time, meta].filter(Boolean).join(' · ')}</Text>
                  )}
                  {!!m.reason && <Text style={styles.historyReason}>Lý do: {m.reason}</Text>}
                </View>
              </View>
            );
          })}
        </View>
      )}

      {!!error && (
        <Pressable accessibilityRole="button" style={styles.reloadRow} onPress={() => { void refresh(); }}>
          <RefreshCw size={14} color="#0866A0" />
          <Text style={styles.link}>Tải lại</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 18,
    gap: 12,
    backgroundColor: '#F0F8F8',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#CBE6E8',
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#DDF2F3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrapSuccess: { backgroundColor: '#CCFBF1' },
  flex: { flex: 1, minWidth: 0 },
  title: { fontSize: 17, fontWeight: '700', color: '#15394A' },
  endpoint: { fontSize: 13, color: '#3E6070', marginTop: 2 },
  text: { fontSize: 14, lineHeight: 20, color: '#315061' },
  timerText: { fontSize: 13, lineHeight: 19, color: '#0F4C5C', fontWeight: '600' },
  waitBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: 10,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  waitText: { flex: 1, fontSize: 13, lineHeight: 18, color: '#92400E' },
  acceptedBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 10,
    backgroundColor: '#E0F2FE',
    borderWidth: 1,
    borderColor: '#BAE6FD',
  },
  acceptedText: { flex: 1, fontSize: 13, lineHeight: 19, color: '#075985', fontWeight: '600' },
  recoveredBox: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#CCFBF1',
    borderWidth: 1,
    borderColor: '#99F6E4',
    gap: 4,
  },
  recoveredTitle: { fontSize: 14, fontWeight: '700', color: '#0F766E' },
  recoveredText: { fontSize: 13, lineHeight: 19, color: '#115E59' },
  itemList: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 12,
    gap: 4,
    borderWidth: 1,
    borderColor: '#D6ECEE',
  },
  itemListTitle: { fontSize: 13, fontWeight: '700', color: '#15394A', marginBottom: 2 },
  itemRow: { fontSize: 14, lineHeight: 20, color: '#315061' },
  button: {
    backgroundColor: '#116B76',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 46,
    padding: 13,
  },
  buttonBusy: { opacity: 0.7 },
  buttonText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
  error: { color: '#9F2626', fontSize: 13, lineHeight: 19, fontWeight: '600' },
  historyBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 12,
    gap: 8,
    borderWidth: 1,
    borderColor: '#D6ECEE',
  },
  historyTitle: { fontSize: 13, fontWeight: '700', color: '#15394A' },
  historyRow: { flexDirection: 'row', gap: 8, paddingTop: 6 },
  historyDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#E2E8F0' },
  historyDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#116B76', marginTop: 6 },
  historyLabel: { fontSize: 13, fontWeight: '600', color: '#1E293B' },
  historyMeta: { fontSize: 12, color: '#64748B', marginTop: 1 },
  historyReason: { fontSize: 12, color: '#9F2626', marginTop: 2, fontWeight: '500' },
  reloadRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6 },
  link: { fontWeight: '700', color: '#0866A0' },
});
