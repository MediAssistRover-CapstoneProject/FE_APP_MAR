import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { ChevronDown, ChevronUp, ShieldAlert, Video } from 'lucide-react-native';
import { alertApi, isRestrictedIntrusion } from '../../api/modules/alert.api';
import { mediaSessionApi } from '../../api/modules/mediaSession.api';
import type { AlertResponse } from '../../api/types';
import { userMessage } from '../../api/userMessage';
import { groupSosNotificationsByDay, type SosFacebookFeedEntry, type buildSosUnifiedFacebookFeed } from '../../screens/main/facebookNotificationFeed';
import { MediaCallModal } from '../media/MediaCallModal';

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
  unreadIds?: ReadonlySet<string>;
};

function ZoneCamera({ robotId, zone, onClose }: { robotId: string; zone: string; onClose: () => void }) {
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
      if (!controller.signal.aborted) setError(userMessage(err, 'Chưa kết nối được camera robot.'));
    });
    return () => controller.abort();
  }, [robotId, attempt]);
  return <MediaCallModal visible mode="MONITOR" robotId={robotId} robotName={zone}
    existingSessionId={viewer?.sessionId} livekitUrl={viewer?.url} livekitToken={viewer?.token}
    externalError={error} onRetryCamera={() => setAttempt(n => n + 1)} onClose={onClose} />;
}

