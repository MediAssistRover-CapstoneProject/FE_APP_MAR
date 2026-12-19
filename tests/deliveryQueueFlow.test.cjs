const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.resolve(__dirname, '..', relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  const customRequire = (spec) => {
    if (spec in mocks) return mocks[spec];
    return require(spec);
  };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, customRequire);
  return mod.exports;
}

const readFile = (rel) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');

const queueHelper = loadTsModule('src/screens/main/deliveryQueueHelper.ts');
const pollingPolicy = loadTsModule('src/api/pollingPolicy.ts');

test('1. computeQueuePositions sắp xếp đúng ưu tiên BE (priority DESC -> queuedAt ASC -> jobId ASC) và bỏ đơn đang hủy', () => {
  const jobs = [
    { jobId: 'j-low', status: 'QUEUED', priority: 20, queuedAt: '2026-11-24T10:00:00Z' },
    { jobId: 'j-normal-2', status: 'QUEUED', priority: 50, queuedAt: '2026-11-24T10:05:00Z' },
    { jobId: 'j-normal-1', status: 'QUEUED', priority: 50, queuedAt: '2026-11-24T10:02:00Z' },
    { jobId: 'j-high', status: 'QUEUED', priority: 80, queuedAt: '2026-11-24T10:10:00Z' },
    { jobId: 'j-cancelling', status: 'QUEUED', priority: 90, queuedAt: '2026-11-24T10:01:00Z', cancelRequestedAt: '2026-11-24T10:11:00Z' },
    { jobId: 'j-running', status: 'RUNNING', priority: 50, queuedAt: '2026-11-24T09:50:00Z' },
  ];

  const positions = queueHelper.computeQueuePositions(jobs);
  assert.deepEqual(positions, {
    'j-high': 1,
    'j-normal-1': 2,
    'j-normal-2': 3,
    'j-low': 4,
  });
  assert.equal(positions['j-cancelling'], undefined);
  assert.equal(positions['j-running'], undefined);
});

test('2. organizeMissionTrackingFeed tách Đang vận hành & Hàng đợi, ghép unlinked QUEUED ServiceRequest và tổng hợp KPI', () => {
  const jobs = [
    { jobId: 'j-done', serviceRequestId: 'r-done', status: 'SUCCEEDED', priority: 50, endedAt: '2026-11-24T09:00:00Z' },
    { jobId: 'j-q2', serviceRequestId: 'r-q2', status: 'QUEUED', priority: 50, queuedAt: '2026-11-24T10:05:00Z' },
    { jobId: 'j-run', serviceRequestId: 'r-run', status: 'RUNNING', priority: 80, startedAt: '2026-11-24T10:01:00Z' },
    { jobId: 'j-run', serviceRequestId: 'r-run', status: 'RUNNING', priority: 80, startedAt: '2026-11-24T10:01:00Z' }, // duplicate check
  ];

  const senderDeliveries = [
    { request: { serviceRequestId: 'r-q2', status: 'QUEUED' }, items: [{ itemName: 'Thuốc 2' }] }, // đã có job
    { request: { serviceRequestId: 'r-unlinked-q', status: 'QUEUED' }, items: [{ itemName: 'Mẫu 3 (chưa sinh job)' }] }, // chưa có job
    { request: { serviceRequestId: 'r-draft', status: 'DRAFT' }, items: [{ itemName: 'Nháp' }] }, // không tính vào active queue
    { request: { serviceRequestId: 'r-cancelled', status: 'QUEUED', cancelledAt: '2026-11-24T10:08:00Z' } }, // đã hủy
  ];

  const feed = queueHelper.organizeMissionTrackingFeed(jobs, senderDeliveries);
  assert.deepEqual(feed.activeJobs.map((j) => j.jobId), ['j-run', 'j-q2']);
  assert.deepEqual(feed.historyJobs.map((j) => j.jobId), ['j-done']);
  assert.equal(feed.unlinkedQueuedRequests.length, 1);
  assert.equal(feed.unlinkedQueuedRequests[0].request.serviceRequestId, 'r-unlinked-q');
  assert.deepEqual(feed.queuePositions, { 'j-q2': 1 });
  assert.deepEqual(feed.summary, {
    runningCount: 1,
    queuedCount: 2, // 1 QUEUED job + 1 unlinked QUEUED ServiceRequest
    completedCount: 1,
    attentionCount: 0,
    hasActiveOrQueued: true,
  });
});

