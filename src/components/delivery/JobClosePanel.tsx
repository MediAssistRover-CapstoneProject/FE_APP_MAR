import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Check, CheckCircle2, Clock, RefreshCw } from 'lucide-react-native';
import { apiClient } from '../../api/client';
import { canConfirmJobRecovery, dispatchApi } from '../../api/modules/dispatch.api';
import type { CargoRecoveryChecks, JobCloseState } from '../../api/types';
import { useAuthStore } from '../../store/useAuthStore';
import { describeJobClose } from '../../screens/main/deliveryCancellation';

const checksList = [
  ['cargoRemoved', 'Đã lấy đủ hàng khỏi thùng'],
  ['compartmentClosed', 'Đã đóng kín nắp thùng'],
  ['compartmentLocked', 'Đã kiểm tra khóa thùng chắc chắn'],
] as const;
const unchecked: CargoRecoveryChecks = {
  cargoRemoved: false, compartmentClosed: false, compartmentLocked: false,
};

function closeError(err: unknown): string {
  switch ((err as { status?: number })?.status) {
    case 403: return 'Bạn không còn quyền xử lý nhiệm vụ này. Kiểm tra lại ca trực và phân công.';
    case 404: return 'Không tìm thấy nhiệm vụ để kiểm tra trạng thái đóng.';
    case 409:
    case 422: return 'Điều kiện thu hồi đã thay đổi. Hãy kiểm tra lại trạng thái robot.';
    default: return 'Chưa xác minh được kết quả. Tải lại trạng thái trước khi thử tiếp.';
  }
}

interface Props {
  jobId: string;
  accountId: string;
  onClosed: () => void;
}

