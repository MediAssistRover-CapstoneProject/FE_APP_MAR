import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { CheckCircle2, Clock, Lock, PackageCheck, RefreshCw, ShieldCheck } from 'lucide-react-native';
import { deliveryApi, type DeliverySosHandover } from '../../api/modules/delivery.api';
import { dispatchApi } from '../../api/modules/dispatch.api';
import type { JobResponse } from '../../api/types';
import {
  canConfirmSosOpen,
  describeSosHandoverError,
  getSosHandoverStageIndex,
  handoverConfirmation,
  handoverLabels,
  isActiveSosHandoverView,
  isPreparingSosAuthStep,
  milestoneLabels,
  sosResponseKey,
} from '../../screens/main/deliverySosHandover';

type Snapshot = { view: DeliverySosHandover; job: JobResponse | null };

const STAGE_ITEMS = [
  { idx: 1, label: 'Mở thùng' },
  { idx: 2, label: 'Lấy hàng' },
  { idx: 3, label: 'Đóng thùng' },
  { idx: 4, label: 'Khóa xong' },
] as const;

const hints: Record<string, string> = {
  ARRIVAL_SOS: 'Robot vừa dừng tại phòng SOS. Bạn có thể bấm "Mở thùng lấy hàng" ngay bên dưới.',
  SPEAK_ARRIVAL_SOS: 'Robot vừa dừng tại phòng SOS và đang phát loa thông báo. Bạn có thể bấm "Mở thùng lấy hàng" ngay bên dưới.',
  AUTH_SOS: 'Kiểm tra robot đã dừng đúng tại phòng SOS rồi bấm "Mở thùng lấy hàng" để mở khóa chốt Servo.',
  UNLOCK_SOS: 'Đang mở khóa chốt Servo thùng hàng... Vui lòng chờ nắp mở rồi lấy hàng.',
  PAYLOAD_SOS: 'Lấy đủ hàng ra khỏi thùng rồi bấm nút "Đã lấy đủ hàng khỏi thùng" bên dưới.',
  CLOSE_SOS: 'Đóng kín nắp thùng hàng, rút tay khỏi chốt khóa rồi bấm nút đóng khóa bên dưới.',
  LOCK_SOS: 'Robot đang đóng chốt khóa Servo thùng hàng...',
  VERIFY_SOS: 'Kiểm tra nắp thùng đã đóng và khóa chắc chắn để hoàn tất thu hồi.',
};

/**
 * Chống lệch giờ thiết bị so với server: khi BE vẫn trả AWAITING_SOS_HANDOVER + RUNNING,
 * giữ effectiveNow < currentStepExpiresAt để không làm ẩn nhầm nút lấy/đóng thùng.
 */
