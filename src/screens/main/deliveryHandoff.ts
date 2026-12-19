import type {
  AuthVerificationPurpose,
  AuthVerificationResponse,
  DeliveryAuthenticationMethod,
  DeliveryCreateRequest,
  DeliveryResponse,
  JobStepResponsePayload,
} from '../../api/modules/delivery.api';
import type {
  JobResponse,
  JobStepResponse,
  ServiceRequestResponse,
  StaffFaceStatusResponse,
} from '../../api/types';
import { userMessage } from '../../api/userMessage';

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type DeliveryPhase = 'sender' | 'receiver';

export interface DeliveryScanContext {
  jobId: string;
  stepId: string;
  purpose: AuthVerificationPurpose;
  accountId: string;
}

export interface DeliveryFaceAuthContext {
  jobId: string;
  stepId: string;
  purpose: AuthVerificationPurpose;
  phase: DeliveryPhase;
  accountId: string;
  expiresAt?: string;
}

export interface FaceParticipantReadiness {
  role: DeliveryPhase;
  accountId: string;
  status: string;
  avatarVersion?: string | null;
  avatarUrl?: string | null;
  enabled: boolean;
  ready: boolean;
  statusLabel: string;
  guidance: string;
}

export interface DeliveryFaceReadinessEvaluation {
  enabled: boolean;
  ready: boolean;
  sender: FaceParticipantReadiness | null;
  receiver: FaceParticipantReadiness | null;
  summaryMessage: string;
  blockingReason: string | null;
}

export type FaceAuthRuntimeStage =
  | 'NOT_FACE_JOB'
  | 'WAITING_FOR_ROBOT_ARRIVAL'
  | 'WAITING_OTHER_STAFF'
  | 'AWAITING_CAMERA_SCAN'
  | 'MISMATCH'
  | 'EXPIRED'
  | 'VERIFIED'
  | 'FAILED';

export interface FaceAuthRuntimeState {
  stage: FaceAuthRuntimeStage;
  phase: DeliveryPhase;
  purpose: AuthVerificationPurpose;
  authStepId?: string;
  expectedAccountId?: string;
  expectedPersonName: string;
  myTurn: boolean;
  expiresAt?: string | null;
  remainingSeconds: number | null;
  reasonCode?: string | null;
  title: string;
  message: string;
  canRetryRefresh: boolean;
}

function allJobSteps(job?: JobResponse | null): JobStepResponse[] {
  if (!job) return [];
  if (job.steps && job.steps.length > 0) return job.steps;
  return job.tasks?.flatMap(task => task.steps || []) || [];
}

export function receiverTimeoutGuidance(step?: JobStepResponse, canDecline = false): string {
  const timeout = step?.timeoutSecSnapshot;
  const retryWindow = typeof timeout === 'number' && Number.isInteger(timeout) && timeout > 0
    ? `trong ${timeout} giây` : 'trước khi hết thời gian xác thực';
  if (!canDecline) return `Người nhận có thể thử lại ${retryWindow}.`;
  return `Người nhận có thể xác thực ${retryWindow} hoặc từ chối. Nếu từ chối hoặc hết hạn, robot giữ ngăn hàng khóa và quay về phòng SOS.`;
}

export function resolveAuthenticationMethod(mode?: string | null): DeliveryAuthenticationMethod {
  const normalized = String(mode || '').trim().toUpperCase();
  if (normalized === 'FACE' || normalized === 'FACE_VERIFICATION') {
    return 'FACE_VERIFICATION';
  }
  return 'QR_CODE';
}

export function deliveryStageAuthMethod(
  phase: DeliveryPhase,
  jobMethod: DeliveryAuthenticationMethod,
): DeliveryAuthenticationMethod {
  return phase === 'sender' ? 'QR_CODE' : jobMethod;
}

export function jobAuthenticationMethod(
  job?: JobResponse | null,
  delivery?: DeliveryResponse | null,
): DeliveryAuthenticationMethod {
  const deliveryMatchesJob =
    !job ||
    !delivery?.request?.serviceRequestId ||
    !job.serviceRequestId ||
    delivery.request.serviceRequestId === job.serviceRequestId;

  if (deliveryMatchesJob && delivery?.authenticationMethod) {
    return resolveAuthenticationMethod(delivery.authenticationMethod);
  }

  const inputMethod =
    job?.inputJson?.authentication_method ?? job?.inputJson?.authenticationMethod;
  if (typeof inputMethod === 'string' && inputMethod.trim().length > 0) {
    return resolveAuthenticationMethod(inputMethod);
  }

  const authSteps = allJobSteps(job).filter(
    step =>
      step.stepTypeSnapshot === 'AUTHENTICATE' &&
      typeof step.resolvedInputsJson?.method === 'string',
  );
  if (
    authSteps.some(
      step =>
        resolveAuthenticationMethod(String(step.resolvedInputsJson?.method)) ===
        'FACE_VERIFICATION',
    )
  ) {
    return 'FACE_VERIFICATION';
  }
  if (authSteps.length > 0) {
    return resolveAuthenticationMethod(String(authSteps[0].resolvedInputsJson?.method));
  }

  return 'QR_CODE';
}

