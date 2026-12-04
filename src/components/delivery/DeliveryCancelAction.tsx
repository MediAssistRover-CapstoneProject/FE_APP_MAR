import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { dispatchApi } from '../../api/modules/dispatch.api';
import { apiClient } from '../../api/client';
import { userMessage } from '../../api/userMessage';
import { useAuthStore } from '../../store/useAuthStore';
import {
  canCancelDelivery, cancellationMessage, cancellationReason, ownsDelivery,
  requestDeliveryCancellation, type CancellationSnapshot,
} from '../../screens/main/deliveryCancellation';
import { SwipeableOverlaySheet } from '../common/SwipeableOverlaySheet';

export function DeliveryCancelAction({ snapshot, accountId, refresh, unavailable = false }: {
  snapshot: CancellationSnapshot;
  accountId: string;
  refresh: (jobId: string) => Promise<CancellationSnapshot>;
  unavailable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState('');
  const mounted = useRef(false);
  const inFlight = useRef(false);
  const baseUrl = apiClient.getBaseUrl();
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const current = () => mounted.current && apiClient.getBaseUrl() === baseUrl &&
    useAuthStore.getState().user?.accountId?.toLowerCase() === accountId.toLowerCase();
  const owner = ownsDelivery(snapshot, accountId);
  const allowed = canCancelDelivery(snapshot, accountId);
  const isQueued = snapshot.job.status === 'QUEUED';
  const stateMessage = snapshot.job.cancelRequestedAt ||
    ['CANCELLED', 'RECOVERY_REQUIRED'].includes(snapshot.job.status) ||
    (receipt && ['SUCCEEDED', 'FAILED'].includes(snapshot.job.status)) ? cancellationMessage(snapshot) : receipt;

  async function confirm() {
    if (inFlight.current || !current()) return;
    try { cancellationReason(reason); } catch (e) { setError((e as Error).message); return; }
    inFlight.current = true; setBusy(true); setError('');
    let sent = false;
    try {
      const job = await requestDeliveryCancellation({
        jobId: snapshot.job.jobId, accountId, reason, stillCurrent: current,
        loadLatest: refresh, cancelJob: dispatchApi.cancelJob,
      });
      sent = true;
      if (!current()) return;
      setReceipt(cancellationMessage({ ...snapshot, job }));
      setOpen(false);
    } catch (e) {
      if (current()) {
        setError(
          userMessage(e, 'Chưa xác nhận được kết quả. Hãy làm mới trạng thái trước khi thử lại.')
        );
      }
    } finally {
      if (current()) {
        try {
          const latest = await refresh(snapshot.job.jobId);
          if (current() && (latest.job.cancelRequestedAt || latest.job.status === 'CANCELLED')) {
            setReceipt(cancellationMessage(latest)); setOpen(false); setError('');
          }
        } catch {
          if (current() && sent) setReceipt('Đã gửi yêu cầu hủy nhưng chưa đọc lại được trạng thái. Bấm Làm mới; chưa xác nhận robot đã dừng.');
        }
      }
      inFlight.current = false;
      if (current()) setBusy(false);
    }
  }

  if (!owner) return null;
  return <View style={styles.section}>
    {!!stateMessage && <Text accessibilityRole="alert" style={styles.note}>{stateMessage}</Text>}
    {allowed && <TouchableOpacity accessibilityRole="button" accessibilityLabel="Hủy nhiệm vụ giao hàng"
      disabled={busy || unavailable || !!receipt} style={[styles.outline, (busy || unavailable || !!receipt) && styles.disabled]}
      onPress={() => { setReason(''); setError(''); setOpen(true); }}>
      <Text style={styles.danger}>Hủy nhiệm vụ giao hàng</Text>
    </TouchableOpacity>}
    <SwipeableOverlaySheet
      visible={open}
      onClose={() => { if (!busy) setOpen(false); }}
      dismissEnabled={!busy}
      variant="center"
      backdropColor="rgba(15, 23, 42, 0.5)"
      showHandle
      handleColor="#CBD5E1"
      keyboardAvoiding
      sheetStyle={[styles.dialog, { paddingTop: 6 }]}
    >
      {({ requestDismiss }) => (
        <>
          <Text style={styles.title}>{isQueued ? 'Hủy đơn trong hàng đợi?' : 'Hủy nhiệm vụ giao hàng?'}</Text>
          <View style={isQueued ? styles.queueNoteBox : styles.warnNoteBox}>
            <Text style={styles.note}>
              {isQueued
                ? 'Đơn đang chờ trong hàng đợi — robot chưa xuất phát nên có thể hủy an toàn ngay.'
                : 'Gửi yêu cầu dừng nhiệm vụ tới BE. Việc hủy không tự mở thùng hoặc thu hồi hàng. Nếu đã đặt hàng vào robot, cần phối hợp người điều phối kiểm tra hàng.'}
            </Text>
          </View>
          <TextInput accessibilityLabel="Lý do hủy nhiệm vụ" placeholder="Nhập lý do hủy" value={reason} onChangeText={setReason}
            multiline maxLength={1000} editable={!busy} style={styles.input} />
          <Text style={styles.count}>{reason.length}/1000</Text>
          {!!error && <Text accessibilityRole="alert" style={styles.danger}>{error}</Text>}
          <TouchableOpacity accessibilityRole="button" disabled={busy || !reason.trim()} style={[styles.submit, (busy || !reason.trim()) && styles.disabled]} onPress={() => { void confirm(); }}>
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.submitText}>Xác nhận gửi yêu cầu hủy</Text>}
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" disabled={busy} style={styles.cancelDismiss} onPress={requestDismiss}><Text style={styles.cancelDismissText}>Tiếp tục giao hàng</Text></TouchableOpacity>
        </>
      )}
    </SwipeableOverlaySheet>
  </View>;
}

const styles = StyleSheet.create({
  section: { gap: 10 },
  outline: { padding: 14, borderRadius: 12, borderWidth: 1, borderColor: '#FCA5A5', backgroundColor: '#FEF2F2', alignItems: 'center' },
  danger: { color: '#b42318', fontSize: 14, fontWeight: '700' },
  note: { fontSize: 13, lineHeight: 20, color: '#334155' },
  queueNoteBox: { backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FDE68A', borderRadius: 10, padding: 12 },
  warnNoteBox: { backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, padding: 12 },
  disabled: { opacity: 0.5 },
  overlay: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.5)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  dialog: { backgroundColor: '#fff', borderRadius: 14, padding: 20, gap: 12, maxWidth: 480, width: '100%' },
  title: { fontSize: 18, fontWeight: '800', color: '#132D41' },
  input: { minHeight: 85, maxHeight: 160, textAlignVertical: 'top', padding: 12, borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, color: '#132D41', backgroundColor: '#F8FAFC' },
  count: { fontSize: 12, textAlign: 'right', color: '#64748b' },
  submit: { backgroundColor: '#b42318', minHeight: 48, justifyContent: 'center', alignItems: 'center', borderRadius: 12, paddingHorizontal: 14 },
  submitText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  cancelDismiss: { minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: '#CBD5E1', alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' },
  cancelDismissText: { color: '#334155', fontSize: 14, fontWeight: '600' },
});
