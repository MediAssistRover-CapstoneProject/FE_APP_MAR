/**
 * Danh sách toàn bộ Endpoint của hệ thống MediAssistRover Backend (Railway)
 * Quản lý tập trung, khớp 100% với Swagger Backend API
 */

export const ENDPOINTS = {
  // 1. Xác thực & Tài khoản
  AUTH: {
    LOGIN: '/auth/login',
    CHANGE_PASSWORD: '/auth/change-password',
    REFRESH: '/auth/refresh',
    LOGOUT: '/auth/logout',
    ME: '/auth/me',
  },

  // 2. Thông tin nhân viên & Ca trực (Staff Profile & Shifts)
  STAFF: {
    ME: '/staff/me',
    AVATAR: '/staff/me/avatar',
    FACE_STATUS: (accountId: string) => `/staff/${accountId}/face-status`,
    ADMIN_FACE_REVIEW: (accountId: string) => `/admin/staff/${accountId}/face-review`,
    SHIFTS: '/staff/shifts',
    SHIFT_DETAIL: (shiftId: string) => `/staff/shifts/${shiftId}`,
    SHIFT_CHECK_IN: (shiftId: string) => `/staff/shifts/${shiftId}/check-in`,
    SHIFT_CHECK_OUT: (shiftId: string) => `/staff/shifts/${shiftId}/check-out`,
    ON_DUTY: '/staff/on-duty',
    NOTIFICATION_EVENTS: '/staff/notifications/events',
  },

  // 3. Robot, Định vị & Điều khiển (Staff Operations)
  ROBOTS: {
    LIST: '/robots',
    DETAIL: (id: string) => `/robots/${id}`,
    BATTERY: (id: string) => `/robots/${id}/battery`,
    BATTERY_POLICY: (id: string) => `/robots/${id}/battery-policy`,
    CHARGERS: (id: string) => `/robots/${id}/chargers`,
    RETURN_TO_CHARGER: (id: string) => `/robots/${id}/return-to-charger`,
    SNAPSHOT: (id: string) => `/robots/${id}/snapshot`,
    LOCATION_HISTORY: (id: string) => `/robots/${id}/location-history`,
    STREAM: (id: string) => `/robots/${id}/stream`,
    MAINTENANCE: (id: string) => `/robots/${id}/maintenance`,
    RECONCILE: (id: string) => `/robots/${id}/reconcile`,
  },

  // 4. Bản đồ, Tầng, Phòng, Zone, Endpoint & Thông tin bệnh viện (Staff Operations)
  FACILITY: {
    FLOORS: '/floors',
    FLOOR_DETAIL: (id: string) => `/floors/${id}`,
    ROOMS: '/rooms',
    ROOM_DETAIL: (id: string) => `/rooms/${id}`,
    ZONES: '/zones',
    ZONE_DETAIL: (id: string) => `/zones/${id}`,
    MAPS: '/maps',
    MAP_DETAIL: (id: string) => `/maps/${id}`,
    MAP_IMAGE_METADATA: (id: string) => `/maps/${id}/image-metadata`,
    MAP_PRESENTATION_PUBLISHED: (id: string) => `/maps/${id}/presentation/published`,
    ENDPOINTS: '/endpoints',
    ENDPOINT_DETAIL: (id: string) => `/endpoints/${id}`,
    ENDPOINT_GROUPS: '/endpoint-groups',
    ENDPOINT_GROUP_DETAIL: (id: string) => `/endpoint-groups/${id}`,
    ROOM_PAIR_GROUP: '/endpoint-groups/room-pair',
    ENDPOINT_GROUP_MEMBERS: '/endpoint-group-members',
    HOSPITAL_INFO: '/hospital-information',
    HOSPITAL_INFO_DETAIL: (id: string) => `/hospital-information/${id}`,
    HOSPITAL_ARTICLES: (hospitalId: string) => `/hospital-information/${hospitalId}/articles`,
    HOSPITAL_ARTICLE_DETAIL: (hospitalId: string, articleId: string) => `/hospital-information/${hospitalId}/articles/${articleId}`,
  },

  // 5. Nhiệm vụ & Giao hàng (Jobs & Delivery)
  JOBS: {
    LIST: '/jobs',
    DETAIL: (id: string) => `/jobs/${id}`,
    STREAM: (id: string) => `/jobs/${id}/stream`,
    EVENTS: (id: string) => `/jobs/${id}/events`,
    CLOSE: (id: string) => `/jobs/${encodeURIComponent(id)}/close`,
    SUSPEND: (id: string) => `/jobs/${id}/suspend`,
    RESUME: (id: string) => `/jobs/${id}/resume`,
    ASSIGN_ROBOT: (id: string) => `/jobs/${id}/assign-robot`,
    ASSIGN_STAFF: (id: string) => `/jobs/${id}/assign-staff`,
    RECOVERY: (jobId: string) => `/jobs/${jobId}/operations/recovery`,
  },

  SERVICE_REQUESTS: {
    LIST: '/service-requests',
    DETAIL: (id: string) => `/service-requests/${id}`,
    SUBMIT: (id: string) => `/service-requests/${id}/submit`,
    CANCEL: (id: string) => `/service-requests/${id}/cancel`,
  },

  DELIVERY: {
    REQUESTS: '/delivery-requests',
    REQUEST_DETAIL: (id: string) => `/delivery-requests/${id}`,
    OPERATIONAL_REQUESTS: '/operational-requests',
    NAVIGATION_REQUESTS: '/navigation-requests',
    ESCORT_REQUESTS: '/escort-requests',
    QR_CHALLENGE: (jobId: string) => `/jobs/${jobId}/qr-challenges`,
    QR_VERIFY: (jobId: string) => `/jobs/${jobId}/qr-verifications`,
    AUTH_VERIFY: (jobId: string) => `/jobs/${jobId}/auth-verifications`,
    SOS_HANDOVER: (jobId: string) => `/jobs/${encodeURIComponent(jobId)}/delivery-sos-handover`,
    SOS_CONFIRM_OPEN: (jobId: string) => `/jobs/${encodeURIComponent(jobId)}/delivery-sos-handover/confirm-open`,
    RECEIVER_DECLINE: (jobId: string) => `/jobs/${encodeURIComponent(jobId)}/receiver-decline`,
  },

  // 6. Cảnh báo (Alerts - Staff alert lifecycle)
  ALERTS: {
    LIST: '/alerts',
    DETAIL: (id: string) => `/alerts/${id}`,
    ACKNOWLEDGE: (id: string) => `/alerts/${id}/acknowledge`,
    RESOLVE: (id: string) => `/alerts/${id}/resolve`,
    FALSE_ALARM: (id: string) => `/alerts/${id}/false-alarm`,
    CLOSE: (id: string) => `/alerts/${id}/close`,
  },

  // 7. Sự cố khẩn cấp (Emergency Incidents)
  INCIDENTS: {
    LIST: '/emergency-incidents',
    DETAIL: (id: string) => `/emergency-incidents/${id}`,
    ACKNOWLEDGE: (id: string) => `/emergency-incidents/${id}/acknowledge`,
    START: (id: string) => `/emergency-incidents/${id}/start`,
    CONFIRM: (id: string) => `/emergency-incidents/${id}/confirm`,
    LOCATION: (id: string) => `/emergency-incidents/${id}/location`,
    RESOLVE: (id: string) => `/emergency-incidents/${id}/resolve`,
    FALSE_ALARM: (id: string) => `/emergency-incidents/${id}/false-alarm`,
    CLOSE: (id: string) => `/emergency-incidents/${id}/close`,
    RESPONSE_ROUTE: (id: string) => `/emergency-incidents/${id}/response-route`,
    RESPONSE_ROUTE_SAVED: (id: string) => `/emergency-incidents/${encodeURIComponent(id)}/response-route/saved`,
    SNAPSHOT: (id: string) => `/emergency-incidents/${encodeURIComponent(id)}/snapshot`,
  },

  // 8. Workflows
  WORKFLOWS: {
    LIST: '/workflows/published',
    DETAIL: (id: string) => `/workflows/published/${id}`,
    STEP_TYPES: '/workflows/step-types',
    CREATE_JOB: (workflowId: string) => `/workflows/${workflowId}/jobs`,
    JOB_BY_IDEMPOTENCY_KEY: (workflowId: string) => `/workflows/${workflowId}/jobs/by-idempotency-key`,
    ADMIN_PATROL_TEMPLATES: '/admin/patrol-workflows/templates',
    PUBLISHED_PATROL_ROUTES: '/patrol-routes/published',
    ADMIN_PATROL_ROUTES: '/admin/patrol-routes',
  },

  // 9. Lịch trình định kỳ Robot (Schedules)
  SCHEDULES: {
    LIST: '/schedules',
    DETAIL: (id: string) => `/schedules/${id}`,
    ACTIVATE: (id: string) => `/schedules/${id}/activate`,
    PAUSE: (id: string) => `/schedules/${id}/pause`,
    RETIRE: (id: string) => `/schedules/${id}/retire`,
  },
};