export function getDeliveryStepLabel(
  stepCode?: string,
  method: DeliveryAuthenticationMethod = 'QR_CODE',
  fallbackType?: string,
): string {
  const isFace = method === 'FACE_VERIFICATION';
  switch (stepCode) {
    case 'MOVE_SENDER':
      return '1. Robot di chuyển đến Điểm lấy hàng (A)';
    case 'AUTH_SENDER':
      return '2. Robot quét mã QR từ điện thoại người gửi (Mở Servo)';
    case 'UNLOCK_SENDER':
      return '3. Robot đang mở khóa Servo ngăn tủ (A)';
    case 'PAYLOAD_SENDER':
      return '4. Đặt hàng vào ngăn tủ & Xác nhận';
    case 'CLOSE_SENDER':
      return '5. Đóng nắp ngăn tủ tại Điểm A';
    case 'LOCK_SENDER':
      return '6. Robot đang khóa Servo ngăn tủ (A)';
    case 'VERIFY_SENDER':
      return '7. Kiểm tra nắp tủ đã khóa chắc (A)';
    case 'MOVE_RECEIVER':
      return '8. Robot vận chuyển đến Điểm nhận hàng (B)';
    case 'AUTH_RECEIVER':
      return isFace
        ? '9. Camera Robot xác thực khuôn mặt người nhận (Mở Servo)'
        : '9. Robot quét mã QR từ điện thoại người nhận (Mở Servo)';
    case 'UNLOCK_RECEIVER':
      return '10. Robot đang mở khóa Servo để lấy hàng (B)';
    case 'PAYLOAD_RECEIVER':
      return '11. Lấy hàng khỏi ngăn tủ & Xác nhận';
    case 'CLOSE_RECEIVER':
      return '12. Đóng nắp ngăn tủ tại Điểm B';
    case 'LOCK_RECEIVER':
      return '13. Robot đang khóa lại Servo (B)';
    case 'VERIFY_RECEIVER':
      return '14. Kiểm tra khóa tủ & Hoàn tất giao nhận';
    case 'ANNOUNCE':
      return '15. Robot thông báo giao hàng thành công';
    default:
      return fallbackType || stepCode || 'Bước thực thi';
  }
}

export function selectedRunningStep(job: JobResponse | null): JobStepResponse | undefined {
  if (job?.status !== 'RUNNING' || !job.selectedJobStepId || job.cancelRequestedAt ||
      job.stopRequestedAt || job.stopStatus === 'PENDING' || job.stopStatus === 'RECOVERY_REQUIRED') return;
  return allJobSteps(job).find(
    step =>
      step.jobStepId === job.selectedJobStepId &&
      step.status === 'RUNNING' &&
      !step.interruptionRequestedAt,
  );
}

export function deliveryPhase(step?: JobStepResponse): DeliveryPhase | undefined {
  if (step?.stepCodeSnapshot?.endsWith('_SOS')) return;
  const purpose = step?.resolvedInputsJson?.purpose;
  if (purpose === 'DELIVERY_SENDER') return 'sender';
  if (purpose === 'DELIVERY_RECEIVER') return 'receiver';
  const code = step?.stepCodeSnapshot;
  if (code?.endsWith('_SENDER')) return 'sender';
  if (code?.endsWith('_RECEIVER')) return 'receiver';
  if (step?.stepTypeSnapshot === 'HANDLE_PAYLOAD') {
    if (step.resolvedInputsJson?.action === 'LOAD') return 'sender';
    if (step.resolvedInputsJson?.action === 'UNLOAD') return 'receiver';
  }
  const prompt = step?.resolvedInputsJson?.prompt_key;
  if (typeof prompt === 'string' && prompt.endsWith('_SENDER')) return 'sender';
  if (typeof prompt === 'string' && prompt.endsWith('_RECEIVER')) return 'receiver';
}

export function expectedDeliveryAccount(
  job: JobResponse | null,
  phase?: DeliveryPhase,
  delivery?: DeliveryResponse | null,
): string | undefined {
  if (!job || !phase) return;
  const runtimeAccount = job.inputJson?.[`expected_${phase}_account_id`];
  const assignedAccount =
    delivery?.request?.serviceRequestId === job.serviceRequestId
      ? phase === 'sender'
        ? delivery?.expectedSenderAccountId
        : delivery?.expectedReceiverAccountId
      : undefined;
  if (typeof runtimeAccount === 'string' && UUID_PATTERN.test(runtimeAccount)) {
    if (assignedAccount && runtimeAccount.toLowerCase() !== assignedAccount.toLowerCase()) return;
    return runtimeAccount.toLowerCase();
  }
  if (assignedAccount && UUID_PATTERN.test(assignedAccount)) return assignedAccount.toLowerCase();
}

export function scanContext(
  job: JobResponse | null,
  accountId?: string,
  delivery?: DeliveryResponse,
): DeliveryScanContext | undefined {
  const step = selectedRunningStep(job);
  const phase = deliveryPhase(step);
  if (!job || !step || !phase || !accountId || job.schemaVersion !== 3 || !job.beOrchestrated) return;
  const deliveryMatchesJob =
    !delivery?.request?.serviceRequestId || delivery.request.serviceRequestId === job.serviceRequestId;
  if (
    phase !== 'sender' &&
    ((deliveryMatchesJob && delivery?.authenticationMethod === 'FACE_VERIFICATION') ||
      job.inputJson?.authentication_method === 'FACE_VERIFICATION')
  ) {
    return;
  }
  const purpose = phase === 'sender' ? 'DELIVERY_SENDER' : 'DELIVERY_RECEIVER';
  if (
    step.stepTypeSnapshot !== 'AUTHENTICATE' ||
    step.resolvedInputsJson?.method !== 'QR_CODE' ||
    (step.resolvedInputsJson?.purpose != null && step.resolvedInputsJson.purpose !== purpose) ||
    expectedDeliveryAccount(job, phase, delivery) !== accountId.toLowerCase()
  ) {
    return;
  }
  return { jobId: job.jobId, stepId: step.jobStepId, purpose, accountId };
}

export function faceAuthContext(
  job: JobResponse | null,
  accountId?: string,
  delivery?: DeliveryResponse,
): DeliveryFaceAuthContext | undefined {
  const step = selectedRunningStep(job);
  const phase = deliveryPhase(step);
  if (
    !job ||
    !step ||
    phase !== 'receiver' ||
    !accountId ||
    job.schemaVersion !== 3 ||
    !job.beOrchestrated
  ) {
    return;
  }
  const deliveryMatchesJob =
    !delivery?.request?.serviceRequestId || delivery.request.serviceRequestId === job.serviceRequestId;
  if (
    (deliveryMatchesJob && delivery?.authenticationMethod === 'QR_CODE') ||
    job.inputJson?.authentication_method === 'QR_CODE'
  ) {
    return;
  }
  const purpose: AuthVerificationPurpose = 'DELIVERY_RECEIVER';
  if (
    step.stepTypeSnapshot !== 'AUTHENTICATE' ||
    step.resolvedInputsJson?.method !== 'FACE_VERIFICATION' ||
    (step.resolvedInputsJson?.purpose != null && step.resolvedInputsJson.purpose !== purpose) ||
    expectedDeliveryAccount(job, phase, delivery) !== accountId.toLowerCase()
  ) {
    return;
  }
  const expiresAt = typeof step.resultJson?.expires_at === 'string' ? step.resultJson.expires_at : undefined;
  return {
    jobId: job.jobId,
    stepId: step.jobStepId,
    purpose,
    phase,
    accountId,
    expiresAt,
  };
}

