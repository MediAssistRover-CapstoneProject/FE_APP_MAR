import type {
  EndpointGroupMemberResponse,
  EndpointGroupResponse,
  EndpointResponse,
  JobDetailResponse,
  JobResponse,
  MapResponse,
  PatrolJobState,
  PublishedWorkflowSummaryResponse,
  RobotBatteryPolicyStatus,
  RobotDto,
  RoomDto,
  ScheduleCreateRequest,
  ScheduleResponse,
  ScheduleType,
  WorkflowJobCreateRequest,
  WorkflowJobCreateResult,
  WorkflowResponse,
} from '../../api/types';
import type { RobotSnapshotResponse } from '../../api/modules/robot.api';

export type PatrolTimingMode = 'NOW' | ScheduleType;

export interface PatrolCheckpointDraft {
  key: string;
  targetType: 'endpoint' | 'group';
  endpointId: string;
  endpointGroupId: string;
}

export interface PatrolRunDraft {
  mapId: string;
  robotId: string;
  checkpointCount: number;
  checkpoints: PatrolCheckpointDraft[];
  repeatCount: number; // 0 = liên tục, 1..1000 = số vòng hữu hạn
  maxSpeedMps: number; // 0.05..0.35
  timing: PatrolTimingMode;
  startsAtIso: string;
  intervalSec: number; // >= 60
  cronExpression: string; // 6 trường Spring Cron: giây phút giờ ngày tháng thứ
  timezone: string;
  scheduleName?: string;
}

export interface EnrichedPatrolRoomGroup {
  group: EndpointGroupResponse;
  room: RoomDto | null;
  primaryEndpoint: EndpointResponse;
  fallbackEndpoint: EndpointResponse;
  label: string;
}

export interface PatrolCatalogSnapshot {
  maps: MapResponse[];
  robots: RobotDto[];
  endpoints: EndpointResponse[];
  groups: EndpointGroupResponse[];
  groupMembers: EndpointGroupMemberResponse[];
  rooms: RoomDto[];
  workflows: Array<PublishedWorkflowSummaryResponse | WorkflowResponse>;
}

export type PatrolSubmissionAttempt =
  | {
      kind: 'job';
      key: string;
      workflowId: string;
      workflowName: string;
      createdAt: string;
      body: WorkflowJobCreateRequest;
      jobId?: string;
    }
  | {
      kind: 'schedule';
      key: string;
      code: string;
      workflowId: string;
      workflowName: string;
      createdAt: string;
      body: ScheduleCreateRequest;
      scheduleId?: string;
      scheduleStatus?: ScheduleResponse['status'];
    };

export type PatrolSubmissionOutcome =
  | {
      kind: 'job';
      jobId: string;
      workflowId: string;
      status: string;
      replayed: boolean;
    }
  | {
      kind: 'schedule';
      schedule: ScheduleResponse;
      workflowId: string;
    };

export const OPEN_PATROL_JOB_STATUSES = new Set<string>([
  'QUEUED',
  'ACCEPTED',
  'RUNNING',
  'SUSPENDING',
  'SUSPENDED',
  'RECOVERY_REQUIRED',
]);

export const PATROL_HOLD_LABELS_VI: Record<string, string> = {
  MANUAL: 'Tạm dừng thủ công',
  VOICE: 'Đang giao tiếp giọng nói',
  MEDIA: 'Đang hỗ trợ cuộc gọi Camera',
  INCIDENT: 'Đang xử lý sự cố SOS',
  JOB: 'Nhường nhiệm vụ ưu tiên cao',
};

export const PATROL_BLOCKED_REASON_VI: Record<string, string> = {
  NOT_A_PATROL_JOB: 'Nhiệm vụ này không phải tuần tra.',
  NOT_SUSPENDED: 'Lượt tuần tra chưa ở trạng thái tạm dừng.',
  RESUME_DISABLED: 'Chưa được phép tự tiếp tục. Kiểm tra trạng thái dừng/hủy.',
  ACTIVE_SUSPENSION_HOLDS: 'Đang nhường công việc ưu tiên khác hoàn tất.',
  ROBOT_NOT_ASSIGNED: 'Lượt tuần tra chưa được gắn robot.',
  ROBOT_NOT_IDLE: 'Robot đang bận nhiệm vụ khác, chưa về trạng thái nghỉ.',
  VOICE_INTERACTION_ACTIVE: 'Robot đang giao tiếp giọng nói với bệnh nhân.',
  MEDIA_ASSIST_ACTIVE: 'Robot đang mở phiên hỗ trợ Camera/Đàm thoại.',
  INCIDENT_ACTIVE: 'Robot đang tham gia xử lý sự cố SOS.',
  FOREGROUND_JOB_PENDING: 'Robot còn nhiệm vụ ưu tiên phía trước chưa xong.',
  HIGHER_PRIORITY_JOB_PENDING: 'Đang chờ đơn hàng / nhiệm vụ ưu tiên cao hơn.',
  UNRESOLVED_PI_OPERATION: 'Đang chờ xác nhận thao tác phần cứng từ Pi.',
  MQTT_ROBOT_NOT_READY: 'Kết nối MQTT của robot chưa sẵn sàng.',
  PATROL_MAP_CHANGED: 'Bản đồ hoạt động của robot đã thay đổi.',
  LOCALIZATION_NOT_READY: 'Robot chưa định vị xong (AMCL/Nav2) trên bản đồ.',
  NAVIGATION_PROFILE_NOT_READY: 'Cấu hình điều hướng của robot chưa sẵn sàng.',
};

