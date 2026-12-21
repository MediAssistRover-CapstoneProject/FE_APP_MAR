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

const SOS_STAFF_ID = 'f84f0c42-ac98-4f1c-833a-d93b2e1a47fc';
const STAFF1_ID = '22222222-2222-4222-8222-222222222221';
const STAFF2_ID = '1af121fd-75f3-4e59-8f46-7bea378e8a72';

const ROOM_SOS = {
  roomId: '9aa7ada8-30cc-4537-9544-8fd413a0e442',
  roomCode: 'SOS_05',
  roomName: 'Phòng sos',
  roomType: 'SOS',
  active: true,
};

const ROOM_TIEMCHUNG = {
  roomId: '5ab84c94-5f97-41db-b73e-db7236dc1f8e',
  roomCode: 'ROOM_TIEMCHUNG',
  roomName: 'Phòng Tiêm chủng',
  roomType: 'GENERAL',
  active: true,
};

const ROOM_LETAN = {
  roomId: '2cf8705d-21ce-4663-a01f-5ba2789bc8e2',
  roomCode: 'ROOM_LETAN',
  roomName: 'Quầy Lễ tân',
  roomType: 'GENERAL',
  active: true,
};

const ROOMS = [ROOM_SOS, ROOM_TIEMCHUNG, ROOM_LETAN];

test('vùng cấm chỉ dành cho tài khoản hiện tại đã check-in ca SOS còn hiệu lực', () => {
  const user = { accountId: SOS_STAFF_ID, username: 'staff_sos', role: 'STAFF' };
  const now = Date.parse('2030-05-01T02:00:00Z');
  const shift = {
    shiftId: 'shift-a', roomId: ROOM_SOS.roomId, status: 'ACTIVE',
    startsAt: '2030-05-01T01:00:00Z', endsAt: '2030-05-01T05:00:00Z',
    checkedInAt: '2030-05-01T01:00:00Z',
  };
  const me = { account: user, staffProfile: { active: true }, activeShifts: [shift] };
  const allowed = (account = user, profile = me, rooms = ROOMS, at = now) =>
    staffSosDuty.activeRestrictedAlertShift(account, profile, rooms, at)?.shiftId;
  assert.equal(allowed(), shift.shiftId);
  assert.equal(allowed({ ...user, accountId: STAFF1_ID }), undefined);
  assert.equal(allowed({ ...user, role: 'ADMIN' }), undefined);
  assert.equal(allowed(null), undefined);
  assert.equal(allowed(user, null), undefined);
  assert.equal(allowed(user, { ...me, activeShifts: [] }), undefined);
  assert.equal(allowed(user, me, []), undefined);
  assert.equal(allowed(user, me, ROOMS, Date.parse(shift.endsAt)), undefined);
  for (const patch of [{ checkedInAt: null }, { checkedOutAt: shift.startsAt },
    { status: 'PLANNED' }, { roomId: ROOM_LETAN.roomId }]) {
    assert.equal(allowed(user, { ...me, activeShifts: [{ ...shift, ...patch }] }), undefined);
  }
});

test('nút Về sạc trong Nhiệm vụ chỉ hiện với Staff SOS', () => {
  const canReturn = staffSosDuty.canStaffSosRequestChargerReturn;
  const staff = { accountId: SOS_STAFF_ID, role: 'STAFF', username: 'nurse' };
  const sosProfile = { account: staff, staffProfile: { departmentCode: 'SOS' } };
  const sosShift = { roomId: ROOM_SOS.roomId };

  assert.equal(canReturn({ user: staff, staffMe: sosProfile }), true);
  assert.equal(canReturn({
    user: staff,
    staffMe: { account: staff, activeShifts: [sosShift] },
    rooms: ROOMS,
  }), true);
  assert.equal(canReturn({ user: staff }), false);
  assert.equal(canReturn({ user: { ...staff, role: 'ADMIN' }, staffMe: sosProfile }), false);
  assert.equal(canReturn({ user: { ...staff, accountId: STAFF1_ID }, staffMe: sosProfile }), false);
  assert.equal(canReturn({
    user: staff,
    staffMe: { account: staff, activeShifts: [{ ...sosShift, checkedOutAt: '2026-12-04T00:00:00Z' }] },
    rooms: ROOMS,
  }), false);

  const workspace = readWorkspaceFile('src/components/patrol/StaffPatrolWorkspace.tsx');
  assert.match(workspace, /canReturnToCharger && trackedRobot\?\.robotId/);
  assert.match(workspace, /if \(!canSend \|\| chargerRequestInFlight\.current\) return;[\s\S]*robotApi\.returnRobotToCharger/);

  const scheduleModal = readWorkspaceFile('src/components/patrol/PatrolScheduleModal.tsx');
  assert.match(scheduleModal, /canReturnToCharger/);
  assert.match(scheduleModal, /monitoredRobotId[\s\S]*canReturnToCharger/);
  assert.match(scheduleModal, /if \(!canSend \|\| chargerRequestInFlight\.current\) return;[\s\S]*robotApi\.returnRobotToCharger/);
});