test('3. formatJobStatusVi & formatServiceRequestStatusVi Việt hóa đầy đủ enum server', () => {
  assert.equal(queueHelper.formatJobStatusVi('QUEUED', { queuePosition: 2 }).label, 'Hàng đợi #2');
  assert.equal(queueHelper.formatJobStatusVi('RUNNING', { cancelRequestedAt: 'now' }).label, 'Đang hủy...');
  assert.equal(queueHelper.formatJobStatusVi('ACCEPTED').label, 'Robot đã nhận');
  assert.equal(queueHelper.formatJobStatusVi('SUSPENDING').label, 'Đang tạm dừng');
  assert.equal(queueHelper.formatJobStatusVi('SUSPENDED').label, 'Tạm hoãn chờ');
  assert.equal(queueHelper.formatJobStatusVi('RECOVERY_REQUIRED').label, 'Cần kiểm tra');
  assert.equal(queueHelper.formatJobStatusVi('SUCCEEDED').label, 'Hoàn tất');
  assert.equal(queueHelper.formatJobStatusVi('FAILED').label, 'Thất bại');
  assert.equal(
    queueHelper.formatJobStatusVi('FAILED', { handoverStatus: 'RECOVERED_AT_SOS' }).label,
    'Đã thu hồi tại SOS'
  );

  assert.equal(queueHelper.formatServiceRequestStatusVi('SUBMITTED').label, 'Đã gửi');
  assert.equal(queueHelper.formatServiceRequestStatusVi('QUEUED').label, 'Trong hàng đợi');
  assert.equal(queueHelper.formatServiceRequestStatusVi('IN_PROGRESS').label, 'Đang thực hiện');
  assert.equal(queueHelper.formatServiceRequestStatusVi('COMPLETED').label, 'Hoàn tất');
});

test('4. resolveDeliveryRequestId & resolveMapJobEndpoints xử lý delivery_endpoint_id và serviceRequestId/requestId', () => {
  assert.equal(
    queueHelper.resolveDeliveryRequestId({ request: { serviceRequestId: 'srv-1' } }),
    'srv-1'
  );
  assert.equal(
    queueHelper.resolveDeliveryRequestId({ request: { requestId: 'legacy-1' } }),
    'legacy-1'
  );

  const epList = [
    { endpointId: 'ep-a', endpointName: 'Quầy Dược' },
    { endpointId: 'ep-b', endpointName: 'Phòng Cấp Cứu' },
  ];

  const resolved = queueHelper.resolveMapJobEndpoints(
    {
      jobId: 'j1',
      status: 'QUEUED',
      inputJson: {
        pickup_endpoint_id: 'ep-a',
        delivery_endpoint_id: 'ep-b',
        items: [{ item_name: 'Huyết thanh' }],
      },
    },
    epList,
    null
  );

  assert.equal(resolved.originName, 'Quầy Dược');
  assert.equal(resolved.destinationName, 'Phòng Cấp Cứu');
  assert.equal(resolved.isDelivery, true);
  assert.equal(resolved.itemTitle, 'Huyết thanh');
});

