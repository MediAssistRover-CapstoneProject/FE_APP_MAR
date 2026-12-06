import { authApi } from '../../api/modules/auth.api';
import { patrolApi } from '../../api/modules/patrol.api';
import type { ScheduleCreateRequest, ScheduleResponse } from '../../api/types';
import { extractAdminPatrolWorkflowMapId, isReusablePatrolSystemTemplate, publishedWorkflowPriority } from './staffPatrolMissionHelper';
import { samePatrolInputs, staffPatrolPriority, type PatrolSubmissionAttempt } from './patrolScheduleHelper';

export class StaffPatrolSelectionError extends Error {}

export async function verifyStaffPatrolAttempt(
  attempt: PatrolSubmissionAttempt, accountId: string | undefined, mapId: string,
  saved?: ScheduleResponse
) {
  if (attempt.kind !== 'schedule') throw new StaffPatrolSelectionError('Hãy chọn lại tuyến để tạo lượt tuần tra.');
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

/** Re-read the selected route and grant before creating or activating a Staff schedule. */
export async function verifyStaffPatrolAccess(
  schedule: Pick<ScheduleCreateRequest | ScheduleResponse, 'workflowId' | 'robotId' | 'inputTemplateJson'>,
  accountId?: string,
  flowId?: string,
  selectedMapId?: string,
  requestedPriority?: number
) {
  const { workflowId, robotId, inputTemplateJson: inputs } = schedule;
  const profile = await authApi.getMe();
  if (!accountId || profile.accountId !== accountId || profile.role?.replace(/^ROLE_/, '') !== 'STAFF' ||
    !robotId || !profile.patrolScheduleRobotIds?.includes(robotId)) {
    throw new StaffPatrolSelectionError('Tài khoản hiện tại chưa được cấp quyền tuần tra trên robot này.');
  }

  // Legacy schedules have no flow ID. The server requires {} for a fixed workflow
  // and the exact saved inputs for a named route backed by a reusable template.
  if (inputs && Object.keys(inputs).length > 0) {
    const routes = await patrolApi.getPublishedPatrolRoutes();
    const match = routes.find(route => route.workflowId === workflowId &&
      (!flowId || flowId === 'route:' + route.routeId) &&
      (!selectedMapId || route.inputs.map_id === selectedMapId) &&
      samePatrolInputs(inputs, route.inputs));
    if (match) {
      checkPublishedPriority(requestedPriority, match.priority);
      return;
    }
  } else if (inputs && (!flowId || flowId === 'workflow:' + workflowId)) {
    const detail = await patrolApi.getPublishedWorkflowDetail(workflowId).catch(error => {
      if (error?.status === 404) return null;
      throw error;
    });
    const workflow = detail?.workflow;
    if (workflow && workflow.workflowId === workflowId && workflow.serviceType === 'PATROL' &&
      workflow.status === 'PUBLISHED' && workflow.acceptsNewJobs !== false &&
      !isReusablePatrolSystemTemplate(workflow, detail) &&
      (!selectedMapId || extractAdminPatrolWorkflowMapId(detail) === selectedMapId)) {
      checkPublishedPriority(requestedPriority, publishedWorkflowPriority(workflow));
      return;
    }
  }
  throw new StaffPatrolSelectionError('Tuyến đã thay đổi hoặc ngừng nhận lượt mới. Hãy chọn lại tuyến đã xuất bản.');
}

function checkPublishedPriority(requested: number | undefined, published?: number | null) {
  // Activating an existing schedule uses the priority already stored on that schedule.
  if (requested !== undefined && requested !== staffPatrolPriority(published)) {
    throw new StaffPatrolSelectionError('Mức ưu tiên của tuyến đã thay đổi. Hãy chọn lại tuyến để tiếp tục.');
  }
}
