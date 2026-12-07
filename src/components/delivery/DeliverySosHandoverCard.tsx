import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { deliveryApi, type DeliverySosHandover, type StaffPhoneQrResponse } from '../../api/modules/delivery.api';
import { dispatchApi } from '../../api/modules/dispatch.api';
import type { JobResponse } from '../../api/types';
import { userMessage } from '../../api/userMessage';
import { handoverConfirmation, handoverLabels, openHandoverStep, sosResponseKey, validSosQr } from '../../screens/main/deliverySosHandover';
import { StaffQrMatrix } from '../scanning/StaffQrMatrix';
import { qrRejectionMessage } from '../../screens/main/deliveryHandoff';

type Snapshot = { view: DeliverySosHandover; job: JobResponse | null };
const hints: Record<string, string> = {
  AUTH_SOS: 'Nhân viên trực SOS đưa mã QR trên điện thoại trước camera robot.',
  UNLOCK_SOS: 'Chờ robot mở khóa ngăn hàng.',
  PAYLOAD_SOS: 'Đối chiếu danh sách và lấy đủ hàng trước khi xác nhận.',
  CLOSE_SOS: 'Đóng nắp ngăn hàng và rút tay khỏi cơ cấu khóa.',
  LOCK_SOS: 'Chờ robot khóa ngăn hàng.',
  VERIFY_SOS: 'Kiểm tra trực tiếp nắp ngăn hàng đã khóa chắc.',
};

function describeError(err: unknown): string {
  const detail = err as { message?: string; code?: string } | null;
  const qrMessage = qrRejectionMessage(detail?.message) || qrRejectionMessage(detail?.code);
  if (qrMessage) return qrMessage;
  const status = (err as { status?: number })?.status;
  if (status === 404) return 'Máy chủ chưa có thông tin thu hồi cho đơn này.';
  if (status === 403) return 'Tài khoản hiện tại chưa được phép xử lý lượt thu hồi này.';
  return userMessage(err, 'Chưa cập nhật được bàn giao. Vui lòng thử lại.');
}