export function isCurrentStepFaceStage(
  job?: JobResponse | null,
  delivery?: DeliveryResponse | null,
): boolean {
  if (!job || jobAuthenticationMethod(job, delivery) !== 'FACE_VERIFICATION') {
    return false;
  }
  const allSteps = allJobSteps(job);
  const selectedStep =
    (job.selectedJobStepId
      ? allSteps.find(step => step.jobStepId === job.selectedJobStepId)
      : undefined) || selectedRunningStep(job);

  if (selectedStep) {
    if (
      selectedStep.stepTypeSnapshot === 'AUTHENTICATE' &&
      selectedStep.resolvedInputsJson?.method === 'FACE_VERIFICATION'
    ) {
      return true;
    }
    const stepPhase = deliveryPhase(selectedStep);
    if (stepPhase === 'sender') {
      return false;
    }
    if (stepPhase === 'receiver' || selectedStep.stepCodeSnapshot === 'ANNOUNCE') {
      return true;
    }
  }

  return Boolean(delivery?.pickedUpAt);
}

export function verificationMatches(result: AuthVerificationResponse, context: DeliveryScanContext): boolean {
  return result.method === 'QR_CODE' &&
    result.jobId === context.jobId &&
    result.authJobStepId === context.stepId &&
    result.purpose === context.purpose &&
    result.actorAccountId?.toLowerCase() === context.accountId.toLowerCase();
}

/**
 * Kiểm tra bước xác thực (`AUTH_SENDER` / `AUTH_RECEIVER`) đã hoàn tất thành công trên BE chưa.
 * Fail-closed: từ chối nếu nhiệm vụ đã hủy, thất bại, gián đoạn, sai mục đích/phương thức/tài khoản hoặc bước chưa `SUCCEEDED`.
 */
export function isAuthStepCompleted(
  job?: JobResponse | null,
  authStepId?: string,
  expectedPurpose?: AuthVerificationPurpose,
  expectedMethod?: DeliveryAuthenticationMethod,
  expectedActorAccountId?: string,
): boolean {
  if (!job || !authStepId || job.status !== 'RUNNING' || job.cancelRequestedAt) {
    return false;
  }
  const allSteps = allJobSteps(job);
  const authStep = allSteps.find(step => step.jobStepId === authStepId);
  if (!authStep || authStep.interruptionRequestedAt) {
    return false;
  }
  if (
    expectedPurpose &&
    authStep.resolvedInputsJson?.purpose != null &&
    authStep.resolvedInputsJson.purpose !== expectedPurpose
  ) {
    return false;
  }
  if (
    expectedPurpose &&
    authStep.resultJson?.purpose != null &&
    authStep.resultJson.purpose !== expectedPurpose
  ) {
    return false;
  }
  if (expectedMethod && authStep.resolvedInputsJson?.method !== expectedMethod) {
    return false;
  }
  if (authStep.resultJson?.verified === false) {
    return false;
  }
  if (expectedActorAccountId) {
    const expectedLower = expectedActorAccountId.toLowerCase();
    const resultActor =
      typeof authStep.resultJson?.actor_account_id === 'string'
        ? authStep.resultJson.actor_account_id.toLowerCase()
        : '';
    if (resultActor && resultActor !== expectedLower) {
      return false;
    }
    const stepPhase = deliveryPhase(authStep);
    const assignedForStep = expectedDeliveryAccount(job, stepPhase);
    if (assignedForStep && assignedForStep !== expectedLower) {
      return false;
    }
  }
  return authStep.status === 'SUCCEEDED';
}

function enrollmentReasonDetail(reason?: string | null): string | null {
  switch (String(reason || '').trim().toUpperCase()) {
    case 'FACE_TOO_SMALL':
      return 'Khuôn mặt trong ảnh quá nhỏ';
    case 'FACE_TOO_BLURRY':
      return 'Ảnh bị mờ hoặc mất nét';
    case 'INVALID_FACE_FEATURE':
      return 'Không trích xuất được đặc trưng khuôn mặt rõ nét';
    case 'NO_FACE':
      return 'Không phát hiện thấy khuôn mặt trong ảnh';
    case 'MULTIPLE_FACES':
      return 'Ảnh có nhiều hơn một khuôn mặt';
    case 'LOW_QUALITY':
      return 'Chất lượng ảnh chưa đạt (thiếu sáng hoặc bị che khuất)';
    default:
      return null;
  }
}