export const DAILY_CRON_PRESETS = [
  { id: 'morning_07', label: '07:00 Sáng', cron: '0 0 7 * * *', desc: 'Đầu ca sáng mỗi ngày' },
  { id: 'noon_12', label: '12:00 Trưa', cron: '0 0 12 * * *', desc: 'Giờ nghỉ trưa mỗi ngày' },
  { id: 'evening_18', label: '18:00 Chiều', cron: '0 0 18 * * *', desc: 'Giao ca tối mỗi ngày' },
  { id: 'night_22', label: '22:00 Đêm', cron: '0 0 22 * * *', desc: 'Tuần tra ca đêm mỗi ngày' },
] as const;

export const INTERVAL_PRESETS_SEC = [
  { label: '30 phút', seconds: 1800 },
  { label: '1 giờ', seconds: 3600 },
  { label: '2 giờ', seconds: 7200 },
  { label: '4 giờ', seconds: 14400 },
] as const;

export const ONCE_OFFSET_PRESETS_MIN = [
  { label: '+15 phút', minutes: 15 },
  { label: '+30 phút', minutes: 30 },
  { label: '+1 giờ', minutes: 60 },
  { label: '+2 giờ', minutes: 120 },
] as const;

const TEMPLATE_CODE_REGEX = /^WF_PATROL_TEMPLATE(?:_V(\d+))?_(\d+)$/i;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function generatePatrolIdempotencyUuid(): string {
  const s4 = () =>
    Math.floor((1 + Math.random()) * 0x10000)
      .toString(16)
      .substring(1);
  return `${s4()}${s4()}-${s4()}-4${s4().slice(0, 3)}-${s4()}-${s4()}${s4()}${s4()}`;
}

export function isPatrolWorkflow(
  workflow?: Partial<PublishedWorkflowSummaryResponse & WorkflowResponse> | null
): boolean {
  return String(workflow?.serviceType || '').toUpperCase() === 'PATROL';
}

export function getPatrolTemplateInfo(
  workflow?: Partial<PublishedWorkflowSummaryResponse & WorkflowResponse> | null
): { checkpointCount: number; templateVersion: number } | null {
  if (!workflow || !isPatrolWorkflow(workflow)) return null;

  const uiTemplate = (workflow as WorkflowResponse)?.inputUiJson?.patrol_template;
  if (
    uiTemplate &&
    Number.isInteger(uiTemplate.version) &&
    uiTemplate.version >= 1 &&
    Number.isInteger(uiTemplate.checkpointCount) &&
    uiTemplate.checkpointCount >= 3 &&
    uiTemplate.checkpointCount <= 11
  ) {
    return {
      checkpointCount: uiTemplate.checkpointCount,
      templateVersion: uiTemplate.version,
    };
  }

  const codeMatch = String(workflow.workflowCode || '').trim().match(TEMPLATE_CODE_REGEX);
  if (codeMatch) {
    const parsedVersion = codeMatch[1] ? Number(codeMatch[1]) : 1;
    const parsedCount = Number(codeMatch[2]);
    if (
      Number.isInteger(parsedCount) &&
      parsedCount >= 3 &&
      parsedCount <= 11 &&
      Number.isInteger(parsedVersion) &&
      parsedVersion >= 1
    ) {
      return {
        checkpointCount: parsedCount,
        templateVersion: parsedVersion,
      };
    }
  }

  return null;
}

export function getPatrolTemplateCheckpointCount(
  workflow?: Partial<PublishedWorkflowSummaryResponse & WorkflowResponse> | null
): number | null {
  return getPatrolTemplateInfo(workflow)?.checkpointCount ?? null;
}

/**
 * Chọn mẫu tuần tra tốt nhất đã xuất bản cho số điểm ghé `checkpointCount`
 * (ưu tiên `templateVersion` mới nhất như `WF_PATROL_TEMPLATE_V2_3` trên server).
 */
export function pickBestPatrolTemplate<
  T extends Partial<PublishedWorkflowSummaryResponse & WorkflowResponse>
>(workflows: T[], checkpointCount: number): T | null {
  const candidates = (workflows || []).filter((wf) => {
    if (!wf?.workflowId) return false;
    if (wf.status && wf.status !== 'PUBLISHED') return false;
    if (wf.acceptsNewJobs === false) return false;
    const info = getPatrolTemplateInfo(wf);
    return info?.checkpointCount === checkpointCount;
  });

  if (candidates.length === 0) return null;

  return [...candidates].sort((a, b) => {
    const infoA = getPatrolTemplateInfo(a)!;
    const infoB = getPatrolTemplateInfo(b)!;
    if (infoB.templateVersion !== infoA.templateVersion) {
      return infoB.templateVersion - infoA.templateVersion;
    }
    const verDiff = Number(b.versionNo || 0) - Number(a.versionNo || 0);
    if (verDiff !== 0) return verDiff;
    return String(b.publishedAt || '').localeCompare(String(a.publishedAt || ''));
  })[0];
}