test('evaluateStaffSosDutyAccess allows ADMIN, active/assigned SOS-room staff, and active SOS incident responders; treats normal staff & checked-out shifts as NORMAL_STAFF', () => {
  const nowMs = Date.parse('2026-11-22T09:00:00Z');

  // 1. ADMIN always sees Emergency Alerts
  assert.deepEqual(
    staffSosDuty.evaluateStaffSosDutyAccess({
      user: { accountId: 'admin-1', role: 'ADMIN' },
      rooms: ROOMS,
      nowMs,
    }),
    { isSosDuty: true, reason: 'ADMIN' }
  );

  // 2. Staff with checked-in effective active shift in roomType === 'SOS'
  const activeSos = staffSosDuty.evaluateStaffSosDutyAccess({
    user: { accountId: SOS_STAFF_ID, role: 'STAFF' },
    staffMe: {
      activeShifts: [
        {
          shiftId: 'shift-sos-active',
          roomId: ROOM_SOS.roomId,
          roomCode: 'SOS_05',
          status: 'ACTIVE',
          startsAt: '2026-11-22T05:00:00Z',
          endsAt: '2026-11-22T11:00:00Z',
          checkedInAt: '2026-11-22T07:00:00Z',
          checkedOutAt: null,
        },
      ],
    },
    rooms: ROOMS,
    nowMs,
  });
  assert.equal(activeSos.isSosDuty, true);
  assert.equal(activeSos.reason, 'ACTIVE_SOS_SHIFT');
  assert.equal(activeSos.sosRoomCode, 'SOS_05');

  // 3. Staff assigned an unexpired PLANNED/ACTIVE shift in SOS room (even before check-in)
  const assignedPlannedSos = staffSosDuty.evaluateStaffSosDutyAccess({
    user: { accountId: SOS_STAFF_ID, role: 'STAFF' },
    staffMe: { activeShifts: [] },
    shifts: [
      {
        shiftId: 'shift-sos-planned',
        roomId: ROOM_SOS.roomId,
        roomCode: 'SOS_05',
        status: 'PLANNED',
        startsAt: '2026-11-22T09:30:00Z',
        endsAt: '2026-11-22T15:00:00Z',
        checkedInAt: null,
        checkedOutAt: null,
      },
    ],
    rooms: ROOMS,
    nowMs,
  });
  assert.equal(assignedPlannedSos.isSosDuty, true);
  assert.equal(assignedPlannedSos.reason, 'ASSIGNED_SOS_SHIFT');

  // 4. Checked-out or expired SOS shift does NOT grant SOS emergency panel
  const checkedOutSos = staffSosDuty.evaluateStaffSosDutyAccess({
    user: { accountId: SOS_STAFF_ID, role: 'STAFF' },
    staffMe: { activeShifts: [] },
    shifts: [
      {
        shiftId: 'shift-sos-ended',
        roomId: ROOM_SOS.roomId,
        roomCode: 'SOS_05',
        status: 'ACTIVE',
        startsAt: '2026-11-21T05:00:00Z',
        endsAt: '2026-11-22T11:00:00Z',
        checkedInAt: '2026-11-22T07:00:00Z',
        checkedOutAt: '2026-11-22T08:50:00Z',
      },
    ],
    rooms: ROOMS,
    nowMs,
  });
  assert.equal(checkedOutSos.isSosDuty, false);
  assert.equal(checkedOutSos.reason, 'NORMAL_STAFF');

  // 5. Normal room shifts (staff1 at ROOM_TIEMCHUNG, staff2 at ROOM_LETAN) -> NORMAL_STAFF
  const normalStaff1 = staffSosDuty.evaluateStaffSosDutyAccess({
    user: { accountId: STAFF1_ID, role: 'STAFF' },
    staffMe: {
      activeShifts: [
        {
          shiftId: 'shift-staff1',
          roomId: ROOM_TIEMCHUNG.roomId,
          roomCode: 'ROOM_TIEMCHUNG',
          status: 'ACTIVE',
          startsAt: '2026-11-22T05:00:00Z',
          endsAt: '2026-11-22T11:00:00Z',
          checkedInAt: '2026-11-22T07:10:00Z',
          checkedOutAt: null,
        },
      ],
    },
    rooms: ROOMS,
    nowMs,
  });
  assert.equal(normalStaff1.isSosDuty, false);
  assert.equal(normalStaff1.reason, 'NORMAL_STAFF');

  // 6. Inactive SOS room does NOT grant SOS panel
  const inactiveRoom = staffSosDuty.evaluateStaffSosDutyAccess({
    user: { accountId: SOS_STAFF_ID, role: 'STAFF' },
    shifts: [
      {
        shiftId: 'shift-sos-active',
        roomId: ROOM_SOS.roomId,
        status: 'ACTIVE',
        startsAt: '2026-11-22T05:00:00Z',
        endsAt: '2026-11-22T11:00:00Z',
        checkedInAt: '2026-11-22T07:00:00Z',
        checkedOutAt: null,
      },
    ],
    rooms: [{ ...ROOM_SOS, active: false }],
    nowMs,
  });
  assert.equal(inactiveRoom.isSosDuty, false);

  // 7. Dedicated SOS staff (staff_sos / "Nhân viên trực SOS") ALWAYS keeps Emergency Alerts even while NGOÀI CA
  const dedicatedSosOffDuty = staffSosDuty.evaluateStaffSosDutyAccess({
    user: {
      accountId: SOS_STAFF_ID,
      role: 'STAFF',
      username: 'staff_sos',
      fullName: 'Staff trực SOS',
    },
    staffMe: {
      staffProfile: {
        jobTitle: 'Nhân viên trực SOS',
        departmentCode: '',
        staffCode: 'STF-SOS',
      },
      activeShifts: [],
    },
    shifts: [
      {
        shiftId: 'shift-sos-ended',
        roomId: ROOM_SOS.roomId,
        roomCode: 'SOS_05',
        status: 'ACTIVE',
        startsAt: '2026-11-21T05:00:00Z',
        endsAt: '2026-11-21T11:00:00Z',
        checkedInAt: '2026-11-21T07:18:32Z',
        checkedOutAt: '2026-11-22T09:18:11Z',
      },
    ],
    rooms: ROOMS,
    nowMs,
  });
  assert.equal(dedicatedSosOffDuty.isSosDuty, true);
  assert.equal(dedicatedSosOffDuty.reason, 'SOS_STAFF_PROFILE');

  // Normal staff off-duty (no SOS profile designation, no active SOS shift) -> NORMAL_STAFF
  const normalOffDuty = staffSosDuty.evaluateStaffSosDutyAccess({
    user: {
      accountId: STAFF2_ID,
      role: 'STAFF',
      username: 'staff2',
      fullName: 'Thanh',
    },
    staffMe: {
      staffProfile: {
        jobTitle: 'lao cong',
        departmentCode: 'KHOA1',
        staffCode: 'STF-002',
      },
      activeShifts: [],
    },
    rooms: ROOMS,
    nowMs,
  });
  assert.equal(normalOffDuty.isSosDuty, false);
  assert.equal(normalOffDuty.reason, 'NORMAL_STAFF');

  // 8. Non-terminal incident assigned to staff grants SOS panel until closed/resolved
  const withActiveInc = staffSosDuty.evaluateStaffSosDutyAccess({
    user: { accountId: SOS_STAFF_ID, role: 'STAFF' },
    rooms: ROOMS,
    incidents: [
      {
        incidentId: 'inc-1',
        status: 'IN_PROGRESS',
        sosResponderAccountId: SOS_STAFF_ID,
      },
    ],
    nowMs,
  });
  assert.equal(withActiveInc.isSosDuty, true);
  assert.equal(withActiveInc.reason, 'ASSIGNED_ACTIVE_INCIDENT');

  const withClosedInc = staffSosDuty.evaluateStaffSosDutyAccess({
    user: { accountId: SOS_STAFF_ID, role: 'STAFF' },
    rooms: ROOMS,
    incidents: [
      {
        incidentId: 'inc-1',
        status: 'CLOSED',
        sosResponderAccountId: SOS_STAFF_ID,
      },
    ],
    nowMs,
  });
  assert.equal(withClosedInc.isSosDuty, false);
});

