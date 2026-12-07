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

const scheduleHelper = loadTsModule('src/screens/main/patrolScheduleHelper.ts');
const patrolHelper = loadTsModule('src/screens/main/staffPatrolMissionHelper.ts', {
  './patrolScheduleHelper': scheduleHelper,
});

test('Staff sees server-published bindings even before facility names or map coordinates load', () => {
  const workflowId = '79b00965-df7f-4e10-b5c6-ebe7ebe3f72e';
  const refs = [{ endpoint_id: 'door' }, { endpoint_group_id: 'doors' }];
  const inputs = { map_id: 'map-a', checkpoints: refs, max_speed_mps: 0.225, patrol_repeat_count: 0 };
  const params = { staffView: true, activeMap: { mapId: 'map-a', status: 'ACTIVE' },
    publishedWorkflows: [], checkpointCatalog: [], endpoints: [],
    savedRoutes: [{ routeId: 'approved', workflowId, name: 'Tuyến của Admin', inputs }],
    schedules: [{ scheduleId: 'old', workflowId, inputTemplateJson: inputs }] };
  const flows = patrolHelper.buildAdminPatrolFlowCatalog(params);
  assert.deepEqual(flows.map(f => f.flowId), ['route:approved']);
  assert.equal(flows[0].checkpointCount, 2);
  const [prioritized] = patrolHelper.buildAdminPatrolFlowCatalog({ ...params,
    savedRoutes: [{ ...params.savedRoutes[0], priority: 0 }] });
  assert.equal(prioritized.lockedPriority, 0);
  assert.equal(patrolHelper.publishedWorkflowPriority({ defaultInputsJson: { priority: 8 } }), 8);
  assert.deepEqual(flows[0].stopLabels, ['Điểm dừng chưa có tên', 'Nhóm điểm chưa có tên']);
  assert.deepEqual(flows[0].fixedCheckpoints, []);
  assert.deepEqual(flows[0].savedInputs, inputs);
  for (const activeMap of [{ mapId: 'other', status: 'ACTIVE' }, { mapId: 'map-a', status: 'INACTIVE' }]) {
    assert.deepEqual(patrolHelper.buildAdminPatrolFlowCatalog({ ...params, activeMap }), []);
  }
  const bad = { ...inputs, checkpoints: [{ endpoint_id: 'door', endpoint_group_id: 'doors' }] };
  assert.deepEqual(patrolHelper.buildAdminPatrolFlowCatalog({ ...params,
    savedRoutes: [{ ...params.savedRoutes[0], inputs: bad }] }), []);
});

test('Staff map selection uses current server status even with an offline robot and a stale preferred map', () => {
  const maps = ['INACTIVE', 'ACTIVE', 'ARCHIVED', 'DRAFT', 'ACTIVE'].map((status, i) => ({ mapId: 'map-' + i, status }));
  const selection = patrolHelper.selectStaffPatrolMaps(maps, 'map-0');
  assert.deepEqual(selection.maps, [maps[1], maps[4]]);
  assert.equal(selection.selected, maps[1]);
  assert.equal(patrolHelper.selectStaffPatrolMaps(maps, 'map-4').selected, maps[4]);
  assert.equal(patrolHelper.selectStaffPatrolMaps([maps[0]], 'map-0').selected, null);
  assert.equal(patrolHelper.selectStaffPatrolMaps([], 'map-1').selected, null);
  const workflowId = '79b00965-df7f-4e10-b5c6-ebe7ebe3f72e';
  const params = { staffView: true, activeMap: selection.selected, publishedWorkflows: [], checkpointCatalog: [],
    savedRoutes: maps.map(map => ({ routeId: map.mapId, workflowId, inputs: { map_id: map.mapId, checkpoints: [{ endpoint_id: 'door' }] } })) };
  const flows = patrolHelper.buildAdminPatrolFlowCatalog(params);
  assert.deepEqual(flows.map(f => f.mapId), ['map-1']);
  assert.deepEqual(scheduleHelper.validateStaffAdminFlowSelection({ adminFlow: flows[0], maps: selection.maps,
    mapId: 'map-1', robotId: 'robot', robots: [{ robotId: 'robot', status: 'OFFLINE' }], timing: 'NOW' }), []);
});

test('Staff rechecks the exact approved route, active map and robot when creating, activating and retrying', async () => {
  const workflowId = '79b00965-df7f-4e10-b5c6-ebe7ebe3f72e';
  const inputs = { map_id: 'map-a', checkpoints: [{ endpoint_id: 'one' }, { endpoint_id: 'two' }] };
  const body = { workflowId, robotId: 'robot-a', scheduleCode: 'once', inputTemplateJson: inputs, priority: 5 };
  const attempt = { kind: 'schedule', key: 'once', code: 'once', workflowId, flowId: 'route:a', body };
  let routes = [{ routeId: 'a', workflowId, inputs: { checkpoints: inputs.checkpoints, map_id: 'map-a' } }];
  let grants = ['robot-a'];
  let fixedActive = true;
  let mapStatus = 'ACTIVE';
  const { verifyStaffPatrolAttempt, verifyStaffPatrolAccess } = loadTsModule('src/screens/main/staffPatrolAccess.ts', {
    '../../api/modules/facility.api': { facilityApi: { getMapDetail: async mapId => ({ mapId, status: mapStatus }) } },
    '../../api/modules/auth.api': { authApi: { getMe: async () => ({
      role: 'STAFF', accountId: 'staff-a', patrolScheduleRobotIds: grants,
    }) } },
    '../../api/modules/patrol.api': { patrolApi: {
      getPublishedPatrolRoutes: async () => routes,
      getPublishedWorkflowDetail: async () => ({ workflow: { workflowId, workflowCode: 'WF_PATROL_A',
        serviceType: 'PATROL', status: 'PUBLISHED', acceptsNewJobs: fixedActive, defaultInputsJson: { map_id: 'map-a' } } }),
    } },
    './staffPatrolMissionHelper': patrolHelper, './patrolScheduleHelper': scheduleHelper,
  });
  const check = saved => verifyStaffPatrolAttempt(attempt, 'staff-a', 'map-a', saved);
  await check();
  await assert.rejects(verifyStaffPatrolAttempt(attempt, 'staff-b', 'map-a'));
  await assert.rejects(verifyStaffPatrolAttempt(attempt, 'staff-a', 'map-b'));
  await assert.rejects(check({ ...body, robotId: 'robot-b' }));
  await assert.rejects(check({ ...body, priority: 0 }));
  const originals = routes;
  routes = [{ ...originals[0], priority: 8 }];
  await assert.rejects(check(), /ưu tiên/);
  await verifyStaffPatrolAttempt({ ...attempt, body: { ...body, priority: 8 } }, 'staff-a', 'map-a');
  routes = [{ ...originals[0], routeId: 'b' }];
  await assert.rejects(check());
  routes = [{ ...originals[0], inputs: { ...inputs, checkpoints: [...inputs.checkpoints].reverse() } }];
  await assert.rejects(check());
  routes = originals;
  const writes = [];
  const saved = { ...body, scheduleId: 'saved', status: 'PAUSED' };
  const deps = {
    findScheduleByCode: async () => null, getScheduleById: async () => saved,
    checkRetry: check,
    createSchedule: async () => { writes.push('create'); grants = []; return saved; },
    activateSchedule: async () => { writes.push('activate'); return { ...saved, status: 'ACTIVE' }; },
  };
  await assert.rejects(scheduleHelper.continuePatrolSubmission(attempt, deps));
  assert.deepEqual(writes, ['create']);
  grants = ['robot-a'];
  await scheduleHelper.continuePatrolSubmission({ ...attempt, scheduleId: saved.scheduleId }, deps);
  assert.deepEqual(writes, ['create', 'activate']);
  const fixed = { ...attempt, flowId: 'workflow:' + workflowId, body: { ...body, inputTemplateJson: {} } };
  await verifyStaffPatrolAttempt(fixed, 'staff-a', 'map-a');
  writes.length = 0;
  await assert.rejects(scheduleHelper.continuePatrolSubmission(attempt, {
    ...deps, createSchedule: async () => { writes.push('create'); mapStatus = 'INACTIVE'; return saved; },
  }), /không còn hoạt động/);
  assert.deepEqual(writes, ['create']);
  await assert.rejects(verifyStaffPatrolAccess(body, 'staff-a'), /không còn hoạt động/);
  await assert.rejects(verifyStaffPatrolAccess(fixed.body, 'staff-a'), /không còn hoạt động/);
  await assert.rejects(verifyStaffPatrolAttempt(fixed, 'staff-a', ''), /bản đồ/);
  mapStatus = 'ACTIVE';
  fixedActive = false;
  await assert.rejects(verifyStaffPatrolAttempt(fixed, 'staff-a', 'map-a'));
});