export function listPublishedTemplateCounts(
  workflows: Array<Partial<PublishedWorkflowSummaryResponse & WorkflowResponse>>
): number[] {
  const counts = new Set<number>();
  for (const wf of workflows || []) {
    if (wf?.status && wf.status !== 'PUBLISHED') continue;
    if (wf?.acceptsNewJobs === false) continue;
    const count = getPatrolTemplateCheckpointCount(wf);
    if (count !== null) counts.add(count);
  }
  return [...counts].sort((a, b) => a - b);
}

export function isPatrolEndpointEligible(
  endpoint?: EndpointResponse | null,
  mapId?: string | null
): boolean {
  if (!endpoint || !mapId) return false;
  return (
    endpoint.mapId === mapId &&
    endpoint.active === true &&
    endpoint.accessible === true &&
    endpoint.yawRad != null &&
    Number.isFinite(Number(endpoint.yawRad))
  );
}

export function filterPatrolEndpoints(
  endpoints: EndpointResponse[],
  mapId?: string | null
): EndpointResponse[] {
  if (!mapId) return [];
  return (endpoints || [])
    .filter((ep) => isPatrolEndpointEligible(ep, mapId))
    .sort((a, b) =>
      String(a.endpointName || a.endpointCode).localeCompare(
        String(b.endpointName || b.endpointCode),
        'vi'
      )
    );
}

/**
 * Lọc các nhóm điểm đỗ theo phòng (`room-pair`: Điểm chính -> Điểm dự phòng)
 * giúp robot tự chuyển sang điểm dự phòng khi cửa phòng bị đóng / vướng vật cản (`ON_PATH_UNAVAILABLE`).
 */
export function filterPatrolRoomPairGroups(
  groups: EndpointGroupResponse[],
  members: EndpointGroupMemberResponse[],
  endpoints: EndpointResponse[],
  rooms: RoomDto[],
  mapId?: string | null
): EnrichedPatrolRoomGroup[] {
  if (!mapId) return [];
  const result: EnrichedPatrolRoomGroup[] = [];

  for (const group of groups || []) {
    if (!group || group.active !== true || group.mapId !== mapId) continue;
    if (group.selectionPolicy !== 'PRIORITY' || group.allowFallback !== true) continue;
    const radius = Number(group.fallbackRadiusM);
    if (!Number.isFinite(radius) || radius < 0.1 || radius > 2) continue;

    const room = (rooms || []).find((r) => r.roomId === group.roomId) || null;
    if (!room || room.active === false) continue;

    const activeMembers = (members || [])
      .filter((m) => m.endpointGroupId === group.endpointGroupId && m.active === true)
      .sort((a, b) => a.sequenceNo - b.sequenceNo);

    if (activeMembers.length !== 2) continue;
    if (activeMembers[0].endpointId === activeMembers[1].endpointId) continue;
    if (activeMembers[0].sequenceNo !== 1 || activeMembers[1].sequenceNo !== 2) continue;
    if (activeMembers.some((m) => m.mapId !== mapId)) continue;

    const primaryEndpoint = (endpoints || []).find(
      (ep) => ep.endpointId === activeMembers[0].endpointId
    );
    const fallbackEndpoint = (endpoints || []).find(
      (ep) => ep.endpointId === activeMembers[1].endpointId
    );

    if (
      !primaryEndpoint ||
      !fallbackEndpoint ||
      !isPatrolEndpointEligible(primaryEndpoint, mapId) ||
      !isPatrolEndpointEligible(fallbackEndpoint, mapId) ||
      primaryEndpoint.roomId !== group.roomId ||
      fallbackEndpoint.roomId !== group.roomId
    ) {
      continue;
    }

    const primaryName = primaryEndpoint.endpointName || primaryEndpoint.endpointCode;
    const fallbackName = fallbackEndpoint.endpointName || fallbackEndpoint.endpointCode;
    const groupTitle = group.groupName || room.roomName || group.groupCode;

    result.push({
      group,
      room,
      primaryEndpoint,
      fallbackEndpoint,
      label: `${groupTitle} (${primaryName} → ${fallbackName})`,
    });
  }

  return result.sort((a, b) => a.label.localeCompare(b.label, 'vi'));
}

export function buildPatrolTemplateInputs(draft: PatrolRunDraft): Record<string, any> {
  return {
    map_id: draft.mapId,
    checkpoints: draft.checkpoints.map((cp) =>
      cp.targetType === 'group' || Boolean(cp.endpointGroupId)
        ? { endpoint_group_id: cp.endpointGroupId }
        : { endpoint_id: cp.endpointId }
    ),
    patrol_repeat_count: Number(draft.repeatCount),
    max_speed_mps: Number(draft.maxSpeedMps),
  };
}