export function DeliverySosHandoverCard({ jobId, responderAccountId }: { jobId: string; responderAccountId?: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [qr, setQr] = useState<StaffPhoneQrResponse | null>(null);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [accepted, setAccepted] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const generation = useRef(0);
  const pollPending = useRef(false);
  const acting = useRef(false);
  const paused = useRef(false);

  const load = useCallback(async (): Promise<Snapshot> => {
    const view = await deliveryApi.getSosHandover(jobId);
    if (view.jobId !== jobId) throw new Error('Trạng thái bàn giao không khớp với đơn đang mở.');
    const job = responderAccountId && view.currentStepCode === 'PAYLOAD_SOS' && openHandoverStep(view, Date.now())
      ? await dispatchApi.getJobDetail(jobId) : null;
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
      setQr(old => old && validSosQr(next.view, old, Date.now()) ? old : null);
      setNow(Date.now());
      setError('');
      paused.current = ['RECOVERED_AT_SOS', 'CANCELLED'].includes(next.view.status);
    } catch (err) {
      if (request !== generation.current) return;
      setSnapshot(null);
      setQr(null);
      setError(describeError(err));
      paused.current = [403, 404].includes((err as { status?: number })?.status || 0);
    } finally {
      if (request === generation.current) pollPending.current = false;
    }
  }, [load]);

  useEffect(() => {
    void refresh();
    const poll = setInterval(() => { if (!paused.current) void refresh(); }, 4000);
    return () => { generation.current++; pollPending.current = false; clearInterval(poll); };
  }, [refresh]);
  const view = snapshot?.view;
  useEffect(() => {
    if (!view?.currentStepExpiresAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [view?.currentStepExpiresAt]);
  useEffect(() => setActionError(''), [view?.currentJobStepId, view?.status]);
  const confirm = view ? handoverConfirmation(view, snapshot.job, now) : null;
  const scanError = view?.currentStepCode === 'AUTH_SOS' ? qrRejectionMessage(view.errorCode) : null;
  const requestQr = !!view && view.currentStepCode === 'AUTH_SOS' && view.canRequestQr && openHandoverStep(view, now);
  const validQr = view && qr && validSosQr(view, qr, now) ? qr : null;

  const act = async () => {
    if (acting.current || !responderAccountId || !view?.currentJobStepId || (!requestQr && !confirm)) return;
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
      if (!id || id !== view.currentJobStepId || next.view.currentStepCode !== view.currentStepCode || !openHandoverStep(next.view, Date.now()))
        throw new Error('Bước bàn giao đã thay đổi. Vui lòng kiểm tra trạng thái mới.');
      if (requestQr) {
        if (!next.view.canRequestQr) throw new Error('Máy chủ chưa cho phép cấp QR cho tài khoản này.');
        const code = await deliveryApi.issueStaffPhoneQr(jobId);
        if (request !== generation.current) return;
        if (!validSosQr(next.view, code, Date.now())) throw new Error('Mã QR không còn hợp lệ cho bước thu hồi này.');
        setQr(code);
      } else if (confirm) {
        const action = handoverConfirmation(next.view, next.job, Date.now());
        if (!action || JSON.stringify(action.payload) !== JSON.stringify(confirm.payload))
          throw new Error('Danh sách hàng đã thay đổi. Vui lòng đối chiếu lại.');
        await deliveryApi.respondJobStep(id, action.payload, sosResponseKey(id, responderAccountId, action.payload));
        if (request === generation.current) setAccepted(id);
      }
    } catch (err) {
      if (request === generation.current) { setQr(null); setActionError(describeError(err)); }
    } finally {
      if (request === generation.current) {
        acting.current = false;
        setBusy(false);
        void refresh();
      }
    }
  };
  const seconds = view?.currentStepExpiresAt ? Math.max(0, Math.ceil((Date.parse(view.currentStepExpiresAt) - now) / 1000)) : null;
  const button = responderAccountId && view?.currentJobStepId !== accepted &&
    (requestQr ? validQr ? null : 'Hiện mã QR nhận hàng' : confirm?.label);
  return <View style={styles.card}>
    <Text accessibilityRole="header" style={styles.title}>{view ? handoverLabels[view.status] : 'Thu hồi hàng tại SOS'}</Text>
    {!view && !error && <ActivityIndicator />}
    {!!view?.endpointName && <Text style={styles.text}>Điểm thu hồi · {view.endpointName}</Text>}
    {view?.status === 'AWAITING_SOS_HANDOVER' && <Text style={styles.text}>{hints[view.currentStepCode || ''] || 'Đang chờ bước bàn giao tiếp theo.'}</Text>}
    {view?.status === 'RECOVERED_AT_SOS' && <Text style={styles.text}>Nhân viên SOS đã nhận lại hàng sau khi lượt giao cho người nhận hết hạn.</Text>}
    {view?.status === 'AWAITING_SOS_HANDOVER' && seconds !== null && Number.isFinite(seconds) && <Text style={styles.text}>{seconds ? `Bước hiện tại còn ${seconds} giây` : 'Bước đã hết hạn. Đang chờ máy chủ cập nhật.'}</Text>}
    {!!scanError && <Text accessibilityRole="alert" style={styles.error}>{scanError}</Text>}
    {validQr && <View style={styles.qr}><StaffQrMatrix rows={validQr.rows} />
      <Text style={styles.text}>Mã QR còn {Math.ceil((Math.min(Date.parse(validQr.expiresAt), Date.parse(view!.currentStepExpiresAt!)) - now) / 1000)} giây</Text></View>}
    {confirm?.payload.responseType === 'PAYLOAD_CONFIRMED' && confirm.payload.data.items.map((item: any, i: number) =>
      <Text key={i} style={styles.text}>{item.item_name || item.itemName || item.item_code || item.itemCode} · {item.quantity} {item.unit || ''}</Text>)}
    {!!button && <Pressable accessibilityRole="button" disabled={busy} style={styles.button} onPress={act}>
      <Text style={styles.buttonText}>{busy ? 'Đang gửi…' : button}</Text></Pressable>}
    {!!accepted && view?.currentJobStepId === accepted && <Text style={styles.text}>Đã gửi xác nhận. Đang chờ bước tiếp theo.</Text>}
    {!!(error || actionError) && <Text accessibilityRole="alert" style={styles.error}>{error || actionError}</Text>}
    {!!error && <Pressable accessibilityRole="button" onPress={refresh}><Text style={styles.link}>Tải lại</Text></Pressable>}
  </View>;
}

const styles = StyleSheet.create({
  card: { padding: 18, gap: 10, backgroundColor: '#F0F8F8', borderRadius: 16 },
  title: { fontSize: 18, fontWeight: '700', color: '#15394A' },
  text: { fontSize: 15, lineHeight: 21, color: '#315061' },
  qr: { alignSelf: 'center', alignItems: 'center', backgroundColor: 'white', padding: 12, gap: 8 },
  button: { backgroundColor: '#116B76', borderRadius: 10, alignItems: 'center', padding: 13 },
  buttonText: { color: 'white', fontWeight: '700' },
  error: { color: '#9F2626' },
  link: { fontWeight: '700', color: '#0866A0', paddingVertical: 8 },
});