function clockSafeNow(view: DeliverySosHandover, localNow: number): number {
  if (view.status !== 'AWAITING_SOS_HANDOVER' || view.jobStatus !== 'RUNNING') return localNow;
  const expiresMs = view.currentStepExpiresAt ? Date.parse(view.currentStepExpiresAt) : NaN;
  if (!Number.isFinite(expiresMs)) return localNow;
  return expiresMs <= localNow ? expiresMs - 1000 : localNow;
}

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
  const [waitingForSpeech, setWaitingForSpeech] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const mountedRef = useRef(true);
  const generation = useRef(0);
  const pollPending = useRef(false);
  const acting = useRef(false);
  const paused = useRef(false);
  const activePollRef = useRef(true);
  const recoveredNotifiedRef = useRef(false);
  const onRecoveredRef = useRef(onRecovered);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    onRecoveredRef.current = onRecovered;
  }, [onRecovered]);

  const load = useCallback(async (): Promise<Snapshot> => {
    const view = await deliveryApi.getSosHandover(jobId);
    if (view.jobId !== jobId) throw new Error('Trạng thái bàn giao không khớp với đơn đang mở.');
    const needsJobDetail =
      Boolean(responderAccountId?.trim()) &&
      view.status === 'AWAITING_SOS_HANDOVER' &&
      view.jobStatus === 'RUNNING' &&
      ['PAYLOAD_SOS', 'CLOSE_SOS', 'VERIFY_SOS'].includes(view.currentStepCode || '');
    const job = needsJobDetail ? await dispatchApi.getJobDetail(jobId).catch(() => null) : null;
    return { view, job };
  }, [jobId, responderAccountId]);

  const refresh = useCallback(async () => {
    if (pollPending.current || acting.current) return;
    const request = ++generation.current;
    pollPending.current = true;
    try {
      const next = await load();
      if (!mountedRef.current || request !== generation.current) return;
      setSnapshot(next);
      setNow(Date.now());
      setError('');
      const st = next.view.status;
      activePollRef.current = isActiveSosHandoverView(next.view);
      paused.current = ['RECOVERED_AT_SOS', 'MANUALLY_RECOVERED', 'CANCELLED'].includes(st);
      if ((st === 'RECOVERED_AT_SOS' || st === 'MANUALLY_RECOVERED') && !recoveredNotifiedRef.current) {
        recoveredNotifiedRef.current = true;
        onRecoveredRef.current?.();
      }
    } catch (err) {
      if (!mountedRef.current || request !== generation.current) return;
      setSnapshot(null);
      setError(describeSosHandoverError(err));
      paused.current = [403, 404].includes((err as { status?: number })?.status || 0);
      activePollRef.current = false;
    } finally {
      if (request === generation.current) pollPending.current = false;
    }
  }, [load]);

  useEffect(() => {
    recoveredNotifiedRef.current = false;
    paused.current = false;
    activePollRef.current = true;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    void refresh();
    const schedule = () => {
      const delay = activePollRef.current ? 1500 : 4000;
      timer = setTimeout(() => {
        if (cancelled) return;
        if (!paused.current) void refresh();
        schedule();
      }, delay);
    };
    schedule();
    return () => {
      cancelled = true;
      generation.current++;
      pollPending.current = false;
      clearTimeout(timer);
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

  const effectiveNow = view ? clockSafeNow(view, now) : now;
  const canOpenNow = canConfirmSosOpen(view, responderAccountId);
  const preparingAuth = isPreparingSosAuthStep(view, responderAccountId);
  const canOpenOrPrepare = canOpenNow || preparingAuth;
  const confirm = view ? handoverConfirmation(view, snapshot.job, effectiveNow, responderAccountId) : null;
  const openAcceptedForCurrentStep = Boolean(
    view?.currentJobStepId && acceptedOpenStepId === view.currentJobStepId
  );
  const stepAcceptedForCurrentStep = Boolean(
    view?.currentJobStepId && acceptedStepId === view.currentJobStepId
  );

  const act = async () => {
    if (acting.current || !responderAccountId?.trim() || !view?.currentJobStepId || (!canOpenOrPrepare && !confirm)) {
      return;
    }
    const request = ++generation.current;
    acting.current = true;
    pollPending.current = false;
    setBusy(true);
    setActionError('');
    setWaitingForSpeech(false);
    try {
      let next = await load();
      if (!mountedRef.current || request !== generation.current) return;
      setSnapshot(next);

      if (canOpenOrPrepare) {
        if (isPreparingSosAuthStep(next.view, responderAccountId)) {
          setWaitingForSpeech(true);
          for (let attempt = 0; attempt < 15; attempt += 1) {
            await new Promise(resolve => setTimeout(resolve, 1000));
            if (!mountedRef.current || request !== generation.current) return;
            next = await load();
            if (!mountedRef.current || request !== generation.current) return;
            setSnapshot(next);
            if (canConfirmSosOpen(next.view, responderAccountId)) break;
            if (!isPreparingSosAuthStep(next.view, responderAccountId)) break;
          }
          setWaitingForSpeech(false);
        }
        const openStepId = next.view.currentJobStepId;
        if (!openStepId || !canConfirmSosOpen(next.view, responderAccountId)) {
          throw new Error(
            next.view.currentStepCode === 'SPEAK_ARRIVAL_SOS' || next.view.currentStepCode === 'ARRIVAL_SOS'
              ? 'Robot đang phát loa thông báo đến phòng SOS. Vui lòng thử bấm lại sau vài giây.'
              : 'DELIVERY_SOS_HANDOVER_NOT_ACTIVE'
          );
        }
        await deliveryApi.confirmSosHandoverOpen(jobId, openStepId);
        if (mountedRef.current && request === generation.current) {
          setAcceptedOpenStepId(openStepId);
        }
      } else if (confirm) {
        const id = next.view.currentJobStepId;
        if (!id || id !== view.currentJobStepId || next.view.currentStepCode !== view.currentStepCode) {
          throw new Error('DELIVERY_SOS_STEP_CHANGED');
        }
        const action = handoverConfirmation(next.view, next.job, clockSafeNow(next.view, Date.now()), responderAccountId);
        if (!action || JSON.stringify(action.payload) !== JSON.stringify(confirm.payload)) {
          throw new Error('Danh sách hàng đã thay đổi. Vui lòng đối chiếu lại.');
        }
        await deliveryApi.respondJobStep(id, action.payload, sosResponseKey(id, responderAccountId, action.payload));
        if (mountedRef.current && request === generation.current) {
          setAcceptedStepId(id);
        }
      }
    } catch (err) {
      if (mountedRef.current && request === generation.current) {
        setWaitingForSpeech(false);
        setActionError(describeSosHandoverError(err));
      }
    } finally {
      if (mountedRef.current && request === generation.current) {
        acting.current = false;
        setWaitingForSpeech(false);
        setBusy(false);
        void refresh();
      }
    }
  };

  const expiresMs = view?.currentStepExpiresAt ? Date.parse(view.currentStepExpiresAt) : NaN;
  const seconds = Number.isFinite(expiresMs) ? Math.max(0, Math.ceil((expiresMs - now) / 1000)) : null;
  const stepCode = view?.currentStepCode || '';
  const isAwaiting = view?.status === 'AWAITING_SOS_HANDOVER';
  const isAuthStep = isAwaiting && stepCode === 'AUTH_SOS';
  const isUnlocking = isAwaiting && (stepCode === 'UNLOCK_SOS' || (stepCode === 'AUTH_SOS' && openAcceptedForCurrentStep));
  const isLocking = isAwaiting && stepCode === 'LOCK_SOS';
  const isRecovered = view?.status === 'RECOVERED_AT_SOS';
  const isManualRecovered = view?.status === 'MANUALLY_RECOVERED';
  const stageIndex = getSosHandoverStageIndex(view);

  const buttonLabel = !responderAccountId?.trim()
    ? null
    : canOpenOrPrepare
    ? openAcceptedForCurrentStep
      ? null
      : 'Mở thùng lấy hàng'
    : !stepAcceptedForCurrentStep
    ? confirm?.label || null
    : null;

  const isCloseButton = stepCode === 'CLOSE_SOS';
  const isVerifyButton = stepCode === 'VERIFY_SOS';
  const history = Array.isArray(view?.history) ? view!.history : [];

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={[styles.iconWrap, isRecovered || isManualRecovered ? styles.iconWrapSuccess : undefined]}>
          {isRecovered || isManualRecovered ? (
            <CheckCircle2 size={20} color="#0F766E" />
          ) : isCloseButton || isLocking ? (
            <Lock size={19} color="#116B76" />
          ) : isAuthStep || preparingAuth ? (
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

      {(isAwaiting || isRecovered || isManualRecovered) && (
        <View style={styles.stepperRow}>
          {STAGE_ITEMS.map((stage) => {
            const done = isRecovered || isManualRecovered || stage.idx < stageIndex;
            const current = !isRecovered && !isManualRecovered && stage.idx === stageIndex;
            return (
              <View
                key={stage.idx}
                style={[
                  styles.stepPill,
                  done && styles.stepPillDone,
                  current && styles.stepPillCurrent,
                ]}
              >
                <Text
                  style={[
                    styles.stepPillText,
                    done && styles.stepPillTextDone,
                    current && styles.stepPillTextCurrent,
                  ]}
                  numberOfLines={1}
                >
                  {stage.idx}. {stage.label}
                </Text>
              </View>
            );
          })}
        </View>
      )}

      {!view && !error && <ActivityIndicator color="#116B76" />}

      {isAwaiting && (
        <Text style={styles.text}>{hints[stepCode] || 'Đang chờ bước bàn giao tiếp theo.'}</Text>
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

      {isAuthStep && !canOpenNow && !openAcceptedForCurrentStep && (
        <View style={styles.waitBox}>
          <Clock size={16} color="#92400E" />
          <Text style={styles.waitText}>
            Đang chờ nhân viên trực phòng SOS đã check-in xác nhận mở ngăn trên ứng dụng.
          </Text>
        </View>
      )}

      {isAwaiting && seconds !== null && !isUnlocking && !isLocking && (
        <Text style={styles.timerText}>
          {seconds > 0
            ? `Cửa sổ bước hiện tại còn ${seconds} giây`
            : isAuthStep
            ? 'Hệ thống tự động duy trì thời gian chờ mở ngăn tại phòng SOS khi thùng còn niêm phong.'
            : 'Bước đang chờ cập nhật trạng thái từ máy chủ.'}
        </Text>
      )}

      {(isUnlocking || isLocking) && (
        <View style={styles.acceptedBox}>
          <ActivityIndicator size="small" color="#116B76" />
          <Text style={styles.acceptedText}>
            {isLocking
              ? 'Robot đang đóng chốt khóa Servo thùng hàng...'
              : 'Đã gửi lệnh mở ngăn — Đang chờ Robot mở khóa Servo...'}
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
          style={[
            styles.button,
            (isCloseButton || isVerifyButton) && styles.buttonSecondaryTone,
            busy && styles.buttonBusy,
          ]}
          onPress={() => { void act(); }}
        >
          {busy ? (
            <View style={styles.busyRow}>
              <ActivityIndicator color="#FFFFFF" size="small" />
              <Text style={styles.buttonText}>
                {waitingForSpeech ? 'Đang chờ robot phát loa & mở thùng...' : 'Đang gửi lệnh...'}
              </Text>
            </View>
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
    padding: 16,
    gap: 12,
    backgroundColor: '#F0F8F8',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#5EEAD4',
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
  stepperRow: {
    flexDirection: 'row',
    gap: 6,
    flexWrap: 'nowrap',
  },
  stepPill: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 8,
    backgroundColor: '#E2ECEE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepPillDone: {
    backgroundColor: '#CCFBF1',
    borderWidth: 1,
    borderColor: '#5EEAD4',
  },
  stepPillCurrent: {
    backgroundColor: '#116B76',
  },
  stepPillText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  stepPillTextDone: {
    color: '#0F766E',
  },
  stepPillTextCurrent: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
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
    backgroundColor: '#0F766E',
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    paddingVertical: 13,
    paddingHorizontal: 14,
  },
  buttonSecondaryTone: {
    backgroundColor: '#0369A1',
  },
  buttonBusy: { opacity: 0.78 },
  busyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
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