test('Staff báo thiếu API tuyến đã lưu và chỉ Admin gọi danh mục quản trị', async () => {
  const endpoints = loadTsModule('src/api/endpoints.ts');
  const calls = [];
  const { patrolApi, patrolRouteCatalogError } = loadTsModule('src/api/modules/patrol.api.ts', {
    '../endpoints': endpoints,
    '../client': {
      apiClient: {
        async get(url) {
          calls.push(url);
          if (url.startsWith('/patrol-routes/published')) throw { status: 404 };
          return { content: [{ routeId: 'admin-route-example' }], totalPages: 1 };
        },
      },
    },
  });
  await assert.rejects(patrolApi.getPublishedPatrolRoutes(), { status: 404 });
  assert.equal((await patrolApi.getPublishedPatrolRoutes(true))[0].routeId, 'admin-route-example');
  assert.deepEqual(calls, [
    '/patrol-routes/published?page=0&size=100',
    '/admin/patrol-routes?page=0&size=100',
  ]);
  assert.match(patrolRouteCatalogError({ status: 404 }), /chưa hỗ trợ tải tuyến/);
  assert.match(patrolRouteCatalogError({ status: 403 }), /chưa được.*cấp quyền/);
});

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

  // Tạm dừng (Pause) lưu lại đúng 2 chặng còn lại (điểm 2 & điểm 3), hiển thị trạng thái Tạm dừng, và Tiếp tục (Resume) chỉ gửi lại 2 chặng đó
  const pauseCancelledReqs = [];
  const pauseRes = await patrolHelper.pausePatrolMission(runningMission, {
    async cancelServiceRequest(id) {
      pauseCancelledReqs.push(id);
      return { serviceRequestId: id, status: 'CANCELLED' };
    },
    async cancelJob() {
      return {};
    },
  });
  assert.ok(pauseRes.pausedBatch);
  assert.equal(pauseRes.pausedBatch.remainingStops.length, 2);
  assert.equal(pauseRes.pausedBatch.remainingStops[0].stopNumber, 2);

  const pausedSummaries = patrolHelper.aggregatePatrolMissions({
    jobs: [
      jobs[0],
      { ...jobs[1], status: 'CANCELLED' },
      { ...jobs[2], status: 'CANCELLED' },
    ],
    endpoints: SAMPLE_ENDPOINTS,
    rooms: SAMPLE_ROOMS,
    pausedBatchesById: { 'batch-active': pauseRes.pausedBatch },
  });
  assert.equal(pausedSummaries[0].overallStatus, 'PAUSED');
  assert.equal(pausedSummaries[0].canResume, true);
  assert.equal(pausedSummaries[0].canCancel, true);

  const resumedStops = [];
  const resumeRes = await patrolHelper.resumePatrolMission(
    pausedSummaries[0],
    pauseRes.pausedBatch,
    {
      async createNavigationRequest(payload, key) {
        resumedStops.push({ stopIdx: payload.data.patrol_stop_index, key });
        return { request: { serviceRequestId: `resumed-${payload.data.patrol_stop_index}` } };
      },
      async submitServiceRequest(id) {
        return { serviceRequestId: id, status: 'QUEUED' };
      },
    }
  );
  assert.equal(resumeRes.resumedCount, 2);
  assert.deepEqual(
    resumedStops.map((r) => r.stopIdx),
    [2, 3]
  );

  // Workflow bị lỗi (NAV_ABORTED / RECOVERY_REQUIRED) hỗ trợ hủy sạch và xóa bỏ khỏi danh sách (dismissedMissionIds)
  const recoveryMission = patrolHelper.aggregatePatrolMissions({
    jobs: [
      {
        jobId: 'job-err-1',
        serviceRequestId: 'sr-err-1',
        mapId: SAMPLE_MAP.mapId,
        jobCode: 'JERR',
        status: 'RECOVERY_REQUIRED',
        priority: 50,
        failureReason: 'Step MOVE_TO_ENDPOINT failed: NAV_ABORTED',
        inputJson: {
          patrol_mission: true,
          patrol_batch_id: 'batch-err',
          patrol_title: 'Tuần tra 3 điểm: Phòng 01 → Phòng 02 → Phòng a',
          patrol_stop_index: 1,
          patrol_total_stops: 3,
          patrol_stop_label: 'Phòng 01',
        },
      },
    ],
    endpoints: SAMPLE_ENDPOINTS,
    rooms: SAMPLE_ROOMS,
  })[0];
  assert.equal(recoveryMission.overallStatus, 'ATTENTION');
  assert.equal(recoveryMission.canCancel, true);
  assert.equal(recoveryMission.canDismiss, true);

  const afterDismiss = patrolHelper.aggregatePatrolMissions({
    jobs: [
      {
        jobId: 'job-err-1',
        serviceRequestId: 'sr-err-1',
        mapId: SAMPLE_MAP.mapId,
        jobCode: 'JERR',
        status: 'FAILED',
        priority: 50,
        inputJson: {
          patrol_mission: true,
          patrol_batch_id: 'batch-err',
          patrol_stop_index: 1,
          patrol_total_stops: 3,
        },
      },
    ],
    dismissedMissionIds: ['batch-err'],
  });
  assert.equal(afterDismiss.length, 0);
});

