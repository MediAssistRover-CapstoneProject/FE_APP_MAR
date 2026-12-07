import type { DeliverySosHandover, JobStepResponsePayload, StaffPhoneQrResponse } from '../../api/modules/delivery.api';
import type { JobResponse } from '../../api/types';

export const handoverLabels: Record<DeliverySosHandover['status'], string> = {
  NOT_STARTED: 'Chưa bắt đầu thu hồi',
  RETURNING_TO_SOS: 'Robot đang mang hàng về SOS',
  WAITING_FOR_LOCALIZATION: 'Robot đang chờ xác định lại vị trí',
  AWAITING_SOS_HANDOVER: 'Robot đã đến điểm SOS',
  RECOVERED_AT_SOS: 'Đã thu hồi tại SOS',
  RECOVERY_REQUIRED: 'Cần quản trị viên kiểm tra robot và ngăn hàng',
  CANCELLED: 'Lượt thu hồi đã hủy',
};

export function hasSosHandover(job?: JobResponse | null): boolean {
  return !!job?.steps?.some(s => s.stepCodeSnapshot?.endsWith('_SOS') &&
    (s.jobStepId === job.selectedJobStepId || !!s.selectedAt || !!s.startedAt));
}

export function openHandoverStep(view: DeliverySosHandover, now: number): boolean {
  return view.status === 'AWAITING_SOS_HANDOVER' && view.jobStatus === 'RUNNING' &&
    !!view.currentJobStepId && Date.parse(view.currentStepExpiresAt || '') > now;
}

export function validSosQr(view: DeliverySosHandover, qr: StaffPhoneQrResponse, now: number): boolean {
  return openHandoverStep(view, now) && view.currentStepCode === 'AUTH_SOS' && view.canRequestQr &&
    qr.purpose === 'DELIVERY_SOS' && qr.authJobStepId === view.currentJobStepId &&
    Date.parse(qr.expiresAt) > now && Array.isArray(qr.rows) && qr.rows.length > 0 &&
    qr.rows.every(row => typeof row === 'string' && row.length === qr.rows.length && /^[01]+$/.test(row));
}

export function handoverConfirmation(view: DeliverySosHandover, job: JobResponse | null, now: number):
  { label: string; payload: JobStepResponsePayload } | null {
  if (!openHandoverStep(view, now)) return null;
  switch (view.currentStepCode) {
    case 'PAYLOAD_SOS': {
      if (job?.jobId !== view.jobId || job.selectedJobStepId !== view.currentJobStepId) return null;
      const step = job.steps?.find(s => s.jobStepId === view.currentJobStepId);
      const items = step?.resolvedInputsJson?.items;
      if (step?.stepCodeSnapshot !== 'PAYLOAD_SOS' || step.status !== 'RUNNING' || step.interruptionRequestedAt ||
          !Array.isArray(items) || !items.length) return null;
      return { label: 'Tôi đã lấy đủ hàng', payload: { responseType: 'PAYLOAD_CONFIRMED', data: { confirmed: true, items } } };
    }
    case 'CLOSE_SOS':
      return { label: 'Tôi đã đóng nắp ngăn hàng', payload: { responseType: 'DOOR_CLOSED', data: { closed: true } } };
    case 'VERIFY_SOS':
      return { label: 'Tôi đã kiểm tra ngăn hàng đã khóa', payload: { responseType: 'LOCK_CHECKED', data: { locked: true } } };
    default:
      return null;
  }
}

export function sosResponseKey(stepId: string, actor: string, payload: JobStepResponsePayload): string {
  const body = JSON.stringify(payload);
  let hash = 2166136261;
  for (let i = 0; i < body.length; i++) hash = Math.imul(hash ^ body.charCodeAt(i), 16777619);
  return `sos:${stepId}:${actor}:${(hash >>> 0).toString(16)}`;
}
