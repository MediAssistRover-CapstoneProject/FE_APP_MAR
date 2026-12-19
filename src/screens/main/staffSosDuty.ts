import {
  AlertResponse,
  EndpointResponse,
  IncidentResponse,
  JobResponse,
  JobStepResponse,
  RoomDto,
  ShiftResponse,
  StaffMeResponse,
  UserProfileResponse,
} from '../../api/types';
import type { DeliveryResponse } from '../../api/modules/delivery.api';
import { userMessage } from '../../api/userMessage';
import {
  alertRecipientsIncludesAccount,
  extractJobIdFromAlert,
  resolveDeliveryRouteSummary,
  type VerifiedDeliveryNotification,
} from './deliveryNotifications';
import {
  classifyEmergencyAlertKind,
  isDeliverySosHandoverAlert,
  isTerminalIncidentStatus,
} from './sosDecision';

export type StaffSosDutyReason =
  | 'ADMIN'
  | 'ACTIVE_SOS_SHIFT'
  | 'ASSIGNED_SOS_SHIFT'
  | 'SOS_STAFF_PROFILE'
  | 'ASSIGNED_ACTIVE_INCIDENT'
  | 'NORMAL_STAFF';

export interface StaffSosDutyAccessResult {
  isSosDuty: boolean;
  reason: StaffSosDutyReason;
  sosRoomCode?: string | null;
  sosRoomName?: string | null;
  activeShiftId?: string | null;
}

export type DeliveryAlertTone = 'emerald' | 'sky' | 'teal' | 'slate';
export type DeliveryAlertIconKind = 'arrived' | 'approaching' | 'created' | 'info';

export interface NormalDeliveryFeedItem {
  id: string;
  alertId: string;
  alert?: AlertResponse;
  notificationType: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'CLOSED';
  title: string;
  message: string;
  typeLabel: string;
  routeSummary?: string | null;
  badgeLabel: string;
  badgeTone: DeliveryAlertTone;
  iconKind: DeliveryAlertIconKind;
  jobId?: string;
  serviceRequestId?: string;
  jobStatus?: string;
  createdAt?: string;
  isUnread: boolean;
  isCompleted: boolean;
  canAcknowledge: boolean;
  canResolve: boolean;
  isVerifiedActiveDelivery: boolean;
  hasArrived: boolean;
  isReceived: boolean;
  primaryActionLabel: 'Lấy hàng' | 'Hoàn thành đơn nhận hàng';
}

export type DeliveryAlertServerAction = 'NONE' | 'RESOLVE' | 'ACK_THEN_RESOLVE';

/**
 * Khớp chặt quy tắc vòng đời Alert trong BE (`AlertServiceImpl.java`):
 * - `POST /alerts/{id}/acknowledge` chỉ chạy được khi `requireAck === true`.
 * - `POST /alerts/{id}/resolve` chỉ chạy được khi `status === 'ACKNOWLEDGED'`.
 * - Mọi thông báo `DELIVERY_*` từ `DeliveryNoticeService` có `status = OPEN` và `requireAck = false`,
 *   nên không gọi `/acknowledge` hay `/resolve` lên BE.
 */
export function resolveDeliveryAlertServerAction(
  alert?: Pick<AlertResponse, 'status' | 'requireAck'> | null
): DeliveryAlertServerAction {
  if (!alert) return 'NONE';
  const statusUpper = String(alert.status || '').trim().toUpperCase();
  if (statusUpper === 'RESOLVED' || statusUpper === 'CLOSED') {
    return 'NONE';
  }
  if (statusUpper === 'ACKNOWLEDGED') {
    return 'RESOLVE';
  }
  if (statusUpper === 'OPEN' && alert.requireAck === true) {
    return 'ACK_THEN_RESOLVE';
  }
  return 'NONE';
}

function normalizeId(value?: string | null): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