test('5. buildAdminPatrolFlowCatalog chỉ lấy Workflow thật của Admin (bỏ WF_PATROL_TEMPLATE_* rỗng), lọc đúng map_id và ưu tiên chạy Workflow Job gốc', async () => {
  const catalog = patrolHelper.buildStaffPatrolCheckpointCatalog({
    activeMap: SAMPLE_MAP,
    endpoints: SAMPLE_ENDPOINTS,
    rooms: SAMPLE_ROOMS,
  });

  const publishedWorkflows = [
    {
      workflowId: 'wf-v3-3',
      workflowCode: 'WF_PATROL_TEMPLATE_V3_3',
      versionNo: 1,
      workflowName: 'Tuần tra 3 điểm',
      serviceType: 'PATROL',
      publishedAt: '2026-11-29T16:59:55Z',
    },
    {
      workflowId: 'wf-v3-4',
      workflowCode: 'WF_PATROL_TEMPLATE_V3_4',
      versionNo: 1,
      workflowName: 'Tuần tra 4 điểm',
      serviceType: 'PATROL',
      publishedAt: '2026-11-29T16:59:55Z',
    },
    {
      workflowId: 'wf-admin-active',
      workflowCode: 'WF_PATROL_ACTIVE_HASH01',
      versionNo: 1,
      workflowName: 'Tuần tra Hành lang Khoa 1',
      serviceType: 'PATROL',
      publishedAt: '2026-12-02T08:00:00Z',
    },
    {
      workflowId: 'wf-admin-old-map',
      workflowCode: 'WF_PATROL_54E6D31CE3E678D635C28638609FB845',
      versionNo: 1,
      workflowName: 'đi',
      serviceType: 'PATROL',
      publishedAt: '2026-12-01T08:52:12Z',
    },
  ];

  const workflowDetailsById = {
    'wf-v3-3': {
      workflow: {
        workflowId: 'wf-v3-3',
        workflowCode: 'WF_PATROL_TEMPLATE_V3_3',
        status: 'PUBLISHED',
        acceptsNewJobs: true,
        defaultInputsJson: { max_speed_mps: 0.25, patrol_repeat_count: 1 },
        inputUiJson: { patrol_template: { version: 3, checkpointCount: 3 } },
      },
      steps: [],
    },
    'wf-v3-4': {
      workflow: {
        workflowId: 'wf-v3-4',
        workflowCode: 'WF_PATROL_TEMPLATE_V3_4',
        status: 'PUBLISHED',
        acceptsNewJobs: true,
        defaultInputsJson: { max_speed_mps: 0.2, patrol_repeat_count: 2 },
        inputUiJson: { patrol_template: { version: 3, checkpointCount: 4 } },
      },
      steps: [],
    },
    'wf-admin-active': {
      workflow: {
        workflowId: 'wf-admin-active',
        workflowCode: 'WF_PATROL_ACTIVE_HASH01',
        workflowName: 'Tuần tra Hành lang Khoa 1',
        status: 'PUBLISHED',
        acceptsNewJobs: true,
        inputSchemaJson: {
          type: 'object',
          required: ['map_id'],
          properties: {
            map_id: { type: 'string' },
            patrol_repeat_count: { type: 'integer' },
          },
          additionalProperties: false,
        },
        defaultInputsJson: {
          map_id: SAMPLE_MAP.mapId,
          patrol_repeat_count: 3,
        },
        inputUiJson: {},
      },
      steps: [
        {
          stepId: 's1',
          stepTypeCode: 'MOVE',
          stepCode: 'MOVE_1',
          sequenceNo: 1,
          enabled: true,
          paramsJson: {
            mode: 'PATROL',
            map_id: SAMPLE_MAP.mapId,
            endpoint_id: 'ep-er',
            max_speed_mps: 0.22,
          },
        },
        {
          stepId: 's2',
          stepTypeCode: 'EXECUTE_SENSING',
          stepCode: 'SENSE_1',
          sequenceNo: 2,
          enabled: true,
          paramsJson: {
            window_sec: 12,
            sensing_type: 'PATROL_FALL',
            fall_detection: true,
          },
        },
        {
          stepId: 's3',
          stepTypeCode: 'MOVE',
          stepCode: 'MOVE_2',
          sequenceNo: 3,
          enabled: true,
          paramsJson: {
            mode: 'PATROL',
            map_id: SAMPLE_MAP.mapId,
            endpoint_id: 'ep-lobby',
            max_speed_mps: 0.22,
          },
        },
      ],
    },
    'wf-admin-old-map': {
      workflow: {
        workflowId: 'wf-admin-old-map',
        workflowCode: 'WF_PATROL_54E6D31CE3E678D635C28638609FB845',
        workflowName: 'đi',
        status: 'PUBLISHED',
        acceptsNewJobs: true,
        defaultInputsJson: {
          map_id: 'map-old-inactive',
          patrol_repeat_count: 3,
        },
        inputUiJson: {},
      },
      steps: [
        {
          stepId: 'old-1',
          stepTypeCode: 'MOVE',
          stepCode: 'MOVE_1',
          sequenceNo: 1,
          enabled: true,
          paramsJson: {
            mode: 'PATROL',
            map_id: 'map-old-inactive',
            endpoint_id: 'ep-old-1',
            max_speed_mps: 0.25,
          },
        },
        {
          stepId: 'old-2',
          stepTypeCode: 'MOVE',
          stepCode: 'MOVE_2',
          sequenceNo: 2,
          enabled: true,
          paramsJson: {
            mode: 'PATROL',
            map_id: 'map-old-inactive',
            endpoint_id: 'ep-old-2',
            max_speed_mps: 0.25,
          },
        },
      ],
    },
  };

  const schedules = [
    {
      scheduleId: 'sch-fixed-1',
      workflowId: 'wf-v3-3',
      scheduleCode: 'PATROL_NIGHT_SHIFT',
      scheduleName: 'Tuần tra ca đêm Khoa 1',
      scheduleType: 'CRON',
      timezone: 'Asia/Ho_Chi_Minh',
      status: 'ACTIVE',
      updatedAt: '2026-12-01T12:00:00Z',
      inputTemplateJson: {
        map_id: SAMPLE_MAP.mapId,
        checkpoints: [
          { endpoint_id: 'ep-er' },
          { endpoint_id: 'ep-xray-1' },
          { endpoint_id: 'ep-lobby' },
        ],
        patrol_repeat_count: 2,
        max_speed_mps: 0.2,
      },
    },
  ];

  const allEndpointsWithOldMap = [
    ...SAMPLE_ENDPOINTS,
    {
      endpointId: 'ep-old-1',
      mapId: 'map-old-inactive',
      endpointCode: 'OLD_A',
      endpointName: 'Điểm cũ A',
      endpointType: 'WAYPOINT',
      xM: 1,
      yM: 1,
      yawRad: 0,
      active: true,
    },
    {
      endpointId: 'ep-old-2',
      mapId: 'map-old-inactive',
      endpointCode: 'OLD_B',
      endpointName: 'Điểm cũ B',
      endpointType: 'WAYPOINT',
      xM: 2,
      yM: 2,
      yawRad: 0,
      active: true,
    },
  ];

  const adminFlows = patrolHelper.buildAdminPatrolFlowCatalog({
    activeMap: SAMPLE_MAP,
    publishedWorkflows,
    workflowDetailsById,
    schedules,
    checkpointCatalog: catalog,
    endpoints: allEndpointsWithOldMap,
  });

  // TUYỆT ĐỐI KHÔNG lấy WF_PATROL_TEMPLATE_V3_3 / V3_4 rỗng và KHÔNG lấy workflow của map-old-inactive!
  // Chỉ trả về đúng 2 Flow thật của Admin cho SAMPLE_MAP: wf-admin-active + sch-fixed-1
  assert.equal(adminFlows.length, 2);
  assert.equal(adminFlows[0].workflowCode, 'WF_PATROL_ACTIVE_HASH01');
  assert.equal(adminFlows[0].flowName, 'Tuần tra Hành lang Khoa 1');
  assert.equal(adminFlows[0].checkpointCount, 2);
  assert.equal(adminFlows[0].lockedRounds, 3);
  assert.equal(adminFlows[0].lockedSpeedMps, 0.22);
  assert.equal(adminFlows[0].fallDetectionEnabled, true);
  assert.equal(adminFlows[0].sensingWindowSec, 12);
  assert.equal(adminFlows[0].acceptsCheckpointsInput, false);

  assert.equal(adminFlows[1].flowName, 'Tuần tra ca đêm Khoa 1');
  assert.equal(adminFlows[1].lockedRounds, 2);
  assert.equal(adminFlows[1].lockedSpeedMps, 0.2);

  const otherMapParams = {
    activeMap: SAMPLE_MAP,
    publishedWorkflows,
    workflowDetailsById,
    maps: [
      SAMPLE_MAP,
      { mapId: 'map-old-inactive', mapName: 'Test tu quet TF 01-12', status: 'INACTIVE' },
    ],
  };
  assert.deepEqual(patrolHelper.listOtherMapAdminPatrolWorkflows(otherMapParams), []);
  const otherMapWfs = patrolHelper.listOtherMapAdminPatrolWorkflows({
    ...otherMapParams, maps: otherMapParams.maps.map(map => ({ ...map, status: 'ACTIVE' })),
  });
  assert.equal(otherMapWfs.length, 1);
  assert.equal(otherMapWfs[0].workflowName, 'đi');
  assert.equal(otherMapWfs[0].mapName, 'Test tu quet TF 01-12');
  assert.equal(otherMapWfs[0].mapStatus, 'ACTIVE');

  // Chặn nếu thiếu adminFlow khi requireAdminFlow = true
  assert.match(
    patrolHelper.validateStaffPatrolDraft(
      { mapId: SAMPLE_MAP.mapId },
      { requireAdminFlow: true }
    ),
    /Flow tuần tra có sẵn do Admin/
  );

  // 5a. Khi BE mở quyền POST /workflows/{id}/jobs -> chạy thẳng WORKFLOW_JOB gốc với inputs gọn theo schema
  let capturedWfCall = null;
  const directOutcome = await patrolHelper.dispatchStaffPatrolFlow({
    draft: {
      mapId: SAMPLE_MAP.mapId,
      adminFlow: adminFlows[0],
    },
    robotId: 'robot-1',
    navigationSessionId: 'nav-sess-1',
    api: {
      async createWorkflowJob(workflowId, payload, key) {
        capturedWfCall = { workflowId, payload, key };
        return { jobId: 'native-job-99', status: 'QUEUED' };
      },
      async createNavigationRequest() {
        throw new Error('Should not call navigation-requests when createWorkflowJob succeeds');
      },
      async submitServiceRequest() {
        throw new Error('Should not call submitServiceRequest');
      },
      async getServiceRequest() {
        return null;
      },
      async cancelServiceRequest() {
        return {};
      },
      async cancelJob() {
        return {};
      },
    },
  });
  assert.equal(directOutcome.mode, 'WORKFLOW_JOB');
  assert.equal(directOutcome.missionId, 'job:native-job-99');
  assert.equal(capturedWfCall.workflowId, 'wf-admin-active');
  assert.deepEqual(capturedWfCall.payload.inputs, {
    map_id: SAMPLE_MAP.mapId,
    patrol_repeat_count: 3,
  });

  // 5b. Không đổi luồng sang Navigation Request khi Workflow bị máy chủ từ chối quyền
  const fallbackNavPayloads = [];
  await assert.rejects(patrolHelper.dispatchStaffPatrolFlow({
    draft: {
      mapId: SAMPLE_MAP.mapId,
      adminFlow: adminFlows[0],
    },
    robotId: 'robot-1',
    api: {
      async createWorkflowJob() {
        const err = new Error('Forbidden');
        err.status = 403;
        throw err;
      },
      async createNavigationRequest(payload, key) {
        fallbackNavPayloads.push(payload);
        throw new Error('Không được đổi sang luồng Navigation Request.');
      },
    },
  }), (error) => error.status === 403);
  assert.equal(fallbackNavPayloads.length, 0);
});