export function evaluateStaffFaceParticipant(
  role: DeliveryPhase,
  expectedAccountId?: string | null,
  statusRes?: StaffFaceStatusResponse | null,
  fetchError?: string | null,
): FaceParticipantReadiness | null {
  const normalizedId = (expectedAccountId || '').trim().toLowerCase();
  if (!UUID_PATTERN.test(normalizedId)) return null;
  const roleLabel = role === 'sender' ? 'Người gửi' : 'Người nhận';

  if (fetchError && !statusRes) {
    return {
      role,
      accountId: normalizedId,
      status: 'ERROR',
      avatarVersion: null,
      avatarUrl: null,
      enabled: true,
      ready: false,
      statusLabel: 'Lỗi kiểm tra',
      guidance: fetchError,
    };
  }

  if (!statusRes) return null;

  const returnedId = (statusRes.accountId || '').trim().toLowerCase();
  if (returnedId !== normalizedId) {
    return {
      role,
      accountId: normalizedId,
      status: 'ACCOUNT_MISMATCH',
      avatarVersion: statusRes.avatarVersion ?? null,
      avatarUrl: statusRes.avatarUrl ?? null,
      enabled: Boolean(statusRes.enabled),
      ready: false,
      statusLabel: 'Lệch tài khoản',
      guidance: `Trạng thái khuôn mặt của ${roleLabel.toLowerCase()} không khớp với tài khoản đã chọn. Vui lòng làm mới.`,
    };
  }

  const rawStatus = String(statusRes.status || '').trim().toUpperCase() || 'MISSING';
  const enabled = Boolean(statusRes.enabled);
  const hasAvatar = Boolean(statusRes.avatarUrl && String(statusRes.avatarUrl).trim().length > 0);
  const avatarVersion = statusRes.avatarVersion ? String(statusRes.avatarVersion).trim() : null;
  const ready = Boolean(enabled && rawStatus === 'READY' && hasAvatar && avatarVersion);

  if (rawStatus === 'READY') {
    if (!hasAvatar || !avatarVersion) {
      return {
        role,
        accountId: normalizedId,
        status: rawStatus,
        avatarVersion,
        avatarUrl: statusRes.avatarUrl ?? null,
        enabled,
        ready: false,
        statusLabel: 'Thiếu ảnh / phiên bản',
        guidance: `${roleLabel} có trạng thái READY nhưng thiếu avatar hoặc revision hợp lệ. Cần tải lại ảnh đại diện và nhờ Admin duyệt.`,
      };
    }
    return {
      role,
      accountId: normalizedId,
      status: rawStatus,
      avatarVersion,
      avatarUrl: statusRes.avatarUrl ?? null,
      enabled,
      ready: enabled,
      statusLabel: 'Đã duyệt',
      guidance: enabled
        ? `${roleLabel} đã sẵn sàng xác thực khuôn mặt.`
        : `Ảnh đã duyệt, nhưng xác thực khuôn mặt đang tắt trên máy chủ.`,
    };
  }

  const invalidReason = enrollmentReasonDetail(statusRes.reason);
  const statusMeta: Record<string, { label: string; guidance: string }> = {
    PENDING: {
      label: 'Chờ Admin duyệt',
      guidance: `${roleLabel} đã có ảnh đại diện, cần Admin duyệt trên trang quản trị trước khi tạo đơn khuôn mặt.`,
    },
    MISSING: {
      label: 'Chưa có ảnh đại diện',
      guidance: `${roleLabel} chưa tải ảnh đại diện lên hồ sơ. Cần cập nhật ảnh rõ 1 khuôn mặt rồi nhờ Admin duyệt.`,
    },
    INVALID: {
      label: 'Ảnh không đạt chuẩn',
      guidance: invalidReason
        ? `Ảnh đại diện của ${roleLabel.toLowerCase()} không đạt (${invalidReason}). Hãy tải ảnh mới và nhờ Admin duyệt lại.`
        : `Ảnh đại diện của ${roleLabel.toLowerCase()} không đạt kiểm tra AI (cần 1 khuôn mặt rõ, <= 2 MiB). Hãy tải ảnh mới và nhờ Admin duyệt lại.`,
    },
    REJECTED: {
      label: 'Ảnh bị từ chối',
      guidance: `Ảnh đại diện của ${roleLabel.toLowerCase()} đã bị Admin từ chối. Hãy cập nhật ảnh mới và chờ Admin duyệt lại.`,
    },
  };

  const mapped = statusMeta[rawStatus];
  return {
    role,
    accountId: normalizedId,
    status: rawStatus,
    avatarVersion,
    avatarUrl: statusRes.avatarUrl ?? null,
    enabled,
    ready: false,
    statusLabel: mapped ? mapped.label : `Chưa sẵn sàng (${rawStatus})`,
    guidance: mapped
      ? mapped.guidance
      : `${roleLabel} chưa đủ điều kiện tạo đơn xác thực khuôn mặt.`,
  };
}

export function evaluateDeliveryFaceReadiness(input: {
  senderAccountId?: string | null;
  receiverAccountId?: string | null;
  senderStatus?: StaffFaceStatusResponse | null;
  receiverStatus?: StaffFaceStatusResponse | null;
  senderError?: string | null;
  receiverError?: string | null;
}): DeliveryFaceReadinessEvaluation {
  const receiver = evaluateStaffFaceParticipant(
    'receiver',
    input.receiverAccountId,
    input.receiverStatus,
    input.receiverError,
  );

  const featureDisabled = input.receiverStatus?.enabled === false;
  const enabled = !featureDisabled;

  const receiverMissingId = !input.receiverAccountId || !UUID_PATTERN.test(input.receiverAccountId.trim());

  if (receiverMissingId) {
    const reason = 'Chọn nhân viên nhận hàng đang trực để kiểm tra trạng thái khuôn mặt.';
    return {
      enabled,
      ready: false,
      sender: null,
      receiver: null,
      summaryMessage: reason,
      blockingReason: reason,
    };
  }

  if (featureDisabled) {
    const reason =
      'Xác thực khuôn mặt hiện đang tắt trên máy chủ (FACE_ENABLED=false). Hãy chuyển sang QR hoặc liên hệ Quản trị viên.';
    return {
      enabled: false,
      ready: false,
      sender: null,
      receiver,
      summaryMessage: reason,
      blockingReason: reason,
    };
  }

  if (!receiver) {
    const reason = 'Đang hoặc chưa tải trạng thái khuôn mặt của người nhận. Bấm làm mới để kiểm tra.';
    return {
      enabled,
      ready: false,
      sender: null,
      receiver: null,
      summaryMessage: reason,
      blockingReason: reason,
    };
  }

  if (!receiver.ready) {
    const blockingReason =
      receiver.status === 'ERROR'
        ? `Không kiểm tra được trạng thái khuôn mặt người nhận từ máy chủ: ${receiver.guidance}`
        : `Chưa đủ điều kiện giao hàng khuôn mặt: Người nhận (${receiver.statusLabel}). Chỉ người nhận cần avatar READY do Admin duyệt (người giao dùng mã QR).`;
    return {
      enabled: receiver.enabled,
      ready: false,
      sender: null,
      receiver,
      summaryMessage: blockingReason,
      blockingReason,
    };
  }

  return {
    enabled: true,
    ready: true,
    sender: null,
    receiver,
    summaryMessage:
      'Người nhận đã được duyệt khuôn mặt (READY). Người giao sẽ hiển thị mã QR tại Điểm A; người nhận xác thực khuôn mặt tại Điểm B.',
    blockingReason: null,
  };
}

