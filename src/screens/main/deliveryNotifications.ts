import type { DeliveryResponse } from '../../api/modules/delivery.api';
import type {
  AlertResponse,
  EndpointResponse,
  JobResponse,
  RoomDto,
} from '../../api/types';
import { userMessage } from '../../api/userMessage';
import { UUID_PATTERN } from './deliveryHandoff';

export interface VerifiedDeliveryNotification {
  alertId: string;
  jobId: string;
  serviceRequestId?: string;
  title: string;
  message: string;
  routeSummary: string;
  jobStatus: string;
  createdAt?: string;
  expectedReceiverAccountId: string;
}

export const MAX_DELIVERY_SEEN_KEYS = 300;

const TERMINAL_INACTIVE_JOB_STATUSES = new Set([
  'CANCELLED',
  'FAILED',
  'SUCCEEDED',
  'RECOVERY_REQUIRED',
]);

const INACTIVE_SERVICE_REQUEST_STATUSES = new Set([
  'DRAFT',
  'FAILED',
  'CANCELLED',
  'COMPLETED',
]);

function normalizeId(value?: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function findByIdNormalized<T>(
  map: Record<string, T | undefined> | undefined,
  id?: string | null
): T | undefined {
  if (!map || !id) return undefined;
  const trimmed = id.trim();
  if (trimmed in map) return map[trimmed];
  const lower = trimmed.toLowerCase();
  if (lower in map) return map[lower];
  for (const [k, v] of Object.entries(map)) {
    if (k.trim().toLowerCase() === lower) return v;
  }
  return undefined;
}

export function extractJobIdFromAlert(alert?: Pick<AlertResponse, 'dataJson'> | null): string | undefined {
  if (!alert?.dataJson || typeof alert.dataJson !== 'object') return undefined;
  const raw = (alert.dataJson as Record<string, unknown>).jobId ??
    (alert.dataJson as Record<string, unknown>).job_id;
  const cleaned = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return UUID_PATTERN.test(cleaned) ? cleaned : undefined;
}

/**
 * Khi dùng GET /api/v1/alerts, BE có thể trả Alert cho người gửi hoặc Staff cùng phòng.
 * Chỉ nhận khi `recipients` chứa đúng `accountId` đang đăng nhập.
 */
export function alertRecipientsIncludesAccount(
  alert?: Pick<AlertResponse, 'recipients'> | null,
  currentAccountId?: string | null
): boolean {
  const actorId = normalizeId(currentAccountId);
  if (!actorId || !UUID_PATTERN.test(actorId)) return false;
  if (!Array.isArray(alert?.recipients) || alert.recipients.length === 0) return false;
  return alert.recipients.some((recipient) => {
    const recipientId = normalizeId(recipient?.accountId ?? recipient?.account?.accountId);
    return recipientId === actorId;
  });
}

function resolveExpectedReceiverId(
  job?: JobResponse,
  delivery?: DeliveryResponse
): { valid: boolean; accountId: string } {
  const deliveryReceiver = normalizeId(delivery?.expectedReceiverAccountId);
  const input = (job?.inputJson || {}) as Record<string, unknown>;
  const runtimeReceiver = normalizeId(
    input.expected_receiver_account_id ?? input.expectedReceiverAccountId
  );

  if (deliveryReceiver && runtimeReceiver && deliveryReceiver !== runtimeReceiver) {
    return { valid: false, accountId: '' };
  }
  const resolved = deliveryReceiver || runtimeReceiver;
  if (!resolved || !UUID_PATTERN.test(resolved)) {
    return { valid: false, accountId: '' };
  }
  return { valid: true, accountId: resolved };
}

export function resolveDeliveryRouteSummary(
  job?: JobResponse,
  delivery?: DeliveryResponse,
  roomsById?: Record<string, RoomDto | undefined>,
  endpointsById?: Record<string, EndpointResponse | undefined>
): string {
  const input = (job?.inputJson || {}) as Record<string, unknown>;
  let fromText = 'Điểm lấy hàng';
  const pickupRoom = delivery?.pickupRoomId ? findByIdNormalized(roomsById, delivery.pickupRoomId) : undefined;
  const pickupEp = delivery?.pickupEndpointId
    ? findByIdNormalized(endpointsById, delivery.pickupEndpointId)
    : undefined;
  const inputPickupEp =
    typeof input.pickup_endpoint_id === 'string'
      ? findByIdNormalized(endpointsById, input.pickup_endpoint_id)
      : undefined;

  if (pickupRoom) {
    fromText = pickupRoom.roomName;
  } else if (pickupEp) {
    fromText = pickupEp.endpointName;
  } else if (inputPickupEp) {
    fromText = inputPickupEp.endpointName;
  }

  let toText = 'Điểm giao hàng';
  const deliveryRoom = delivery?.deliveryRoomId
    ? findByIdNormalized(roomsById, delivery.deliveryRoomId)
    : undefined;
  const deliveryEp = delivery?.deliveryEndpointId
    ? findByIdNormalized(endpointsById, delivery.deliveryEndpointId)
    : undefined;
  const inputDeliveryEp =
    typeof input.delivery_endpoint_id === 'string'
      ? findByIdNormalized(endpointsById, input.delivery_endpoint_id)
      : undefined;

  if (deliveryRoom) {
    toText = deliveryRoom.roomName;
  } else if (deliveryEp) {
    toText = deliveryEp.endpointName;
  } else if (delivery?.recipientName) {
    toText = delivery.recipientName;
  } else if (inputDeliveryEp) {
    toText = inputDeliveryEp.endpointName;
  }

  return `${fromText} → ${toText}`;
}

function resolveDeliveryTitle(job?: JobResponse, delivery?: DeliveryResponse): string {
  const firstItem = delivery?.items?.[0];
  if (firstItem?.itemName) return firstItem.itemName;
  if (firstItem?.itemCode) return firstItem.itemCode;
  if (delivery?.request?.requestNote) return delivery.request.requestNote;
  const input = (job?.inputJson || {}) as Record<string, unknown>;
  if (Array.isArray(input.items) && input.items.length > 0) {
    const inputFirst = input.items[0] as Record<string, unknown>;
    if (typeof inputFirst?.item_name === 'string' && inputFirst.item_name) return inputFirst.item_name;
    if (typeof inputFirst?.itemName === 'string' && inputFirst.itemName) return inputFirst.itemName;
  }
  return 'Đơn giao hàng từ Robot';
}

export function verifyAndDedupeDeliveryAlerts(params: {
  alerts: AlertResponse[];
  currentAccountId?: string | null;
  jobsById: Record<string, JobResponse | undefined>;
  deliveriesByRequestId: Record<string, DeliveryResponse | undefined>;
  roomsById?: Record<string, RoomDto>;
  endpointsById?: Record<string, EndpointResponse>;
}): VerifiedDeliveryNotification[] {
  const {
    alerts,
    currentAccountId,
    jobsById,
    deliveriesByRequestId,
    roomsById,
    endpointsById,
  } = params;

  const actorId = normalizeId(currentAccountId);
  if (!actorId || !UUID_PATTERN.test(actorId)) {
    return [];
  }

  const seenAlertIds = new Set<string>();
  const verified: VerifiedDeliveryNotification[] = [];

  for (const alert of alerts || []) {
    if (!alert) continue;

    const notifType = String(alert.notificationType || '').toUpperCase().trim();
    if (notifType !== 'DELIVERY_CREATED') continue;

    const alertStatus = String(alert.status || '').toUpperCase().trim();
    if (alertStatus === 'CLOSED') continue;

    // Bắt buộc alertId hợp lệ & chống trùng theo alertId
    const alertIdKey = normalizeId(alert.alertId);
    if (!alertIdKey || seenAlertIds.has(alertIdKey)) continue;

    // 1. Quyền xem nhiệm vụ hay cùng phòng KHÔNG thay thế recipients đúng tài khoản
    if (!alertRecipientsIncludesAccount(alert, actorId)) continue;

    // 2. Bắt buộc có dataJson.jobId hợp lệ
    const jobId = extractJobIdFromAlert(alert);
    if (!jobId) continue;

    // 3. Đối chiếu Job thực tế từ BE (bản nháp / gửi thất bại / hủy không hiển thị)
    const job = findByIdNormalized(jobsById, jobId);
    if (!job) continue;

    const jobStatusUpper = String(job.status || '').toUpperCase().trim();
    if (!jobStatusUpper || TERMINAL_INACTIVE_JOB_STATUSES.has(jobStatusUpper) || job.cancelRequestedAt) {
      continue;
    }

    // 4. Đối chiếu Delivery & ServiceRequest hợp lệ từ BE + expectedReceiverAccountId
    const serviceRequestId = (job.serviceRequestId || alert.serviceRequestId || '').trim();
    const delivery = findByIdNormalized(deliveriesByRequestId, serviceRequestId);
    if (!delivery || !delivery.request) continue;

    if (String(delivery.request.requestType || '').toUpperCase() !== 'DELIVERY') continue;

    const requestStatus = String(delivery.request.status || '').toUpperCase().trim();
    if (!requestStatus || INACTIVE_SERVICE_REQUEST_STATUSES.has(requestStatus)) continue;

    const receiverCheck = resolveExpectedReceiverId(job, delivery);
    if (!receiverCheck.valid || receiverCheck.accountId !== actorId) {
      continue;
    }

    seenAlertIds.add(alertIdKey);
    verified.push({
      alertId: alert.alertId,
      jobId: job.jobId || jobId,
      serviceRequestId: serviceRequestId || undefined,
      title: resolveDeliveryTitle(job, delivery),
      message: userMessage(alert.message, 'Có đơn giao hàng mới dành cho bạn.'),
      routeSummary: resolveDeliveryRouteSummary(job, delivery, roomsById, endpointsById),
      jobStatus: jobStatusUpper,
      createdAt: alert.createdAt,
      expectedReceiverAccountId: receiverCheck.accountId,
    });
  }

  verified.sort((a, b) => {
    const tA = a.createdAt ? Date.parse(a.createdAt) : 0;
    const tB = b.createdAt ? Date.parse(b.createdAt) : 0;
    return (Number.isFinite(tB) ? tB : 0) - (Number.isFinite(tA) ? tA : 0);
  });

  return verified;
}

export function buildDeliveryNotificationScopeKey(
  baseUrl?: string | null,
  accountId?: string | null
): string {
  const normalizedBaseUrl =
    typeof baseUrl === 'string' ? baseUrl.trim().replace(/\/+$/, '').toLowerCase() : '';
  const normalizedAccountId = normalizeId(accountId);
  if (!normalizedBaseUrl || !UUID_PATTERN.test(normalizedAccountId)) {
    return '';
  }
  return `${normalizedBaseUrl}::${normalizedAccountId}`;
}

export function buildDeliveryNotificationSeenKeys(
  notif: Pick<VerifiedDeliveryNotification, 'alertId' | 'jobId'>
): string[] {
  const keys: string[] = [];
  const alertKey = normalizeId(notif?.alertId);
  if (alertKey) keys.push(`alert:${alertKey}`);
  const jobKey = normalizeId(notif?.jobId);
  if (jobKey) keys.push(`job:${jobKey}`);
  return keys;
}

export function enrichDeliveryNotificationsWithCatalog(params: {
  notifications: VerifiedDeliveryNotification[];
  jobsById?: Record<string, JobResponse | undefined>;
  deliveriesByRequestId?: Record<string, DeliveryResponse | undefined>;
  roomsById?: Record<string, RoomDto | undefined>;
  endpointsById?: Record<string, EndpointResponse | undefined>;
}): VerifiedDeliveryNotification[] {
  const { notifications, jobsById, deliveriesByRequestId, roomsById, endpointsById } = params;
  const hasCatalog =
    (roomsById && Object.keys(roomsById).length > 0) ||
    (endpointsById && Object.keys(endpointsById).length > 0);
  if (!hasCatalog || notifications.length === 0) {
    return notifications;
  }

  return notifications.map((notif) => {
    const job = findByIdNormalized(jobsById, notif.jobId);
    const reqId = notif.serviceRequestId || job?.serviceRequestId;
    const delivery = findByIdNormalized(deliveriesByRequestId, reqId);
    if (!job && !delivery) return notif;
    const routeSummary = resolveDeliveryRouteSummary(job, delivery, roomsById, endpointsById);
    if (routeSummary === notif.routeSummary) return notif;
    return {
      ...notif,
      routeSummary,
    };
  });
}

export interface EvaluateDeliverySignalResult {
  shouldSignal: boolean;
  newlyArrived: VerifiedDeliveryNotification[];
  nextSeenKeys: string[];
  seenKeysChanged: boolean;
  nextBaselineHydrated: true;
}

export function evaluateDeliveryNotificationSignal(input: {
  verifiedNotifications: VerifiedDeliveryNotification[];
  seenKeys: ReadonlySet<string>;
  baselineHydrated: boolean;
  maxSeenKeys?: number;
}): EvaluateDeliverySignalResult {
  const maxSeenKeys =
    typeof input.maxSeenKeys === 'number' && input.maxSeenKeys > 0
      ? Math.floor(input.maxSeenKeys)
      : MAX_DELIVERY_SEEN_KEYS;

  const orderedUniqueSeen: string[] = [];
  const seenSet = new Set<string>();
  const recordKey = (key: string) => {
    if (!key || seenSet.has(key)) return;
    seenSet.add(key);
    orderedUniqueSeen.push(key);
  };

  for (const key of input.seenKeys) {
    if (typeof key === 'string' && key.trim()) {
      recordKey(key.trim());
    }
  }

  const activeKeysSet = new Set<string>();
  for (const notif of input.verifiedNotifications) {
    for (const k of buildDeliveryNotificationSeenKeys(notif)) {
      activeKeysSet.add(k);
    }
  }

  const newlyArrived: VerifiedDeliveryNotification[] = [];
  if (!input.baselineHydrated) {
    for (const key of activeKeysSet) {
      recordKey(key);
    }
  } else {
    for (const notif of input.verifiedNotifications) {
      const keys = buildDeliveryNotificationSeenKeys(notif);
      if (keys.length === 0) continue;
      const alreadySeen = keys.some((k) => seenSet.has(k));
      if (!alreadySeen) {
        newlyArrived.push(notif);
      }
      for (const k of keys) {
        recordKey(k);
      }
    }
  }

  const activeKeys = orderedUniqueSeen.filter((k) => activeKeysSet.has(k));
  const inactiveKeys = orderedUniqueSeen.filter((k) => !activeKeysSet.has(k));
  let nextSeenKeys: string[];
  if (activeKeys.length >= maxSeenKeys) {
    nextSeenKeys = activeKeys.slice(-maxSeenKeys);
  } else {
    const remainingCapacity = maxSeenKeys - activeKeys.length;
    nextSeenKeys = [...inactiveKeys.slice(-remainingCapacity), ...activeKeys];
  }

  const nextSet = new Set(nextSeenKeys);
  const seenKeysChanged =
    nextSet.size !== input.seenKeys.size ||
    nextSeenKeys.some((k) => !input.seenKeys.has(k));

  return {
    shouldSignal: Boolean(input.baselineHydrated && newlyArrived.length > 0),
    newlyArrived,
    nextSeenKeys,
    seenKeysChanged,
    nextBaselineHydrated: true,
  };
}

export interface DeliveryNotificationControllerState {
  scopeKey: string;
  notifications: VerifiedDeliveryNotification[];
  jobsById: Record<string, JobResponse>;
  deliveriesByRequestId: Record<string, DeliveryResponse>;
  missingJobIds: Record<string, true>;
  missingDeliveryRequestIds: Record<string, true>;
  isSyncing: boolean;
  baselineHydrated: boolean;
  lastSyncedAt: number;
  lastSignaledAt: number;
  lastSignaledAlertIds: string[];
}

export function isNotFoundApiError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { status?: unknown; response?: { status?: unknown } };
  const status = Number(candidate.status ?? candidate.response?.status);
  return status === 404;
}

