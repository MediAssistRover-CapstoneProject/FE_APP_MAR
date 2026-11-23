const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function loadTs(relPath) {
  const fullPath = path.resolve(__dirname, '..', relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', js)(mod, mod.exports, require);
  return mod.exports;
}

const policy = loadTs('src/api/pollingPolicy.ts');

test('MapScreen polling pauses when unfocused/backgrounded, keeps 3s when BUSY/monitored, relaxes to 6s when IDLE', () => {
  assert.deepEqual(
    policy.getMapPollingPlan({
      isFocused: false,
      isMonitorOpen: false,
      appState: 'active',
      robotStatus: 'BUSY',
      hasActiveJob: true,
    }),
    { active: false, intervalMs: 0 }
  );

  assert.deepEqual(
    policy.getMapPollingPlan({
      isFocused: true,
      isMonitorOpen: false,
      appState: 'background',
      robotStatus: 'BUSY',
      hasActiveJob: true,
    }),
    { active: false, intervalMs: 0 }
  );

  assert.deepEqual(
    policy.getMapPollingPlan({
      isFocused: true,
      isMonitorOpen: false,
      appState: 'active',
      robotStatus: 'BUSY',
      hasActiveJob: false,
    }),
    { active: true, intervalMs: 3000 }
  );

  assert.deepEqual(
    policy.getMapPollingPlan({
      isFocused: false,
      isMonitorOpen: true,
      appState: 'active',
      robotStatus: 'IDLE',
      hasActiveJob: false,
    }),
    { active: true, intervalMs: 3000 }
  );

  assert.deepEqual(
    policy.getMapPollingPlan({
      isFocused: true,
      isMonitorOpen: false,
      appState: 'active',
      robotStatus: 'IDLE',
      hasActiveJob: false,
    }),
    { active: true, intervalMs: 6000 }
  );
});

test('Battery and location-history fallback respect 15s throttle unless forced or snapshot failed', () => {
  assert.equal(policy.shouldFetchBatteryTelemetry(null, 10_000, false), true);
  assert.equal(policy.shouldFetchBatteryTelemetry(10_000, 13_000, false), false);
  assert.equal(policy.shouldFetchBatteryTelemetry(10_000, 13_000, true), true);
  assert.equal(policy.shouldFetchBatteryTelemetry(10_000, 25_000, false), true);

  assert.equal(policy.shouldFetchLocationHistoryFallback(false, 10_000, 12_000), true);
  assert.equal(policy.shouldFetchLocationHistoryFallback(true, 10_000, 13_000), false);
  assert.equal(policy.shouldFetchLocationHistoryFallback(true, 10_000, 25_000), true);
});

test('AlertScreen uses lightweight OPEN-only watchdog when unfocused and focused page-0 when open', () => {
  assert.equal(
    policy.getAlertPollingPlan({ isFocused: true, appState: 'background' }).mode,
    'PAUSED'
  );
  assert.deepEqual(
    policy.getAlertPollingPlan({ isFocused: true, appState: 'active' }),
    { mode: 'FOCUSED_LIST', intervalMs: 5000, pageSize: 30 }
  );
  assert.deepEqual(
    policy.getAlertPollingPlan({ isFocused: false, appState: 'active' }),
    { mode: 'BACKGROUND_WATCHDOG', intervalMs: 6000, pageSize: 20 }
  );
});

test('MissionScreen pauses behind QR modal/off-tab, speeds up 1.5s during UNLOCK/LOCK, and stays 3.5s otherwise', () => {
  assert.equal(
    policy.getMissionPollingPlan({
      isFocused: true,
      appState: 'active',
      jobStatus: 'RUNNING',
      stepCode: 'UNLOCK_SENDER',
      isQrModalOpen: true,
      hasRecentQrVerified: true,
      hasPendingResponseButton: false,
    }).active,
    false
  );

  assert.equal(
    policy.getMissionPollingPlan({
      isFocused: false,
      appState: 'active',
      jobStatus: 'RUNNING',
      stepCode: 'PAYLOAD_SENDER',
      isQrModalOpen: false,
      hasRecentQrVerified: false,
      hasPendingResponseButton: true,
    }).active,
    false
  );

  assert.deepEqual(
    policy.getMissionPollingPlan({
      isFocused: true,
      appState: 'active',
      jobStatus: 'RUNNING',
      stepCode: 'UNLOCK_RECEIVER',
      isQrModalOpen: false,
      hasRecentQrVerified: true,
      hasPendingResponseButton: false,
    }),
    { active: true, intervalMs: 1500 }
  );

  assert.deepEqual(
    policy.getMissionPollingPlan({
      isFocused: true,
      appState: 'active',
      jobStatus: 'RUNNING',
      stepCode: 'PAYLOAD_SENDER',
      isQrModalOpen: false,
      hasRecentQrVerified: true,
      hasPendingResponseButton: true,
    }),
    { active: true, intervalMs: 3500 }
  );
});

test('All screens/modals implement focus gating, JPEG tab gating, and shared staff profile store', () => {
  const read = (rel) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');

  const monitorSrc = read('src/components/map/BackendRobotMonitorModal.tsx');
  assert.match(monitorSrc, /cameraTab !== 'mqtt_preview'/);

  const alertSrc = read('src/screens/main/AlertScreen.tsx');
  assert.match(alertSrc, /useIsFocused/);
  assert.match(alertSrc, /getAlertPollingPlan/);
  assert.doesNotMatch(alertSrc, /getAllIncidents\(\)|getAllAlerts\(\)/);

  const missionSrc = read('src/screens/main/MissionScreen.tsx');
  assert.match(missionSrc, /deliveriesMapRef/);
  assert.match(missionSrc, /getMissionPollingPlan/);
  assert.doesNotMatch(missionSrc, /getDeliveryNotificationPollingPlan/);
  assert.doesNotMatch(missionSrc, /getDeliveryCreatedAlerts/);
  assert.match(missionSrc, /useDeliveryNotificationStore/);
  assert.match(missionSrc, /useStaffProfileStore/);

  const deliveryMonitorSrc = read('src/components/delivery/DeliveryNotificationMonitor.tsx');
  assert.match(deliveryMonitorSrc, /getDeliveryNotificationPollingPlan/);
  assert.match(deliveryMonitorSrc, /useDeliveryNotificationStore/);

  const navSrc = read('src/navigation/MainNavigator.tsx');
  assert.match(navSrc, /DeliveryNotificationMonitor/);

  assert.deepEqual(
    policy.getDeliveryNotificationPollingPlan({ isAuthenticated: false, appState: 'active' }),
    { active: false, intervalMs: 0 }
  );
  assert.deepEqual(
    policy.getDeliveryNotificationPollingPlan({ isAuthenticated: true, appState: 'background' }),
    { active: false, intervalMs: 0 }
  );
  assert.equal(
    policy.getDeliveryNotificationPollingPlan({ isAuthenticated: true, isFocused: false, appState: 'active' }).active,
    true
  );
  assert.equal(
    policy.getDeliveryNotificationPollingPlan({ isAuthenticated: true, isFocused: true, appState: 'active' }).active,
    true
  );

  const headerSrc = read('src/components/common/StaffHeader.tsx');
  assert.match(headerSrc, /useStaffProfileStore/);

  const mapSrc = read('src/screens/main/MapScreen.tsx');
  assert.match(mapSrc, /StaffRobotRealtimeStream/);
  assert.match(mapSrc, /BATTERY_SSE_REFRESH_INTERVAL_MS/);
  assert.match(mapSrc, /poseEpoch=\{poseEpoch\}/);

  const mapViewSrc = read('src/components/map/BackendHospitalMap.tsx');
  assert.match(mapViewSrc, /LiveRobotAndPathOverlay/);
  assert.match(mapViewSrc, /PoseInterpolator/);
  assert.match(mapViewSrc, /splitPlannedPathByProgress/);
  assert.match(mapViewSrc, /staticFloorLayer/);
});

test('MapScreen disables HTTP snapshot polling while SSE is connected and relaxes battery refresh to 45s', () => {
  assert.deepEqual(
    policy.getMapPollingPlan({
      isFocused: true,
      isMonitorOpen: true,
      appState: 'active',
      robotStatus: 'BUSY',
      hasActiveJob: true,
      sseConnected: true,
    }),
    { active: false, intervalMs: 0 }
  );

  assert.deepEqual(
    policy.getMapPollingPlan({
      isFocused: true,
      isMonitorOpen: false,
      appState: 'active',
      robotStatus: 'BUSY',
      hasActiveJob: true,
      sseConnected: false,
    }),
    { active: true, intervalMs: 3000 }
  );

  assert.equal(policy.BATTERY_SSE_REFRESH_INTERVAL_MS, 45000);
  assert.equal(
    policy.shouldFetchBatteryTelemetry(10_000, 35_000, false, policy.BATTERY_SSE_REFRESH_INTERVAL_MS),
    false
  );
  assert.equal(
    policy.shouldFetchBatteryTelemetry(10_000, 55_000, false, policy.BATTERY_SSE_REFRESH_INTERVAL_MS),
    true
  );
});
