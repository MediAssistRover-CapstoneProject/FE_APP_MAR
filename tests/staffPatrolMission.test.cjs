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

const patrolHelper = loadTsModule('src/screens/main/staffPatrolMissionHelper.ts');

const SAMPLE_MAP = {
  mapId: '0eded2e1-8f51-425c-8b22-518459d42577',
  floorId: 'floor-1',
  mapCode: 'MAP_T1',
  mapName: 'Bản đồ Tầng 1',
  status: 'ACTIVE',
};

const SAMPLE_ROOMS = [
  { roomId: 'room-er', roomCode: 'P101', roomName: 'Phòng Cấp cứu', floorId: 'floor-1', active: true },
  { roomId: 'room-xray', roomCode: 'P102', roomName: 'Phòng X-quang', floorId: 'floor-1', active: true },
  { roomId: 'room-other-floor', roomCode: 'P201', roomName: 'Phòng Tầng 2', floorId: 'floor-2', active: true },
];

const SAMPLE_ENDPOINTS = [
  {
    endpointId: 'ep-er',
    mapId: SAMPLE_MAP.mapId,
    roomId: 'room-er',
    endpointCode: 'EP_ER',
    endpointName: 'Cửa Cấp cứu',
    endpointType: 'ROOM_ENTRANCE',
    xM: 1.5,
    yM: 2.0,
    yawRad: 0,
    active: true,
  },
  {
    endpointId: 'ep-xray-1',
    mapId: SAMPLE_MAP.mapId,
    roomId: 'room-xray',
    endpointCode: 'EP_XR_1',
    endpointName: 'Cửa chính X-quang',
    endpointType: 'ROOM_ENTRANCE',
    xM: 8.2,
    yM: 2.4,
    yawRad: 0,
    active: true,
  },
  {
    endpointId: 'ep-xray-2',
    mapId: SAMPLE_MAP.mapId,
    roomId: 'room-xray',
    endpointCode: 'EP_XR_2',
    endpointName: 'Cửa phụ X-quang',
    endpointType: 'ROOM_ENTRANCE',
    xM: 8.5,
    yM: 3.1,
    yawRad: 0,
    active: true,
  },
  {
    endpointId: 'ep-lobby',
    mapId: SAMPLE_MAP.mapId,
    roomId: null,
    endpointCode: 'EP_LOBBY',
    endpointName: 'Sảnh chờ trung tâm',
    endpointType: 'WAITING_AREA',
    xM: 4.5,
    yM: 7.0,
    yawRad: 1.57,
    active: true,
  },
  {
    endpointId: 'ep-charger',
    mapId: SAMPLE_MAP.mapId,
    roomId: null,
    endpointCode: 'EP_DOCK',
    endpointName: 'Trạm sạc chính',
    endpointType: 'CHARGER',
    xM: 0,
    yM: 0,
    yawRad: 0,
    active: true,
  },
];

test('1. buildStaffPatrolCheckpointCatalog loại bỏ chân sạc, gắn đúng phòng cùng tầng và hỗ trợ nhóm điểm đến', () => {
  const catalog = patrolHelper.buildStaffPatrolCheckpointCatalog({
    activeMap: SAMPLE_MAP,
    endpoints: SAMPLE_ENDPOINTS,
    rooms: SAMPLE_ROOMS,
    endpointGroups: [
      {
        endpointGroupId: 'grp-xray',
        mapId: SAMPLE_MAP.mapId,
        groupCode: 'GRP_XR',
        groupName: 'Nhóm cửa X-quang',
        roomId: 'room-xray',
        active: true,
      },
    ],
    groupMembers: [
      { endpointGroupId: 'grp-xray', endpointId: 'ep-xray-1', mapId: SAMPLE_MAP.mapId, sequenceNo: 1, active: true },
      { endpointGroupId: 'grp-xray', endpointId: 'ep-xray-2', mapId: SAMPLE_MAP.mapId, sequenceNo: 2, active: true },
    ],
  });

  assert.equal(catalog.some((c) => c.primaryEndpointId === 'ep-charger'), false);
  assert.equal(catalog.some((c) => c.targetMode === 'ENDPOINT_GROUP' && c.label === 'Phòng X-quang'), true);
  assert.equal(catalog.some((c) => c.primaryEndpointId === 'ep-er' && c.label === 'Phòng Cấp cứu'), true);
  assert.equal(catalog.some((c) => c.primaryEndpointId === 'ep-lobby' && c.label === 'Sảnh chờ trung tâm'), true);

  const sample = patrolHelper.pickQuickSampleCheckpoints(catalog, 3);
  assert.equal(sample.length, 3);
  assert.equal(new Set(sample.map((s) => s.id)).size, 3);
});