test('buildNormalStaffDeliveryFeed filters to receiver delivery alerts, enriches verified orders, excludes SOS, and uses zero red tones', () => {
  const jobId = 'ecd8d473-783a-4872-afb7-00478e220a80';
  const alerts = [
    {
      alertId: '5447856c-12ba-4aef-ad1f-5d2c56f76e5c',
      incidentId: null,
      serviceRequestId: 'b21a1d0a-4072-484e-943a-edb916f8b22e',
      notificationType: 'DELIVERY_ARRIVED',
      severity: 'INFO',
      status: 'OPEN',
      message: 'Robot đã tới. Mời bạn ra nhận hàng.',
      dataJson: { jobId },
      createdAt: '2026-11-21T08:11:51Z',
      recipients: [{ accountId: STAFF2_ID }],
    },
    {
      alertId: 'f3f346b9-d1ee-47f2-bf06-7dd68fbf9022',
      incidentId: null,
      notificationType: 'DELIVERY_APPROACHING',
      severity: 'INFO',
      status: 'ACKNOWLEDGED',
      message: 'Robot còn khoảng 5 cm. Mời bạn ra nhận hàng.',
      dataJson: { jobId },
      createdAt: '2026-11-21T08:11:46Z',
      recipients: [{ accountId: STAFF2_ID }],
    },
    {
      alertId: 'bd9d63eb-e8d3-4ae1-91ec-9883778b7da6',
      incidentId: null,
      notificationType: 'DELIVERY_CREATED',
      severity: 'INFO',
      status: 'OPEN',
      message: 'Có đơn giao hàng mới dành cho bạn.',
      dataJson: { jobId },
      createdAt: '2026-11-21T08:10:00Z',
      recipients: [{ accountId: STAFF2_ID }],
    },
    // Alert meant for another receiver (staff1) must be hidden from staff2
    {
      alertId: '99999999-1111-4111-8111-111111111111',
      incidentId: null,
      notificationType: 'DELIVERY_ARRIVED',
      severity: 'INFO',
      status: 'OPEN',
      message: 'Đơn của người khác',
      dataJson: { jobId },
      createdAt: '2026-11-21T08:12:00Z',
      recipients: [{ accountId: STAFF1_ID }],
    },
    // SOS / AI Fall alerts must NEVER appear in normal delivery feed
    {
      alertId: '666c0c16-0000-4000-8000-000000000001',
      incidentId: '666c0c16-fd55-4815-9839-5f3958878f44',
      notificationType: 'SOS',
      severity: 'CRITICAL',
      status: 'OPEN',
      message: 'Khẩn cấp SOS',
      dataJson: {},
      createdAt: '2026-11-21T08:13:00Z',
    },
  ];

  const verified = [
    {
      alertId: 'bd9d63eb-e8d3-4ae1-91ec-9883778b7da6',
      jobId,
      title: 'Thuốc giảm đau',
      message: 'Có đơn giao hàng mới dành cho bạn.',
      routeSummary: 'Phòng Tiêm chủng → Quầy Lễ tân',
      jobStatus: 'RUNNING',
      createdAt: '2026-11-21T08:10:00Z',
      expectedReceiverAccountId: STAFF2_ID,
    },
  ];

  const feed = staffSosDuty.buildNormalStaffDeliveryFeed({
    alerts,
    verifiedNotifications: verified,
    currentAccountId: STAFF2_ID,
  });

  assert.equal(feed.length, 3);
  assert.deepEqual(
    feed.map((f) => f.notificationType),
    ['DELIVERY_ARRIVED', 'DELIVERY_APPROACHING', 'DELIVERY_CREATED']
  );

  // DELIVERY_ARRIVED
  assert.equal(feed[0].title, 'Robot đã tới điểm nhận hàng');
  assert.equal(feed[0].typeLabel, 'Robot đã tới');
  assert.equal(feed[0].badgeLabel, 'Đã tới nơi');
  assert.equal(feed[0].badgeTone, 'emerald');
  assert.equal(feed[0].canAcknowledge, true);
  assert.equal(feed[0].hasArrived, true);
  assert.equal(feed[0].isReceived, false);
  assert.equal(feed[0].primaryActionLabel, 'Lấy hàng');
  assert.equal(feed[0].jobId, jobId);

  // DELIVERY_APPROACHING (ACKNOWLEDGED keeps 'Sắp tới' without degrading to 'Đã xem')
  assert.equal(feed[1].badgeLabel, 'Sắp tới');
  assert.equal(feed[1].badgeTone, 'sky');
  assert.equal(feed[1].canAcknowledge, false);
  assert.equal(feed[1].canResolve, true);
  assert.equal(feed[1].primaryActionLabel, 'Lấy hàng');

  // DELIVERY_CREATED enriched with verified order title + routeSummary
  assert.equal(feed[2].title, 'Đơn hàng mới: Thuốc giảm đau');
  assert.equal(feed[2].routeSummary, 'Phòng Tiêm chủng → Quầy Lễ tân');
  assert.equal(feed[2].badgeTone, 'teal');
  assert.equal(feed[2].primaryActionLabel, 'Lấy hàng');

  // No red/danger tone anywhere in normal staff feed
  for (const item of feed) {
    assert.ok(['emerald', 'sky', 'teal', 'slate'].includes(item.badgeTone));
  }
});

