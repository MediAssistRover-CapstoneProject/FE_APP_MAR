import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { CheckCircle2, ChevronDown, ChevronUp, MapPin, ShieldAlert, Video, XCircle } from 'lucide-react-native';
import { alertApi, isRestrictedIntrusion } from '../../api/modules/alert.api';
import { mediaSessionApi } from '../../api/modules/mediaSession.api';
import type { AlertResponse } from '../../api/types';
import { userMessage } from '../../api/userMessage';
import { groupSosNotificationsByDay, type SosFacebookFeedEntry, type buildSosUnifiedFacebookFeed } from '../../screens/main/facebookNotificationFeed';
import {
  parseRestrictedIntrusionAlert,
  translateRestrictedCameraError,
} from '../../screens/main/restrictedIntrusionHelper';
import { MediaCallModal } from '../media/MediaCallModal';

const FALSE_ALARM_PRESETS = [
  'Đã kiểm tra qua camera, không có người trong vùng cấm',
  'Nhân viên y tế đi ngang qua khu vực',
  'Cảnh báo nhận diện nhầm vật thể',
];

type Props = {
  feed: Pick<ReturnType<typeof buildSosUnifiedFacebookFeed>, 'newEntries' | 'earlierEntries'>;
  nowMs: number;
  renderEntry: (entry: SosFacebookFeedEntry, time: string) => React.ReactNode;
  emptyState: React.ReactNode;
  alerts: AlertResponse[];
  error?: string;
  onRefresh: () => Promise<void>;
  onUpdate: (alert: AlertResponse) => void;
  onRead: (id: string) => void;
  onOpenRestrictedOnMap?: (alert: AlertResponse) => void;
  unreadIds?: ReadonlySet<string>;
};

function ZoneCamera({
  robotId,
  zone,
  alertStatus,
  canDecide,
  busy,
  onConfirm,
  onFalseAlarm,
  onOpenMap,
  onClose,
}: {
  robotId: string;
  zone: string;
  alertStatus: string;
  canDecide: boolean;
  busy: boolean;
  onConfirm: () => Promise<void> | void;
  onFalseAlarm: () => void;
  onOpenMap?: () => void;
  onClose: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [viewer, setViewer] = useState<Awaited<ReturnType<typeof mediaSessionApi.openRobotObserver>>>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setViewer(undefined);
    setError('');
    mediaSessionApi.openRobotObserver(robotId, controller.signal).then(result => {
      if (!controller.signal.aborted) setViewer(result);
    }).catch(err => {
      if (!controller.signal.aborted) {
        setError(
          translateRestrictedCameraError(err) ||
            userMessage(err, 'Chưa kết nối được camera robot.')
        );
      }
    });
    return () => controller.abort();
  }, [robotId, attempt]);
  return (
    <MediaCallModal
      visible
      mode="MONITOR"
      robotId={robotId}
      robotName={zone}
      existingSessionId={viewer?.sessionId}
      livekitUrl={viewer?.url}
      livekitToken={viewer?.token}
      externalError={error}
      showVerificationBar
      incidentStatus={alertStatus}
      canConfirmIncident={canDecide}
      isSubmittingDecision={busy}
      confirmActionLabel="Xác nhận & Xem bản đồ"
      confirmedStatusLabel="Đã xác nhận xâm nhập vùng cấm"
      openMapActionLabel="Xem vị trí trên bản đồ"
      onConfirmWhileViewing={onConfirm}
      onFalseAlarmWhileViewing={onFalseAlarm}
      onOpenMapRouteWhileViewing={onOpenMap}
      onRetryCamera={() => setAttempt(n => n + 1)}
      onClose={onClose}
    />
  );
}

function getZoneStatusColors(status: string, isFalseAlarm: boolean) {
  if (status === 'OPEN') return { bg: '#FEF2F2', text: '#DC2626', icon: '#DC2626' };
  if (status === 'ACKNOWLEDGED') return { bg: '#FFFBEB', text: '#B45309', icon: '#D97706' };
  if (isFalseAlarm) return { bg: '#FFFBEB', text: '#92400E', icon: '#D97706' };
  if (status === 'CLOSED') return { bg: '#F1F5F9', text: '#475569', icon: '#64748B' };
  return { bg: '#ECFDF5', text: '#065F46', icon: '#059669' };
}