test('2. validateStaffPatrolDraft & prepareStaffPatrolAttempt kiểm tra ràng buộc và sinh payload chuẩn RBAC cho STAFF', () => {
  const catalog = patrolHelper.buildStaffPatrolCheckpointCatalog({
    activeMap: SAMPLE_MAP,
    endpoints: SAMPLE_ENDPOINTS,
    rooms: SAMPLE_ROOMS,
  });

  assert.match(
    patrolHelper.validateStaffPatrolDraft({
      mapId: SAMPLE_MAP.mapId,
      checkpoints: [catalog[0]],
      rounds: 1,
      speedMps: 0.25,
      priority: 'normal',
    }),
    /ít nhất 2 điểm/
  );

  const attempt = patrolHelper.prepareStaffPatrolAttempt(
    {
      mapId: SAMPLE_MAP.mapId,
      checkpoints: [catalog[0], catalog[1]],
      rounds: 2,
      speedMps: 0.25,
      priority: 'high',
      note: 'Kiểm tra ca trực đêm',
    },
    { batchId: 'b123', nowIso: '2026-11-29T06:00:00.000Z' }
  );

  assert.equal(attempt.stops.length, 4);
  assert.equal(attempt.stops[0].idempotencyKey, 'staff-patrol-b123-s1');
  assert.equal(attempt.stops[3].idempotencyKey, 'staff-patrol-b123-s4');
  assert.equal(attempt.stops[0].payload.priority, 80);
  // Đảm bảo không truyền robotId/navigationSessionId vốn bị chặn ADMIN-only trên BE
  assert.equal('robotId' in attempt.stops[0].payload, false);
  assert.equal('navigationSessionId' in attempt.stops[0].payload, false);
  assert.equal(attempt.stops[0].payload.data.patrol_mission, true);
  assert.equal(attempt.stops[0].payload.data.patrol_batch_id, 'b123');
  assert.equal(attempt.stops[0].payload.data.max_speed_mps, 0.25);
  assert.equal(attempt.stops[2].roundNumber, 2);
});