function extractNavSessionId(snapshot?: RobotSnapshotResponse | null): string | null {
  const nav = snapshot?.navigationSession as Record<string, any> | null | undefined;
  const id = nav?.sessionId ?? nav?.navigationSessionId ?? snapshot?.navigationPlan?.sessionId;
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}

export function evaluatePatrolImmediateReadiness(
  robot: RobotDto | null | undefined,
  snapshot: RobotSnapshotResponse | null | undefined,
  batteryPolicy: RobotBatteryPolicyStatus | null | undefined,
  mapId: string,
  nowMs = Date.now()
): {
  ready: boolean;
  navigationSessionId: string | null;
  reasons: string[];
} {
  const reasons: string[] = [];
  if (!robot) {
    return {
      ready: false,
      navigationSessionId: null,
      reasons: ['Chọn robot thực hiện tuần tra.'],
    };
  }

  const liveRobot =
    snapshot?.robot?.robotId === robot.robotId ? snapshot.robot : robot;

  if (!['IDLE', 'BUSY'].includes(liveRobot.status)) {
    reasons.push(
      `Robot đang ở trạng thái ${liveRobot.status} (cần IDLE hoặc BUSY trực tuyến để nhận hàng đợi).`
    );
  }
  if (!mapId || liveRobot.currentMapId !== mapId) {
    reasons.push('Robot chưa nạp đúng bản đồ đã chọn.');
  }

  if (
    batteryPolicy &&
    batteryPolicy.robotId === robot.robotId &&
    (Boolean(batteryPolicy.returnJobId) ||
      (batteryPolicy.measuredFresh &&
        typeof batteryPolicy.measuredPercent === 'number' &&
        batteryPolicy.measuredPercent <= (batteryPolicy.lowThreshold ?? 10)))
  ) {
    reasons.push(
      `Pin robot đang ở ngưỡng bảo vệ (<=${batteryPolicy.lowThreshold ?? 10}%), hệ thống ưu tiên đưa robot về trạm sạc.`
    );
  }

  let navigationSessionId: string | null = null;
  if (!snapshot || snapshot.robot?.robotId !== robot.robotId) {
    reasons.push('Đang tải trạng thái kết nối trực tiếp của robot.');
  } else {
    const observedMs = Date.parse(snapshot.observedAt);
    if (!Number.isFinite(observedMs) || nowMs - observedMs > 20_000 || observedMs > nowMs + 5_000) {
      reasons.push('Dữ liệu kết nối của robot đã quá 20 giây; bấm Làm mới để đồng bộ.');
    }
    if (!snapshot.mqttConnected || !snapshot.heartbeatFresh) {
      reasons.push('Kết nối MQTT / Heartbeat của robot chưa sẵn sàng.');
    }
    if (liveRobot.status === 'IDLE' && !snapshot.dispatchReady) {
      reasons.push('Robot chưa đủ điều kiện nhận lệnh điều phối (dispatchReady = false).');
    }
    const nav = snapshot.navigationSession as Record<string, any> | null | undefined;
    navigationSessionId = extractNavSessionId(snapshot);
    if (nav?.state !== 'READY' || !navigationSessionId) {
      reasons.push('Phiên định vị Nav2 chưa READY; cần định vị robot trên bản đồ trước khi chạy ngay.');
    } else if (
      nav.mapId !== mapId ||
      (nav.mapAssetHash &&
        liveRobot.mapAssetHash &&
        String(nav.mapAssetHash).toLowerCase() !== String(liveRobot.mapAssetHash).toLowerCase())
    ) {
      reasons.push('Phiên định vị Nav2 hiện tại chưa khớp với phiên bản bản đồ đã chọn.');
    }
  }

  return {
    ready: reasons.length === 0 && Boolean(navigationSessionId),
    navigationSessionId,
    reasons: [...new Set(reasons)],
  };
}