function Review({
  alert,
  onUpdate,
  onRefresh,
  onFinish,
  onOpenRestrictedOnMap,
  autoOpenCamera,
  onAutoOpenCameraHandled,
}: Pick<Props, 'onUpdate' | 'onRefresh' | 'onOpenRestrictedOnMap'> & {
  alert: AlertResponse;
  onFinish: (message: string) => void;
  autoOpenCamera?: boolean;
  onAutoOpenCameraHandled?: () => void;
}) {
  const id = alert.alertId;
  const parsed = parseRestrictedIntrusionAlert(alert);
  const robotId = parsed.robotId;
  const hasRobot = Boolean(robotId);
  const [loaded, setLoaded] = useState(false);
  const [historyOnly, setHistoryOnly] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [camera, setCamera] = useState(false);
  const [enterReason, setEnterReason] = useState(false);
  const [reason, setReason] = useState('');
  const mounted = useRef(false);
  const submitting = useRef(false);
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const isTerminalRef = useRef(parsed.isTerminal);
  isTerminalRef.current = parsed.isTerminal;
  useEffect(() => {
    if (!autoOpenCamera || !loaded) return;
    if (!historyOnly && robotId) setCamera(true);
    onAutoOpenCameraHandled?.();
  }, [autoOpenCamera, loaded, historyOnly, robotId, onAutoOpenCameraHandled]);

  useEffect(() => {
    let current = true;
    mounted.current = true;
    setLoaded(false);
    setHistoryOnly(false);
    setError('');
    alertApi.getAlertDetail(id).then(detail => {
      if (!current) return;
      if (detail.alertId !== id || !isRestrictedIntrusion(detail)) {
        throw new Error('Không tìm thấy cảnh báo vùng cấm này.');
      }
      onUpdateRef.current(detail);
      setLoaded(true);
    }).catch(err => {
      if (!current) return;
      const status = (err as { status?: number } | null)?.status;
      if (isTerminalRef.current && (status === 403 || status === 404)) {
        setHistoryOnly(true);
        setLoaded(true);
        return;
      }
      setError(userMessage(err, 'Chưa tải được chi tiết cảnh báo.'));
    });
    return () => { current = false; mounted.current = false; };
  }, [id, attempt]);

  const submit = async (action: 'ack' | 'resolve' | 'false') => {
    if (!loaded || historyOnly || !parsed.isActive || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const result = action === 'ack' ? await alertApi.acknowledgeAlert(id)
        : action === 'resolve' ? await alertApi.resolveAlert(id)
        : await alertApi.markFalseAlarm(id, reason);
      if (!mounted.current) return;
      if (result.alertId !== id || !isRestrictedIntrusion(result)) throw new Error('Phản hồi cảnh báo không hợp lệ.');
      if (action !== 'ack') {
        setEnterReason(false);
        onFinish(action === 'false' ? 'Đã ghi nhận báo nhầm và lưu vào lịch sử.' : 'Đã hoàn tất xử lý và lưu vào lịch sử.');
      }
      onUpdate(result);
    } catch (err) {
      if (mounted.current) {
        setError(userMessage(err, 'Chưa cập nhật được cảnh báo. Hãy thử lại.'));
        void onRefresh();
      }
    } finally {
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const confirmAndOpenMap = async () => {
    if (!loaded || historyOnly || !parsed.isActive || submitting.current) return;
    if (parsed.status === 'ACKNOWLEDGED') {
      setCamera(false);
      onOpenRestrictedOnMap?.(alert);
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const updated = await alertApi.acknowledgeAlert(id);
      if (!mounted.current) return;
      if (updated.alertId !== id || !isRestrictedIntrusion(updated)) {
        throw new Error('Phản hồi cảnh báo không hợp lệ.');
      }
      onUpdate(updated);
      setCamera(false);
      onFinish('Đã xác nhận vùng cấm và chuyển sang bản đồ.');
      onOpenRestrictedOnMap?.(updated);
    } catch (err) {
      if (mounted.current) {
        setError(userMessage(err, 'Chưa xác nhận được cảnh báo vùng cấm. Hãy thử lại.'));
        void onRefresh();
      }
    } finally {
      submitting.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const locationText = parsed.personLocation
    ? `Vị trí ghi nhận: X ${parsed.personLocation.xM.toFixed(2)}m · Y ${parsed.personLocation.yM.toFixed(2)}m${
        parsed.personLocation.rangeM != null
          ? ` · Cách camera ${parsed.personLocation.rangeM.toFixed(2)}m`
          : ''
      }`
    : null;
  const outcomeTitle = parsed.isFalseAlarm
    ? 'Kết quả: Đã báo nhầm'
    : parsed.status === 'CLOSED'
    ? 'Kết quả: Đã đóng cảnh báo'
    : 'Kết quả: Đã xác nhận & hoàn tất xử lý';

  return (
    <View style={s.details}>
      {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
      {!loaded ? (error
        ? <TouchableOpacity accessibilityRole="button" onPress={() => setAttempt(n => n + 1)}><Text style={s.link}>Thử lại</Text></TouchableOpacity>
        : <ActivityIndicator color="#126585" />) : parsed.isTerminal ? (
        <View style={[s.historyBox, parsed.isFalseAlarm ? s.historyBoxWarn : s.historyBoxDone]}>
          <View style={s.historyHeaderRow}>
            {parsed.isFalseAlarm
              ? <XCircle size={16} color="#B45309" />
              : <CheckCircle2 size={16} color="#059669" />}
            <Text style={[s.historyTitle, { color: parsed.isFalseAlarm ? '#92400E' : '#065F46' }]}>
              {outcomeTitle}
            </Text>
          </View>
          {parsed.reviewReason ? (
            <Text style={s.historyMeta}>Lý do: {parsed.reviewReason}</Text>
          ) : null}
          {locationText ? (
            <Text style={s.historyMeta}>{locationText}</Text>
          ) : alert.message ? (
            <Text style={s.historyMeta}>{userMessage(alert.message, '')}</Text>
          ) : null}
          <View style={s.actions}>
            {!historyOnly && hasRobot && robotId ? (
              <TouchableOpacity
                accessibilityRole="button"
                style={s.mapBtn}
                onPress={() => setCamera(true)}
              >
                <Video size={15} color="#126585" />
                <Text style={s.link}>Xem trực tiếp hiện tại</Text>
              </TouchableOpacity>
            ) : null}
            {onOpenRestrictedOnMap ? (
              <TouchableOpacity
                accessibilityRole="button"
                style={s.mapBtn}
                onPress={() => onOpenRestrictedOnMap(alert)}
              >
                <MapPin size={15} color="#126585" />
                <Text style={s.link}>Xem lại vị trí trên bản đồ</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      ) : <>
        <Text style={s.meta}>Kiểm tra xem có người trong vùng cấm trước khi xác nhận hoặc báo nhầm.</Text>
        {locationText ? <Text style={s.locationMeta}>{locationText}</Text> : null}
        {hasRobot && robotId ? (
          <TouchableOpacity accessibilityRole="button" style={s.camera} onPress={() => setCamera(true)}>
            <Video size={17} color="#fff" /><Text style={s.white}>Xem camera robot</Text>
          </TouchableOpacity>
        ) : <Text style={s.meta}>Cảnh báo chưa xác định được robot để xem camera.</Text>}
        <View style={s.actions}>
          {parsed.status === 'OPEN' ? (
            <TouchableOpacity
              accessibilityRole="button"
              style={[s.confirmBtn, busy && s.disabled]}
              disabled={busy}
              onPress={() => void confirmAndOpenMap()}
            >
              <CheckCircle2 size={15} color="#fff" />
              <Text style={s.white}>Xác nhận & Xem bản đồ</Text>
            </TouchableOpacity>
          ) : (
            <>
              {onOpenRestrictedOnMap ? (
                <TouchableOpacity
                  accessibilityRole="button"
                  style={[s.confirmBtn, busy && s.disabled]}
                  disabled={busy}
                  onPress={() => onOpenRestrictedOnMap(alert)}
                >
                  <MapPin size={15} color="#fff" />
                  <Text style={s.white}>Xem vị trí trên bản đồ</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                accessibilityRole="button"
                style={[s.outline, busy && s.disabled]}
                disabled={busy}
                onPress={() => void submit('resolve')}
              >
                <Text style={s.link}>Hoàn tất xử lý</Text>
              </TouchableOpacity>
            </>
          )}
          <TouchableOpacity accessibilityRole="button" style={s.outline} disabled={busy}
            accessibilityState={{ expanded: enterReason }} onPress={() => setEnterReason(open => !open)}>
            <Text style={s.falseText}>Báo nhầm</Text>
          </TouchableOpacity>
          {busy && <ActivityIndicator color="#126585" />}
        </View>
        {enterReason && <View style={s.reasonBox}>
          <Text style={s.meta}>Chọn nhanh hoặc nhập lý do báo nhầm (5–500 ký tự)</Text>
          <View style={s.presetWrap}>
            {FALSE_ALARM_PRESETS.map(preset => {
              const activePreset = reason.trim() === preset;
              return (
                <TouchableOpacity
                  key={preset}
                  accessibilityRole="button"
                  style={[s.presetChip, activePreset && s.presetChipActive]}
                  disabled={busy}
                  onPress={() => setReason(preset)}
                >
                  <Text style={[s.presetText, activePreset && s.presetTextActive]}>{preset}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <TextInput accessibilityLabel="Lý do báo nhầm" style={s.input} multiline maxLength={500}
            editable={!busy} placeholder="Ví dụ: Đã kiểm tra qua camera" value={reason} onChangeText={setReason} />
          <TouchableOpacity accessibilityRole="button" style={[s.submitFalseBtn, (busy || reason.trim().length < 5) && s.disabled]}
            disabled={busy || reason.trim().length < 5}
            onPress={() => void submit('false')}>
            <Text style={s.white}>Gửi báo nhầm</Text>
          </TouchableOpacity>
        </View>}
      </>}
      {/* Keep the same player mounted when another responder closes the alert. */}
      {camera && !historyOnly && robotId && (
        <ZoneCamera
          key={robotId}
          robotId={robotId}
          zone={parsed.zoneName}
          alertStatus={parsed.isFalseAlarm ? 'FALSE_ALARM' : parsed.status}
          canDecide={loaded && parsed.isActive}
          busy={busy}
          onConfirm={confirmAndOpenMap}
          onFalseAlarm={() => {
            setCamera(false);
            setEnterReason(true);
            setReason(prev => (prev.trim().length >= 5 ? prev : FALSE_ALARM_PRESETS[0]));
          }}
          onOpenMap={() => {
            setCamera(false);
            onOpenRestrictedOnMap?.(alert);
          }}
          onClose={() => setCamera(false)}
        />
      )}
    </View>
  );
}

export function SosNotificationTimeline({
  feed,
  nowMs,
  renderEntry,
  emptyState,
  alerts,
  error,
  onRefresh,
  onUpdate,
  onRead,
  onOpenRestrictedOnMap,
  unreadIds,
}: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const [autoCameraId, setAutoCameraId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');

  const days = useMemo(() => {
    // Keep an open review mounted when opening it also marks the alert as read.
    const visible = unreadIds ? alerts.filter(a => a.alertId === selected || unreadIds.has(a.alertId)) : alerts;
    return groupSosNotificationsByDay(feed, visible, nowMs);
  }, [feed, alerts, unreadIds, selected, nowMs]);
  return <>
    {!!error && <TouchableOpacity accessibilityRole="button" onPress={() => void onRefresh()}><Text style={s.error}>{error} Thử lại</Text></TouchableOpacity>}
    {!!feedback && <Text accessibilityLiveRegion="polite" style={s.feedback}>{feedback}</Text>}
    {days.map(day => (
      <View key={day.key} style={s.day}>
        <Text accessibilityRole="header" style={s.dayHeading}>{day.label}</Text>
        <View style={s.card}>
          {day.rows.map(({ entry, time }) => {
            if (entry.kind !== 'ZONE') return <React.Fragment key={entry.id}>{renderEntry(entry, time)}</React.Fragment>;
            const { alert } = entry;
            const parsed = parseRestrictedIntrusionAlert(alert);
            const colors = getZoneStatusColors(parsed.status, parsed.isFalseAlarm);
            const expanded = selected === alert.alertId;
            const Chevron = expanded ? ChevronUp : ChevronDown;
            return (
              <View key={entry.id} style={s.item}>
                <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded }} style={s.row}
                  onPress={() => {
                    setFeedback('');
                    setAutoCameraId(null);
                    setSelected(expanded ? null : alert.alertId);
                    if (!expanded) onRead(alert.alertId);
                  }}>
                  <ShieldAlert size={20} color={colors.icon} />
                  <View style={s.flex}>
                    <View style={s.titleRow}>
                      <Text style={s.zone} numberOfLines={1}>{parsed.zoneName}</Text>
                      <View style={[s.statusPill, { backgroundColor: colors.bg }]}>
                        <Text style={[s.statusPillText, { color: colors.text }]}>{parsed.statusLabel}</Text>
                      </View>
                    </View>
                    <Text style={s.meta}>{['Vùng cấm', parsed.statusLabel, time].filter(Boolean).join(' · ')}</Text>
                  </View>
                  <Chevron size={17} color="#597081" />
                </TouchableOpacity>
                {!expanded && parsed.isActive && parsed.robotId ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    style={s.quickCameraRow}
                    onPress={() => {
                      setFeedback('');
                      setSelected(alert.alertId);
                      setAutoCameraId(alert.alertId);
                      onRead(alert.alertId);
                    }}
                  >
                    <Video size={15} color="#fff" />
                    <Text style={s.quickCameraText}>Xem camera robot</Text>
                  </TouchableOpacity>
                ) : null}
                {expanded && (
                  <Review
                    alert={alert}
                    onUpdate={onUpdate}
                    onRefresh={onRefresh}
                    onFinish={setFeedback}
                    onOpenRestrictedOnMap={onOpenRestrictedOnMap}
                    autoOpenCamera={autoCameraId === alert.alertId}
                    onAutoOpenCameraHandled={() =>
                      setAutoCameraId(cur => (cur === alert.alertId ? null : cur))
                    }
                  />
                )}
              </View>
            );
          })}
        </View>
      </View>
    ))}
    {!days.length && !error && emptyState}
  </>;
}

const s = StyleSheet.create({
  day: { marginBottom: 14 },
  dayHeading: { fontSize: 16, fontWeight: '700', color: '#162E3D', marginBottom: 8, paddingHorizontal: 2 },
  card: { backgroundColor: '#fff', borderRadius: 16, overflow: 'hidden', borderWidth: 1, borderColor: '#E1E7EB' },
  item: { paddingHorizontal: 13, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#CBD5DC' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  flex: { flex: 1, gap: 3 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  zone: { color: '#162E3D', fontWeight: '600', fontSize: 16, flexShrink: 1 },
  statusPill: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  statusPillText: { fontSize: 11, fontWeight: '700' },
  meta: { color: '#526572', fontSize: 14 },
  locationMeta: { color: '#0369A1', fontSize: 13, fontWeight: '600' },
  feedback: { color: '#065F46', fontWeight: '700', marginBottom: 8 },
  details: { gap: 10, paddingBottom: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  camera: { backgroundColor: '#126585', borderRadius: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44 },
  quickCameraRow: { backgroundColor: '#126585', borderRadius: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 38, marginBottom: 10, paddingHorizontal: 12 },
  quickCameraText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  confirmBtn: { backgroundColor: '#059669', borderRadius: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 14, minHeight: 44 },
  outline: { borderColor: '#BCCDD6', borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, minHeight: 44, justifyContent: 'center' },
  mapBtn: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: '#BAE6FD', backgroundColor: '#E0F2FE', borderRadius: 9, paddingHorizontal: 12, paddingVertical: 8, marginTop: 4 },
  white: { color: '#fff', fontWeight: '700' },
  link: { color: '#126585', fontWeight: '700' },
  falseText: { color: '#B91C1C', fontWeight: '700' },
  disabled: { opacity: 0.45 },
  historyBox: { borderRadius: 10, padding: 11, gap: 5, borderWidth: 1 },
  historyBoxWarn: { backgroundColor: '#FFFBEB', borderColor: '#FDE68A' },
  historyBoxDone: { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' },
  historyHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  historyTitle: { fontSize: 13, fontWeight: '700', flex: 1 },
  historyMeta: { fontSize: 13, color: '#334155', lineHeight: 18 },
  reasonBox: { gap: 8 },
  presetWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  presetChip: { borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: '#F8FAFC' },
  presetChipActive: { borderColor: '#B45309', backgroundColor: '#FFFBEB' },
  presetText: { fontSize: 12, color: '#334155' },
  presetTextActive: { color: '#92400E', fontWeight: '700' },
  input: { color: '#162E3D', borderWidth: 1, borderColor: '#BCCDD6', borderRadius: 8, minHeight: 44, padding: 10 },
  submitFalseBtn: { backgroundColor: '#B45309', borderRadius: 10, alignItems: 'center', justifyContent: 'center', minHeight: 42 },
  error: { color: '#A02D25' },
});