test('buildNormalStaffDeliveryFeed promotes order to Robot đã tới (Đã tới nơi) when at receiver, and transitions to Đã nhận hàng + Hoàn thành đơn nhận hàng once received', () => {
  const jobId = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa';
  const reqId = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb';
  const alertCreatedId = 'cccccccc-3333-4333-8333-cccccccccccc';
  const alertArrivedId = 'dddddddd-4444-4444-8444-dddddddddddd';

  const baseCreatedAlert = {
    alertId: alertCreatedId,
    incidentId: null,
    serviceRequestId: reqId,
    notificationType: 'DELIVERY_CREATED',
    severity: 'INFO',
    status: 'ACKNOWLEDGED',
    message: 'Có đơn giao hàng mới dành cho bạn.',
    dataJson: { jobId },
    createdAt: '2026-11-22T11:00:00Z',
    recipients: [{ accountId: STAFF2_ID }],
  };

  // 1. Robot reached Point B (MOVE_RECEIVER SUCCEEDED, AUTH_RECEIVER RUNNING) even without separate DELIVERY_ARRIVED alert
  const arrivedJob = {
    jobId,
    serviceRequestId: reqId,
    status: 'RUNNING',
    selectedJobStepId: 'step-auth-receiver',
    steps: [
      { jobStepId: 'step-move-receiver', stepCodeSnapshot: 'MOVE_RECEIVER', status: 'SUCCEEDED' },
      { jobStepId: 'step-auth-receiver', stepCodeSnapshot: 'AUTH_RECEIVER', status: 'RUNNING' },
      { jobStepId: 'step-payload-receiver', stepCodeSnapshot: 'PAYLOAD_RECEIVER', status: 'PENDING' },
    ],
  };

  const activeDelivery = {
    request: { serviceRequestId: reqId, requestType: 'DELIVERY', status: 'RUNNING' },
    pickupRoomId: ROOM_TIEMCHUNG.roomId,
    deliveryRoomId: ROOM_LETAN.roomId,
    expectedReceiverAccountId: STAFF2_ID,
    items: [{ itemName: 'Vật tư phòng mổ' }],
  };

  const arrivedFeed = staffSosDuty.buildNormalStaffDeliveryFeed({
    alerts: [baseCreatedAlert],
    currentAccountId: STAFF2_ID,
    jobsById: { [jobId]: arrivedJob },
    deliveriesByRequestId: { [reqId]: activeDelivery },
    roomsById: {
      [ROOM_TIEMCHUNG.roomId]: ROOM_TIEMCHUNG,
      [ROOM_LETAN.roomId]: ROOM_LETAN,
    },
  });

  assert.equal(arrivedFeed.length, 1);
  assert.equal(arrivedFeed[0].title, 'Robot đã tới điểm nhận hàng');
  assert.equal(arrivedFeed[0].typeLabel, 'Robot đã tới');
  assert.equal(arrivedFeed[0].badgeLabel, 'Đã tới nơi');
  assert.equal(arrivedFeed[0].badgeTone, 'emerald');
  assert.equal(arrivedFeed[0].hasArrived, true);
  assert.equal(arrivedFeed[0].isReceived, false);
  assert.equal(arrivedFeed[0].primaryActionLabel, 'Lấy hàng');
  assert.equal(arrivedFeed[0].routeSummary, 'Phòng Tiêm chủng → Quầy Lễ tân');

  // 2. Staff took items (PAYLOAD_RECEIVER SUCCEEDED, waiting CLOSE_RECEIVER) -> badge 'Đã nhận hàng', button 'Hoàn thành đơn nhận hàng'
  const arrivedAlert = {
    alertId: alertArrivedId,
    incidentId: null,
    serviceRequestId: reqId,
    notificationType: 'DELIVERY_ARRIVED',
    severity: 'INFO',
    status: 'OPEN',
    message: 'Robot đã tới. Mời bạn ra nhận hàng.',
    dataJson: { jobId },
    createdAt: '2026-11-22T11:05:00Z',
    recipients: [{ accountId: STAFF2_ID }],
  };

  const unloadedJob = {
    ...arrivedJob,
    selectedJobStepId: 'step-close-receiver',
    steps: [
      { jobStepId: 'step-move-receiver', stepCodeSnapshot: 'MOVE_RECEIVER', status: 'SUCCEEDED' },
      { jobStepId: 'step-auth-receiver', stepCodeSnapshot: 'AUTH_RECEIVER', status: 'SUCCEEDED' },
      { jobStepId: 'step-payload-receiver', stepCodeSnapshot: 'PAYLOAD_RECEIVER', status: 'SUCCEEDED' },
      { jobStepId: 'step-close-receiver', stepCodeSnapshot: 'CLOSE_RECEIVER', status: 'RUNNING' },
    ],
  };

  const receivedViaStepFeed = staffSosDuty.buildNormalStaffDeliveryFeed({
    alerts: [arrivedAlert, baseCreatedAlert],
    currentAccountId: STAFF2_ID,
    jobsById: { [jobId]: unloadedJob },
    deliveriesByRequestId: { [reqId]: activeDelivery },
  });

  assert.equal(receivedViaStepFeed.length, 2);
  assert.equal(receivedViaStepFeed[0].badgeLabel, 'Đã nhận hàng');
  assert.equal(receivedViaStepFeed[0].badgeTone, 'emerald');
  assert.equal(receivedViaStepFeed[0].isReceived, true);
  assert.equal(receivedViaStepFeed[0].primaryActionLabel, 'Hoàn thành đơn nhận hàng');
  assert.equal(receivedViaStepFeed[1].badgeLabel, 'Đã nhận hàng');
  assert.equal(receivedViaStepFeed[1].primaryActionLabel, 'Hoàn thành đơn nhận hàng');

  // 3. Delivery timestamp / COMPLETED request or SUCCEEDED job also marks 'Đã nhận hàng' + 'Hoàn thành đơn nhận hàng'
  const receivedViaDeliveryTimestamp = staffSosDuty.buildNormalStaffDeliveryFeed({
    alerts: [arrivedAlert],
    currentAccountId: STAFF2_ID,
    jobsById: { [jobId]: { ...arrivedJob, status: 'SUCCEEDED' } },
    deliveriesByRequestId: {
      [reqId]: {
        ...activeDelivery,
        request: { serviceRequestId: reqId, requestType: 'DELIVERY', status: 'COMPLETED' },
        deliveryPayloadConfirmedAt: '2026-11-22T11:06:00Z',
        deliveredAt: '2026-11-22T11:06:30Z',
      },
    },
  });

  assert.equal(receivedViaDeliveryTimestamp[0].badgeLabel, 'Đã nhận hàng');
  assert.equal(receivedViaDeliveryTimestamp[0].badgeTone, 'emerald');
  assert.equal(receivedViaDeliveryTimestamp[0].isReceived, true);
  assert.equal(receivedViaDeliveryTimestamp[0].primaryActionLabel, 'Hoàn thành đơn nhận hàng');
});

