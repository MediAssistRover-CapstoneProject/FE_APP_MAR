const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function loadTsModule(relativePath, mocks = {}) {
  const fullPath = path.resolve(__dirname, '..', relativePath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;
  const mod = { exports: {} };
  const req = (id) => {
    if (Object.prototype.hasOwnProperty.call(mocks, id)) {
      return mocks[id];
    }
    throw new Error(`Unexpected runtime require("${id}") in ${relativePath}`);
  };
  new Function('module', 'exports', 'require', transpiled)(mod, mod.exports, req);
  return mod.exports;
}

function readWorkspaceFile(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');
}

const userMessages = loadTsModule('src/api/userMessage.ts');
const deliveryHandoff = loadTsModule('src/screens/main/deliveryHandoff.ts', {
  '../../api/userMessage': userMessages,
});
const deliveryNotifications = loadTsModule('src/screens/main/deliveryNotifications.ts', {
  './deliveryHandoff': deliveryHandoff,
  '../../api/userMessage': userMessages,
});
const sosDecision = loadTsModule('src/screens/main/sosDecision.ts');
const staffSosDuty = loadTsModule('src/screens/main/staffSosDuty.ts', {
  './deliveryNotifications': deliveryNotifications,
  './sosDecision': sosDecision,
  '../../api/userMessage': userMessages,
});
const organizer = loadTsModule('src/screens/main/deliveryNotificationOrganizer.ts', {
  './deliveryHandoff': deliveryHandoff,
});

const STAFF_ID = '1af121fd-75f3-4e59-8f46-7bea378e8a72';
const ROOM_A = {
  roomId: '5ab84c94-5f97-41db-b73e-db7236dc1f8e',
  roomCode: 'ROOM_A',
  roomName: 'Phòng Tiêm chủng',
  roomType: 'GENERAL',
  active: true,
};
const ROOM_B = {
  roomId: '2cf8705d-21ce-4663-a01f-5ba2789bc8e2',
  roomCode: 'ROOM_B',
  roomName: 'Quầy Lễ tân',
  roomType: 'GENERAL',
  active: true,
};
const ROOMS_BY_ID = {
  [ROOM_A.roomId]: ROOM_A,
  [ROOM_B.roomId]: ROOM_B,
};

// Mốc thời gian cố định: 2026-11-23 16:00:00 (+07:00) = 2026-11-23T09:00:00Z
const TZ_VN = 420;
const NOW_MS = Date.parse('2026-11-23T09:00:00Z');

test('1. Gom nhiều thông báo cùng 1 đơn thành 1 thẻ duy nhất với lịch sử event và tên hàng', () => {
  const jobId = '11111111-1111-4111-8111-111111111111';
  const reqId = '22222222-2222-4222-8222-222222222222';
  const aCreated = 'aaaa0001-0000-4000-8000-000000000001';
  const aApproaching = 'aaaa0002-0000-4000-8000-000000000002';
  const aArrived = 'aaaa0003-0000-4000-8000-000000000003';

  const alerts = [
    {
      alertId: aArrived,
      incidentId: null,
      serviceRequestId: reqId,
      notificationType: 'DELIVERY_ARRIVED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Robot đã tới điểm giao hàng.',
      dataJson: { jobId },
      createdAt: '2026-11-23T08:55:00Z',
      recipients: [{ accountId: STAFF_ID }],
    },
    {
      alertId: aApproaching,
      incidentId: null,
      serviceRequestId: reqId,
      notificationType: 'DELIVERY_APPROACHING',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Robot còn 3m.',
      dataJson: { jobId },
      createdAt: '2026-11-23T08:52:00Z',
      recipients: [{ accountId: STAFF_ID }],
    },
    {
      alertId: aCreated,
      incidentId: null,
      serviceRequestId: reqId,
      notificationType: 'DELIVERY_CREATED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Có đơn giao hàng mới.',
      dataJson: { jobId },
      createdAt: '2026-11-23T08:50:00Z',
      recipients: [{ accountId: STAFF_ID }],
    },
  ];

  const jobsById = {
    [jobId]: {
      jobId,
      jobCode: 'JOB-2026-001',
      serviceRequestId: reqId,
      status: 'RUNNING',
      selectedJobStepId: 'step-auth-recv',
      steps: [
        { jobStepId: 'step-move-recv', stepCodeSnapshot: 'MOVE_RECEIVER', status: 'SUCCEEDED' },
        { jobStepId: 'step-auth-recv', stepCodeSnapshot: 'AUTH_RECEIVER', status: 'RUNNING' },
      ],
    },
  };
  const deliveriesByRequestId = {
    [reqId]: {
      request: { serviceRequestId: reqId, requestType: 'DELIVERY', status: 'RUNNING' },
      pickupRoomId: ROOM_A.roomId,
      deliveryRoomId: ROOM_B.roomId,
      expectedReceiverAccountId: STAFF_ID,
      items: [{ itemName: 'Thuốc hạ sốt Paracetamol', quantity: 3, unit: 'hộp' }],
    },
  };

  const feed = staffSosDuty.buildNormalStaffDeliveryFeed({
    alerts,
    currentAccountId: STAFF_ID,
    jobsById,
    deliveriesByRequestId,
    roomsById: ROOMS_BY_ID,
  });
  assert.equal(feed.length, 3);

  const organized = organizer.organizeNormalStaffDeliveryFeed({
    feed,
    jobsById,
    deliveriesByRequestId,
    nowMs: NOW_MS,
    tzOffsetMinutes: TZ_VN,
  });

  assert.equal(organized.items.length, 1);
  const order = organized.items[0];
  assert.equal(order.lifecycleState, 'ARRIVED_ACTIONABLE');
  assert.equal(order.isLocked, false);
  assert.equal(order.canReceive, true);
  assert.equal(order.itemName, 'Thuốc hạ sốt Paracetamol');
  assert.equal(order.itemQuantityLabel, 'SL: 3 hộp');
  assert.equal(order.jobCode, 'JOB-2026-001');
  assert.equal(order.routeSummary, 'Phòng Tiêm chủng → Quầy Lễ tân');
  assert.equal(order.eventCount, 3);
  assert.deepEqual(order.siblingAlertIds.sort(), [aApproaching, aArrived, aCreated].sort());
  assert.deepEqual(
    order.eventHistory.map((e) => e.notificationType),
    ['DELIVERY_CREATED', 'DELIVERY_APPROACHING', 'DELIVERY_ARRIVED']
  );
  assert.equal(order.dateKey, '2026-11-23');
  assert.equal(order.monthKey, '2026-11');
});

test('2 & 3. Khóa cứng đơn đã qua ngày chưa nhận, nhưng vẫn giữ COMPLETED cho đơn ngày cũ đã hoàn thành thật sự', () => {
  const pastArrivedJobId = '33333333-3333-4333-8333-000000000001';
  const pastStuckCloseJobId = '33333333-3333-4333-8333-000000000002';
  const pastDoneJobId = '33333333-3333-4333-8333-000000000003';
  const pastArrivedReqId = '44444444-4444-4444-8444-000000000001';
  const pastStuckCloseReqId = '44444444-4444-4444-8444-000000000002';
  const pastDoneReqId = '44444444-4444-4444-8444-000000000003';

  const alerts = [
    {
      alertId: 'bbbb0001-0000-4000-8000-000000000001',
      incidentId: null,
      serviceRequestId: pastArrivedReqId,
      notificationType: 'DELIVERY_ARRIVED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Robot đã tới từ hôm qua.',
      dataJson: { jobId: pastArrivedJobId },
      createdAt: '2026-11-22T14:00:00Z',
      recipients: [{ accountId: STAFF_ID }],
    },
    {
      alertId: 'bbbb0002-0000-4000-8000-000000000002',
      incidentId: null,
      serviceRequestId: pastStuckCloseReqId,
      notificationType: 'DELIVERY_ARRIVED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Đang kẹt bước đóng nắp từ tháng trước.',
      dataJson: { jobId: pastStuckCloseJobId },
      createdAt: '2026-10-30T10:00:00Z',
      recipients: [{ accountId: STAFF_ID }],
    },
    {
      alertId: 'bbbb0003-0000-4000-8000-000000000003',
      incidentId: null,
      serviceRequestId: pastDoneReqId,
      notificationType: 'DELIVERY_ARRIVED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Đơn hôm qua đã nhận và hoàn tất trên BE.',
      dataJson: { jobId: pastDoneJobId },
      createdAt: '2026-11-22T09:00:00Z',
      recipients: [{ accountId: STAFF_ID }],
    },
  ];

  const jobsById = {
    [pastArrivedJobId]: {
      jobId: pastArrivedJobId,
      serviceRequestId: pastArrivedReqId,
      status: 'RUNNING',
      selectedJobStepId: 's-auth',
      steps: [{ jobStepId: 's-auth', stepCodeSnapshot: 'AUTH_RECEIVER', status: 'RUNNING' }],
    },
    [pastStuckCloseJobId]: {
      jobId: pastStuckCloseJobId,
      serviceRequestId: pastStuckCloseReqId,
      status: 'RUNNING',
      selectedJobStepId: 's-close',
      steps: [
        { jobStepId: 's-pay', stepCodeSnapshot: 'PAYLOAD_RECEIVER', status: 'SUCCEEDED' },
        { jobStepId: 's-close', stepCodeSnapshot: 'CLOSE_RECEIVER', status: 'RUNNING' },
      ],
    },
    [pastDoneJobId]: {
      jobId: pastDoneJobId,
      serviceRequestId: pastDoneReqId,
      status: 'SUCCEEDED',
      steps: [{ jobStepId: 's-pay-done', stepCodeSnapshot: 'PAYLOAD_RECEIVER', status: 'SUCCEEDED' }],
    },
  };

  const deliveriesByRequestId = {
    [pastArrivedReqId]: {
      request: { serviceRequestId: pastArrivedReqId, requestType: 'DELIVERY', status: 'RUNNING' },
      items: [{ itemName: 'Đơn qua ngày chưa nhận' }],
    },
    [pastStuckCloseReqId]: {
      request: { serviceRequestId: pastStuckCloseReqId, requestType: 'DELIVERY', status: 'RUNNING' },
      items: [{ itemName: 'Đơn treo CLOSE_RECEIVER tháng 10' }],
    },
    [pastDoneReqId]: {
      request: { serviceRequestId: pastDoneReqId, requestType: 'DELIVERY', status: 'COMPLETED' },
      deliveredAt: '2026-11-22T09:05:00Z',
      items: [{ itemName: 'Đơn hôm qua đã xong' }],
    },
  };

  const feed = staffSosDuty.buildNormalStaffDeliveryFeed({
    alerts,
    currentAccountId: STAFF_ID,
    jobsById,
    deliveriesByRequestId,
  });

  const organized = organizer.organizeNormalStaffDeliveryFeed({
    feed,
    jobsById,
    deliveriesByRequestId,
    nowMs: NOW_MS,
    tzOffsetMinutes: TZ_VN,
  });

  const arrivedPast = organized.items.find((i) => i.jobId === pastArrivedJobId);
  const stuckClosePast = organized.items.find((i) => i.jobId === pastStuckCloseJobId);
  const donePast = organized.items.find((i) => i.jobId === pastDoneJobId);

  assert.equal(arrivedPast.lifecycleState, 'EXPIRED_LOCKED');
  assert.equal(arrivedPast.isLocked, true);
  assert.equal(arrivedPast.canReceive, false);
  assert.equal(arrivedPast.isUnread, false);
  assert.equal(arrivedPast.badgeLabel, 'Quá ngày · Đã khóa');

  assert.equal(stuckClosePast.lifecycleState, 'EXPIRED_LOCKED');
  assert.equal(stuckClosePast.isLocked, true);
  assert.equal(stuckClosePast.canReceive, false);
  assert.equal(stuckClosePast.isUnread, false);

  assert.equal(donePast.lifecycleState, 'COMPLETED');
  assert.equal(donePast.isLocked, false);
  assert.equal(donePast.isCompleted, true);
  assert.equal(donePast.isUnread, false);
});

test('4. Xử lý các đơn/lệnh bị treo hoặc lỗi do test: CANCELLED, FAILED, RECOVERY_REQUIRED, DRAFT, 404, mồ côi, khóa thủ công', () => {
  const jCancel = '55555555-0000-4000-8000-000000000001';
  const jFail = '55555555-0000-4000-8000-000000000002';
  const jRecovery = '55555555-0000-4000-8000-000000000003';
  const jStepFail = '55555555-0000-4000-8000-000000000004';
  const j404 = '55555555-0000-4000-8000-000000000005';
  const jManual = '55555555-0000-4000-8000-000000000006';
  const rDraft = '66666666-0000-4000-8000-000000000007';
  const jDraft = '55555555-0000-4000-8000-000000000007';

  const makeTodayAlert = (suffix, jobId, reqId) => ({
    alertId: `cccc0000-0000-4000-8000-0000000000${suffix}`,
    incidentId: null,
    serviceRequestId: reqId,
    notificationType: 'DELIVERY_CREATED',
    severity: 'INFO',
    status: 'OPEN',
    requireAck: false,
    message: 'Thông báo test',
    dataJson: jobId ? { jobId } : {},
    createdAt: '2026-11-23T08:00:00Z',
    recipients: [{ accountId: STAFF_ID }],
  });

  const alerts = [
    makeTodayAlert('01', jCancel, undefined),
    makeTodayAlert('02', jFail, undefined),
    makeTodayAlert('03', jRecovery, undefined),
    makeTodayAlert('04', jStepFail, undefined),
    makeTodayAlert('05', j404, undefined),
    makeTodayAlert('06', jManual, undefined),
    makeTodayAlert('07', jDraft, rDraft),
    makeTodayAlert('08', undefined, undefined), // alert mồ côi không có jobId
  ];

  const jobsById = {
    [jCancel]: { jobId: jCancel, status: 'CANCELLED' },
    [jFail]: { jobId: jFail, status: 'FAILED', failureReason: 'Lỗi servo test' },
    [jRecovery]: { jobId: jRecovery, status: 'RECOVERY_REQUIRED' },
    [jStepFail]: {
      jobId: jStepFail,
      status: 'RUNNING',
      steps: [{ jobStepId: 'sf-1', stepCodeSnapshot: 'MOVE_SENDER', status: 'FAILED' }],
    },
    [jManual]: { jobId: jManual, status: 'QUEUED' },
    [jDraft]: { jobId: jDraft, serviceRequestId: rDraft, status: 'QUEUED' },
  };

  const deliveriesByRequestId = {
    [rDraft]: { request: { serviceRequestId: rDraft, requestType: 'DELIVERY', status: 'DRAFT' } },
  };

  const feed = staffSosDuty.buildNormalStaffDeliveryFeed({
    alerts,
    currentAccountId: STAFF_ID,
    jobsById,
    deliveriesByRequestId,
  });

  const organized = organizer.organizeNormalStaffDeliveryFeed({
    feed,
    jobsById,
    deliveriesByRequestId,
    missingJobIds: { [j404]: true },
    lockedKeys: [`job:${jManual}`],
    nowMs: NOW_MS,
    tzOffsetMinutes: TZ_VN,
  });

  assert.equal(organized.items.length, 8);

  const changed = (status, extra, handoverStatus) => {
    const updatedJob = { jobId: jDraft, serviceRequestId: rDraft, status, ...extra };
    const result = organizer.organizeNormalStaffDeliveryFeed({
      feed, jobsById: { ...jobsById, [jDraft]: updatedJob },
      deliveriesByRequestId: { [rDraft]: { ...deliveriesByRequestId[rDraft], handoverStatus } },
      nowMs: NOW_MS, tzOffsetMinutes: TZ_VN,
    });
    return result.items.find(i => i.jobId === jDraft);
  };
  const stopping = changed('CANCELLED', { stopStatus: 'PENDING' });
  assert.equal(stopping.badgeLabel, 'Chờ robot dừng');
  assert.equal(stopping.canReceive, false);
  assert.equal(changed('FAILED', { stopStatus: 'RECOVERY_REQUIRED' }).badgeLabel, 'Cần kiểm tra robot');
  assert.equal(changed('CANCELLED', { stopStatus: 'CONFIRMED' }, 'MANUALLY_RECOVERED').badgeLabel, 'Đã thu hồi hàng');
  const failedReturn = changed('FAILED', { selectedJobStepId: 'move', steps: [
    { jobStepId: 'move', stepCodeSnapshot: 'MOVE_SOS', status: 'FAILED' },
  ] });
  assert.doesNotMatch(failedReturn.lockReason, /đang.*về phòng SOS/i);
  for (const item of organized.items) {
    assert.equal(item.isLocked, true, `Expected ${item.alertId} to be locked`);
    assert.equal(item.canReceive, false);
    assert.equal(item.isUnread, false);
  }
  assert.equal(
    organized.items.find((i) => i.jobId === jCancel).lifecycleState,
    'CANCELLED_LOCKED'
  );
  assert.equal(
    organized.items.find((i) => i.jobId === jFail).lockReason.includes('Lỗi servo test'),
    true
  );
  assert.equal(
    organized.items.find((i) => i.jobId === jRecovery).badgeLabel,
    'Treo · Đã khóa'
  );
  assert.equal(
    organized.items.find((i) => i.jobId === j404).badgeLabel,
    'Lệnh treo · Đã khóa'
  );
  assert.equal(
    organized.items.find((i) => i.jobId === jManual).badgeLabel,
    'Đã khóa lệnh treo'
  );
  assert.equal(organized.counts.unread, 0);
  assert.equal(organized.counts.locked, 8);
});

test('5. Phát hiện đơn treo quá lâu trong ngày (isStaleToday)', () => {
  const jStale = '77777777-0000-4000-8000-000000000001';
  const jFresh = '77777777-0000-4000-8000-000000000002';

  const alerts = [
    {
      alertId: 'dddd0001-0000-4000-8000-000000000001',
      incidentId: null,
      notificationType: 'DELIVERY_CREATED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Đơn tạo lúc sáng bị treo.',
      dataJson: { jobId: jStale },
      createdAt: '2026-11-23T06:30:00Z', // 2.5h trước NOW_MS (09:00Z)
      recipients: [{ accountId: STAFF_ID }],
    },
    {
      alertId: 'dddd0002-0000-4000-8000-000000000002',
      incidentId: null,
      notificationType: 'DELIVERY_CREATED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Đơn vừa tạo.',
      dataJson: { jobId: jFresh },
      createdAt: '2026-11-23T08:50:00Z', // 10 phút trước NOW_MS
      recipients: [{ accountId: STAFF_ID }],
    },
  ];

  const jobsById = {
    [jStale]: { jobId: jStale, status: 'QUEUED', queuedAt: '2026-11-23T06:30:00Z' },
    [jFresh]: { jobId: jFresh, status: 'QUEUED', queuedAt: '2026-11-23T08:50:00Z' },
  };

  const feed = staffSosDuty.buildNormalStaffDeliveryFeed({
    alerts,
    currentAccountId: STAFF_ID,
    jobsById,
  });

  const organized = organizer.organizeNormalStaffDeliveryFeed({
    feed,
    jobsById,
    nowMs: NOW_MS,
    tzOffsetMinutes: TZ_VN,
  });

  const staleItem = organized.items.find((i) => i.jobId === jStale);
  const freshItem = organized.items.find((i) => i.jobId === jFresh);

  assert.equal(staleItem.isStaleToday, true);
  assert.equal(staleItem.isLocked, false);
  assert.equal(freshItem.isStaleToday, false);
});

test('6 & 7. Phân nhóm & sắp xếp logic Tháng -> Ngày -> Mức ưu tiên và filterOrganizedDeliveryFeed', () => {
  const jTodayArrived = '88888888-0000-4000-8000-000000000001';
  const jTodayCreated = '88888888-0000-4000-8000-000000000002';
  const jTodayApproaching = '88888888-0000-4000-8000-000000000003';
  const jTodayDone = '88888888-0000-4000-8000-000000000004';
  const jYesterdayExpired = '88888888-0000-4000-8000-000000000005';
  const jLastMonthDone = '88888888-0000-4000-8000-000000000006';

  const makeAlert = (suffix, jobId, type, createdAt, status = 'OPEN') => ({
    alertId: `eeee0000-0000-4000-8000-0000000000${suffix}`,
    incidentId: null,
    notificationType: type,
    severity: 'INFO',
    status,
    requireAck: false,
    message: `Msg ${suffix}`,
    dataJson: { jobId },
    createdAt,
    recipients: [{ accountId: STAFF_ID }],
  });

  const alerts = [
    makeAlert('01', jTodayCreated, 'DELIVERY_CREATED', '2026-11-23T08:55:00Z'),
    makeAlert('02', jTodayApproaching, 'DELIVERY_APPROACHING', '2026-11-23T08:50:00Z'),
    makeAlert('03', jTodayArrived, 'DELIVERY_ARRIVED', '2026-11-23T08:40:00Z'),
    makeAlert('04', jTodayDone, 'DELIVERY_ARRIVED', '2026-11-23T08:59:00Z', 'RESOLVED'),
    makeAlert('05', jYesterdayExpired, 'DELIVERY_CREATED', '2026-11-22T12:00:00Z'),
    makeAlert('06', jLastMonthDone, 'DELIVERY_ARRIVED', '2026-10-15T10:00:00Z', 'RESOLVED'),
  ];

  const jobsById = {
    [jTodayArrived]: { jobId: jTodayArrived, status: 'RUNNING' },
    [jTodayApproaching]: { jobId: jTodayApproaching, status: 'RUNNING' },
    [jTodayCreated]: { jobId: jTodayCreated, status: 'QUEUED' },
    [jTodayDone]: { jobId: jTodayDone, status: 'SUCCEEDED' },
    [jYesterdayExpired]: { jobId: jYesterdayExpired, status: 'RUNNING' },
    [jLastMonthDone]: { jobId: jLastMonthDone, status: 'SUCCEEDED' },
  };

  const feed = staffSosDuty.buildNormalStaffDeliveryFeed({
    alerts,
    currentAccountId: STAFF_ID,
    jobsById,
  });

  const organized = organizer.organizeNormalStaffDeliveryFeed({
    feed,
    jobsById,
    nowMs: NOW_MS,
    tzOffsetMinutes: TZ_VN,
  });

  assert.deepEqual(
    organized.monthGroups.map((m) => m.monthKey),
    ['2026-11', '2026-10']
  );
  assert.equal(organized.monthGroups[0].monthLabel, 'Tháng 11 / 2026');
  assert.equal(organized.monthGroups[1].monthLabel, 'Tháng 10 / 2026');

  assert.deepEqual(
    organized.monthGroups[0].days.map((d) => d.title),
    ['Hôm nay', 'Hôm qua']
  );

  // Trong ngày hôm nay phải ưu tiên: Đã tới -> Sắp tới -> Đơn mới -> Hoàn thành
  assert.deepEqual(
    organized.monthGroups[0].days[0].items.map((i) => i.jobId),
    [jTodayArrived, jTodayApproaching, jTodayCreated, jTodayDone]
  );

  assert.equal(organized.counts.total, 6);
  assert.equal(organized.counts.actionable, 3);
  assert.equal(organized.counts.completed, 2);
  assert.equal(organized.counts.locked, 1);

  const onlyLocked = organizer.filterOrganizedDeliveryFeed(organized, {
    filterTab: 'locked',
    selectedMonthKey: 'ALL',
  });
  assert.equal(onlyLocked.length, 1);
  assert.equal(onlyLocked[0].days[0].items[0].jobId, jYesterdayExpired);

  const octCompleted = organizer.filterOrganizedDeliveryFeed(organized, {
    filterTab: 'completed',
    selectedMonthKey: '2026-10',
  });
  assert.equal(octCompleted.length, 1);
  assert.equal(octCompleted[0].days[0].items[0].jobId, jLastMonthDone);
});

test('8. Static guards: AlertScreen (!isSosDuty vs isSosDuty), deliveryNotifications (RECOVERY_REQUIRED), MissionScreen (lọc qua ngày)', () => {
  const alertSrc = readWorkspaceFile('src/screens/main/AlertScreen.tsx');
  const notifSrc = readWorkspaceFile('src/screens/main/deliveryNotifications.ts');
  const missionSrc = readWorkspaceFile('src/screens/main/MissionScreen.tsx');

  // AlertScreen wiring
  assert.equal(alertSrc.includes('organizeNormalStaffDeliveryFeed'), true);
  assert.equal(alertSrc.includes('saveLockedDeliveryNotificationKeys'), true);
  assert.equal(alertSrc.includes('if (item.isLocked'), true);
  assert.equal(alertSrc.includes('Cảnh báo khẩn cấp'), true);

  // Bảo vệ nhánh !isSosDuty không chứa token màu đỏ khẩn cấp
  const normalBlockMatch = alertSrc.match(
    /if \(!isSosDuty\) \{\r?\n\s*return \([\s\S]*?\r?\n  \}\r?\n\r?\n  return \(/
  );
  assert.ok(normalBlockMatch, 'Expected dedicated !isSosDuty return branch in AlertScreen.tsx');
  const normalBlock = normalBlockMatch[0];
  assert.equal(
    /Colors\.danger|dangerSurface|#EF4444|#DC2626|#C62828|#B91C1C|cardAlertRed|alertDot|activeAlertBadge/.test(
      normalBlock
    ),
    false
  );

  // deliveryNotifications excludes RECOVERY_REQUIRED from active banner
  assert.equal(notifSrc.includes("'RECOVERY_REQUIRED'"), true);

  // MissionScreen filters past-day delivery notifications out of banner
  assert.equal(missionSrc.includes('isPastCalendarDay'), true);
});

test('9. BE_MAR sync: loại recipients:[] của người gửi, sai expectedReceiverAccountId, errorCode/stopRequestedAt/INTERRUPTED/deadline và preload AlertScreen', () => {
  const OTHER_STAFF_ID = '99999999-9999-4999-8999-999999999999';
  const jSenderOnly = 'aaaa1111-0000-4000-8000-000000000001';
  const jWrongReceiver = 'aaaa1111-0000-4000-8000-000000000002';
  const reqWrongReceiver = 'bbbb1111-0000-4000-8000-000000000002';
  const jErrorCode = 'aaaa1111-0000-4000-8000-000000000003';
  const jStopRequested = 'aaaa1111-0000-4000-8000-000000000004';
  const jInterruptedStep = 'aaaa1111-0000-4000-8000-000000000005';
  const jPastDeadline = 'aaaa1111-0000-4000-8000-000000000006';
  const reqPastDeadline = 'bbbb1111-0000-4000-8000-000000000006';
  const jAlertExpired = 'aaaa1111-0000-4000-8000-000000000007';

  const alerts = [
    {
      alertId: 'ffff0001-0000-4000-8000-000000000001',
      incidentId: null,
      notificationType: 'DELIVERY_CREATED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Sender alert (BE trả recipients rỗng cho người gửi).',
      dataJson: { jobId: jSenderOnly },
      createdAt: '2026-11-23T08:30:00Z',
      recipients: [],
    },
    {
      alertId: 'ffff0002-0000-4000-8000-000000000002',
      incidentId: null,
      serviceRequestId: reqWrongReceiver,
      notificationType: 'DELIVERY_CREATED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Sai expectedReceiverAccountId.',
      dataJson: { jobId: jWrongReceiver },
      createdAt: '2026-11-23T08:31:00Z',
      recipients: [{ accountId: STAFF_ID }],
    },
    {
      alertId: 'ffff0003-0000-4000-8000-000000000003',
      incidentId: null,
      notificationType: 'DELIVERY_CREATED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Đơn có errorCode trên Job.',
      dataJson: { jobId: jErrorCode },
      createdAt: '2026-11-23T08:32:00Z',
      recipients: [{ accountId: STAFF_ID }],
    },
    {
      alertId: 'ffff0004-0000-4000-8000-000000000004',
      incidentId: null,
      notificationType: 'DELIVERY_CREATED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Đơn đang stopRequestedAt.',
      dataJson: { jobId: jStopRequested },
      createdAt: '2026-11-23T08:33:00Z',
      recipients: [{ accountId: STAFF_ID }],
    },
    {
      alertId: 'ffff0005-0000-4000-8000-000000000005',
      incidentId: null,
      notificationType: 'DELIVERY_CREATED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Đơn có step INTERRUPTED.',
      dataJson: { jobId: jInterruptedStep },
      createdAt: '2026-11-23T08:34:00Z',
      recipients: [{ accountId: STAFF_ID }],
    },
    {
      alertId: 'ffff0006-0000-4000-8000-000000000006',
      incidentId: null,
      serviceRequestId: reqPastDeadline,
      notificationType: 'DELIVERY_CREATED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Đơn có deliveryDeadline qua ngày.',
      dataJson: { jobId: jPastDeadline },
      createdAt: '2026-11-23T08:35:00Z',
      recipients: [{ accountId: STAFF_ID }],
    },
    {
      alertId: 'ffff0007-0000-4000-8000-000000000007',
      incidentId: null,
      notificationType: 'DELIVERY_CREATED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Alert đã hết hạn expiresAt.',
      dataJson: { jobId: jAlertExpired },
      createdAt: '2026-11-23T08:36:00Z',
      expiresAt: '2026-11-23T08:45:00Z', // trước NOW_MS (09:00Z)
      recipients: [{ accountId: STAFF_ID }],
    },
  ];

  const jobsById = {
    [jSenderOnly]: { jobId: jSenderOnly, status: 'QUEUED' },
    [jWrongReceiver]: { jobId: jWrongReceiver, serviceRequestId: reqWrongReceiver, status: 'RUNNING' },
    [jErrorCode]: { jobId: jErrorCode, status: 'RUNNING', errorCode: 'MOVE_ABORTED' },
    [jStopRequested]: { jobId: jStopRequested, status: 'RUNNING', stopRequestedAt: '2026-11-23T08:40:00Z' },
    [jInterruptedStep]: {
      jobId: jInterruptedStep,
      status: 'RUNNING',
      steps: [{ jobStepId: 's-int', stepCodeSnapshot: 'MOVE_SENDER', status: 'INTERRUPTED' }],
    },
    [jPastDeadline]: { jobId: jPastDeadline, serviceRequestId: reqPastDeadline, status: 'QUEUED' },
    [jAlertExpired]: { jobId: jAlertExpired, status: 'QUEUED' },
  };

  const deliveriesByRequestId = {
    [reqWrongReceiver]: {
      request: { serviceRequestId: reqWrongReceiver, requestType: 'DELIVERY', status: 'IN_PROGRESS' },
      expectedReceiverAccountId: OTHER_STAFF_ID,
    },
    [reqPastDeadline]: {
      request: { serviceRequestId: reqPastDeadline, requestType: 'DELIVERY', status: 'QUEUED' },
      expectedReceiverAccountId: STAFF_ID,
      deliveryDeadline: '2026-11-22T23:00:00+07:00',
    },
  };

  const feed = staffSosDuty.buildNormalStaffDeliveryFeed({
    alerts,
    currentAccountId: STAFF_ID,
    jobsById,
    deliveriesByRequestId,
  });

  // Loại alerts có recipients: [] (người gửi) & alerts sai expectedReceiverAccountId
  assert.equal(feed.some((i) => i.jobId === jSenderOnly), false);
  assert.equal(feed.some((i) => i.jobId === jWrongReceiver), false);
  assert.equal(feed.length, 5);

  const organized = organizer.organizeNormalStaffDeliveryFeed({
    feed,
    jobsById,
    deliveriesByRequestId,
    nowMs: NOW_MS,
    tzOffsetMinutes: TZ_VN,
  });

  for (const lockedId of [jErrorCode, jStopRequested, jInterruptedStep, jPastDeadline, jAlertExpired]) {
    const item = organized.items.find((i) => i.jobId === lockedId);
    assert.ok(item, `Missing ${lockedId}`);
    assert.equal(item.isLocked, true, `Expected ${lockedId} to be locked`);
    assert.equal(item.canReceive, false);
  }

  // Static guard: AlertScreen preloads jobs & receiver deliveries via batch endpoints
  const alertSrc = readWorkspaceFile('src/screens/main/AlertScreen.tsx');
  assert.match(alertSrc, /dispatchApi\.getJobs\(\{\s*page:\s*0,\s*size:\s*100\s*\}\)/);
  assert.match(alertSrc, /deliveryApi\s*\.getDeliveryRequests\(\{[^}]*receiverId/);
});
