import type {
  DeliverySosHandover,
  JobStepResponsePayload,
  StaffPhoneQrResponse,
} from '../../api/modules/delivery.api';
import type { JobResponse, JobStepResponse } from '../../api/types';
import { userMessage } from '../../api/userMessage';

export const handoverLabels: Record<DeliverySosHandover['status'], string> = {
  NOT_STARTED: 'Chưa bắt đầu thu hồi',
  RETURNING_TO_SOS: 'Robot đang mang hàng về SOS',
  WAITING_FOR_LOCALIZATION: 'Robot đang chờ xác định lại vị trí',
  AWAITING_SOS_HANDOVER: 'Robot đã đến điểm SOS',
  RECOVERED_AT_SOS: 'Đã thu hồi tại SOS',
  MANUALLY_RECOVERED: 'Đã đối soát và thu hồi thủ công',
  RECOVERY_REQUIRED: 'Cần quản trị viên kiểm tra robot và ngăn hàng',
  CANCELLED: 'Lượt thu hồi đã hủy',
};

export const milestoneLabels: Record<string, string> = {
  PICKED_UP: 'Robot đã nhận hàng từ người gửi',
  RECEIVER_DECLINED: 'Người nhận từ chối nhận hàng',
  RECEIVER_TIMEOUT: 'Quá 30 giây chờ người nhận xác thực',
  DELIVERED: 'Đã bàn giao cho người nhận',
  SOS_ARRIVED: 'Robot đã dừng tại phòng SOS, chờ mở thùng',
  SOS_RECOVERED: 'Nhân viên trực SOS đã thu hồi hàng',
  STEP_TIMEOUT: 'Quá thời gian ở bước',
  STEP_FAILED: 'Gián đoạn ở bước',
  MANUALLY_RECOVERED: 'Đã đối soát và lấy hàng thủ công',
};

function allSteps(job?: JobResponse | null): JobStepResponse[] {
  if (!job) return [];
  if (job.steps && job.steps.length > 0) return job.steps;
  return job.tasks?.flatMap(task => task.steps || []) || [];
}

export function hasSosHandover(job?: JobResponse | null): boolean {
  return allSteps(job).some(s => s.stepCodeSnapshot?.endsWith('_SOS') &&
    (s.jobStepId === job?.selectedJobStepId || !!s.selectedAt || !!s.startedAt));
}

export function isSosRecoveredDelivery(
  job?: JobResponse | null,
  delivery?: { handoverStatus?: string | null } | null,
  handoverStatus?: string | null,
): boolean {
  const status = String(handoverStatus || delivery?.handoverStatus || '').trim().toUpperCase();
  if (status === 'RECOVERED_AT_SOS') return true;
  return allSteps(job).some(s => s.stepCodeSnapshot === 'VERIFY_SOS' && String(s.status || '').toUpperCase() === 'SUCCEEDED');
}

export function openHandoverStep(view: DeliverySosHandover, now: number): boolean {
  return view.status === 'AWAITING_SOS_HANDOVER' && view.jobStatus === 'RUNNING' &&
    !!view.currentJobStepId && Date.parse(view.currentStepExpiresAt || '') > now;
}

/**
 * Backend tự gia hạn cửa sổ 300s tại AUTH_SOS khi thùng còn niêm phong và chưa quá hạn toàn job (2400s),
 * nên không khóa nút theo currentStepExpiresAt ở bước xác nhận mở thùng.
 */
export function canConfirmSosOpen(
  view?: DeliverySosHandover | null,
  responderAccountId?: string | null,
): boolean {
  return Boolean(
    responderAccountId?.trim() &&
    view &&
    view.status === 'AWAITING_SOS_HANDOVER' &&
    view.jobStatus === 'RUNNING' &&
    view.currentStepCode === 'AUTH_SOS' &&
    view.currentJobStepId &&
    view.canConfirmOpen === true,
  );
}

