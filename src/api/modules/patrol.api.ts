import { apiClient } from '../client';
import { ENDPOINTS } from '../endpoints';
import {
  CancelJobRequest,
  JobDetailResponse,
  JobResponse,
  PageResponse,
  PatrolTemplateResult,
  PublishedPatrolRoute,
  PublishedWorkflowSummaryResponse,
  WorkflowDetailResponse,
  WorkflowJobCreateRequest,
  WorkflowJobCreateResult,
} from '../types';

export function patrolRouteCatalogError(error: unknown): string {
  const status = (error as { status?: number } | null)?.status;
  if (status === 404) return 'Phiên bản máy chủ hiện tại chưa hỗ trợ tải tuyến tuần tra đã lưu tại đây.';
  if (status === 403) return 'Tài khoản chưa được máy chủ cấp quyền xem các tuyến tuần tra đã lưu.';
  return 'Chưa tải được danh sách tuyến tuần tra đã lưu. Vui lòng thử lại.';
}

export const patrolApi = {
  async getPublishedPatrolRoutes(isAdmin = false): Promise<PublishedPatrolRoute[]> {
    const endpoint = isAdmin
      ? ENDPOINTS.WORKFLOWS.ADMIN_PATROL_ROUTES
      : ENDPOINTS.WORKFLOWS.PUBLISHED_PATROL_ROUTES;
    const fetchPage = (page: number) => apiClient.get<PageResponse<PublishedPatrolRoute>>(
      `${endpoint}?page=${page}&size=100`
    );
    const first = await fetchPage(0);
    const routes = [...(first.content || [])];
    for (let page = 1; page < first.totalPages; page += 1) {
      routes.push(...((await fetchPage(page)).content || []));
    }
    return routes;
  },

  /**
   * 1. Lấy toàn bộ quy trình tuần tra đã xuất bản (mở cho cả ADMIN và STAFF)
   * Endpoint: GET /api/v1/workflows/published?serviceType=PATROL
   */
  async getPublishedPatrolWorkflows(): Promise<PublishedWorkflowSummaryResponse[]> {
    const fetchPage = (page: number) =>
      apiClient.get<PageResponse<PublishedWorkflowSummaryResponse>>(
        `${ENDPOINTS.WORKFLOWS.LIST}?serviceType=PATROL&page=${page}&size=100`
      );
    const first = await fetchPage(0);
    const items = [...(first.content || [])];
    for (let page = 1; page < first.totalPages; page += 1) {
      const next = await fetchPage(page);
      items.push(...(next.content || []));
    }
    return items;
  },

  /**
   * 2. Chi tiết quy trình tuần tra đã xuất bản (gồm inputSchemaJson, inputUiJson.patrol_template)
   * Endpoint: GET /api/v1/workflows/published/{id}
   */
  async getPublishedWorkflowDetail(workflowId: string): Promise<WorkflowDetailResponse> {
    return apiClient.get<WorkflowDetailResponse>(ENDPOINTS.WORKFLOWS.DETAIL(workflowId));
  },

  /**
   * 3. Danh sách mẫu tuần tra 3..11 điểm (Admin endpoint)
   * Endpoint: GET /api/v1/admin/patrol-workflows/templates
   */
  async listAdminPatrolTemplates(): Promise<PatrolTemplateResult[]> {
    return apiClient.get<PatrolTemplateResult[]>(ENDPOINTS.WORKFLOWS.ADMIN_PATROL_TEMPLATES);
  },

  /**
   * 4. Chuẩn bị hoặc tái sử dụng mẫu tuần tra bất biến 3..11 điểm (Admin endpoint)
   * Endpoint: POST /api/v1/admin/patrol-workflows/templates
   */
  async prepareAdminPatrolTemplate(checkpointCount: number): Promise<PatrolTemplateResult> {
    return apiClient.post<PatrolTemplateResult>(ENDPOINTS.WORKFLOWS.ADMIN_PATROL_TEMPLATES, {
      checkpointCount,
    });
  },

  /**
   * 5. Chạy ngay hoặc đưa vào hàng đợi (QUEUED) một lượt tuần tra
   * Endpoint: POST /api/v1/workflows/{workflowId}/jobs (yêu cầu header Idempotency-Key)
   */
  async createWorkflowJob(
    workflowId: string,
    payload: WorkflowJobCreateRequest,
    idempotencyKey: string
  ): Promise<WorkflowJobCreateResult> {
    return apiClient.post<WorkflowJobCreateResult>(
      ENDPOINTS.WORKFLOWS.CREATE_JOB(workflowId),
      payload,
      { 'Idempotency-Key': idempotencyKey }
    );
  },

  /**
   * 6. Tra lại Job tuần tra sau timeout mạng để tránh tạo trùng
   * Endpoint: GET /api/v1/workflows/{workflowId}/jobs/by-idempotency-key?key=...
   */
  async findWorkflowJobByIdempotencyKey(
    workflowId: string,
    idempotencyKey: string
  ): Promise<WorkflowJobCreateResult | null> {
    const key = idempotencyKey.trim();
    if (!key) return null;
    try {
      const res = await apiClient.get<WorkflowJobCreateResult | null>(
        `${ENDPOINTS.WORKFLOWS.JOB_BY_IDEMPOTENCY_KEY(workflowId)}?key=${encodeURIComponent(key)}`
      );
      return res && res.jobId ? res : null;
    } catch (err: any) {
      if (err?.status === 404) {
        return null;
      }
      throw err;
    }
  },

  /**
   * 7. Lấy chi tiết đầy đủ Job tuần tra (giữ nguyên đối tượng patrol: PatrolJobState)
   * Endpoint: GET /api/v1/jobs/{jobId}
   */
  async getPatrolJobDetail(jobId: string, includeDeleted = false): Promise<JobDetailResponse> {
    const raw = await (async () => {
      if (!includeDeleted) {
        return apiClient.get<JobDetailResponse | JobResponse>(ENDPOINTS.JOBS.DETAIL(jobId));
      }
      try {
        return await apiClient.get<JobDetailResponse | JobResponse>(
          `${ENDPOINTS.JOBS.DETAIL(jobId)}?includeDeleted=true`
        );
      } catch (err: any) {
        if (err?.status === 403) {
          return apiClient.get<JobDetailResponse | JobResponse>(ENDPOINTS.JOBS.DETAIL(jobId));
        }
        throw err;
      }
    })();

    if ('job' in raw && raw.job) {
      return {
        job: raw.job,
        tasks: raw.tasks || [],
        steps: raw.steps?.length
          ? raw.steps
          : raw.tasks?.flatMap((t) => t.steps || []) || [],
        patrol: raw.patrol ?? null,
      };
    }

    const fallbackJob = raw as JobResponse;
    return {
      job: fallbackJob,
      tasks: fallbackJob.tasks || [],
      steps: fallbackJob.steps?.length
        ? fallbackJob.steps
        : fallbackJob.tasks?.flatMap((t) => t.steps || []) || [],
      patrol: null,
    };
  },

  /**
   * 8. Tạm dừng lượt tuần tra (giữ nguyên tiến độ vòng & checkpoint)
   * Endpoint: POST /api/v1/jobs/{jobId}/suspend
   */
  async suspendPatrolJob(jobId: string, reason: string): Promise<JobDetailResponse> {
    const payload: CancelJobRequest = {
      reason: reason.trim() || 'Tạm dừng tuần tra từ ứng dụng di động',
    };
    return apiClient.post<JobDetailResponse>(ENDPOINTS.JOBS.SUSPEND(jobId), payload);
  },

  /**
   * 9. Tiếp tục lượt tuần tra đã tạm dừng thủ công
   * Endpoint: POST /api/v1/jobs/{jobId}/resume
   */
  async resumePatrolJob(jobId: string, reason: string): Promise<JobDetailResponse> {
    const payload: CancelJobRequest = {
      reason: reason.trim() || 'Tiếp tục tuần tra từ ứng dụng di động',
    };
    return apiClient.post<JobDetailResponse>(ENDPOINTS.JOBS.RESUME(jobId), payload);
  },

  /**
   * 10. Kết thúc hẳn lượt tuần tra
   * Endpoint: POST /api/v1/jobs/{jobId}/cancel
   */
  async cancelPatrolJob(jobId: string, reason: string): Promise<JobResponse> {
    const payload: CancelJobRequest = {
      reason: reason.trim() || 'Kết thúc lượt tuần tra từ ứng dụng di động',
    };
    return apiClient.post<JobResponse>(ENDPOINTS.JOBS.CANCEL(jobId), payload);
  },
};
