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

const patrolHelper = loadTsModule('src/screens/main/patrolScheduleHelper.ts');
const jobStream = loadTsModule('src/components/patrol/jobStateStream.ts');

test('1. pickBestPatrolTemplate ưu tiên mẫu V2 mới nhất (WF_PATROL_TEMPLATE_V2_3) hơn V1 từ cả workflowCode lẫn inputUiJson', () => {
  const workflows = [
    {
      workflowId: 'a006e752-eee2-4367-99eb-0a8f492be53e',
      workflowCode: 'WF_PATROL_TEMPLATE_V1_3',
      versionNo: 1,
      workflowName: 'Tuần tra 3 điểm',
      serviceType: 'PATROL',
      publishedAt: '2026-11-26T09:26:32Z',
    },
    {
      workflowId: '3ab8e382-2117-4b4d-8e86-154d48e914dd',
      workflowCode: 'WF_PATROL_TEMPLATE_V2_3',
      versionNo: 1,
      workflowName: 'Tuần tra 3 điểm',
      serviceType: 'PATROL',
      publishedAt: '2026-11-27T10:39:05Z',
    },
  ];

  const picked = patrolHelper.pickBestPatrolTemplate(workflows, 3);
  assert.equal(picked.workflowId, '3ab8e382-2117-4b4d-8e86-154d48e914dd');
  assert.deepEqual(patrolHelper.listPublishedTemplateCounts(workflows), [3]);
});