export function validatePatrolDraft(
  draft: PatrolRunDraft,
  catalog: PatrolCatalogSnapshot,
  nowMs = Date.now()
): string[] {
  const errors: string[] = [];

  const selectedMap = (catalog.maps || []).find(
    (m) => m.mapId === draft.mapId && m.status === 'ACTIVE'
  );
  if (!selectedMap) {
    errors.push('Chọn một bản đồ đang kích hoạt (ACTIVE).');
  }

  const selectedRobot = (catalog.robots || []).find((r) => r.robotId === draft.robotId);
  if (!selectedRobot) {
    errors.push('Chọn một robot thực hiện tuần tra.');
  }

  const count = Number(draft.checkpointCount);
  if (
    !Number.isInteger(count) ||
    count < 3 ||
    count > 11 ||
    !Array.isArray(draft.checkpoints) ||
    draft.checkpoints.length !== count
  ) {
    errors.push('Số điểm ghé tuần tra phải từ 3 đến 11 điểm.');
  }

  const validGroups = filterPatrolRoomPairGroups(
    catalog.groups,
    catalog.groupMembers,
    catalog.endpoints,
    catalog.rooms,
    draft.mapId
  );

  (draft.checkpoints || []).forEach((cp, idx) => {
    if (cp.targetType === 'group' || Boolean(cp.endpointGroupId)) {
      if (
        !cp.endpointGroupId ||
        Boolean(cp.endpointId) ||
        !validGroups.some((g) => g.group.endpointGroupId === cp.endpointGroupId)
      ) {
        errors.push(`Điểm ${idx + 1}: chọn nhóm điểm phòng hợp lệ (Điểm chính → Điểm dự phòng).`);
      }
    } else {
      const ep = (catalog.endpoints || []).find((e) => e.endpointId === cp.endpointId);
      if (!isPatrolEndpointEligible(ep, draft.mapId)) {
        errors.push(`Điểm ${idx + 1}: chọn điểm đến khả dụng trên bản đồ đã chọn.`);
      }
    }
  });

  const repeats = Number(draft.repeatCount);
  if (!Number.isInteger(repeats) || repeats < 0 || repeats > 1000) {
    errors.push('Số vòng tuần tra phải từ 1 đến 1000 (hoặc 0 để lặp liên tục).');
  }

  const speed = Number(draft.maxSpeedMps);
  if (!Number.isFinite(speed) || speed < 0.05 || speed > 0.35) {
    errors.push('Tốc độ tuần tra phải nằm trong khoảng 0.05 – 0.35 m/s.');
  }

  if (draft.timing !== 'NOW') {
    const startsMs = Date.parse(draft.startsAtIso);
    if (!Number.isFinite(startsMs) || startsMs <= nowMs) {
      errors.push('Thời gian bắt đầu lịch tuần tra phải nằm trong tương lai.');
    }
    if (draft.timing === 'INTERVAL') {
      const interval = Number(draft.intervalSec);
      if (!Number.isInteger(interval) || interval < 60) {
        errors.push('Chu kỳ lặp lại (INTERVAL) tối thiểu là 60 giây (1 phút).');
      }
    }
    if (draft.timing === 'CRON') {
      const trimmedCron = String(draft.cronExpression || '').trim();
      const parts = trimmedCron.split(/\s+/).filter(Boolean);
      if (parts.length !== 6 || trimmedCron.length > 120) {
        errors.push('Biểu thức Cron cần đúng 6 trường (giây phút giờ ngày tháng thứ), ví dụ: 0 0 7 * * *.');
      }
    }
    const tz = String(draft.timezone || '').trim();
    if (!tz || tz.length > 64) {
      errors.push('Múi giờ lịch trình không hợp lệ.');
    } else {
      try {
        new Intl.DateTimeFormat('vi-VN', { timeZone: tz }).format(new Date(nowMs));
      } catch {
        errors.push('Múi giờ IANA không hợp lệ (mặc định dùng Asia/Ho_Chi_Minh).');
      }
    }
  }

  return [...new Set(errors)];
}

export function preparePatrolAttempt(params: {
  draft: PatrolRunDraft;
  workflowId: string;
  mapName?: string;
  navigationSessionId?: string | null;
  idempotencyUuid?: string;
  nowMs?: number;
}): PatrolSubmissionAttempt {
  const {
    draft,
    workflowId,
    mapName,
    navigationSessionId,
    idempotencyUuid = generatePatrolIdempotencyUuid(),
    nowMs = Date.now(),
  } = params;

  if (!UUID_REGEX.test(workflowId)) {
    throw new Error('Mã quy trình tuần tra không hợp lệ.');
  }

  const key = `PATROL_${idempotencyUuid}`;
  const inputs = buildPatrolTemplateInputs(draft);
  const defaultTitle = `Tuần tra ${draft.checkpointCount} điểm${mapName ? ` · ${mapName}` : ''}`;
  const customTitle = draft.scheduleName?.trim();
  const title = (customTitle || defaultTitle).slice(0, 160);
  const createdAt = new Date(nowMs).toISOString();

  if (draft.timing === 'NOW') {
    return {
      kind: 'job',
      key,
      workflowId,
      workflowName: title,
      createdAt,
      body: {
        robotId: draft.robotId,
        mapId: draft.mapId,
        navigationSessionId: navigationSessionId || undefined,
        inputs,
        priority: 5,
      },
    };
  }

  const startsIso = new Date(Date.parse(draft.startsAtIso)).toISOString();
  const scheduleBody: ScheduleCreateRequest = {
    workflowId,
    robotId: draft.robotId,
    scheduleCode: key.slice(0, 64),
    scheduleName: title,
    scheduleType: draft.timing,
    timezone: draft.timezone.trim() || 'Asia/Ho_Chi_Minh',
    startsAt: startsIso,
    ...(draft.timing === 'INTERVAL' ? { intervalSec: Number(draft.intervalSec) } : {}),
    ...(draft.timing === 'CRON' ? { cronExpression: draft.cronExpression.trim() } : {}),
    inputTemplateJson: inputs,
    priority: 5,
    misfirePolicy: 'FIRE_ONCE',
  };

  return {
    kind: 'schedule',
    key,
    code: scheduleBody.scheduleCode,
    workflowId,
    workflowName: title,
    createdAt,
    body: scheduleBody,
  };
}

