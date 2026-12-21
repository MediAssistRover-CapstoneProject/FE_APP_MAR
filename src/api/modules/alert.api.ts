import { apiClient } from '../client';
import { ENDPOINTS } from '../endpoints';
import { AlertResponse, AlertQueryParams, PageResponse } from '../types';
import { mergeRestrictedIntrusionLists } from '../../screens/main/restrictedIntrusionHelper';

/**
 * Staff Alerts API Module
 * Quản lý vòng đời cảnh báo & thông báo sự cố SOS trên Robot (Scoped Staff alert lifecycle)
 * Khớp 100% với Swagger Backend MediAssistRover
 */

export const RESTRICTED_INTRUSION_TYPE = 'PATROL_RESTRICTED_INTRUSION';

export function isRestrictedIntrusion(alert: Pick<AlertResponse, 'notificationType'>): boolean {
  return alert.notificationType?.trim().toUpperCase() === RESTRICTED_INTRUSION_TYPE;
}

export const alertApi = {
  /**
   * 1. Lấy danh sách cảnh báo (phân trang, lọc theo status, severity, type, thời gian)
   */
  async getAlerts(params: AlertQueryParams = {}): Promise<PageResponse<AlertResponse>> {
    const { status, severity, type, from, to, page = 0, size = 10 } = params;
    const queryParts: string[] = [`page=${page}`, `size=${size}`];
    if (status) queryParts.push(`status=${status}`);
    if (severity) queryParts.push(`severity=${severity}`);
    if (type) queryParts.push(`type=${encodeURIComponent(type)}`);
    if (from) queryParts.push(`from=${encodeURIComponent(from)}`);
    if (to) queryParts.push(`to=${encodeURIComponent(to)}`);

    const query = queryParts.join('&');
    return apiClient.get<PageResponse<AlertResponse>>(`${ENDPOINTS.ALERTS.LIST}?${query}`);
  },

  /**
   * 1b. Lấy thông báo giao hàng mới (DELIVERY_CREATED) qua /api/v1/alerts?type=DELIVERY_CREATED.
   * Ghi chú: Swagger có SSE GET /api/v1/staff/notifications/events (chỉ ROLE_STAFF, text/event-stream),
   * nhưng React Native không có EventSource chuẩn trên Hermes; dùng /api/v1/alerts kết hợp
   * kiểm tra chặt recipients + expectedReceiverAccountId an toàn và ổn định đa nền tảng.
   */
  async getDeliveryCreatedAlerts(size = 30): Promise<AlertResponse[]> {
    const page = await this.getAlerts({
      type: 'DELIVERY_CREATED',
      page: 0,
      size,
    });
    return page?.content || [];
  },

  async getAllAlerts(
    params: Omit<AlertQueryParams, 'page' | 'size'> = {},
    isCurrent: () => boolean = () => true
  ): Promise<AlertResponse[]> {
    const first = await this.getAlerts({ ...params, page: 0, size: 100 });
    const alerts = [...(first.content || [])];
    for (let page = 1; page < first.totalPages; page += 1) {
      if (!isCurrent()) return [];
      const next = await this.getAlerts({ ...params, page, size: 100 });
      alerts.push(...(next.content || []));
    }
    return alerts;
  },

  async getRestrictedIntrusions(isCurrent?: () => boolean): Promise<AlertResponse[]> {
    const [open, acknowledged] = await Promise.all(
      (['OPEN', 'ACKNOWLEDGED'] as const).map(status =>
        this.getAllAlerts({ type: RESTRICTED_INTRUSION_TYPE, status }, isCurrent)
      )
    );
    // A review may be acknowledged between the two queries.
    const byId = new Map<string, AlertResponse>();
    for (const alert of [...open, ...acknowledged]) {
      if (isRestrictedIntrusion(alert) && (alert.status === 'OPEN' || alert.status === 'ACKNOWLEDGED')) {
        byId.set(alert.alertId, alert);
      }
    }
    return [...byId.values()].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  },

  async getRestrictedIntrusionFeed(
    historySize = 50,
    isCurrent: () => boolean = () => true
  ): Promise<AlertResponse[]> {
    const [active, recentPage] = await Promise.all([
      this.getRestrictedIntrusions(isCurrent),
      this.getAlerts({
        type: RESTRICTED_INTRUSION_TYPE,
        page: 0,
        size: historySize,
      }),
    ]);
    if (!isCurrent()) return [];
    return mergeRestrictedIntrusionLists(active, recentPage?.content || []);
  },

  async markFalseAlarm(id: string, reason: string): Promise<AlertResponse> {
    return apiClient.post<AlertResponse>(ENDPOINTS.ALERTS.FALSE_ALARM(id), { reason: reason.trim() });
  },

  /**
   * 2. Lấy thông tin chi tiết cảnh báo theo Alert ID
   */
  async getAlertDetail(id: string): Promise<AlertResponse> {
    return apiClient.get<AlertResponse>(ENDPOINTS.ALERTS.DETAIL(id));
  },

  /**
   * 3. Xác nhận tiếp nhận cảnh báo SOS từ robot / bệnh nhân (Acknowledge)
   */
  async acknowledgeAlert(id: string): Promise<AlertResponse> {
    return apiClient.post<AlertResponse>(ENDPOINTS.ALERTS.ACKNOWLEDGE(id));
  },

  /**
   * 4. Đánh dấu đã giải quyết cảnh báo (Resolve)
   */
  async resolveAlert(id: string): Promise<AlertResponse> {
    return apiClient.post<AlertResponse>(ENDPOINTS.ALERTS.RESOLVE(id));
  },

  /**
   * 5. Đóng cảnh báo hoàn tất (Close)
   */
  async closeAlert(id: string): Promise<AlertResponse> {
    return apiClient.post<AlertResponse>(ENDPOINTS.ALERTS.CLOSE(id));
  },
};