test('MainNavigator, AlertScreen, ShiftScreen, and MissionScreen wire SOS-duty gating, arrival/received status, single action button, and remove Xác nhận đã xem', () => {
  const navSrc = readWorkspaceFile('src/navigation/MainNavigator.tsx');
  const alertSrc = readWorkspaceFile('src/screens/main/AlertScreen.tsx');
  const dutySrc = readWorkspaceFile('src/screens/main/staffSosDuty.ts');
  const shiftSrc = readWorkspaceFile('src/screens/main/ShiftScreen.tsx');
  const missionSrc = readWorkspaceFile('src/screens/main/MissionScreen.tsx');

  // Dynamic tab label ("Cảnh báo" vs "Thông báo") while keeping lazy: false & detachInactiveScreens={false}
  assert.equal(/sosDuty\.isSosDuty \? 'Cảnh báo' : 'Thông báo'/.test(navSrc), true);
  assert.equal(/name="Favorites"[\s\S]*?lazy:\s*false/.test(navSrc), true);
  assert.equal(navSrc.includes('detachInactiveScreens={false}'), true);
  assert.equal(navSrc.includes('useSosDutyStore'), true);

  // AlertScreen gates SOS polling/popups to isSosDuty and renders Thông báo nhận hàng without "Xác nhận đã xem"
  assert.equal(alertSrc.includes('evaluateStaffSosDutyAccess'), true);
  assert.equal(alertSrc.includes('buildNormalStaffDeliveryFeed'), true);
  assert.equal(alertSrc.includes('Thông báo nhận hàng'), true);
  assert.equal(alertSrc.includes('handleOpenDeliveryOrderFromNotification'), true);
  assert.equal(alertSrc.includes('handleCompleteDeliveryOrderFromNotification'), true);
  assert.equal(alertSrc.includes('Xác nhận đã xem'), false);
  assert.equal(dutySrc.includes("'Đã nhận hàng'"), true);
  assert.equal(dutySrc.includes("'Lấy hàng'"), true);
  assert.equal(dutySrc.includes("'Hoàn thành đơn nhận hàng'"), true);
  assert.equal(alertSrc.includes('if (!isSosDuty) return;'), true);

  // Normal delivery section must not contain emergency red styling tokens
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

  // Shift check-in/out refreshes SOS room cache, and MissionScreen focuses incoming delivery jobId
  assert.equal(shiftSrc.includes('useSosDutyStore'), true);
  assert.equal(missionSrc.includes('focusJobId'), true);
});

