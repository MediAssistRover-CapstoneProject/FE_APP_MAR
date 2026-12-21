const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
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

const sosDecision = loadTsModule('src/screens/main/sosDecision.ts');
const sosRoute = loadTsModule('src/components/map/sosResponseRoute.ts');
test('bản đồ giải thích rõ khi đã xác nhận té ngã nhưng thiếu tọa độ người bệnh', () => {
  const result = sosRoute.parseSosResponseRoute('incident-1', {
    status: 'UNAVAILABLE',
    reason: 'PATIENT_LOCATION_UNAVAILABLE',
    mapId: 'map-1',
    robotObservationLocation: { xCm: 100, yCm: 200 },
    points: [],
  });
  assert.match(result.reason, /Chưa có tọa độ người té đã xác thực/);
  assert.equal(result.route, null);
  assert.equal(result.fallbackLocations.isPreviewOnly, true);
  assert.deepEqual(result.fallbackLocations.points, []);
});
const pollingPolicy = loadTsModule('src/api/pollingPolicy.ts');

const restrictedIntrusionHelper = loadTsModule('src/screens/main/restrictedIntrusionHelper.ts');

test('restricted-zone review pages both active states and posts the reason to the alert', async () => {
  const calls = [];
  const type = 'PATROL_RESTRICTED_INTRUSION';
  const alert = { alertId: 'zone-1', notificationType: type, status: 'OPEN' };
  const endpoints = loadTsModule('src/api/endpoints.ts');
  const { alertApi } = loadTsModule('src/api/modules/alert.api.ts', {
    '../endpoints': endpoints,
    '../../screens/main/restrictedIntrusionHelper': restrictedIntrusionHelper,
    '../client': { apiClient: {
      get: async path => {
        const url = new URL(path, 'https://local.test');
        const q = url.searchParams;
        assert.equal(url.pathname, '/alerts');
        assert.equal(q.get('type'), type);
        calls.push(q.get('status') + ':' + q.get('page'));
        if (q.get('status') === 'ACKNOWLEDGED') return { content: [{ ...alert, status: 'ACKNOWLEDGED' }], totalPages: 1 };
        return { content: q.get('page') === '0' ? [alert] : [{ ...alert, alertId: 'zone-2' }], totalPages: 2 };
      },
      post: async (path, body) => {
        assert.equal(path, '/alerts/zone-1/false-alarm');
        assert.deepEqual(body, { reason: 'Đã kiểm tra qua camera' });
        return { ...alert, status: 'RESOLVED' };
      },
    } },
  });
  const result = await alertApi.getRestrictedIntrusions();
  assert.deepEqual(calls.sort(), ['ACKNOWLEDGED:0', 'OPEN:0', 'OPEN:1']);
  assert.deepEqual(result.map(a => [a.alertId, a.status]), [['zone-1', 'ACKNOWLEDGED'], ['zone-2', 'OPEN']]);
  assert.equal((await alertApi.markFalseAlarm(alert.alertId, ' Đã kiểm tra qua camera ')).status, 'RESOLVED');
});
test('đổi tài khoản trong khi tải vùng cấm không lấy trang kế tiếp bằng phiên mới', async () => {
  const calls = [];
  let current = true;
  const { alertApi } = loadTsModule('src/api/modules/alert.api.ts', {
    '../endpoints': loadTsModule('src/api/endpoints.ts'),
    '../../screens/main/restrictedIntrusionHelper': restrictedIntrusionHelper,
    '../client': { apiClient: { get: async path => {
      calls.push(path);
      await Promise.resolve();
      current = false;
      return { content: [], totalPages: 3 };
    } } },
  });
  await alertApi.getRestrictedIntrusions(() => current);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(path => new URL(path, 'https://local.test').searchParams.get('page') === '0'));
});

test('yêu cầu vùng cấm đang chờ không được thử lại bằng phiên của tài khoản đăng nhập sau', async t => {
  const { ApiClient } = loadTsModule('src/api/client.ts', {
    './config': { API_CONFIG: { BASE_URL: 'https://local.test', TIMEOUT_MS: 1000 } },
  });
  const api = new ApiClient();
  const calls = [];
  let finish;
  t.mock.method(globalThis, 'fetch', (url, options) => {
    calls.push(url);
    return new Promise(resolve => { finish = (status, data) => resolve({ status, ok: status === 200, json: async () => data }); });
  });
  api.setSession('sos', 'sos-refresh');
  const oldList = api.get('/alerts?type=PATROL_RESTRICTED_INTRUSION');
  api.setSession('staff', 'staff-refresh');
  finish(401, {});
  await assert.rejects(oldList, error => error.status === 401);
  assert.equal(calls.length, 1);

  api.setSession('sos-again', 'sos-refresh-again');
  const oldRefresh = api.refreshSession();
  api.setSession('staff-again', 'staff-refresh-again');
  finish(200, { accessToken: 'old-result', refreshToken: 'old-refresh-result' });
  assert.equal(await oldRefresh, false);
  assert.equal(api.getToken(), 'staff-again');
});

const sosWatchdog = loadTsModule('src/screens/main/sosAlertWatchdog.ts', {
  './sosDecision': sosDecision,
});

test('cảnh báo pin không bật popup và không ghép với phiên đàm thoại ASSIST', () => {
  const alert = {
    alertId: 'battery-1',
    notificationType: 'LOW_BATTERY',
    message: 'Pin thấp khi xử lý SOS',
    incidentId: 'incident-1',
    severity: 'CRITICAL',
    status: 'OPEN',
    dataJson: { robotId: 'robot-1' },
  };
  const incident = { incidentId: alert.incidentId, incidentType: 'AI_SUSPECTED_FALL', status: 'OPEN' };
  assert.equal(sosDecision.classifyEmergencyAlertKind(alert, incident), 'OTHER');
  assert.equal(sosWatchdog.pickNextUrgentAlertToPrompt({
    alerts: [alert], incidents: [incident], promptedAlertIds: new Set(),
  }), null);
  assert.equal(sosWatchdog.findMatchingRingingAssistAlert({
    alerts: [alert], incidents: [incident], promptedSessionIds: new Set(),
    sessions: [{ sessionId: 'session-1', robotId: 'robot-1', incidentId: alert.incidentId, state: 'RINGING', mode: 'ASSIST' }],
    resolveRobotId: (item) => item.dataJson.robotId,
  }), null);
});

test('chạm ghi nhận cảnh báo pin chỉ cập nhật alert và tải lại danh sách cảnh báo', async () => {
  const screen = fs.readFileSync(path.resolve(__dirname, '../src/screens/main/AlertScreen.tsx'), 'utf8');
  const body = screen.match(/  const handleAcknowledgeAlert = async[\s\S]+?\r?\n  };/)?.[0];
  assert.ok(body);
  const { outputText } = ts.transpileModule(body, {
    compilerOptions: { target: ts.ScriptTarget.ES2020 },
  });
  const calls = [];
  const unexpected = () => calls.push('unexpected');
  const handler = vm.runInNewContext(outputText + '\nhandleAcknowledgeAlert', {
    inFlightAlertIdRef: { current: null },
    setInFlightAlertId() {},
    isBatteryAlert: sosDecision.isBatteryAlert,
    alertApi: { acknowledgeAlert: async (id) => calls.push('ack:' + id) },
    incidentApi: { acknowledgeIncident: unexpected },
    fetchAlerts: async () => calls.push('refresh alerts'),
    fetchIncidents: unexpected,
    handleAcceptSosCall: unexpected,
    openViewOnlyCameraForAlert: unexpected,
    setSelectedAlert: unexpected,
  });
  await handler({ alertId: 'battery-1', notificationType: 'LOW_BATTERY', incidentId: 'incident-1' });
  assert.deepEqual(calls, ['ack:battery-1', 'refresh alerts']);
});
const sosContextStoreMod = loadTsModule('src/store/useSosContextStore.ts', {
  zustand: require('zustand'),
  '../screens/main/sosDecision': sosDecision,
});

function loadMediaCallModalModule() {
  return loadTsModule('src/components/media/nativeMediaHtml.ts');
}

function readWorkspaceFile(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');
}

test('SOS and AI auto-alert classification strictly distinguishes Fall, Gesture SOS, Button SOS, and others', () => {
  assert.equal(
    sosDecision.classifyEmergencyAlertKind({ notificationType: 'AI_SUSPECTED_FALL' }, { incidentType: 'SUSPECTED_FALL' }),
    'AUTO_FALL'
  );
  assert.equal(
    sosDecision.isFallIncident({ notificationType: 'AI_SUSPECTED_FALL' }, { incidentType: 'SUSPECTED_FALL' }),
    true
  );
  assert.equal(
    sosDecision.isSosButtonIncident({ notificationType: 'AI_SUSPECTED_FALL' }, { incidentType: 'SUSPECTED_FALL' }),
    false
  );

  // Backend EmergencyFlowService uses notificationType: "SOS" for VISION_AI alerts too
  const aiFallViaSosNotif = {
    notificationType: 'SOS',
    dataJson: {
      source: 'VISION_AI',
      source_event_type: 'SUSPECTED_FALL',
      detection_event_id: 'det-fall-1',
    },
  };
  assert.equal(
    sosDecision.classifyEmergencyAlertKind(aiFallViaSosNotif, { incidentType: 'AI_SUSPECTED_FALL' }),
    'AUTO_FALL'
  );
  assert.equal(sosDecision.isCameraViewOnlyEmergency(aiFallViaSosNotif, { incidentType: 'AI_SUSPECTED_FALL' }), true);
  assert.equal(sosDecision.isSosButtonIncident(aiFallViaSosNotif, { incidentType: 'AI_SUSPECTED_FALL' }), false);

  // Auto-detected Gesture SOS via direct GESTURE_SOS OR notificationType: "SOS" + VISION_AI/incidentType AI_GESTURE_SOS
  const gestureLegacyAlert = { notificationType: 'GESTURE_SOS', dataJson: { event_type: 'GESTURE_SOS' } };
  assert.equal(sosDecision.classifyEmergencyAlertKind(gestureLegacyAlert, { incidentType: 'GESTURE_SOS' }), 'AUTO_GESTURE_SOS');
  assert.equal(sosDecision.isAutoGestureSosIncident(gestureLegacyAlert, { incidentType: 'GESTURE_SOS' }), true);
  assert.equal(sosDecision.isSosButtonIncident(gestureLegacyAlert, { incidentType: 'GESTURE_SOS' }), false);

  const gestureVisionViaSosNotif = {
    notificationType: 'SOS',
    dataJson: {
      source: 'VISION_AI',
      source_event_type: 'GESTURE_SOS',
      detection_event_id: 'det-gest-1',
    },
  };
  assert.equal(
    sosDecision.classifyEmergencyAlertKind(gestureVisionViaSosNotif, { incidentType: 'AI_GESTURE_SOS' }),
    'AUTO_GESTURE_SOS'
  );
  assert.equal(sosDecision.isSosButtonIncident(gestureVisionViaSosNotif, { incidentType: 'AI_GESTURE_SOS' }), false);
  assert.equal(sosDecision.isCameraViewOnlyEmergency(gestureVisionViaSosNotif, null), true);

  // Unloaded incident with generic notificationType: "SOS" (no source_payload_hash) requests incident lookup before opening ASSIST
  assert.equal(
    sosDecision.needsIncidentLookupForSosClassification({ notificationType: 'SOS', incidentId: 'inc-1', dataJson: {} }, null),
    true
  );
  assert.equal(
    sosDecision.needsIncidentLookupForSosClassification({ notificationType: 'SOS', incidentId: 'inc-2', dataJson: { source_payload_hash: 'h1' } }, null),
    false
  );

  // Patient self-pressed SOS button stays BUTTON_SOS -> two-way ASSIST
  assert.equal(
    sosDecision.isSosButtonIncident({ notificationType: 'SOS' }, { incidentType: 'PATIENT_SOS' }),
    true
  );
  assert.equal(
    sosDecision.isSosButtonIncident({ notificationType: 'EMERGENCY_SOS' }, { incidentType: 'SOS' }),
    true
  );
  assert.equal(
    sosDecision.classifyEmergencyAlertKind(
      { notificationType: 'SOS', dataJson: { source_payload_hash: 'sha256-btn' } },
      { incidentType: 'SOS' }
    ),
    'BUTTON_SOS'
  );

  // Seizure remains OTHER
  assert.equal(
    sosDecision.classifyEmergencyAlertKind({ notificationType: 'SOS' }, { incidentType: 'AI_SUSPECTED_SEIZURE' }),
    'OTHER'
  );

  // Viewer policies
  const fallPolicy = sosDecision.getMediaViewerPolicyForAlertKind('AUTO_FALL');
  const gesturePolicy = sosDecision.getMediaViewerPolicyForAlertKind('AUTO_GESTURE_SOS');
  const btnPolicy = sosDecision.getMediaViewerPolicyForAlertKind('BUTTON_SOS');
  assert.deepEqual(fallPolicy, gesturePolicy);
  assert.equal(fallPolicy.mode, 'MONITOR');
  assert.equal(fallPolicy.autoSubscribe, false);
  assert.equal(fallPolicy.allowAudioSubscribe, false);
  assert.equal(fallPolicy.allowMicPublish, false);
  assert.equal(fallPolicy.requestMicPermission, false);
  assert.equal(fallPolicy.renderAudioControls, false);
  assert.equal(fallPolicy.endActionLabel, 'Kết thúc xem');
  assert.equal(btnPolicy.mode, 'ASSIST');
  assert.equal(btnPolicy.autoSubscribe, true);
  assert.equal(btnPolicy.allowMicPublish, true);
});

test('AlertScreen, FallDetectionModal, BackendRobotMonitorModal, and MediaCallModal never auto-confirm or open ASSIST/mic for auto alerts', () => {
  const alertSrc = readWorkspaceFile('src/screens/main/AlertScreen.tsx');
  const callSrc = readWorkspaceFile('src/components/media/MediaCallModal.tsx');
  const fallSrc = readWorkspaceFile('src/components/sos/FallDetectionModal.tsx');
  const monSrc = readWorkspaceFile('src/components/map/BackendRobotMonitorModal.tsx');

  // No automatic startIncident anywhere in AlertScreen or FallDetectionModal or MediaCallModal
  assert.equal(alertSrc.includes('startIncident('), false);
  assert.equal(fallSrc.includes('startIncident('), false);
  assert.equal(callSrc.includes('confirmIncident'), false);
  assert.equal(callSrc.includes('startIncident'), false);

  // MONITOR view denies WebView mic/capture permissions and hides audio/mic buttons
  const nativePlayer = readWorkspaceFile('src/components/media/MediaPlayer.tsx');
  const html = readWorkspaceFile('src/components/media/nativeMediaHtml.ts');
  assert.match(nativePlayer, /const isAssist = mode === 'ASSIST'/);
  assert.equal(nativePlayer.includes("mediaCapturePermissionGrantType={isAssist ? 'grant' : 'deny'}"), true);
  assert.match(monSrc, /<MediaPlayer\s[^>]*mode="MONITOR"/);
  assert.equal(html.includes("status: isDuplicate ? 'CAMERA_LOST' : 'DISCONNECTED'"), true);

  // FallDetectionModal no longer displays talk/mic/speaker labels or calls 2-way talk
  assert.equal(fallSrc.includes('Mic/Loa'), false);
  assert.equal(fallSrc.includes('Gọi trực tiếp'), false);
  assert.equal(fallSrc.includes('Xem camera robot'), true);
});

