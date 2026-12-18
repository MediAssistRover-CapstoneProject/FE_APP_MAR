import { apiClient } from '../client';
import { ENDPOINTS } from '../endpoints';
import {
  IncidentResponse,
  ResolutionPayload,
  PageResponse,
  SosResponseRouteResponse,
} from '../types';

/**
 * Staff Incidents API Module
 * Quản lý vòng đời sự cố khẩn cấp (Phát hiện người té ngã, SOS, xâm nhập vùng cấm)
 * Khớp 100% với Swagger Backend MediAssistRover
 */

export interface IncidentQueryParams {
  status?: 'OPEN' | 'ACKNOWLEDGED' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED' | 'FALSE_ALARM';
  severity?: 'WARNING' | 'CRITICAL';
  type?: string;
  page?: number;
  size?: number;
}

export const incidentApi = {
  // 1. Lấy danh sách sự cố khẩn cấp (té ngã, SOS)
  async getIncidents(params: IncidentQueryParams = {}): Promise<PageResponse<IncidentResponse>> {
    const { status, severity, type, page = 0, size = 10 } = params;
    const queryParts: string[] = [`page=${page}`, `size=${size}`];
    if (status) queryParts.push(`status=${status}`);
    if (severity) queryParts.push(`severity=${severity}`);
    if (type) queryParts.push(`type=${encodeURIComponent(type)}`);

    const query = queryParts.join('&');
    return apiClient.get<PageResponse<IncidentResponse>>(
      `${ENDPOINTS.INCIDENTS.LIST}?${query}`
    );
  },

  async getAllIncidents(params: Omit<IncidentQueryParams, 'page' | 'size'> = {}): Promise<IncidentResponse[]> {
    const first = await this.getIncidents({ ...params, page: 0, size: 100 });
    const incidents = [...(first.content || [])];
    for (let page = 1; page < first.totalPages; page += 1) {
      const next = await this.getIncidents({ ...params, page, size: 100 });
      incidents.push(...(next.content || []));
    }
    return incidents;
  },

  // 1b. Danh sách sự cố nghi té ngã đang mở (AI_SUSPECTED_FALL + OPEN)
  async getOpenSuspectedFallIncidents(size = 20): Promise<PageResponse<IncidentResponse>> {
    return this.getIncidents({
      type: 'AI_SUSPECTED_FALL',
      status: 'OPEN',
      page: 0,
      size,
    });
  },

  // 2. Chi tiết sự cố theo ID
  async getIncidentDetail(id: string): Promise<IncidentResponse> {
    return apiClient.get<IncidentResponse>(ENDPOINTS.INCIDENTS.DETAIL(id));
  },

  // 3. Tiếp nhận cảnh báo tai nạn / người té ngã (Staff Acknowledge)
  async acknowledgeIncident(id: string): Promise<IncidentResponse> {
    return apiClient.post<IncidentResponse>(ENDPOINTS.INCIDENTS.ACKNOWLEDGE(id));
  },

  // 4. Bắt đầu xử lý / Cử đội cấp cứu & điều phối robot đến hiện trường (Start)
  async startIncident(id: string): Promise<IncidentResponse> {
    return apiClient.post<IncidentResponse>(ENDPOINTS.INCIDENTS.START(id));
  },

  // 4b. Xác nhận SOS thật / té ngã khi đang xem camera (Confirm -> IN_PROGRESS)
  async confirmIncident(id: string): Promise<IncidentResponse> {
    return apiClient.post<IncidentResponse>(ENDPOINTS.INCIDENTS.CONFIRM(id));
  },

  // 4b2. Xem trước vị trí đã lưu của sự cố nghi té ngã (RGB-D patient / robot viewpoint)
  async getIncidentLocation(id: string): Promise<SosResponseRouteResponse> {
    return apiClient.get<SosResponseRouteResponse>(ENDPOINTS.INCIDENTS.LOCATION(id));
  },

  // 4c. Lấy tuyến đi bộ từ phòng trực SOS đến vị trí sự cố (A* trên lưới BE, đơn vị cm)
  async getSosResponseRoute(id: string): Promise<SosResponseRouteResponse> {
    return apiClient.get<SosResponseRouteResponse>(ENDPOINTS.INCIDENTS.RESPONSE_ROUTE(id));
  },

  // 4d. Lấy lại tuyến đi bộ đã lưu trên BE (kể cả sau khi kết thúc nếu đã từng ghi nhận)
  async getSavedSosResponseRoute(id: string): Promise<SosResponseRouteResponse> {
    return apiClient.get<SosResponseRouteResponse>(ENDPOINTS.INCIDENTS.RESPONSE_ROUTE_SAVED(id));
  },

  // 4e. URL ảnh JPEG bằng chứng té ngã (BE giới hạn quyền ROLE_ADMIN)
  getIncidentSnapshotUrl(id: string): string {
    return `${apiClient.getBaseUrl()}${ENDPOINTS.INCIDENTS.SNAPSHOT(id)}`;
  },

  // 5. Giải quyết xong sự cố tai nạn (Resolve)
  async resolveIncident(
    id: string,
    resolutionNote: string,
    evidence?: any
  ): Promise<IncidentResponse> {
    const payload: ResolutionPayload = { resolutionNote, evidence };
    return apiClient.post<IncidentResponse>(ENDPOINTS.INCIDENTS.RESOLVE(id), payload);
  },

  // 6. Đánh dấu báo động giả (False Alarm)
  async markFalseAlarm(
    id: string,
    resolutionNote = 'Báo động giả, hiện trường an toàn'
  ): Promise<IncidentResponse> {
    const payload: ResolutionPayload = { resolutionNote };
    return apiClient.post<IncidentResponse>(ENDPOINTS.INCIDENTS.FALSE_ALARM(id), payload);
  },

  // 7. Đóng sự cố hoàn tất (Close)
  async closeIncident(id: string): Promise<IncidentResponse> {
    return apiClient.post<IncidentResponse>(ENDPOINTS.INCIDENTS.CLOSE(id));
  },
};
