import {
  EndpointGroupMemberResponse,
  EndpointGroupResponse,
  EndpointResponse,
  JobDetailResponse,
  JobResponse,
  JobStatus,
  MapResponse,
  NavigationCreateRequest,
  NavigationResponse,
  PageResponse,
  RoomDto,
  ServiceRequestResponse,
} from '../../api/types';

export type StaffPatrolSpeedPreset = 0.15 | 0.25 | 0.35;
export type StaffPatrolPriorityPreset = 'normal' | 'high';

export interface StaffPatrolCheckpointOption {
  id: string;
  targetMode: 'ENDPOINT' | 'ENDPOINT_GROUP';
  endpointId?: string | null;
  endpointGroupId?: string | null;
  primaryEndpointId: string;
  roomId?: string | null;
  label: string;
  code: string;
  subtitle: string;
  category: 'ROOM' | 'WAYPOINT' | 'GROUP';
  xM: number;
  yM: number;
  yawRad: number;
}

export interface StaffPatrolDraft {
  mapId: string;
  title?: string;
  checkpoints: StaffPatrolCheckpointOption[];
  rounds: number;
  speedMps: number;
  priority: StaffPatrolPriorityPreset;
  note?: string;
}

export interface StaffPatrolAttemptStop {
  stopNumber: number;
  totalStops: number;
  roundNumber: number;
  totalRounds: number;
  checkpointId: string;
  primaryEndpointId: string;
  label: string;
  code: string;
  xM: number;
  yM: number;
  idempotencyKey: string;
  payload: NavigationCreateRequest;
  serviceRequestId?: string;
  submitted?: boolean;
}

export interface StaffPatrolSubmissionAttempt {
  batchId: string;
  createdAtIso: string;
  mapId: string;
  title: string;
  rounds: number;
  speedMps: number;
  priorityScore: number;
  note: string;
  stops: StaffPatrolAttemptStop[];
}

export type PatrolMissionOverallStatus =
  | 'RUNNING'
  | 'PAUSED'
  | 'QUEUED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'ATTENTION';

export type PatrolStopVisualStatus =
  | 'DONE'
  | 'RUNNING'
  | 'PAUSED'
  | 'QUEUED'
  | 'CANCELLED'
  | 'FAILED';

export interface PatrolMissionStopItem {
  stopNumber: number;
  roundNumber: number;
  label: string;
  code?: string;
  endpointId?: string | null;
  xM?: number | null;
  yM?: number | null;
  jobId?: string | null;
  jobCode?: string | null;
  serviceRequestId?: string | null;
  requestCode?: string | null;
  rawStatus: string;
  status: PatrolStopVisualStatus;
  statusLabel: string;
  startedAt?: string | null;
  endedAt?: string | null;
  failureReason?: string | null;
}

export interface PatrolMissionRoutePoint {
  endpointId?: string | null;
  label: string;
  xM: number;
  yM: number;
}

export interface PatrolMissionSummary {
  missionId: string;
  kind: 'STAFF_BATCH' | 'WORKFLOW_JOB';
  title: string;
  routeSummary: string;
  mapId: string;
  robotId?: string | null;
  overallStatus: PatrolMissionOverallStatus;
  statusLabel: string;
  statusDetail: string;
  statusColor: string;
  statusBg: string;
  statusBorder: string;
  completedStops: number;
  totalStops: number;
  progressPercent: number;
  rounds: number;
  currentRound: number;
  speedMps?: number | null;
  priority: number;
  note?: string | null;
  createdAt: string;
  startedAt?: string | null;
  endedAt?: string | null;
  activeStop?: PatrolMissionStopItem | null;
  stops: PatrolMissionStopItem[];
  routePoints: PatrolMissionRoutePoint[];
  canCancel: boolean;
}

export interface StaffPatrolDispatchApi {
  createNavigationRequest: (
    payload: NavigationCreateRequest,
    idempotencyKey?: string
  ) => Promise<NavigationResponse>;
  submitServiceRequest: (serviceRequestId: string) => Promise<ServiceRequestResponse>;
  getServiceRequest: (serviceRequestId: string) => Promise<ServiceRequestResponse>;
  cancelServiceRequest: (serviceRequestId: string, reason?: string) => Promise<ServiceRequestResponse>;
  cancelJob: (jobId: string, reason: string) => Promise<JobResponse>;
  getJobs?: (params?: { requestId?: string; page?: number; size?: number }) => Promise<PageResponse<JobResponse>>;
}

const CHARGER_TYPES = new Set(['CHARGER', 'CHARGING_STATION']);

const TERMINAL_JOB_STATUSES = new Set<string>([
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
  'RECOVERY_REQUIRED',
]);

const TERMINAL_REQUEST_STATUSES = new Set<string>([
  'COMPLETED',
  'FAILED',
  'CANCELLED',
  'RECOVERY_REQUIRED',
]);

function isValidNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizeText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function generateShortBatchId(): string {
  const ts = Date.now().toString(36);
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${ts}-${rnd}`;
}

export function isStaffPatrolData(
  data: Record<string, any> | null | undefined,
  note?: string | null
): boolean {
  if (data && typeof data === 'object') {
    if (data.patrol_mission === true || data.patrol_mission === 'true') return true;
    if (typeof data.patrol_batch_id === 'string' && data.patrol_batch_id.trim().length > 0) {
      return true;
    }
  }
  const trimmedNote = normalizeText(note);
  return trimmedNote.startsWith('[TUẦN TRA');
}

export function isNativePatrolJob(job: Partial<JobResponse> | null | undefined): boolean {
  if (!job?.inputJson || typeof job.inputJson !== 'object') return false;
  return Array.isArray((job.inputJson as Record<string, unknown>).checkpoints);
}

export function isPatrolJob(job: Partial<JobResponse> | null | undefined): boolean {
  if (!job) return false;
  if (isNativePatrolJob(job)) return true;
  const input = (job.inputJson || {}) as Record<string, any>;
  return isStaffPatrolData(input, input.note);
}

export function isPatrolServiceRequest(
  request: Partial<ServiceRequestResponse> | null | undefined
): boolean {
  if (!request) return false;
  return isStaffPatrolData(request.requestDataJson as Record<string, any>, request.requestNote);
}

/**
 * Xây dựng danh mục điểm tuần tra khả dụng trên bản đồ đang hoạt động:
 * - Ưu tiên gắn tên Phòng (Room) cùng tầng để Staff chọn nhanh dễ hiểu.
 * - Loại bỏ chân sạc (CHARGER / CHARGING_STATION) khỏi điểm tuần tra.
 */
export function buildStaffPatrolCheckpointCatalog(params: {
  activeMap: MapResponse | null | undefined;
  endpoints: EndpointResponse[];
  rooms?: RoomDto[];
  endpointGroups?: EndpointGroupResponse[];
  groupMembers?: EndpointGroupMemberResponse[];
}): StaffPatrolCheckpointOption[] {
  const { activeMap, endpoints, rooms = [], endpointGroups = [], groupMembers = [] } = params;
  if (!activeMap?.mapId) return [];

  const validRoomsById = new Map<string, RoomDto>();
  for (const room of rooms) {
    if (!room?.roomId || room.active === false) continue;
    if (room.floorId && activeMap.floorId && room.floorId !== activeMap.floorId) continue;
    validRoomsById.set(room.roomId, room);
  }

  const mapEndpoints = endpoints.filter(
    (ep) =>
      ep &&
      ep.mapId === activeMap.mapId &&
      ep.active !== false &&
      !CHARGER_TYPES.has(String(ep.endpointType || '').toUpperCase())
  );

  const endpointsById = new Map<string, EndpointResponse>();
  const roomEndpointCounts = new Map<string, number>();
  for (const ep of mapEndpoints) {
    endpointsById.set(ep.endpointId, ep);
    if (ep.roomId && validRoomsById.has(ep.roomId)) {
      roomEndpointCounts.set(ep.roomId, (roomEndpointCounts.get(ep.roomId) || 0) + 1);
    }
  }

  const options: StaffPatrolCheckpointOption[] = [];
  const coveredGroupRoomIds = new Set<string>();

  // 1. Nhóm điểm đến có điểm chính + dự phòng (nếu đang active trên bản đồ)
  for (const group of endpointGroups) {
    if (!group?.endpointGroupId || group.active === false) continue;
    if (group.mapId && group.mapId !== activeMap.mapId) continue;
    const members = groupMembers
      .filter(
        (m) =>
          m.endpointGroupId === group.endpointGroupId &&
          m.active !== false &&
          m.mapId === activeMap.mapId &&
          endpointsById.has(m.endpointId)
      )
      .sort((a, b) => (a.sequenceNo ?? 0) - (b.sequenceNo ?? 0));
    if (members.length < 2) continue;

    const primaryEp = endpointsById.get(members[0].endpointId);
    if (!primaryEp) continue;

    const linkedRoom = group.roomId ? validRoomsById.get(group.roomId) : undefined;
    if (linkedRoom) {
      coveredGroupRoomIds.add(linkedRoom.roomId);
    }

    options.push({
      id: `group:${group.endpointGroupId}`,
      targetMode: 'ENDPOINT_GROUP',
      endpointGroupId: group.endpointGroupId,
      endpointId: null,
      primaryEndpointId: primaryEp.endpointId,
      roomId: linkedRoom?.roomId ?? null,
      label: linkedRoom ? linkedRoom.roomName : group.groupName || primaryEp.endpointName,
      code: linkedRoom ? linkedRoom.roomCode : group.groupCode || primaryEp.endpointCode,
      subtitle: 'Cửa chính + điểm dự phòng',
      category: 'GROUP',
      xM: Number(primaryEp.xM) || 0,
      yM: Number(primaryEp.yM) || 0,
      yawRad: Number(primaryEp.yawRad) || 0,
    });
  }

  // 2. Từng phòng / điểm dừng trên bản đồ
  for (const ep of mapEndpoints) {
    const linkedRoom = ep.roomId ? validRoomsById.get(ep.roomId) : undefined;
    if (linkedRoom && coveredGroupRoomIds.has(linkedRoom.roomId)) {
      // Đã có tùy chọn nhóm điểm đến thông minh cho phòng này, vẫn cho phép chọn nếu có >2 điểm riêng
      if ((roomEndpointCounts.get(linkedRoom.roomId) || 0) <= 2) {
        continue;
      }
    }

    const multiInSameRoom = linkedRoom ? (roomEndpointCounts.get(linkedRoom.roomId) || 0) > 1 : false;
    const label = linkedRoom
      ? multiInSameRoom
        ? `${linkedRoom.roomName} · ${ep.endpointName}`
        : linkedRoom.roomName
      : ep.endpointName || ep.endpointCode;

    const code = linkedRoom ? linkedRoom.roomCode : ep.endpointCode;
    const subtitle = linkedRoom
      ? `Phòng ${linkedRoom.roomCode}`
      : ep.endpointType === 'WAITING_AREA'
      ? 'Khu chờ'
      : ep.endpointType === 'ROOM_ENTRANCE'
      ? 'Cửa phòng'
      : 'Điểm hành lang';

    options.push({
      id: ep.endpointId,
      targetMode: 'ENDPOINT',
      endpointId: ep.endpointId,
      endpointGroupId: null,
      primaryEndpointId: ep.endpointId,
      roomId: linkedRoom?.roomId ?? null,
      label,
      code,
      subtitle,
      category: linkedRoom ? 'ROOM' : 'WAYPOINT',
      xM: Number(ep.xM) || 0,
      yM: Number(ep.yM) || 0,
      yawRad: Number(ep.yawRad) || 0,
    });
  }

  const categoryRank: Record<StaffPatrolCheckpointOption['category'], number> = {
    GROUP: 0,
    ROOM: 1,
    WAYPOINT: 2,
  };

  return options.sort((a, b) => {
    const rankDiff = categoryRank[a.category] - categoryRank[b.category];
    if (rankDiff !== 0) return rankDiff;
    return a.label.localeCompare(b.label, 'vi');
  });
}

/**
 * Gợi ý nhanh 3..4 điểm tuần tra trải đều trên mặt bằng bệnh viện (Farthest-point sampling)
 */
export function pickQuickSampleCheckpoints(
  catalog: StaffPatrolCheckpointOption[],
  desiredCount = 3
): StaffPatrolCheckpointOption[] {
  if (catalog.length <= desiredCount) return [...catalog];
  const target = Math.max(2, Math.min(6, desiredCount));
  const picked: StaffPatrolCheckpointOption[] = [catalog[0]];
  const usedIds = new Set<string>([catalog[0].id]);

  while (picked.length < target) {
    let bestCandidate: StaffPatrolCheckpointOption | null = null;
    let bestMinDistSq = -1;

    for (const candidate of catalog) {
      if (usedIds.has(candidate.id)) continue;
      let minDistSq = Infinity;
      for (const existing of picked) {
        const dx = candidate.xM - existing.xM;
        const dy = candidate.yM - existing.yM;
        const distSq = dx * dx + dy * dy;
        if (distSq < minDistSq) minDistSq = distSq;
      }
      if (minDistSq > bestMinDistSq) {
        bestMinDistSq = minDistSq;
        bestCandidate = candidate;
      }
    }

    if (!bestCandidate) break;
    picked.push(bestCandidate);
    usedIds.add(bestCandidate.id);
  }

  return picked;
}

export function buildDefaultPatrolTitle(
  checkpoints: StaffPatrolCheckpointOption[],
  rounds = 1
): string {
  if (checkpoints.length === 0) return 'Tuần tra khu vực';
  const shortNames = checkpoints.slice(0, 3).map((c) => c.label);
  const routePreview =
    checkpoints.length > 3
      ? `${shortNames.join(' → ')} (+${checkpoints.length - 3})`
      : shortNames.join(' → ');
  return rounds > 1 ? `Tuần tra ${rounds} vòng: ${routePreview}` : `Tuần tra: ${routePreview}`;
}

export function validateStaffPatrolDraft(draft: Partial<StaffPatrolDraft>): string | null {
  if (!normalizeText(draft.mapId)) {
    return 'Chưa có bản đồ hoạt động để giao nhiệm vụ tuần tra.';
  }
  const checkpoints = Array.isArray(draft.checkpoints) ? draft.checkpoints : [];
  if (checkpoints.length < 2) {
    return 'Hãy chọn ít nhất 2 điểm cần tuần tra trên bản đồ.';
  }
  if (checkpoints.length > 6) {
    return 'Tối đa 6 điểm tuần tra cho mỗi lộ trình để dễ theo dõi.';
  }
  const uniqueIds = new Set(checkpoints.map((c) => c.id));
  if (uniqueIds.size !== checkpoints.length) {
    return 'Các điểm trong 1 vòng tuần tra không được trùng nhau.';
  }
  const rounds = Number(draft.rounds ?? 1);
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 3) {
    return 'Số vòng tuần tra phải từ 1 đến 3 vòng.';
  }
  const speed = Number(draft.speedMps ?? 0.25);
  if (!Number.isFinite(speed) || speed < 0.1 || speed > 0.35) {
    return 'Tốc độ di chuyển phải nằm trong khoảng 0.10 – 0.35 m/s.';
  }
  const note = normalizeText(draft.note);
  if (note.length > 300) {
    return 'Ghi chú tuần tra tối đa 300 ký tự.';
  }
  return null;
}

/**
 * Chuẩn bị gói nhiệm vụ tuần tra bất biến kèm Idempotency-Key từng chặng để chống tạo trùng khi rớt mạng.
 */
export function prepareStaffPatrolAttempt(
  draft: StaffPatrolDraft,
  options?: { batchId?: string; nowIso?: string }
): StaffPatrolSubmissionAttempt {
  const validationError = validateStaffPatrolDraft(draft);
  if (validationError) {
    throw new Error(validationError);
  }

  const batchId = normalizeText(options?.batchId) || generateShortBatchId();
  const createdAtIso = normalizeText(options?.nowIso) || new Date().toISOString();
  const rounds = Math.max(1, Math.min(3, Math.trunc(draft.rounds || 1)));
  const speedMps = Number(Number(draft.speedMps || 0.25).toFixed(2));
  const priorityScore = draft.priority === 'high' ? 80 : 50;
  const cleanNote = normalizeText(draft.note);
  const title =
    normalizeText(draft.title) || buildDefaultPatrolTitle(draft.checkpoints, rounds);

  const totalStops = draft.checkpoints.length * rounds;
  const routeLabels = draft.checkpoints.map((c) => c.label);
  const routePoints = draft.checkpoints.map((c) => ({
    endpointId: c.primaryEndpointId,
    label: c.label,
    xM: Number(c.xM.toFixed(3)),
    yM: Number(c.yM.toFixed(3)),
  }));

  const stops: StaffPatrolAttemptStop[] = [];
  for (let roundIdx = 0; roundIdx < rounds; roundIdx += 1) {
    const roundNumber = roundIdx + 1;
    for (let cpIdx = 0; cpIdx < draft.checkpoints.length; cpIdx += 1) {
      const cp = draft.checkpoints[cpIdx];
      const stopNumber = roundIdx * draft.checkpoints.length + cpIdx + 1;
      const idempotencyKey = `staff-patrol-${batchId}-s${stopNumber}`;
      const notePrefix = `[TUẦN TRA ${stopNumber}/${totalStops}] ${title}`;
      const requestNote = cleanNote ? `${notePrefix} — ${cleanNote}` : notePrefix;

      const payload: NavigationCreateRequest = {
        mapId: draft.mapId,
        navigationMode: 'STANDARD',
        targetMode: cp.targetMode,
        destinationEndpointId: cp.targetMode === 'ENDPOINT' ? cp.endpointId ?? cp.primaryEndpointId : null,
        destinationGroupId: cp.targetMode === 'ENDPOINT_GROUP' ? cp.endpointGroupId ?? null : null,
        roomId: cp.roomId ?? null,
        passengerCount: 1,
        priority: priorityScore,
        arrivalInstruction: `Điểm tuần tra ${stopNumber}/${totalStops}: ${cp.label}`,
        note: requestNote.slice(0, 3900),
        data: {
          patrol_mission: true,
          patrol_batch_id: batchId,
          patrol_title: title,
          patrol_note: cleanNote || null,
          patrol_created_at: createdAtIso,
          patrol_stop_index: stopNumber,
          patrol_total_stops: totalStops,
          patrol_round: roundNumber,
          patrol_total_rounds: rounds,
          patrol_checkpoint_count: draft.checkpoints.length,
          patrol_stop_label: cp.label,
          patrol_stop_code: cp.code,
          patrol_stop_endpoint_id: cp.primaryEndpointId,
          patrol_stop_x_m: Number(cp.xM.toFixed(3)),
          patrol_stop_y_m: Number(cp.yM.toFixed(3)),
          patrol_route_labels: routeLabels,
          patrol_route_points: routePoints,
          max_speed_mps: speedMps,
          arrival_text: `Đã kiểm tra điểm ${stopNumber} trên ${totalStops}: ${cp.label}.`,
        },
      };

      stops.push({
        stopNumber,
        totalStops,
        roundNumber,
        totalRounds: rounds,
        checkpointId: cp.id,
        primaryEndpointId: cp.primaryEndpointId,
        label: cp.label,
        code: cp.code,
        xM: cp.xM,
        yM: cp.yM,
        idempotencyKey,
        payload,
      });
    }
  }

  return {
    batchId,
    createdAtIso,
    mapId: draft.mapId,
    title,
    rounds,
    speedMps,
    priorityScore,
    note: cleanNote,
    stops,
  };
}

/**
 * Gửi tuần tự các điểm tuần tra lên BE để đảm bảo hàng đợi FIFO chính xác tuyệt đối,
 * có hỗ trợ phục hồi an toàn nếu mạng chập chờn giữa chừng.
 */
export async function submitStaffPatrolAttempt(
  attempt: StaffPatrolSubmissionAttempt,
  api: StaffPatrolDispatchApi,
  options?: {
    onProgress?: (completedStops: number, totalStops: number) => void;
    isCancelled?: () => boolean;
  }
): Promise<{
  batchId: string;
  serviceRequests: ServiceRequestResponse[];
  jobs: JobResponse[];
}> {
  const serviceRequests: ServiceRequestResponse[] = [];
  const total = attempt.stops.length;

  for (let idx = 0; idx < total; idx += 1) {
    if (options?.isCancelled?.()) {
      throw new Error('Đã dừng thao tác gửi nhiệm vụ tuần tra.');
    }

    const stop = attempt.stops[idx];
    let currentReq: ServiceRequestResponse | null = null;

    if (stop.serviceRequestId && stop.submitted) {
      currentReq = await api.getServiceRequest(stop.serviceRequestId).catch(() => null);
    }

    if (!currentReq) {
      const created = await api.createNavigationRequest(stop.payload, stop.idempotencyKey);
      stop.serviceRequestId = created.request.serviceRequestId;
      currentReq = created.request;
    }

    if (currentReq.status === 'DRAFT') {
      try {
        currentReq = await api.submitServiceRequest(currentReq.serviceRequestId);
      } catch (err: any) {
        if (err?.status === 422 || err?.status === 409) {
          const refreshed = await api.getServiceRequest(currentReq.serviceRequestId).catch(() => null);
          if (refreshed && refreshed.status !== 'DRAFT') {
            currentReq = refreshed;
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }
    }

    stop.submitted = true;
    serviceRequests.push(currentReq);
    options?.onProgress?.(idx + 1, total);
  }

  const jobs: JobResponse[] = [];
  if (api.getJobs) {
    const settled = await Promise.allSettled(
      serviceRequests.map((req) => api.getJobs!({ requestId: req.serviceRequestId, page: 0, size: 1 }))
    );
    for (const res of settled) {
      if (res.status === 'fulfilled' && res.value?.content?.[0]) {
        jobs.push(res.value.content[0]);
      }
    }
  }

  return {
    batchId: attempt.batchId,
    serviceRequests,
    jobs,
  };
}

function mapStopVisualStatus(params: {
  job?: JobResponse | null;
  request?: ServiceRequestResponse | null;
}): { status: PatrolStopVisualStatus; statusLabel: string; rawStatus: string } {
  const { job, request } = params;
  if (job) {
    const st = String(job.status || '').toUpperCase() as JobStatus;
    if (job.cancelRequestedAt && !TERMINAL_JOB_STATUSES.has(st)) {
      return { status: 'CANCELLED', statusLabel: 'Đang dừng...', rawStatus: st };
    }
    switch (st) {
      case 'SUCCEEDED':
        return { status: 'DONE', statusLabel: 'Đã làm xong', rawStatus: st };
      case 'RUNNING':
      case 'ACCEPTED':
        return { status: 'RUNNING', statusLabel: 'Đang di chuyển tới', rawStatus: st };
      case 'SUSPENDING':
      case 'SUSPENDED':
        return { status: 'PAUSED', statusLabel: 'Tạm dừng', rawStatus: st };
      case 'QUEUED':
        return { status: 'QUEUED', statusLabel: 'Đang chờ lượt', rawStatus: st };
      case 'CANCELLED':
        return { status: 'CANCELLED', statusLabel: 'Đã hủy', rawStatus: st };
      case 'FAILED':
      case 'RECOVERY_REQUIRED':
        return { status: 'FAILED', statusLabel: 'Cần kiểm tra', rawStatus: st };
      default:
        return { status: 'QUEUED', statusLabel: 'Đang xử lý', rawStatus: st || 'UNKNOWN' };
    }
  }

  const reqStatus = String(request?.status || 'QUEUED').toUpperCase();
  switch (reqStatus) {
    case 'COMPLETED':
      return { status: 'DONE', statusLabel: 'Đã làm xong', rawStatus: reqStatus };
    case 'IN_PROGRESS':
    case 'RUNNING':
      return { status: 'RUNNING', statusLabel: 'Đang di chuyển tới', rawStatus: reqStatus };
    case 'CANCELLED':
      return { status: 'CANCELLED', statusLabel: 'Đã hủy', rawStatus: reqStatus };
    case 'FAILED':
    case 'RECOVERY_REQUIRED':
      return { status: 'FAILED', statusLabel: 'Cần kiểm tra', rawStatus: reqStatus };
    default:
      return { status: 'QUEUED', statusLabel: 'Đang chờ lượt', rawStatus: reqStatus };
  }
}

function statusPalette(overall: PatrolMissionOverallStatus): {
  color: string;
  bg: string;
  border: string;
} {
  switch (overall) {
    case 'RUNNING':
      return { color: '#0369A1', bg: '#E0F2FE', border: '#7DD3FC' };
    case 'PAUSED':
      return { color: '#B45309', bg: '#FEF3C7', border: '#FCD34D' };
    case 'QUEUED':
      return { color: '#4338CA', bg: '#EEF2FF', border: '#C7D2FE' };
    case 'COMPLETED':
      return { color: '#047857', bg: '#D1FAE5', border: '#6EE7B7' };
    case 'CANCELLED':
      return { color: '#475569', bg: '#F1F5F9', border: '#CBD5E1' };
    case 'ATTENTION':
      return { color: '#B91C1C', bg: '#FEE2E2', border: '#FCA5A5' };
  }
}

function resolveEndpointDisplay(
  endpointId: string | null | undefined,
  endpointsById: Map<string, EndpointResponse>,
  roomsById: Map<string, RoomDto>
): { label: string; code?: string; xM?: number; yM?: number } {
  if (!endpointId) return { label: 'Điểm tuần tra' };
  const ep = endpointsById.get(endpointId);
  if (!ep) return { label: `Điểm ${endpointId.slice(0, 6)}` };
  const room = ep.roomId ? roomsById.get(ep.roomId) : undefined;
  return {
    label: room ? room.roomName : ep.endpointName || ep.endpointCode,
    code: room ? room.roomCode : ep.endpointCode,
    xM: ep.xM,
    yM: ep.yM,
  };
}

/**
 * Tổng hợp cả lô tuần tra của Staff (`patrol_mission: true`) lẫn Job tuần tra mẫu (`checkpoints[]`)
 * thành danh sách nhiệm vụ tuần tra thống nhất, rõ trạng thái "Đang làm / Đang chờ / Đã làm xong".
 */
export function aggregatePatrolMissions(params: {
  jobs: JobResponse[];
  serviceRequests?: ServiceRequestResponse[];
  jobDetailsById?: Record<string, JobDetailResponse>;
  endpoints?: EndpointResponse[];
  rooms?: RoomDto[];
}): PatrolMissionSummary[] {
  const {
    jobs = [],
    serviceRequests = [],
    jobDetailsById = {},
    endpoints = [],
    rooms = [],
  } = params;

  const endpointsById = new Map<string, EndpointResponse>();
  for (const ep of endpoints) {
    if (ep?.endpointId) endpointsById.set(ep.endpointId, ep);
  }
  const roomsById = new Map<string, RoomDto>();
  for (const r of rooms) {
    if (r?.roomId) roomsById.set(r.roomId, r);
  }

  const jobsByRequestId = new Map<string, JobResponse>();
  for (const rawJob of jobs) {
    const detailed = jobDetailsById[rawJob.jobId]?.job;
    const job = detailed ? { ...rawJob, ...detailed } : rawJob;
    if (job.serviceRequestId) {
      jobsByRequestId.set(job.serviceRequestId, job);
    }
  }

  interface BatchBucket {
    batchId: string;
    entries: Array<{
      job?: JobResponse;
      request?: ServiceRequestResponse;
      data: Record<string, any>;
    }>;
  }

  const staffBatches = new Map<string, BatchBucket>();
  const seenRequestIds = new Set<string>();
  const nativePatrolJobs: JobResponse[] = [];

  for (const rawJob of jobs) {
    const detailed = jobDetailsById[rawJob.jobId]?.job;
    const job = detailed ? { ...rawJob, ...detailed } : rawJob;
    if (isNativePatrolJob(job)) {
      nativePatrolJobs.push(job);
      continue;
    }
    const input = (job.inputJson || {}) as Record<string, any>;
    if (!isStaffPatrolData(input, input.note)) continue;

    if (job.serviceRequestId) seenRequestIds.add(job.serviceRequestId);
    const batchId =
      normalizeText(input.patrol_batch_id) || `single-${job.serviceRequestId || job.jobId}`;
    const bucket = staffBatches.get(batchId) || { batchId, entries: [] };
    bucket.entries.push({ job, data: input });
    staffBatches.set(batchId, bucket);
  }

  for (const req of serviceRequests) {
    if (!isPatrolServiceRequest(req)) continue;
    if (seenRequestIds.has(req.serviceRequestId)) {
      const data = (req.requestDataJson || {}) as Record<string, any>;
      const batchId = normalizeText(data.patrol_batch_id) || `single-${req.serviceRequestId}`;
      const bucket = staffBatches.get(batchId);
      const matched = bucket?.entries.find(
        (e) => e.job?.serviceRequestId === req.serviceRequestId
      );
      if (matched) {
        matched.request = req;
        matched.data = { ...data, ...matched.data };
      }
      continue;
    }

    const linkedJob = jobsByRequestId.get(req.serviceRequestId);
    const data = {
      ...((req.requestDataJson || {}) as Record<string, any>),
      ...((linkedJob?.inputJson || {}) as Record<string, any>),
    };
    const batchId = normalizeText(data.patrol_batch_id) || `single-${req.serviceRequestId}`;
    const bucket = staffBatches.get(batchId) || { batchId, entries: [] };
    bucket.entries.push({ job: linkedJob, request: req, data });
    staffBatches.set(batchId, bucket);
  }

  const summaries: PatrolMissionSummary[] = [];

  // 1. Tổng hợp từng lô nhiệm vụ tuần tra do Staff tạo
  for (const bucket of staffBatches.values()) {
    if (bucket.entries.length === 0) continue;

    const sortedEntries = [...bucket.entries].sort((a, b) => {
      const idxA = Number(a.data.patrol_stop_index || 0);
      const idxB = Number(b.data.patrol_stop_index || 0);
      if (idxA !== idxB) return idxA - idxB;
      const timeA = Date.parse(a.job?.queuedAt || a.request?.requestedAt || '') || 0;
      const timeB = Date.parse(b.job?.queuedAt || b.request?.requestedAt || '') || 0;
      return timeA - timeB;
    });

    const first = sortedEntries[0];
    const firstData = first.data;
    const declaredTotal = Number(firstData.patrol_total_stops) || sortedEntries.length;
    const totalStops = Math.max(declaredTotal, sortedEntries.length);
    const rounds = Math.max(1, Number(firstData.patrol_total_rounds) || 1);
    const speedMps = isValidNumber(Number(firstData.max_speed_mps))
      ? Number(firstData.max_speed_mps)
      : null;

    const stops: PatrolMissionStopItem[] = sortedEntries.map((entry, index) => {
      const d = entry.data;
      const stopNumber = Number(d.patrol_stop_index) || index + 1;
      const roundNumber = Number(d.patrol_round) || 1;
      const endpointId =
        normalizeText(d.patrol_stop_endpoint_id) ||
        normalizeText(d.endpoint_id) ||
        null;
      const fallbackDisplay = resolveEndpointDisplay(endpointId, endpointsById, roomsById);
      const label = normalizeText(d.patrol_stop_label) || fallbackDisplay.label;
      const code = normalizeText(d.patrol_stop_code) || fallbackDisplay.code;
      const xM = isValidNumber(Number(d.patrol_stop_x_m))
        ? Number(d.patrol_stop_x_m)
        : fallbackDisplay.xM ?? null;
      const yM = isValidNumber(Number(d.patrol_stop_y_m))
        ? Number(d.patrol_stop_y_m)
        : fallbackDisplay.yM ?? null;

      const visual = mapStopVisualStatus({ job: entry.job, request: entry.request });

      return {
        stopNumber,
        roundNumber,
        label,
        code,
        endpointId,
        xM,
        yM,
        jobId: entry.job?.jobId ?? null,
        jobCode: entry.job?.jobCode ?? null,
        serviceRequestId: entry.request?.serviceRequestId ?? entry.job?.serviceRequestId ?? null,
        requestCode: entry.request?.requestCode ?? null,
        rawStatus: visual.rawStatus,
        status: visual.status,
        statusLabel: visual.statusLabel,
        startedAt: entry.job?.startedAt ?? null,
        endedAt: entry.job?.endedAt ?? entry.request?.completedAt ?? entry.request?.cancelledAt ?? null,
        failureReason: entry.job?.failureReason ?? null,
      };
    });

    const completedStops = stops.filter((s) => s.status === 'DONE').length;
    const runningStop = stops.find((s) => s.status === 'RUNNING') || null;
    const pausedStop = stops.find((s) => s.status === 'PAUSED') || null;
    const nextQueuedStop = stops.find((s) => s.status === 'QUEUED') || null;
    const failedStop = stops.find((s) => s.status === 'FAILED') || null;
    const cancelledCount = stops.filter((s) => s.status === 'CANCELLED').length;
    const hasOpenStops = Boolean(runningStop || pausedStop || nextQueuedStop);

    let overallStatus: PatrolMissionOverallStatus = 'QUEUED';
    let statusLabel = 'Đang chờ lượt';
    let statusDetail = `Hàng đợi · 0/${totalStops} điểm`;

    if (runningStop) {
      overallStatus = 'RUNNING';
      statusLabel = 'Đang làm';
      statusDetail = `Đang tới điểm ${runningStop.stopNumber}/${totalStops}: ${runningStop.label}`;
    } else if (pausedStop) {
      overallStatus = 'PAUSED';
      statusLabel = 'Tạm dừng';
      statusDetail = `Tạm dừng tại điểm ${pausedStop.stopNumber}/${totalStops}`;
    } else if (nextQueuedStop) {
      if (completedStops > 0) {
        overallStatus = 'RUNNING';
        statusLabel = 'Đang làm';
        statusDetail = `Đã xong ${completedStops}/${totalStops} · Chuẩn bị tới ${nextQueuedStop.label}`;
      } else {
        overallStatus = 'QUEUED';
        statusLabel = 'Đang chờ lượt';
        statusDetail = `Chờ robot nhận tuyến (${totalStops} điểm)`;
      }
    } else if (failedStop) {
      overallStatus = 'ATTENTION';
      statusLabel = 'Cần kiểm tra';
      statusDetail = failedStop.failureReason || `Gián đoạn tại điểm ${failedStop.stopNumber}/${totalStops}`;
    } else if (completedStops >= totalStops || (completedStops === stops.length && completedStops > 0)) {
      overallStatus = 'COMPLETED';
      statusLabel = 'Đã làm xong';
      statusDetail = `Hoàn tất ${completedStops}/${totalStops} điểm tuần tra`;
    } else if (cancelledCount > 0) {
      overallStatus = 'CANCELLED';
      statusLabel = 'Đã dừng';
      statusDetail =
        completedStops > 0
          ? `Đã dừng sớm (hoàn thành ${completedStops}/${totalStops} điểm)`
          : 'Nhiệm vụ tuần tra đã được hủy';
    }

    const palette = statusPalette(overallStatus);
    const activeStop = runningStop || pausedStop || nextQueuedStop || stops[stops.length - 1] || null;
    const currentRound = activeStop?.roundNumber || rounds;

    const rawRouteLabels: string[] = Array.isArray(firstData.patrol_route_labels)
      ? firstData.patrol_route_labels.filter((x: unknown) => typeof x === 'string')
      : Array.from(new Set(stops.map((s) => s.label)));
    const routeSummary = rawRouteLabels.join(' → ');

    let routePoints: PatrolMissionRoutePoint[] = [];
    if (Array.isArray(firstData.patrol_route_points)) {
      routePoints = firstData.patrol_route_points
        .filter((p: any) => p && isValidNumber(Number(p.xM)) && isValidNumber(Number(p.yM)))
        .map((p: any) => ({
          endpointId: p.endpointId ?? null,
          label: normalizeText(p.label) || 'Điểm tuần tra',
          xM: Number(p.xM),
          yM: Number(p.yM),
        }));
    }
    if (routePoints.length === 0) {
      const seenEp = new Set<string>();
      for (const s of stops) {
        if (isValidNumber(s.xM) && isValidNumber(s.yM)) {
          const key = s.endpointId || `${s.xM}:${s.yM}`;
          if (!seenEp.has(key)) {
            seenEp.add(key);
            routePoints.push({
              endpointId: s.endpointId,
              label: s.label,
              xM: s.xM,
              yM: s.yM,
            });
          }
        }
      }
    }

    const robotWithId = sortedEntries.find((e) => e.job?.robotId)?.job?.robotId ?? null;
    const mapId =
      first.job?.mapId ||
      normalizeText(firstData.map_id) ||
      '';
    const createdAt =
      normalizeText(firstData.patrol_created_at) ||
      first.request?.requestedAt ||
      first.job?.queuedAt ||
      first.job?.startedAt ||
      new Date().toISOString();

    const startedAt =
      stops.find((s) => s.startedAt)?.startedAt ?? null;
    const endedAt =
      !hasOpenStops ? stops[stops.length - 1]?.endedAt ?? null : null;

    const progressPercent =
      overallStatus === 'COMPLETED'
        ? 100
        : Math.min(99, Math.round((completedStops / Math.max(1, totalStops)) * 100));

    summaries.push({
      missionId: bucket.batchId,
      kind: 'STAFF_BATCH',
      title: normalizeText(firstData.patrol_title) || `Tuần tra ${rawRouteLabels.length} điểm`,
      routeSummary,
      mapId,
      robotId: robotWithId,
      overallStatus,
      statusLabel,
      statusDetail,
      statusColor: palette.color,
      statusBg: palette.bg,
      statusBorder: palette.border,
      completedStops,
      totalStops,
      progressPercent,
      rounds,
      currentRound,
      speedMps,
      priority: first.job?.priority ?? first.request?.priority ?? 50,
      note: normalizeText(firstData.patrol_note) || null,
      createdAt,
      startedAt,
      endedAt,
      activeStop,
      stops,
      routePoints,
      canCancel: hasOpenStops,
    });
  }

  // 2. Tổng hợp các Job tuần tra mẫu (WF_PATROL_TEMPLATE) nếu có trên hệ thống
  for (const job of nativePatrolJobs) {
    const detail = jobDetailsById[job.jobId];
    const patrolState = detail?.patrol;
    const input = (job.inputJson || {}) as Record<string, any>;
    const checkpointIds: string[] = Array.isArray(input.checkpoints)
      ? input.checkpoints.map((c: unknown) => String(c))
      : [];
    const rounds = Math.max(1, Number(patrolState?.repeatCount ?? input.repeat_count ?? 1));
    const currentRound = Math.max(1, Number(patrolState?.round ?? 1));
    const totalStops = Math.max(1, checkpointIds.length * rounds);
    const visual = mapStopVisualStatus({ job });

    const stops: PatrolMissionStopItem[] = checkpointIds.map((epId, idx) => {
      const display = resolveEndpointDisplay(epId, endpointsById, roomsById);
      const isTarget = patrolState?.targetEndpointId === epId;
      const stopStatus: PatrolStopVisualStatus =
        job.status === 'SUCCEEDED'
          ? 'DONE'
          : isTarget && (job.status === 'RUNNING' || job.status === 'ACCEPTED')
          ? 'RUNNING'
          : isTarget && (job.status === 'SUSPENDED' || job.status === 'SUSPENDING')
          ? 'PAUSED'
          : visual.status === 'CANCELLED'
          ? 'CANCELLED'
          : visual.status === 'FAILED'
          ? 'FAILED'
          : 'QUEUED';

      return {
        stopNumber: idx + 1,
        roundNumber: currentRound,
        label: display.label,
        code: display.code,
        endpointId: epId,
        xM: display.xM ?? null,
        yM: display.yM ?? null,
        jobId: job.jobId,
        jobCode: job.jobCode,
        rawStatus: job.status,
        status: stopStatus,
        statusLabel:
          stopStatus === 'DONE'
            ? 'Đã làm xong'
            : stopStatus === 'RUNNING'
            ? 'Đang di chuyển tới'
            : stopStatus === 'PAUSED'
            ? 'Tạm dừng'
            : stopStatus === 'CANCELLED'
            ? 'Đã hủy'
            : stopStatus === 'FAILED'
            ? 'Cần kiểm tra'
            : 'Trong lộ trình',
      };
    });

    let overallStatus: PatrolMissionOverallStatus = 'QUEUED';
    if (job.status === 'RUNNING' || job.status === 'ACCEPTED') overallStatus = 'RUNNING';
    else if (job.status === 'SUSPENDED' || job.status === 'SUSPENDING') overallStatus = 'PAUSED';
    else if (job.status === 'SUCCEEDED') overallStatus = 'COMPLETED';
    else if (job.status === 'CANCELLED') overallStatus = 'CANCELLED';
    else if (job.status === 'FAILED' || job.status === 'RECOVERY_REQUIRED') overallStatus = 'ATTENTION';

    const palette = statusPalette(overallStatus);
    const activeStop =
      stops.find((s) => s.status === 'RUNNING' || s.status === 'PAUSED') || stops[0] || null;
    const completedStops =
      overallStatus === 'COMPLETED'
        ? totalStops
        : Math.min(totalStops, Math.max(0, (currentRound - 1) * checkpointIds.length));

    const routePoints: PatrolMissionRoutePoint[] = stops
      .filter((s) => isValidNumber(s.xM) && isValidNumber(s.yM))
      .map((s) => ({
        endpointId: s.endpointId,
        label: s.label,
        xM: s.xM as number,
        yM: s.yM as number,
      }));

    summaries.push({
      missionId: `job:${job.jobId}`,
      kind: 'WORKFLOW_JOB',
      title: `Tuần tra tự động (${checkpointIds.length} điểm)`,
      routeSummary: stops.map((s) => s.label).join(' → '),
      mapId: job.mapId,
      robotId: job.robotId ?? null,
      overallStatus,
      statusLabel:
        overallStatus === 'RUNNING'
          ? 'Đang làm'
          : overallStatus === 'PAUSED'
          ? 'Tạm dừng'
          : overallStatus === 'COMPLETED'
          ? 'Đã làm xong'
          : overallStatus === 'CANCELLED'
          ? 'Đã dừng'
          : overallStatus === 'ATTENTION'
          ? 'Cần kiểm tra'
          : 'Đang chờ lượt',
      statusDetail:
        overallStatus === 'RUNNING' && activeStop
          ? `Vòng ${currentRound}/${rounds} · Đang tới ${activeStop.label}`
          : overallStatus === 'COMPLETED'
          ? `Hoàn tất ${rounds} vòng tuần tra`
          : visual.statusLabel,
      statusColor: palette.color,
      statusBg: palette.bg,
      statusBorder: palette.border,
      completedStops,
      totalStops,
      progressPercent:
        overallStatus === 'COMPLETED'
          ? 100
          : Math.round((completedStops / Math.max(1, totalStops)) * 100),
      rounds,
      currentRound,
      speedMps: isValidNumber(Number(input.max_speed_mps)) ? Number(input.max_speed_mps) : null,
      priority: job.priority,
      note: null,
      createdAt: job.queuedAt || job.startedAt || new Date().toISOString(),
      startedAt: job.startedAt ?? null,
      endedAt: job.endedAt ?? null,
      activeStop,
      stops,
      routePoints,
      canCancel: !TERMINAL_JOB_STATUSES.has(job.status),
    });
  }

  // Sắp xếp ưu tiên: Đang làm -> Tạm dừng -> Đang chờ -> Cần kiểm tra -> Mới nhất
  const statusOrder: Record<PatrolMissionOverallStatus, number> = {
    RUNNING: 0,
    PAUSED: 1,
    QUEUED: 2,
    ATTENTION: 3,
    COMPLETED: 4,
    CANCELLED: 5,
  };

  return summaries.sort((a, b) => {
    const rankDiff = statusOrder[a.overallStatus] - statusOrder[b.overallStatus];
    if (rankDiff !== 0) return rankDiff;
    const tA = Date.parse(a.createdAt) || 0;
    const tB = Date.parse(b.createdAt) || 0;
    return tB - tA;
  });
}

/**
 * Dừng toàn bộ các điểm còn lại của nhiệm vụ tuần tra (hủy cả ServiceRequest lẫn Job chưa hoàn tất).
 */
export async function cancelPatrolMission(
  mission: PatrolMissionSummary,
  api: Pick<StaffPatrolDispatchApi, 'cancelServiceRequest' | 'cancelJob'>,
  reason = 'Nhân viên dừng nhiệm vụ tuần tra từ ứng dụng'
): Promise<{ cancelledCount: number }> {
  const cleanReason = normalizeText(reason) || 'Nhân viên dừng nhiệm vụ tuần tra từ ứng dụng';

  if (mission.kind === 'WORKFLOW_JOB') {
    const jobId = mission.stops[0]?.jobId;
    if (!jobId) return { cancelledCount: 0 };
    await api.cancelJob(jobId, cleanReason);
    return { cancelledCount: 1 };
  }

  let cancelledCount = 0;
  const targetStops = mission.stops.filter(
    (s) => s.status === 'RUNNING' || s.status === 'PAUSED' || s.status === 'QUEUED'
  );

  for (const stop of targetStops) {
    if (stop.serviceRequestId && !TERMINAL_REQUEST_STATUSES.has(stop.rawStatus)) {
      try {
        await api.cancelServiceRequest(stop.serviceRequestId, cleanReason);
        cancelledCount += 1;
        continue;
      } catch (err: any) {
        // Nếu request đã sang trạng thái khác, fallback sang hủy trực tiếp Job bên dưới
        if (!stop.jobId) throw err;
      }
    }
    if (stop.jobId && !TERMINAL_JOB_STATUSES.has(stop.rawStatus)) {
      await api.cancelJob(stop.jobId, cleanReason);
      cancelledCount += 1;
    }
  }

  return { cancelledCount };
}