test('Accept, modal close, minimize, timeout, error, and transient disconnect do not confirm SOS', async () => {
  const handled = new Set();
  const activeContext = {
    incidentId: 'inc-sos-1',
    robotId: 'robot-1',
    sessionId: 'sess-1',
    alertId: 'alert-1',
    mode: 'ASSIST',
    accountId: 'staff-1',
    serverUrl: 'https://mediassistrover.duckdns.org/api/v1',
  };

  for (const ev of [
    { source: 'MODAL_CLOSE', sessionId: 'sess-1', incidentId: 'inc-sos-1', robotId: 'robot-1', uiStatus: 'CONNECTING' },
    { source: 'MODAL_CLOSE', sessionId: 'sess-1', incidentId: 'inc-sos-1', robotId: 'robot-1', uiStatus: 'MINIMIZED' },
    { source: 'WEBVIEW_STATUS', sessionId: 'sess-1', incidentId: 'inc-sos-1', robotId: 'robot-1', uiStatus: 'ERROR', error: 'WebRTC fail' },
    { source: 'WEBVIEW_STATUS', sessionId: 'sess-1', incidentId: 'inc-sos-1', robotId: 'robot-1', uiStatus: 'TIMEOUT', error: 'No frames' },
    { source: 'WEBVIEW_STATUS', sessionId: 'sess-1', incidentId: 'inc-sos-1', robotId: 'robot-1', uiStatus: 'EXPIRED' },
    { source: 'WEBVIEW_STATUS', sessionId: 'sess-1', incidentId: 'inc-sos-1', robotId: 'robot-1', uiStatus: 'FAILED' },
  ]) {
    const res = await sosDecision.reconcileMediaSessionEnd({
      event: ev,
      activeContext,
      handledSessionIds: handled,
      fetchSession: async () => ({ sessionId: 'sess-1', robotId: 'robot-1', incidentId: 'inc-sos-1', mode: 'ASSIST', state: 'ACTIVE' }),
    });
    assert.notEqual(res.kind, 'SESSION_ENDED');
    assert.equal(res.confirmCalled, false);
  }

  // Transient disconnect where server still says ACTIVE must stay non-ended
  const dropRes = await sosDecision.reconcileMediaSessionEnd({
    event: {
      source: 'WEBVIEW_STATUS',
      sessionId: 'sess-1',
      incidentId: 'inc-sos-1',
      robotId: 'robot-1',
      uiStatus: 'ENDED',
      endReason: 'CONNECTION_ERROR',
    },
    activeContext,
    handledSessionIds: handled,
    fetchSession: async () => ({
      sessionId: 'sess-1',
      robotId: 'robot-1',
      incidentId: 'inc-sos-1',
      mode: 'ASSIST',
      state: 'ACTIVE',
    }),
  });
  assert.equal(dropRes.kind, 'CONNECTION_ERROR');
  assert.equal(dropRes.confirmCalled, false);

  // Real hangup / BE ENDED marks session ended ONCE with bound ids, still never auto-confirming
  const ended1 = await sosDecision.reconcileMediaSessionEnd({
    event: {
      source: 'UI_END_BUTTON',
      sessionId: 'sess-1',
      incidentId: 'inc-sos-1',
      robotId: 'robot-1',
      uiStatus: 'ENDED',
      endReason: 'STAFF_ENDED',
      backendSession: {
        sessionId: 'sess-1',
        robotId: 'robot-1',
        incidentId: 'inc-sos-1',
        mode: 'ASSIST',
        state: 'ENDED',
        endReason: 'STAFF_ENDED',
        endedAt: '2026-11-15T10:05:00Z',
      },
    },
    activeContext,
    handledSessionIds: handled,
  });
  assert.equal(ended1.kind, 'SESSION_ENDED');
  assert.equal(ended1.duplicate, false);
  assert.equal(ended1.confirmCalled, false);
  assert.equal(ended1.record.incidentId, 'inc-sos-1');
  assert.equal(ended1.record.robotId, 'robot-1');
  assert.equal(ended1.record.sessionId, 'sess-1');

  // Duplicate UI/poll callback for same session is safely deduplicated
  const endedDup = await sosDecision.reconcileMediaSessionEnd({
    event: {
      source: 'WEBVIEW_STATUS',
      sessionId: 'sess-1',
      incidentId: 'inc-sos-1',
      robotId: 'robot-1',
      uiStatus: 'ENDED',
    },
    activeContext,
    handledSessionIds: handled,
    fetchSession: async () => ({
      sessionId: 'sess-1',
      robotId: 'robot-1',
      incidentId: 'inc-sos-1',
      mode: 'ASSIST',
      state: 'ENDED',
    }),
  });
  assert.equal(endedDup.kind, 'SESSION_ENDED');
  assert.equal(endedDup.duplicate, true);
  assert.equal(endedDup.confirmCalled, false);
});

test('Role authorization, terminal hiding, duplicate submit guard, repeat confirm, and error refresh', async () => {
  const assignedIncident = {
    incidentId: 'inc-sos-2',
    status: 'ACKNOWLEDGED',
    sosResponderAccountId: 'staff-assigned',
    sosRoutingStatus: 'ASSIGNED',
  };

  assert.equal(sosDecision.canActOnSosDecision(assignedIncident, { accountId: 'admin-1', role: 'ADMIN' }).allowed, true);
  assert.equal(sosDecision.canActOnSosDecision(assignedIncident, { accountId: 'staff-assigned', role: 'STAFF' }).allowed, true);

  const otherStaffPerm = sosDecision.canActOnSosDecision(assignedIncident, { accountId: 'staff-other', role: 'STAFF' });
  assert.equal(otherStaffPerm.allowed, false);
  assert.equal(otherStaffPerm.isTerminal, false);

  for (const termStatus of ['RESOLVED', 'CLOSED', 'FALSE_ALARM']) {
    const termPerm = sosDecision.canActOnSosDecision(
      { ...assignedIncident, status: termStatus },
      { accountId: 'admin-1', role: 'ADMIN' }
    );
    assert.equal(termPerm.allowed, false);
    assert.equal(termPerm.isTerminal, true);
  }

  // Concurrent double submit lock & repeated confirm consistency
  const inFlight = new Set();
  let confirmCalls = 0;
  let resolveApi;
  const confirmPromise = sosDecision.submitSosConfirmDecision({
    incidentId: 'inc-sos-2',
    inFlightIncidentIds: inFlight,
    confirmIncident: () =>
      new Promise((resolve) => {
        confirmCalls += 1;
        resolveApi = () =>
          resolve({
            incidentId: 'inc-sos-2',
            status: 'IN_PROGRESS',
            sosResponderAccountId: 'staff-assigned',
            confirmedByAccountId: 'staff-assigned',
            confirmedAt: '2026-11-15T10:06:00Z',
          });
      }),
    refreshIncident: async () => null,
  });

  const duplicateClick = await sosDecision.submitSosConfirmDecision({
    incidentId: 'inc-sos-2',
    inFlightIncidentIds: inFlight,
    confirmIncident: async () => {
      confirmCalls += 1;
      return assignedIncident;
    },
    refreshIncident: async () => null,
  });
  assert.equal(duplicateClick.ok, false);
  assert.equal(confirmCalls, 1);

  resolveApi();
  const firstConfirm = await confirmPromise;
  assert.equal(firstConfirm.ok, true);
  assert.equal(firstConfirm.incident.status, 'IN_PROGRESS');
  assert.equal(firstConfirm.incident.confirmedByAccountId, 'staff-assigned');

  // Repeat confirm returns BE IN_PROGRESS consistently
  const repeatConfirm = await sosDecision.submitSosConfirmDecision({
    incidentId: 'inc-sos-2',
    inFlightIncidentIds: inFlight,
    confirmIncident: async () => ({
      incidentId: 'inc-sos-2',
      status: 'IN_PROGRESS',
      confirmedByAccountId: 'staff-assigned',
      confirmedAt: '2026-11-15T10:06:00Z',
    }),
    refreshIncident: async () => null,
  });
  assert.equal(repeatConfirm.ok, true);
  assert.equal(repeatConfirm.incident.status, 'IN_PROGRESS');

  // 403 / 408 / 409 errors refresh incident before retry
  for (const errObj of [
    { status: 403, message: 'Forbidden' },
    { status: 408, message: 'Request timeout' },
    { status: 409, message: 'Already closed' },
  ]) {
    let refreshedCount = 0;
    const errRes = await sosDecision.submitSosConfirmDecision({
      incidentId: 'inc-sos-2',
      inFlightIncidentIds: inFlight,
      confirmIncident: async () => {
        throw errObj;
      },
      refreshIncident: async () => {
        refreshedCount += 1;
        return { incidentId: 'inc-sos-2', status: 'CLOSED' };
      },
    });
    assert.equal(errRes.ok, false);
    assert.equal(refreshedCount, 1);
    assert.equal(errRes.error.shouldRefreshIncident, true);
    assert.equal(errRes.incident.status, 'CLOSED');
  }

  // False alarm requires non-empty resolutionNote and clears cached route
  let clearedId = null;
  const emptyFalse = await sosDecision.submitSosFalseAlarmDecision({
    incidentId: 'inc-sos-2',
    resolutionNote: '   ',
    inFlightIncidentIds: inFlight,
    markFalseAlarm: async () => ({ incidentId: 'inc-sos-2', status: 'FALSE_ALARM' }),
    refreshIncident: async () => null,
    clearRouteForIncident: (id) => {
      clearedId = id;
    },
  });
  assert.equal(emptyFalse.ok, false);
  assert.equal(clearedId, null);

  let sentNote = null;
  const validFalse = await sosDecision.submitSosFalseAlarmDecision({
    incidentId: 'inc-sos-2',
    resolutionNote: '  Benh nhan bam nham khi lau giuong  ',
    inFlightIncidentIds: inFlight,
    markFalseAlarm: async (_id, note) => {
      sentNote = note;
      return { incidentId: 'inc-sos-2', status: 'FALSE_ALARM', resolutionNote: note };
    },
    refreshIncident: async () => null,
    clearRouteForIncident: (id) => {
      clearedId = id;
    },
  });
  assert.equal(validFalse.ok, true);
  assert.equal(sentNote, 'Benh nhan bam nham khi lau giuong');
  assert.equal(validFalse.incident.status, 'FALSE_ALARM');
  assert.equal(clearedId, 'inc-sos-2');
});

test('SOS response route converts cm -> m once, supports 0 & negatives, preserves rotation alignment, and handles hash/no-route/race', () => {
  const activeMap = {
    mapId: 'map-1',
    assetHash: 'hash-v2',
  };
  const presentation = {
    source: {
      mapId: 'map-1',
      assetHash: 'hash-v2',
    },
  };

  // Normal route + negative & zero coordinates + 0-preserved distance
  const routeRes = {
    status: 'AVAILABLE',
    mapId: 'map-1',
    mapAssetHash: 'hash-v2',
    unit: 'cm',
    origin: { xCm: 0, yCm: -250, label: 'Phòng trực SOS 1' },
    destination: { xCm: 450, yCm: 120, label: 'Vị trí SOS hành lang B' },
    points: [
      { xCm: 0, yCm: -250 },
      { xCm: 200, yCm: -250 },
      { xCm: 450, yCm: 120 },
    ],
    distanceCm: 620,
  };

  const evaluated = sosRoute.evaluateSosRouteAgainstMap({
    incidentId: 'inc-sos-3',
    response: routeRes,
    activeMap,
    presentation,
  });
  assert.equal(evaluated.kind, 'AVAILABLE');
  assert.equal(evaluated.route.origin.x, 0);
  assert.equal(evaluated.route.origin.y, -2.5);
  assert.equal(evaluated.route.destination.x, 4.5);
  assert.equal(evaluated.route.destination.y, 1.2);
  assert.equal(evaluated.route.points[1].x, 2);
  assert.equal(evaluated.route.points[1].y, -2.5);
  assert.equal(evaluated.route.distanceCm, 620);

  // Swagger collided { x, y } point shape & zero-length route (0 cm at (0, 0))
  const zeroRoute = sosRoute.evaluateSosRouteAgainstMap({
    incidentId: 'inc-sos-zero',
    response: {
      status: 'AVAILABLE',
      mapId: 'map-1',
      mapAssetHash: 'hash-v2',
      unit: 'cm',
      origin: { x: 0, y: 0 },
      destination: { x: 0, y: 0 },
      points: [{ x: 0, y: 0 }],
      distanceCm: 0,
    },
    activeMap,
    presentation,
  });
  assert.equal(zeroRoute.kind, 'AVAILABLE');
  assert.equal(zeroRoute.route.distanceCm, 0);
  assert.equal(zeroRoute.route.points.length, 1);
  assert.equal(zeroRoute.route.points[0].x, 0);
  assert.equal(zeroRoute.route.points[0].y, 0);
  assert.equal(sosRoute.formatDistanceFromCm(0), '0 cm (0 m)');

  // Reject non-cm unit (prevent double scaling)
  const wrongUnit = sosRoute.evaluateSosRouteAgainstMap({
    incidentId: 'inc-bad-unit',
    response: { ...routeRes, unit: 'm' },
    activeMap,
    presentation,
  });
  assert.equal(wrongUnit.kind, 'UNAVAILABLE');

  // Verify shared BackendHospitalMap rotation projection math preserves rotated distance/order
  const resolution = 0.05;
  const pixelWidth = 400;
  const pixelHeight = 400;
  const rotationDeg = -18;
  const rotationRad = (rotationDeg * Math.PI) / 180;
  const cosR = Math.cos(rotationRad);
  const sinR = Math.sin(rotationRad);
  const worldToRotated = (pt) => {
    const u = pt.x / resolution;
    const v = pixelHeight - pt.y / resolution;
    const relU = u - pixelWidth / 2;
    const relV = v - pixelHeight / 2;
    return {
      rx: cosR * relU - sinR * relV,
      ry: sinR * relU + cosR * relV,
    };
  };
  const p0 = worldToRotated(evaluated.route.points[0]);
  const p1 = worldToRotated(evaluated.route.points[1]);
  const dxPx = p1.rx - p0.rx;
  const dyPx = p1.ry - p0.ry;
  const rotatedDistMeters = Math.hypot(dxPx, dyPx) * resolution;
  assert.ok(Math.abs(rotatedDistMeters - 2.0) < 1e-6);

  // Map hash mismatch blocks drawing
  const hashMismatch = sosRoute.evaluateSosRouteAgainstMap({
    incidentId: 'inc-sos-3',
    response: { ...routeRes, mapAssetHash: 'hash-v3-newer' },
    activeMap,
    presentation,
  });
  assert.equal(hashMismatch.kind, 'HASH_MISMATCH');

  // No route states display BE reason and never synthesize a straight line
  for (const noRouteCase of [
    { status: 'NO_PATH', reason: 'Cửa hành lang B đang khóa trên lưới A*', mapId: 'map-1', origin: { xCm: 0, yCm: 0 }, destination: { xCm: 500, yCm: 500 }, points: [] },
    { status: 'UNWALKABLE', reason: 'Tọa độ SOS nằm trong vùng tường', mapId: 'map-1', points: [] },
    { status: 'NO_COORDINATES', reason: 'Chưa có tọa độ phòng trực', points: [] },
    { status: 'AVAILABLE', unit: 'cm', mapId: 'map-1', mapAssetHash: 'hash-v2', origin: { xCm: 0, yCm: 0 }, destination: { xCm: 500, yCm: 500 }, points: [], distanceCm: 500 },
  ]) {
    const res = sosRoute.evaluateSosRouteAgainstMap({
      incidentId: 'inc-sos-3',
      response: noRouteCase,
      activeMap,
      presentation,
    });
    assert.equal(res.kind, 'UNAVAILABLE');
    assert.equal(res.route, undefined);
    assert.ok(res.reason.length > 0);
  }

  // Request guard rejects late responses after switching incident, account, server, or map
  const guard = new sosRoute.SosRouteRequestGuard();
  const t1 = guard.begin({
    serverUrl: 'https://server-a/api/v1',
    accountId: 'staff-1',
    incidentId: 'inc-sos-3',
    mapId: 'map-1',
  });
  assert.equal(
    guard.isCurrent(t1, {
      serverUrl: 'https://server-a/api/v1',
      accountId: 'staff-1',
      incidentId: 'inc-sos-3',
      mapId: 'map-1',
    }),
    true
  );

  // Switching incident invalidates t1
  const t2 = guard.begin({
    serverUrl: 'https://server-a/api/v1',
    accountId: 'staff-1',
    incidentId: 'inc-sos-4',
    mapId: 'map-1',
  });
  assert.equal(guard.isCurrent(t1), false);
  assert.equal(guard.isCurrent(t2), true);

  // Switching account or server rejects t2 too
  assert.equal(
    guard.isCurrent(t2, {
      serverUrl: 'https://server-a/api/v1',
      accountId: 'staff-2',
      incidentId: 'inc-sos-4',
      mapId: 'map-1',
    }),
    false
  );
  assert.equal(
    guard.isCurrent(t2, {
      serverUrl: 'https://server-b/api/v1',
      accountId: 'staff-1',
      incidentId: 'inc-sos-4',
      mapId: 'map-1',
    }),
    false
  );
  assert.equal(
    guard.isCurrent(t2, {
      serverUrl: 'https://server-a/api/v1',
      accountId: 'staff-1',
      incidentId: 'inc-sos-4',
      mapId: 'map-2',
    }),
    false
  );
});