export interface PatrolSubmissionDeps {
  findJobByKey: (workflowId: string, key: string) => Promise<WorkflowJobCreateResult | null>;
  createJob: (
    workflowId: string,
    body: WorkflowJobCreateRequest,
    key: string
  ) => Promise<WorkflowJobCreateResult>;
  getScheduleById: (scheduleId: string) => Promise<ScheduleResponse>;
  findScheduleByCode: (code: string) => Promise<ScheduleResponse | null>;
  createSchedule: (body: ScheduleCreateRequest) => Promise<ScheduleResponse>;
  activateSchedule: (scheduleId: string) => Promise<ScheduleResponse>;
  onPersistAttempt?: (attempt: PatrolSubmissionAttempt | null) => Promise<void> | void;
}

/**
 * Thực thi & phục hồi an toàn sau lỗi mạng cho cả `Chạy ngay` (`by-idempotency-key`) và `Đặt lịch` (`scheduleCode`).
 * Đảm bảo không bao giờ tạo trùng 2 Job hoặc 2 Lịch trình khi người dùng bấm kiểm tra lại sau timeout.
 */
export async function continuePatrolSubmission(
  attempt: PatrolSubmissionAttempt,
  deps: PatrolSubmissionDeps
): Promise<PatrolSubmissionOutcome> {
  await deps.onPersistAttempt?.(attempt);

  if (attempt.kind === 'job') {
    const existing = await deps.findJobByKey(attempt.workflowId, attempt.key);
    if (existing?.jobId) {
      await deps.onPersistAttempt?.(null);
      return {
        kind: 'job',
        jobId: existing.jobId,
        workflowId: existing.workflowId || attempt.workflowId,
        status: existing.status || 'QUEUED',
        replayed: true,
      };
    }

    const created = await deps.createJob(attempt.workflowId, attempt.body, attempt.key);
    if (!created?.jobId) {
      throw new Error('Máy chủ chưa trả mã nhiệm vụ tuần tra. Bấm kiểm tra lại lượt gửi để tránh tạo trùng.');
    }
    await deps.onPersistAttempt?.(null);
    return {
      kind: 'job',
      jobId: created.jobId,
      workflowId: created.workflowId || attempt.workflowId,
      status: created.status || 'QUEUED',
      replayed: Boolean(created.replayed),
    };
  }

  let current = attempt;
  let schedule: ScheduleResponse | null = null;
  if (current.scheduleId) {
    schedule = await deps.getScheduleById(current.scheduleId);
  } else {
    schedule = await deps.findScheduleByCode(current.code);
  }

  if (!schedule) {
    schedule = await deps.createSchedule(current.body);
  }
  if (!schedule?.scheduleId) {
    throw new Error('Máy chủ chưa trả mã lịch trình tuần tra. Bấm kiểm tra lại lượt gửi để tiếp tục.');
  }

  current = {
    ...current,
    scheduleId: schedule.scheduleId,
    scheduleStatus: schedule.status,
  };
  await deps.onPersistAttempt?.(current);

  if (schedule.status === 'PAUSED') {
    schedule = await deps.activateSchedule(schedule.scheduleId);
    current = {
      ...current,
      scheduleStatus: schedule.status,
    };
    await deps.onPersistAttempt?.(current);
  }

  if (schedule.status !== 'ACTIVE' && schedule.status !== 'RETIRED') {
    throw new Error('Lịch trình đã tạo nhưng chưa kích hoạt xong. Bấm kiểm tra lại để kích hoạt.');
  }

  await deps.onPersistAttempt?.(null);
  return {
    kind: 'schedule',
    schedule,
    workflowId: current.workflowId,
  };
}

export function isPatrolJobStopPending(job?: Partial<JobResponse> | null): boolean {
  if (!job) return false;
  if (job.stopStatus === 'PENDING' || job.stopStatus === 'RECOVERY_REQUIRED') return true;
  return Boolean(
    job.cancelRequestedAt &&
      OPEN_PATROL_JOB_STATUSES.has(String(job.status || '')) &&
      job.stopStatus !== 'CONFIRMED' &&
      job.stopStatus !== 'NOT_REQUIRED'
  );
}