export async function loadPairFaceReadiness(params: {
  senderAccountId?: string | null;
  receiverAccountId?: string | null;
  fetchFaceStatus: (accountId: string) => Promise<StaffFaceStatusResponse>;
  stillCurrent?: () => boolean;
}): Promise<{
  senderStatus: StaffFaceStatusResponse | null;
  receiverStatus: StaffFaceStatusResponse | null;
  evaluation: DeliveryFaceReadinessEvaluation;
  stale: boolean;
}> {
  const isCurrent = params.stillCurrent ?? (() => true);
  const senderId = (params.senderAccountId || '').trim().toLowerCase();
  const receiverId = (params.receiverAccountId || '').trim().toLowerCase();
  const hasSender = UUID_PATTERN.test(senderId);
  const hasReceiver = UUID_PATTERN.test(receiverId);

  const receiverRes = hasReceiver
    ? await params.fetchFaceStatus(receiverId).then(
        data => ({ ok: true as const, data }),
        err => ({
          ok: false as const,
          error: userMessage(err, 'Không đọc được trạng thái khuôn mặt.'),
        }),
      )
    : null;

  const receiverStatus = receiverRes && receiverRes.ok ? receiverRes.data : null;
  const receiverError = receiverRes && !receiverRes.ok ? receiverRes.error : null;

  const evaluation = evaluateDeliveryFaceReadiness({
    senderAccountId: hasSender ? senderId : null,
    receiverAccountId: hasReceiver ? receiverId : null,
    senderStatus: null,
    receiverStatus,
    senderError: null,
    receiverError,
  });

  return {
    senderStatus: null,
    receiverStatus,
    evaluation,
    stale: !isCurrent(),
  };
}

export function qrRejectionMessage(reason: unknown): string | null {
  if (typeof reason !== 'string') return null;
  switch (reason.trim().toUpperCase()) {
    case 'STAFF_QR_NOT_ACCEPTED':
    case 'QR PROOF IS INVALID':
    case 'QR PROOF CLAIMS DO NOT MATCH THE CHALLENGE':
      return 'Mã QR không hợp lệ. Vui lòng kiểm tra mã của đúng đơn rồi thử lại.';
    case 'QR PROOF IS OUTSIDE THIS JOB':
    case 'QR SCAN IS OUTSIDE THE ACTIVE AUTHENTICATE STEP':
      return 'Mã QR thuộc đơn hoặc bước xác thực khác.';
    case 'QR PROOF HAS EXPIRED':
    case 'STAFF PHONE QR EXPIRED':
    case 'QR AUTHENTICATION WINDOW HAS EXPIRED':
      return 'Mã QR đã hết hạn. Vui lòng kiểm tra bước hiện tại.';
    case 'QR CHALLENGE BELONGS TO ANOTHER STAFF ACCOUNT':
      return 'Mã QR thuộc tài khoản nhân viên khác.';
    case 'QR PROOF HAS ALREADY BEEN USED':
    case 'QR PROOF HAS ALREADY BEEN USED BY ANOTHER ACCOUNT':
      return 'Mã QR này đã được sử dụng.';
    case 'QR CHALLENGE IS NO LONGER ACTIVE':
      return 'Phiên quét QR đã kết thúc.';
    case 'ONLY THE ON-DUTY SOS RESPONDER CAN OBTAIN THIS QR':
      return 'Chỉ nhân viên được phân công đang trực phòng SOS mới lấy được mã QR này.';
    case 'QR_CAMERA_ROBOT_NOT_READY':
      return 'Camera quét QR của robot chưa sẵn sàng.';
    default:
      return null;
  }
}

export function qrStepFeedback(step?: JobStepResponse): string | null {
  if (step?.stepTypeSnapshot !== 'AUTHENTICATE' || step.status === 'SUCCEEDED' ||
      step.resolvedInputsJson?.method !== 'QR_CODE') return null;
  const reasons = [step.resultJson?.reason, step.resultJson?.error_code,
    step.errorDetailsJson?.reason, step.errorDetailsJson?.message, step.errorCode];
  for (const reason of reasons) {
    const message = qrRejectionMessage(reason);
    if (message) return message;
  }
  return step.resultJson?.verified === false ? 'Máy chủ chưa xác thực được mã QR này.' : null;
}

function faceFailureReasonLabel(reasonCode?: string | null): string | null {
  switch (String(reasonCode || '').trim().toUpperCase()) {
    case 'NO_MATCH':
      return 'Khuôn mặt trước camera robot không khớp với nhân viên được phân công.';
    case 'NO_FACE':
      return 'Camera robot chưa phát hiện thấy khuôn mặt rõ trong khung hình.';
    case 'MULTIPLE_FACES':
      return 'Camera robot phát hiện nhiều hơn một khuôn mặt. Chỉ nhân viên được phân công đứng trước camera.';
    case 'LOW_QUALITY':
      return 'Hình ảnh từ camera robot bị mờ hoặc thiếu sáng. Hãy đứng thẳng và đủ sáng.';
    case 'FACE_AI_UNAVAILABLE':
      return 'Dịch vụ nhận diện khuôn mặt tạm thời không phản hồi. Hãy thử đứng lại trước camera hoặc liên hệ quản trị viên.';
    case 'FACE_AVATAR_CHANGED':
      return 'Ảnh đại diện hoặc phiên bản khuôn mặt đã thay đổi. Quyền xác thực cũ không còn hiệu lực.';
    case 'FACE_SESSION_EXPIRED_OR_CHANGED':
      return 'Phiên xác thực khuôn mặt đã hết hạn (tối đa 120 giây) hoặc robot đã kết nối lại.';
    case 'FACE_ROBOT_NOT_READY':
      return 'Robot hiện chưa bật hoặc chưa hỗ trợ xác thực khuôn mặt (`staff-face-verify-v1`).';
    default:
      return null;
  }
}