function extractInlineWebViewScript(html) {
  const matches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(matches.length > 0, 'Expected inline script inside WebView HTML');
  return matches[matches.length - 1][1];
}

async function runWebViewMediaSimulation({ mode, robotId }) {
  const { buildMediaCallHtml } = loadMediaCallModalModule();
  const html = buildMediaCallHtml({
    baseUrl: 'https://example.test/api/v1',
    livekitUrl: 'wss://lk.example.test',
    livekitToken: 'lk-jwt-1',
    robotId,
    mode,
    incidentId: 'inc-cam-1',
    existingSessionId: 'sess-cam-1',
  });

  const scriptCode = extractInlineWebViewScript(html);
  const postedMessages = [];
  const connectCalls = [];
  const micCalls = [];
  let startAudioCalls = 0;
  let videoAttachCount = 0;
  let audioAttachCount = 0;

  const targetPubVideoInitial = { kind: 'video', isSubscribed: false, setSubscribed(v) { this.isSubscribed = v; } };
  const targetPubAudioInitial = { kind: 'audio', isSubscribed: false, setSubscribed(v) { this.isSubscribed = v; } };
  const wrongRobotPubVideo = { kind: 'video', isSubscribed: false, setSubscribed(v) { this.isSubscribed = v; } };
  const lateTargetPubVideo = { kind: 'video', isSubscribed: false, setSubscribed(v) { this.isSubscribed = v; } };
  const lateTargetPubAudio = { kind: 'audio', isSubscribed: false, setSubscribed(v) { this.isSubscribed = v; } };

  const targetParticipant = {
    identity: `robot-${robotId}`,
    trackPublications: new Map([
      ['v1', targetPubVideoInitial],
      ['a1', targetPubAudioInitial],
    ]),
  };
  const wrongParticipant = {
    identity: 'robot-other-999',
    trackPublications: new Map([['v-other', wrongRobotPubVideo]]),
  };

  let createdRoom = null;
  const listeners = {};
  const emitRoom = (ev, ...args) => {
    for (const fn of listeners[ev] || []) {
      fn(...args);
    }
  };

  class FakeRoom {
    constructor() {
      createdRoom = this;
      this.remoteParticipants = new Map([
        ['target', targetParticipant],
        ['other', wrongParticipant],
      ]);
      this.localParticipant = {
        setMicrophoneEnabled: async (enabled, opts) => {
          micCalls.push({ enabled, opts });
        },
      };
    }
    on(ev, fn) {
      if (!listeners[ev]) listeners[ev] = [];
      listeners[ev].push(fn);
    }
    async connect(url, token, opts) {
      connectCalls.push({ url, token, opts });
      emitRoom('connected');
    }
    async startAudio() {
      startAudioCalls += 1;
    }
    disconnect() {}
  }

  const videoEl = {
    muted: true,
    listeners: {},
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    },
    play: async () => {
      if (videoEl.listeners.playing) videoEl.listeners.playing();
    },
  };
  const audioEl = { muted: false, autoplay: true };
  const statusOverlay = { classList: { add() {}, remove() {} } };
  const statusText = { textContent: '' };
  const liveBadge = { classList: { add() {}, remove() {} } };
  const windowListeners = {};

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    MessageEvent: function MessageEvent(_type, init) {
      this.data = init.data;
    },
    document: {
      getElementById(id) {
        if (id === 'remote-video') return videoEl;
        if (id === 'remote-audio') return html.includes('<audio id="remote-audio"') ? audioEl : null;
        if (id === 'status-overlay') return statusOverlay;
        if (id === 'status-text') return statusText;
        if (id === 'live-badge') return liveBadge;
        return null;
      },
      createElement: () => ({}),
      body: { appendChild: () => {} },
      head: { appendChild: () => {} },
      addEventListener: () => {},
    },
    window: {
      ReactNativeWebView: {
        postMessage: (raw) => postedMessages.push(JSON.parse(raw)),
      },
      LivekitClient: null,
      addEventListener: (type, fn) => {
        if (!windowListeners[type]) windowListeners[type] = [];
        windowListeners[type].push(fn);
      },
    },
    LivekitClient: {
      Room: FakeRoom,
      RoomEvent: {
        Connected: 'connected',
        Reconnecting: 'reconnecting',
        Reconnected: 'reconnected',
        Disconnected: 'disconnected',
        ParticipantConnected: 'participantConnected',
        TrackPublished: 'trackPublished',
        TrackSubscribed: 'trackSubscribed',
        TrackUnsubscribed: 'trackUnsubscribed',
      },
      Track: { Kind: { Video: 'video', Audio: 'audio' } },
      VideoPresets: { h720: { resolution: {} } },
      DisconnectReason: { DUPLICATE_IDENTITY: 'duplicate_identity' },
    },
  };
  sandbox.window.LivekitClient = sandbox.LivekitClient;

  vm.runInNewContext(scriptCode, sandbox);
  await new Promise((r) => setTimeout(r, 20));

  // Simulate late track publications (both video and audio) + another robot + reconnect + defensive audio TrackSubscribed
  emitRoom('trackPublished', lateTargetPubAudio, targetParticipant);
  emitRoom('trackPublished', lateTargetPubVideo, targetParticipant);
  emitRoom('trackPublished', wrongRobotPubVideo, wrongParticipant);

  emitRoom('trackSubscribed', { kind: 'video', attach: () => { videoAttachCount += 1; }, detach: () => {} }, wrongRobotPubVideo, wrongParticipant);
  emitRoom('trackSubscribed', { kind: 'audio', attach: () => { audioAttachCount += 1; return {}; }, detach: () => {} }, targetPubAudioInitial, targetParticipant);
  emitRoom('trackSubscribed', { kind: 'video', attach: () => { videoAttachCount += 1; }, detach: () => {} }, targetPubVideoInitial, targetParticipant);

  emitRoom('reconnecting');
  emitRoom('reconnected');

  for (const fn of windowListeners.message || []) {
    fn({ data: JSON.stringify({ type: 'toggleMic' }) });
    fn({ data: JSON.stringify({ type: 'toggleAudio' }) });
  }

  return {
    html,
    createdRoom,
    connectCalls,
    micCalls,
    startAudioCalls,
    videoAttachCount,
    audioAttachCount,
    targetPubVideoInitial,
    targetPubAudioInitial,
    wrongRobotPubVideo,
    lateTargetPubVideo,
    lateTargetPubAudio,
    videoEl,
    postedMessages,
  };
}

test('LiveKit MONITOR view-only WebView strictly disables autoSubscribe, blocks audio DOM/tracks, ignores other robots, handles late/reconnected video, and keeps ASSIST working', async () => {
  const monitor = await runWebViewMediaSimulation({ mode: 'MONITOR', robotId: 'robot-A' });

  // No <audio> element at all in MONITOR mode
  assert.equal(monitor.html.includes('<audio'), false);
  assert.equal(monitor.connectCalls.length, 1);
  assert.equal(monitor.connectCalls[0].opts.autoSubscribe, false);

  // Never enables local mic, never calls room.startAudio(), never toggles mic/audio even if messaged
  assert.equal(monitor.micCalls.length, 0);
  assert.equal(monitor.startAudioCalls, 0);
  assert.equal(monitor.audioAttachCount, 0);

  // Only target robot-robot-A video publications (initial + late) are subscribed; audio & other robots are NOT subscribed
  assert.equal(monitor.targetPubVideoInitial.isSubscribed, true);
  assert.equal(monitor.lateTargetPubVideo.isSubscribed, true);
  assert.equal(monitor.targetPubAudioInitial.isSubscribed, false);
  assert.equal(monitor.lateTargetPubAudio.isSubscribed, false);
  assert.equal(monitor.wrongRobotPubVideo.isSubscribed, false);

  // Video frames attached only from target robot and video element stays muted; CONNECTED emitted
  assert.equal(monitor.videoAttachCount, 1);
  assert.equal(monitor.videoEl.muted, true);
  assert.ok(monitor.postedMessages.some((m) => m.type === 'status' && m.status === 'CONNECTED'));

  // Regression: Button SOS ASSIST mode STILL keeps autoSubscribe: true, <audio>, mic publish, and startAudio()
  const assist = await runWebViewMediaSimulation({ mode: 'ASSIST', robotId: 'robot-A' });
  assert.equal(assist.html.includes('<audio id="remote-audio"'), true);
  assert.equal(assist.connectCalls.length, 1);
  assert.equal(assist.connectCalls[0].opts.autoSubscribe, true);
  assert.equal(assist.micCalls.length, 2); // 1 initial enable + 1 toggleMic
  assert.equal(assist.startAudioCalls, 1);
  assert.equal(assist.audioAttachCount, 1);
});

test('Auto Fall & Auto Gesture SOS full flow: MONITOR error/retry, explicit Kết thúc xem, /confirm, /false-alarm, and Map route without auto-confirm', async () => {
  // 1. Verify BE 409 conflict explanation when RINGING ASSIST session blocks MONITOR
  const conflictMsg = sosDecision.classifyCameraMonitorOpenError(
    { status: 409, message: 'ROBOT_MEDIA_SESSION_ALREADY_OPEN' },
    [{ sessionId: 'sess-ring', robotId: 'robot-1', mode: 'ASSIST', state: 'RINGING' }],
    'robot-1'
  );
  assert.match(conflictMsg, /MONITOR/i);
  assert.match(conflictMsg, /409/);

  const offlineMsg = sosDecision.classifyCameraMonitorOpenError(
    { status: 422, message: 'MEDIA_DEVICE_NOT_CONNECTED' },
    [],
    'robot-1'
  );
  assert.match(offlineMsg, /Thử lại/);

  // 2. Camera view-only session end reconciliation for AUTO_FALL & AUTO_GESTURE_SOS
  for (const kindCase of [
    {
      incidentId: 'inc-fall-1',
      robotId: 'robot-fall',
      sessionId: 'sess-mon-fall',
      alertId: 'alt-fall',
      alertKind: 'AUTO_FALL',
      incidentType: 'AI_SUSPECTED_FALL',
    },
    {
      incidentId: 'inc-gest-1',
      robotId: 'robot-gest',
      sessionId: 'sess-mon-gest',
      alertId: 'alt-gest',
      alertKind: 'AUTO_GESTURE_SOS',
      incidentType: 'SOS',
    },
  ]) {
    const handled = new Set();
    const ctx = {
      ...kindCase,
      mode: 'MONITOR',
      accountId: 'staff-sos-1',
      serverUrl: 'https://mediassistrover.duckdns.org/api/v1',
    };

    // Modal dismiss, camera error, timeout, wrong robot, or BE preemption NEVER end/confirm
    for (const badEv of [
      { source: 'MODAL_CLOSE', ...kindCase, uiStatus: 'CONNECTING' },
      { source: 'WEBVIEW_STATUS', ...kindCase, uiStatus: 'TIMEOUT', error: 'No frames' },
      { source: 'WEBVIEW_STATUS', ...kindCase, uiStatus: 'CAMERA_LOST', error: 'Lost stream' },
      { source: 'WEBVIEW_STATUS', ...kindCase, robotId: 'robot-WRONG', uiStatus: 'ENDED' },
      {
        source: 'WEBVIEW_STATUS',
        ...kindCase,
        uiStatus: 'ENDED',
        endReason: 'SOS_PREEMPTED_MONITOR',
        backendSession: { ...kindCase, mode: 'MONITOR', state: 'ENDED', endReason: 'SOS_PREEMPTED_MONITOR' },
      },
    ]) {
      const outcome = await sosDecision.reconcileMediaSessionEnd({
        event: badEv,
        activeContext: ctx,
        handledSessionIds: handled,
        fetchSession: async () => ({ ...kindCase, mode: 'MONITOR', state: 'ACTIVE' }),
      });
      assert.notEqual(outcome.kind, 'SESSION_ENDED');
      assert.equal(outcome.confirmCalled, false);
    }

    // Explicit "Kết thúc xem" -> SESSION_ENDED (never auto-confirming)
    const endOutcome = await sosDecision.reconcileMediaSessionEnd({
      event: {
        source: 'UI_END_BUTTON',
        ...kindCase,
        uiStatus: 'ENDED',
        endReason: 'STAFF_ENDED_VIEW',
        backendSession: { ...kindCase, mode: 'MONITOR', state: 'ENDED', endReason: 'STAFF_ENDED_VIEW' },
      },
      activeContext: ctx,
      handledSessionIds: handled,
    });
    assert.equal(endOutcome.kind, 'SESSION_ENDED');
    assert.equal(endOutcome.record.mode, 'MONITOR');
    assert.equal(endOutcome.record.robotId, kindCase.robotId);
    assert.equal(endOutcome.record.incidentId, kindCase.incidentId);
    assert.equal(endOutcome.confirmCalled, false);

    // BE contract: AUTO_FALL (AI_SUSPECTED_FALL) outside active MONITOR requires "Mở lại camera để xác nhận";
    // reopening MONITOR switches action to CONFIRM_NOW -> POST /confirm -> IN_PROGRESS
    const outsideCameraState = sosDecision.getFallConfirmationActionState({
      alertKind: kindCase.alertKind,
      incident: {
        incidentId: kindCase.incidentId,
        incidentType: kindCase.incidentType,
        status: 'OPEN',
      },
      isViewingActiveMonitorForIncident: false,
      hasCompletedCameraView: true,
    });
    if (kindCase.alertKind === 'AUTO_FALL') {
      assert.equal(outsideCameraState.mode, 'REOPEN_CAMERA_TO_CONFIRM');
      assert.equal(outsideCameraState.canSubmitConfirmDirectly, false);
      assert.equal(outsideCameraState.requiresCameraReopen, true);
      assert.equal(outsideCameraState.primaryActionLabel, 'Mở lại camera để xác nhận');
    } else {
      assert.equal(outsideCameraState.mode, 'CONFIRM_NOW');
      assert.equal(outsideCameraState.canSubmitConfirmDirectly, true);
    }

    const insideActiveCameraState = sosDecision.getFallConfirmationActionState({
      alertKind: kindCase.alertKind,
      incident: {
        incidentId: kindCase.incidentId,
        incidentType: kindCase.incidentType,
        status: 'OPEN',
      },
      isViewingActiveMonitorForIncident: true,
      hasCompletedCameraView: true,
    });
    assert.equal(insideActiveCameraState.mode, 'CONFIRM_NOW');
    assert.equal(insideActiveCameraState.canSubmitConfirmDirectly, true);

    // Assigned Staff calls /confirm -> IN_PROGRESS -> route fits map
    const inFlight = new Set();
    const confirmRes = await sosDecision.submitSosConfirmDecision({
      incidentId: kindCase.incidentId,
      inFlightIncidentIds: inFlight,
      confirmIncident: async (id) => ({
        incidentId: id,
        incidentType: kindCase.incidentType,
        status: 'IN_PROGRESS',
        sosResponderAccountId: 'staff-sos-1',
        confirmedByAccountId: 'staff-sos-1',
        confirmedAt: '2026-11-15T12:00:00Z',
      }),
      refreshIncident: async () => null,
    });
    assert.equal(confirmRes.ok, true);
    assert.equal(confirmRes.incident.status, 'IN_PROGRESS');

    const routeEval = sosRoute.evaluateSosRouteAgainstMap({
      incidentId: kindCase.incidentId,
      response: {
        status: 'AVAILABLE',
        mapId: 'map-1',
        mapAssetHash: 'hash-v2',
        unit: 'cm',
        origin: { xCm: 100, yCm: 100, label: 'Phòng trực SOS' },
        destination: { xCm: 400, yCm: 250, label: 'Vị trí cảnh báo AI' },
        points: [{ xCm: 100, yCm: 100 }, { xCm: 400, yCm: 250 }],
        distanceCm: 335,
      },
      activeMap: { mapId: 'map-1', assetHash: 'hash-v2' },
    });
    assert.equal(routeEval.kind, 'AVAILABLE');
    assert.equal(routeEval.route.destination.x, 4);
    assert.equal(routeEval.route.destination.y, 2.5);
  }
});