test('5. Polling Policy: getMissionPollingPlan hỗ trợ SUSPENDING/SUSPENDED và getMissionTrackingListPollingPlan chuẩn', () => {
  assert.equal(
    pollingPolicy.getMissionPollingPlan({
      isFocused: true,
      appState: 'active',
      jobStatus: 'SUSPENDED',
      stepCode: 'MOVE_RECEIVER',
      isQrModalOpen: false,
      hasRecentQrVerified: false,
      hasPendingResponseButton: false,
    }).active,
    true
  );

  assert.deepEqual(
    pollingPolicy.getMissionTrackingListPollingPlan({
      isFocused: true,
      appState: 'active',
      isModalOpen: false,
      hasActiveOrQueuedItems: true,
    }),
    { active: true, intervalMs: 4000 }
  );

  assert.equal(
    pollingPolicy.getMissionTrackingListPollingPlan({
      isFocused: true,
      appState: 'active',
      isModalOpen: true,
      hasActiveOrQueuedItems: true,
    }).active,
    false
  );

  assert.equal(
    pollingPolicy.getMissionTrackingListPollingPlan({
      isFocused: true,
      appState: 'active',
      isModalOpen: false,
      hasActiveOrQueuedItems: false,
    }).active,
    false
  );
});

test('6. dispatchApi.cancelServiceRequest gửi body { reason } theo CancelRequest BE', async () => {
  const calls = [];
  const fakeApiClient = {
    post: async (url, body) => {
      calls.push({ url, body });
      return { serviceRequestId: 'sr-1', status: 'CANCELLED' };
    },
    get: async () => ({}),
  };

  const { dispatchApi } = loadTsModule('src/api/modules/dispatch.api.ts', {
    '../client': { apiClient: fakeApiClient },
    '../endpoints': {
      ENDPOINTS: {
        SERVICE_REQUESTS: {
          CANCEL: (id) => `/service-requests/${id}/cancel`,
          SUBMIT: (id) => `/service-requests/${id}/submit`,
        },
        JOBS: { LIST: '/jobs' },
      },
    },
    './delivery.api': { deliveryApi: {} },
  });

  await dispatchApi.cancelServiceRequest('sr-1', '  Khách đổi kế hoạch  ');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/service-requests/sr-1/cancel');
  assert.deepEqual(calls[0].body, { reason: 'Khách đổi kế hoạch' });
});

test('7. Static guards: MissionScreen & MapScreen kết nối đúng queue helper, reset form và sửa bug MapScreen', () => {
  const missionSrc = readFile('src/screens/main/MissionScreen.tsx');
  assert.match(missionSrc, /organizeMissionTrackingFeed/);
  assert.match(missionSrc, /groupDeliveryHistoryByMonthAndDay/);
  assert.match(missionSrc, /selectedHistoryMonth/);
  assert.match(missionSrc, /collapsedHistoryMonths/);
  assert.match(missionSrc, /collapsedHistoryDays/);
  assert.match(missionSrc, /getMissionTrackingListPollingPlan/);
  assert.match(missionSrc, /resetCreateFormAfterSubmit/);
  assert.match(missionSrc, /handleCancelQueuedRequest/);
  assert.match(missionSrc, /submissionBanner/);

  const mapSrc = readFile('src/screens/main/MapScreen.tsx');
  assert.match(mapSrc, /resolveMapJobEndpoints/);
  assert.match(mapSrc, /resolveDeliveryRequestId/);
  assert.match(mapSrc, /formatJobStatusVi/);
  assert.match(mapSrc, /formatServiceRequestStatusVi/);
  assert.match(mapSrc, /handleCancelServiceRequest/);
  assert.equal(mapSrc.includes('req.request?.requestId'), false);
});