export function formatPatrolJobStatusVi(job?: Partial<JobResponse> | null): {
  label: string;
  color: string;
  bg: string;
} {
  if (!job) {
    return { label: 'Chưa xác định', color: '#64748B', bg: '#F1F5F9' };
  }
  if (isPatrolJobStopPending(job)) {
    if (job.stopStatus === 'RECOVERY_REQUIRED') {
      return { label: 'Cần xác nhận dừng', color: '#B91C1C', bg: '#FEE2E2' };
    }
    return { label: 'Đang dừng an toàn', color: '#B45309', bg: '#FEF3C7' };
  }

  switch (job.status) {
    case 'QUEUED':
      return { label: 'Đang xếp hàng', color: '#0369A1', bg: '#E0F2FE' };
    case 'ACCEPTED':
      return { label: 'Robot đã nhận', color: '#1D4ED8', bg: '#DBEAFE' };
    case 'RUNNING':
      return { label: 'Đang tuần tra', color: '#166534', bg: '#DCFCE7' };
    case 'SUSPENDING':
      return { label: 'Đang tạm dừng', color: '#B45309', bg: '#FEF3C7' };
    case 'SUSPENDED':
      return { label: 'Đã tạm dừng', color: '#92400E', bg: '#FFEDD5' };
    case 'SUCCEEDED':
      return { label: 'Hoàn thành', color: '#15803D', bg: '#DCFCE7' };
    case 'FAILED':
      return { label: 'Không hoàn thành', color: '#B91C1C', bg: '#FEE2E2' };
    case 'CANCELLED':
      return { label: 'Đã kết thúc', color: '#475569', bg: '#F1F5F9' };
    case 'RECOVERY_REQUIRED':
      return { label: 'Cần kiểm tra', color: '#B91C1C', bg: '#FEE2E2' };
    default:
      return { label: String(job.status || 'Chưa rõ'), color: '#475569', bg: '#F1F5F9' };
  }
}

export interface PatrolCheckpointProgressItem {
  index: number;
  label: string;
  isGroup: boolean;
  phaseLabel: string;
  current: boolean;
  completed: boolean;
  failed: boolean;
  resolvedEndpointName: string | null;
}

export function extractPatrolJobCheckpoints(
  detail: JobDetailResponse | null | undefined,
  endpoints: EndpointResponse[],
  groups: EndpointGroupResponse[]
): PatrolCheckpointProgressItem[] {
  const bindings = detail?.job?.inputJson?.checkpoints;
  if (!detail?.job || !Array.isArray(bindings) || bindings.length === 0) {
    return [];
  }

  const steps = [...(detail.steps || [])].sort(
    (a, b) => Number(a.executionSequenceNo || 0) - Number(b.executionSequenceNo || 0)
  );
  const selected =
    steps.find((s) => s.jobStepId === detail.job.selectedJobStepId) ||
    steps.find(
      (s) =>
        Boolean(detail.patrol?.selectedStepId) &&
        ['RUNNING', 'READY', 'DISPATCHED', 'WAITING'].includes(String(s.status || ''))
    );

  const isJobTerminal = ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(detail.job.status);

  return bindings.map((point: any, idx: number) => {
    const number = idx + 1;
    const prefixRegex = new RegExp(`^(?:CHECKPOINT|MOVE|SENSE|GROUP)_${number}(?:_|$)`);
    const technical = steps.filter((s) => prefixRegex.test(String(s.stepCodeSnapshot || '')));
    const current = Boolean(!isJobTerminal && selected && technical.includes(selected));
    const visited = technical.filter(
      (s) =>
        s.selectedAt ||
        s.startedAt ||
        s.endedAt ||
        !['PENDING', 'NOT_VISITED'].includes(String(s.status || ''))
    );
    const latest = visited.length > 0 ? visited[visited.length - 1] : null;

    const failed = Boolean(latest?.errorCode || latest?.status === 'FAILED');
    const completed = Boolean(
      !current &&
        !failed &&
        latest?.stepTypeSnapshot === 'EXECUTE_SENSING' &&
        latest?.status === 'SUCCEEDED'
    );

    const phaseLabel = current
      ? selected?.stepTypeSnapshot === 'EXECUTE_SENSING'
        ? 'Đang quan sát ngã (3s)'
        : selected?.stepTypeSnapshot === 'MOVE'
        ? 'Đang di chuyển tới điểm'
        : 'Đang kiểm tra điểm đỗ'
      : failed
      ? 'Vướng lộ trình / Cần kiểm tra'
      : completed
      ? 'Đã quan sát xong'
      : 'Chờ lượt ghé';

    const snapshotItem = detail.job.contextJson?.patrol_checkpoint_snapshot?.checkpoints?.[idx];
    const isGroup = Boolean(point?.endpoint_group_id || snapshotItem?.target_mode === 'ENDPOINT_GROUP');

    const frozenLabel = isGroup
      ? snapshotItem?.endpoint_group_name
      : snapshotItem?.endpoint?.endpoint_name || snapshotItem?.endpoint?.endpoint_code;

    const catalogLabel = isGroup
      ? groups.find((g) => g.endpointGroupId === point?.endpoint_group_id)?.groupName ||
        'Nhóm điểm phòng'
      : endpoints.find((e) => e.endpointId === point?.endpoint_id)?.endpointName ||
        endpoints.find((e) => e.endpointId === point?.endpoint_id)?.endpointCode ||
        `Điểm #${number}`;

    const concreteEpId = [...technical]
      .reverse()
      .find((s) => s.stepTypeSnapshot === 'MOVE' && s.resolvedInputsJson?.endpoint_id)
      ?.resolvedInputsJson?.endpoint_id as string | undefined;

    const resolvedEndpointName = concreteEpId
      ? endpoints.find((e) => e.endpointId === concreteEpId)?.endpointName ||
        endpoints.find((e) => e.endpointId === concreteEpId)?.endpointCode ||
        null
      : null;

    return {
      index: number,
      label: frozenLabel || catalogLabel,
      isGroup,
      phaseLabel,
      current,
      completed,
      failed,
      resolvedEndpointName,
    };
  });
}