test('SOS completion works for both BUTTON_SOS and AUTO_FALL/GESTURE_SOS (/confirm -> /resolve -> /close), retries ONLY /close when resolve succeeds, blocks duplicates & unauthorized actors, and refuses still-ACTIVE hangup', async () => {
  const alertSrc = readWorkspaceFile('src/screens/main/AlertScreen.tsx');
  const fallSrc = readWorkspaceFile('src/components/sos/FallDetectionModal.tsx');
  const callSrc = readWorkspaceFile('src/components/media/MediaCallModal.tsx');

  // UI labels & centralized completion handlers (FallDetectionModal no longer swallows resolve directly)
  assert.equal(alertSrc.includes('Xác nhận kết thúc SOS'), true);
  assert.equal(alertSrc.includes('submitSosCompleteDecision'), true);
  assert.equal(alertSrc.includes('submitSosCloseRetry'), true);
  assert.equal(fallSrc.includes('Xác nhận kết thúc SOS'), true);
  assert.equal(fallSrc.includes('incidentApi.resolveIncident'), false);
  assert.equal(callSrc.includes('Kết thúc cuộc gọi'), true);

  // 1. UI_END_BUTTON fails if BE session stays ACTIVE after /end error
  const activeEndFail = await sosDecision.reconcileMediaSessionEnd({
    event: {
      source: 'UI_END_BUTTON',
      sessionId: 'sess-active-fail',
      incidentId: 'inc-active-fail',
      robotId: 'robot-1',
      uiStatus: 'ENDED',
      backendSession: {
        sessionId: 'sess-active-fail',
        robotId: 'robot-1',
        incidentId: 'inc-active-fail',
        mode: 'ASSIST',
        state: 'ACTIVE',
      },
    },
    activeContext: {
      incidentId: 'inc-active-fail',
      robotId: 'robot-1',
      sessionId: 'sess-active-fail',
      mode: 'ASSIST',
    },
    handledSessionIds: new Set(),
  });
  assert.equal(activeEndFail.kind, 'CONNECTION_ERROR');
  assert.equal(activeEndFail.confirmCalled, false);

  // 2. Permission checks across statuses
  const openInc = { incidentId: 'inc-1', status: 'OPEN', sosResponderAccountId: 'staff-sos' };
  const ackInc = { incidentId: 'inc-1', status: 'ACKNOWLEDGED', sosResponderAccountId: 'staff-sos', acknowledgedByAccountId: 'staff-sos' };
  const inProgInc = { incidentId: 'inc-1', status: 'IN_PROGRESS', sosResponderAccountId: 'staff-sos', acknowledgedByAccountId: 'staff-sos' };
  const resolvedInc = { incidentId: 'inc-1', status: 'RESOLVED', sosResponderAccountId: 'staff-sos', acknowledgedByAccountId: 'staff-sos' };
  const closedInc = { incidentId: 'inc-1', status: 'CLOSED', sosResponderAccountId: 'staff-sos' };

  assert.equal(sosDecision.canActOnSosCompletion(openInc, { accountId: 'staff-sos', role: 'STAFF' }).stage, 'NEED_CONFIRM_FIRST');
  assert.equal(sosDecision.canActOnSosCompletion(ackInc, { accountId: 'staff-sos', role: 'STAFF' }).stage, 'NEED_CONFIRM_FIRST');
  assert.equal(sosDecision.canActOnSosCompletion(inProgInc, { accountId: 'staff-sos', role: 'STAFF' }).allowed, true);
  assert.equal(sosDecision.canActOnSosCompletion(inProgInc, { accountId: 'staff-other', role: 'STAFF' }).allowed, false);
  assert.equal(sosDecision.canActOnSosCompletion(inProgInc, { accountId: 'admin-1', role: 'ADMIN' }).allowed, true);
  assert.equal(sosDecision.canActOnSosCompletion(resolvedInc, { accountId: 'staff-sos', role: 'STAFF' }).stage, 'RETRY_CLOSE_ONLY');
  assert.equal(sosDecision.canActOnSosCompletion(closedInc, { accountId: 'staff-sos', role: 'STAFF' }).stage, 'ALREADY_CLOSED');
  assert.equal(sosDecision.canActOnSosCompletion(closedInc, { accountId: 'admin-1', role: 'ADMIN' }).allowed, false);

  // Validation blocks empty or >4000 char resolutionNote
  assert.equal(sosDecision.validateResolutionNote('   ').valid, false);
  assert.equal(sosDecision.validateResolutionNote('x'.repeat(4001)).valid, false);
  assert.equal(sosDecision.validateResolutionNote('  Đã hỗ trợ xong  ').cleaned, 'Đã hỗ trợ xong');

  // 3. Happy path completion for BOTH Button SOS (ASSIST -> confirm -> resolve -> close) AND Auto Fall (MONITOR -> confirm -> resolve -> close)
  for (const flow of [
    { incidentId: 'inc-btn-done', kind: 'BUTTON_SOS' },
    { incidentId: 'inc-fall-done', kind: 'AUTO_FALL' },
  ]) {
    const trace = [];
    const clearedRoutes = [];
    const clearedCalls = [];
    const inFlight = new Set();

    let slowResolve;
    const p1 = sosDecision.submitSosCompleteDecision({
      incidentId: flow.incidentId,
      currentIncident: { incidentId: flow.incidentId, status: 'IN_PROGRESS' },
      actor: { accountId: 'staff-sos', role: 'STAFF' },
      resolutionNote: '  Đã hỗ trợ bệnh nhân tại hiện trường  ',
      inFlightIncidentIds: inFlight,
      resolveIncident: (id, note) => {
        trace.push(['resolve', id, note]);
        return new Promise((r) => {
          slowResolve = () => r({ incidentId: id, status: 'RESOLVED', resolutionNote: note });
        });
      },
      closeIncident: async (id) => {
        trace.push(['close', id]);
        return { incidentId: id, status: 'CLOSED', closedAt: '2026-11-17T12:00:00Z' };
      },
      refreshIncident: async id => ({ ...inProgInc, incidentId: id }),
      clearRouteForIncident: (id) => clearedRoutes.push(id),
      clearCompletedCall: (id) => clearedCalls.push(id),
    });

    // Duplicate click while in flight is blocked
    const dup = await sosDecision.submitSosCompleteDecision({
      incidentId: flow.incidentId,
      currentIncident: { incidentId: flow.incidentId, status: 'IN_PROGRESS' },
      resolutionNote: 'Duplicate click',
      inFlightIncidentIds: inFlight,
      resolveIncident: async () => {
        trace.push(['dup-resolve']);
        return { incidentId: flow.incidentId, status: 'RESOLVED' };
      },
      closeIncident: async () => ({ incidentId: flow.incidentId, status: 'CLOSED' }),
      refreshIncident: async () => null,
    });
    assert.equal(dup.ok, false);
    assert.equal(dup.outcomeKind, 'IN_FLIGHT');

    slowResolve();
    const res1 = await p1;
    assert.equal(res1.ok, true);
    assert.equal(res1.outcomeKind, 'CLOSED');
    assert.equal(res1.closed, true);
    assert.equal(res1.resolveSucceeded, true);
    assert.equal(res1.incident.status, 'CLOSED');
    assert.deepEqual(trace, [
      ['resolve', flow.incidentId, 'Đã hỗ trợ bệnh nhân tại hiện trường'],
      ['close', flow.incidentId],
    ]);
    assert.deepEqual(clearedRoutes, [flow.incidentId]);
    assert.deepEqual(clearedCalls, [flow.incidentId]);
  }

  // 4. Partial failure: /resolve succeeds (RESOLVED), /close fails -> re-reads incident, keeps RESOLVED, then retries ONLY /close
  const partialInFlight = new Set();
  const partialCalls = [];
  let refreshedOnError = 0;
  let clearedRouteCount = 0;

  const partialRes = await sosDecision.submitSosCompleteDecision({
    incidentId: 'inc-partial-1',
    currentIncident: { incidentId: 'inc-partial-1', status: 'IN_PROGRESS', sosResponderAccountId: 'staff-sos' },
    actor: { accountId: 'staff-sos', role: 'STAFF' },
    resolutionNote: 'Đã xử lý xong té ngã',
    inFlightIncidentIds: partialInFlight,
    resolveIncident: async (id, note) => {
      partialCalls.push(['resolve', id, note]);
      return { incidentId: id, status: 'RESOLVED', resolutionNote: note, sosResponderAccountId: 'staff-sos' };
    },
    closeIncident: async (id) => {
      partialCalls.push(['close', id]);
      throw { status: 500, message: 'Internal Server Error during close' };
    },
    refreshIncident: async (id) => {
      if (partialCalls.length === 0) return { ...inProgInc, incidentId: id };
      refreshedOnError += 1;
      partialCalls.push(['refresh', id]);
      return { incidentId: id, status: 'RESOLVED', resolutionNote: 'Đã xử lý xong té ngã', sosResponderAccountId: 'staff-sos' };
    },
    clearRouteForIncident: () => {
      clearedRouteCount += 1;
    },
  });

  assert.equal(partialRes.ok, false);
  assert.equal(partialRes.outcomeKind, 'RESOLVED_CLOSE_FAILED');
  assert.equal(partialRes.resolveSucceeded, true);
  assert.equal(partialRes.closed, false);
  assert.equal(partialRes.incident.status, 'RESOLVED');
  assert.equal(refreshedOnError, 1);
  assert.equal(clearedRouteCount, 1);

  // Retry completion now calls ONLY /close (never calls /resolve again!)
  const retryCalls = [];
  const retryRes = await sosDecision.submitSosCompleteDecision({
    incidentId: 'inc-partial-1',
    currentIncident: partialRes.incident,
    actor: { accountId: 'staff-sos', role: 'STAFF' },
    resolutionNote: 'Should not re-send resolve',
    inFlightIncidentIds: partialInFlight,
    resolveIncident: async () => {
      retryCalls.push('unexpected-resolve');
      throw new Error('resolve MUST NOT be called when status is RESOLVED');
    },
    closeIncident: async (id) => {
      retryCalls.push(['close', id]);
      return { incidentId: id, status: 'CLOSED', closedAt: '2026-11-17T12:05:00Z' };
    },
    refreshIncident: async (id) => {
      retryCalls.push(['refresh', id]);
      return { ...resolvedInc, incidentId: id };
    },
  });
  assert.equal(retryRes.ok, true);
  assert.equal(retryRes.outcomeKind, 'CLOSED');
  assert.equal(retryRes.resolveCalled, false);
  assert.equal(retryRes.closeCalled, true);
  assert.equal(retryRes.incident.status, 'CLOSED');
  assert.deepEqual(retryCalls, [
    ['refresh', 'inc-partial-1'],
    ['close', 'inc-partial-1'],
  ]);

  // 5. Already closed incident does not call /resolve or /close redundantly
  const alreadyCalls = [];
  const alreadyRes = await sosDecision.submitSosCompleteDecision({
    incidentId: 'inc-closed-already',
    currentIncident: { incidentId: 'inc-closed-already', status: 'CLOSED' },
    resolutionNote: 'Test note',
    inFlightIncidentIds: new Set(),
    resolveIncident: async () => {
      alreadyCalls.push('resolve');
      return { incidentId: 'inc-closed-already', status: 'CLOSED' };
    },
    closeIncident: async () => {
      alreadyCalls.push('close');
      return { incidentId: 'inc-closed-already', status: 'CLOSED' };
    },
    refreshIncident: async () => null,
  });
  assert.equal(alreadyRes.ok, true);
  assert.equal(alreadyRes.outcomeKind, 'ALREADY_CLOSED');
  assert.deepEqual(alreadyCalls, []);
});

