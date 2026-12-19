import { apiClient } from '../client';
import { ENDPOINTS } from '../endpoints';
import {
  NavigationCreateRequest,
  NavigationResponse,
  EscortCreateRequest,
  EscortResponse,
  ServiceRequestResponse,
  JobResponse,
  JobDetailResponse,
  JobQueryParams,
  CargoRecoveryChecks,
  JobCloseState,
  PageResponse,
} from '../types';

/**
 * Tạo Idempotency-Key chuẩn định dạng UUID v4 đơn giản
 */
function generateIdempotencyKey(): string {
  const s4 = () => Math.floor((1 + Math.random()) * 0x10000).toString(16).substring(1);
  return `${s4()}${s4()}-${s4()}-4${s4().substr(0, 3)}-${s4()}-${s4()}${s4()}${s4()}`;
}

export function canConfirmJobRecovery(state: JobCloseState): boolean {
  return state.closed === false && state.nextAction === 'CONFIRM_CARGO_RECOVERY' &&
    state.cargoStatus === 'WAITING_STAFF' && state.motionStatus === 'STOPPED' &&
    state.mqttPending === false && state.stopStatus !== 'PENDING' &&
    ['RECOVERY_REQUIRED', 'FAILED', 'CANCELLED'].includes(state.jobStatus);
}

function checkedCloseState(jobId: string, state: JobCloseState): JobCloseState {
  if (!state || state.jobId !== jobId || typeof state.closed !== 'boolean' ||
      typeof state.mqttPending !== 'boolean' ||
      !['QUEUED', 'ACCEPTED', 'RUNNING', 'SUSPENDING', 'SUSPENDED', 'FAILED', 'CANCELLED', 'RECOVERY_REQUIRED', 'SUCCEEDED'].includes(state.jobStatus) ||
      (state.stopStatus != null && !['NOT_REQUIRED', 'PENDING', 'CONFIRMED', 'RECOVERY_REQUIRED'].includes(state.stopStatus)) ||
      !['STOPPED', 'STOPPING', 'UNKNOWN', 'NOT_REQUIRED'].includes(state.motionStatus) ||
      !['CLEAR', 'LOADED', 'WAITING_STAFF', 'RECOVERED'].includes(state.cargoStatus) ||
      !['NONE', 'WAIT_STOP', 'WAIT_PI', 'REVIEW_OPERATION', 'CONFIRM_CARGO_RECOVERY'].includes(state.nextAction) ||
      (state.closed && (state.mqttPending || state.nextAction !== 'NONE' ||
        !['FAILED', 'SUCCEEDED', 'CANCELLED'].includes(state.jobStatus) ||
        state.stopStatus === 'PENDING' || state.stopStatus === 'RECOVERY_REQUIRED' ||
        !['CLEAR', 'RECOVERED'].includes(state.cargoStatus)))) {
    throw new Error('Chưa xác minh được trạng thái đóng nhiệm vụ. Vui lòng tải lại.');
  }
  return state;
}

async function getJobCloseStatus(jobId: string): Promise<JobCloseState> {
  return checkedCloseState(jobId, await apiClient.get<JobCloseState>(ENDPOINTS.JOBS.CLOSE(jobId)));
}

// A lost HTTP response must not turn a retry into a second operation.
// Keys are scoped to one login, job and intent. Never persist the operator's note.
const pendingClose = new Map<string, { reason: string; key: string }>();
const submittingClose = new Set<string>();

async function sendJobClose(
  jobId: string, rawReason: string, checks?: CargoRecoveryChecks, stillCurrent?: () => boolean,
): Promise<JobCloseState> {
  const reason = rawReason.trim();
  if (!jobId || !reason || reason.length > 1000) throw new Error('Vui lòng nhập lý do từ 1 đến 1.000 ký tự.');
  const recover = checks !== undefined;
  if (recover && (checks?.cargoRemoved !== true || checks.compartmentClosed !== true ||
      checks.compartmentLocked !== true)) {
    throw new Error('Hãy kiểm tra hàng, nắp và khóa thùng trước khi xác nhận.');
  }
  const session = () => apiClient.getBaseUrl() + ':' + apiClient.getSessionGeneration();
  const scope = session();
  const checkSession = () => {
    if (session() !== scope || (stillCurrent && !stillCurrent())) {
      throw new Error('Tài khoản hoặc nhiệm vụ đã thay đổi. Vui lòng mở lại.');
    }
  };
  const jobKey = scope + ':' + jobId;
  const intent = jobKey + (recover ? ':recovery' : ':stop');
  if (submittingClose.has(jobKey)) throw new Error('Đang xử lý yêu cầu trước đó.');
  submittingClose.add(jobKey);
  try {
    checkSession();
    const latest = await getJobCloseStatus(jobId);
    checkSession();
    if (latest.closed) {
      pendingClose.delete(intent);
      return latest;
    }
    if (recover) {
      if (!canConfirmJobRecovery(latest)) {
        throw new Error('Trạng thái đã thay đổi. Chưa thể xác nhận thu hồi hàng.');
      }
    } else if (!['QUEUED', 'ACCEPTED', 'RUNNING', 'SUSPENDING', 'SUSPENDED'].includes(latest.jobStatus) ||
        latest.stopStatus === 'PENDING' || latest.nextAction === 'WAIT_STOP' ||
        latest.nextAction === 'WAIT_PI' || latest.nextAction === 'CONFIRM_CARGO_RECOVERY') {
      return latest;
    }

    const previous = pendingClose.get(intent);
    const key = previous?.reason === reason ? previous.key : generateIdempotencyKey();
    if (!previous && pendingClose.size >= 32) pendingClose.delete(pendingClose.keys().next().value!);
    pendingClose.set(intent, { key, reason });
    const result = await apiClient.post<JobCloseState>(
      ENDPOINTS.JOBS.CLOSE(jobId),
      recover ? { reason, cargoRecoveryConfirmed: true } : { reason },
      { 'Idempotency-Key': key },
    );
    checkSession();
    const state = checkedCloseState(jobId, result);
    pendingClose.delete(intent);
    return state;
  } finally {
    submittingClose.delete(jobKey);
  }
}

