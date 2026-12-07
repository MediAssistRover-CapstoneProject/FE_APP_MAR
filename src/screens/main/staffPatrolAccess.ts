import { authApi } from '../../api/modules/auth.api';
import { facilityApi } from '../../api/modules/facility.api';
import { patrolApi } from '../../api/modules/patrol.api';
import type { MapResponse, ScheduleCreateRequest, ScheduleResponse } from '../../api/types';
import { extractAdminPatrolWorkflowMapId, isReusablePatrolSystemTemplate, publishedWorkflowPriority } from './staffPatrolMissionHelper';
import { samePatrolInputs, staffPatrolPriority, type PatrolSubmissionAttempt } from './patrolScheduleHelper';

export class StaffPatrolSelectionError extends Error {}

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

function settled<T>(promise: Promise<T>): Promise<Settled<T>> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error })
  );
}

function validateActivePatrolMap(map: MapResponse | null | undefined, expectedMapId: string) {
  if (!map || map.mapId !== expectedMapId || map.status !== 'ACTIVE') {
    throw new StaffPatrolSelectionError('Bản đồ của tuyến không còn hoạt động. Hãy chọn lại tuyến.');
  }
}

function readPatrolMap(mapId: string): Promise<MapResponse | null> {
  return facilityApi.getMapDetail(mapId).catch((error) => {
    if (error?.status === 404) return null;
    throw error;
  });
}

function assertStaffPatrolProfile(
  profile: Awaited<ReturnType<typeof authApi.getMe>>,
  accountId: string | undefined,
  robotId: string | undefined | null
) {
  if (
    !accountId ||
    profile.accountId !== accountId ||
    profile.role?.replace(/^ROLE_/, '') !== 'STAFF' ||
    !robotId ||
    !profile.patrolScheduleRobotIds?.includes(robotId)
  ) {
    throw new StaffPatrolSelectionError('Tài khoản hiện tại chưa được cấp quyền tuần tra trên robot này.');
  }
}

export async function verifyStaffPatrolAttempt(
  attempt: PatrolSubmissionAttempt, accountId: string | undefined, mapId: string,
  saved?: ScheduleResponse
) {
  if (attempt.kind !== 'schedule') throw new StaffPatrolSelectionError('Hãy chọn lại tuyến để tạo lượt tuần tra.');
  if (!mapId) throw new StaffPatrolSelectionError('Hãy chọn tuyến trên bản đồ đang hoạt động.');
  const { body } = attempt;
  if (!Number.isInteger(body.priority)) {
    throw new StaffPatrolSelectionError('Hãy chọn lại tuyến để cập nhật mức ưu tiên.');
  }
  if (attempt.workflowId !== body.workflowId || (saved && (saved.scheduleCode !== body.scheduleCode ||
    saved.priority !== body.priority || saved.workflowId !== body.workflowId || saved.robotId !== body.robotId ||
    !samePatrolInputs(saved.inputTemplateJson, body.inputTemplateJson)))) {
    throw new StaffPatrolSelectionError('Lịch trên máy chủ khác với lượt đã chọn. Hãy kiểm tra lại lịch.');
  }
  return verifyStaffPatrolAccess(body, accountId, attempt.flowId, mapId, body.priority);
}

/** Re-read the selected route, map and grant concurrently before creating or activating a Staff schedule. */
export async function verifyStaffPatrolAccess(
  schedule: Pick<ScheduleCreateRequest | ScheduleResponse, 'workflowId' | 'robotId' | 'inputTemplateJson'>,
  accountId?: string,
  flowId?: string,
  selectedMapId?: string,
  requestedPriority?: number
) {
  const { workflowId, robotId, inputTemplateJson: inputs } = schedule;

  // Legacy schedules have no flow ID. The server requires {} for a fixed workflow
  // and the exact saved inputs for a named route backed by a reusable template.
  if (inputs && Object.keys(inputs).length > 0) {
    const prefetchedMapId = selectedMapId || (typeof inputs.map_id === 'string' ? inputs.map_id : '');
    const [profile, routesRes, mapRes] = await Promise.all([
      authApi.getMe(),
      settled(patrolApi.getPublishedPatrolRoutes()),
      prefetchedMapId ? settled(readPatrolMap(prefetchedMapId)) : Promise.resolve(null),
    ]);
    assertStaffPatrolProfile(profile, accountId, robotId);

    if (!routesRes.ok) throw routesRes.error;
    const match = routesRes.value.find(
      (route) =>
        route.workflowId === workflowId &&
        (!flowId || flowId === 'route:' + route.routeId) &&
        (!selectedMapId || route.inputs.map_id === selectedMapId) &&
        samePatrolInputs(inputs, route.inputs)
    );
    if (match) {
      checkPublishedPriority(requestedPriority, match.priority);
      if (mapRes && match.inputs.map_id === prefetchedMapId) {
        if (!mapRes.ok) throw mapRes.error;
        validateActivePatrolMap(mapRes.value, match.inputs.map_id);
      } else {
        validateActivePatrolMap(await readPatrolMap(match.inputs.map_id), match.inputs.map_id);
      }
      return;
    }
  } else if (inputs && (!flowId || flowId === 'workflow:' + workflowId)) {
    const [profile, detailRes, mapRes] = await Promise.all([
      authApi.getMe(),
      settled(
        patrolApi.getPublishedWorkflowDetail(workflowId).catch((error) => {
          if (error?.status === 404) return null;
          throw error;
        })
      ),
      selectedMapId ? settled(readPatrolMap(selectedMapId)) : Promise.resolve(null),
    ]);
    assertStaffPatrolProfile(profile, accountId, robotId);

    if (!detailRes.ok) throw detailRes.error;
    const detail = detailRes.value;
    const workflow = detail?.workflow;
    const workflowMapId = extractAdminPatrolWorkflowMapId(detail);
    if (
      workflow &&
      workflow.workflowId === workflowId &&
      workflow.serviceType === 'PATROL' &&
      workflow.status === 'PUBLISHED' &&
      workflow.acceptsNewJobs !== false &&
      !isReusablePatrolSystemTemplate(workflow, detail) &&
      (!selectedMapId || workflowMapId === selectedMapId)
    ) {
      checkPublishedPriority(requestedPriority, publishedWorkflowPriority(workflow));
      if (mapRes && workflowMapId === selectedMapId) {
        if (!mapRes.ok) throw mapRes.error;
        validateActivePatrolMap(mapRes.value, workflowMapId);
      } else {
        validateActivePatrolMap(await readPatrolMap(workflowMapId), workflowMapId);
      }
      return;
    }
  } else {
    const profile = await authApi.getMe();
    assertStaffPatrolProfile(profile, accountId, robotId);
  }

  throw new StaffPatrolSelectionError('Tuyến đã thay đổi hoặc ngừng nhận lượt mới. Hãy chọn lại tuyến đã xuất bản.');
}

function checkPublishedPriority(requested: number | undefined, published?: number | null) {
  // Activating an existing schedule uses the priority already stored on that schedule.
  if (requested !== undefined && requested !== staffPatrolPriority(published)) {
    throw new StaffPatrolSelectionError('Mức ưu tiên của tuyến đã thay đổi. Hãy chọn lại tuyến để tiếp tục.');
  }
}