test('Fall review fixes: /location API, MONITOR acceptSession, active-camera confirm/false-alarm & error unlock, and 403/MEDIA_FALL_REVIEW_NOT_ACTIVE', async () => {
  const endpointsMod = loadTsModule('src/api/endpoints.ts');
  assert.equal(endpointsMod.ENDPOINTS.INCIDENTS.LOCATION('inc-99'), '/emergency-incidents/inc-99/location');

  const getCalls = [];
  const incidentApiMod = loadTsModule('src/api/modules/incident.api.ts', {
    '../client': {
      apiClient: {
        get: async (url) => {
          getCalls.push(url);
          return { status: 'PREVIEW', mapId: 'map-1' };
        },
        post: async () => ({}),
      },
    },
    '../endpoints': endpointsMod,
  });
  const locRes = await incidentApiMod.incidentApi.getIncidentLocation('inc-99');
  assert.deepEqual(getCalls, ['/emergency-incidents/inc-99/location']);
  assert.equal(locRes.status, 'PREVIEW');

  // 403 classification explains SOS routing / assigned responder mismatch
  const unassigned403 = sosDecision.classifyCameraMonitorOpenError(
    { status: 403, message: 'Bạn không có quyền thực hiện thao tác này' },
    [],
    'robot-0e3f1083',
    {
      incidentId: 'inc-fall-403',
      sosRoutingStatus: 'ESCALATED',
      sosResponderAccountId: 'staff-assigned-2',
    }
  );
  assert.match(unassigned403, /ESCALATED|phân công/i);

  const otherResponder403 = sosDecision.classifyCameraMonitorOpenError(
    { status: 403, message: 'Bạn không có quyền thực hiện thao tác này' },
    [{ sessionId: 'sess-ring', robotId: 'robot-0e3f1083', mode: 'MONITOR', state: 'RINGING' }],
    'robot-0e3f1083',
    {
      incidentId: 'inc-fall-403-2',
      sosRoutingStatus: 'ASSIGNED',
      sosResponderAccountId: 'staff-assigned-2',
    }
  );
  assert.match(otherResponder403, /nhân viên trực SOS được phân công|ADMIN/);

  // MEDIA_FALL_REVIEW_NOT_ACTIVE classification works across 409 & 422
  for (const status of [409, 422]) {
    const info = sosDecision.classifySosDecisionError({ status, message: 'MEDIA_FALL_REVIEW_NOT_ACTIVE' });
    assert.equal(info.code, 'MEDIA_FALL_REVIEW_NOT_ACTIVE');
    assert.equal(info.kind, 'VALIDATION');
    assert.equal(info.shouldRefreshIncident, true);
    assert.match(info.message, /Xem camera robot/);
  }

  // UI & screen wiring checks
  const alertSrc = readWorkspaceFile('src/screens/main/AlertScreen.tsx');
  const callSrc = readWorkspaceFile('src/components/media/MediaCallModal.tsx');
  const fallSrc = readWorkspaceFile('src/components/sos/FallDetectionModal.tsx');

  assert.equal(alertSrc.includes('acceptSession('), true);
  assert.equal(alertSrc.includes('dataJson.media_session_id'), true);
  assert.equal(alertSrc.includes('fetchIncidentLocationSummary'), true);
  assert.equal(alertSrc.includes('onConfirmWhileViewing'), true);
  assert.equal(alertSrc.includes('onFalseAlarmWhileViewing'), true);
  assert.equal(alertSrc.includes('onOpenMapRouteWhileViewing'), true);
  assert.equal(alertSrc.includes('MEDIA_FALL_REVIEW_NOT_ACTIVE'), true);

  assert.equal(callSrc.includes('handleDismissOnly'), true);
  assert.equal(callSrc.includes('Xác nhận sự cố'), true);
  assert.equal(callSrc.includes('Báo nhầm'), true);
  assert.equal(callSrc.includes('Xem đường đến SOS'), true);
  assert.equal(callSrc.includes('styles.locationBanner'), false);

  assert.equal(fallSrc.includes('locationSummary'), true);
  assert.equal(fallSrc.includes('Xem vị trí trên bản đồ'), true);
  assert.equal(fallSrc.includes('0.18'), false);
});

test('Fall /location PREVIEW, PATIENT_RGBD vs ROBOT_VIEWPOINT, cameraRangeM, robotApproach, fallbackLocations on UNAVAILABLE, and no (0,0) coercion', () => {
  const basisPatient = sosRoute.formatDestinationBasisLabel('PATIENT_RGBD');
  const basisRobot = sosRoute.formatDestinationBasisLabel('ROBOT_VIEWPOINT');
  assert.ok(basisPatient.length > 0 && basisRobot.length > 0);
  assert.notEqual(basisPatient, basisRobot);

  const previewResponse = {
    status: 'PREVIEW',
    mapId: 'map-1',
    mapAssetHash: 'hash-v2',
    unit: 'cm',
    origin: null,
    destination: { xCm: 250, yCm: 180, label: 'Bệnh nhân té ngã' },
    patientLocation: { xCm: 250, yCm: 180, label: 'Bệnh nhân té ngã' },
    robotObservationLocation: { xCm: 100, yCm: 100, label: 'Vị trí Robot quan sát' },
    robotApproach: {
      endpointName: 'Điểm robot tiếp cận',
      position: { xCm: 190, yCm: 150 },
      distanceToPatientCm: 65,
    },
    cameraRangeM: 1.85,
    destinationBasis: 'PATIENT_RGBD',
    destinationCapturedAt: '2026-11-18T10:00:00Z',
    points: [],
  };

  const summary = sosRoute.formatFallLocationSummary(previewResponse);
  assert.ok(summary && summary.includes('1.85'));
  assert.equal(sosRoute.formatFallLocationSummary(null), null);

  const parsedPreview = sosRoute.parseSosResponseRoute('inc-prev-1', previewResponse);
  assert.equal(parsedPreview.status, 'PREVIEW');
  assert.ok(parsedPreview.route);
  assert.equal(parsedPreview.route.isPreviewOnly, true);
  assert.equal(parsedPreview.route.origin, null);
  assert.equal(parsedPreview.route.destination.x, 2.5);
  assert.equal(parsedPreview.route.destination.y, 1.8);
  assert.equal(parsedPreview.route.patientLocation.x, 2.5);
  assert.equal(parsedPreview.route.robotObservationLocation.x, 1);
  assert.equal(parsedPreview.route.robotApproach.position.x, 1.9);
  assert.equal(parsedPreview.route.robotApproach.position.y, 1.5);
  assert.equal(parsedPreview.route.robotApproach.distanceToPatientCm, 65);
  assert.equal(parsedPreview.route.cameraRangeM, 1.85);
  assert.equal(parsedPreview.route.destinationBasis, 'PATIENT_RGBD');

  const evaluatedPreview = sosRoute.evaluateSosRouteAgainstMap({
    incidentId: 'inc-prev-1',
    response: previewResponse,
    activeMap: { mapId: 'map-1', assetHash: 'hash-v2' },
  });
  assert.ok(evaluatedPreview.kind === 'PREVIEW' || evaluatedPreview.kind === 'AVAILABLE', `Unexpected kind: ${evaluatedPreview.kind}`);
  assert.ok(evaluatedPreview.route);
  assert.equal(evaluatedPreview.route.isPreviewOnly, true);
  assert.equal(evaluatedPreview.route.origin, null);

  // UNAVAILABLE (NO_PATH) still preserves valid fallbackLocations when map/hash match
  const noPathWithFallLocations = {
    status: 'NO_PATH',
    reason: 'Chưa có tuyến A* tới hành lang',
    mapId: 'map-1',
    mapAssetHash: 'hash-v2',
    unit: 'cm',
    destinationBasis: 'ROBOT_VIEWPOINT',
    patientLocation: null,
    robotObservationLocation: { xCm: 320, yCm: 240, label: 'Robot tuần tra' },
    points: [],
  };
  const evaluatedNoPath = sosRoute.evaluateSosRouteAgainstMap({
    incidentId: 'inc-no-path-fall',
    response: noPathWithFallLocations,
    activeMap: { mapId: 'map-1', assetHash: 'hash-v2' },
  });
  assert.equal(evaluatedNoPath.kind, 'UNAVAILABLE');
  assert.ok(evaluatedNoPath.fallbackLocations);
  assert.equal(evaluatedNoPath.fallbackLocations.patientLocation, null);
  assert.equal(evaluatedNoPath.fallbackLocations.robotObservationLocation.x, 3.2);
  assert.equal(evaluatedNoPath.fallbackLocations.robotObservationLocation.y, 2.4);

  // Missing/null coordinates must NEVER coerce into (0, 0)
  const missingCoordsParsed = sosRoute.parseSosResponseRoute('inc-null-coords', {
    status: 'NO_COORDINATES',
    mapId: 'map-1',
    origin: { xCm: null, yCm: null },
    destination: { xCm: undefined, yCm: 100 },
    patientLocation: { xCm: null, yCm: 50 },
    robotObservationLocation: { xCm: undefined, yCm: undefined },
    points: [{ xCm: null, yCm: 0 }],
  });
  assert.equal(missingCoordsParsed.route ?? null, null);
  assert.equal(missingCoordsParsed.fallbackLocations ?? null, null);
});

test('MainNavigator keeps AlertScreen mounted lazily-false on Map tab and runs BACKGROUND_WATCHDOG immediately', () => {
  const navSrc = readWorkspaceFile('src/navigation/MainNavigator.tsx');
  assert.equal(navSrc.includes('detachInactiveScreens={false}'), true);
  assert.equal(/name="Favorites"[\s\S]*?lazy:\s*false/.test(navSrc), true);

  // Staff opens app on Map tab (Home) -> AlertScreen is unfocused while appState is active
  const planOnMapTab = pollingPolicy.getAlertPollingPlan({ isFocused: false, appState: 'active' });
  assert.equal(planOnMapTab.mode, 'BACKGROUND_WATCHDOG');
  assert.equal(planOnMapTab.intervalMs, 6000);
  assert.equal(planOnMapTab.pageSize, 20);

  const planInBackground = pollingPolicy.getAlertPollingPlan({
    isFocused: false,
    appState: 'background',
  });
  assert.equal(planInBackground.mode, 'PAUSED');
});

test('SOS background watchdog picks newly arriving BUTTON_SOS even if older alerts exist, clears stale OPEN entries, and separates ASSIST vs MONITOR', () => {
  const dismissedOldFallAlert = {
    alertId: 'alert-old-fall',
    incidentId: 'inc-old-fall',
    notificationType: 'SOS',
    severity: 'WARNING',
    status: 'OPEN',
    createdAt: '2026-11-19T10:43:16Z',
    dataJson: {
      source: 'CONTINUOUS_VISION_AI',
      source_event_type: 'SUSPECTED_FALL',
      robot_code: 'mar-v1',
    },
  };
  const brandNewButtonSosAlert = {
    alertId: 'alert-new-btn-sos',
    incidentId: 'inc-new-btn-sos',
    notificationType: 'SOS',
    severity: 'CRITICAL',
    status: 'OPEN',
    createdAt: '2026-11-19T12:01:42Z',
    dataJson: {
      source_payload_hash: 'sha256-btn-sos',
      robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f',
      media_session_id: 'sess-assist-1',
    },
  };
  const prevClosedAlert = {
    alertId: 'alert-closed-prev',
    incidentId: 'inc-closed-prev',
    notificationType: 'SOS',
    severity: 'CRITICAL',
    status: 'CLOSED',
    createdAt: '2026-11-19T09:00:00Z',
    dataJson: { source_payload_hash: 'sha256-old' },
  };
  const resolvedElsewhereOpenAlert = {
    alertId: 'alert-ack-elsewhere',
    incidentId: 'inc-ack-elsewhere',
    notificationType: 'SOS',
    severity: 'CRITICAL',
    status: 'OPEN',
    createdAt: '2026-11-19T10:00:00Z',
    dataJson: {},
  };

  // Merge background poll (`status=OPEN`): drops alerts no longer OPEN on BE, puts newest OPEN first, keeps non-OPEN history
  const merged = sosWatchdog.mergeBackgroundOpenAlerts(
    [resolvedElsewhereOpenAlert, prevClosedAlert],
    [dismissedOldFallAlert, brandNewButtonSosAlert],
    50
  );
  assert.deepEqual(
    merged.map((a) => a.alertId),
    ['alert-new-btn-sos', 'alert-old-fall', 'alert-closed-prev']
  );

  // Even though alert-old-fall was already prompted/dismissed, brandNewButtonSosAlert is selected
  const promptedAlerts = new Set(['alert-old-fall']);
  const picked = sosWatchdog.pickNextUrgentAlertToPrompt({
    alerts: merged,
    incidents: [
      { incidentId: 'inc-old-fall', incidentType: 'AI_SUSPECTED_FALL', status: 'OPEN' },
      { incidentId: 'inc-new-btn-sos', incidentType: 'SOS', status: 'OPEN' },
    ],
    promptedAlertIds: promptedAlerts,
  });
  assert.ok(picked);
  assert.equal(picked.alert.alertId, 'alert-new-btn-sos');
  assert.equal(picked.kind, 'BUTTON_SOS');
  assert.equal(picked.needsIncidentLookup, false);

  // Matching RINGING ASSIST session on same robot+incident triggers BUTTON_SOS, ignores wrong robot, deduplicates via Set
  const promptedSessions = new Set();
  const matched = sosWatchdog.findMatchingRingingAssistAlert({
    sessions: [
      {
        sessionId: 'sess-wrong-robot',
        incidentId: 'inc-new-btn-sos',
        robotId: 'other-robot-id',
        mode: 'ASSIST',
        state: 'RINGING',
      },
      {
        sessionId: 'sess-assist-1',
        incidentId: 'inc-new-btn-sos',
        robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f',
        mode: 'ASSIST',
        state: 'RINGING',
      },
    ],
    alerts: merged,
    incidents: [
      { incidentId: 'inc-old-fall', incidentType: 'AI_SUSPECTED_FALL', status: 'OPEN' },
      { incidentId: 'inc-new-btn-sos', incidentType: 'SOS', status: 'OPEN' },
    ],
    promptedSessionIds: promptedSessions,
    resolveRobotId: (a) => a.dataJson?.robotId,
  });
  assert.ok(matched);
  assert.equal(matched.session.sessionId, 'sess-assist-1');
  assert.equal(matched.kind, 'BUTTON_SOS');

  promptedSessions.add('sess-assist-1');
  const dupMatched = sosWatchdog.findMatchingRingingAssistAlert({
    sessions: [
      {
        sessionId: 'sess-assist-1',
        incidentId: 'inc-new-btn-sos',
        robotId: '0e3f1083-2546-4f45-8004-5eda5cb75a6f',
        mode: 'ASSIST',
        state: 'RINGING',
      },
    ],
    alerts: merged,
    incidents: [{ incidentId: 'inc-new-btn-sos', incidentType: 'SOS', status: 'OPEN' }],
    promptedSessionIds: promptedSessions,
    resolveRobotId: (a) => a.dataJson?.robotId,
  });
  assert.equal(dupMatched, null);

  // MONITOR fall alerts never get confused with BUTTON_SOS when unprompted fall arrives alone
  const fallPicked = sosWatchdog.pickNextUrgentAlertToPrompt({
    alerts: [dismissedOldFallAlert],
    incidents: [{ incidentId: 'inc-old-fall', incidentType: 'AI_SUSPECTED_FALL', status: 'OPEN' }],
    promptedAlertIds: new Set(),
  });
  assert.ok(fallPicked);
  assert.equal(fallPicked.kind, 'AUTO_FALL');
  assert.equal(sosDecision.getMediaViewerPolicyForAlertKind(fallPicked.kind).mode, 'MONITOR');
  assert.equal(sosDecision.getMediaViewerPolicyForAlertKind(picked.kind).mode, 'ASSIST');
});