test('8. groupDeliveryHistoryByMonthAndDay chia đúng theo Tháng -> Ngày -> từng đợt giao hàng theo giờ Việt Nam', () => {
  const nowMs = Date.UTC(2026, 11, 11, 6, 30, 0); // 13:30 ngày 11/12/2026 (UTC+7)
  const jobs = [
    // Hôm nay 11/12/2026 (2 đợt: 09:05 SUCCEEDED, 11:20 CANCELLED)
    { jobId: 'j-today-ok', status: 'SUCCEEDED', endedAt: '2026-12-11T02:05:00Z' },
    { jobId: 'j-today-cancel', status: 'CANCELLED', endedAt: '2026-12-11T04:20:00Z' },
    // Hôm qua 10/12/2026 (1 RECOVERY_REQUIRED + 1 FAILED)
    { jobId: 'j-yest-fail', status: 'FAILED', endedAt: '2026-12-10T10:15:00Z' },
    { jobId: 'j-yest-rec', status: 'RECOVERY_REQUIRED', startedAt: '2026-12-10T03:00:00Z' },
    // Ngày cũ hơn trong tháng 12: 05/12/2026
    { jobId: 'j-dec5', status: 'SUCCEEDED', queuedAt: '2026-12-05T01:45:00Z' },
    // Tháng trước: 28/11/2026
    { jobId: 'j-nov28', status: 'SUCCEEDED', endedAt: '2026-11-28T08:30:00Z' },
    // Thiếu timestamp -> nhóm unknown ở cuối
    { jobId: 'j-unknown', status: 'CANCELLED' },
  ];

  const grouped = queueHelper.groupDeliveryHistoryByMonthAndDay(jobs, {
    nowMs,
    tzOffsetMinutes: 420,
    selectedMonthKey: 'ALL',
  });

  assert.deepEqual(
    grouped.monthGroups.map((m) => m.monthKey),
    ['2026-12', '2026-11', 'unknown']
  );
  assert.deepEqual(
    grouped.availableMonths.map((m) => [m.shortMonthLabel, m.count]),
    [
      ['T12/2026', 5],
      ['T11/2026', 1],
      ['Khác', 1],
    ]
  );

  const decMonth = grouped.monthGroups[0];
  assert.equal(decMonth.monthLabel, 'Tháng 12 / 2026');
  assert.equal(decMonth.dayCount, 3);
  assert.equal(decMonth.totalCount, 5);
  assert.equal(decMonth.succeededCount, 2);
  assert.equal(decMonth.attentionCount, 1);
  assert.equal(decMonth.cancelledOrFailedCount, 2);

  const today = decMonth.days[0];
  assert.equal(today.dateKey, '2026-12-11');
  assert.equal(today.title, 'Hôm nay');
  assert.equal(today.dayNumberLabel, '11');
  assert.equal(today.weekdayShortLabel, 'T6');
  assert.equal(today.isToday, true);
  assert.equal(today.totalCount, 2);
  assert.equal(today.succeededCount, 1);
  assert.equal(today.cancelledOrFailedCount, 1);
  assert.deepEqual(
    today.entries.map((e) => [e.job.jobId, e.timeLabel]),
    [
      ['j-today-cancel', '11:20'],
      ['j-today-ok', '09:05'],
    ]
  );

  // Hôm qua đặt RECOVERY_REQUIRED lên đầu trong ngày
  const yesterday = decMonth.days[1];
  assert.equal(yesterday.dateKey, '2026-12-10');
  assert.equal(yesterday.title, 'Hôm qua');
  assert.equal(yesterday.isYesterday, true);
  assert.deepEqual(
    yesterday.entries.map((e) => e.job.jobId),
    ['j-yest-rec', 'j-yest-fail']
  );

  // Lọc theo tháng cụ thể và fallback an toàn nếu selectedMonthKey không tồn tại
  const filteredNov = queueHelper.groupDeliveryHistoryByMonthAndDay(jobs, {
    nowMs,
    tzOffsetMinutes: 420,
    selectedMonthKey: '2026-11',
  });
  assert.deepEqual(
    filteredNov.visibleMonthGroups.map((m) => m.monthKey),
    ['2026-11']
  );

  const filteredMissing = queueHelper.groupDeliveryHistoryByMonthAndDay(jobs, {
    nowMs,
    tzOffsetMinutes: 420,
    selectedMonthKey: '2025-01',
  });
  assert.equal(filteredMissing.visibleMonthGroups.length, 3);
});