const STAFF_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseIsoMs(iso?: string | null): number | null {
  if (!iso || typeof iso !== 'string') return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Xác định phòng có phải phòng trực SOS hợp lệ theo cấu hình backend (`roomType === 'SOS'`).
 */
export function isSosMonitoringRoom(
  room?: Pick<RoomDto, 'roomId' | 'roomType' | 'active'> | null
): boolean {
  if (!room) return false;
  if (room.active === false) return false;
  return String(room.roomType || '').trim().toUpperCase() === 'SOS';
}

const SOS_DESIGNATION_TOKEN = /(?:^|[^a-z0-9])sos(?:$|[^a-z0-9])/i;

/**
 * Nhận diện tài khoản chuyên trách trực SOS (theo chức danh/bộ phận/tài khoản trên BE,
 * ví dụ `jobTitle: "Nhân viên trực SOS"`, `username: "staff_sos"`, `fullName: "Staff trực SOS"`),
 * để khi chưa check-in / ngoài ca vẫn thấy màn hình Cảnh báo khẩn cấp đúng vai trò.
 */
export function hasSosStaffProfileDesignation(
  user?: Pick<UserProfileResponse, 'username' | 'fullName'> | null,
  staffMe?: Pick<StaffMeResponse, 'staffProfile'> | null
): boolean {
  const candidates = [
    staffMe?.staffProfile?.jobTitle,
    staffMe?.staffProfile?.departmentCode,
    staffMe?.staffProfile?.staffCode,
    user?.fullName,
    user?.username,
  ];
  return candidates.some((val) => typeof val === 'string' && SOS_DESIGNATION_TOKEN.test(val));
}

/**
 * Chỉ ADMIN, nhân viên chuyên trách trực SOS, nhân viên được phân công / đang trực phòng SOS (`roomType === 'SOS'`),
 * hoặc người đang phụ trách sự cố SOS/Té ngã chưa kết thúc mới thấy giao diện Cảnh báo khẩn cấp.
 * Tất cả nhân viên bình thường khác sẽ thấy màn hình Thông báo nhận hàng dịu nhẹ.
 */
export function evaluateStaffSosDutyAccess(params: {
  user?: Pick<UserProfileResponse, 'accountId' | 'role' | 'username' | 'fullName'> | null;
  staffMe?: Pick<StaffMeResponse, 'activeShifts' | 'staffProfile'> | null;
  shifts?: ShiftResponse[] | null;
  rooms?: RoomDto[] | null;
  incidents?: Pick<IncidentResponse, 'incidentId' | 'status' | 'sosResponderAccountId'>[] | null;
  nowMs?: number;
}): StaffSosDutyAccessResult {
  const { user, staffMe, shifts, rooms, incidents } = params;
  const nowMs = typeof params.nowMs === 'number' && Number.isFinite(params.nowMs) ? params.nowMs : Date.now();

  const roleUpper = String(user?.role || '')
    .trim()
    .toUpperCase()
    .replace(/^ROLE_/, '');
  if (roleUpper === 'ADMIN') {
    return { isSosDuty: true, reason: 'ADMIN' };
  }

  const sosRoomsById = new Map<string, RoomDto>();
  for (const room of rooms || []) {
    const roomId = normalizeId(room?.roomId);
    if (roomId && isSosMonitoringRoom(room)) {
      sosRoomsById.set(roomId, room);
    }
  }

  for (const shift of staffMe?.activeShifts || []) {
    if (!shift || shift.checkedOutAt) continue;
    const roomId = normalizeId(shift.roomId);
    const sosRoom = roomId ? sosRoomsById.get(roomId) : undefined;
    if (sosRoom) {
      return {
        isSosDuty: true,
        reason: 'ACTIVE_SOS_SHIFT',
        sosRoomCode: sosRoom.roomCode || shift.roomCode || null,
        sosRoomName: sosRoom.roomName || null,
        activeShiftId: shift.shiftId,
      };
    }
  }

  for (const shift of shifts || []) {
    if (!shift || shift.checkedOutAt) continue;
    const statusUpper = String(shift.status || '').trim().toUpperCase();
    if (statusUpper !== 'ACTIVE' && statusUpper !== 'PLANNED') continue;
    const endsAtMs = parseIsoMs(shift.endsAt);
    if (endsAtMs !== null && endsAtMs <= nowMs) continue;

    const roomId = normalizeId(shift.roomId);
    const sosRoom = roomId ? sosRoomsById.get(roomId) : undefined;
    if (sosRoom) {
      return {
        isSosDuty: true,
        reason: 'ASSIGNED_SOS_SHIFT',
        sosRoomCode: sosRoom.roomCode || shift.roomCode || null,
        sosRoomName: sosRoom.roomName || null,
        activeShiftId: shift.shiftId,
      };
    }
  }

  if (hasSosStaffProfileDesignation(user, staffMe)) {
    return {
      isSosDuty: true,
      reason: 'SOS_STAFF_PROFILE',
    };
  }

  const actorAccountId = normalizeId(user?.accountId);
  if (actorAccountId) {
    for (const inc of incidents || []) {
      if (!inc) continue;
      if (isTerminalIncidentStatus(inc.status)) continue;
      if (normalizeId(inc.sosResponderAccountId) === actorAccountId) {
        return {
          isSosDuty: true,
          reason: 'ASSIGNED_ACTIVE_INCIDENT',
        };
      }
    }
  }

  return { isSosDuty: false, reason: 'NORMAL_STAFF' };
}

/** The restricted-alert API checks the current checked-in SOS responder and their maps. */
export function activeRestrictedAlertShift(
  user: UserProfileResponse | null,
  staffMe: StaffMeResponse | null,
  rooms: RoomDto[],
  now = Date.now()
): ShiftResponse | undefined {
  if (!user?.accountId || user.role?.replace(/^ROLE_/, '') !== 'STAFF' ||
    staffMe?.account?.accountId !== user.accountId || !staffMe.staffProfile?.active) return;
  return staffMe.activeShifts?.find(shift =>
    shift.status === 'ACTIVE' && !!shift.checkedInAt && !shift.checkedOutAt &&
    Date.parse(shift.startsAt) <= now && now < Date.parse(shift.endsAt) &&
    rooms.some(room => room.roomId === shift.roomId && isSosMonitoringRoom(room))
  );
}

export function canStaffSosRequestChargerReturn(
  { user, staffMe, shifts, rooms }: Omit<
    Parameters<typeof evaluateStaffSosDutyAccess>[0], 'incidents' | 'staffMe'
  > & { staffMe?: StaffMeResponse | null }
): boolean {
  const role = user?.role?.trim().toUpperCase().replace(/^ROLE_/, '');
  if (role !== 'STAFF' || !user?.accountId) return false;
  const sameAccount = staffMe?.account?.accountId === user.accountId;
  return evaluateStaffSosDutyAccess({
    user,
    staffMe: sameAccount ? staffMe : null,
    shifts: sameAccount ? shifts : [],
    rooms,
  }).isSosDuty;
}

/**
 * Lọc thông báo dành riêng cho luồng giao nhận hàng (không bao giờ trộn SOS/té ngã).
 */
export function isDeliveryNotificationAlert(alert?: AlertResponse | null): boolean {
  if (!alert || isDeliverySosHandoverAlert(alert)) return false;
  if (alert.incidentId) return false;
  const emergencyKind = classifyEmergencyAlertKind(alert);
  if (emergencyKind !== 'OTHER') return false;
  const notifType = String(alert.notificationType || '').trim().toUpperCase();
  return notifType.startsWith('DELIVERY_');
}

const POST_RECEIVE_STEP_CODES = new Set([
  'CLOSE_RECEIVER',
  'LOCK_RECEIVER',
  'VERIFY_RECEIVER',
  'ANNOUNCE',
]);

const ARRIVED_RECEIVER_STEP_CODES = new Set([
  'AUTH_RECEIVER',
  'UNLOCK_RECEIVER',
  'PAYLOAD_RECEIVER',
  'CLOSE_RECEIVER',
  'LOCK_RECEIVER',
  'VERIFY_RECEIVER',
  'ANNOUNCE',
]);

function allJobSteps(job?: JobResponse | null): JobStepResponse[] {
  if (!job) return [];
  if (job.steps && job.steps.length > 0) return job.steps;
  return job.tasks?.flatMap((task) => task.steps || []) || [];
}

function findByIdNormalized<T>(
  map: Record<string, T | undefined> | undefined | null,
  id?: string | null
): T | undefined {
  if (!map || !id) return undefined;
  const trimmed = id.trim();
  if (!trimmed) return undefined;
  if (trimmed in map && map[trimmed] !== undefined) return map[trimmed];
  const lower = trimmed.toLowerCase();
  if (lower in map && map[lower] !== undefined) return map[lower];
  for (const [key, val] of Object.entries(map)) {
    if (val !== undefined && key.trim().toLowerCase() === lower) {
      return val;
    }
  }
  return undefined;
}

export function extractServiceRequestIdFromAlert(
  alert?: Pick<AlertResponse, 'serviceRequestId' | 'dataJson'> | null
): string | undefined {
  const direct = typeof alert?.serviceRequestId === 'string' ? alert.serviceRequestId.trim() : '';
  if (direct) return direct;
  const data =
    alert?.dataJson && typeof alert.dataJson === 'object'
      ? (alert.dataJson as Record<string, unknown>)
      : null;
  const raw = data?.serviceRequestId ?? data?.service_request_id;
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  return undefined;
}

function findJobByIdOrServiceRequest(
  jobsById: Record<string, JobResponse | undefined> | undefined | null,
  jobId?: string | null,
  serviceRequestId?: string | null
): JobResponse | undefined {
  if (!jobsById) return undefined;
  const byJobId = findByIdNormalized(jobsById, jobId);
  if (byJobId) return byJobId;
  const reqNorm = normalizeId(serviceRequestId);
  if (!reqNorm) return undefined;
  for (const candidate of Object.values(jobsById)) {
    if (candidate && normalizeId(candidate.serviceRequestId) === reqNorm) {
      return candidate;
    }
  }
  return undefined;
}

function isReceiverPayloadStep(step?: JobStepResponse | null): boolean {
  if (!step) return false;
  if (String(step.stepCodeSnapshot || '').trim().toUpperCase() === 'PAYLOAD_RECEIVER') {
    return true;
  }
  const stepType = String(step.stepTypeSnapshot || '').trim().toUpperCase();
  const action = String(step.resolvedInputsJson?.action || '').trim().toUpperCase();
  return stepType === 'HANDLE_PAYLOAD' && action === 'UNLOAD';
}

export function hasStaffReceivedDelivery(params: {
  alert?: Pick<AlertResponse, 'status' | 'dataJson'> | null;
  job?: JobResponse | null;
  delivery?: DeliveryResponse | null;
}): boolean {
  const { alert, job, delivery } = params;
  if (
    delivery?.deliveredAt ||
    delivery?.deliveryPayloadConfirmedAt ||
    delivery?.deliveryCompartmentConfirmedAt
  ) {
    return true;
  }
  if (String(delivery?.request?.status || '').trim().toUpperCase() === 'COMPLETED') {
    return true;
  }
  if (String(job?.status || '').trim().toUpperCase() === 'SUCCEEDED') {
    return true;
  }
  const steps = allJobSteps(job);
  for (const step of steps) {
    const stepStatus = String(step?.status || '').trim().toUpperCase();
    if (isReceiverPayloadStep(step) && stepStatus === 'SUCCEEDED') {
      return true;
    }
    const stepCode = String(step?.stepCodeSnapshot || '').trim().toUpperCase();
    if (
      POST_RECEIVE_STEP_CODES.has(stepCode) &&
      (stepStatus === 'RUNNING' || stepStatus === 'SUCCEEDED')
    ) {
      return true;
    }
  }
  if (job?.selectedJobStepId) {
    const selectedStep = steps.find(
      (step) => normalizeId(step?.jobStepId) === normalizeId(job.selectedJobStepId)
    );
    const selectedCode = String(selectedStep?.stepCodeSnapshot || '').trim().toUpperCase();
    if (selectedCode && POST_RECEIVE_STEP_CODES.has(selectedCode)) {
      return true;
    }
  }
  if (String(alert?.status || '').trim().toUpperCase() === 'RESOLVED') {
    return true;
  }
  const data =
    alert?.dataJson && typeof alert.dataJson === 'object'
      ? (alert.dataJson as Record<string, unknown>)
      : null;
  if (data && Boolean(data.received || data.delivered || data.isReceived)) {
    return true;
  }
  return false;
}

export function hasRobotArrivedAtReceiver(params: {
  alert?: Pick<AlertResponse, 'notificationType' | 'status' | 'dataJson'> | null;
  job?: JobResponse | null;
  delivery?: DeliveryResponse | null;
}): boolean {
  const { alert, job, delivery } = params;
  if (String(alert?.notificationType || '').trim().toUpperCase() === 'DELIVERY_ARRIVED') {
    return true;
  }
  if (hasStaffReceivedDelivery({ alert, job, delivery })) {
    return true;
  }
  const steps = allJobSteps(job);
  for (const step of steps) {
    const stepCode = String(step?.stepCodeSnapshot || '').trim().toUpperCase();
    const stepStatus = String(step?.status || '').trim().toUpperCase();
    if (stepCode === 'MOVE_RECEIVER' && stepStatus === 'SUCCEEDED') {
      return true;
    }
    if (
      ARRIVED_RECEIVER_STEP_CODES.has(stepCode) &&
      (stepStatus === 'RUNNING' || stepStatus === 'SUCCEEDED')
    ) {
      return true;
    }
  }
  if (job?.selectedJobStepId) {
    const selectedStep = steps.find(
      (step) => normalizeId(step?.jobStepId) === normalizeId(job.selectedJobStepId)
    );
    const selectedCode = String(selectedStep?.stepCodeSnapshot || '').trim().toUpperCase();
    if (selectedCode && ARRIVED_RECEIVER_STEP_CODES.has(selectedCode)) {
      return true;
    }
  }
  const data =
    alert?.dataJson && typeof alert.dataJson === 'object'
      ? (alert.dataJson as Record<string, unknown>)
      : null;
  if (data && Boolean(data.arrived || data.isArrived)) {
    return true;
  }
  return false;
}

export function getDeliveryAlertPresentation(
  alert: AlertResponse,
  matchedVerified?: VerifiedDeliveryNotification | null,
  context?: {
    job?: JobResponse | null;
    delivery?: DeliveryResponse | null;
    hasSeparateArrivedAlertForJob?: boolean;
    hasNonApproachingAlertForJob?: boolean;
    isCompleted?: boolean;
  }
): {
  title: string;
  message: string;
  typeLabel: string;
  badgeLabel: string;
  badgeTone: DeliveryAlertTone;
  iconKind: DeliveryAlertIconKind;
  jobId?: string;
  serviceRequestId?: string;
  hasArrived: boolean;
  isReceived: boolean;
  isCompleted: boolean;
  primaryActionLabel: 'Lấy hàng' | 'Hoàn thành đơn nhận hàng';
} {
  const notifType = String(alert.notificationType || '').trim().toUpperCase();
  const statusUpper = String(alert.status || 'OPEN').trim().toUpperCase();
  const isCompleted =
    statusUpper === 'RESOLVED' || statusUpper === 'CLOSED' || Boolean(context?.isCompleted);
  const job = context?.job;
  const delivery = context?.delivery;
  const jobId = extractJobIdFromAlert(alert) || matchedVerified?.jobId || job?.jobId;
  const serviceRequestId =
    extractServiceRequestIdFromAlert(alert) ||
    matchedVerified?.serviceRequestId ||
    job?.serviceRequestId ||
    delivery?.request?.serviceRequestId ||
    undefined;

  const isReceived = hasStaffReceivedDelivery({ alert, job, delivery });
  const hasArrived = hasRobotArrivedAtReceiver({ alert, job, delivery });
  const primaryActionLabel: 'Lấy hàng' | 'Hoàn thành đơn nhận hàng' = isReceived
    ? 'Hoàn thành đơn nhận hàng'
    : 'Lấy hàng';
  const receivedMessage = isCompleted
    ? 'Bạn đã nhận và hoàn tất đơn nhận hàng.'
    : 'Bạn đã nhận hàng từ robot. Bấm "Hoàn thành đơn nhận hàng" để hoàn tất.';

  const shouldPromoteToArrived =
    hasArrived &&
    !context?.hasSeparateArrivedAlertForJob &&
    (notifType !== 'DELIVERY_APPROACHING' || !context?.hasNonApproachingAlertForJob);

  if (notifType === 'DELIVERY_ARRIVED' || shouldPromoteToArrived) {
    const arrivalFallbackMsg =
      notifType === 'DELIVERY_CREATED' && matchedVerified?.title
        ? `Robot đã tới điểm nhận hàng (${matchedVerified.title}). Mời bạn ra nhận hàng.`
        : userMessage(alert.message, 'Robot đã tới. Mời bạn ra nhận hàng.');
    return {
      title: 'Robot đã tới điểm nhận hàng',
      message: isReceived ? receivedMessage : arrivalFallbackMsg,
      typeLabel: 'Robot đã tới',
      badgeLabel: isReceived ? 'Đã nhận hàng' : isCompleted ? 'Hoàn tất' : 'Đã tới nơi',
      badgeTone: isReceived ? 'emerald' : isCompleted ? 'slate' : 'emerald',
      iconKind: 'arrived',
      jobId,
      serviceRequestId,
      hasArrived: true,
      isReceived,
      isCompleted,
      primaryActionLabel,
    };
  }

  if (notifType === 'DELIVERY_APPROACHING') {
    return {
      title: 'Robot đang đến gần',
      message: isReceived
        ? receivedMessage
        : userMessage(alert.message, 'Robot sắp tới điểm nhận hàng của bạn.'),
      typeLabel: 'Robot sắp tới',
      badgeLabel: isReceived ? 'Đã nhận hàng' : isCompleted ? 'Hoàn tất' : 'Sắp tới',
      badgeTone: isReceived ? 'emerald' : isCompleted ? 'slate' : 'sky',
      iconKind: isReceived ? 'arrived' : 'approaching',
      jobId,
      serviceRequestId,
      hasArrived,
      isReceived,
      isCompleted,
      primaryActionLabel,
    };
  }

  if (notifType === 'DELIVERY_CREATED') {
    const title = matchedVerified?.title
      ? `Đơn hàng mới: ${matchedVerified.title}`
      : 'Đơn giao hàng mới dành cho bạn';
    return {
      title,
      message: isReceived
        ? receivedMessage
        : matchedVerified?.message || userMessage(alert.message, 'Có đơn giao hàng mới dành cho bạn.'),
      typeLabel: 'Đơn giao mới',
      badgeLabel: isReceived ? 'Đã nhận hàng' : isCompleted ? 'Hoàn tất' : 'Đơn mới',
      badgeTone: isReceived ? 'emerald' : isCompleted ? 'slate' : 'teal',
      iconKind: isReceived ? 'arrived' : 'created',
      jobId,
      serviceRequestId,
      hasArrived,
      isReceived,
      isCompleted,
      primaryActionLabel,
    };
  }

  return {
    title: 'Thông báo giao nhận hàng',
    message: isReceived
      ? receivedMessage
      : userMessage(alert.message, 'Bạn có cập nhật mới về đơn giao nhận hàng.'),
    typeLabel: 'Đơn giao mới',
    badgeLabel: isReceived ? 'Đã nhận hàng' : isCompleted ? 'Hoàn tất' : 'Mới',
    badgeTone: isReceived ? 'emerald' : isCompleted ? 'slate' : 'sky',
    iconKind: isReceived ? 'arrived' : 'info',
    jobId,
    serviceRequestId,
    hasArrived,
    isReceived,
    isCompleted,
    primaryActionLabel,
  };
}

/**
 * Xây dựng danh sách Thông báo nhận hàng cho nhân viên bình thường:
 * - Chỉ lấy thông báo DELIVERY_* thuộc phạm vi người nhận (không hiển thị SOS/té ngã).
 * - Trộn và làm giàu từ verifiedNotifications (tên hàng, tuyến phòng, trạng thái job, delivery).
 * - Tự động cập nhật trạng thái Robot đã tới / Đã nhận hàng và khử trùng theo alertId.
 */
export function buildNormalStaffDeliveryFeed(params: {
  alerts?: AlertResponse[] | null;
  verifiedNotifications?: VerifiedDeliveryNotification[] | null;
  currentAccountId?: string | null;
  jobsById?: Record<string, JobResponse | undefined> | null;
  deliveriesByRequestId?: Record<string, DeliveryResponse | undefined> | null;
  roomsById?: Record<string, RoomDto | undefined> | null;
  endpointsById?: Record<string, EndpointResponse | undefined> | null;
  completedKeys?: Iterable<string> | null;
}): NormalDeliveryFeedItem[] {
  const {
    alerts = [],
    verifiedNotifications = [],
    currentAccountId,
    jobsById,
    deliveriesByRequestId,
    roomsById,
    endpointsById,
    completedKeys,
  } = params;
  const completedSet = new Set<string>();
  if (completedKeys) {
    for (const rawKey of completedKeys) {
      const normalized = normalizeId(rawKey);
      if (normalized) completedSet.add(normalized);
    }
  }
  const verifiedByAlertId = new Map<string, VerifiedDeliveryNotification>();
  for (const v of verifiedNotifications || []) {
    const key = normalizeId(v?.alertId);
    if (key) {
      verifiedByAlertId.set(key, v);
    }
  }

  const scopedAlerts: AlertResponse[] = [];
  const scopedAlertIds = new Set<string>();
  const arrivedAlertJobIds = new Set<string>();
  const nonApproachingAlertJobIds = new Set<string>();

  for (const alert of alerts || []) {
    if (!isDeliveryNotificationAlert(alert)) continue;

    const alertIdKey = normalizeId(alert.alertId);
    if (!alertIdKey || scopedAlertIds.has(alertIdKey)) continue;

    if (
      Array.isArray(alert.recipients) &&
      currentAccountId &&
      !alertRecipientsIncludesAccount(alert, currentAccountId)
    ) {
      continue;
    }

    scopedAlertIds.add(alertIdKey);
    scopedAlerts.push(alert);

    const matchedVerified = verifiedByAlertId.get(alertIdKey) || null;
    const reqId = extractServiceRequestIdFromAlert(alert) || matchedVerified?.serviceRequestId;
    const rawJobId = extractJobIdFromAlert(alert) || matchedVerified?.jobId;
    const job = findJobByIdOrServiceRequest(jobsById, rawJobId, reqId);
    const resolvedJobIdKey = normalizeId(rawJobId || job?.jobId);
    if (resolvedJobIdKey) {
      const notifType = String(alert.notificationType || '').trim().toUpperCase();
      if (notifType === 'DELIVERY_ARRIVED') {
        arrivedAlertJobIds.add(resolvedJobIdKey);
      }
      if (notifType !== 'DELIVERY_APPROACHING') {
        nonApproachingAlertJobIds.add(resolvedJobIdKey);
      }
    }
  }

  const seenAlertIds = new Set<string>();
  const feed: NormalDeliveryFeedItem[] = [];

  for (const alert of scopedAlerts) {
    const alertIdKey = normalizeId(alert.alertId);
    const matchedVerified = verifiedByAlertId.get(alertIdKey) || null;
    const rawJobId = extractJobIdFromAlert(alert) || matchedVerified?.jobId;
    const rawReqId = extractServiceRequestIdFromAlert(alert) || matchedVerified?.serviceRequestId;
    const job = findJobByIdOrServiceRequest(jobsById, rawJobId, rawReqId);
    const resolvedReqId =
      rawReqId || job?.serviceRequestId || undefined;
    const delivery = resolvedReqId
      ? findByIdNormalized(deliveriesByRequestId, resolvedReqId)
      : undefined;
    const resolvedJobIdKey = normalizeId(rawJobId || job?.jobId);

    const normalizedActorId = normalizeId(currentAccountId);
    const jobInput = (job?.inputJson || {}) as Record<string, unknown>;
    const expectedReceiver = normalizeId(
      (delivery?.expectedReceiverAccountId as string | undefined) ||
        (typeof jobInput.expected_receiver_account_id === 'string'
          ? jobInput.expected_receiver_account_id
          : undefined) ||
        (typeof jobInput.expectedReceiverAccountId === 'string'
          ? jobInput.expectedReceiverAccountId
          : undefined)
    );
    if (
      normalizedActorId &&
      STAFF_UUID_PATTERN.test(normalizedActorId) &&
      expectedReceiver &&
      expectedReceiver !== normalizedActorId
    ) {
      continue;
    }

    const statusUpper = String(alert.status || 'OPEN').trim().toUpperCase();
    const normalizedStatus: NormalDeliveryFeedItem['status'] =
      statusUpper === 'ACKNOWLEDGED' || statusUpper === 'RESOLVED' || statusUpper === 'CLOSED'
        ? statusUpper
        : 'OPEN';

    const isMarkedCompleted =
      completedSet.has(`alert:${alertIdKey}`) ||
      Boolean(resolvedJobIdKey && completedSet.has(`job:${resolvedJobIdKey}`));
    const itemIsCompleted =
      normalizedStatus === 'RESOLVED' || normalizedStatus === 'CLOSED' || isMarkedCompleted;

    const presentation = getDeliveryAlertPresentation(alert, matchedVerified, {
      job,
      delivery,
      hasSeparateArrivedAlertForJob: Boolean(
        resolvedJobIdKey && arrivedAlertJobIds.has(resolvedJobIdKey)
      ),
      hasNonApproachingAlertForJob: Boolean(
        resolvedJobIdKey && nonApproachingAlertJobIds.has(resolvedJobIdKey)
      ),
      isCompleted: itemIsCompleted,
    });

    const computedRouteSummary =
      matchedVerified?.routeSummary ||
      (job || delivery
        ? resolveDeliveryRouteSummary(
            job ?? undefined,
            delivery ?? undefined,
            roomsById ?? undefined,
            endpointsById ?? undefined
          )
        : null);

    seenAlertIds.add(alertIdKey);
    feed.push({
      id: alert.alertId,
      alertId: alert.alertId,
      alert,
      notificationType: String(alert.notificationType || '').trim().toUpperCase(),
      status: normalizedStatus,
      title: presentation.title,
      message: presentation.message,
      typeLabel: presentation.typeLabel,
      routeSummary: computedRouteSummary || null,
      badgeLabel: presentation.badgeLabel,
      badgeTone: presentation.badgeTone,
      iconKind: presentation.iconKind,
      jobId: presentation.jobId,
      serviceRequestId: presentation.serviceRequestId,
      jobStatus: job?.status || matchedVerified?.jobStatus,
      createdAt: alert.createdAt || matchedVerified?.createdAt,
      isUnread: normalizedStatus === 'OPEN' && !itemIsCompleted,
      isCompleted: itemIsCompleted,
      canAcknowledge: normalizedStatus === 'OPEN' && alert.requireAck !== false,
      canResolve: normalizedStatus === 'ACKNOWLEDGED',
      isVerifiedActiveDelivery: Boolean(matchedVerified),
      hasArrived: presentation.hasArrived,
      isReceived: presentation.isReceived,
      primaryActionLabel: presentation.primaryActionLabel,
    });
  }

  for (const v of verifiedNotifications || []) {
    const key = normalizeId(v?.alertId);
    if (!key || seenAlertIds.has(key)) continue;
    seenAlertIds.add(key);

    const job = findJobByIdOrServiceRequest(jobsById, v.jobId, v.serviceRequestId);
    const resolvedReqId = v.serviceRequestId || job?.serviceRequestId || undefined;
    const delivery = resolvedReqId
      ? findByIdNormalized(deliveriesByRequestId, resolvedReqId)
      : undefined;
    const resolvedJobIdKey = normalizeId(v.jobId || job?.jobId);

    const syntheticAlert: AlertResponse = {
      alertId: v.alertId,
      serviceRequestId: resolvedReqId,
      notificationType: 'DELIVERY_CREATED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: v.message,
      dataJson: { jobId: v.jobId },
      createdAt: v.createdAt,
    };

    const isMarkedCompleted =
      completedSet.has(`alert:${key}`) ||
      Boolean(resolvedJobIdKey && completedSet.has(`job:${resolvedJobIdKey}`));

    const presentation = getDeliveryAlertPresentation(syntheticAlert, v, {
      job,
      delivery,
      hasSeparateArrivedAlertForJob: Boolean(
        resolvedJobIdKey && arrivedAlertJobIds.has(resolvedJobIdKey)
      ),
      hasNonApproachingAlertForJob: true,
      isCompleted: isMarkedCompleted,
    });

    const computedRouteSummary =
      v.routeSummary ||
      (job || delivery
        ? resolveDeliveryRouteSummary(
            job ?? undefined,
            delivery ?? undefined,
            roomsById ?? undefined,
            endpointsById ?? undefined
          )
        : null);

    feed.push({
      id: v.alertId,
      alertId: v.alertId,
      alert: syntheticAlert,
      notificationType: 'DELIVERY_CREATED',
      status: 'OPEN',
      title: presentation.title,
      message: presentation.message,
      typeLabel: presentation.typeLabel,
      routeSummary: computedRouteSummary || null,
      badgeLabel: presentation.badgeLabel,
      badgeTone: presentation.badgeTone,
      iconKind: presentation.iconKind,
      jobId: presentation.jobId || v.jobId,
      serviceRequestId: presentation.serviceRequestId || resolvedReqId,
      jobStatus: job?.status || v.jobStatus,
      createdAt: v.createdAt,
      isUnread: !isMarkedCompleted,
      isCompleted: isMarkedCompleted,
      canAcknowledge: false,
      canResolve: false,
      isVerifiedActiveDelivery: true,
      hasArrived: presentation.hasArrived,
      isReceived: presentation.isReceived,
      primaryActionLabel: presentation.primaryActionLabel,
    });
  }

  feed.sort((a, b) => {
    const tA = parseIsoMs(a.createdAt) ?? 0;
    const tB = parseIsoMs(b.createdAt) ?? 0;
    return tB - tA;
  });

  return feed;
}