function Review({ alert, onUpdate, onRefresh, onFinish }: Pick<Props, 'onUpdate' | 'onRefresh'> & {
  alert: AlertResponse; onFinish: (message: string) => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [camera, setCamera] = useState(false);
  const [enterReason, setEnterReason] = useState(false);
  const [reason, setReason] = useState('');
  const mounted = useRef(false);
  const submitting = useRef(false);
  const id = alert.alertId;

  useEffect(() => {
    let current = true;
    mounted.current = true;
    setLoaded(false);
    setError('');
    alertApi.getAlertDetail(id).then(detail => {
      if (!current) return;
      if (detail.alertId !== id || !isRestrictedIntrusion(detail)) {
        throw new Error('Không tìm thấy cảnh báo vùng cấm này.');
      }
      onUpdate(detail);
      setLoaded(true);
    }).catch(err => {
      if (current) setError(userMessage(err, 'Chưa tải được chi tiết cảnh báo.'));
    });
    return () => { current = false; mounted.current = false; };
  }, [id, attempt, onUpdate]);

  const submit = async (action: 'ack' | 'resolve' | 'false') => {
    if (!loaded || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      const result = action === 'ack' ? await alertApi.acknowledgeAlert(id)
        : action === 'resolve' ? await alertApi.resolveAlert(id)
        : await alertApi.markFalseAlarm(id, reason);
      if (!mounted.current) return;
      if (result.alertId !== id || !isRestrictedIntrusion(result)) throw new Error('Phản hồi cảnh báo không hợp lệ.');
      if (action !== 'ack') onFinish(action === 'false' ? 'Đã ghi nhận báo nhầm.' : 'Đã hoàn tất xử lý.');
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

  const robotId = alert.dataJson?.robot_id;
  const hasRobot = typeof robotId === 'string' && !!robotId.trim();
  return (
    <View style={s.details}>
      {!!error && <Text accessibilityRole="alert" style={s.error}>{error}</Text>}
      {!loaded ? (error
        ? <TouchableOpacity accessibilityRole="button" onPress={() => setAttempt(n => n + 1)}><Text style={s.link}>Thử lại</Text></TouchableOpacity>
        : <ActivityIndicator color="#126585" />) : <>
        <Text style={s.meta}>Kiểm tra xem có người trong vùng cấm trước khi ghi kết quả.</Text>
        {hasRobot ? (
          <TouchableOpacity accessibilityRole="button" style={s.camera} onPress={() => setCamera(true)}>
            <Video size={17} color="#fff" /><Text style={s.white}>Xem camera robot</Text>
          </TouchableOpacity>
        ) : <Text style={s.meta}>Cảnh báo chưa xác định được robot để xem camera.</Text>}
        <View style={s.actions}>
          <TouchableOpacity accessibilityRole="button" style={s.outline} disabled={busy}
            onPress={() => void submit(alert.status === 'OPEN' ? 'ack' : 'resolve')}>
            <Text style={s.link}>{alert.status === 'OPEN' ? 'Tiếp nhận' : 'Hoàn tất xử lý'}</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" style={s.outline} disabled={busy}
            accessibilityState={{ expanded: enterReason }} onPress={() => setEnterReason(open => !open)}>
            <Text style={s.link}>Báo nhầm</Text>
          </TouchableOpacity>
          {busy && <ActivityIndicator color="#126585" />}
        </View>
        {enterReason && <View style={s.reasonBox}>
          <Text style={s.meta}>Lý do báo nhầm (5–500 ký tự)</Text>
          <TextInput accessibilityLabel="Lý do báo nhầm" style={s.input} multiline maxLength={500}
            editable={!busy} placeholder="Ví dụ: Đã kiểm tra qua camera" value={reason} onChangeText={setReason} />
          <TouchableOpacity accessibilityRole="button" disabled={busy || reason.trim().length < 5}
            onPress={() => void submit('false')}>
            <Text style={[s.link, (busy || reason.trim().length < 5) && s.disabled]}>Gửi báo nhầm</Text>
          </TouchableOpacity>
        </View>}
        {camera && hasRobot && <ZoneCamera robotId={robotId} zone={userMessage(alert.dataJson?.zone_name, 'Camera vùng cấm')}
          onClose={() => setCamera(false)} />}
      </>}
    </View>
  );
}

export function SosNotificationTimeline({
  feed, nowMs, renderEntry, emptyState, alerts, error, onRefresh, onUpdate, onRead, unreadIds,
}: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const days = useMemo(() => {
    // Keep an open review mounted when opening it also marks the alert as read.
    const visible = unreadIds ? alerts.filter(a => a.alertId === selected || unreadIds.has(a.alertId)) : alerts;
    return groupSosNotificationsByDay(feed, visible, nowMs);
  }, [feed, alerts, unreadIds, selected, nowMs]);
  return <>
    {!!error && <TouchableOpacity accessibilityRole="button" onPress={() => void onRefresh()}><Text style={s.error}>{error} Thử lại</Text></TouchableOpacity>}
    {!!feedback && <Text accessibilityLiveRegion="polite" style={s.link}>{feedback}</Text>}
    {days.map(day => (
      <View key={day.key} style={s.day}>
        <Text accessibilityRole="header" style={s.dayHeading}>{day.label}</Text>
        <View style={s.card}>
          {day.rows.map(({ entry, time }) => {
            if (entry.kind !== 'ZONE') return <React.Fragment key={entry.id}>{renderEntry(entry, time)}</React.Fragment>;
            const { alert } = entry;
            const expanded = selected === alert.alertId;
            const Chevron = expanded ? ChevronUp : ChevronDown;
            return (
              <View key={entry.id} style={s.item}>
                <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded }} style={s.row}
                  onPress={() => {
                    setFeedback('');
                    setSelected(expanded ? null : alert.alertId);
                    if (!expanded) onRead(alert.alertId);
                  }}>
                  <ShieldAlert size={20} color="#97500B" />
                  <View style={s.flex}>
                    <Text style={s.zone}>{userMessage(alert.dataJson?.zone_name, 'Phát hiện người trong vùng cấm')}</Text>
                    <Text style={s.meta}>{['Vùng cấm', alert.status === 'OPEN' ? 'Mới' : 'Đang xử lý', time].filter(Boolean).join(' · ')}</Text>
                  </View>
                  <Chevron size={17} color="#597081" />
                </TouchableOpacity>
                {expanded && <Review alert={alert} onUpdate={onUpdate} onRefresh={onRefresh} onFinish={setFeedback} />}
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
  zone: { color: '#162E3D', fontWeight: '600', fontSize: 16 },
  meta: { color: '#526572', fontSize: 14 },
  details: { gap: 12, paddingBottom: 8 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  camera: { backgroundColor: '#126585', borderRadius: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44 },
  outline: { borderColor: '#BCCDD6', borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, minHeight: 44, justifyContent: 'center' },
  white: { color: '#fff', fontWeight: '700' },
  link: { color: '#126585', fontWeight: '700' },
  disabled: { opacity: 0.45 },
  reasonBox: { gap: 8 },
  input: { color: '#162E3D', borderWidth: 1, borderColor: '#BCCDD6', borderRadius: 8, minHeight: 44, padding: 10 },
  error: { color: '#A02D25' },
});