export interface DeliveryNotificationControllerDeps {
  getBaseUrl: () => string;
  getAccountId: () => string | null | undefined;
  isAuthenticated: () => boolean;
  isForeground?: () => boolean;
  fetchDeliveryCreatedAlerts: (size?: number) => Promise<AlertResponse[]>;
  fetchJobDetail: (jobId: string) => Promise<JobResponse>;
  fetchDeliveryById: (requestId: string) => Promise<DeliveryResponse>;
  loadSeenKeys: (scopeKey: string) => Promise<string[]>;
  saveSeenKeys: (scopeKey: string, keys: string[]) => Promise<void>;
  onSignal: (newlyArrived: VerifiedDeliveryNotification[]) => void;
  onStateChange: (state: DeliveryNotificationControllerState) => void;
  now?: () => number;
}

export interface DeliveryNotificationController {
  syncNow: () => Promise<VerifiedDeliveryNotification[]>;
  reset: () => void;
  getState: () => DeliveryNotificationControllerState;
}

function createInitialControllerState(scopeKey = ''): DeliveryNotificationControllerState {
  return {
    scopeKey,
    notifications: [],
    jobsById: {},
    deliveriesByRequestId: {},
    missingJobIds: {},
    missingDeliveryRequestIds: {},
    isSyncing: false,
    baselineHydrated: false,
    lastSyncedAt: 0,
    lastSignaledAt: 0,
    lastSignaledAlertIds: [],
  };
}

