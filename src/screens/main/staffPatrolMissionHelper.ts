import {
  EndpointGroupMemberResponse,
  EndpointGroupResponse,
  EndpointResponse,
  JobDetailResponse,
  JobCloseState,
  JobResponse,
  JobStatus,
  MapResponse,
  NavigationCreateRequest,
  NavigationResponse,
  PageResponse,
  PublishedWorkflowSummaryResponse,
  RoomDto,
  ScheduleResponse,
  PublishedPatrolRoute,
  ServiceRequestResponse,
  WorkflowDetailResponse,
  WorkflowJobCreateRequest,
  WorkflowJobCreateResult,
} from '../../api/types';
import { extractPatrolJobCheckpoints } from './patrolScheduleHelper';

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

export interface AdminPatrolFlowItem {
  flowId: string;
  kind: 'FIXED_ROUTE' | 'PUBLISHED_TEMPLATE';
  workflowId: string;
  workflowCode: string;
  flowName: string;
  description: string;
  mapId?: string | null;
  checkpointCount: number;
  lockedPriority?: number | null;
  lockedRounds: number;
  repeatCountSetting?: number;
  lockedSpeedMps: number;
  sensingWindowSec?: number | null;
  fallDetectionEnabled?: boolean;
  acceptsCheckpointsInput?: boolean;
  maxDurationSec?: number | null;
  fixedCheckpoints: StaffPatrolCheckpointOption[];
  stopLabels?: string[];
  savedInputs?: PublishedPatrolRoute['inputs'];
  scheduleId?: string | null;
  publishedAt?: string | null;
}

export interface OtherMapAdminPatrolWorkflowInfo {
  workflowId: string;
  workflowCode: string;
  workflowName: string;
  mapId: string;
  mapName?: string | null;
  mapStatus?: string | null;
}

export interface StaffPatrolDraft {
  mapId: string;
  adminFlow?: AdminPatrolFlowItem | null;
  title?: string;
  checkpoints?: StaffPatrolCheckpointOption[];
  rounds?: number;
  speedMps?: number;
  priority?: StaffPatrolPriorityPreset;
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
  jobId?: string | null;
  kind: 'STAFF_BATCH' | 'WORKFLOW_JOB';
  title: string;
  flowCode?: string | null;
  flowName?: string | null;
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
  continuous?: boolean;
  speedMps?: number | null;
  priority: number;
  note?: string | null;
  createdAt: string;
  startedAt?: string | null;
  endedAt?: string | null;
  activeStop?: PatrolMissionStopItem | null;
  stops: PatrolMissionStopItem[];
  routePoints: PatrolMissionRoutePoint[];
  canPause: boolean;
  canResume: boolean;
  canCancel: boolean;
  canDismiss: boolean;
}

export interface PausedPatrolStopDraft {
  stopNumber: number;
  totalStops: number;
  roundNumber: number;
  totalRounds: number;
  endpointId: string | null;
  endpointGroupId?: string | null;
  targetMode: 'ENDPOINT' | 'ENDPOINT_GROUP';
  roomId?: string | null;
  label: string;
  code?: string;
  xM: number;
  yM: number;
  payload: NavigationCreateRequest;
}

export interface PausedPatrolBatchState {
  batchId: string;
  pausedAtIso: string;
  mapId: string;
  title: string;
  flowCode?: string | null;
  flowName?: string | null;
  speedMps?: number | null;
  priority: number;
  totalStops: number;
  rounds: number;
  remainingStops: PausedPatrolStopDraft[];
}

export interface StaffPatrolDispatchApi {
  createNavigationRequest: (
    payload: NavigationCreateRequest,
    idempotencyKey?: string
  ) => Promise<NavigationResponse>;
  submitServiceRequest: (serviceRequestId: string) => Promise<ServiceRequestResponse>;
  getServiceRequest: (serviceRequestId: string) => Promise<ServiceRequestResponse>;
  cancelServiceRequest: (serviceRequestId: string, reason?: string) => Promise<ServiceRequestResponse>;
  cancelJob: (jobId: string, reason: string) => Promise<JobCloseState>;
  suspendJob?: (jobId: string, reason: string) => Promise<JobDetailResponse>;
  resumeJob?: (jobId: string, reason: string) => Promise<JobDetailResponse>;
  getJobs?: (params?: { requestId?: string; page?: number; size?: number }) => Promise<PageResponse<JobResponse>>;
  createWorkflowJob?: (
    workflowId: string,
    payload: WorkflowJobCreateRequest,
    idempotencyKey: string
  ) => Promise<WorkflowJobCreateResult>;
}

const CHARGER_TYPES = new Set(['CHARGER', 'CHARGING_STATION']);

const TERMINAL_JOB_STATUSES = new Set<string>([
  'SUCCEEDED',
  'FAILED',
  'CANCELLED',
]);