test('Acceptance Scenarios A-D: fall camera return unlock, direct Map tab route sync, endpoint selection by type/status, session mismatch guard, and UNAVAILABLE reasons', async () => {
  const store = sosContextStoreMod.useSosContextStore;
  store.getState().resetAll();

  const serverUrl = 'https://mediassistrover.duckdns.org/api/v1';
  const accountId = 'f84f0c42-ac98-4f1c-833a-d93b2e1a47fc';

  // ─── Scenario A: Button SOS -> end ASSIST -> confirm -> tap Bản đồ tab directly -> route or server UNAVAILABLE -> complete -> cleared ───
  const btnSosIncId = '63794c07-abca-4f1b-9dfe-8ea9864cb1a9';

  // Before /confirm, Map API planner does NOT call /response-route prematurely
  const beforeConfirmBtnPlan = sosDecision.selectSosMapIncidentApiPlan({
    incidentId: btnSosIncId,
    incident: { incidentId: btnSosIncId, incidentType: 'SOS', status: 'ACKNOWLEDGED' },
    fallbackKind: 'BUTTON_SOS',
  });
  assert.equal(beforeConfirmBtnPlan.action, 'AWAITING_SOS_CONFIRMATION');

  // After /confirm -> IN_PROGRESS, AlertScreen persists active incident in useSosContextStore
  store.getState().setActiveSosIncident(
    {
      incidentId: btnSosIncId,
      incidentType: 'SOS',
      alertKind: 'BUTTON_SOS',
      status: 'IN_PROGRESS',
      mapId: 'f5448b68-db7c-4240-8215-d3de3c8d2934',
      confirmedAt: 1795248000000,
    },
    serverUrl,
    accountId
  );

  // Tapping Bản đồ bottom tab directly (without route.params.focusSosIncidentId) resolves the exact active incident
  const directTabIncident = store.getState().getActiveSosIncident(serverUrl, accountId);
  assert.ok(directTabIncident);
  assert.equal(directTabIncident.incidentId, btnSosIncId);

  const afterConfirmBtnPlan = sosDecision.selectSosMapIncidentApiPlan({
    incidentId: directTabIncident.incidentId,
    incident: { incidentId: btnSosIncId, incidentType: 'SOS', status: 'IN_PROGRESS' },
  });
  assert.equal(afterConfirmBtnPlan.action, 'FETCH_RESPONSE_ROUTE');

  // Check FOUND route vs server UNAVAILABLE reasons (SOS_POSITION_MISSING & old room on other map ORIGIN_ENDPOINT_MISSING_ON_MAP)
  const foundRouteEval = sosRoute.evaluateSosRouteAgainstMap({
    incidentId: btnSosIncId,
    response: {
      status: 'FOUND',
      mapId: 'f5448b68-db7c-4240-8215-d3de3c8d2934',
      mapAssetHash: 'hash-truong-v1',
      unit: 'cm',
      origin: { xCm: -18, yCm: 76, label: 'Phòng sos (SOS_05)' },
      destination: { xCm: 280, yCm: 140, label: 'Vị trí SOS bấm nút' },
      points: [
        { xCm: -18, yCm: 76 },
        { xCm: 120, yCm: 76 },
        { xCm: 280, yCm: 140 },
      ],
      distanceCm: 365,
    },
    activeMap: { mapId: 'f5448b68-db7c-4240-8215-d3de3c8d2934', assetHash: 'hash-truong-v1' },
  });
  assert.equal(foundRouteEval.kind, 'AVAILABLE');
  assert.equal(foundRouteEval.route.points.length, 3);
  assert.equal(foundRouteEval.route.origin.x, -0.18);
  assert.equal(foundRouteEval.route.destination.x, 2.8);

  const missingPosEval = sosRoute.evaluateSosRouteAgainstMap({
    incidentId: btnSosIncId,
    response: { status: 'UNAVAILABLE', reason: 'SOS_POSITION_MISSING', points: [] },
    activeMap: { mapId: 'f5448b68-db7c-4240-8215-d3de3c8d2934', assetHash: 'hash-truong-v1' },
  });
  assert.equal(missingPosEval.kind, 'UNAVAILABLE');
  assert.match(missingPosEval.reason, /tọa độ vị trí lúc báo SOS|xM\/yM/i);

  const roomWrongMapEval = sosRoute.evaluateSosRouteAgainstMap({
    incidentId: btnSosIncId,
    response: { status: 'UNAVAILABLE', reason: 'NO_ENDPOINT_ON_INCIDENT_MAP', points: [] },
    activeMap: { mapId: 'f5448b68-db7c-4240-8215-d3de3c8d2934', assetHash: 'hash-truong-v1' },
  });
  assert.equal(roomWrongMapEval.kind, 'UNAVAILABLE');
  assert.match(roomWrongMapEval.reason, /Endpoint|bản đồ khác/i);

  // Completing incident (/resolve -> /close) invalidates route AND removes active incident from direct Map tab
  store.getState().invalidateRouteForIncident(btnSosIncId, serverUrl, accountId);
  assert.equal(store.getState().getActiveSosIncident(serverUrl, accountId), null);

  // ─── Scenario B & C: Fall camera -> end view -> Map preview (/location) -> return -> reopen camera -> confirm -> route -> complete ───
  const fallIncId = '666c0c16-fd55-4815-9839-5f3958878f44';

  // Before /confirm, Map uses /location ONLY (never /response-route -> 422 fallback)
  const fallPreviewPlan = sosDecision.selectSosMapIncidentApiPlan({
    incidentId: fallIncId,
    incident: { incidentId: fallIncId, incidentType: 'AI_SUSPECTED_FALL', status: 'OPEN' },
  });
  assert.equal(fallPreviewPlan.action, 'FETCH_FALL_LOCATION_PREVIEW');

  // After ending camera view and returning from Map tab to AlertScreen:
  // UI offers "Mở lại camera để xác nhận" (no guarantee-to-422 direct confirm)
  const returnActionState = sosDecision.getFallConfirmationActionState({
    alertKind: 'AUTO_FALL',
    incident: { incidentId: fallIncId, incidentType: 'AI_SUSPECTED_FALL', status: 'ACKNOWLEDGED' },
    isViewingActiveMonitorForIncident: false,
    hasCompletedCameraView: true,
  });
  assert.equal(returnActionState.mode, 'REOPEN_CAMERA_TO_CONFIRM');
  assert.equal(returnActionState.primaryActionLabel, 'Mở lại camera để xác nhận');

  // Confirming either after reopening camera OR directly while still viewing initial MONITOR transitions to IN_PROGRESS
  store.getState().setActiveSosIncident(
    {
      incidentId: fallIncId,
      incidentType: 'AI_SUSPECTED_FALL',
      alertKind: 'AUTO_FALL',
      status: 'IN_PROGRESS',
      mapId: 'f5448b68-db7c-4240-8215-d3de3c8d2934',
      confirmedAt: 1795248050000,
    },
    serverUrl,
    accountId
  );

  // Tapping Map tab directly upgrades to FETCH_RESPONSE_ROUTE
  const fallRoutePlan = sosDecision.selectSosMapIncidentApiPlan({
    incidentId: fallIncId,
    incident: { incidentId: fallIncId, incidentType: 'AI_SUSPECTED_FALL', status: 'IN_PROGRESS' },
  });
  assert.equal(fallRoutePlan.action, 'FETCH_RESPONSE_ROUTE');

  // Marking FALSE_ALARM or RESOLVED/CLOSED clears route and active incident
  const falseAlarmPlan = sosDecision.selectSosMapIncidentApiPlan({
    incidentId: fallIncId,
    incident: { incidentId: fallIncId, incidentType: 'AI_SUSPECTED_FALL', status: 'FALSE_ALARM' },
  });
  assert.equal(falseAlarmPlan.action, 'CLEAR_TERMINAL');
  store.getState().setActiveSosIncident(
    { incidentId: fallIncId, status: 'FALSE_ALARM' },
    serverUrl,
    accountId
  );
  assert.equal(store.getState().getActiveSosIncident(serverUrl, accountId), null);

  // ─── Scenario D: Edge cases & races ───
  // D1: Late Session A callback MUST NEVER close active Session B
  const lateSessionAOutcome = await sosDecision.reconcileMediaSessionEnd({
    event: {
      source: 'WEBVIEW_STATUS',
      sessionId: 'sess-A-old',
      incidentId: 'inc-B-new',
      robotId: 'robot-1',
      uiStatus: 'ENDED',
    },
    activeContext: {
      incidentId: 'inc-B-new',
      robotId: 'robot-1',
      sessionId: 'sess-B-active',
      mode: 'MONITOR',
    },
    handledSessionIds: new Set(),
  });
  assert.equal(lateSessionAOutcome.kind, 'CONTEXT_MISMATCH');

  // D2: Multiple incidents -> keeps exact confirmed incident (never defaults to index 0)
  store.getState().setActiveSosIncident(
    { incidentId: 'inc-first-open', incidentType: 'SOS', status: 'OPEN' },
    serverUrl,
    accountId
  );
  store.getState().setActiveSosIncident(
    { incidentId: 'inc-second-confirmed', incidentType: 'SOS', status: 'IN_PROGRESS', confirmedAt: 1795248100000 },
    serverUrl,
    accountId
  );
  assert.equal(store.getState().getActiveSosIncident(serverUrl, accountId).incidentId, 'inc-second-confirmed');

  // D3: Confirm network error unlocks inFlightIncidentIds and allows retry; double-tap blocked
  const confirmInFlight = new Set();
  const netErrConfirm = await sosDecision.submitSosConfirmDecision({
    incidentId: 'inc-net-err',
    inFlightIncidentIds: confirmInFlight,
    confirmIncident: async () => {
      throw new Error('Network timeout');
    },
    refreshIncident: async () => null,
  });
  assert.equal(netErrConfirm.ok, false);
  assert.equal(confirmInFlight.has('inc-net-err'), false);

  // D4: Late FOUND response after /resolve or /false-alarm rejected by SosRouteRequestGuard
  const routeGuard = new sosRoute.SosRouteRequestGuard();
  const scope = { serverUrl, accountId, incidentId: 'inc-second-confirmed' };
  const tok = routeGuard.begin(scope);
  routeGuard.invalidate();
  assert.equal(routeGuard.isCurrent(tok, scope), false);

  // D5: Source wiring assertions for UI modals, blur cleanup, session-id check, and direct Map tab routing
  const alertSrc = readWorkspaceFile('src/screens/main/AlertScreen.tsx');
  const mapSrc = readWorkspaceFile('src/screens/main/MapScreen.tsx');
  const fallModalSrc = readWorkspaceFile('src/components/sos/FallDetectionModal.tsx');
  const callModalSrc = readWorkspaceFile('src/components/media/MediaCallModal.tsx');

  assert.equal(alertSrc.includes('inFlightAlertIdRef'), true);
  assert.equal(alertSrc.includes("navigation.addListener('blur'"), true);
  assert.equal(alertSrc.includes('getFallConfirmationActionState'), true);
  assert.equal(alertSrc.includes('setActiveSosIncident'), true);
  assert.equal(fallModalSrc.includes('getFallConfirmationActionState'), true);
  assert.equal(fallModalSrc.includes('onRequestClose={onClose}'), true);
  assert.equal(callModalSrc.includes('emittedEndKeysRef.current.clear()'), true);
  assert.equal(mapSrc.includes('selectSosMapIncidentApiPlan'), true);
  assert.equal(mapSrc.includes('activeIncidentByUserScope'), true);
});