/** @deprecated Backend đã chuyển sang API confirm-open cho bước AUTH_SOS tại phòng SOS. */
export function validSosQr(view: DeliverySosHandover, qr: StaffPhoneQrResponse, now: number): boolean {
  return openHandoverStep(view, now) && view.currentStepCode === 'AUTH_SOS' && view.canRequestQr === true &&
    qr.purpose === 'DELIVERY_SOS' && qr.authJobStepId === view.currentJobStepId &&
    Date.parse(qr.expiresAt) > now && Array.isArray(qr.rows) && qr.rows.length > 0 &&
    qr.rows.every(row => typeof row === 'string' && row.length === qr.rows.length && /^[01]+$/.test(row));
}

export function handoverConfirmation(
  view: DeliverySosHandover,
  job: JobResponse | null,
  now: number,
  responderAccountId?: string | null,
): { label: string; payload: JobStepResponsePayload } | null {
  if (!openHandoverStep(view, now)) return null;
  if (
    job?.assignedStaffAccountId?.trim() &&
    responderAccountId?.trim() &&
    job.assignedStaffAccountId.trim().toLowerCase() !== responderAccountId.trim().toLowerCase()
  ) {
    return null;
  }
  switch (view.currentStepCode) {
    case 'PAYLOAD_SOS': {
      if (job?.jobId !== view.jobId || job.selectedJobStepId !== view.currentJobStepId) return null;
      const step = allSteps(job).find(s => s.jobStepId === view.currentJobStepId);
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

export function describeSosHandoverError(err: unknown): string {
  const detail = err as { message?: string; code?: string; status?: number } | null;
  const combined = `${detail?.code || ''} ${detail?.message || ''}`.toUpperCase();
  const status = detail?.status;

  if (combined.includes('DELIVERY_SOS_STEP_CHANGED') || status === 409) {
    return 'Bước bàn giao tại SOS vừa thay đổi. Đang cập nhật lại trạng thái mới.';
  }
  if (combined.includes('DELIVERY_SOS_ROBOT_NOT_READY')) {
    return 'Robot tạm thời mất kết nối MQTT hoặc chưa sẵn sàng mở khóa. Vui lòng chờ robot kết nối lại.';
  }
  if (
    combined.includes('DELIVERY_SOS_RESPONDER_UNAVAILABLE') ||
    combined.includes('ONLY THE CURRENT SOS ROOM RESPONDER')
  ) {
    return 'Chỉ nhân viên trực SOS đã check-in đúng phòng SOS mới có quyền xác nhận mở ngăn.';
  }
  if (combined.includes('DELIVERY_SOS_HANDOVER_EXPIRED')) {
    return 'Đã hết thời hạn tối đa thu hồi tự động của nhiệm vụ. Cần quản trị viên đối soát thủ công.';
  }
  if (combined.includes('DELIVERY_SOS_HANDOVER_NOT_ACTIVE')) {
    return 'Lượt thu hồi tại SOS hiện không còn ở trạng thái chờ mở ngăn.';
  }
  if (
    combined.includes('DELIVERY_SOS_STAFF_CONFIRMATION_REQUIRED') ||
    combined.includes('DELIVERY_SOS_USE_CONFIRM_OPEN')
  ) {
    return 'Tại phòng SOS không dùng mã QR — nhân viên trực SOS xác nhận mở ngăn trực tiếp trên ứng dụng.';
  }
  if (status === 403) {
    return 'Tài khoản hiện tại không phải nhân viên đang trực phòng SOS cho lượt thu hồi này.';
  }
  if (status === 404) {
    return 'Máy chủ chưa có thông tin thu hồi cho đơn này.';
  }
  return userMessage(err, 'Chưa cập nhật được bàn giao. Vui lòng thử lại.');
}

export function sosResponseKey(stepId: string, actor: string, payload: JobStepResponsePayload): string {
  const body = JSON.stringify(payload);
  let hash = 2166136261;
  for (let i = 0; i < body.length; i++) hash = Math.imul(hash ^ body.charCodeAt(i), 16777619);
  return `sos:${stepId}:${actor}:${(hash >>> 0).toString(16)}`;
}