const TERMINAL_REQUEST_STATUSES = new Set<string>([
  'COMPLETED',
  'FAILED',
  'CANCELLED',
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

export function isNativePatrolJob(
  job: Partial<JobResponse> | null | undefined,
  patrolWorkflowById?: Record<string, unknown> | null
): boolean {
  if (!job) return false;
  if (job.workflowId && patrolWorkflowById && Boolean(patrolWorkflowById[job.workflowId])) {
    return true;
  }
  const wfCode = String((job as Record<string, unknown>).workflowCode || '')
    .trim()
    .toUpperCase();
  if (wfCode.startsWith('WF_PATROL_')) {
    return true;
  }
  if (!job.inputJson || typeof job.inputJson !== 'object') return false;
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
 * Gợi ý nhanh đúng N điểm tuần tra trải đều trên mặt bằng bệnh viện (Farthest-point sampling)
 */
export function pickQuickSampleCheckpoints(
  catalog: StaffPatrolCheckpointOption[],
  desiredCount = 3
): StaffPatrolCheckpointOption[] {
  if (catalog.length <= desiredCount) return [...catalog];
  const target = Math.max(2, Math.min(11, desiredCount));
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

const ADMIN_TEMPLATE_CODE_RE = /^WF_PATROL_TEMPLATE(?:_|$)/i;

function resolveCheckpointRefToOption(
  rawRef: any,
  checkpointCatalog: StaffPatrolCheckpointOption[],
  endpoints: EndpointResponse[],
  options?: { allowDualGroupAndEndpoint?: boolean }
): StaffPatrolCheckpointOption | null {
  if (!rawRef) return null;
  const groupId =
    typeof rawRef === 'object' ? normalizeText(rawRef.endpoint_group_id || rawRef.endpointGroupId) : '';
  const epId =
    typeof rawRef === 'string'
      ? normalizeText(rawRef)
      : typeof rawRef === 'object'
      ? normalizeText(rawRef.endpoint_id || rawRef.endpointId)
      : '';

  if (groupId && epId && !options?.allowDualGroupAndEndpoint) return null;
  if (groupId) {
    return checkpointCatalog.find(
      (c) => c.targetMode === 'ENDPOINT_GROUP' && c.endpointGroupId === groupId
    ) || null;
  }
  if (epId) {
    const byEp = checkpointCatalog.find((c) => c.targetMode === 'ENDPOINT' && c.endpointId === epId);
    if (byEp) return byEp;
    const rawEp = endpoints.find((e) => e.endpointId === epId);
    if (rawEp) {
      return {
        id: rawEp.endpointId,
        targetMode: 'ENDPOINT',
        endpointId: rawEp.endpointId,
        primaryEndpointId: rawEp.endpointId,
        roomId: null,
        label: rawEp.endpointName || rawEp.endpointCode,
        code: rawEp.endpointCode,
        subtitle: 'Điểm dừng cố định',
        category: 'WAYPOINT',
        xM: Number(rawEp.xM) || 0,
        yM: Number(rawEp.yM) || 0,
        yawRad: Number(rawEp.yawRad) || 0,
      };
    }
  }
  return null;
}

export function isReusablePatrolSystemTemplate(
  summary: Partial<PublishedWorkflowSummaryResponse> | null | undefined,
  detail?: WorkflowDetailResponse | null
): boolean {
  const code = String(summary?.workflowCode || detail?.workflow?.workflowCode || '').trim();
  if (ADMIN_TEMPLATE_CODE_RE.test(code)) return true;
  if (detail?.workflow?.inputUiJson?.patrol_template) return true;
  return false;
}

export function extractAdminPatrolWorkflowMapId(detail?: WorkflowDetailResponse | null): string {
  const uiDef = detail?.workflow?.inputUiJson?.patrol_definition as Record<string, any> | undefined;
  const uiDefMapId = normalizeText(uiDef?.mapId || uiDef?.map_id);
  if (uiDefMapId) {
    return uiDefMapId;
  }
  const defaults = (detail?.workflow?.defaultInputsJson || {}) as Record<string, any>;
  if (normalizeText(defaults.map_id || defaults.mapId)) {
    return normalizeText(defaults.map_id || defaults.mapId);
  }
  for (const st of detail?.steps || []) {
    if (st.enabled === false || st.stepTypeCode !== 'MOVE') continue;
    const paramMapId = normalizeText(st.paramsJson?.map_id);
    if (paramMapId) return paramMapId;
    const mappingMapId = typeof st.inputMappingJson?.map_id === 'string'
      ? normalizeText(st.inputMappingJson.map_id)
      : '';
    if (mappingMapId) return mappingMapId;
  }
  return '';
}

/**
 * Gợi ý chuyển sang bản đồ đang hoạt động khác có tuyến tuần tra đã xuất bản.
 */
export function listOtherMapAdminPatrolWorkflows(params: {
  activeMap: MapResponse | null | undefined;
  publishedWorkflows: PublishedWorkflowSummaryResponse[];
  workflowDetailsById?: Record<string, WorkflowDetailResponse>;
  maps?: MapResponse[];
}): OtherMapAdminPatrolWorkflowInfo[] {
  const { activeMap, publishedWorkflows = [], workflowDetailsById = {}, maps = [] } = params;
  const activeMapId = activeMap?.mapId || '';
  if (!activeMapId) return [];

  const mapsById = new Map<string, MapResponse>();
  for (const m of maps) {
    if (m?.mapId) mapsById.set(m.mapId, m);
  }

  const others: OtherMapAdminPatrolWorkflowInfo[] = [];
  for (const summary of publishedWorkflows) {
    if (!summary?.workflowId || String(summary.serviceType || '').toUpperCase() !== 'PATROL') {
      continue;
    }
    const detail = workflowDetailsById[summary.workflowId];
    if (isReusablePatrolSystemTemplate(summary, detail)) continue;
    const wfObj = detail?.workflow;
    if (wfObj?.status && wfObj.status !== 'PUBLISHED') continue;
    if (wfObj?.acceptsNewJobs === false) continue;

    const wfMapId = extractAdminPatrolWorkflowMapId(detail);
    if (!wfMapId || wfMapId === activeMapId) continue;

    const mapMeta = mapsById.get(wfMapId);
    if (mapMeta?.status !== 'ACTIVE') continue;
    others.push({
      workflowId: summary.workflowId,
      workflowCode: summary.workflowCode,
      workflowName: summary.workflowName || 'Tuyến tuần tra',
      mapId: wfMapId,
      mapName: mapMeta.mapName || null,
      mapStatus: mapMeta.status,
    });
  }
  return others;
}

export function selectStaffPatrolMaps(serverMaps: MapResponse[], preferredMapId?: string | null) {
  const maps = serverMaps.filter(map => map.status === 'ACTIVE');
  const selected = maps.find(map => map.mapId === preferredMapId) ?? maps[0] ?? null;
  return { maps, selected };
}

export function publishedWorkflowPriority(workflow?: WorkflowDetailResponse['workflow']): number | undefined {
  return workflow?.priority ?? workflow?.defaultInputsJson?.priority ?? workflow?.inputUiJson?.patrol_definition?.priority;
}

/**
 * Xây dựng danh mục Flow tuần tra CÓ SẴN do Admin tạo/xuất bản trên máy chủ cho đúng bản đồ đang hoạt động:
 * - Nhân viên (STAFF) KHÔNG được tự tạo workflow hay chỉnh thông số vòng lặp/tốc độ của workflow.
 * - CHỈ nhận các Workflow/Lịch tuần tra có lộ trình điểm cụ thể do Admin lập ra (`FIXED_ROUTE`,
 *   ví dụ từ `POST /api/v1/admin/patrol-workflows` -> `WF_PATROL_<HASH>` hoặc lịch `ScheduleResponse` của Admin).
 * - TUYỆT ĐỐI KHÔNG tự lấy các khuôn mẫu rỗng của hệ thống (`WF_PATROL_TEMPLATE_V*`) để tự ghép điểm giả.
 */
export function buildAdminPatrolFlowCatalog(params: {
  activeMap: MapResponse | null | undefined;
  publishedWorkflows: PublishedWorkflowSummaryResponse[];
  workflowDetailsById?: Record<string, WorkflowDetailResponse>;
  schedules?: ScheduleResponse[];
  savedRoutes?: PublishedPatrolRoute[];
  staffView?: boolean;
  checkpointCatalog: StaffPatrolCheckpointOption[];
  endpoints?: EndpointResponse[];
}): AdminPatrolFlowItem[] {
  const {
    activeMap,
    publishedWorkflows = [],
    workflowDetailsById = {},
    schedules = [],
    savedRoutes = [],
    checkpointCatalog = [],
    endpoints = [],
  } = params;

  const mapId = activeMap?.mapId || '';
  if (params.staffView && (!mapId || activeMap?.status !== 'ACTIVE')) return [];
  const mapScopedEndpoints = endpoints.filter(
    (ep) =>
      ep &&
      ep.active !== false &&
      !CHARGER_TYPES.has(String(ep.endpointType || '').toUpperCase()) &&
      (!mapId || ep.mapId === mapId)
  );

  const patrolWorkflows = publishedWorkflows.filter(
    (wf) => wf?.workflowId && String(wf.serviceType || '').toUpperCase() === 'PATROL'
  );
  const workflowsById = new Map<string, PublishedWorkflowSummaryResponse>();
  for (const wf of patrolWorkflows) {
    workflowsById.set(wf.workflowId, wf);
  }

  const fixedRouteFlows: AdminPatrolFlowItem[] = [];

  // The published route owns its bindings. The facility catalog only supplies names and coordinates.
  function describeStops(refs: unknown[], allowMissing: boolean, allowDualGroupAndEndpoint = false) {
    const points: StaffPatrolCheckpointOption[] = [];
    const labels: string[] = [];
    for (const ref of refs) {
      const point = resolveCheckpointRefToOption(ref, checkpointCatalog, mapScopedEndpoints, {
        allowDualGroupAndEndpoint,
      });
      if (point) {
        points.push(point);
        labels.push(point.label);
        continue;
      }
      const binding = ref && typeof ref === 'object' ? ref as Record<string, unknown> : {};
      const ep = normalizeText(typeof ref === 'string' ? ref : binding.endpoint_id || binding.endpointId);
      const group = normalizeText(binding.endpoint_group_id || binding.endpointGroupId);
      if (!allowMissing || (!allowDualGroupAndEndpoint && Boolean(ep) && Boolean(group)) || (!ep && !group)) {
        return null;
      }
      labels.push(group ? 'Nhóm điểm chưa có tên' : 'Điểm dừng chưa có tên');
    }
    return { labels, points: points.length === refs.length ? points : [] };
  }

  for (const route of savedRoutes) {
    const inputs = route.inputs;
    if (!route.routeId || !route.workflowId || !mapId || inputs?.map_id !== mapId ||
      !Array.isArray(inputs.checkpoints) || !inputs.checkpoints.length) continue;
    const stops = describeStops(inputs.checkpoints, !!params.staffView);
    if (!stops) continue;
    const workflow = workflowsById.get(route.workflowId);
    const rawRepeat = Number(inputs.patrol_repeat_count);
    const repeatCountSetting =
      Number.isInteger(rawRepeat) && rawRepeat >= 0 ? Math.min(1000, rawRepeat) : 1;
    const lockedRounds =
      Number.isInteger(rawRepeat) && rawRepeat >= 1 ? Math.min(20, rawRepeat) : 1;
    fixedRouteFlows.push({
      flowId: `route:${route.routeId}`,
      lockedPriority: route.priority,
      kind: 'FIXED_ROUTE',
      workflowId: route.workflowId,
      workflowCode: workflow?.workflowCode ?? '',
      flowName: normalizeText(route.name) || 'Tuyến tuần tra',
      description: stops.labels.join(' → '),
      mapId,
      checkpointCount: stops.labels.length,
      lockedRounds,
      repeatCountSetting,
      lockedSpeedMps: inputs.max_speed_mps ?? 0.25,
      acceptsCheckpointsInput: true,
      fixedCheckpoints: stops.points,
      stopLabels: stops.labels,
      savedInputs: inputs,
      publishedAt: route.createdAt,
    });
  }

  // 1. Trích xuất các Flow cố định từ lịch tuần tra (Schedule) do Admin cấu hình sẵn cho bản đồ này
  for (const sch of params.staffView ? [] : schedules) {
    if (!sch?.scheduleId || sch.status === 'RETIRED') continue;
    const tpl = (sch.inputTemplateJson || {}) as Record<string, any>;
    const rawCheckpoints = Array.isArray(tpl.checkpoints) ? tpl.checkpoints : null;
    if (!rawCheckpoints || rawCheckpoints.length < 1) continue;
    if (mapId && tpl.map_id && String(tpl.map_id) !== mapId) continue;

    const resolvedCheckpoints = rawCheckpoints
      .map((ref) => resolveCheckpointRefToOption(ref, checkpointCatalog, mapScopedEndpoints))
      .filter((item): item is StaffPatrolCheckpointOption => Boolean(item));
    if (resolvedCheckpoints.length !== rawCheckpoints.length) continue;

    const parentWf = workflowsById.get(sch.workflowId);
    const parentDetail = workflowDetailsById[sch.workflowId];
    const acceptsCps = Boolean(parentDetail?.workflow?.inputSchemaJson?.properties?.checkpoints);
    const rawRepeat = Number(tpl.patrol_repeat_count);
    const repeatCountSetting =
      Number.isInteger(rawRepeat) && rawRepeat >= 0 ? Math.min(1000, rawRepeat) : 1;
    const lockedRounds =
      Number.isInteger(rawRepeat) && rawRepeat >= 1 ? Math.min(20, rawRepeat) : 1;
    const rawSpeed = Number(tpl.max_speed_mps);
    const lockedSpeedMps =
      Number.isFinite(rawSpeed) && rawSpeed >= 0.05 && rawSpeed <= 0.35
        ? Number(rawSpeed.toFixed(2))
        : 0.25;

    fixedRouteFlows.push({
      flowId: `schedule:${sch.scheduleId}`,
      lockedPriority: sch.priority,
      kind: 'FIXED_ROUTE',
      workflowId: sch.workflowId,
      workflowCode: parentWf?.workflowCode || sch.scheduleCode,
      flowName: sch.scheduleName || parentWf?.workflowName || 'Flow tuần tra cố định',
      description: `Lộ trình cố định Admin đã cấu hình: ${resolvedCheckpoints
        .map((c) => c.label)
        .join(' → ')}`,
      mapId: normalizeText(tpl.map_id) || mapId || null,
      checkpointCount: resolvedCheckpoints.length,
      lockedRounds,
      repeatCountSetting,
      lockedSpeedMps,
      acceptsCheckpointsInput: acceptsCps,
      maxDurationSec: parentWf?.maxDurationSec ?? null,
      fixedCheckpoints: resolvedCheckpoints,
      scheduleId: sch.scheduleId,
      publishedAt: sch.updatedAt || sch.createdAt || null,
    });
  }

  // 2. Chỉ trích xuất các Published Workflow PATROL cụ thể do Admin lập ra (bỏ qua WF_PATROL_TEMPLATE_*)
  for (const summary of patrolWorkflows) {
    const detail = workflowDetailsById[summary.workflowId];
    if (isReusablePatrolSystemTemplate(summary, detail)) continue;

    const wfObj = detail?.workflow;
    if (wfObj?.status && wfObj.status !== 'PUBLISHED') continue;
    if (wfObj?.acceptsNewJobs === false) continue;

    const defaults = (wfObj?.defaultInputsJson || {}) as Record<string, any>;
    const uiDef = (wfObj?.inputUiJson?.patrol_definition || null) as Record<string, any> | null;
    const moveSteps = Array.isArray(detail?.steps)
      ? [...detail!.steps!]
          .filter((st) => st.enabled !== false && st.stepTypeCode === 'MOVE')
          .sort((a, b) => (a.sequenceNo ?? 0) - (b.sequenceNo ?? 0))
      : [];
    const sensingSteps = Array.isArray(detail?.steps)
      ? detail!.steps!.filter((st) => st.enabled !== false && st.stepTypeCode === 'EXECUTE_SENSING')
      : [];

    const workflowMapId = extractAdminPatrolWorkflowMapId(detail);
    const workflowCode = normalizeText(summary.workflowCode || wfObj?.workflowCode);
    if (params.staffView && (workflowMapId !== mapId || wfObj?.status !== 'PUBLISHED' ||
      !workflowCode.startsWith('WF_PATROL_'))) continue;
    if (mapId && workflowMapId && workflowMapId !== mapId) {
      continue;
    }

    const stepSpeedCandidate = Number(moveSteps[0]?.paramsJson?.max_speed_mps);
    const uiDefSpeedCandidate = Number(uiDef?.maxSpeedMps);
    const rawSpeed = Number.isFinite(Number(defaults.max_speed_mps))
      ? Number(defaults.max_speed_mps)
      : Number.isFinite(uiDefSpeedCandidate)
      ? uiDefSpeedCandidate
      : stepSpeedCandidate;
    const lockedSpeedMps = Number.isFinite(rawSpeed) && rawSpeed > 0 ? rawSpeed : 0.25;

    const rawRepeat = Number(
      defaults.patrol_repeat_count !== undefined
        ? defaults.patrol_repeat_count
        : uiDef?.repeatCount
    );
    const repeatCountSetting =
      Number.isInteger(rawRepeat) && rawRepeat >= 0 ? Math.min(1000, rawRepeat) : 1;
    const lockedRounds =
      Number.isInteger(rawRepeat) && rawRepeat >= 1 ? Math.min(20, rawRepeat) : 1;

    const sensingWindowRaw = Number(sensingSteps[0]?.paramsJson?.window_sec ?? uiDef?.sensingWindowSec);
    const sensingWindowSec =
      Number.isFinite(sensingWindowRaw) && sensingWindowRaw > 0 ? sensingWindowRaw : null;
    const fallDetectionEnabled = Boolean(
      uiDef?.fallDetection ||
        sensingSteps.some(
          (st) =>
            st.paramsJson?.fall_detection === true ||
            String(st.paramsJson?.sensing_type || '').toUpperCase() === 'PATROL_FALL'
        )
    );
    const acceptsCheckpointsInput = Boolean(wfObj?.inputSchemaJson?.properties?.checkpoints);

    // Kiểm tra các điểm dừng cố định do Admin thiết lập trong patrol_definition, defaultInputsJson hoặc MOVE steps
    let refs: unknown[] = [];
    let allowDualGroupAndEndpoint = false;
    if (Array.isArray(uiDef?.checkpoints) && uiDef.checkpoints.length) {
      refs = uiDef.checkpoints;
      // Backend PatrolWorkflowService.Checkpoint pairs @NotNull endpointId with optional endpointGroupId.
      allowDualGroupAndEndpoint = true;
    } else if (Array.isArray(defaults.checkpoints) && defaults.checkpoints.length) {
      refs = defaults.checkpoints;
    } else if (moveSteps.length) {
      const directStepRefs = moveSteps
        .map((st) => {
          const p = (st.paramsJson || {}) as Record<string, any>;
          const m = (st.inputMappingJson || {}) as Record<string, any>;
          const stepMapId = normalizeText(p.map_id || (typeof m.map_id === 'string' ? m.map_id : ''));
          if (mapId && stepMapId && stepMapId !== mapId) return null;
          const epConst =
            typeof p.endpoint_id === 'string'
              ? p.endpoint_id
              : typeof m.endpoint_id === 'string'
              ? m.endpoint_id
              : '';
          const grpConst =
            typeof p.endpoint_group_id === 'string'
              ? p.endpoint_group_id
              : typeof m.endpoint_group_id === 'string'
              ? m.endpoint_group_id
              : '';
          if (!epConst && !grpConst) return null;
          return { endpoint_id: epConst || undefined, endpoint_group_id: grpConst || undefined };
        })
        .filter(Boolean);

      if (directStepRefs.length === moveSteps.length) refs = directStepRefs;
    }

    const stops = describeStops(refs, !!params.staffView && workflowMapId === mapId && !!mapId, allowDualGroupAndEndpoint);
    if (stops && stops.labels.length > 0) {
      fixedRouteFlows.push({
        flowId: `workflow:${summary.workflowId}`,
        lockedPriority: publishedWorkflowPriority(wfObj),
        kind: 'FIXED_ROUTE',
        workflowId: summary.workflowId,
        workflowCode: summary.workflowCode,
        flowName: summary.workflowName || 'Tuyến tuần tra',
        description:
          normalizeText(summary.description) ||
          `Flow cố định (${stops.labels.length} điểm): ${stops.labels.join(' → ')}`,
        mapId: workflowMapId || mapId || null,
        checkpointCount: stops.labels.length,
        lockedRounds,
        repeatCountSetting,
        lockedSpeedMps,
        sensingWindowSec,
        fallDetectionEnabled,
        acceptsCheckpointsInput: !params.staffView && acceptsCheckpointsInput,
        maxDurationSec: summary.maxDurationSec ?? null,
        fixedCheckpoints: stops.points,
        stopLabels: stops.labels,
        publishedAt: summary.publishedAt ?? null,
      });
    }
  }

  return fixedRouteFlows.sort((a, b) => {
    const tA = Date.parse(a.publishedAt || '') || 0;
    const tB = Date.parse(b.publishedAt || '') || 0;
    return tB - tA;
  });
}

export function buildDefaultPatrolTitle(
  checkpoints: StaffPatrolCheckpointOption[],
  rounds = 1,
  flowName?: string | null
): string {
  const cleanFlow = normalizeText(flowName);
  if (checkpoints.length === 0) return cleanFlow || 'Tuần tra khu vực';
  const shortNames = checkpoints.slice(0, 3).map((c) => c.label);
  const routePreview =
    checkpoints.length > 3
      ? `${shortNames.join(' → ')} (+${checkpoints.length - 3})`
      : shortNames.join(' → ');
  if (cleanFlow) {
    return `${cleanFlow}: ${routePreview}`;
  }
  return rounds > 1 ? `Tuần tra ${rounds} vòng: ${routePreview}` : `Tuần tra: ${routePreview}`;
}

export function validateStaffPatrolDraft(
  draft: Partial<StaffPatrolDraft>,
  options?: { requireAdminFlow?: boolean }
): string | null {
  if (!normalizeText(draft.mapId)) {
    return 'Chưa có bản đồ hoạt động để giao nhiệm vụ tuần tra.';
  }

  const adminFlow = draft.adminFlow ?? null;
  if (options?.requireAdminFlow && !adminFlow) {
    return 'Vui lòng chọn một Flow tuần tra có sẵn do Admin xuất bản.';
  }

  const effectiveCheckpoints =
    adminFlow && Array.isArray(adminFlow.fixedCheckpoints) && adminFlow.fixedCheckpoints.length > 0
      ? adminFlow.fixedCheckpoints
      : Array.isArray(draft.checkpoints)
      ? draft.checkpoints
      : [];

  if (adminFlow) {
    if (effectiveCheckpoints.length !== adminFlow.checkpointCount) {
      return `Workflow "${adminFlow.flowName}" của Admin chưa đủ ${adminFlow.checkpointCount} điểm tuần tra khả dụng trên bản đồ hiện tại.`;
    }
  } else {
    if (effectiveCheckpoints.length < 2) {
      return 'Hãy chọn ít nhất 2 điểm cần tuần tra trên bản đồ.';
    }
    if (effectiveCheckpoints.length > 11) {
      return 'Tối đa 11 điểm tuần tra cho mỗi lộ trình.';
    }
  }

  const uniqueIds = new Set(effectiveCheckpoints.map((c) => c.id));
  if (uniqueIds.size !== effectiveCheckpoints.length) {
    return 'Các điểm trong 1 vòng tuần tra không được trùng nhau.';
  }
  const rounds = Number(adminFlow ? adminFlow.lockedRounds : draft.rounds ?? 1);
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 20) {
    return 'Số vòng tuần tra không hợp lệ.';
  }
  const speed = Number(adminFlow ? adminFlow.lockedSpeedMps : draft.speedMps ?? 0.25);
  if (!Number.isFinite(speed) || speed < 0.05 || speed > 0.35) {
    return 'Tốc độ di chuyển phải nằm trong khoảng 0.05 – 0.35 m/s.';
  }
  const note = normalizeText(draft.note);
  if (note.length > 300) {
    return 'Ghi chú tuần tra tối đa 300 ký tự.';
  }
  return null;
}

/**
 * Chuẩn bị gói nhiệm vụ tuần tra bất biến theo đúng thông số Flow của Admin,
 * kèm Idempotency-Key từng chặng để chống tạo trùng khi rớt mạng.
 */
export function prepareStaffPatrolAttempt(
  draft: StaffPatrolDraft,
  options?: { batchId?: string; nowIso?: string; requireAdminFlow?: boolean }
): StaffPatrolSubmissionAttempt {
  const validationError = validateStaffPatrolDraft(draft, {
    requireAdminFlow: options?.requireAdminFlow,
  });
  if (validationError) {
    throw new Error(validationError);
  }

  const adminFlow = draft.adminFlow ?? null;
  const effectiveCheckpoints =
    adminFlow && Array.isArray(adminFlow.fixedCheckpoints) && adminFlow.fixedCheckpoints.length > 0
      ? adminFlow.fixedCheckpoints
      : draft.checkpoints || [];

  const batchId = normalizeText(options?.batchId) || generateShortBatchId();
  const createdAtIso = normalizeText(options?.nowIso) || new Date().toISOString();
  const rounds = Math.max(
    1,
    Math.min(20, Math.trunc(adminFlow ? adminFlow.lockedRounds : draft.rounds || 1))
  );
  const speedMps = Number(
    Number(adminFlow ? adminFlow.lockedSpeedMps : draft.speedMps || 0.25).toFixed(2)
  );
  const priorityScore = draft.priority === 'high' ? 80 : 50;
  const cleanNote = normalizeText(draft.note);
  const title =
    normalizeText(draft.title) ||
    buildDefaultPatrolTitle(effectiveCheckpoints, rounds, adminFlow?.flowName);

  const totalStops = effectiveCheckpoints.length * rounds;
  const routeLabels = effectiveCheckpoints.map((c) => c.label);
  const routePoints = effectiveCheckpoints.map((c) => ({
    endpointId: c.primaryEndpointId,
    label: c.label,
    xM: Number(c.xM.toFixed(3)),
    yM: Number(c.yM.toFixed(3)),
  }));

  const stops: StaffPatrolAttemptStop[] = [];
  for (let roundIdx = 0; roundIdx < rounds; roundIdx += 1) {
    const roundNumber = roundIdx + 1;
    for (let cpIdx = 0; cpIdx < effectiveCheckpoints.length; cpIdx += 1) {
      const cp = effectiveCheckpoints[cpIdx];
      const stopNumber = roundIdx * effectiveCheckpoints.length + cpIdx + 1;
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
          patrol_flow_id: adminFlow?.workflowId ?? null,
          patrol_flow_code: adminFlow?.workflowCode ?? null,
          patrol_flow_name: adminFlow?.flowName ?? null,
          patrol_title: title,
          patrol_note: cleanNote || null,
          patrol_created_at: createdAtIso,
          patrol_stop_index: stopNumber,
          patrol_total_stops: totalStops,
          patrol_round: roundNumber,
          patrol_total_rounds: rounds,
          patrol_checkpoint_count: effectiveCheckpoints.length,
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

export type StaffPatrolDispatchOutcome =
  | {
      mode: 'WORKFLOW_JOB';
      missionId: string;
      jobId: string;
      status: JobStatus | string;
    }
  | {
      mode: 'STAFF_BATCH';
      missionId: string;
      batchId: string;
      serviceRequests: ServiceRequestResponse[];
      jobs: JobResponse[];
    };

/**
 * Thực thi Workflow tuần tra có sẵn của Admin:
 * 1. Ưu tiên gọi thẳng API chạy Published Workflow của Admin (`POST /api/v1/workflows/{workflowId}/jobs`)
 *    khi có `robotId` sẵn sàng để giữ nguyên đầy đủ graph bước `MOVE` + `EXECUTE_SENSING` (`PATROL_FALL`).
 * 2. Lỗi tạo Workflow được trả về nguyên trạng để giao diện không biến lỗi phân quyền
 *    thành một luồng tuần tra khác với cấu hình đã yêu cầu.
 */
export async function dispatchStaffPatrolFlow(params: {
  draft: StaffPatrolDraft;
  api: StaffPatrolDispatchApi;
  robotId?: string | null;
  navigationSessionId?: string | null;
  existingBatchAttempt?: StaffPatrolSubmissionAttempt | null;
  onBatchAttemptPrepared?: (attempt: StaffPatrolSubmissionAttempt) => void;
  onProgress?: (completedStops: number, totalStops: number) => void;
  isCancelled?: () => boolean;
}): Promise<StaffPatrolDispatchOutcome> {
  const {
    draft,
    api,
    robotId,
    navigationSessionId,
    existingBatchAttempt,
    onBatchAttemptPrepared,
    onProgress,
    isCancelled,
  } = params;

  const adminFlow = draft.adminFlow ?? null;
  const hasPartialBatchProgress = Boolean(
    existingBatchAttempt?.stops?.some((s) => s.submitted || s.serviceRequestId)
  );

  // Thử chạy trực tiếp Published Workflow của Admin trước nếu chưa gửi dở lô chặng nào
  if (
    !hasPartialBatchProgress &&
    adminFlow?.workflowId &&
    normalizeText(robotId) &&
    typeof api.createWorkflowJob === 'function'
  ) {
    const validationError = validateStaffPatrolDraft(draft, { requireAdminFlow: true });
    if (validationError) {
      throw new Error(validationError);
    }

    const inputs: Record<string, unknown> = {
      map_id: draft.mapId,
      patrol_repeat_count: adminFlow.lockedRounds,
    };
    if (adminFlow.acceptsCheckpointsInput) {
      inputs.max_speed_mps = adminFlow.lockedSpeedMps;
      inputs.checkpoints = adminFlow.fixedCheckpoints.map((cp) =>
        cp.targetMode === 'ENDPOINT_GROUP' && cp.endpointGroupId
          ? { endpoint_group_id: cp.endpointGroupId }
          : { endpoint_id: cp.endpointId || cp.primaryEndpointId }
      );
    }

    const wfPayload: WorkflowJobCreateRequest = {
      robotId: normalizeText(robotId),
      mapId: draft.mapId,
      navigationSessionId: normalizeText(navigationSessionId) || undefined,
      inputs,
    };
    const wfIdempKey = `staff-wf-patrol-${adminFlow.workflowId.slice(0, 8)}-${generateShortBatchId()}`;

    try {
      const createdJob = await api.createWorkflowJob(adminFlow.workflowId, wfPayload, wfIdempKey);
      if (createdJob?.jobId) {
        return {
          mode: 'WORKFLOW_JOB',
          missionId: `job:${createdJob.jobId}`,
          jobId: createdJob.jobId,
          status: createdJob.status,
        };
      }
    } catch (wfErr: any) {
      throw wfErr;
    }
  }

  const batchAttempt =
    existingBatchAttempt ||
    prepareStaffPatrolAttempt(draft, {
      requireAdminFlow: true,
    });
  onBatchAttemptPrepared?.(batchAttempt);

  const batchRes = await submitStaffPatrolAttempt(batchAttempt, api, {
    onProgress,
    isCancelled,
  });

  return {
    mode: 'STAFF_BATCH',
    missionId: batchRes.batchId,
    batchId: batchRes.batchId,
    serviceRequests: batchRes.serviceRequests,
    jobs: batchRes.jobs,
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
        return { status: 'DONE', statusLabel: 'Đã hoàn thành', rawStatus: st };
      case 'RUNNING':
      case 'ACCEPTED':
        return { status: 'RUNNING', statusLabel: 'Đang di chuyển tới', rawStatus: st };
      case 'SUSPENDING':
      case 'SUSPENDED':
        return { status: 'PAUSED', statusLabel: 'Tạm dừng', rawStatus: st };
      case 'QUEUED':
        return { status: 'QUEUED', statusLabel: 'Chưa tới', rawStatus: st };
      case 'CANCELLED':
        return { status: 'CANCELLED', statusLabel: 'Chưa tới (đã dừng)', rawStatus: st };
      case 'FAILED':
      case 'RECOVERY_REQUIRED':
        return { status: 'FAILED', statusLabel: 'Cần kiểm tra', rawStatus: st };
      default:
        return { status: 'QUEUED', statusLabel: 'Chưa tới', rawStatus: st || 'UNKNOWN' };
    }
  }

  const reqStatus = String(request?.status || 'QUEUED').toUpperCase();
  switch (reqStatus) {
    case 'COMPLETED':
      return { status: 'DONE', statusLabel: 'Đã hoàn thành', rawStatus: reqStatus };
    case 'IN_PROGRESS':
    case 'RUNNING':
      return { status: 'RUNNING', statusLabel: 'Đang di chuyển tới', rawStatus: reqStatus };
    case 'CANCELLED':
      return { status: 'CANCELLED', statusLabel: 'Chưa tới (đã dừng)', rawStatus: reqStatus };
    case 'FAILED':
    case 'RECOVERY_REQUIRED':
      return { status: 'FAILED', statusLabel: 'Cần kiểm tra', rawStatus: reqStatus };
    default:
      return { status: 'QUEUED', statusLabel: 'Chưa tới', rawStatus: reqStatus };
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
  if (!ep) return { label: 'Điểm chưa xác định' };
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
  workflowDetailsById?: Record<string, WorkflowDetailResponse>;
  endpoints?: EndpointResponse[];
  rooms?: RoomDto[];
  endpointGroups?: EndpointGroupResponse[];
  groupMembers?: EndpointGroupMemberResponse[];
  savedRoutes?: PublishedPatrolRoute[];
  pausedBatchesById?: Record<string, PausedPatrolBatchState>;
  dismissedMissionIds?: Iterable<string>;
}): PatrolMissionSummary[] {
  const {
    jobs = [],
    serviceRequests = [],
    jobDetailsById = {},
    workflowDetailsById = {},
    endpoints = [],
    rooms = [],
    endpointGroups = [],
    groupMembers = [],
    savedRoutes = [],
    pausedBatchesById = {},
    dismissedMissionIds,
  } = params;
  const dismissedSet = new Set<string>(dismissedMissionIds || []);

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
    const detailEntry = jobDetailsById[rawJob.jobId];
    const detailed = detailEntry?.job;
    const job = detailed ? { ...rawJob, ...detailed } : rawJob;
    if (isNativePatrolJob(job, workflowDetailsById) || Boolean(detailEntry?.patrol)) {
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
    if (dismissedSet.has(bucket.batchId)) continue;

    // Nếu 1 chặng được tiếp tục (resume) sau khi tạm dừng, giữ bản ghi mới nhất cho cùng patrol_stop_index
    const byStopIdx = new Map<
      number,
      { job?: JobResponse; request?: ServiceRequestResponse; data: Record<string, any> }
    >();
    const unindexedEntries: typeof bucket.entries = [];
    for (const entry of bucket.entries) {
      const stopIdx = Number(entry.data.patrol_stop_index || 0);
      if (!stopIdx) {
        unindexedEntries.push(entry);
        continue;
      }
      const prev = byStopIdx.get(stopIdx);
      if (!prev) {
        byStopIdx.set(stopIdx, entry);
      } else {
        const prevTime = Date.parse(prev.job?.queuedAt || prev.request?.requestedAt || '') || 0;
        const curTime = Date.parse(entry.job?.queuedAt || entry.request?.requestedAt || '') || 0;
        if (curTime >= prevTime) {
          byStopIdx.set(stopIdx, entry);
        }
      }
    }

    const dedupedEntries = [...byStopIdx.values(), ...unindexedEntries];
    const sortedEntries = dedupedEntries.sort((a, b) => {
      const idxA = Number(a.data.patrol_stop_index || 0);
      const idxB = Number(b.data.patrol_stop_index || 0);
      if (idxA !== idxB) return idxA - idxB;
      const timeA = Date.parse(a.job?.queuedAt || a.request?.requestedAt || '') || 0;
      const timeB = Date.parse(b.job?.queuedAt || b.request?.requestedAt || '') || 0;
      return timeA - timeB;
    });

    const first = sortedEntries[0];
    const firstData = first.data;
    const pausedRecord = pausedBatchesById[bucket.batchId] || null;
    const declaredTotal = Number(firstData.patrol_total_stops) || sortedEntries.length;
    const totalStops = Math.max(declaredTotal, sortedEntries.length);
    const rounds = Math.max(1, Number(firstData.patrol_total_rounds) || 1);
    const speedMps = isValidNumber(Number(firstData.max_speed_mps))
      ? Number(firstData.max_speed_mps)
      : null;

    const pausedStopNums = new Set<number>(
      pausedRecord ? pausedRecord.remainingStops.map((s) => s.stopNumber) : []
    );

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

      let visual = mapStopVisualStatus({ job: entry.job, request: entry.request });
      if (pausedStopNums.has(stopNumber) && visual.status !== 'DONE' && visual.status !== 'RUNNING') {
        visual = { status: 'PAUSED', statusLabel: 'Đang tạm dừng', rawStatus: visual.rawStatus };
      }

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
        endedAt:
          visual.status === 'PAUSED'
            ? null
            : entry.job?.endedAt ?? entry.request?.completedAt ?? entry.request?.cancelledAt ?? null,
        failureReason: entry.job?.failureReason ?? null,
      };
    });

    const completedStops = stops.filter((s) => s.status === 'DONE').length;
    const runningStop = stops.find((s) => s.status === 'RUNNING') || null;
    const pausedStop = stops.find((s) => s.status === 'PAUSED') || null;
    const nextQueuedStop = stops.find((s) => s.status === 'QUEUED') || null;
    const failedStop = stops.find((s) => s.status === 'FAILED') || null;
    const recoveryStop = stops.find((s) => s.rawStatus === 'RECOVERY_REQUIRED') || null;
    const cancelledCount = stops.filter((s) => s.status === 'CANCELLED').length;
    const hasOpenStops = Boolean(runningStop || pausedStop || nextQueuedStop || recoveryStop);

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
      flowCode: normalizeText(firstData.patrol_flow_code) || null,
      flowName: normalizeText(firstData.patrol_flow_name) || null,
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
      canPause: overallStatus === 'RUNNING' || overallStatus === 'QUEUED',
      canResume: overallStatus === 'PAUSED',
      canCancel: hasOpenStops || Boolean(pausedRecord),
      canDismiss:
        overallStatus === 'ATTENTION' ||
        overallStatus === 'CANCELLED' ||
        overallStatus === 'COMPLETED',
    });
  }

  // 2. Tổng hợp các Job tuần tra gốc của Workflow Admin (WF_PATROL_<HASH> hoặc WF_PATROL_TEMPLATE)
  for (const job of nativePatrolJobs) {
    const missionKey = `job:${job.jobId}`;
    if (dismissedSet.has(missionKey)) continue;
    const detail = jobDetailsById[job.jobId];
    const patrolState = detail?.patrol;
    const wfDetail = job.workflowId ? workflowDetailsById[job.workflowId] : undefined;
    const wfDefaults = (wfDetail?.workflow?.defaultInputsJson || {}) as Record<string, any>;
    const wfUiDef = (wfDetail?.workflow?.inputUiJson?.patrol_definition || {}) as Record<string, any>;
    const wfMoveSteps = Array.isArray(wfDetail?.steps)
      ? [...wfDetail!.steps!]
          .filter((st) => st.enabled !== false && st.stepTypeCode === 'MOVE')
          .sort((a, b) => (a.sequenceNo ?? 0) - (b.sequenceNo ?? 0))
      : [];

    const input = (job.inputJson || {}) as Record<string, any>;
    const rawRepeat = patrolState?.continuous
      ? 0
      : patrolState?.repeatCount ??
        input.patrol_repeat_count ??
        input.repeat_count ??
        wfDefaults.patrol_repeat_count ??
        wfUiDef.repeatCount ??
        1;
    const continuous = patrolState?.continuous === true || Number(rawRepeat) === 0;
    const currentRound = Math.max(1, Number(patrolState?.round ?? 1));
    const rounds = continuous
      ? currentRound
      : Math.max(1, Number(rawRepeat) || 1);

    const effectiveDetail: JobDetailResponse = detail
      ? { ...detail, job: { ...job, ...detail.job } }
      : {
          job,
          steps: Array.isArray(job.steps) ? job.steps : [],
          tasks: Array.isArray(job.tasks) ? job.tasks : [],
          patrol: null,
        };

    const cpItems = extractPatrolJobCheckpoints(effectiveDetail, endpoints, endpointGroups, {
      workflowDetail: wfDetail,
      rooms,
      groupMembers,
      savedRoutes,
    });

    const visual = mapStopVisualStatus({ job });

    let overallStatus: PatrolMissionOverallStatus = 'QUEUED';
    if (job.status === 'RUNNING' || job.status === 'ACCEPTED') overallStatus = 'RUNNING';
    else if (job.status === 'SUSPENDED' || job.status === 'SUSPENDING') overallStatus = 'PAUSED';
    else if (job.status === 'SUCCEEDED') overallStatus = 'COMPLETED';
    else if (job.status === 'CANCELLED') overallStatus = 'CANCELLED';
    else if (job.status === 'FAILED' || job.status === 'RECOVERY_REQUIRED') overallStatus = 'ATTENTION';

    const stops: PatrolMissionStopItem[] = cpItems.map((cp) => {
      const stopStatus: PatrolStopVisualStatus = cp.completed
        ? 'DONE'
        : cp.current
        ? job.status === 'SUSPENDED' || job.status === 'SUSPENDING'
          ? 'PAUSED'
          : 'RUNNING'
        : cp.failed
        ? 'FAILED'
        : visual.status === 'CANCELLED'
        ? 'CANCELLED'
        : 'QUEUED';

      const statusLabel =
        stopStatus === 'DONE'
          ? 'Đã hoàn thành'
          : stopStatus === 'RUNNING'
          ? cp.phaseLabel
          : stopStatus === 'PAUSED'
          ? 'Tạm dừng'
          : stopStatus === 'FAILED'
          ? 'Cần kiểm tra'
          : stopStatus === 'CANCELLED'
          ? 'Chưa tới (đã dừng)'
          : 'Chưa tới';

      return {
        stopNumber: cp.index,
        roundNumber: currentRound,
        label: cp.label,
        code: cp.resolvedEndpointName || undefined,
        endpointId: cp.endpointId ?? null,
        xM: cp.xM ?? null,
        yM: cp.yM ?? null,
        jobId: job.jobId,
        jobCode: job.jobCode,
        rawStatus: job.status,
        status: stopStatus,
        statusLabel,
        startedAt: cp.startedAt ?? null,
        endedAt: cp.endedAt ?? null,
      };
    });

    const palette = statusPalette(overallStatus);
    const totalStops = Math.max(1, stops.length || 1);
    const completedStops =
      overallStatus === 'COMPLETED'
        ? totalStops
        : Math.min(totalStops, stops.filter((s) => s.status === 'DONE').length);

    const activeStop =
      stops.find((s) => s.status === 'RUNNING' || s.status === 'PAUSED') ||
      stops.find((s) => s.status !== 'DONE') ||
      stops[stops.length - 1] ||
      null;

    const roundPrefix = continuous
      ? `Vòng ${currentRound} (liên tục) · `
      : rounds > 1
      ? `Vòng ${currentRound}/${rounds} · `
      : '';
    const statusDetail =
      overallStatus === 'RUNNING'
        ? `${roundPrefix}Đã hoàn thành ${completedStops}/${totalStops} điểm${
            activeStop && activeStop.status !== 'DONE' ? ` · Đang tới ${activeStop.label}` : ''
          }`
        : overallStatus === 'PAUSED'
        ? `${roundPrefix}Tạm dừng · Đã hoàn thành ${completedStops}/${totalStops} điểm`
        : overallStatus === 'QUEUED'
        ? `Chờ xuất phát · 0/${totalStops} điểm`
        : overallStatus === 'COMPLETED'
        ? `${rounds > 1 ? `Hoàn tất ${rounds} vòng · ` : ''}Đã hoàn thành ${totalStops}/${totalStops} điểm tuần tra`
        : overallStatus === 'CANCELLED'
        ? `Đã dừng · Hoàn thành ${completedStops}/${totalStops} điểm`
        : job.failureReason || `Gián đoạn · Hoàn thành ${completedStops}/${totalStops} điểm`;

    const routePoints: PatrolMissionRoutePoint[] = stops
      .filter((s) => isValidNumber(s.xM) && isValidNumber(s.yM))
      .map((s) => ({
        endpointId: s.endpointId,
        label: s.label,
        xM: s.xM as number,
        yM: s.yM as number,
      }));

    const wfName = normalizeText(wfDetail?.workflow?.workflowName);
    const wfCode =
      normalizeText(
        (job as unknown as Record<string, unknown>).workflowCode || wfDetail?.workflow?.workflowCode
      ) || null;
    const rawJobSpeed = Number(
      input.max_speed_mps ?? wfDefaults.max_speed_mps ?? wfMoveSteps[0]?.paramsJson?.max_speed_mps
    );
    const resolvedSpeedMps = isValidNumber(rawJobSpeed) ? Number(rawJobSpeed.toFixed(2)) : null;

    summaries.push({
      missionId: `job:${job.jobId}`,
      jobId: job.jobId,
      kind: 'WORKFLOW_JOB',
      title: wfName
        ? stops.length > 0
          ? `${wfName}: ${stops.slice(0, 3).map((s) => s.label).join(' → ')}`
          : wfName
        : `Tuần tra tự động (${stops.length || 1} điểm)`,
      flowCode: wfCode,
      flowName: wfName || null,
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
      statusDetail,
      statusColor: palette.color,
      statusBg: palette.bg,
      statusBorder: palette.border,
      completedStops,
      totalStops,
      progressPercent:
        overallStatus === 'COMPLETED'
          ? 100
          : Math.min(99, Math.round((completedStops / Math.max(1, totalStops)) * 100)),
      rounds,
      currentRound,
      continuous,
      speedMps: resolvedSpeedMps,
      priority: job.priority,
      note: null,
      createdAt: job.queuedAt || job.startedAt || new Date().toISOString(),
      startedAt: job.startedAt ?? null,
      endedAt: job.endedAt ?? null,
      activeStop,
      stops,
      routePoints,
      canPause: overallStatus === 'RUNNING',
      canResume: overallStatus === 'PAUSED',
      canCancel: !TERMINAL_JOB_STATUSES.has(job.status),
      canDismiss:
        overallStatus === 'ATTENTION' ||
        overallStatus === 'CANCELLED' ||
        overallStatus === 'COMPLETED',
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

function isIgnorableTerminalCancelError(err: any): boolean {
  const status = Number(err?.status || 0);
  return status === 404 || status === 409 || status === 422;
}

/**
 * Tạm dừng nhiệm vụ tuần tra đang chạy hoặc đang chờ:
 * - Với Job tuần tra gốc (`WORKFLOW_JOB`): gọi trực tiếp `POST /jobs/{id}/suspend`.
 * - Với lô tuần tra của Staff (`STAFF_BATCH`): dừng an toàn các chặng chưa xong trên máy chủ và lưu lại
 *   trạng thái các chặng còn lại để Staff có thể bấm "Tiếp tục" chạy tiếp đúng từ điểm đang dở.
 */
export async function pausePatrolMission(
  mission: PatrolMissionSummary,
  api: Pick<StaffPatrolDispatchApi, 'cancelServiceRequest' | 'cancelJob' | 'suspendJob'>,
  reason = 'Nhân viên tạm dừng nhiệm vụ tuần tra từ ứng dụng'
): Promise<{ pausedBatch?: PausedPatrolBatchState }> {
  const cleanReason = normalizeText(reason) || 'Nhân viên tạm dừng nhiệm vụ tuần tra từ ứng dụng';

  if (mission.kind === 'WORKFLOW_JOB') {
    const jobId = mission.stops[0]?.jobId;
    if (jobId && api.suspendJob) {
      await api.suspendJob(jobId, cleanReason);
    }
    return {};
  }

  const remainingStops: PausedPatrolStopDraft[] = mission.stops
    .filter((s) => s.status !== 'DONE')
    .map((s) => {
      const routeLabels = mission.routePoints.map((rp) => rp.label);
      const routePoints = mission.routePoints.map((rp) => ({
        endpointId: rp.endpointId ?? null,
        label: rp.label,
        xM: Number(rp.xM.toFixed(3)),
        yM: Number(rp.yM.toFixed(3)),
      }));
      const xM = Number((s.xM ?? 0).toFixed(3));
      const yM = Number((s.yM ?? 0).toFixed(3));
      const notePrefix = `[TUẦN TRA ${s.stopNumber}/${mission.totalStops}] ${mission.title}`;
      const requestNote = mission.note ? `${notePrefix} — ${mission.note}` : notePrefix;

      const payload: NavigationCreateRequest = {
        mapId: mission.mapId,
        navigationMode: 'STANDARD',
        targetMode: 'ENDPOINT',
        destinationEndpointId: s.endpointId ?? null,
        destinationGroupId: null,
        roomId: null,
        passengerCount: 1,
        priority: mission.priority || 50,
        arrivalInstruction: `Điểm tuần tra ${s.stopNumber}/${mission.totalStops}: ${s.label}`,
        note: requestNote.slice(0, 3900),
        data: {
          patrol_mission: true,
          patrol_batch_id: mission.missionId,
          patrol_flow_code: mission.flowCode ?? null,
          patrol_flow_name: mission.flowName ?? null,
          patrol_title: mission.title,
          patrol_note: mission.note || null,
          patrol_created_at: mission.createdAt,
          patrol_stop_index: s.stopNumber,
          patrol_total_stops: mission.totalStops,
          patrol_round: s.roundNumber,
          patrol_total_rounds: mission.rounds,
          patrol_checkpoint_count: Math.max(1, Math.round(mission.totalStops / Math.max(1, mission.rounds))),
          patrol_stop_label: s.label,
          patrol_stop_code: s.code ?? null,
          patrol_stop_endpoint_id: s.endpointId ?? null,
          patrol_stop_x_m: xM,
          patrol_stop_y_m: yM,
          patrol_route_labels: routeLabels,
          patrol_route_points: routePoints,
          max_speed_mps: mission.speedMps ?? 0.25,
          arrival_text: `Đã kiểm tra điểm ${s.stopNumber} trên ${mission.totalStops}: ${s.label}.`,
        },
      };

      return {
        stopNumber: s.stopNumber,
        totalStops: mission.totalStops,
        roundNumber: s.roundNumber,
        totalRounds: mission.rounds,
        endpointId: s.endpointId ?? null,
        targetMode: 'ENDPOINT',
        label: s.label,
        code: s.code,
        xM,
        yM,
        payload,
      };
    });

  await cancelPatrolMission(mission, api, cleanReason);

  if (remainingStops.length === 0) {
    return {};
  }

  return {
    pausedBatch: {
      batchId: mission.missionId,
      pausedAtIso: new Date().toISOString(),
      mapId: mission.mapId,
      title: mission.title,
      flowCode: mission.flowCode ?? null,
      flowName: mission.flowName ?? null,
      speedMps: mission.speedMps ?? 0.25,
      priority: mission.priority || 50,
      totalStops: mission.totalStops,
      rounds: mission.rounds,
      remainingStops,
    },
  };
}

/**
 * Tiếp tục chạy nhiệm vụ tuần tra đang tạm dừng từ đúng điểm còn dở.
 */
export async function resumePatrolMission(
  mission: PatrolMissionSummary,
  pausedBatch: PausedPatrolBatchState | null | undefined,
  api: Pick<
    StaffPatrolDispatchApi,
    'createNavigationRequest' | 'submitServiceRequest' | 'resumeJob'
  >,
  reason = 'Nhân viên tiếp tục nhiệm vụ tuần tra từ ứng dụng'
): Promise<{ resumedCount: number }> {
  const cleanReason = normalizeText(reason) || 'Nhân viên tiếp tục nhiệm vụ tuần tra từ ứng dụng';

  if (mission.kind === 'WORKFLOW_JOB') {
    const jobId = mission.stops[0]?.jobId;
    if (jobId && api.resumeJob) {
      await api.resumeJob(jobId, cleanReason);
      return { resumedCount: 1 };
    }
    return { resumedCount: 0 };
  }

  if (!pausedBatch || pausedBatch.remainingStops.length === 0) {
    return { resumedCount: 0 };
  }

  const resumeNonce = Date.now().toString(36);
  let resumedCount = 0;
  for (const stop of pausedBatch.remainingStops) {
    if (!stop.payload.destinationEndpointId && !stop.payload.destinationGroupId) continue;
    const key = `staff-patrol-${pausedBatch.batchId}-r${resumeNonce}-s${stop.stopNumber}`;
    const created = await api.createNavigationRequest(stop.payload, key);
    const reqId = created?.request?.serviceRequestId;
    if (reqId) {
      await api.submitServiceRequest(reqId);
      resumedCount += 1;
    }
  }

  return { resumedCount };
}

/**
 * Dừng toàn bộ các điểm còn lại của nhiệm vụ tuần tra (hủy cả ServiceRequest lẫn Job chưa hoàn tất, kể cả RECOVERY_REQUIRED).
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
    try {
      await api.cancelJob(jobId, cleanReason);
      return { cancelledCount: 1 };
    } catch (err) {
      if (isIgnorableTerminalCancelError(err)) return { cancelledCount: 0 };
      throw err;
    }
  }

  let cancelledCount = 0;
  const targetStops = mission.stops.filter(
    (s) =>
      s.status === 'RUNNING' ||
      s.status === 'PAUSED' ||
      s.status === 'QUEUED' ||
      s.rawStatus === 'RECOVERY_REQUIRED'
  );

  for (const stop of targetStops) {
    if (stop.serviceRequestId && !TERMINAL_REQUEST_STATUSES.has(stop.rawStatus)) {
      try {
        await api.cancelServiceRequest(stop.serviceRequestId, cleanReason);
        cancelledCount += 1;
        continue;
      } catch (err: any) {
        if (isIgnorableTerminalCancelError(err) && !stop.jobId) {
          continue;
        }
        if (!stop.jobId) throw err;
      }
    }
    if (stop.jobId && !TERMINAL_JOB_STATUSES.has(stop.rawStatus)) {
      try {
        await api.cancelJob(stop.jobId, cleanReason);
        cancelledCount += 1;
      } catch (err: any) {
        if (!isIgnorableTerminalCancelError(err)) {
          throw err;
        }
      }
    }
  }

  return { cancelledCount };
}