test('Estimated fall coordinates, CAMERA_ONLY fallback basis, 12-API endpoints, and auto-sync helpers work cleanly', async () => {
  // 1. PREVIEW (/location) preserves estimatedPatientLocation while keeping verified patientLocation null
  const previewWithEstimate = sosRoute.parseSosResponseRoute('inc-est-prev', {
    status: 'PREVIEW',
    mapId: 'map-1',
    mapAssetHash: 'hash-v2',
    unit: 'cm',
    destination: { xCm: 216.42, yCm: -503.44 },
    destinationBasis: 'ROBOT_VIEWPOINT',
    destinationCapturedAt: '2026-12-18T03:17:51.131742Z',
    patientLocation: null,
    robotObservationLocation: { xCm: 216.42, yCm: -503.44 },
    estimatedPatientLocation: { xCm: 172.12, yCm: -486.13 },
    estimateMethod: 'KEN_BOX_CLUSTER',
    estimatedRangeM: 0.412,
    estimatedCapturedAt: '2026-12-18T03:17:51.301500Z',
    points: [],
  });
  assert.equal(previewWithEstimate.status, 'PREVIEW');
  assert.ok(previewWithEstimate.route);
  assert.equal(previewWithEstimate.route.patientLocation, null);
  assert.ok(previewWithEstimate.route.estimatedPatientLocation);
  const approxEqual = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-6, `Expected ${actual} ~= ${expected}`);
  approxEqual(previewWithEstimate.route.estimatedPatientLocation.x, 1.7212);
  approxEqual(previewWithEstimate.route.estimatedPatientLocation.y, -4.8613);
  assert.equal(previewWithEstimate.route.estimateMethod, 'KEN_BOX_CLUSTER');
  assert.equal(previewWithEstimate.route.estimatedRangeM, 0.412);
  approxEqual(previewWithEstimate.route.robotObservationLocation.x, 2.1642);
  approxEqual(previewWithEstimate.route.robotObservationLocation.y, -5.0344);

  const estSummary = sosRoute.formatFallLocationSummary({
    status: 'PREVIEW',
    destinationBasis: 'ROBOT_VIEWPOINT',
    estimatedPatientLocation: { xCm: 172.12, yCm: -486.13 },
    estimatedRangeM: 0.412,
    robotObservationLocation: { xCm: 216.42, yCm: -503.44 },
    points: [],
  });
  assert.match(estSummary || '', /0\.41 m/);
  assert.match(estSummary || '', /ước tính/i);

  // 2. UNAVAILABLE + PATIENT_LOCATION_UNAVAILABLE (/response-route) preserves estimatedPatientLocation
  const unavailableWithEstimate = sosRoute.parseSosResponseRoute('inc-est-route', {
    status: 'UNAVAILABLE',
    reason: 'PATIENT_LOCATION_UNAVAILABLE',
    mapId: 'map-1',
    mapAssetHash: 'hash-v2',
    unit: 'cm',
    destination: null,
    destinationBasis: null,
    patientLocation: null,
    robotObservationLocation: { xCm: 216.42, yCm: -503.44 },
    estimatedPatientLocation: { xCm: 172.12, yCm: -486.13 },
    estimateMethod: 'KEN_BOX_CLUSTER',
    estimatedRangeM: 0.412,
    estimatedCapturedAt: '2026-12-18T03:17:51.301500Z',
    points: [],
  });
  assert.equal(unavailableWithEstimate.route, null);
  assert.ok(unavailableWithEstimate.fallbackLocations);
  assert.equal(unavailableWithEstimate.fallbackLocations.patientLocation, null);
  approxEqual(unavailableWithEstimate.fallbackLocations.estimatedPatientLocation.x, 1.7212);
  approxEqual(unavailableWithEstimate.fallbackLocations.estimatedPatientLocation.y, -4.8613);
  approxEqual(unavailableWithEstimate.fallbackLocations.robotObservationLocation.x, 2.1642);
  approxEqual(unavailableWithEstimate.fallbackLocations.robotObservationLocation.y, -5.0344);
  assert.equal(unavailableWithEstimate.fallbackLocations.destinationBasis, 'PATIENT_RGBD_ESTIMATE');

  // 3. CAMERA_ONLY /response-route without patient or estimate resolves destinationBasis === ROBOT_VIEWPOINT
  const cameraOnlyUnavailable = sosRoute.parseSosResponseRoute('inc-cam-only', {
    status: 'UNAVAILABLE',
    reason: 'PATIENT_LOCATION_UNAVAILABLE',
    mapId: 'map-1',
    mapAssetHash: 'hash-v2',
    unit: 'cm',
    destination: null,
    destinationBasis: null,
    patientLocation: null,
    estimatedPatientLocation: null,
    robotObservationLocation: { xCm: 216.34, yCm: -507.48 },
    points: [],
  });
  assert.ok(cameraOnlyUnavailable.fallbackLocations);
  assert.equal(cameraOnlyUnavailable.fallbackLocations.patientLocation, null);
  assert.equal(cameraOnlyUnavailable.fallbackLocations.estimatedPatientLocation, null);
  assert.equal(cameraOnlyUnavailable.fallbackLocations.destinationBasis, 'ROBOT_VIEWPOINT');

  // 4. pickAutoFocusedSosIncident & buildIncidentLocationSyncSignature
  const baseIncidents = [
    {
      incidentId: 'inc-btn-open',
      incidentType: 'SOS',
      status: 'OPEN',
      occurredAt: '2026-12-18T03:20:00Z',
      sosResponderAccountId: 'staff-1',
    },
    {
      incidentId: 'inc-fall-open',
      incidentType: 'AI_SUSPECTED_FALL',
      status: 'OPEN',
      occurredAt: '2026-12-18T03:18:00Z',
      sosResponderAccountId: 'staff-1',
    },
    {
      incidentId: 'inc-other-staff',
      incidentType: 'AI_SUSPECTED_FALL',
      status: 'IN_PROGRESS',
      occurredAt: '2026-12-18T03:21:00Z',
      sosResponderAccountId: 'staff-2',
    },
  ];
  const pickedFall = sosDecision.pickAutoFocusedSosIncident({
    incidents: baseIncidents,
    actorAccountId: 'staff-1',
    isAdmin: false,
  });
  assert.equal(pickedFall?.incidentId, 'inc-fall-open');

  // Dismissing OPEN still allows IN_PROGRESS on the same incident
  const dismissedOpen = new Set(['inc-fall-open::OPEN']);
  assert.equal(
    sosDecision.pickAutoFocusedSosIncident({
      incidents: baseIncidents,
      actorAccountId: 'staff-1',
      isAdmin: false,
      dismissedKeys: dismissedOpen,
    }),
    null
  );
  const pickedInProgress = sosDecision.pickAutoFocusedSosIncident({
    incidents: [
      ...baseIncidents.slice(0, 1),
      { ...baseIncidents[1], status: 'IN_PROGRESS', confirmedAt: '2026-12-18T03:19:00Z' },
    ],
    actorAccountId: 'staff-1',
    isAdmin: false,
    dismissedKeys: dismissedOpen,
  });
  assert.equal(pickedInProgress?.incidentId, 'inc-fall-open');

  const sigBefore = sosDecision.buildIncidentLocationSyncSignature({
    incidentId: 'inc-fall-open',
    status: 'OPEN',
    rowVersion: 1,
    xM: null,
    yM: null,
  });
  const sigAfter = sosDecision.buildIncidentLocationSyncSignature({
    incidentId: 'inc-fall-open',
    status: 'OPEN',
    rowVersion: 2,
    xM: 1.9083,
    yM: -1.4859,
  });
  assert.notEqual(sigBefore, sigAfter);

  // 5. Missing 12-API endpoints & incidentApi helpers exist and call the exact BE paths
  const endpoints = loadTsModule('src/api/endpoints.ts');
  assert.equal(
    endpoints.ENDPOINTS.INCIDENTS.RESPONSE_ROUTE_SAVED('inc-1'),
    '/emergency-incidents/inc-1/response-route/saved'
  );
  assert.equal(
    endpoints.ENDPOINTS.INCIDENTS.SNAPSHOT('inc-1'),
    '/emergency-incidents/inc-1/snapshot'
  );

  const requestedPaths = [];
  const { incidentApi } = loadTsModule('src/api/modules/incident.api.ts', {
    '../endpoints': endpoints,
    '../client': {
      apiClient: {
        getBaseUrl: () => 'https://mediassistrover.duckdns.org/api/v1',
        get: async (url) => {
          requestedPaths.push(url);
          return { content: [], status: 'FOUND' };
        },
        post: async (url) => ({ url }),
      },
    },
  });
  await incidentApi.getOpenSuspectedFallIncidents(10);
  await incidentApi.getSavedSosResponseRoute('inc-1');
  assert.equal(
    requestedPaths[0],
    '/emergency-incidents?page=0&size=10&status=OPEN&type=AI_SUSPECTED_FALL'
  );
  assert.equal(requestedPaths[1], '/emergency-incidents/inc-1/response-route/saved');
  assert.equal(
    incidentApi.getIncidentSnapshotUrl('inc-1'),
    'https://mediassistrover.duckdns.org/api/v1/emergency-incidents/inc-1/snapshot'
  );
});

test('SOS completion rechecks access before closing, including changes during resolution and retry', async () => {
  const calls = [];
  const initial = { incidentId: 'i-1', status: 'IN_PROGRESS', sosResponderAccountId: 'staff-1' };
  let latest = initial;
  const apiClient = {
    get: async url => { calls.push(['GET', url]); return latest; },
    post: async (url, body) => {
      calls.push(['POST', url, body && JSON.parse(JSON.stringify(body))]);
      latest = url.endsWith('/resolve')
        ? { ...latest, status: 'RESOLVED', sosResponderAccountId: 'staff-2' }
        : { ...latest, status: 'CLOSED' };
      return latest;
    },
  };
  const { incidentApi } = loadTsModule('src/api/modules/incident.api.ts', {
    '../client': { apiClient }, '../endpoints': loadTsModule('src/api/endpoints.ts'),
  });
  const args = {
    actor: { accountId: 'staff-1', role: 'STAFF' }, incidentId: 'i-1', currentIncident: initial,
    resolutionNote: ' Đã hỗ trợ ', inFlightIncidentIds: new Set(),
    refreshIncident: incidentApi.getIncidentDetail, resolveIncident: incidentApi.resolveIncident,
    closeIncident: incidentApi.closeIncident,
  };
  const partial = await sosDecision.submitSosCompleteDecision(args);
  assert.equal(partial.resolveSucceeded, true);
  assert.equal(partial.closeCalled, false);
  const denied = await sosDecision.submitSosCloseRetry({ ...args, currentIncident: latest });
  assert.equal(denied.closeCalled, false);
  const retry = await sosDecision.submitSosCloseRetry({
    ...args, currentIncident: latest, actor: { accountId: 'staff-2', role: 'STAFF' },
  });
  assert.equal(retry.closed, true);
  const uri = '/emergency-incidents/i-1';
  assert.deepEqual(calls, [
    ['GET', uri], ['POST', uri + '/resolve', { resolutionNote: 'Đã hỗ trợ' }],
    ['GET', uri], ['GET', uri], ['POST', uri + '/close', undefined],
  ]);
});

test('SOS notes stay bound to the selected incident and assigned responder even when the server changes', async () => {
  const currentIncident = { incidentId: 'a', status: 'IN_PROGRESS', sosResponderAccountId: 'responder' };
  const writes = [];
  const args = {
    incidentId: 'a', actor: { accountId: 'responder', role: 'STAFF' }, currentIncident,
    inFlightIncidentIds: new Set(), resolutionNote: 'Đã hỗ trợ',
    resolveIncident: async id => { writes.push(['resolve', id]); return { ...currentIncident, status: 'RESOLVED' }; },
    closeIncident: async id => { writes.push(['close', id]); return { ...currentIncident, status: 'CLOSED' }; },
  };
  for (const latest of [
    null, { ...currentIncident, incidentId: 'b' }, { ...currentIncident, status: 'OPEN' },
    { ...currentIncident, sosResponderAccountId: 'other' }, { ...currentIncident, acknowledgedByAccountId: 'other' },
    { ...currentIncident, status: 'ACKNOWLEDGED' }, { ...currentIncident, status: 'FALSE_ALARM' },
    { ...currentIncident, status: 'CLOSED' }, { ...currentIncident, status: 'RESOLVED' },
  ]) {
    const res = await sosDecision.submitSosCompleteDecision({ ...args, refreshIncident: async () => latest });
    assert.equal(res.resolveCalled, false);
    assert.equal(res.closeCalled, false);
    assert.equal(args.inFlightIncidentIds.size, 0);
  }
  await sosDecision.submitSosCloseRetry({ ...args, refreshIncident: async () => currentIncident });
  await sosDecision.submitSosCompleteDecision({ ...args, incidentId: 'b', refreshIncident: async () => currentIncident });
  assert.deepEqual(writes, []);

  const stale = await sosDecision.submitSosCompleteDecision({
    ...args, refreshIncident: async () => currentIncident,
    resolveIncident: async () => ({ ...currentIncident, status: 'IN_PROGRESS' }),
  });
  assert.equal(stale.routeCleared, false);
  assert.equal(stale.resolveSucceeded, false);
  assert.equal(stale.closeCalled, false);
  const timeout = await sosDecision.submitSosCompleteDecision({
    ...args, refreshIncident: async () => writes.length === 2 ? { ...currentIncident, status: 'CLOSED' } : currentIncident,
    closeIncident: async id => { writes.push(['close', id]); throw { status: 408 }; },
  });
  assert.equal(timeout.closed, true);
  assert.deepEqual(writes, [['resolve', 'a'], ['close', 'a']]);
});

test('MapScreen direct completion for confirmed fall/SOS events: UI state gating, preset quickNote /resolve + /close flow, and wiring guards', async () => {
  const adminActor = { accountId: 'admin-1', role: 'ADMIN' };
  const assignedStaff = { accountId: 'staff-1', role: 'STAFF' };
  const otherStaff = { accountId: 'staff-2', role: 'STAFF' };

  // 1. Unconfirmed fall (OPEN / ACKNOWLEDGED) stays hidden on MapScreen
  for (const status of ['OPEN', 'ACKNOWLEDGED']) {
    const state = sosDecision.getMapSosCompletionUiState({
      incident: {
        incidentId: 'inc-fall-open',
        incidentType: 'AI_SUSPECTED_FALL',
        status,
        sosResponderAccountId: 'staff-1',
      },
      actor: assignedStaff,
    });
    assert.equal(state.visible, false);
    assert.equal(state.isFall, true);
    assert.equal(state.disabledReason, null);
  }

  // 2. Confirmed fall (IN_PROGRESS) shows fall-specific completion button & quick notes for assigned staff and ADMIN
  for (const actor of [assignedStaff, adminActor]) {
    const state = sosDecision.getMapSosCompletionUiState({
      incident: {
        incidentId: 'inc-fall-live',
        incidentType: 'AI_SUSPECTED_FALL',
        status: 'IN_PROGRESS',
        sosResponderAccountId: 'staff-1',
        acknowledgedByAccountId: 'staff-1',
      },
      actor,
    });
    assert.equal(state.visible, true);
    assert.equal(state.isFall, true);
    assert.equal(state.isRetryCloseOnly, false);
    assert.equal(state.buttonLabel, 'Xác nhận kết thúc té ngã');
    assert.equal(state.sheetTitle, 'Xác nhận kết thúc sự cố té ngã');
    assert.ok(state.quickNotes.length >= 2);
  }

  // 3. RESOLVED fall shows retry-close-only state
  const resolvedFallState = sosDecision.getMapSosCompletionUiState({
    incident: {
      incidentId: 'inc-fall-resolved',
      incidentType: 'AI_SUSPECTED_FALL',
      status: 'RESOLVED',
      sosResponderAccountId: 'staff-1',
    },
    actor: assignedStaff,
  });
  assert.equal(resolvedFallState.visible, true);
  assert.equal(resolvedFallState.isFall, true);
  assert.equal(resolvedFallState.isRetryCloseOnly, true);
  assert.equal(resolvedFallState.buttonLabel, 'Đóng hoàn tất té ngã (Thử lại)');

  // 4. Unassigned staff sees hidden button + clear disabledReason on IN_PROGRESS / RESOLVED
  const unassignedState = sosDecision.getMapSosCompletionUiState({
    incident: {
      incidentId: 'inc-fall-live',
      incidentType: 'AI_SUSPECTED_FALL',
      status: 'IN_PROGRESS',
      sosResponderAccountId: 'staff-1',
    },
    actor: otherStaff,
  });
  assert.equal(unassignedState.visible, false);
  assert.ok(unassignedState.disabledReason && unassignedState.disabledReason.length > 0);

  // 5. Button SOS IN_PROGRESS uses SOS labels
  const sosState = sosDecision.getMapSosCompletionUiState({
    incident: {
      incidentId: 'inc-sos-live',
      incidentType: 'SOS',
      status: 'IN_PROGRESS',
      sosResponderAccountId: 'staff-1',
    },
    actor: assignedStaff,
  });
  assert.equal(sosState.visible, true);
  assert.equal(sosState.isFall, false);
  assert.equal(sosState.buttonLabel, 'Xác nhận kết thúc SOS');

  // 6. Terminal statuses (CLOSED / FALSE_ALARM) stay hidden
  for (const status of ['CLOSED', 'FALSE_ALARM']) {
    const termState = sosDecision.getMapSosCompletionUiState({
      incident: {
        incidentId: 'inc-fall-done',
        incidentType: 'AI_SUSPECTED_FALL',
        status,
        sosResponderAccountId: 'staff-1',
      },
      actor: adminActor,
    });
    assert.equal(termState.visible, false);
    assert.equal(termState.disabledReason, null);
  }

  // 7. Full confirmed-fall completion using preset quickNote clears useSosContextStore cleanly
  const store = sosContextStoreMod.useSosContextStore;
  store.getState().resetAll();
  const serverUrl = 'https://mediassistrover.duckdns.org/api/v1';
  const accountId = 'staff-1';
  const fallIncId = 'inc-fall-map-finish';
  store.getState().recordCompletedCall(
    {
      incidentId: fallIncId,
      robotId: 'robot-1',
      sessionId: 'sess-1',
      mode: 'MONITOR',
      accountId,
      serverUrl,
      endedAt: '2026-12-19T08:00:00Z',
    },
    serverUrl,
    accountId
  );
  store.getState().setActiveSosIncident(
    {
      incidentId: fallIncId,
      incidentType: 'AI_SUSPECTED_FALL',
      alertKind: 'AUTO_FALL',
      status: 'IN_PROGRESS',
    },
    serverUrl,
    accountId
  );

  const presetNote = sosDecision.getMapSosCompletionUiState({
    incident: {
      incidentId: fallIncId,
      incidentType: 'AI_SUSPECTED_FALL',
      status: 'IN_PROGRESS',
      sosResponderAccountId: accountId,
    },
    actor: assignedStaff,
  }).quickNotes[0];
  const calls = [];
  const completeRes = await sosDecision.submitSosCompleteDecision({
    incidentId: fallIncId,
    currentIncident: {
      incidentId: fallIncId,
      incidentType: 'AI_SUSPECTED_FALL',
      status: 'IN_PROGRESS',
      sosResponderAccountId: accountId,
    },
    actor: assignedStaff,
    resolutionNote: presetNote,
    inFlightIncidentIds: new Set(),
    resolveIncident: async (id, note) => {
      calls.push(['resolve', id, note]);
      return { incidentId: id, status: 'RESOLVED', resolutionNote: note };
    },
    closeIncident: async (id) => {
      calls.push(['close', id]);
      return { incidentId: id, status: 'CLOSED' };
    },
    refreshIncident: async id => ({ incidentId: id, status: 'IN_PROGRESS', sosResponderAccountId: accountId }),
    clearRouteForIncident: (id) => store.getState().invalidateRouteForIncident(id, serverUrl, accountId),
    clearCompletedCall: (id) => store.getState().clearCompletedCall(id, serverUrl, accountId),
  });

  assert.equal(completeRes.ok, true);
  assert.equal(completeRes.closed, true);
  assert.deepEqual(calls, [
    ['resolve', fallIncId, presetNote],
    ['close', fallIncId],
  ]);
  const scopeKey = sosDecision.buildSosScopeKey({ serverUrl, accountId, incidentId: fallIncId });
  assert.equal(store.getState().getActiveSosIncident(serverUrl, accountId), null);
  assert.equal(store.getState().completedCallsByScope[scopeKey], undefined);
  assert.equal(store.getState().routeInvalidationCounterByScope[scopeKey], 1);

  // 8. Static wiring assertions on MapScreen and SosCompletionSheet
  const mapSrc = readWorkspaceFile('src/screens/main/MapScreen.tsx');
  assert.equal(mapSrc.includes('getMapSosCompletionUiState'), true);
  assert.equal(mapSrc.includes('submitSosCompleteDecision'), true);
  assert.equal(mapSrc.includes('submitSosCloseRetry'), true);
  assert.equal(mapSrc.includes('SosCompletionSheet'), true);
  assert.equal(mapSrc.includes('focusedSosIncident'), true);
  assert.equal(mapSrc.includes('resolvedPendingCloseIncident'), true);
});