test('notification actions open the arriving order and reserve completion for a pending handoff', () => {
  const { DeliveryNoticeRow } = loadTsModule('src/components/alerts/DeliveryNoticeRow.tsx', {
    react: require('react'),
    'react-native': { ActivityIndicator: 'spinner', StyleSheet: { create: s => s }, Text: 'text', TouchableOpacity: 'button', View: 'view' },
    'lucide-react-native': {},
    '../../constants/theme': { Colors: {} },
  });
  const actions = [];
  function presses(state, pinned, locked = false) {
    const item = { lifecycleState: state, isLocked: locked, badgeLabel: 'Đã khóa', primaryActionLabel: 'Hoàn thành đơn nhận hàng' };
    const root = DeliveryNoticeRow({
      item, pinned, time: '', unread: false, busy: false,
      onOpen: () => actions.push('open'), onFinish: () => actions.push('finish'), onLock: () => actions.push('lock'),
    });
    const buttons = [];
    const visit = node => {
      if (Array.isArray(node)) { node.forEach(visit); return; }
      if (!node?.props) return;
      if (node.type === 'button') buttons.push(node.props);
      visit(node.props.children);
    };
    visit(root);
    return buttons;
  }
  const arrival = presses('ARRIVED_ACTIONABLE', true);
  assert.equal(arrival.length, 1);
  assert.equal(arrival[0].children[0].props.children, 'Mở đơn nhận hàng');
  arrival[0].onPress();
  presses('APPROACHING_ACTIONABLE', false)[0].onPress();
  presses('RECEIVED_PENDING_FINISH', true).at(-1).onPress();
  for (const state of ['COMPLETED', 'EXPIRED_LOCKED']) {
    const buttons = presses(state, false, state === 'EXPIRED_LOCKED');
    assert.equal(buttons.length, 1);
    buttons[0].onPress();
  }
  assert.deepEqual(actions, ['open', 'open', 'finish', 'open', 'open']);
});

