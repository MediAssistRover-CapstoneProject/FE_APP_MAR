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

const HANDOVER_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isSosRecoveredDelivery(
  job?: JobResponse | null,
  delivery?: { handoverStatus?: string | null } | null,
  handoverStatus?: string | null,
): boolean {
  const status = String(handoverStatus || delivery?.handoverStatus || '').trim().toUpperCase();
  if (status === 'RECOVERED_AT_SOS') return true;
  return allSteps(job).some(s => s.stepCodeSnapshot === 'VERIFY_SOS' && String(s.status || '').toUpperCase() === 'SUCCEEDED');
}

export function isActiveSosHandoverView(view?: DeliverySosHandover | null): boolean {
  if (!view?.jobId || view.jobStatus !== 'RUNNING') return false;
  return (
    view.status === 'AWAITING_SOS_HANDOVER' ||
    view.status === 'RETURNING_TO_SOS' ||
    view.status === 'WAITING_FOR_LOCALIZATION'
  );
}

/**
 * Phát hiện khoảng 10–12 giây ngay sau khi robot dừng tại phòng SOS và đang phát loa thông báo
 * (`ARRIVAL_SOS` / `SPEAK_ARRIVAL_SOS`) trước khi bước `AUTH_SOS` mở khóa `canConfirmOpen`.
 */
export function isPreparingSosAuthStep(
  view?: DeliverySosHandover | null,
  responderAccountId?: string | null,
): boolean {
  return Boolean(
    responderAccountId?.trim() &&
    view &&
    view.status === 'AWAITING_SOS_HANDOVER' &&
    view.jobStatus === 'RUNNING' &&
    (view.currentStepCode === 'ARRIVAL_SOS' || view.currentStepCode === 'SPEAK_ARRIVAL_SOS'),
  );
}

export function getSosHandoverStageIndex(view?: DeliverySosHandover | null): 1 | 2 | 3 | 4 {
  if (!view) return 1;
  if (view.status === 'RECOVERED_AT_SOS' || view.status === 'MANUALLY_RECOVERED') return 4;
  switch (view.currentStepCode) {
    case 'PAYLOAD_SOS':
      return 2;
    case 'CLOSE_SOS':
    case 'LOCK_SOS':
      return 3;
    case 'VERIFY_SOS':
      return 4;
    default:
      return 1;
  }
}

export function extractSosHandoverJobIdsFromAlerts(
  alerts: Array<{
    status?: string | null;
    notificationType?: string | null;
    dataJson?: Record<string, unknown> | null;
    recipients?: Array<{ accountId?: string | null; account?: { accountId?: string | null } | null }> | null;
  }>,
  currentAccountId?: string | null,
): string[] {
  const actorId = String(currentAccountId || '').trim().toLowerCase();
  if (!actorId || !HANDOVER_UUID_PATTERN.test(actorId)) return [];
  const seen = new Set<string>();
  const result: string[] = [];

  for (const alert of alerts || []) {
    if (!alert) continue;
    const typeUpper = String(alert.notificationType || '').trim().toUpperCase();
    if (typeUpper !== 'DELIVERY_SOS_HANDOVER_ARRIVED') continue;
    const statusUpper = String(alert.status || '').trim().toUpperCase();
    if (statusUpper !== 'OPEN' && statusUpper !== 'ACKNOWLEDGED') continue;
    const recipients = Array.isArray(alert.recipients) ? alert.recipients : [];
    const addressedToActor = recipients.some(r => {
      const rid = String(r?.accountId ?? r?.account?.accountId ?? '').trim().toLowerCase();
      return rid === actorId;
    });
    if (!addressedToActor) continue;
    const rawJobId = alert.dataJson?.job_id ?? alert.dataJson?.jobId;
    const jobId = typeof rawJobId === 'string' ? rawJobId.trim().toLowerCase() : '';
    if (!jobId || !HANDOVER_UUID_PATTERN.test(jobId) || seen.has(jobId)) continue;
    seen.add(jobId);
    result.push(jobId);
  }
  return result;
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
      return { label: 'Đã lấy đủ hàng khỏi thùng', payload: { responseType: 'PAYLOAD_CONFIRMED', data: { confirmed: true, items } } };
    }
    case 'CLOSE_SOS':
      return { label: 'Đóng thùng hàng (Khóa chốt Servo)', payload: { responseType: 'DOOR_CLOSED', data: { closed: true } } };
    case 'VERIFY_SOS':
      return { label: 'Xác nhận thùng đã đóng & khóa chắc', payload: { responseType: 'LOCK_CHECKED', data: { locked: true } } };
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

export interface ReceiverDeclineContext {
  jobId: string;
  authJobStepId: string;
  expectedReceiverAccountId: string;
  expiresAt: string | null;
}