test('6. Static guards: StaffPatrolWorkspace, PatrolScheduleModal, MissionScreen & StaffOnDutyPicker đồng bộ API tuần tra + đặt lịch hẹn và lọc người gửi khỏi người nhận', () => {
  const patrolUiSrc = readFile('src/components/patrol/StaffPatrolWorkspace.tsx');
  assert.match(patrolUiSrc, /BackendHospitalMap/);
  assert.match(patrolUiSrc, /StaffRobotRealtimeStream/);
  assert.match(patrolUiSrc, /JobRealtimeStream/);
  assert.match(patrolUiSrc, /listAdminPatrolTemplates/);
  assert.match(patrolUiSrc, /getPublishedPatrolWorkflows/);
  assert.match(patrolUiSrc, /continuePatrolSubmission/);
  assert.match(patrolUiSrc, /getRobotBatteryPolicy/);
  assert.match(patrolUiSrc, /getRobotChargers/);
  assert.match(patrolUiSrc, /returnRobotToCharger/);
  assert.match(patrolUiSrc, /actorRole:\s*currentUser\?\.role/);
  assert.match(patrolUiSrc, /PATROL_PRIORITY_PRESETS/);
  assert.match(patrolUiSrc, /Tuần tra luôn/);
  assert.match(patrolUiSrc, /Đặt lịch hẹn tuần tra/);
  assert.match(patrolUiSrc, /Asia\/Ho_Chi_Minh/);
  assert.match(patrolUiSrc, /activateSchedule/);
  assert.match(patrolUiSrc, /suspendPatrolJob/);
  assert.match(patrolUiSrc, /resumePatrolJob/);
  assert.match(patrolUiSrc, /patrolWaypoints=\{mapPatrolWaypoints\}/);
  assert.doesNotMatch(patrolUiSrc, /Xóa bỏ workflow lỗi/);
  assert.match(patrolUiSrc, /aggregatePatrolMissions/);
  assert.match(patrolUiSrc, /isAdmin\s*\?\s*patrolApi\.listAdminPatrolTemplates/);
  assert.match(patrolUiSrc, /schedules: isAdmin \? adminSchedules : \[\]/);
  assert.match(patrolUiSrc, /validateStaffAdminFlowSelection/);
  assert.match(patrolUiSrc, /prepareAdminFlowPatrolAttempt/);
  assert.match(patrolUiSrc, /showStaffRouteDetails/);
  assert.match(patrolUiSrc, /Tuyến có thể giao/);
  assert.match(patrolUiSrc, /Lượt tuần tra/);
  assert.match(patrolUiSrc, /Đã kết thúc/);
  assert.doesNotMatch(patrolUiSrc, /STAFF · Chờ cấp quyền/);
  assert.doesNotMatch(patrolUiSrc, /\\`|\\\$\{/);

  const missionSrc = readFile('src/screens/main/MissionScreen.tsx');
  assert.match(missionSrc, /StaffPatrolWorkspace/);
  assert.match(missionSrc, /!isPatrolJob\(j\)/);
  assert.match(missionSrc, /navigation\.navigate\('Home'\)/);
  assert.match(missionSrc, /excludeAccountId=\{currentSenderAccount\?\.accountId \|\| user\?\.accountId\}/);

  const pickerSrc = readFile('src/components/staff/StaffOnDutyPicker.tsx');
  assert.match(pickerSrc, /excludeAccountId/);

  const patrolModalSrc = readFile('src/components/patrol/PatrolScheduleModal.tsx');
  assert.match(patrolModalSrc, /useSafeAreaInsets/);
  assert.match(patrolModalSrc, /height:\s*sheetHeight/);
  assert.match(patrolModalSrc, /isAdmin\s*\?\s*patrolApi\.listAdminPatrolTemplates/);
  assert.match(patrolModalSrc, /schedules: isAdmin \? schedules : \[\]/);
  assert.match(patrolModalSrc, /validateStaffAdminFlowSelection/);
  assert.match(patrolModalSrc, /prepareAdminFlowPatrolAttempt/);
  assert.match(patrolModalSrc, /showStaffRouteDetails/);
  assert.match(patrolModalSrc, /Tuyến có thể giao/);
  assert.match(patrolModalSrc, /!selectedStaffFlow \|\| !selectedDispatchRobot/);
  assert.doesNotMatch(patrolModalSrc, /STAFF · Chờ cấp quyền/);
  assert.doesNotMatch(patrolModalSrc, /\\`|\\\$\{/);
  assert.match(patrolModalSrc, /PATROL_PRIORITY_PRESETS/);
  assert.match(patrolModalSrc, /continuePatrolSubmission/);
  assert.doesNotMatch(patrolModalSrc, /allowImmediateScheduleFallback/);
  assert.match(patrolModalSrc, /actorRole:\s*userRole/);
});

test('7. API Tuần tra & Đặt lịch hẹn: mẫu /templates, priority 0–10, patrol_repeat_count=0 liên tục, schedules Asia/Ho_Chi_Minh + activate', async () => {
  const wfUuid3 = '14bb4c72-ef30-4f25-a3b2-bc57b7f44369';
  const wfUuid4 = '79b00965-df7f-4e10-b5c6-ebe7ebe3f72e';

  const counts = scheduleHelper.listPublishedTemplateCounts(
    [{ workflowId: wfUuid4, workflowCode: 'WF_PATROL_TEMPLATE_V3_4', serviceType: 'PATROL', status: 'PUBLISHED' }],
    [{ workflowId: wfUuid3, checkpointCount: 3, available: true }]
  );
  assert.deepEqual(counts, [3, 4]);
  assert.equal(
    scheduleHelper.resolvePatrolTemplateWorkflowId({
      checkpointCount: 3,
      adminTemplates: [{ workflowId: wfUuid3, checkpointCount: 3, available: true }],
      workflows: [],
    }),
    wfUuid3
  );

  // Kiểm tra ràng buộc priority 0..10
  const invalidPrioErrors = scheduleHelper.validatePatrolDraft(
    {
      mapId: SAMPLE_MAP.mapId,
      robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f',
      checkpointCount: 3,
      checkpoints: [
        { key: '1', targetType: 'endpoint', endpointId: 'ep-er', endpointGroupId: '' },
        { key: '2', targetType: 'endpoint', endpointId: 'ep-xray-1', endpointGroupId: '' },
        { key: '3', targetType: 'endpoint', endpointId: 'ep-lobby', endpointGroupId: '' },
      ],
      repeatCount: 0, // 0 = chạy liên tục
      maxSpeedMps: 0.25,
      priority: 15, // vượt quá 10 -> báo lỗi
      timing: 'NOW',
      startsAtIso: '2026-12-03T12:00:00Z',
      intervalSec: 3600,
      cronExpression: '0 0 7 * * *',
      timezone: 'Asia/Ho_Chi_Minh',
    },
    {
      maps: [SAMPLE_MAP],
      robots: [{ robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f', status: 'IDLE' }],
      endpoints: SAMPLE_ENDPOINTS.map((e) => ({ ...e, accessible: true })),
      groups: [],
      groupMembers: [],
      rooms: SAMPLE_ROOMS,
      workflows: [],
    }
  );
  assert.equal(invalidPrioErrors.some((e) => e.includes('0 đến 10')), true);

  // Kiểm tra inputs chuẩn: mỗi checkpoint chỉ gửi đúng 1 trong 2 trường endpoint_id hoặc endpoint_group_id, patrol_repeat_count=0 chạy liên tục
  const nowAttempt = scheduleHelper.preparePatrolAttempt({
    draft: {
      mapId: SAMPLE_MAP.mapId,
      robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f',
      checkpointCount: 3,
      checkpoints: [
        { key: '1', targetType: 'endpoint', endpointId: 'ep-er', endpointGroupId: '' },
        { key: '2', targetType: 'group', endpointId: '', endpointGroupId: 'grp-xray' },
        { key: '3', targetType: 'endpoint', endpointId: 'ep-lobby', endpointGroupId: '' },
      ],
      repeatCount: 0,
      maxSpeedMps: 0.25,
      priority: 8,
      timing: 'NOW',
      startsAtIso: '2026-12-03T12:00:00Z',
      intervalSec: 3600,
      cronExpression: '0 0 7 * * *',
      timezone: 'Asia/Ho_Chi_Minh',
    },
    workflowId: wfUuid3,
    navigationSessionId: '00000000-0000-4000-8000-000000000099',
  });

  assert.equal(nowAttempt.kind, 'job');
  assert.equal(nowAttempt.body.priority, 8);
  assert.equal(nowAttempt.body.inputs.patrol_repeat_count, 0);
  assert.deepEqual(nowAttempt.body.inputs.checkpoints, [
    { endpoint_id: 'ep-er' },
    { endpoint_group_id: 'grp-xray' },
    { endpoint_id: 'ep-lobby' },
  ]);

  // Kiểm tra Đặt lịch POST /schedules + POST /schedules/{id}/activate với timezone Asia/Ho_Chi_Minh
  const scheduleAttempt = scheduleHelper.preparePatrolAttempt({
    draft: {
      mapId: SAMPLE_MAP.mapId,
      robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f',
      checkpointCount: 3,
      checkpoints: [
        { key: '1', targetType: 'endpoint', endpointId: 'ep-er', endpointGroupId: '' },
        { key: '2', targetType: 'endpoint', endpointId: 'ep-xray-1', endpointGroupId: '' },
        { key: '3', targetType: 'endpoint', endpointId: 'ep-lobby', endpointGroupId: '' },
      ],
      repeatCount: 2,
      maxSpeedMps: 0.25,
      priority: 6,
      timing: 'CRON',
      startsAtIso: '2026-12-04T00:00:00Z',
      intervalSec: 3600,
      cronExpression: '0 0 7 * * *',
      timezone: 'Asia/Ho_Chi_Minh',
      scheduleName: 'Tuần tra sáng Khoa 1',
    },
    workflowId: wfUuid3,
  });

  assert.equal(scheduleAttempt.kind, 'schedule');
  assert.equal(scheduleAttempt.body.timezone, 'Asia/Ho_Chi_Minh');
  assert.equal(scheduleAttempt.body.priority, 6);
  assert.equal(scheduleAttempt.body.robotId, '0e3f1083-2546-4f45-8004-5eda5cb75a6f');
  assert.equal(scheduleAttempt.body.inputTemplateJson.patrol_repeat_count, 2);

  // Staff đặt lịch: không gửi cứng robotId để BE tự chọn phiên robot lúc chạy (ScheduleServiceImpl.java:271)
  const staffScheduleAttempt = scheduleHelper.preparePatrolAttempt({
    draft: {
      mapId: SAMPLE_MAP.mapId,
      robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f',
      checkpointCount: 3,
      checkpoints: [
        { key: '1', targetType: 'endpoint', endpointId: 'ep-er', endpointGroupId: '' },
        { key: '2', targetType: 'endpoint', endpointId: 'ep-xray-1', endpointGroupId: '' },
        { key: '3', targetType: 'endpoint', endpointId: 'ep-lobby', endpointGroupId: '' },
      ],
      repeatCount: 1,
      maxSpeedMps: 0.25,
      priority: 5,
      timing: 'ONCE',
      startsAtIso: '2026-12-04T00:00:00Z',
      intervalSec: 3600,
      cronExpression: '0 0 7 * * *',
      timezone: 'Asia/Ho_Chi_Minh',
    },
    workflowId: wfUuid3,
    actorRole: 'STAFF',
  });
  assert.equal(staffScheduleAttempt.kind, 'schedule');
  assert.equal('robotId' in staffScheduleAttempt.body, false);

  let activatedId = null;
  const schOutcome = await scheduleHelper.continuePatrolSubmission(scheduleAttempt, {
    async findJobByKey() {
      return null;
    },
    async createJob() {
      throw new Error('unexpected');
    },
    async getScheduleById() {
      throw new Error('unexpected');
    },
    async findScheduleByCode() {
      return null;
    },
    async createSchedule(body) {
      return {
        scheduleId: 'sch-new-01',
        workflowId: body.workflowId,
        scheduleCode: body.scheduleCode,
        scheduleName: body.scheduleName,
        scheduleType: body.scheduleType,
        timezone: body.timezone,
        status: 'PAUSED',
      };
    },
    async activateSchedule(id) {
      activatedId = id;
      return {
        scheduleId: id,
        workflowId: wfUuid3,
        scheduleCode: scheduleAttempt.code,
        scheduleName: 'Tuần tra sáng Khoa 1',
        scheduleType: 'CRON',
        timezone: 'Asia/Ho_Chi_Minh',
        status: 'ACTIVE',
      };
    },
  });
  assert.equal(schOutcome.kind, 'schedule');
  assert.equal(activatedId, 'sch-new-01');
  assert.equal(schOutcome.schedule.status, 'ACTIVE');

  // Máy chủ từ chối quyền thì không đổi lệnh tuần tra thành lịch ONCE để né kiểm soát quyền.
  let fallbackScheduleCalls = 0;
  await assert.rejects(() => scheduleHelper.continuePatrolSubmission(nowAttempt, {
    async findJobByKey() {
      const e = new Error('Forbidden');
      e.status = 403;
      throw e;
    },
    async createJob() {
      throw new Error('Không được gọi khi tra cứu trả 403.');
    },
    async getScheduleById() {
      throw new Error('Không được đổi job thành lịch ONCE.');
    },
    async findScheduleByCode() {
      throw new Error('Không được đổi job thành lịch ONCE.');
    },
    async createSchedule() {
      fallbackScheduleCalls += 1;
      throw new Error('Không được đổi job thành lịch ONCE.');
    },
    async activateSchedule() {
      throw new Error('Không được đổi job thành lịch ONCE.');
    },
  }), (error) => error.status === 403);
  assert.equal(fallbackScheduleCalls, 0);
});

test('8. Staff chỉ chọn workflow tuần tra của Admin (patrol_definition & fixed WF_PATROL_*), giữ cấu hình tuyến cố định và gửi robot đã được cấp quyền', () => {
  const wfFixedId = '79b00965-df7f-4e10-b5c6-ebe7ebe3f72e';
  const catalog = patrolHelper.buildStaffPatrolCheckpointCatalog({
    activeMap: SAMPLE_MAP,
    endpoints: SAMPLE_ENDPOINTS.map((e) => ({ ...e, accessible: true })),
    rooms: SAMPLE_ROOMS,
    endpointGroups: [
      {
        endpointGroupId: 'grp-xray',
        mapId: SAMPLE_MAP.mapId,
        groupCode: 'GRP_XRAY',
        groupName: 'Nhóm X-Quang',
        roomId: 'room-xray',
        active: true,
      },
    ],
    groupMembers: [
      {
        endpointGroupId: 'grp-xray',
        mapId: SAMPLE_MAP.mapId,
        endpointId: 'ep-xray-1',
        sequenceNo: 1,
        active: true,
      },
      {
        endpointGroupId: 'grp-xray',
        mapId: SAMPLE_MAP.mapId,
        endpointId: 'ep-xray-2',
        sequenceNo: 2,
        active: true,
      },
    ],
  });

  const adminFlows = patrolHelper.buildAdminPatrolFlowCatalog({
    activeMap: SAMPLE_MAP,
    publishedWorkflows: [
      {
        workflowId: wfFixedId,
        workflowCode: 'WF_PATROL_V2_CONT',
        workflowName: 'Tuần tra liên tục Cấp cứu - XQuang',
        serviceType: 'PATROL',
        status: 'PUBLISHED',
      },
    ],
    workflowDetailsById: {
      [wfFixedId]: {
        workflow: {
          workflowId: wfFixedId,
          workflowCode: 'WF_PATROL_V2_CONT',
          workflowName: 'Tuần tra liên tục Cấp cứu - XQuang',
          serviceType: 'PATROL',
          status: 'PUBLISHED',
          acceptsNewJobs: true,
          inputSchemaJson: {
            type: 'object',
            properties: {
              map_id: { type: 'string' },
              patrol_repeat_count: { type: 'integer' },
            },
          },
          inputUiJson: {
            patrol_definition: {
              mapId: SAMPLE_MAP.mapId,
              repeatCount: 0,
              maxSpeedMps: 0.25,
              checkpoints: [
                { endpointId: 'ep-er' },
                { endpointGroupId: 'grp-xray' },
              ],
            },
          },
        },
        steps: [
          {
            stepId: 'st-1',
            sequenceNo: 1,
            stepTypeCode: 'MOVE',
            paramsJson: { max_speed_mps: 0.25 },
            enabled: true,
          },
        ],
      },
    },
    schedules: [],
    checkpointCatalog: catalog,
    endpoints: SAMPLE_ENDPOINTS.map((e) => ({ ...e, accessible: true })),
  });

  assert.equal(adminFlows.length, 1);
  assert.equal(adminFlows[0].repeatCountSetting, 0);
  assert.equal(adminFlows[0].acceptsCheckpointsInput, false);
  assert.equal(adminFlows[0].checkpointCount, 2);

  // Chưa chọn workflow Admin -> báo lỗi rõ ràng
  const missingFlowErrors = scheduleHelper.validateStaffAdminFlowSelection({
    adminFlow: null,
    mapId: SAMPLE_MAP.mapId,
    robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f',
    priority: 5,
    timing: 'NOW',
    startsAtIso: '2026-12-04T09:00:00Z',
    intervalSec: 3600,
    cronExpression: '0 0 7 * * *',
    timezone: 'Asia/Ho_Chi_Minh',
    maps: [SAMPLE_MAP],
    robots: [{ robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f', status: 'IDLE' }],
  });
  assert.equal(missingFlowErrors.length > 0, true);

  // Hợp lệ khi đã chọn workflow Admin
  const validErrors = scheduleHelper.validateStaffAdminFlowSelection({
    adminFlow: adminFlows[0],
    mapId: SAMPLE_MAP.mapId,
    robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f',
    priority: 7,
    timing: 'ONCE',
    startsAtIso: '2099-12-04T09:00:00Z',
    intervalSec: 3600,
    cronExpression: '0 0 7 * * *',
    timezone: 'Asia/Ho_Chi_Minh',
    maps: [SAMPLE_MAP],
    robots: [{ robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f', status: 'IDLE' }],
    nowMs: Date.parse('2026-12-04T08:00:00Z'),
  });
  assert.deepEqual(validErrors, []);

  // Staff chạy ngay bằng một lượt lịch có thời hạn.
  const fixedNowAttempt = scheduleHelper.prepareAdminFlowPatrolAttempt({
    adminFlow: adminFlows[0],
    mapId: SAMPLE_MAP.mapId,
    robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f',
    priority: 7,
    timing: 'NOW',
    startsAtIso: '2099-12-04T09:00:00Z',
    intervalSec: 3600,
    cronExpression: '0 0 7 * * *',
    timezone: 'Asia/Ho_Chi_Minh',
    navigationSessionId: '00000000-0000-4000-8000-000000000099',
    actorRole: 'STAFF',
  });
  assert.equal(fixedNowAttempt.kind, 'schedule');
  assert.equal(fixedNowAttempt.runImmediately, true);
  assert.equal(fixedNowAttempt.body.scheduleType, 'ONCE');
  assert.equal(fixedNowAttempt.body.misfirePolicy, 'FIRE_ONCE');
  assert.equal(Date.parse(fixedNowAttempt.body.endsAt) - Date.parse(fixedNowAttempt.body.startsAt), 300_000);
  assert.equal(fixedNowAttempt.body.robotId, '0e3f1083-2546-4f45-8004-5eda5cb75a6f');
  assert.deepEqual(fixedNowAttempt.body.inputTemplateJson, {});
  assert.equal(fixedNowAttempt.body.priority, 5); // No published priority on this legacy workflow.

  // Staff đặt lịch workflow cố định kèm robot được cấp quyền.
  const fixedStaffSchedule = scheduleHelper.prepareAdminFlowPatrolAttempt({
    adminFlow: adminFlows[0],
    mapId: SAMPLE_MAP.mapId,
    robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f',
    priority: 6,
    timing: 'ONCE',
    startsAtIso: '2099-12-04T09:00:00Z',
    intervalSec: 3600,
    cronExpression: '0 0 7 * * *',
    timezone: 'Asia/Ho_Chi_Minh',
    actorRole: 'STAFF',
  });
  assert.equal(fixedStaffSchedule.kind, 'schedule');
  assert.equal(fixedStaffSchedule.body.robotId, '0e3f1083-2546-4f45-8004-5eda5cb75a6f');
  assert.equal(fixedStaffSchedule.body.timezone, 'Asia/Ho_Chi_Minh');
  assert.deepEqual(fixedStaffSchedule.body.inputTemplateJson, {});

  // Admin đặt lịch template-backed flow đã khóa sẵn tuyến -> vẫn giữ checkpoints + robotId
  const adminLockedSchedule = scheduleHelper.prepareAdminFlowPatrolAttempt({
    adminFlow: {
      ...adminFlows[0],
      acceptsCheckpointsInput: true,
    },
    mapId: SAMPLE_MAP.mapId,
    robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f',
    priority: 8,
    timing: 'CRON',
    startsAtIso: '2099-12-04T09:00:00Z',
    intervalSec: 3600,
    cronExpression: '0 0 7 * * *',
    timezone: 'Asia/Ho_Chi_Minh',
    actorRole: 'ADMIN',
  });
  assert.equal(adminLockedSchedule.kind, 'schedule');
  assert.equal(adminLockedSchedule.body.robotId, '0e3f1083-2546-4f45-8004-5eda5cb75a6f');
  assert.equal(adminLockedSchedule.body.inputTemplateJson.patrol_repeat_count, 0);
  assert.deepEqual(adminLockedSchedule.body.inputTemplateJson.checkpoints, [
    { endpoint_id: 'ep-er' },
    { endpoint_group_id: 'grp-xray' },
  ]);
});

test('Staff hẹn các kiểu lịch trên tuyến đã xuất bản bằng robot được cấp quyền', () => {
  const flow = {
    workflowId: '79b00965-df7f-4e10-b5c6-ebe7ebe3f72e',
    flowName: 'Tuần tra khoa',
    mapId: SAMPLE_MAP.mapId,
    checkpointCount: 1,
    repeatCountSetting: 0,
    lockedRounds: 1,
    lockedSpeedMps: 0.25,
    lockedPriority: 0,
    fixedCheckpoints: [{ targetMode: 'ENDPOINT', endpointId: 'door', primaryEndpointId: 'door' }],
  };
  const base = {
    adminFlow: flow, mapId: flow.mapId, maps: [SAMPLE_MAP], robots: [{ robotId: 'robot-a' }], robotId: 'robot-a',
    actorRole: 'STAFF', priority: 9, startsAtIso: '2030-01-31T22:30:00.000Z',
    intervalSec: 300, cronExpression: scheduleHelper.dailyPatrolCron('06:45'),
    timezone: 'Asia/Ho_Chi_Minh', nowMs: Date.UTC(2026, 0, 1),
  };
  for (const timing of ['NOW', 'ONCE', 'INTERVAL', 'CRON']) {
    for (const published of [0, 8, 10, undefined]) {
      const attempt = scheduleHelper.prepareAdminFlowPatrolAttempt({
        ...base, timing, adminFlow: { ...flow, lockedPriority: published },
      });
      assert.equal(attempt.body.priority, published ?? 5);
    }
    assert.ok(scheduleHelper.validateStaffAdminFlowSelection({ ...base, robots: [], timing })
      .some(error => error.includes('cấp quyền')));
  }
  for (const timing of ['ONCE', 'INTERVAL', 'CRON']) {
    const draft = { ...base, timing };
    assert.deepEqual(scheduleHelper.validateStaffAdminFlowSelection(draft), []);
    const attempt = scheduleHelper.prepareAdminFlowPatrolAttempt(draft);
    assert.equal(attempt.body.workflowId, flow.workflowId);
    assert.equal(attempt.body.priority, 0);
    assert.equal(attempt.body.scheduleType, timing);
    assert.equal(attempt.body.timezone, 'Asia/Ho_Chi_Minh');
    assert.equal(attempt.body.startsAt, base.startsAtIso);
    assert.equal(attempt.body.intervalSec, timing === 'INTERVAL' ? 300 : undefined);
    assert.equal(attempt.body.cronExpression, timing === 'CRON' ? '0 45 6 * * *' : undefined);
    assert.equal(attempt.body.robotId, 'robot-a');
    assert.equal('navigationSessionId' in attempt.body, false);
    assert.deepEqual(attempt.body.inputTemplateJson, {});
    scheduleHelper.checkStaffPatrolRetry(attempt, [flow], flow.mapId);
    assert.throws(() => scheduleHelper.checkStaffPatrolRetry(attempt, [], flow.mapId));
    assert.throws(() => scheduleHelper.checkStaffPatrolRetry({
      ...attempt, body: { ...attempt.body, inputTemplateJson: { checkpoints: ['other'] } },
    }, [flow], flow.mapId));
  }
});

test('Giờ Việt Nam trên màn hình và thời điểm gửi lên máy chủ khớp nhau', () => {
  const date = new Date('2030-01-31T22:30:00.000Z');
  assert.equal(scheduleHelper.formatPatrolStart(date), '01/02/2030 05:30');
  assert.equal(scheduleHelper.parsePatrolStart('01/02/2030 05:30'), date.toISOString());
  assert.equal(scheduleHelper.parsePatrolStart('29/02/2028 00:00'), '2028-02-28T17:00:00.000Z');
  for (const invalid of ['31/02/2030 07:00', '01/01/2030 24:00', '01/01/2030 08:60', '']) {
    assert.equal(scheduleHelper.parsePatrolStart(invalid), '');
  }
  assert.equal(scheduleHelper.dailyPatrolCron('23:59'), '0 59 23 * * *');
  assert.equal(scheduleHelper.dailyPatrolCron('24:00'), '');
  assert.equal(scheduleHelper.dailyPatrolCron('07:75'), '');
  assert.equal(scheduleHelper.formatScheduleRecurrenceVi({scheduleType: 'CRON', cronExpression: '0 45 6 * * *'}), 'Hằng ngày lúc 06:45');
});

test('Tuyến Admin ghé đúng cửa ngay cả khi cửa đó cũng là điểm chính của nhóm', () => {
  const endpoint = SAMPLE_ENDPOINTS.find((ep) => ep.endpointId === 'ep-xray-1');
  const group = { targetMode: 'ENDPOINT_GROUP', endpointGroupId: 'grp-xray', primaryEndpointId: endpoint.endpointId };
  const summary = { workflowId: 'wf', workflowName: 'Tuần tra', serviceType: 'PATROL' };
  const workflow = {
    ...summary, status: 'PUBLISHED', acceptsNewJobs: true,
    defaultInputsJson: { map_id: SAMPLE_MAP.mapId, checkpoints: [{ endpoint_id: endpoint.endpointId }, { endpoint_group_id: 'grp-xray' }] },
    inputSchemaJson: { properties: { checkpoints: {} } },
  };
  const [flow] = patrolHelper.buildAdminPatrolFlowCatalog({
    activeMap: SAMPLE_MAP, publishedWorkflows: [summary],
    workflowDetailsById: { wf: { workflow, steps: [] } },
    checkpointCatalog: [group], endpoints: [endpoint],
  });
  assert.deepEqual(flow.fixedCheckpoints.map(cp => cp.targetMode), ['ENDPOINT', 'ENDPOINT_GROUP']);
  assert.equal(flow.fixedCheckpoints[0].endpointId, endpoint.endpointId);
});

test('Hai tuyến Admin cùng workflow giữ đúng inputs và chạy bằng API lịch Staff', async () => {
  const workflowId = '79b00965-df7f-4e10-b5c6-ebe7ebe3f72e';
  const inputs = {
    map_id: SAMPLE_MAP.mapId,
    checkpoints: [{ endpoint_id: 'ep-lobby' }, { endpoint_id: 'ep-er' }],
    patrol_repeat_count: 0,
    max_speed_mps: 0.225,
  };
  const routes = [
    { routeId: 'route-a', workflowId, name: 'Tuyến A', inputs: { ...inputs, patrol_repeat_count: 2 } },
    { routeId: 'route-b', workflowId, name: 'Tuyến B', inputs },
  ];
  const flows = patrolHelper.buildAdminPatrolFlowCatalog({
    activeMap: SAMPLE_MAP, publishedWorkflows: [], savedRoutes: routes, checkpointCatalog: [], endpoints: SAMPLE_ENDPOINTS,
  });
  assert.deepEqual(flows.map(flow => flow.flowName), ['Tuyến A', 'Tuyến B']);
  assert.equal(flows[0].repeatCountSetting, 2);
  assert.equal(flows[0].lockedRounds, 2);
  assert.equal(flows[1].repeatCountSetting, 0);
  assert.equal(flows[1].lockedRounds, 1);
  const attempt = scheduleHelper.prepareAdminFlowPatrolAttempt({
    adminFlow: flows[1], mapId: SAMPLE_MAP.mapId, robotId: 'robot-b', timing: 'NOW', actorRole: 'STAFF',
    timezone: 'Asia/Ho_Chi_Minh', idempotencyUuid: 'once-test', nowMs: Date.UTC(2026, 0, 1),
  });
  scheduleHelper.checkStaffPatrolRetry(attempt, flows, SAMPLE_MAP.mapId);
  const calls = [];
  const schedule = await scheduleHelper.continuePatrolSubmission(attempt, {
    findJobByKey: async () => assert.fail('Staff không gọi API job Admin'),
    createJob: async () => assert.fail('Staff không gọi API job Admin'),
    findScheduleByCode: async () => null,
    createSchedule: async (body) => {
      calls.push('create');
      assert.equal(body.robotId, 'robot-b');
      assert.deepEqual(body.inputTemplateJson, inputs);
      return { scheduleId: 'once-a', status: 'PAUSED' };
    },
    activateSchedule: async (id) => {
      calls.push('activate');
      return { scheduleId: id, status: 'ACTIVE' };
    },
  });
  assert.equal(schedule.kind, 'schedule');
  assert.deepEqual(calls, ['create', 'activate']);
});

test('WF_PATROL_V2 patrol_definition có endpointId đi kèm endpointGroupId vẫn hiện cho Staff và Admin', () => {
  const workflowId = '8b1d45a6-1a64-480b-9b7a-3d21b0c9f112';
  const catalog = patrolHelper.buildStaffPatrolCheckpointCatalog({
    activeMap: SAMPLE_MAP,
    endpoints: SAMPLE_ENDPOINTS.map((e) => ({ ...e, accessible: true })),
    rooms: SAMPLE_ROOMS,
    endpointGroups: [
      {
        endpointGroupId: 'grp-xray',
        mapId: SAMPLE_MAP.mapId,
        groupCode: 'GRP_XRAY',
        groupName: 'Nhóm X-Quang',
        roomId: 'room-xray',
        active: true,
      },
    ],
    groupMembers: [
      {
        endpointGroupId: 'grp-xray',
        mapId: SAMPLE_MAP.mapId,
        endpointId: 'ep-xray-1',
        sequenceNo: 1,
        active: true,
      },
      {
        endpointGroupId: 'grp-xray',
        mapId: SAMPLE_MAP.mapId,
        endpointId: 'ep-xray-2',
        sequenceNo: 2,
        active: true,
      },
    ],
  });

  const v2Summary = {
    workflowId,
    workflowCode: 'WF_PATROL_V2_ABC123',
    workflowName: 'Tuần tra V2 nhóm phòng',
    serviceType: 'PATROL',
    status: 'PUBLISHED',
  };
  const v2Detail = {
    workflow: {
      ...v2Summary,
      status: 'PUBLISHED',
      acceptsNewJobs: true,
      defaultInputsJson: { map_id: SAMPLE_MAP.mapId, patrol_repeat_count: 2 },
      inputUiJson: {
        patrol_definition: {
          name: 'Tuần tra V2 nhóm phòng',
          mapId: SAMPLE_MAP.mapId,
          repeatCount: 2,
          maxSpeedMps: 0.25,
          // BE PatrolWorkflowService.Checkpoint luôn gửi @NotNull endpointId cùng endpointGroupId
          checkpoints: [
            { endpointId: 'ep-er', sensingType: 'PATROL_FALL', endpointGroupId: null },
            { endpointId: 'ep-xray-1', sensingType: 'PATROL_FALL', endpointGroupId: 'grp-xray' },
          ],
        },
        patrol_group_exhaustion: 'SKIP_CHECKPOINT',
      },
    },
    steps: [
      {
        stepId: 's-grp-move',
        stepTypeCode: 'MOVE',
        stepCode: 'GROUP_2_MOVE',
        sequenceNo: 5,
        enabled: true,
        paramsJson: { mode: 'PATROL', max_speed_mps: 0.25 },
        inputMappingJson: { map_id: SAMPLE_MAP.mapId, endpoint_id: { $ref: '/outputs/GROUP_2_SELECT/data/endpoint_id' } },
      },
    ],
  };

  // Staff với danh mục đầy đủ -> resolve đúng điểm đơn + ENDPOINT_GROUP
  const staffFlows = patrolHelper.buildAdminPatrolFlowCatalog({
    activeMap: SAMPLE_MAP,
    publishedWorkflows: [v2Summary],
    workflowDetailsById: { [workflowId]: v2Detail },
    checkpointCatalog: catalog,
    endpoints: SAMPLE_ENDPOINTS,
    staffView: true,
  });
  assert.equal(staffFlows.length, 1);
  assert.equal(staffFlows[0].flowId, `workflow:${workflowId}`);
  assert.deepEqual(
    staffFlows[0].fixedCheckpoints.map((cp) => [cp.targetMode, cp.endpointGroupId || cp.endpointId]),
    [['ENDPOINT', 'ep-er'], ['ENDPOINT_GROUP', 'grp-xray']]
  );

  // Staff khi danh mục phòng/nhóm chưa kịp tải -> vẫn hiện tuyến để chọn chạy
  const preloadedStaffFlows = patrolHelper.buildAdminPatrolFlowCatalog({
    activeMap: SAMPLE_MAP,
    publishedWorkflows: [v2Summary],
    workflowDetailsById: { [workflowId]: v2Detail },
    checkpointCatalog: [],
    endpoints: [],
    staffView: true,
  });
  assert.equal(preloadedStaffFlows.length, 1);
  assert.deepEqual(preloadedStaffFlows[0].stopLabels, ['Điểm dừng chưa có tên', 'Nhóm điểm chưa có tên']);

  // Admin view cũng hiện tuyến V2
  const adminFlows = patrolHelper.buildAdminPatrolFlowCatalog({
    activeMap: SAMPLE_MAP,
    publishedWorkflows: [v2Summary],
    workflowDetailsById: { [workflowId]: v2Detail },
    checkpointCatalog: catalog,
    endpoints: SAMPLE_ENDPOINTS,
    staffView: false,
  });
  assert.equal(adminFlows.length, 1);
});

test('extractAdminPatrolWorkflowMapId hỗ trợ đủ patrol_definition, defaultInputsJson và MOVE inputMappingJson', () => {
  assert.equal(
    patrolHelper.extractAdminPatrolWorkflowMapId({
      workflow: { inputUiJson: { patrol_definition: { map_id: 'map-snake' } } },
      steps: [],
    }),
    'map-snake'
  );
  assert.equal(
    patrolHelper.extractAdminPatrolWorkflowMapId({
      workflow: { defaultInputsJson: { mapId: 'map-camel' } },
      steps: [],
    }),
    'map-camel'
  );
  assert.equal(
    patrolHelper.extractAdminPatrolWorkflowMapId({
      workflow: {},
      steps: [
        {
          stepTypeCode: 'MOVE',
          enabled: true,
          paramsJson: { mode: 'PATROL' },
          inputMappingJson: { map_id: 'map-mapping' },
        },
      ],
    }),
    'map-mapping'
  );
});

test('Chạy tuần tra ngay cho Staff xác minh song song và bắt job mới ngay để mở SSE', async () => {
  const workflowId = '79b00965-df7f-4e10-b5c6-ebe7ebe3f72e';
  const mapId = 'map-a';
  const inputs = { map_id: mapId, checkpoints: [{ endpoint_id: 'one' }, { endpoint_id: 'two' }] };
  const body = { workflowId, robotId: 'robot-a', scheduleCode: 'once', inputTemplateJson: inputs, priority: 5 };

  let inFlight = 0;
  let maxConcurrent = 0;
  let grants = ['robot-a'];
  let routesError = null;
  const track = (fn) => async (...args) => {
    inFlight += 1;
    maxConcurrent = Math.max(maxConcurrent, inFlight);
    try {
      await new Promise((r) => setTimeout(r, 25));
      return await fn(...args);
    } finally {
      inFlight -= 1;
    }
  };

  const { verifyStaffPatrolAccess } = loadTsModule('src/screens/main/staffPatrolAccess.ts', {
    '../../api/modules/facility.api': {
      facilityApi: { getMapDetail: track(async (id) => ({ mapId: id, status: 'ACTIVE' })) },
    },
    '../../api/modules/auth.api': {
      authApi: {
        getMe: track(async () => ({
          role: 'STAFF',
          accountId: 'staff-a',
          patrolScheduleRobotIds: grants,
        })),
      },
    },
    '../../api/modules/patrol.api': {
      patrolApi: {
        getPublishedPatrolRoutes: track(async () => {
          if (routesError) throw routesError;
          return [{ routeId: 'a', workflowId, inputs }];
        }),
        getPublishedWorkflowDetail: track(async () => ({
          workflow: {
            workflowId,
            workflowCode: 'WF_PATROL_A',
            serviceType: 'PATROL',
            status: 'PUBLISHED',
            acceptsNewJobs: true,
            defaultInputsJson: { map_id: mapId },
          },
        })),
      },
    },
    './staffPatrolMissionHelper': patrolHelper,
    './patrolScheduleHelper': scheduleHelper,
  });

  await verifyStaffPatrolAccess(body, 'staff-a', 'route:a', mapId, 5);
  assert.ok(maxConcurrent >= 2, `Expected concurrent HTTP reads (>=2), got ${maxConcurrent}`);

  // Profile grant error takes precedence even when routes fetch fails concurrently
  grants = [];
  routesError = new Error('network error');
  await assert.rejects(
    verifyStaffPatrolAccess(body, 'staff-a', 'route:a', mapId, 5),
    /chưa được cấp quyền tuần tra/
  );

  // findSpawnedPatrolJobForSchedule matches scheduleId first and safely falls back to recent open patrol job
  const submittedAtMs = Date.UTC(2026, 11, 7, 3, 0, 0);
  const watch = {
    scheduleId: 'sch-now',
    workflowId,
    robotId: 'robot-a',
    submittedAtMs,
    expiresAtMs: submittedAtMs + scheduleHelper.IMMEDIATE_PATROL_POLL_WINDOW_MS,
  };
  const oldCompleted = {
    jobId: 'job-old',
    workflowId,
    robotId: 'robot-a',
    status: 'SUCCEEDED',
    queuedAt: new Date(submittedAtMs - 60_000).toISOString(),
  };
  const otherRobot = {
    jobId: 'job-other-robot',
    workflowId,
    robotId: 'robot-b',
    status: 'QUEUED',
    queuedAt: new Date(submittedAtMs + 1_000).toISOString(),
  };
  const matchedBySchedule = {
    jobId: 'job-exact',
    scheduleId: 'sch-now',
    workflowId,
    robotId: 'robot-a',
    status: 'RUNNING',
  };
  assert.equal(
    scheduleHelper.findSpawnedPatrolJobForSchedule([oldCompleted, otherRobot, matchedBySchedule], watch)?.jobId,
    'job-exact'
  );

  const fallbackOpen = {
    jobId: 'job-fallback',
    workflowId,
    robotId: 'robot-a',
    status: 'QUEUED',
    queuedAt: new Date(submittedAtMs + 2_000).toISOString(),
  };
  assert.equal(
    scheduleHelper.findSpawnedPatrolJobForSchedule([oldCompleted, otherRobot, fallbackOpen], watch)?.jobId,
    'job-fallback'
  );
  assert.equal(scheduleHelper.findSpawnedPatrolJobForSchedule([oldCompleted, otherRobot], watch), null);

  // Static guards for fast burst-polling + Staff SSE tab wiring
  const wsSrc = readFile('src/components/patrol/StaffPatrolWorkspace.tsx');
  assert.match(wsSrc, /IMMEDIATE_PATROL_POLL_INTERVAL_MS/);
  assert.match(wsSrc, /findSpawnedPatrolJobForSchedule/);
  assert.doesNotMatch(wsSrc, /scheduleApi\.getScheduleDetail\(id,\s*true\)/);

  const modalSrc = readFile('src/components/patrol/PatrolScheduleModal.tsx');
  assert.match(modalSrc, /IMMEDIATE_PATROL_POLL_INTERVAL_MS/);
  assert.match(modalSrc, /findSpawnedPatrolJobForSchedule/);
  assert.match(modalSrc, /getPatrolJobDetail\(targetJobId,\s*isAdmin\)/);
  assert.match(modalSrc, /if \(immediate\)[\s\S]{0,600}setTab\('live'\)/);
});

test('aggregatePatrolMissions cập nhật chuẩn 0/3 -> 1/3 -> 2/3 -> 3/3 cho WF_PATROL_TEMPLATE_V5 và WF_PATROL_V2_* (nhóm điểm + lịch cố định)', () => {
  const wfV5Id = 'wf-v5-id';
  const wfFixedV2Id = 'wf-fixed-v2-id';
  const mapId = SAMPLE_MAP.mapId;
  const groups = [
    { endpointGroupId: 'grp-xray', mapId, roomId: 'room-xray', groupCode: 'GRP_XR', groupName: 'Nhóm X-quang', active: true },
  ];
  const groupMembers = [
    { endpointGroupId: 'grp-xray', endpointId: 'ep-xray-1', mapId, sequenceNo: 1, active: true },
    { endpointGroupId: 'grp-xray', endpointId: 'ep-xray-2', mapId, sequenceNo: 2, active: true },
  ];

  const v5Job = {
    jobId: 'job-v5-route',
    workflowId: wfV5Id,
    workflowCode: 'WF_PATROL_TEMPLATE_V5',
    mapId,
    robotId: 'robot-1',
    jobCode: 'JPAT1',
    status: 'RUNNING',
    priority: 5,
    queuedAt: '2026-12-07T07:10:00Z',
    inputJson: {
      map_id: mapId,
      checkpoints: [
        { endpoint_id: 'ep-er' },
        { endpoint_group_id: 'grp-xray' },
        { endpoint_id: 'ep-lobby' },
      ],
      patrol_repeat_count: 1,
    },
  };

  // Stage 1/3: Điểm 1 DONE, đang tới điểm 2 (nhóm điểm Phòng X-quang), điểm 3 Chưa tới
  const summaryStage1 = patrolHelper.aggregatePatrolMissions({
    jobs: [v5Job],
    jobDetailsById: {
      [v5Job.jobId]: {
        job: { ...v5Job, selectedJobStepId: 'st-m2' },
        steps: [
          { jobStepId: 'st-c1', stepCodeSnapshot: 'CHECKPOINT_1', stepTypeSnapshot: 'CHECK_CONDITION', status: 'SUCCEEDED', executionSequenceNo: 1 },
          { jobStepId: 'st-m1', stepCodeSnapshot: 'MOVE_1', stepTypeSnapshot: 'MOVE', status: 'SUCCEEDED', executionSequenceNo: 2, endedAt: '2026-12-07T07:11:00Z', resolvedInputsJson: { endpoint_id: 'ep-er' } },
          { jobStepId: 'st-c2', stepCodeSnapshot: 'CHECKPOINT_2', stepTypeSnapshot: 'CHECK_CONDITION', status: 'SUCCEEDED', executionSequenceNo: 3 },
          { jobStepId: 'st-m2', stepCodeSnapshot: 'GROUP_2_MOVE', stepTypeSnapshot: 'MOVE', status: 'RUNNING', executionSequenceNo: 4, startedAt: '2026-12-07T07:11:02Z', resolvedInputsJson: { endpoint_id: 'ep-xray-1' } },
        ],
        patrol: { round: 1, repeatCount: 1 },
      },
    },
    workflowDetailsById: {
      [wfV5Id]: { workflow: { workflowId: wfV5Id, workflowCode: 'WF_PATROL_TEMPLATE_V5', workflowName: 'Tuyến 3 điểm', defaultInputsJson: { patrol_repeat_count: 1 } } },
    },
    endpoints: SAMPLE_ENDPOINTS,
    rooms: SAMPLE_ROOMS,
    endpointGroups: groups,
    groupMembers,
  })[0];

  assert.equal(summaryStage1.completedStops, 1);
  assert.equal(summaryStage1.totalStops, 3);
  assert.equal(summaryStage1.jobId, v5Job.jobId);
  assert.match(summaryStage1.statusDetail, /1\/3 điểm/);
  assert.equal(summaryStage1.stops[0].status, 'DONE');
  assert.equal(summaryStage1.stops[0].statusLabel, 'Đã hoàn thành');
  assert.equal(summaryStage1.stops[1].status, 'RUNNING');
  assert.equal(summaryStage1.stops[1].label, 'Phòng X-quang');
  assert.equal(summaryStage1.stops[1].xM, 8.2);
  assert.equal(summaryStage1.stops[2].status, 'QUEUED');
  assert.equal(summaryStage1.stops[2].statusLabel, 'Chưa tới');

  // Stage 2/3: Điểm 1 & 2 DONE (qua SENSE/MOVE), đang tới điểm 3
  const summaryStage2 = patrolHelper.aggregatePatrolMissions({
    jobs: [v5Job],
    jobDetailsById: {
      [v5Job.jobId]: {
        job: { ...v5Job, selectedJobStepId: 'st-m3' },
        steps: [
          { jobStepId: 'st-m1', stepCodeSnapshot: 'MOVE_1', stepTypeSnapshot: 'MOVE', status: 'SUCCEEDED', executionSequenceNo: 1, resolvedInputsJson: { endpoint_id: 'ep-er' } },
          { jobStepId: 'st-m2', stepCodeSnapshot: 'GROUP_2_MOVE', stepTypeSnapshot: 'MOVE', status: 'SUCCEEDED', executionSequenceNo: 2, resolvedInputsJson: { endpoint_id: 'ep-xray-2' } },
          { jobStepId: 'st-m3', stepCodeSnapshot: 'MOVE_3', stepTypeSnapshot: 'MOVE', status: 'RUNNING', executionSequenceNo: 3, resolvedInputsJson: { endpoint_id: 'ep-lobby' } },
        ],
        patrol: { round: 1, repeatCount: 1 },
      },
    },
    workflowDetailsById: {
      [wfV5Id]: { workflow: { workflowId: wfV5Id, workflowCode: 'WF_PATROL_TEMPLATE_V5', workflowName: 'Tuyến 3 điểm', defaultInputsJson: { patrol_repeat_count: 1 } } },
    },
    endpoints: SAMPLE_ENDPOINTS,
    rooms: SAMPLE_ROOMS,
    endpointGroups: groups,
    groupMembers,
  })[0];
  assert.equal(summaryStage2.completedStops, 2);
  assert.equal(summaryStage2.totalStops, 3);
  assert.match(summaryStage2.statusDetail, /2\/3 điểm/);
  assert.equal(summaryStage2.stops[1].status, 'DONE');
  assert.equal(summaryStage2.stops[2].status, 'RUNNING');

  // Fixed workflow WF_PATROL_V2_* từ lịch hẹn (inputJson rỗng {}) vẫn tách đủ 3 điểm & 2/3 DONE
  const fixedScheduleJob = {
    jobId: 'job-fixed-v2',
    workflowId: wfFixedV2Id,
    workflowCode: 'WF_PATROL_V2_FIXED',
    mapId,
    robotId: 'robot-1',
    jobCode: 'JPAT2',
    status: 'RUNNING',
    priority: 5,
    queuedAt: '2026-12-07T07:15:00Z',
    inputJson: {},
  };
  const fixedWfDetail = {
    workflow: {
      workflowId: wfFixedV2Id,
      workflowCode: 'WF_PATROL_V2_FIXED',
      workflowName: 'Tuyến cố định 3 điểm',
      defaultInputsJson: { map_id: mapId, patrol_repeat_count: 1 },
      inputUiJson: {
        patrol_definition: {
          mapId,
          checkpoints: [
            { endpointId: 'ep-er' },
            { endpointId: 'ep-xray-1', endpointGroupId: 'grp-xray' },
            { endpointId: 'ep-lobby' },
          ],
        },
      },
    },
    steps: [
      { stepCode: 'MOVE_1', stepTypeCode: 'MOVE', sequenceNo: 1, enabled: true },
      { stepCode: 'SENSE_1', stepTypeCode: 'EXECUTE_SENSING', sequenceNo: 2, enabled: true },
      { stepCode: 'GROUP_2_MOVE', stepTypeCode: 'MOVE', sequenceNo: 3, enabled: true },
      { stepCode: 'SENSE_2', stepTypeCode: 'EXECUTE_SENSING', sequenceNo: 4, enabled: true },
      { stepCode: 'MOVE_3', stepTypeCode: 'MOVE', sequenceNo: 5, enabled: true },
      { stepCode: 'SENSE_3', stepTypeCode: 'EXECUTE_SENSING', sequenceNo: 6, enabled: true },
    ],
  };
  const fixedSummary = patrolHelper.aggregatePatrolMissions({
    jobs: [fixedScheduleJob],
    jobDetailsById: {
      [fixedScheduleJob.jobId]: {
        job: { ...fixedScheduleJob, selectedJobStepId: 'fx-m3' },
        steps: [
          { jobStepId: 'fx-m1', stepCodeSnapshot: 'MOVE_1', stepTypeSnapshot: 'MOVE', status: 'SUCCEEDED', executionSequenceNo: 1 },
          { jobStepId: 'fx-s1', stepCodeSnapshot: 'SENSE_1', stepTypeSnapshot: 'EXECUTE_SENSING', status: 'SUCCEEDED', executionSequenceNo: 2 },
          { jobStepId: 'fx-m2', stepCodeSnapshot: 'GROUP_2_MOVE', stepTypeSnapshot: 'MOVE', status: 'SUCCEEDED', executionSequenceNo: 3, resolvedInputsJson: { endpoint_id: 'ep-xray-1' } },
          { jobStepId: 'fx-s2', stepCodeSnapshot: 'SENSE_2', stepTypeSnapshot: 'EXECUTE_SENSING', status: 'SUCCEEDED', executionSequenceNo: 4 },
          { jobStepId: 'fx-m3', stepCodeSnapshot: 'MOVE_3', stepTypeSnapshot: 'MOVE', status: 'RUNNING', executionSequenceNo: 5, resolvedInputsJson: { endpoint_id: 'ep-lobby' } },
        ],
        patrol: { round: 1, repeatCount: 1 },
      },
    },
    workflowDetailsById: { [wfFixedV2Id]: fixedWfDetail },
    endpoints: SAMPLE_ENDPOINTS,
    rooms: SAMPLE_ROOMS,
    endpointGroups: groups,
    groupMembers,
  })[0];
  assert.equal(fixedSummary.totalStops, 3);
  assert.equal(fixedSummary.completedStops, 2);
  assert.equal(fixedSummary.stops[0].status, 'DONE');
  assert.equal(fixedSummary.stops[1].status, 'DONE');
  assert.equal(fixedSummary.stops[2].status, 'RUNNING');

  // Static guards cho UI đồng bộ tiến độ tuần tra 0/3..3/3
  const wsSrc = readFile('src/components/patrol/StaffPatrolWorkspace.tsx');
  assert.match(wsSrc, /effectiveSelectedMissionId/);
  assert.match(wsSrc, /shouldPollActivePatrolDetail/);
  assert.match(wsSrc, /endpointGroups,\s*groupMembers,\s*savedRoutes/);
  const modalSrc = readFile('src/components/patrol/PatrolScheduleModal.tsx');
  assert.match(modalSrc, /workflowDetail:\s*monitoredWorkflowDetail/);
  assert.match(modalSrc, /completedCpCount/);
});