test('restrictedIntrusionHelper parses real payloads, excludes terminal items from unread, merges history, and builds map marker', () => {
  const activeAlert = {
    alertId: 'zone-open-1',
    notificationType: 'PATROL_RESTRICTED_INTRUSION',
    status: 'OPEN',
    createdAt: '2026-12-21T07:35:00Z',
    rowVersion: 1,
    message: 'Phát hiện người trong vùng cấm cấm vào',
    dataJson: {
      map_id: '42ed0d96-7814-4c96-9e06-e530c3d109c3',
      zone_id: 'e36d5a88-bb1c-480c-9326-f392c0b50e6d',
      zone_name: 'cấm vào',
      robot_id: '0e3f1083-2546-4f45-8004-5eda5cb75a6f',
      detected_at: '2026-12-21T07:34:59Z',
      person_location: {
        xM: 0.9188,
        yM: -4.3297,
        rangeM: 1.379,
        mapId: '42ed0d96-7814-4c96-9e06-e530c3d109c3',
      },
    },
  };
  const falseAlarmAlert = {
    alertId: 'zone-false-1',
    notificationType: 'PATROL_RESTRICTED_INTRUSION',
    status: 'RESOLVED',
    createdAt: '2026-12-21T07:30:13.422145Z',
    rowVersion: 3,
    message: 'Phát hiện người trong vùng cấm cấm vào',
    dataJson: {
      map_id: '42ed0d96-7814-4c96-9e06-e530c3d109c3',
      zone_id: 'e36d5a88-bb1c-480c-9326-f392c0b50e6d',
      zone_name: 'cấm vào',
      robot_id: '0e3f1083-2546-4f45-8004-5eda5cb75a6f',
      review_outcome: 'FALSE_ALARM',
      review_reason: 'Staff xác minh đây là cảnh báo vùng cấm bị nhầm.',
      person_location: {
        xM: 1.3936,
        yM: -4.6064,
        rangeM: 0.818,
      },
    },
  };

  const parsedOpen = restrictedIntrusionHelper.parseRestrictedIntrusionAlert(activeAlert);
  assert.equal(parsedOpen.isActive, true);
  assert.equal(parsedOpen.statusLabel, 'Mới phát hiện');
  assert.equal(parsedOpen.zoneName, 'cấm vào');
  assert.equal(parsedOpen.personLocation.xM, 0.9188);
  assert.equal(parsedOpen.personLocation.yM, -4.3297);
  assert.equal(parsedOpen.personLocation.rangeM, 1.379);

  const parsedFalse = restrictedIntrusionHelper.parseRestrictedIntrusionAlert(falseAlarmAlert);
  assert.equal(parsedFalse.isActive, false);
  assert.equal(parsedFalse.isTerminal, true);
  assert.equal(parsedFalse.isFalseAlarm, true);
  assert.equal(parsedFalse.statusLabel, 'Đã báo nhầm');
  assert.match(parsedFalse.reviewReason, /nhầm/);

  assert.equal(restrictedIntrusionHelper.isRestrictedIntrusionUnread(activeAlert, []), true);
  assert.equal(restrictedIntrusionHelper.isRestrictedIntrusionUnread(activeAlert, ['ZONE:zone-open-1']), false);
  assert.equal(restrictedIntrusionHelper.isRestrictedIntrusionUnread(falseAlarmAlert, []), false);

  const ack = { ...activeAlert, status: 'ACKNOWLEDGED' };
  const closed = { ...falseAlarmAlert, status: 'CLOSED' };
  assert.deepEqual(restrictedIntrusionHelper.mergeRestrictedIntrusionLists([ack, closed], [activeAlert, falseAlarmAlert])
    .map(a => a.status), ['ACKNOWLEDGED', 'CLOSED']);

  const staleFalse = { ...falseAlarmAlert, status: 'OPEN', rowVersion: 1 };
  const merged = restrictedIntrusionHelper.mergeRestrictedIntrusionLists(
    [activeAlert, staleFalse],
    [falseAlarmAlert]
  );
  assert.deepEqual(
    merged.map((a) => [a.alertId, a.status]),
    [
      ['zone-open-1', 'OPEN'],
      ['zone-false-1', 'RESOLVED'],
    ]
  );

  const marker = restrictedIntrusionHelper.buildRestrictedMapMarker(falseAlarmAlert);
  assert.equal(marker.alertId, 'zone-false-1');
  assert.equal(marker.mapId, '42ed0d96-7814-4c96-9e06-e530c3d109c3');
  assert.equal(marker.xM, 1.3936);
  assert.equal(marker.yM, -4.6064);
  assert.equal(marker.isFalseAlarm, true);
  assert.equal(marker.statusLabel, 'Đã báo nhầm');
});

test('alertApi.getRestrictedIntrusionFeed keeps RESOLVED history while getRestrictedIntrusions stays active-only', async () => {
  const type = 'PATROL_RESTRICTED_INTRUSION';
  const openItem = { alertId: 'z-open', notificationType: type, status: 'OPEN', createdAt: '2026-12-21T08:00:00Z' };
  const ackItem = { alertId: 'z-ack', notificationType: type, status: 'ACKNOWLEDGED', createdAt: '2026-12-21T07:50:00Z' };
  const resolvedItem = { alertId: 'z-res', notificationType: type, status: 'RESOLVED', createdAt: '2026-12-21T07:40:00Z', dataJson: { review_outcome: 'FALSE_ALARM' } };
  const endpoints = loadTsModule('src/api/endpoints.ts');
  const { alertApi } = loadTsModule('src/api/modules/alert.api.ts', {
    '../endpoints': endpoints,
    '../../screens/main/restrictedIntrusionHelper': restrictedIntrusionHelper,
    '../client': {
      apiClient: {
        get: async (reqPath) => {
          const url = new URL(reqPath, 'https://local.test');
          const status = url.searchParams.get('status');
          if (status === 'OPEN') return { content: [openItem], totalPages: 1 };
          if (status === 'ACKNOWLEDGED') return { content: [ackItem], totalPages: 1 };
          return { content: [openItem, ackItem, resolvedItem], totalPages: 1 };
        },
      },
    },
  });

  const activeOnly = await alertApi.getRestrictedIntrusions();
  assert.deepEqual(activeOnly.map((a) => a.alertId), ['z-open', 'z-ack']);

  const feed = await alertApi.getRestrictedIntrusionFeed(50);
  assert.deepEqual(feed.map((a) => [a.alertId, a.status]), [
    ['z-open', 'OPEN'],
    ['z-ack', 'ACKNOWLEDGED'],
    ['z-res', 'RESOLVED'],
  ]);
});

test('Staff routes patient emergencies separately from restricted zones, battery and delivery', () => {
  const sos = { alertId: 'one', notificationType: 'SOS', incidentId: 'inc1', status: 'ACKNOWLEDGED',
    dataJson: { robot_code: 'mar-v1' }, createdAt: '2026-12-21T15:16:00Z' };
  const newer = { ...sos, alertId: 'one-newer', createdAt: '2026-12-21T15:16:01Z' };
  const second = { ...sos, alertId: 'two', incidentId: 'inc2' };
  const fall = { alertId: 'fall', notificationType: 'AI_SUSPECTED_FALL', status: 'CLOSED' };
  const gesture = { alertId: 'gesture', notificationType: 'AI_GESTURE_SOS' };
  const pin = { ...sos, alertId: 'battery', notificationType: 'ROBOT_BATTERY_LOW', severity: 'CRITICAL' };
  const input = [sos, newer, second, fall, gesture, pin, { ...pin, rowVersion: 2, status: 'CLOSED' },
    { alertId: 'delivery', notificationType: 'DELIVERY_SOS_HANDOVER_ARRIVED' },
    { alertId: 'zone', notificationType: 'PATROL_RESTRICTED_INTRUSION', severity: 'CRITICAL' }];
  const { emergencies, notices } = sosDecision.partitionSosInbox(input, []);
  assert.deepEqual(emergencies.map(a => a.alertId), ['one-newer', 'two', 'fall', 'gesture']);
  assert.deepEqual(notices.map(a => [a.alertId, a.status]), [['battery', 'CLOSED']]);
});

test('a delayed incident response cannot roll back the in-call route or reopen a terminal decision', () => {
  const confirmed = { incidentId: 'first', status: 'IN_PROGRESS', rowVersion: 3 };
  const stale = { ...confirmed, status: 'ACKNOWLEDGED', rowVersion: 2 };
  const closed = { ...confirmed, status: 'CLOSED', rowVersion: 4 };
  assert.equal(sosDecision.preferLatestIncident(confirmed, stale), confirmed);
  assert.equal(sosDecision.preferLatestIncident(confirmed, closed), closed);
  assert.equal(sosDecision.preferLatestIncident(closed, confirmed), closed);
  assert.equal(sosDecision.preferLatestIncident(confirmed, { ...stale, rowVersion: undefined }), confirmed);
  const next = { ...stale, incidentId: 'second' };
  assert.equal(sosDecision.preferLatestIncident(confirmed, next), next);
});

test('SOS decisions remain available in the two-way call and route to the matching incident', () => {
  const modal = readWorkspaceFile('src/components/media/MediaCallModal.tsx');
  const alerts = readWorkspaceFile('src/screens/main/AlertScreen.tsx');
  assert.match(modal, /\(Boolean\(incidentId\) \|\| showVerificationBar\) &&/);
  assert.match(modal, /decisionReady = isConnected \|\| \(isAssist/);
  assert.match(alerts, /activeCallIncident\?\.status === 'IN_PROGRESS' && activeCall/);
  assert.match(alerts, /'Vị trí té ngã' : 'Vị trí robot'/);
  assert.match(alerts, /falseAlarmEditor=/);
  assert.match(alerts, /call\.mode === 'ASSIST' \? 'STAFF_ENDED' : 'STAFF_ENDED_VIEW'/);
});

test('Restricted-zone camera actions, map pin/highlight, and history stay wired across screens', () => {
  const hookSrc = readWorkspaceFile('src/screens/main/useRestrictedIntrusions.ts');
  assert.match(hookSrc, /getRestrictedIntrusionFeed/);
  assert.doesNotMatch(hookSrc, /previous\.alerts\.filter\(/);

  const modalSrc = readWorkspaceFile('src/components/media/MediaCallModal.tsx');
  assert.match(modalSrc, /showVerificationBar/);
  assert.match(modalSrc, /confirmActionLabel/);
  assert.match(modalSrc, /confirmedStatusLabel/);
  assert.match(modalSrc, /openMapActionLabel/);

  const timelineSrc = readWorkspaceFile('src/components/alerts/SosNotificationTimeline.tsx');
  assert.match(timelineSrc, /Xác nhận & Xem bản đồ/);
  assert.match(timelineSrc, /Xem lại vị trí trên bản đồ/);
  assert.match(timelineSrc, /onOpenRestrictedOnMap/);
  assert.match(timelineSrc, /showVerificationBar/);

  const mapSrc = readWorkspaceFile('src/screens/main/MapScreen.tsx');
  assert.match(mapSrc, /focusRestrictedAlertId/);
  assert.match(mapSrc, /restrictedMarker=/);
  assert.match(mapSrc, /activeRestrictedZone/);

  const svgMapSrc = readWorkspaceFile('src/components/map/BackendHospitalMap.tsx');
  assert.match(svgMapSrc, /restrictedMarker\?: RestrictedMapMarker \| null/);
  assert.match(svgMapSrc, /isFocusedRestrictedZone/);
  assert.match(svgMapSrc, /restricted-pin-/);

  const incidentSrc = readWorkspaceFile('src/screens/main/IncidentScreen.tsx');
  assert.match(incidentSrc, /getRestrictedIntrusionFeed/);
  assert.match(incidentSrc, /focusRestrictedAlertId/);
  assert.match(incidentSrc, /Xem lại vị trí trên bản đồ/);

  // Camera error translation stays pure and covers key BE media codes
  assert.match(
    restrictedIntrusionHelper.translateRestrictedCameraError({ code: 'MEDIA_DEVICE_NOT_CONNECTED' }),
    /Chưa nhận được kết nối truyền camera/
  );
  assert.match(
    restrictedIntrusionHelper.translateRestrictedCameraError({ message: 'MEDIA_CAMERA_CONNECTING' }),
    /khởi động luồng camera/
  );
  assert.match(
    restrictedIntrusionHelper.translateRestrictedCameraError({ message: 'ROBOT_MEDIA_SESSION_ALREADY_OPEN' }),
    /phiên camera khác/
  );
  assert.equal(
    restrictedIntrusionHelper.translateRestrictedCameraError({ message: 'UNRELATED_ERROR' }),
    null
  );

  assert.match(timelineSrc, /camera && parsed\.isActive && !historyOnly && robotId/);
  assert.match(timelineSrc, /parsed\.isActive && !historyOnly && robotId\) setCamera/);
  assert.doesNotMatch(timelineSrc, /Xem trực tiếp hiện tại/);
  assert.match(timelineSrc, /translateRestrictedCameraError/);
  assert.match(timelineSrc, /quickCameraRow/);
  assert.doesNotMatch(mapSrc, /activeRestrictedZone\.robotId \|\| robotData/);

  const alertSrc = readWorkspaceFile('src/screens/main/AlertScreen.tsx');
  assert.equal(alertSrc.match(/<SosNotificationTimeline/g).length, 1);
  assert.match(alertSrc, /emergencyAlerts: notices,/);
  assert.match(alertSrc, /waiting=\{activeAlertCount\}/);
  assert.doesNotMatch(alertSrc, /zoneInboxScope \+ ':emergency'/);
  assert.match(alertSrc, /inboxRestrictedAlerts/);
  assert.match(alertSrc, /inboxRestrictedAlerts\?\.scope === zoneInboxScope/);
  assert.match(alertSrc, /isRestrictedIntrusion\(a\) && alertRecipientsIncludesAccount/);
});