export const dispatchApi = {
  async getServiceRequest(serviceRequestId: string): Promise<ServiceRequestResponse> {
    return apiClient.get<ServiceRequestResponse>(`/service-requests/${serviceRequestId}`);
  },

  async getServiceRequests(params?: {
    status?: string;
    requestType?: string;
    robotId?: string;
    from?: string;
    to?: string;
    page?: number;
    size?: number;
  }): Promise<PageResponse<ServiceRequestResponse>> {
    const { status, requestType, robotId, from, to, page = 0, size = 30 } = params || {};
    const queryParts: string[] = [`page=${page}`, `size=${size}`];
    if (status) queryParts.push(`status=${encodeURIComponent(status)}`);
    if (requestType) queryParts.push(`requestType=${encodeURIComponent(requestType)}`);
    if (robotId) queryParts.push(`robotId=${encodeURIComponent(robotId)}`);
    if (from) queryParts.push(`from=${encodeURIComponent(from)}`);
    if (to) queryParts.push(`to=${encodeURIComponent(to)}`);
    return apiClient.get<PageResponse<ServiceRequestResponse>>(
      `${ENDPOINTS.SERVICE_REQUESTS.LIST}?${queryParts.join('&')}`
    );
  },
  /**
   * 1. Tạo yêu cầu điều robot di chuyển đến điểm đích (Navigation Request)
   * Endpoint: POST /api/v1/navigation-requests
   */
  async createNavigationRequest(
    payload: NavigationCreateRequest,
    idempotencyKey?: string
  ): Promise<NavigationResponse> {
    const key = idempotencyKey || generateIdempotencyKey();
    return apiClient.post<NavigationResponse>(
      ENDPOINTS.DELIVERY.NAVIGATION_REQUESTS,
      payload,
      { 'Idempotency-Key': key }
    );
  },

  /**
   * 2. Tạo yêu cầu robot dẫn đường bệnh nhân (Escort Request)
   * Endpoint: POST /api/v1/escort-requests
   */
  async createEscortRequest(
    payload: EscortCreateRequest,
    idempotencyKey?: string
  ): Promise<EscortResponse> {
    const key = idempotencyKey || generateIdempotencyKey();
    return apiClient.post<EscortResponse>(
      ENDPOINTS.DELIVERY.ESCORT_REQUESTS,
      payload,
      { 'Idempotency-Key': key }
    );
  },

  /**
   * 3. Submit Service Request để chuyển trạng thái từ DRAFT sang QUEUED
   * và khởi tạo Job điều phối robot thực tế trên máy chủ
   * Endpoint: POST /api/v1/service-requests/{id}/submit
   */
  async submitServiceRequest(serviceRequestId: string): Promise<ServiceRequestResponse> {
    return apiClient.post<ServiceRequestResponse>(
      ENDPOINTS.SERVICE_REQUESTS.SUBMIT(serviceRequestId)
    );
  },

  /**
   * 4. Hủy Service Request (bắt buộc truyền { reason } theo CancelRequest của server)
   * Endpoint: POST /api/v1/service-requests/{id}/cancel
   */
  async cancelServiceRequest(
    serviceRequestId: string,
    reason = 'Nhân viên y tế hủy yêu cầu từ Staff App'
  ): Promise<ServiceRequestResponse> {
    const trimmedReason = reason.trim() || 'Nhân viên y tế hủy yêu cầu từ Staff App';
    return apiClient.post<ServiceRequestResponse>(
      ENDPOINTS.SERVICE_REQUESTS.CANCEL(serviceRequestId),
      { reason: trimmedReason }
    );
  },

  /**
   * 5. Lấy danh sách nhiệm vụ (Jobs) của robot trong hệ thống
   * Endpoint: GET /api/v1/jobs
   */
  async getJobs(params?: JobQueryParams): Promise<PageResponse<JobResponse>> {
    const { status, workflowId, requestId, robotId, from, to, page = 0, size = 10 } = params || {};
    const queryParts: string[] = [`page=${page}`, `size=${size}`];
    if (status) queryParts.push(`status=${encodeURIComponent(status)}`);
    if (workflowId) queryParts.push(`workflowId=${encodeURIComponent(workflowId)}`);
    if (requestId) queryParts.push(`requestId=${encodeURIComponent(requestId)}`);
    if (robotId) queryParts.push(`robotId=${encodeURIComponent(robotId)}`);
    if (from) queryParts.push(`from=${encodeURIComponent(from)}`);
    if (to) queryParts.push(`to=${encodeURIComponent(to)}`);
    const query = queryParts.join('&');
    return apiClient.get<PageResponse<JobResponse>>(`${ENDPOINTS.JOBS.LIST}?${query}`);
  },

  async getAllJobs(params?: Omit<JobQueryParams, 'page' | 'size'>): Promise<JobResponse[]> {
    const first = await this.getJobs({ ...params, page: 0, size: 100 });
    const jobs = [...(first.content || [])];
    for (let page = 1; page < first.totalPages; page += 1) {
      const next = await this.getJobs({ ...params, page, size: 100 });
      jobs.push(...(next.content || []));
    }
    return jobs;
  },

  /**
   * 6. Chi tiết 1 nhiệm vụ
   * Endpoint: GET /api/v1/jobs/{id}
   */
  async getJobDetail(jobId: string): Promise<JobResponse> {
    const raw = await apiClient.get<JobDetailResponse | JobResponse>(ENDPOINTS.JOBS.DETAIL(jobId));
    const job = 'job' in raw ? { ...raw.job, tasks: raw.tasks, steps: raw.steps } : raw;
    return {
      ...job,
      steps: job.steps?.length ? job.steps : job.tasks?.flatMap(task => task.steps || []) || [],
    };
  },

  getJobCloseStatus,

  cancelJob(jobId: string, reason: string, stillCurrent?: () => boolean): Promise<JobCloseState> {
    return sendJobClose(jobId, reason, undefined, stillCurrent);
  },

  confirmCargoRecovery(jobId: string, reason: string, checks: CargoRecoveryChecks, stillCurrent: () => boolean) {
    if (!checks) throw new Error('Thiếu xác nhận thu hồi hàng.');
    return sendJobClose(jobId, reason, checks, stillCurrent);
  },

  /**
   * 8. HÀM TIỆN ÍCH TỔNG HỢP (DISPATCH TO JOB):
   * Tự động tạo Navigation Request + Submit để phát sinh ngay 1 Job cho Robot
   */
  async dispatchNavigationToJob(options: {
    mapId: string;
    endpointId?: string | null;
    roomId?: string | null;
    note?: string;
    priority?: number;
    passengerCount?: number;
  }): Promise<{ request: NavigationResponse; submitted: ServiceRequestResponse }> {
    // Bước 1: Tạo Navigation Request
    const navReq = await this.createNavigationRequest({
      mapId: options.mapId,
      destinationEndpointId: options.endpointId,
      roomId: options.roomId,
      targetMode: 'ENDPOINT',
      navigationMode: 'STANDARD',
      passengerCount: options.passengerCount || 1,
      priority: options.priority || 50,
      note: options.note || 'Điều robot đến phòng chỉ định từ Staff App',
    });

    // Bước 2: Submit để đưa vào hàng đợi Job
    const submitted = await this.submitServiceRequest(navReq.request.serviceRequestId);

    return { request: navReq, submitted };
  },

  /**
   * 9. HÀM TIỆN ÍCH TỔNG HỢP (ESCORT TO JOB):
   * Tự động tạo Escort Request (Dẫn đường bệnh nhân) + Submit để phát sinh Job
   */
  async dispatchEscortToJob(options: {
    mapId: string;
    endpointId?: string | null;
    patientReference?: string;
    note?: string;
    walkingSpeedMps?: number;
    priority?: number;
  }): Promise<{ request: EscortResponse; submitted: ServiceRequestResponse }> {
    // Bước 1: Tạo Escort Request
    const escortReq = await this.createEscortRequest({
      mapId: options.mapId,
      destinationEndpointId: options.endpointId,
      targetMode: 'ENDPOINT',
      escortMode: 'GUIDED',
      walkingSpeedMps: options.walkingSpeedMps || 0.2,
      patientReference: options.patientReference || 'Bệnh nhân khám bệnh',
      priority: options.priority || 50,
      note: options.note || 'Dẫn đường bệnh nhân từ Staff App',
    });

    // Bước 2: Submit để đưa vào hàng đợi Job
    const submitted = await this.submitServiceRequest(escortReq.request.serviceRequestId);

    return { request: escortReq, submitted };
  },
};