test('2. filterPatrolRoomPairGroups, buildPatrolTemplateInputs và validatePatrolDraft hỗ trợ né cửa đóng (EndpointGroup) & lịch ONCE/INTERVAL/CRON', () => {
  const mapId = '0eded2e1-8f51-425c-8b22-518459d42577';
  const roomId = '4486b1a2-65be-4744-b2d5-d1f16d4533c9';
  const groupId = 'a3e6d5d4-a7e8-4e78-bdda-5d017c10c5a0';
  const ep1 = '6389e6b3-8627-4eb4-aa50-5c603411da8f';
  const ep2 = '2c28f84c-efc8-4619-b210-3f5b8545f9e4';
  const ep3 = '11111111-2222-4333-8444-555555555555';
  const ep4 = '22222222-3333-4444-8555-666666666666';

  const catalog = {
    maps: [{ mapId, mapName: 'Tầng 1', status: 'ACTIVE' }],
    robots: [{ robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f', robotCode: 'mar-v1', status: 'IDLE', currentMapId: mapId }],
    rooms: [{ roomId, roomName: 'Phòng X-quang', active: true }],
    endpoints: [
      { endpointId: ep1, mapId, roomId, endpointCode: 'XQ_1', endpointName: 'Cửa chính X-quang', endpointType: 'WAYPOINT', xM: 1, yM: 1, yawRad: 0, active: true, accessible: true },
      { endpointId: ep2, mapId, roomId, endpointCode: 'XQ_2', endpointName: 'Cửa phụ X-quang', endpointType: 'WAYPOINT', xM: 2, yM: 1, yawRad: 0, active: true, accessible: true },
      { endpointId: ep3, mapId, roomId: null, endpointCode: 'HALL_A', endpointName: 'Hành lang A', endpointType: 'WAYPOINT', xM: 3, yM: 2, yawRad: 1.57, active: true, accessible: true },
      { endpointId: ep4, mapId, roomId: null, endpointCode: 'PARK_1', endpointName: 'Điểm đỗ mặc định', endpointType: 'PARK', xM: 0, yM: 0, yawRad: 0, active: true, accessible: true },
    ],
    groups: [
      {
        endpointGroupId: groupId,
        mapId,
        roomId,
        groupCode: 'XQUANG_DESTINATIONS',
        groupName: 'Điểm đến phòng X-quang',
        selectionPolicy: 'PRIORITY',
        allowFallback: true,
        fallbackRadiusM: 0.75,
        fallbackTrigger: 'ON_PATH_UNAVAILABLE',
        active: true,
      },
    ],
    groupMembers: [
      { endpointGroupId: groupId, endpointId: ep1, mapId, sequenceNo: 1, active: true },
      { endpointGroupId: groupId, endpointId: ep2, mapId, sequenceNo: 2, active: true },
    ],
    workflows: [],
  };

  const validGroups = patrolHelper.filterPatrolRoomPairGroups(
    catalog.groups,
    catalog.groupMembers,
    catalog.endpoints,
    catalog.rooms,
    mapId
  );
  assert.equal(validGroups.length, 1);
  assert.match(validGroups[0].label, /Cửa chính X-quang → Cửa phụ X-quang/);

  const nowMs = Date.parse('2026-11-27T15:00:00Z');
  const draft = {
    mapId,
    robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f',
    checkpointCount: 3,
    checkpoints: [
      { key: '1', targetType: 'group', endpointId: '', endpointGroupId: groupId },
      { key: '2', targetType: 'endpoint', endpointId: ep3, endpointGroupId: '' },
      { key: '3', targetType: 'endpoint', endpointId: ep4, endpointGroupId: '' },
    ],
    repeatCount: 2,
    maxSpeedMps: 0.25,
    timing: 'CRON',
    startsAtIso: '2026-11-27T16:00:00Z',
    intervalSec: 3600,
    cronExpression: '0 0 7 * * *',
    timezone: 'Asia/Ho_Chi_Minh',
  };

  assert.deepEqual(patrolHelper.validatePatrolDraft(draft, catalog, nowMs), []);
  assert.deepEqual(patrolHelper.buildPatrolTemplateInputs(draft), {
    map_id: mapId,
    checkpoints: [
      { endpoint_group_id: groupId },
      { endpoint_id: ep3 },
      { endpoint_id: ep4 },
    ],
    patrol_repeat_count: 2,
    max_speed_mps: 0.25,
  });

  // 5-field cron must be rejected (Spring Cron requires 6 fields)
  const badCronErrs = patrolHelper.validatePatrolDraft(
    { ...draft, cronExpression: '0 7 * * *' },
    catalog,
    nowMs
  );
  assert.ok(badCronErrs.some((e) => e.includes('6 trường')));

  // Interval < 60s must be rejected
  const badIntervalErrs = patrolHelper.validatePatrolDraft(
    { ...draft, timing: 'INTERVAL', intervalSec: 30 },
    catalog,
    nowMs
  );
  assert.ok(badIntervalErrs.some((e) => e.includes('60 giây')));
});

test('3. evaluatePatrolImmediateReadiness kiểm tra phiên Nav2 READY và chặn chạy mới khi pin <= 10% đang tự về sạc', () => {
  const nowMs = Date.parse('2026-11-27T15:00:00Z');
  const mapId = '0eded2e1-8f51-425c-8b22-518459d42577';
  const robot = {
    robotId: 'r-1',
    robotCode: 'mar-v1',
    status: 'IDLE',
    currentMapId: mapId,
    mapAssetHash: 'HASH_1',
  };
  const snapshot = {
    observedAt: '2026-11-27T14:59:55Z',
    robot,
    mqttConnected: true,
    heartbeatFresh: true,
    dispatchReady: true,
    navigationSession: {
      state: 'READY',
      sessionId: 'nav-sess-1',
      mapId,
      mapAssetHash: 'hash_1',
    },
  };

  const ok = patrolHelper.evaluatePatrolImmediateReadiness(
    robot,
    snapshot,
    { robotId: 'r-1', state: 'NORMAL', lowThreshold: 10 },
    mapId,
    nowMs
  );
  assert.equal(ok.ready, true);
  assert.equal(ok.navigationSessionId, 'nav-sess-1');

  const blockedByLowBattery = patrolHelper.evaluatePatrolImmediateReadiness(
    robot,
    snapshot,
    {
      robotId: 'r-1',
      state: 'RETURNING',
      lowThreshold: 10,
      measuredFresh: true,
      measuredPercent: 9,
      returnJobId: 'return-job-1',
    },
    mapId,
    nowMs
  );
  assert.equal(blockedByLowBattery.ready, false);
  assert.ok(blockedByLowBattery.reasons.some((r) => r.includes('<=10%')));
});

test('4. continuePatrolSubmission chống tạo trùng cho cả POST /workflows/{id}/jobs (by-idempotency-key) và POST /schedules + /activate', async () => {
  const wfId = '3ab8e382-2117-4b4d-8e86-154d48e914dd';
  const mapId = '0eded2e1-8f51-425c-8b22-518459d42577';
  const robotId = '0e3f1083-2546-4f45-8004-5eda5cb75a6f';

  const baseDraft = {
    mapId,
    robotId,
    checkpointCount: 3,
    checkpoints: [
      { key: '1', targetType: 'endpoint', endpointId: '11111111-1111-4111-8111-111111111111', endpointGroupId: '' },
      { key: '2', targetType: 'endpoint', endpointId: '22222222-2222-4222-8222-222222222222', endpointGroupId: '' },
      { key: '3', targetType: 'endpoint', endpointId: '33333333-3333-4333-8333-333333333333', endpointGroupId: '' },
    ],
    repeatCount: 1,
    maxSpeedMps: 0.25,
    timing: 'NOW',
    startsAtIso: '2026-11-28T01:00:00Z',
    intervalSec: 3600,
    cronExpression: '0 0 7 * * *',
    timezone: 'Asia/Ho_Chi_Minh',
  };

  // Case A: Retry after timeout finds existing job via by-idempotency-key -> createJob NOT called
  const jobAttempt = patrolHelper.preparePatrolAttempt({
    draft: baseDraft,
    workflowId: wfId,
    navigationSessionId: '99999999-9999-4999-8999-999999999999',
    idempotencyUuid: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  });

  let createJobCalls = 0;
  const recoveredJob = await patrolHelper.continuePatrolSubmission(jobAttempt, {
    findJobByKey: async (id, key) => {
      assert.equal(id, wfId);
      assert.equal(key, 'PATROL_aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee');
      return { jobId: 'job-existing-1', workflowId: wfId, status: 'QUEUED', replayed: true };
    },
    createJob: async () => {
      createJobCalls += 1;
      throw new Error('Should not create duplicate job');
    },
    getScheduleById: async () => {
      throw new Error('Unused');
    },
    findScheduleByCode: async () => null,
    createSchedule: async () => {
      throw new Error('Unused');
    },
    activateSchedule: async () => {
      throw new Error('Unused');
    },
  });
  assert.equal(createJobCalls, 0);
  assert.equal(recoveredJob.kind, 'job');
  assert.equal(recoveredJob.jobId, 'job-existing-1');

  // Case B: Schedule created as PAUSED before timeout -> retry finds by code and only calls activateSchedule
  const schAttempt = patrolHelper.preparePatrolAttempt({
    draft: { ...baseDraft, timing: 'INTERVAL', intervalSec: 1800 },
    workflowId: wfId,
    idempotencyUuid: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
  });

  let createScheduleCalls = 0;
  let activatedId = null;
  const recoveredSchedule = await patrolHelper.continuePatrolSubmission(schAttempt, {
    findJobByKey: async () => null,
    createJob: async () => {
      throw new Error('Unused');
    },
    getScheduleById: async () => {
      throw new Error('Unused');
    },
    findScheduleByCode: async (code) => ({
      scheduleId: 'sch-123',
      workflowId: wfId,
      scheduleCode: code,
      scheduleName: 'Tuần tra 3 điểm',
      scheduleType: 'INTERVAL',
      timezone: 'Asia/Ho_Chi_Minh',
      status: 'PAUSED',
    }),
    createSchedule: async () => {
      createScheduleCalls += 1;
      throw new Error('Should not create duplicate schedule');
    },
    activateSchedule: async (id) => {
      activatedId = id;
      return {
        scheduleId: id,
        workflowId: wfId,
        scheduleCode: schAttempt.code,
        scheduleName: 'Tuần tra 3 điểm',
        scheduleType: 'INTERVAL',
        timezone: 'Asia/Ho_Chi_Minh',
        status: 'ACTIVE',
      };
    },
  });

  assert.equal(createScheduleCalls, 0);
  assert.equal(activatedId, 'sch-123');
  assert.equal(recoveredSchedule.kind, 'schedule');
  assert.equal(recoveredSchedule.schedule.status, 'ACTIVE');
});

test('5. parseJobRealtimeSseChunk, pickNewerJobDetail, extractPatrolJobCheckpoints và formatBatteryPolicySummary hoạt động chuẩn xác', () => {
  const chunk1 = ': keepalive\n\nevent: job-state\ndata: {"job":{"jobId":"j-1","status":"RUNNING","rowVersion":5},"patrol":{"round":1,"repeatCount":3}}\n\nevent: job-state\ndata: {"job":{"jobId":"j-1",';
  const parsed1 = jobStream.parseJobRealtimeSseChunk(chunk1);
  assert.equal(parsed1.events.length, 1);
  assert.equal(parsed1.events[0].eventName, 'job-state');
  assert.equal(parsed1.events[0].data.job.rowVersion, 5);

  const chunk2 = `${parsed1.remainder}"status":"SUSPENDED","rowVersion":6},"patrol":{"round":1,"repeatCount":3,"holds":[{"source":"INCIDENT"}]}}\n\n`;
  const parsed2 = jobStream.parseJobRealtimeSseChunk(chunk2);
  assert.equal(parsed2.events.length, 1);
  assert.equal(parsed2.events[0].data.job.status, 'SUSPENDED');

  // Stale HTTP response (rowVersion 5) must NOT overwrite newer SSE detail (rowVersion 6)
  const merged = jobStream.pickNewerJobDetail(parsed2.events[0].data, parsed1.events[0].data);
  assert.equal(merged.job.rowVersion, 6);
  assert.equal(merged.job.status, 'SUSPENDED');

  const holds = patrolHelper.summarizePatrolHolds(merged.patrol);
  assert.equal(holds.hasExternalHold, true);
  assert.ok(holds.labels.some((l) => l.includes('SOS')));

  const checkpoints = patrolHelper.extractPatrolJobCheckpoints(
    {
      job: {
        jobId: 'j-1',
        status: 'RUNNING',
        selectedJobStepId: 'js-2',
        inputJson: {
          checkpoints: [{ endpoint_group_id: 'grp-1' }, { endpoint_id: 'ep-2' }],
        },
      },
      steps: [
        { jobStepId: 'js-1', stepCodeSnapshot: 'MOVE_1', stepTypeSnapshot: 'MOVE', status: 'SUCCEEDED', executionSequenceNo: 1, resolvedInputsJson: { endpoint_id: 'ep-fallback' }, endedAt: '2026-11-27T15:01:00Z' },
        { jobStepId: 'js-1b', stepCodeSnapshot: 'SENSE_1', stepTypeSnapshot: 'EXECUTE_SENSING', status: 'SUCCEEDED', executionSequenceNo: 2, endedAt: '2026-11-27T15:01:05Z' },
        { jobStepId: 'js-2', stepCodeSnapshot: 'MOVE_2', stepTypeSnapshot: 'MOVE', status: 'RUNNING', executionSequenceNo: 3, startedAt: '2026-11-27T15:01:06Z' },
      ],
      patrol: { round: 1, repeatCount: 2 },
    },
    [
      { endpointId: 'ep-fallback', endpointCode: 'B2', endpointName: 'Cửa phụ B2' },
      { endpointId: 'ep-2', endpointCode: 'H2', endpointName: 'Hành lang H2' },
    ],
    [{ endpointGroupId: 'grp-1', groupName: 'Phòng X-quang' }]
  );
  assert.equal(checkpoints.length, 2);
  assert.equal(checkpoints[0].completed, true);
  assert.equal(checkpoints[0].resolvedEndpointName, 'Cửa phụ B2');
  assert.equal(checkpoints[1].current, true);

  const batteryAlert = patrolHelper.formatBatteryPolicySummary({
    robotId: 'r-1',
    state: 'LOW',
    measuredFresh: true,
    measuredPercent: 9,
    lowThreshold: 10,
    criticalThreshold: 5,
    rearmThreshold: 15,
  });
  assert.equal(batteryAlert.isAlert, true);
  assert.equal(batteryAlert.isReturningToCharger, false);
  assert.match(batteryAlert.headline, /9%/);
  assert.match(batteryAlert.detail, /≤ 10%/);
  assert.match(batteryAlert.detail, /≤ 5%/);

  const returning = patrolHelper.formatBatteryPolicySummary({ robotId: 'r-1', state: 'RETURNING' });
  assert.equal(returning.isReturningToCharger, true);
  assert.match(returning.headline, /đang về trạm sạc/);
});

test('6. Static guards: endpoints.ts, schedule.api.ts, patrol.api.ts, PatrolScheduleModal.tsx & MapScreen.tsx', () => {
  const endpointsSrc = readFile('src/api/endpoints.ts');
  assert.match(endpointsSrc, /CREATE_JOB:\s*\(workflowId:\s*string\)\s*=>\s*`\/workflows\/\$\{workflowId\}\/jobs`/);
  assert.match(endpointsSrc, /JOB_BY_IDEMPOTENCY_KEY:\s*\(workflowId:\s*string\)\s*=>\s*`\/workflows\/\$\{workflowId\}\/jobs\/by-idempotency-key`/);
  assert.match(endpointsSrc, /STREAM:\s*\(id:\s*string\)\s*=>\s*`\/jobs\/\$\{id\}\/stream`/);
  assert.match(endpointsSrc, /BATTERY_POLICY:\s*\(id:\s*string\)\s*=>\s*`\/robots\/\$\{id\}\/battery-policy`/);
  assert.match(endpointsSrc, /RETURN_TO_CHARGER:\s*\(id:\s*string\)\s*=>\s*`\/robots\/\$\{id\}\/return-to-charger`/);

  const scheduleApiSrc = readFile('src/api/modules/schedule.api.ts');
  assert.match(scheduleApiSrc, /createSchedule\(payload:\s*ScheduleCreateRequest\)/);
  assert.match(scheduleApiSrc, /reason:\s*safeReason/);

  const patrolModalSrc = readFile('src/components/patrol/PatrolScheduleModal.tsx');
  assert.match(patrolModalSrc, /new JobRealtimeStream/);
  assert.match(patrolModalSrc, /continuePatrolSubmission/);
  assert.match(patrolModalSrc, /returnRobotToCharger/);
  assert.match(patrolModalSrc, /const monitoredRobotId =/);
  assert.doesNotMatch(patrolModalSrc, /if \(primaryRobot\?\.robotId && !robotId\)/);

  const mapSrc = readFile('src/screens/main/MapScreen.tsx');
  assert.match(mapSrc, /<PatrolScheduleModal/);
  assert.match(mapSrc, /Tuần tra/);
});