export function getReceiverDeclineContext(params: {
  job?: JobResponse | null;
  delivery?: {
    request?: { serviceRequestId?: string | null } | null;
    expectedReceiverAccountId?: string | null;
    deliveredAt?: string | null;
  } | null;
  accountId?: string | null;
  handover?: DeliverySosHandover | null;
  nowMs?: number;
}): ReceiverDeclineContext | null {
  const { job, delivery, accountId, handover, nowMs } = params;
  const actorId = String(accountId || '').trim().toLowerCase();
  if (!actorId || !HANDOVER_UUID_PATTERN.test(actorId)) return null;
  if (
    !job ||
    job.status !== 'RUNNING' ||
    job.cancelRequestedAt ||
    job.stopRequestedAt ||
    job.stopStatus === 'PENDING' ||
    !job.beOrchestrated ||
    job.schemaVersion !== 3 ||
    hasSosHandover(job)
  ) {
    return null;
  }

  const steps = allSteps(job);
  const step = steps.find(
    (s) =>
      s.jobStepId === job.selectedJobStepId &&
      s.status === 'RUNNING' &&
      !s.interruptionRequestedAt,
  );
  if (
    !step ||
    step.stepCodeSnapshot !== 'AUTH_RECEIVER' ||
    step.stepTypeSnapshot !== 'AUTHENTICATE'
  ) {
    return null;
  }
  const purpose = step.resolvedInputsJson?.purpose;
  if (purpose && purpose !== 'DELIVERY_RECEIVER') return null;

  const handoverMatchesStep = Boolean(
    handover &&
      handover.jobId === job.jobId &&
      handover.currentJobStepId === step.jobStepId,
  );
  if (handoverMatchesStep) {
    if (handover?.canDecline !== true) return null;
  } else {
    const supportsSosBranch = steps.some(
      (s) => s.stepCodeSnapshot === 'PREPARE_SOS' || Boolean(s.stepCodeSnapshot?.endsWith('_SOS')),
    );
    if (!supportsSosBranch) return null;
  }

  const deliveryMatchesJob =
    !delivery?.request?.serviceRequestId ||
    !job.serviceRequestId ||
    delivery.request.serviceRequestId === job.serviceRequestId;
  if (deliveryMatchesJob && delivery?.deliveredAt) return null;

  const rawRuntimeAccount = job.inputJson?.expected_receiver_account_id;
  const runtimeAccount =
    typeof rawRuntimeAccount === 'string' && HANDOVER_UUID_PATTERN.test(rawRuntimeAccount.trim())
      ? rawRuntimeAccount.trim().toLowerCase()
      : null;
  const rawDeliveryAccount = deliveryMatchesJob ? delivery?.expectedReceiverAccountId : null;
  const deliveryAccount =
    typeof rawDeliveryAccount === 'string' && HANDOVER_UUID_PATTERN.test(rawDeliveryAccount.trim())
      ? rawDeliveryAccount.trim().toLowerCase()
      : null;

  if (runtimeAccount && deliveryAccount && runtimeAccount !== deliveryAccount) return null;
  const expectedReceiverAccountId = runtimeAccount || deliveryAccount;
  if (!expectedReceiverAccountId || expectedReceiverAccountId !== actorId) return null;

  let expiresAt: string | null = null;
  if (handoverMatchesStep && handover?.currentStepExpiresAt) {
    expiresAt = handover.currentStepExpiresAt;
  } else if (typeof step.resultJson?.expires_at === 'string' && step.resultJson.expires_at.trim()) {
    expiresAt = step.resultJson.expires_at.trim();
  } else if (typeof step.resultJson?.expiresAt === 'string' && step.resultJson.expiresAt.trim()) {
    expiresAt = step.resultJson.expiresAt.trim();
  } else if (
    step.startedAt &&
    typeof step.timeoutSecSnapshot === 'number' &&
    step.timeoutSecSnapshot > 0
  ) {
    const startedMs = Date.parse(step.startedAt);
    if (Number.isFinite(startedMs)) {
      expiresAt = new Date(startedMs + step.timeoutSecSnapshot * 1000).toISOString();
    }
  }

  if (expiresAt) {
    const expiresMs = Date.parse(expiresAt);
    const now = nowMs ?? Date.now();
    if (Number.isFinite(expiresMs) && expiresMs <= now) return null;
  }

  return {
    jobId: job.jobId,
    authJobStepId: step.jobStepId,
    expectedReceiverAccountId,
    expiresAt,
  };
}

export function validateReceiverDeclineReason(
  raw?: string | null,
): { valid: true; reason: string } | { valid: false; error: string } {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Vui lòng chọn hoặc nhập lý do từ chối nhận hàng.' };
  }
  if (trimmed.length > 500) {
    return { valid: false, error: 'Lý do từ chối không được vượt quá 500 ký tự.' };
  }
  return { valid: true, reason: trimmed };
}

export function describeReceiverDeclineError(err: unknown): string {
  const detail = err as { message?: string; code?: string; status?: number } | null;
  const combined = `${detail?.code || ''} ${detail?.message || ''}`.toUpperCase();
  const status = detail?.status;

  if (
    status === 409 ||
    combined.includes('ĐÃ QUA THỜI ĐIỂM') ||
    combined.includes('STEP')
  ) {
    return 'Đã qua thời điểm có thể từ chối (cửa sổ 30 giây đã kết thúc). Đang cập nhật lại trạng thái đơn.';
  }
  if (status === 403) {
    return 'Chỉ nhân viên nhận hàng được chỉ định mới có quyền từ chối đơn này.';
  }
  if (status === 422) {
    return 'Quy trình của đơn giao hàng này không hỗ trợ từ chối chuyển về SOS.';
  }
  return userMessage(err, 'Chưa gửi được yêu cầu từ chối nhận hàng. Vui lòng thử lại.');
}