export function createDeliveryNotificationController(
  deps: DeliveryNotificationControllerDeps
): DeliveryNotificationController {
  const isForeground = deps.isForeground ?? (() => true);
  const nowFn = deps.now ?? (() => Date.now());

  let state: DeliveryNotificationControllerState = createInitialControllerState();
  let activeScope = '';
  let persistedLoaded = false;
  let seenKeys = new Set<string>();
  let missingJobIds = new Set<string>();
  let missingDeliveryReqIds = new Set<string>();
  let syncSeq = 0;
  let inFlightToken = 0;
  let inFlightPromise: Promise<VerifiedDeliveryNotification[]> | null = null;
  let inFlightScope = '';

  const emitState = () => {
    deps.onStateChange(state);
  };

  const reset = () => {
    syncSeq += 1;
    inFlightToken += 1;
    activeScope = '';
    persistedLoaded = false;
    seenKeys = new Set<string>();
    missingJobIds = new Set<string>();
    missingDeliveryReqIds = new Set<string>();
    inFlightPromise = null;
    inFlightScope = '';
    state = createInitialControllerState();
    emitState();
  };

  const syncNow = (): Promise<VerifiedDeliveryNotification[]> => {
    const authenticated = deps.isAuthenticated();
    const rawAccountId = deps.getAccountId();
    const actorId = normalizeId(rawAccountId);
    const scope = authenticated
      ? buildDeliveryNotificationScopeKey(deps.getBaseUrl(), actorId)
      : '';

    if (!scope) {
      if (
        activeScope ||
        state.scopeKey ||
        state.notifications.length > 0 ||
        state.baselineHydrated ||
        state.isSyncing
      ) {
        reset();
      }
      return Promise.resolve([]);
    }

    if (scope !== activeScope) {
      syncSeq += 1;
      inFlightToken += 1;
      activeScope = scope;
      persistedLoaded = false;
      seenKeys = new Set<string>();
      missingJobIds = new Set<string>();
      missingDeliveryReqIds = new Set<string>();
      inFlightPromise = null;
      inFlightScope = '';
      state = createInitialControllerState(scope);
      emitState();
    }

    if (inFlightPromise && inFlightScope === scope) {
      return inFlightPromise;
    }

    const seq = syncSeq;
    const runToken = (inFlightToken += 1);
    const isStillCurrent = () => {
      const curAuth = deps.isAuthenticated();
      const curScope = curAuth
        ? buildDeliveryNotificationScopeKey(deps.getBaseUrl(), deps.getAccountId())
        : '';
      return syncSeq === seq && activeScope === scope && curScope === scope;
    };

    const runPromise = (async (): Promise<VerifiedDeliveryNotification[]> => {
      state = { ...state, isSyncing: true };
      emitState();

      try {
        if (!persistedLoaded) {
          const storedKeys = await Promise.resolve(deps.loadSeenKeys(scope)).catch(() => [] as string[]);
          if (!isStillCurrent()) return [];
          const mergedSet = new Set(seenKeys);
          for (const k of storedKeys || []) {
            if (typeof k === 'string' && k.trim()) {
              mergedSet.add(k.trim());
            }
          }
          seenKeys = mergedSet;
          persistedLoaded = true;
        }

        const rawAlerts = await deps.fetchDeliveryCreatedAlerts(30);
        if (!isStillCurrent()) return [];

        const candidateAlerts = (rawAlerts || []).filter(
          (alert) =>
            String(alert.notificationType || '').toUpperCase().trim() === 'DELIVERY_CREATED' &&
            String(alert.status || '').toUpperCase().trim() !== 'CLOSED' &&
            alertRecipientsIncludesAccount(alert, actorId)
        );

        if (candidateAlerts.length === 0) {
          if (!isForeground()) {
            return state.notifications;
          }
          const evalEmpty = evaluateDeliveryNotificationSignal({
            verifiedNotifications: [],
            seenKeys,
            baselineHydrated: state.baselineHydrated,
          });
          seenKeys = new Set(evalEmpty.nextSeenKeys);
          state = {
            ...state,
            scopeKey: scope,
            notifications: [],
            baselineHydrated: evalEmpty.nextBaselineHydrated,
            isSyncing: false,
            lastSyncedAt: nowFn(),
          };
          emitState();
          if (evalEmpty.seenKeysChanged) {
            await Promise.resolve(deps.saveSeenKeys(scope, evalEmpty.nextSeenKeys)).catch(() => {});
          }
          return [];
        }

        const PERMANENT_TERMINAL_JOB_STATUSES = new Set(['SUCCEEDED', 'CANCELLED', 'FAILED']);
        const candidateJobIds = Array.from(
          new Set(
            candidateAlerts
              .map((a) => extractJobIdFromAlert(a))
              .filter((id): id is string => {
                if (typeof id !== 'string' || id.length === 0) return false;
                const lower = id.toLowerCase();
                if (missingJobIds.has(lower)) return false;
                const cachedJob = findByIdNormalized(state.jobsById, lower);
                if (cachedJob) {
                  const cachedStatus = String(cachedJob.status || '').toUpperCase().trim();
                  if (PERMANENT_TERMINAL_JOB_STATUSES.has(cachedStatus)) {
                    return false;
                  }
                }
                return true;
              })
          )
        );

        const nextJobsById: Record<string, JobResponse> = { ...state.jobsById };
        if (candidateJobIds.length > 0) {
          const jobResults = await Promise.allSettled(
            candidateJobIds.map((id) => deps.fetchJobDetail(id))
          );
          if (!isStillCurrent()) return [];
          jobResults.forEach((res, idx) => {
            const jId = candidateJobIds[idx].toLowerCase();
            if (res.status === 'fulfilled' && res.value) {
              nextJobsById[jId] = res.value;
            } else {
              if (res.status === 'rejected' && isNotFoundApiError(res.reason)) {
                missingJobIds.add(jId);
              }
              // Fail-closed: nếu BE từ chối / không đọc được job mới nhất thì loại khỏi cache xác minh
              delete nextJobsById[jId];
            }
          });
        }

        const nextDeliveriesByRequestId: Record<string, DeliveryResponse> = {
          ...state.deliveriesByRequestId,
        };
        const reqIdToJob = new Map<string, JobResponse>();
        for (const alert of candidateAlerts) {
          const jobId = extractJobIdFromAlert(alert);
          if (jobId && missingJobIds.has(jobId.toLowerCase())) continue;
          const job = jobId ? findByIdNormalized(nextJobsById, jobId) : undefined;
          const reqId = (job?.serviceRequestId || alert.serviceRequestId || '').trim();
          if (reqId && job) {
            reqIdToJob.set(normalizeId(reqId), job);
          }
        }

        const neededReqIds = Array.from(
          new Set(
            candidateAlerts
              .map((alert) => {
                const jobId = extractJobIdFromAlert(alert);
                if (jobId && missingJobIds.has(jobId.toLowerCase())) return '';
                const job = jobId ? findByIdNormalized(nextJobsById, jobId) : undefined;
                return (job?.serviceRequestId || alert.serviceRequestId || '').trim();
              })
              .filter((reqId) => {
                if (reqId.length === 0) return false;
                if (missingDeliveryReqIds.has(reqId.toLowerCase())) return false;
                const cached = findByIdNormalized(nextDeliveriesByRequestId, reqId);
                if (!cached?.request?.status) return true;
                const cachedStatus = String(cached.request.status).toUpperCase().trim();
                if (cachedStatus !== 'COMPLETED') {
                  const linkedJobStatus = String(reqIdToJob.get(normalizeId(reqId))?.status || '')
                    .toUpperCase()
                    .trim();
                  if (linkedJobStatus === 'SUCCEEDED') return true;
                }
                return INACTIVE_SERVICE_REQUEST_STATUSES.has(cachedStatus) && cachedStatus !== 'COMPLETED';
              })
          )
        );

        const evalDeliveries: Record<string, DeliveryResponse> = {
          ...nextDeliveriesByRequestId,
        };
        if (neededReqIds.length > 0) {
          const delivResults = await Promise.allSettled(
            neededReqIds.map((reqId) => deps.fetchDeliveryById(reqId))
          );
          if (!isStillCurrent()) return [];
          delivResults.forEach((res, idx) => {
            const reqId = neededReqIds[idx];
            if (res.status === 'fulfilled' && res.value) {
              evalDeliveries[reqId] = res.value;
              // Luôn giữ bản ghi mới nhất (kể cả khi đã chuyển sang COMPLETED / đã nhận hàng)
              nextDeliveriesByRequestId[reqId] = res.value;
            } else if (res.status === 'rejected' && isNotFoundApiError(res.reason)) {
              missingDeliveryReqIds.add(reqId.toLowerCase());
            }
          });
        }

        const verified = verifyAndDedupeDeliveryAlerts({
          alerts: candidateAlerts,
          currentAccountId: actorId,
          jobsById: nextJobsById,
          deliveriesByRequestId: evalDeliveries,
        });

        if (!isStillCurrent()) return [];
        if (!isForeground()) {
          return state.notifications;
        }

        const evalResult = evaluateDeliveryNotificationSignal({
          verifiedNotifications: verified,
          seenKeys,
          baselineHydrated: state.baselineHydrated,
        });

        seenKeys = new Set(evalResult.nextSeenKeys);
        const ts = nowFn();
        const missingJobIdsRecord: Record<string, true> = {};
        missingJobIds.forEach((id) => {
          missingJobIdsRecord[id] = true;
        });
        const missingDeliveryReqIdsRecord: Record<string, true> = {};
        missingDeliveryReqIds.forEach((id) => {
          missingDeliveryReqIdsRecord[id] = true;
        });
        state = {
          ...state,
          scopeKey: scope,
          notifications: verified,
          jobsById: nextJobsById,
          deliveriesByRequestId: nextDeliveriesByRequestId,
          missingJobIds: missingJobIdsRecord,
          missingDeliveryRequestIds: missingDeliveryReqIdsRecord,
          baselineHydrated: evalResult.nextBaselineHydrated,
          isSyncing: false,
          lastSyncedAt: ts,
          ...(evalResult.shouldSignal
            ? {
                lastSignaledAt: ts,
                lastSignaledAlertIds: evalResult.newlyArrived.map((n) => n.alertId),
              }
            : {}),
        };
        emitState();

        if (evalResult.shouldSignal) {
          try {
            deps.onSignal(evalResult.newlyArrived);
          } catch {
            // Đảm bảo lỗi rung/âm thanh thiết bị không làm gãy chu kỳ đồng bộ
          }
        }

        if (evalResult.seenKeysChanged) {
          await Promise.resolve(deps.saveSeenKeys(scope, evalResult.nextSeenKeys)).catch(() => {});
        }

        return verified;
      } catch {
        // Giữ nguyên baselineHydrated, seenKeys và danh sách hiện có khi lỗi mạng tạm thời
        return isStillCurrent() ? state.notifications : [];
      } finally {
        if (inFlightToken === runToken) {
          inFlightPromise = null;
          inFlightScope = '';
        }
        if (isStillCurrent() && state.isSyncing) {
          state = { ...state, isSyncing: false };
          emitState();
        }
      }
    })();

    inFlightPromise = runPromise;
    inFlightScope = scope;
    return runPromise;
  };

  return {
    syncNow,
    reset,
    getState: () => state,
  };
}