test('resolveDeliveryAlertServerAction, requireAck:false OPEN delivery feed, and persisted completedKeys prevent BE resolveAlert 400 error', () => {
  // 1. BE lifecycle rules from AlertServiceImpl.java + DeliveryNoticeService.java
  assert.equal(
    staffSosDuty.resolveDeliveryAlertServerAction({ status: 'OPEN', requireAck: false }),
    'NONE'
  );
  assert.equal(
    staffSosDuty.resolveDeliveryAlertServerAction({ status: 'OPEN' }),
    'NONE'
  );
  assert.equal(
    staffSosDuty.resolveDeliveryAlertServerAction({ status: 'OPEN', requireAck: true }),
    'ACK_THEN_RESOLVE'
  );
  assert.equal(
    staffSosDuty.resolveDeliveryAlertServerAction({ status: 'ACKNOWLEDGED', requireAck: false }),
    'RESOLVE'
  );
  assert.equal(
    staffSosDuty.resolveDeliveryAlertServerAction({ status: 'RESOLVED', requireAck: true }),
    'NONE'
  );
  assert.equal(
    staffSosDuty.resolveDeliveryAlertServerAction({ status: 'CLOSED', requireAck: true }),
    'NONE'
  );

  // 2. Real BE delivery alerts arrive with status OPEN and requireAck: false
  const jobId = 'eeeeeeee-1111-4111-8111-eeeeeeeeeeee';
  const reqId = 'ffffffff-2222-4222-8222-ffffffffffff';
  const alertCreatedId = '11111111-aaaa-4aaa-8aaa-111111111111';
  const alertArrivedId = '22222222-bbbb-4bbb-8bbb-222222222222';

  const alerts = [
    {
      alertId: alertArrivedId,
      incidentId: null,
      serviceRequestId: reqId,
      notificationType: 'DELIVERY_ARRIVED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Robot đã tới. Mời bạn ra nhận hàng.',
      dataJson: { jobId },
      createdAt: '2026-11-23T06:05:00Z',
      recipients: [{ accountId: STAFF2_ID }],
    },
    {
      alertId: alertCreatedId,
      incidentId: null,
      serviceRequestId: reqId,
      notificationType: 'DELIVERY_CREATED',
      severity: 'INFO',
      status: 'OPEN',
      requireAck: false,
      message: 'Có đơn giao hàng mới dành cho bạn.',
      dataJson: { jobId },
      createdAt: '2026-11-23T06:00:00Z',
      recipients: [{ accountId: STAFF2_ID }],
    },
  ];

  const receivedJob = {
    jobId,
    serviceRequestId: reqId,
    status: 'SUCCEEDED',
    steps: [
      { jobStepId: 'step-payload-receiver', stepCodeSnapshot: 'PAYLOAD_RECEIVER', status: 'SUCCEEDED' },
    ],
  };

  // Before marking completed locally
  const feedBefore = staffSosDuty.buildNormalStaffDeliveryFeed({
    alerts,
    currentAccountId: STAFF2_ID,
    jobsById: { [jobId]: receivedJob },
  });
  assert.equal(feedBefore.length, 2);
  assert.equal(feedBefore[0].canAcknowledge, false);
  assert.equal(feedBefore[0].canResolve, false);
  assert.equal(feedBefore[0].isCompleted, false);
  assert.equal(feedBefore[0].isUnread, true);
  assert.equal(feedBefore[1].canAcknowledge, false);
  assert.equal(feedBefore[1].canResolve, false);

  // Marked completed by alert key
  const feedCompletedByAlert = staffSosDuty.buildNormalStaffDeliveryFeed({
    alerts,
    currentAccountId: STAFF2_ID,
    jobsById: { [jobId]: receivedJob },
    completedKeys: [`alert:${alertArrivedId}`],
  });
  assert.equal(feedCompletedByAlert[0].isCompleted, true);
  assert.equal(feedCompletedByAlert[0].isUnread, false);
  assert.equal(feedCompletedByAlert[0].message, 'Bạn đã nhận và hoàn tất đơn nhận hàng.');
  assert.equal(feedCompletedByAlert[1].isCompleted, false);

  // Marked completed by job key marks all alerts of that finished job completed
  const feedCompletedByJob = staffSosDuty.buildNormalStaffDeliveryFeed({
    alerts,
    currentAccountId: STAFF2_ID,
    jobsById: { [jobId]: receivedJob },
    completedKeys: [`job:${jobId}`],
  });
  assert.equal(feedCompletedByJob[0].isCompleted, true);
  assert.equal(feedCompletedByJob[0].isUnread, false);
  assert.equal(feedCompletedByJob[1].isCompleted, true);
  assert.equal(feedCompletedByJob[1].isUnread, false);
  assert.equal(feedCompletedByJob[1].message, 'Bạn đã nhận và hoàn tất đơn nhận hàng.');

  // 3. Static invariants on AlertScreen.tsx & deliveryNotificationStorage.ts
  const alertSrc = readWorkspaceFile('src/screens/main/AlertScreen.tsx');
  const storageSrc = readWorkspaceFile('src/screens/main/deliveryNotificationStorage.ts');

  assert.equal(storageSrc.includes('loadCompletedDeliveryNotificationKeys'), true);
  assert.equal(storageSrc.includes('saveCompletedDeliveryNotificationKeys'), true);
  assert.equal(alertSrc.includes('resolveDeliveryAlertServerAction'), true);
  assert.equal(alertSrc.includes('saveCompletedDeliveryNotificationKeys'), true);
  assert.equal(alertSrc.includes('completedKeys: completedDeliveryKeys'), true);
  const organizerSrc = readWorkspaceFile('src/screens/main/deliveryNotificationOrganizer.ts');
  assert.match(organizerSrc, /anyIsReceived && anyIsCompleted && !hasPendingClosingStep/);
  assert.equal(
    /if\s*\(\s*item\.status\s*!==\s*'RESOLVED'\s*&&\s*item\.status\s*!==\s*'CLOSED'\s*\)\s*\{\s*await\s+alertApi\.resolveAlert/.test(
      alertSrc
    ),
    false
  );
});

test('Nút Camera ở màn hình bản đồ chính chỉ hiện với Staff SOS', () => {
  const mapSrc = readWorkspaceFile('src/screens/main/MapScreen.tsx');
  assert.match(mapSrc, /evaluateStaffSosDutyAccess\(/);
  assert.match(mapSrc, /\{canViewRobotCamera && !activeRestrictedZone && \([\s\S]{0,600}setShowRobotMonitor\(true\)[\s\S]{0,600}>Camera</);
  assert.match(mapSrc, /visible=\{canViewRobotCamera && !activeRestrictedZone && showRobotMonitor\}/);
  assert.equal(mapSrc.includes('Nav2 SLAM'), false);
});

test('Tab Sự cố và IncidentScreen chỉ hiện với tài khoản có quyền trực SOS', () => {
  const navSrc = readWorkspaceFile('src/navigation/MainNavigator.tsx');
  const incidentSrc = readWorkspaceFile('src/screens/main/IncidentScreen.tsx');

  assert.match(
    navSrc,
    /\{sosDuty\.isSosDuty && \(\s*<Tab\.Screen[\s\S]*?name="Errors"[\s\S]*?component=\{IncidentScreen\}[\s\S]*?tabBarLabel:\s*'Sự cố'[\s\S]*?\)\}/
  );
  assert.match(incidentSrc, /evaluateStaffSosDutyAccess\(/);
  assert.match(incidentSrc, /if\s*\(!isSosDuty\)\s*\{\s*setIncidents\(\[\]\);[\s\S]*?return;\s*\}/);
  assert.match(incidentSrc, /if\s*\(!isSosDuty\)\s*\{\s*return null;\s*\}/);
});