export function summarizePatrolHolds(patrol?: PatrolJobState | null): {
  labels: string[];
  hasManualHold: boolean;
  hasExternalHold: boolean;
  resumeRequested: boolean;
  blockedMessage: string | null;
} {
  const holds = patrol?.holds || [];
  const labels = [
    ...new Set(
      holds.map((h) => PATROL_HOLD_LABELS_VI[h.source] || `Đang chờ (${h.source})`)
    ),
  ];
  const hasManualHold = holds.some((h) => h.source === 'MANUAL');
  const hasExternalHold = holds.some((h) => h.source !== 'MANUAL');
  const blockedCode = patrol?.resumeBlockedReason || null;
  const blockedMessage = blockedCode
    ? PATROL_BLOCKED_REASON_VI[blockedCode] || `Chưa đủ điều kiện tiếp tục (${blockedCode}).`
    : null;

  return {
    labels,
    hasManualHold,
    hasExternalHold,
    resumeRequested: patrol?.resumeRequested === true,
    blockedMessage,
  };
}

export function formatScheduleRecurrenceVi(schedule: Partial<ScheduleResponse>): string {
  const type = String(schedule.scheduleType || '').toUpperCase();
  if (type === 'ONCE') {
    return 'Chạy 1 lần';
  }
  if (type === 'INTERVAL') {
    const sec = Number(schedule.intervalSec || 0);
    if (sec >= 3600 && sec % 3600 === 0) {
      return `Mỗi ${sec / 3600} giờ`;
    }
    if (sec >= 60 && sec % 60 === 0) {
      return `Mỗi ${sec / 60} phút`;
    }
    return `Mỗi ${sec} giây`;
  }
  if (type === 'CRON') {
    const expr = String(schedule.cronExpression || '').trim();
    const matched = DAILY_CRON_PRESETS.find((p) => p.cron === expr);
    return matched ? `Hằng ngày · ${matched.label}` : `Cron (${expr})`;
  }
  return type || 'Lịch trình';
}

export function formatBatteryPolicySummary(
  policy?: RobotBatteryPolicyStatus | null,
  batteryPercent?: number | null
): {
  isAlert: boolean;
  isReturningToCharger: boolean;
  headline: string;
  detail: string;
  lowThreshold: number;
  criticalThreshold: number;
  rearmThreshold: number;
} {
  const lowThreshold = policy?.lowThreshold ?? 10;
  const criticalThreshold = policy?.criticalThreshold ?? 5;
  const rearmThreshold = policy?.rearmThreshold ?? 15;
  const effectivePercent =
    typeof policy?.measuredPercent === 'number'
      ? policy.measuredPercent
      : typeof batteryPercent === 'number'
      ? batteryPercent
      : null;

  const isReturningToCharger = Boolean(
    policy?.returnJobId ||
      (policy?.state && !['NORMAL', 'IDLE', 'OK'].includes(String(policy.state).toUpperCase()))
  );

  const isLow =
    isReturningToCharger ||
    (effectivePercent !== null && effectivePercent <= lowThreshold);

  if (policy?.returnJobId) {
    return {
      isAlert: true,
      isReturningToCharger: true,
      headline: `Pin yếu <= ${lowThreshold}% · Robot đang quay về trạm sạc`,
      detail:
        'Hệ thống đã tự hủy các job chờ trong hàng đợi và phát lệnh đưa robot về điểm sạc an toàn.',
      lowThreshold,
      criticalThreshold,
      rearmThreshold,
    };
  }

  if (isLow) {
    return {
      isAlert: true,
      isReturningToCharger,
      headline: `Cảnh báo pin thấp (${effectivePercent !== null ? `${Math.round(effectivePercent)}%` : policy?.state})`,
      detail: policy?.blockedReason
        ? `Chưa tự về sạc do: ${policy.blockedReason}`
        : `Khi pin <= ${lowThreshold}%, hệ thống tự hủy hàng đợi và đưa robot về trạm sạc (nhận việc lại khi >= ${rearmThreshold}%).`,
      lowThreshold,
      criticalThreshold,
      rearmThreshold,
    };
  }

  return {
    isAlert: false,
    isReturningToCharger: false,
    headline: 'Chính sách bảo vệ pin đang bật',
    detail: `Tự động hủy hàng đợi & quay về trạm sạc khi pin <= ${lowThreshold}% · Nhận việc lại khi >= ${rearmThreshold}%.`,
    lowThreshold,
    criticalThreshold,
    rearmThreshold,
  };
}