test('3. submitStaffPatrolAttempt gửi tuần tự FIFO và phục hồi an toàn sau lỗi mạng mà không tạo trùng đơn', async () => {
  const catalog = patrolHelper.buildStaffPatrolCheckpointCatalog({
    activeMap: SAMPLE_MAP,
    endpoints: SAMPLE_ENDPOINTS,
    rooms: SAMPLE_ROOMS,
  });

  const attempt = patrolHelper.prepareStaffPatrolAttempt(
    {
      mapId: SAMPLE_MAP.mapId,
      checkpoints: [catalog[0], catalog[1], catalog[2]],
      rounds: 1,
      speedMps: 0.25,
      priority: 'normal',
    },
    { batchId: 'retry-batch', nowIso: '2026-11-29T06:10:00.000Z' }
  );

  const createdKeys = [];
  const submittedIds = [];
  let failAtSecondSubmit = true;

  const mockApi = {
    async createNavigationRequest(payload, key) {
      createdKeys.push(key);
      const reqId = `req-${key}`;
      return {
        mapId: payload.mapId,
        targetMode: payload.targetMode,
        navigationMode: payload.navigationMode,
        passengerCount: 1,
        request: {
          serviceRequestId: reqId,
          requestCode: `CODE-${key}`,
          requestType: 'NAVIGATION',
          status: 'DRAFT',
          priority: payload.priority,
          requestedAt: '2026-11-29T06:10:01Z',
          requestDataJson: payload.data,
        },
      };
    },
    async submitServiceRequest(reqId) {
      if (failAtSecondSubmit && reqId.endsWith('s2')) {
        failAtSecondSubmit = false;
        const err = new Error('Mất kết nối tạm thời');
        err.status = 503;
        throw err;
      }
      submittedIds.push(reqId);
      return {
        serviceRequestId: reqId,
        status: 'QUEUED',
        requestType: 'NAVIGATION',
        requestedAt: '2026-11-29T06:10:02Z',
      };
    },
    async getServiceRequest(reqId) {
      return {
        serviceRequestId: reqId,
        status: 'QUEUED',
        requestType: 'NAVIGATION',
        requestedAt: '2026-11-29T06:10:02Z',
      };
    },
    async getJobs({ requestId }) {
      return {
        content: [
          {
            jobId: `job-${requestId}`,
            serviceRequestId: requestId,
            mapId: SAMPLE_MAP.mapId,
            status: 'QUEUED',
            priority: 50,
          },
        ],
      };
    },
  };

  await assert.rejects(() => patrolHelper.submitStaffPatrolAttempt(attempt, mockApi), /Mất kết nối/);
  // Điểm 1 đã hoàn tất, điểm 2 đã có requestId nhưng chưa submitted
  assert.equal(attempt.stops[0].submitted, true);
  assert.equal(attempt.stops[1].submitted, undefined);

  // Thử lại lần 2 -> không tạo lại điểm 1, hoàn tất điểm 2 và điểm 3 theo đúng thứ tự
  const completed = await patrolHelper.submitStaffPatrolAttempt(attempt, mockApi);
  assert.equal(completed.serviceRequests.length, 3);
  assert.equal(completed.jobs.length, 3);
  assert.deepEqual(submittedIds, [
    'req-staff-patrol-retry-batch-s1',
    'req-staff-patrol-retry-batch-s2',
    'req-staff-patrol-retry-batch-s3',
  ]);
});

