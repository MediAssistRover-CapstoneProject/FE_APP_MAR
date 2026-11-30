import { apiClient } from '../client';
import { ENDPOINTS } from '../endpoints';
import {
  ScheduleCreateRequest,
  ScheduleResponse,
  ScheduleQueryParams,
  PageResponse,
} from '../types';

/**
 * Schedule API Module (Staff Operations)
 * Quản lý & theo dõi lịch trình hoạt động định kỳ của robot (Khử khuẩn, tuần tra, vận chuyển định kỳ)
 * Khớp 100% với Swagger Backend MediAssistRover
 */

export const scheduleApi = {
  /**
   * 1. Lấy danh sách lịch trình hoạt động robot (phân trang, lọc theo status)
   */
  async getSchedules(params: ScheduleQueryParams = {}): Promise<PageResponse<ScheduleResponse>> {
    const { status, includeDeleted, page = 0, size = 10 } = params;
    const queryParts: string[] = [`page=${page}`, `size=${size}`];
    if (status) queryParts.push(`status=${encodeURIComponent(status)}`);
    if (includeDeleted) queryParts.push('includeDeleted=true');

    const query = queryParts.join('&');
    return apiClient.get<PageResponse<ScheduleResponse>>(`${ENDPOINTS.SCHEDULES.LIST}?${query}`);
  },

  async getAllSchedules(
    status?: ScheduleQueryParams['status'],
    includeDeleted = false
  ): Promise<ScheduleResponse[]> {
    const fetchWithFlag = async (withDeleted: boolean) => {
      const first = await this.getSchedules({
        status,
        includeDeleted: withDeleted,
        page: 0,
        size: 100,
      });
      const schedules = [...(first.content || [])];
      for (let page = 1; page < first.totalPages; page += 1) {
        const next = await this.getSchedules({
          status,
          includeDeleted: withDeleted,
          page,
          size: 100,
        });
        schedules.push(...(next.content || []));
      }
      return schedules;
    };

    if (!includeDeleted) {
      return fetchWithFlag(false);
    }
    try {
      return await fetchWithFlag(true);
    } catch (err: any) {
      if (err?.status === 403) {
        return fetchWithFlag(false);
      }
      throw err;
    }
  },

  /**
   * 2. Lấy chi tiết lịch trình theo ID
   */
  async getScheduleDetail(id: string, includeDeleted = false): Promise<ScheduleResponse> {
    const path = includeDeleted
      ? `${ENDPOINTS.SCHEDULES.DETAIL(id)}?includeDeleted=true`
      : ENDPOINTS.SCHEDULES.DETAIL(id);
    try {
      return await apiClient.get<ScheduleResponse>(path);
    } catch (err: any) {
      if (includeDeleted && err?.status === 403) {
        return apiClient.get<ScheduleResponse>(ENDPOINTS.SCHEDULES.DETAIL(id));
      }
      throw err;
    }
  },

  /**
   * 3. Tạo lịch trình mới (mặc định tạo ở trạng thái PAUSED, cần gọi activateSchedule để chạy)
   */
  async createSchedule(payload: ScheduleCreateRequest): Promise<ScheduleResponse> {
    return apiClient.post<ScheduleResponse>(ENDPOINTS.SCHEDULES.LIST, payload);
  },

  /**
   * 4. Tra cứu lịch theo scheduleCode (phục hồi an toàn sau lỗi mạng/timeout tránh tạo trùng)
   */
  async findScheduleByCode(
    scheduleCode: string,
    includeDeleted = true
  ): Promise<ScheduleResponse | null> {
    const normalized = scheduleCode.trim().toLowerCase();
    if (!normalized) return null;
    const all = await this.getAllSchedules(undefined, includeDeleted);
    return (
      all.find((item) => String(item.scheduleCode || '').trim().toLowerCase() === normalized) ||
      null
    );
  },

  /**
   * 5. Kích hoạt lịch trình hoạt động
   */
  async activateSchedule(id: string): Promise<ScheduleResponse> {
    return apiClient.post<ScheduleResponse>(ENDPOINTS.SCHEDULES.ACTIVATE(id));
  },

  /**
   * 6. Tạm dừng lịch trình hoạt động (dừng các lượt tương lai)
   */
  async pauseSchedule(id: string): Promise<ScheduleResponse> {
    return apiClient.post<ScheduleResponse>(ENDPOINTS.SCHEDULES.PAUSE(id));
  },

  /**
   * 7. Hủy bỏ / Cho nghỉ hưu lịch trình (yêu cầu LifecycleActionRequest { reason >= 5 ký tự })
   */
  async retireSchedule(
    id: string,
    reason = 'Kết thúc lịch tuần tra từ ứng dụng di động'
  ): Promise<ScheduleResponse> {
    const trimmed = reason.trim();
    const safeReason =
      trimmed.length >= 5 ? trimmed : 'Kết thúc lịch tuần tra từ ứng dụng di động';
    return apiClient.post<ScheduleResponse>(ENDPOINTS.SCHEDULES.RETIRE(id), {
      reason: safeReason,
    });
  },
};