// Both the delivery detail and the SOS inbox can follow a held job. An on-duty
// responder may have access to /close without access to the entire job detail.
export function JobClosePanel({ jobId, accountId, onClosed }: Props) {
  const [state, setState] = useState<JobCloseState | null>(null);
  const [checks, setChecks] = useState(unchecked);
  const [note, setNote] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const generation = useRef(0);
  const reading = useRef(false);
  const submitting = useRef(false);
  const notified = useRef(false);
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;
  const server = apiClient.getBaseUrl();
  const session = apiClient.getSessionGeneration();
  const current = useCallback((id: number) => generation.current === id &&
    apiClient.getBaseUrl() === server && apiClient.getSessionGeneration() === session && !!accountId &&
    useAuthStore.getState().user?.accountId === accountId, [accountId, server, session]);

  const resetForm = useCallback(() => {
    setChecks(unchecked);
    setNote('');
    setExpanded(false);
  }, []);

  const applyState = useCallback((next: JobCloseState) => {
    setState(next);
    if (!canConfirmJobRecovery(next)) resetForm();
    if (next.closed && !notified.current) {
      notified.current = true;
      onClosedRef.current();
    }
  }, [resetForm]);

  const read = useCallback(async (manual = false) => {
    const id = generation.current;
    if (!current(id) || reading.current || submitting.current) return;
    reading.current = true;
    if (manual) setLoading(true);
    try {
      const next = await dispatchApi.getJobCloseStatus(jobId);
      if (!current(id)) return;
      applyState(next);
      setError('');
    } catch (e) {
      if (!current(id)) return;
      setState(null);
      resetForm();
      setError(closeError(e));
    } finally {
      if (current(id)) {
        reading.current = false;
        setLoading(false);
      }
    }
  }, [jobId, current, applyState, resetForm]);

  useEffect(() => {
    generation.current++;
    reading.current = submitting.current = notified.current = false;
    setBusy(false);
    setState(null);
    setError('');
    resetForm();
    void read(true);
    return () => { generation.current++; };
  }, [read, resetForm]);

  useEffect(() => {
    if (!state || state.closed || busy || error) return;
    const timer = setInterval(() => void read(), 5000);
    return () => clearInterval(timer);
  }, [state, busy, error, read]);

  const ready = !!state && state.jobId === jobId && canConfirmJobRecovery(state);
  const complete = checksList.every(([key]) => checks[key]) && note.trim().length > 0;
  const submit = async () => {
    if (!ready || !complete || submitting.current || !current(generation.current)) return;
    const id = ++generation.current; // ignore any older poll
    reading.current = false;
    submitting.current = true;
    setBusy(true);
    setLoading(false);
    setError('');
    try {
      const result = await dispatchApi.confirmCargoRecovery(jobId, note, checks, () => current(id));
      if (!current(id)) return;
      applyState(result);
      resetForm();
    } catch (e) {
      if (!current(id)) return;
      resetForm();
      // The write may already have succeeded. Only re-read, never repeat the POST.
      const latest = await dispatchApi.getJobCloseStatus(jobId).catch(() => null);
      if (!current(id)) return;
      if (latest) applyState(latest);
      else setState(null);
      if (!latest?.closed) setError(closeError(e));
    } finally {
      if (current(id)) {
        submitting.current = false;
        setBusy(false);
      }
    }
  };

  if (!accountId || (state && state.jobId !== jobId)) return null;
  const info = state ? describeJobClose(state) : null;
  return (
    <View style={[styles.card, state?.closed && styles.done]}>
      <View style={styles.row}>
        {state?.closed ? <CheckCircle2 size={20} color="#047857" /> : <Clock size={19} color="#93541C" />}
        <Text style={styles.title} accessibilityRole="header">
          {info?.title || (loading ? 'Kiểm tra trạng thái…' : 'Trạng thái nhiệm vụ')}
        </Text>
        {!state?.closed && (
          <Pressable style={styles.refresh} accessibilityRole="button" accessibilityLabel="Tải lại trạng thái đóng"
            disabled={loading || busy} onPress={() => void read(true)}>
            {loading ? <ActivityIndicator size="small" /> : <RefreshCw size={18} color="#116B76" />}
          </Pressable>
        )}
      </View>
      {!!info && <Text style={styles.text}>{info.detail}</Text>}
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {ready && !error && !expanded && (
        <Pressable style={styles.button} accessibilityRole="button" onPress={() => setExpanded(true)}>
          <Text style={styles.buttonText}>Kiểm tra hàng và khóa thùng</Text>
        </Pressable>
      )}
      {ready && !error && expanded && (
        <>
          {checksList.map(([key, label]) => (
            <Pressable key={key} accessibilityRole="checkbox" accessibilityState={{ checked: checks[key], disabled: busy }}
              style={styles.checkRow} disabled={busy} onPress={() => setChecks(prev => ({ ...prev, [key]: !prev[key] }))}>
              <View style={[styles.box, checks[key] && styles.checked]}>
                {checks[key] && <Check size={15} color="#FFFFFF" />}
              </View>
              <Text style={[styles.text, styles.flex]}>{label}</Text>
            </Pressable>
          ))}
          <TextInput multiline maxLength={1000} editable={!busy} placeholder="Ghi chú thu hồi (bắt buộc)"
            accessibilityLabel="Ghi chú thu hồi" style={styles.input} value={note} onChangeText={setNote} />
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: !complete || busy, busy }}
            disabled={!complete || busy} style={[styles.button, (!complete || busy) && styles.disabled]}
            onPress={() => void submit()}>
            {busy ? <ActivityIndicator color="#FFFFFF" /> :
              <Text style={styles.buttonText}>Xác nhận thu hồi và đóng nhiệm vụ</Text>}
          </Pressable>
          <Pressable accessibilityRole="button" disabled={busy} style={styles.back} onPress={resetForm}>
            <Text style={styles.text}>Để sau</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: 14, gap: 8, borderRadius: 16, borderWidth: 1, backgroundColor: '#FFFBF1', borderColor: '#F2DBAB' },
  done: { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  title: { flex: 1, fontSize: 16, lineHeight: 22, fontWeight: '700', color: '#142F42' },
  text: { color: '#334E61', fontSize: 14, lineHeight: 20 },
  flex: { flex: 1 },
  error: { color: '#B42318', fontSize: 14, lineHeight: 20 },
  refresh: { padding: 10, margin: -6 },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 43 },
  box: { width: 22, height: 22, borderRadius: 6, borderWidth: 1.5, borderColor: '#116B76', alignItems: 'center', justifyContent: 'center' },
  checked: { backgroundColor: '#116B76' },
  input: { padding: 12, minHeight: 68, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, textAlignVertical: 'top', color: '#142F42' },
  button: { minHeight: 48, padding: 12, borderRadius: 12, backgroundColor: '#0B6D78', alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#FFF', fontWeight: '700', fontSize: 15, textAlign: 'center' },
  disabled: { opacity: 0.45 },
  back: { alignItems: 'center', padding: 10 },
});