test('4. aggregatePatrolMissions & cancelPatrolMission tổng hợp chính xác trạng thái Đang làm / Đang chờ / Đã làm xong và hủy điểm còn lại', async () => {
  const jobs = [
    {
      jobId: 'job-1',
      serviceRequestId: 'sr-1',
      mapId: SAMPLE_MAP.mapId,
      robotId: 'robot-1',
      jobCode: 'J01',
      status: 'SUCCEEDED',
      priority: 50,
      startedAt: '2026-11-29T06:00:10Z',
      endedAt: '2026-11-29T06:02:00Z',
      inputJson: {
        patrol_mission: true,
        patrol_batch_id: 'batch-active',
        patrol_title: 'Tuần tra Cấp cứu → X-quang → Sảnh',
        patrol_stop_index: 1,
        patrol_total_stops: 3,
        patrol_stop_label: 'Phòng Cấp cứu',
        patrol_stop_endpoint_id: 'ep-er',
        patrol_stop_x_m: 1.5,
        patrol_stop_y_m: 2.0,
        max_speed_mps: 0.25,
      },
    },
    {
      jobId: 'job-2',
      serviceRequestId: 'sr-2',
      mapId: SAMPLE_MAP.mapId,
      robotId: 'robot-1',
      jobCode: 'J02',
      status: 'RUNNING',
      priority: 50,
      startedAt: '2026-11-29T06:02:05Z',
      inputJson: {
        patrol_mission: true,
        patrol_batch_id: 'batch-active',
        patrol_title: 'Tuần tra Cấp cứu → X-quang → Sảnh',
        patrol_stop_index: 2,
        patrol_total_stops: 3,
        patrol_stop_label: 'Phòng X-quang',
        patrol_stop_endpoint_id: 'ep-xray-1',
        patrol_stop_x_m: 8.2,
        patrol_stop_y_m: 2.4,
        max_speed_mps: 0.25,
      },
    },
    {
      jobId: 'job-3',
      serviceRequestId: 'sr-3',
      mapId: SAMPLE_MAP.mapId,
      robotId: 'robot-1',
      jobCode: 'J03',
      status: 'QUEUED',
      priority: 50,
      inputJson: {
        patrol_mission: true,
        patrol_batch_id: 'batch-active',
        patrol_title: 'Tuần tra Cấp cứu → X-quang → Sảnh',
        patrol_stop_index: 3,
        patrol_total_stops: 3,
        patrol_stop_label: 'Sảnh chờ trung tâm',
        patrol_stop_endpoint_id: 'ep-lobby',
        patrol_stop_x_m: 4.5,
        patrol_stop_y_m: 7.0,
        max_speed_mps: 0.25,
      },
    },
    {
      jobId: 'job-done-1',
      serviceRequestId: 'sr-done-1',
      mapId: SAMPLE_MAP.mapId,
      robotId: 'robot-1',
      jobCode: 'J04',
      status: 'SUCCEEDED',
      priority: 50,
      endedAt: '2026-11-29T05:30:00Z',
      inputJson: {
        patrol_mission: true,
        patrol_batch_id: 'batch-done',
        patrol_title: 'Tuần tra ca sáng',
        patrol_stop_index: 1,
        patrol_total_stops: 1,
        patrol_stop_label: 'Phòng Cấp cứu',
      },
    },
  ];

  const summaries = patrolHelper.aggregatePatrolMissions({
    jobs,
    endpoints: SAMPLE_ENDPOINTS,
    rooms: SAMPLE_ROOMS,
  });

  assert.equal(summaries.length, 2);
  const runningMission = summaries[0];
  assert.equal(runningMission.missionId, 'batch-active');
  assert.equal(runningMission.overallStatus, 'RUNNING');
  assert.equal(runningMission.statusLabel, 'Đang làm');
  assert.equal(runningMission.completedStops, 1);
  assert.equal(runningMission.totalStops, 3);
  assert.equal(runningMission.activeStop.endpointId, 'ep-xray-1');
  assert.equal(runningMission.canCancel, true);

  const completedMission = summaries[1];
  assert.equal(completedMission.missionId, 'batch-done');
  assert.equal(completedMission.overallStatus, 'COMPLETED');
  assert.equal(completedMission.statusLabel, 'Đã làm xong');
  assert.equal(completedMission.progressPercent, 100);
  assert.equal(completedMission.canCancel, false);

  // Hủy nhiệm vụ đang chạy chỉ hủy điểm 2 (RUNNING) và điểm 3 (QUEUED), giữ nguyên điểm 1 (DONE)
  const cancelledReqs = [];
  const cancelRes = await patrolHelper.cancelPatrolMission(runningMission, {
    async cancelServiceRequest(id) {
      cancelledReqs.push(id);
      return { serviceRequestId: id, status: 'CANCELLED' };
    },
    async cancelJob() {
      throw new Error('Should cancel via serviceRequest first');
    },
  });
  assert.equal(cancelRes.cancelledCount, 2);
  assert.deepEqual(cancelledReqs, ['sr-2', 'sr-3']);
});

test('5. Static guards: StaffPatrolWorkspace, MissionScreen & MapScreen kết nối đầy đủ bản đồ live SSE và tách biệt khỏi Delivery', () => {
  const patrolUiSrc = readFile('src/components/patrol/StaffPatrolWorkspace.tsx');
  assert.match(patrolUiSrc, /BackendHospitalMap/);
  assert.match(patrolUiSrc, /StaffRobotRealtimeStream/);
  assert.match(patrolUiSrc, /JobRealtimeStream/);
  assert.match(patrolUiSrc, /submitStaffPatrolAttempt/);
  assert.match(patrolUiSrc, /aggregatePatrolMissions/);

  const missionSrc = readFile('src/screens/main/MissionScreen.tsx');
  assert.match(missionSrc, /StaffPatrolWorkspace/);
  assert.match(missionSrc, /!isPatrolJob\(j\)/);
  assert.match(missionSrc, /navigation\.navigate\('Home'\)/);

  const mapSrc = readFile('src/screens/main/MapScreen.tsx');
  assert.match(mapSrc, /patrol_mission/);
  assert.match(mapSrc, /onOpenStaffPatrol/);

  const patrolModalSrc = readFile('src/components/patrol/PatrolScheduleModal.tsx');
  assert.match(patrolModalSrc, /useSafeAreaInsets/);
  assert.match(patrolModalSrc, /height:\s*sheetHeight/);
  assert.match(patrolModalSrc, /submitStaffPatrolAttempt/);
});