export function evaluateFaceAuthRuntimeState(input: {
  job?: JobResponse | null;
  delivery?: DeliveryResponse | null;
  currentAccountId?: string | null;
  trackedAuthStepId?: string | null;
  trackedPurpose?: AuthVerificationPurpose | null;
  nowMs?: number;
}): FaceAuthRuntimeState {
  const nowMs = input.nowMs ?? Date.now();
  const job = input.job ?? null;
  const delivery = input.delivery;
  const method = jobAuthenticationMethod(job, delivery);

  if (
    !job ||
    method !== 'FACE_VERIFICATION' ||
    (!input.trackedAuthStepId &&
      input.trackedPurpose !== 'DELIVERY_RECEIVER' &&
      !isCurrentStepFaceStage(job, delivery))
  ) {
    return {
      stage: 'NOT_FACE_JOB',
      phase: 'receiver',
      purpose: 'DELIVERY_RECEIVER',
      expectedPersonName: '',
      myTurn: false,
      remainingSeconds: null,
      title: '',
      message: '',
      canRetryRefresh: false,
    };
  }

  const allSteps = allJobSteps(job);
  const runningStep = selectedRunningStep(job);
  const faceAuthSteps = allSteps.filter(
    step =>
      step.stepTypeSnapshot === 'AUTHENTICATE' &&
      step.resolvedInputsJson?.method === 'FACE_VERIFICATION' &&
      step.resolvedInputsJson?.purpose !== 'DELIVERY_SENDER',
  );

  let authStep: JobStepResponse | undefined;
  if (input.trackedAuthStepId) {
    authStep = allSteps.find(step => step.jobStepId === input.trackedAuthStepId);
  }
  if (
    !authStep &&
    runningStep?.stepTypeSnapshot === 'AUTHENTICATE' &&
    runningStep.resolvedInputsJson?.method === 'FACE_VERIFICATION' &&
    runningStep.resolvedInputsJson?.purpose !== 'DELIVERY_SENDER'
  ) {
    authStep = runningStep;
  }
  if (!authStep) {
    authStep = faceAuthSteps.find(
      step => step.resolvedInputsJson?.purpose === 'DELIVERY_RECEIVER',
    );
  }
  if (!authStep) {
    authStep =
      faceAuthSteps.find(step => step.status === 'RUNNING') ||
      faceAuthSteps.find(step => step.status === 'FAILED') ||
      faceAuthSteps.find(step => step.status === 'PENDING') ||
      faceAuthSteps[faceAuthSteps.length - 1];
  }

  const phase: DeliveryPhase = 'receiver';
  const purpose: AuthVerificationPurpose = 'DELIVERY_RECEIVER';

  const expectedAccountId = expectedDeliveryAccount(job, phase, delivery);
  const myTurn =
    !expectedAccountId ||
    Boolean(input.currentAccountId && expectedAccountId === input.currentAccountId.toLowerCase());
  const expectedPersonName = myTurn
    ? 'Bạn (Người nhận hàng)'
    : delivery?.recipientName || 'Nhân viên nhận hàng';

  const started = Date.parse(authStep?.startedAt || '');
  const timeout = authStep?.timeoutSecSnapshot;
  const expiresAt = typeof authStep?.resultJson?.expires_at === 'string' ? authStep.resultJson.expires_at
    : Number.isFinite(started) && typeof timeout === 'number' && timeout > 0
      ? new Date(started + timeout * 1000).toISOString() : null;
  const expiresMs = expiresAt ? Date.parse(expiresAt) : NaN;
  const remainingSeconds = Number.isFinite(expiresMs)
    ? Math.max(0, Math.ceil((expiresMs - nowMs) / 1000))
    : null;

  const reasonCodeRaw =
    (typeof authStep?.resultJson?.reason === 'string' && authStep.resultJson.reason) ||
    (typeof authStep?.resultJson?.error_code === 'string' && authStep.resultJson.error_code) ||
    (typeof authStep?.errorDetailsJson?.reason === 'string' && authStep.errorDetailsJson.reason) ||
    authStep?.errorCode ||
    job.errorCode ||
    null;
  const reasonCode = reasonCodeRaw ? String(reasonCodeRaw).trim().toUpperCase() : null;
  const failureDetail = faceFailureReasonLabel(reasonCode) || job.failureReason || null;

  const targetAuthStepId = authStep?.jobStepId || input.trackedAuthStepId || undefined;
  const isVerifiedFromBe = Boolean(
    targetAuthStepId &&
      isAuthStepCompleted(
        job,
        targetAuthStepId,
        purpose,
        'FACE_VERIFICATION',
        expectedAccountId || input.currentAccountId || undefined,
      ),
  );

  if (isVerifiedFromBe) {
    return {
      stage: 'VERIFIED',
      phase,
      purpose,
      authStepId: targetAuthStepId,
      expectedAccountId,
      expectedPersonName,
      myTurn,
      expiresAt,
      remainingSeconds,
      reasonCode,
      title: 'Đã xác thực khuôn mặt người nhận',
      message: 'Máy chủ đã xác nhận khuôn mặt khớp và cấp quyền mở khóa ngăn hàng.',
      canRetryRefresh: true,
    };
  }

  const expiredByCode =
    reasonCode === 'FACE_SESSION_EXPIRED_OR_CHANGED' ||
    reasonCode === 'EXPIRED' ||
    reasonCode === 'STEP_TIMEOUT' ||
    reasonCode === 'TIMEOUT';
  const mismatchCode =
    reasonCode === 'NO_MATCH' ||
    reasonCode === 'NO_FACE' ||
    reasonCode === 'MULTIPLE_FACES' ||
    reasonCode === 'LOW_QUALITY' ||
    reasonCode === 'FACE_AVATAR_CHANGED' ||
    reasonCode === 'FACE_AI_UNAVAILABLE';

  const stepOrJobFailed =
    authStep?.status === 'FAILED' ||
    Boolean(job.cancelRequestedAt) ||
    ['FAILED', 'CANCELLED', 'RECOVERY_REQUIRED'].includes(job.status);

  const hasSosBranch = allSteps.some(
    step => step.stepCodeSnapshot === 'PREPARE_SOS' || Boolean(step.stepCodeSnapshot?.endsWith('_SOS')),
  );

  if (stepOrJobFailed) {
    if (expiredByCode || (remainingSeconds !== null && remainingSeconds <= 0)) {
      return {
        stage: 'EXPIRED',
        phase,
        purpose,
        authStepId: targetAuthStepId,
        expectedAccountId,
        expectedPersonName,
        myTurn,
        expiresAt,
        remainingSeconds: 0,
        reasonCode,
        title: 'Phiên quét khuôn mặt đã hết hạn',
        message:
          (failureDetail || 'Quá thời hạn xác thực khuôn mặt.') +
          (hasSosBranch
            ? ' Ngăn hàng vẫn khóa và robot tự mang hàng về phòng SOS.'
            : ' Ngăn hàng vẫn khóa và không tự chuyển sang QR.'),
        canRetryRefresh: true,
      };
    }

    if (mismatchCode) {
      return {
        stage: 'MISMATCH',
        phase,
        purpose,
        authStepId: targetAuthStepId,
        expectedAccountId,
        expectedPersonName,
        myTurn,
        expiresAt,
        remainingSeconds,
        reasonCode,
        title: 'Không khớp / Chưa nhận diện được khuôn mặt',
        message:
          (failureDetail || 'Xác thực khuôn mặt không thành công.') +
          ' Ngăn hàng vẫn khóa và đơn vẫn giữ phương thức khuôn mặt (không tự chuyển sang QR).',
        canRetryRefresh: true,
      };
    }

    return {
      stage: 'FAILED',
      phase,
      purpose,
      authStepId: targetAuthStepId,
      expectedAccountId,
      expectedPersonName,
      myTurn,
      expiresAt,
      remainingSeconds,
      reasonCode,
      title:
        job.cancelRequestedAt || job.status === 'CANCELLED'
          ? 'Nhiệm vụ đã bị hủy'
          : 'Bước xác thực khuôn mặt không thành công',
      message:
        (failureDetail || 'Không thể tiếp tục xác thực khuôn mặt cho nhiệm vụ này.') +
        ' Ngăn hàng vẫn khóa và không tự chuyển sang QR.',
      canRetryRefresh: true,
    };
  }

  const stepIsActiveFaceAuth =
    runningStep &&
    runningStep.stepTypeSnapshot === 'AUTHENTICATE' &&
    runningStep.resolvedInputsJson?.method === 'FACE_VERIFICATION' &&
    (!input.trackedAuthStepId || runningStep.jobStepId === input.trackedAuthStepId);

  if (stepIsActiveFaceAuth) {
    if (!myTurn) {
      return {
        stage: 'WAITING_OTHER_STAFF',
        phase,
        purpose,
        authStepId: runningStep.jobStepId,
        expectedAccountId,
        expectedPersonName,
        myTurn: false,
        expiresAt,
        remainingSeconds,
        reasonCode,
        title: `Đang chờ ${expectedPersonName} xác thực khuôn mặt`,
        message: `Camera robot tại Điểm giao hàng (B) đang chờ đúng ${expectedPersonName} đứng trước robot để xác thực.`,
        canRetryRefresh: true,
      };
    }

    if (remainingSeconds !== null && remainingSeconds <= 0) {
      return {
        stage: 'EXPIRED',
        phase,
        purpose,
        authStepId: runningStep.jobStepId,
        expectedAccountId,
        expectedPersonName,
        myTurn: true,
        expiresAt,
        remainingSeconds: 0,
        reasonCode,
        title: 'Cửa sổ quét khuôn mặt đã hết hạn',
        message: hasSosBranch
          ? 'Thời gian xác thực đã hết. Robot giữ ngăn hàng khóa và tự mang hàng về phòng SOS.'
          : 'Thời gian xác thực đã hết. Đang chờ máy chủ cập nhật trạng thái bước. Ngăn hàng vẫn khóa và không tự chuyển sang QR.',
        canRetryRefresh: true,
      };
    }

    if (runningStep.resultJson?.verified === false || mismatchCode) {
      return {
        stage: 'MISMATCH',
        phase,
        purpose,
        authStepId: runningStep.jobStepId,
        expectedAccountId,
        expectedPersonName,
        myTurn: true,
        expiresAt,
        remainingSeconds,
        reasonCode,
        title: reasonCode === 'NO_MATCH' ? 'Khuôn mặt chưa khớp' : 'Chưa xác thực được khuôn mặt',
        message:
          (failureDetail || 'Camera robot chưa xác nhận khớp khuôn mặt.') +
          ' Giữ 1 khuôn mặt rõ nét trước camera robot khi robot đứng yên (không tự chuyển sang QR).',
        canRetryRefresh: true,
      };
    }

    return {
      stage: 'AWAITING_CAMERA_SCAN',
      phase,
      purpose,
      authStepId: runningStep.jobStepId,
      expectedAccountId,
      expectedPersonName,
      myTurn: true,
      expiresAt,
      remainingSeconds,
      reasonCode,
      title: `Camera Robot đang chờ quét khuôn mặt (${expectedPersonName})`,
      message: `Hãy để ${expectedPersonName} đứng yên trước Camera của Robot tại Điểm giao hàng (B). Sau khi máy chủ xác thực thành công, Servo mới mở khóa (không dùng QR).`,
      canRetryRefresh: true,
    };
  }

  return {
    stage: 'WAITING_FOR_ROBOT_ARRIVAL',
    phase,
    purpose,
    authStepId: targetAuthStepId,
    expectedAccountId,
    expectedPersonName,
    myTurn,
    expiresAt,
    remainingSeconds,
    reasonCode,
    title: 'Chờ Robot tới Điểm B để bật Camera xác thực khuôn mặt',
    message: `Người cần đứng trước Camera Robot ở chặng này: ${expectedPersonName}. Đơn sử dụng xác thực khuôn mặt (không mở quét QR).`,
    canRetryRefresh: true,
  };
}

export function handoffResponse(step?: JobStepResponse): JobStepResponsePayload | undefined {
  const phase = deliveryPhase(step);
  if (!step || !phase || step.status !== 'RUNNING' || step.interruptionRequestedAt) return;
  const codeSuffix = phase.toUpperCase();
  const inputs = step.resolvedInputsJson;
  if (!inputs) return;
  if (
    step.stepTypeSnapshot === 'HANDLE_PAYLOAD' &&
    inputs.action === (phase === 'sender' ? 'LOAD' : 'UNLOAD') &&
    Array.isArray(inputs.items) && inputs.items.length > 0
  ) {
    return { responseType: 'PAYLOAD_CONFIRMED', data: { confirmed: true, items: inputs.items } };
  }
  if (step.stepTypeSnapshot !== 'INTERACT') return;
  if ([`CLOSE_${codeSuffix}`, 'CONFIRM_COMPARTMENT_CLOSED', 'STAFF_CLOSE_DOOR_AND_CLEAR_MECHANISM'].includes(String(inputs.prompt_key))) {
    return { responseType: 'DOOR_CLOSED', data: { closed: true } };
  }
  if ([`VERIFY_${codeSuffix}`, 'VERIFY_COMPARTMENT_LOCKED', 'STAFF_PHYSICALLY_VERIFY_LOCK'].includes(String(inputs.prompt_key))) {
    return { responseType: 'LOCK_CHECKED', data: { locked: true } };
  }
}

export function handoffResponseKey(stepId: string, accountId: string, responseType: string): string {
  return `delivery:${stepId}:${accountId.toLowerCase()}:${responseType}`;
}

export interface DeliveryAttempt {
  key: string;
  payload: DeliveryCreateRequest;
  requestId?: string;
  submitted?: boolean;
}

export function shouldDiscardAttemptForMethodChange(
  attempt: DeliveryAttempt | null | undefined,
  nextMethod: DeliveryAuthenticationMethod,
): boolean {
  if (!attempt) return false;
  return (
    resolveAuthenticationMethod(attempt.payload?.authenticationMethod) !==
    resolveAuthenticationMethod(nextMethod)
  );
}

export function prepareDeliveryAttempt(
  existingAttempt: DeliveryAttempt | null | undefined,
  payload: DeliveryCreateRequest,
  createKey: () => string,
): DeliveryAttempt {
  const normalizedMethod = resolveAuthenticationMethod(payload.authenticationMethod);
  const normalizedPayload: DeliveryCreateRequest = {
    ...payload,
    authenticationMethod: normalizedMethod,
  };

  if (existingAttempt && !shouldDiscardAttemptForMethodChange(existingAttempt, normalizedMethod)) {
    const prev = existingAttempt.payload;
    const sameCoreTargets =
      prev?.mapId === normalizedPayload.mapId &&
      prev?.pickupEndpointId === normalizedPayload.pickupEndpointId &&
      (prev?.deliveryEndpointId || '') === (normalizedPayload.deliveryEndpointId || '') &&
      (prev?.deliveryGroupId || '') === (normalizedPayload.deliveryGroupId || '') &&
      (prev?.expectedSenderAccountId || '').toLowerCase() ===
        (normalizedPayload.expectedSenderAccountId || '').toLowerCase() &&
      (prev?.expectedReceiverAccountId || '').toLowerCase() ===
        (normalizedPayload.expectedReceiverAccountId || '').toLowerCase() &&
      (prev?.recipientName || '').trim() === (normalizedPayload.recipientName || '').trim() &&
      JSON.stringify(prev?.items || []) === JSON.stringify(normalizedPayload.items || []);

    if (sameCoreTargets) {
      return {
        ...existingAttempt,
        payload: {
          ...prev,
          authenticationMethod: resolveAuthenticationMethod(prev?.authenticationMethod),
        },
      };
    }
  }

  return {
    key: createKey(),
    payload: normalizedPayload,
  };
}

interface DeliverySubmissionApi {
  create: (payload: DeliveryCreateRequest, key: string) => Promise<DeliveryResponse>;
  submit: (requestId: string) => Promise<ServiceRequestResponse>;
  getRequest: (requestId: string) => Promise<ServiceRequestResponse>;
  findJob: (requestId: string) => Promise<JobResponse | undefined>;
}

export async function continueDeliverySubmission(
  attempt: DeliveryAttempt,
  api: DeliverySubmissionApi,
  stillCurrent: () => boolean,
  onProgress: () => Promise<void> = async () => {},
): Promise<JobResponse | undefined> {
  const normalizedMethod = resolveAuthenticationMethod(attempt.payload?.authenticationMethod);
  attempt.payload = {
    ...attempt.payload,
    authenticationMethod: normalizedMethod,
  };

  if (!attempt.requestId) {
    const created = await api.create(attempt.payload, attempt.key);
    attempt.requestId = created.request?.serviceRequestId;
    if (!attempt.requestId) throw new Error('Máy chủ chưa trả về ID yêu cầu giao hàng.');
    if (created.authenticationMethod) {
      attempt.payload.authenticationMethod = resolveAuthenticationMethod(created.authenticationMethod);
    }
    await onProgress();
  }
  if (!stillCurrent()) return;
  if (!attempt.submitted) {
    try {
      await api.submit(attempt.requestId);
      attempt.submitted = true;
      await onProgress();
    } catch (submitError) {
      if (!stillCurrent()) return;
      const job = await api.findJob(attempt.requestId).catch(() => undefined);
      if (job) {
        attempt.submitted = true;
        await onProgress();
        return stillCurrent() ? job : undefined;
      }
      if (!stillCurrent()) return;
      const request = await api.getRequest(attempt.requestId).catch(() => undefined);
      if (request && ['SUBMITTED', 'QUEUED', 'RUNNING', 'IN_PROGRESS', 'COMPLETED'].includes(request.status)) {
        attempt.submitted = true;
        await onProgress();
      } else {
        throw submitError;
      }
    }
  }
  if (!stillCurrent()) return;
  return api.findJob(attempt.requestId);
}
