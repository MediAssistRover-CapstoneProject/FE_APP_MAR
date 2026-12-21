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

function loadSosAlertSignal(platformOS = 'android') {
  return loadTsModule('src/screens/main/sosAlertSignal.ts', {
    '../../utils/staffAudio': loadTsModule('src/utils/staffAudio.ts'),
    'react-native': {
      Platform: { OS: platformOS },
      Vibration: { vibrate: () => {}, cancel: () => {} },
    },
    './sosDecision': sosDecision,
    './staffSosDuty': staffSosDuty,
  });
}

test('sos-alert-chime.wav is a valid PCM RIFF/WAVE file with strong audible waveform', () => {
  const wavBuf = fs.readFileSync(
    path.resolve(__dirname, '../assets/sounds/sos-alert-chime.wav')
  );
  assert.ok(wavBuf.length > 44, 'Expected WAV header and PCM data');
  assert.equal(wavBuf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wavBuf.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wavBuf.readUInt16LE(20), 1); // PCM
  assert.equal(wavBuf.readUInt16LE(22), 1); // Mono

  let maxSample = 0;
  for (let offset = 44; offset + 1 < wavBuf.length; offset += 2) {
    const sample = Math.abs(wavBuf.readInt16LE(offset));
    if (sample > maxSample) maxSample = sample;
  }
  assert.ok(maxSample > 20000, `Expected loud audible SOS PCM samples, got ${maxSample}`);
});

test('collectSosAlertSignalCandidates separates emergency SOS/zones, notices, and excludes non-OPEN/delivery/terminal alerts', () => {
  const sosSignal = loadSosAlertSignal();

  const incidents = [
    { incidentId: 'inc-button', incidentType: 'SOS', status: 'OPEN' },
    { incidentId: 'inc-fall', incidentType: 'SUSPECTED_FALL', status: 'OPEN' },
    { incidentId: 'inc-gesture', incidentType: 'GESTURE_SOS', status: 'OPEN' },
    { incidentId: 'inc-closed', incidentType: 'FALL', status: 'FALSE_ALARM' },
  ];

  const alerts = [
    {
      alertId: 'a-btn',
      incidentId: 'inc-button',
      notificationType: 'SOS',
      severity: 'CRITICAL',
      status: 'OPEN',
      createdAt: '2026-12-13T10:00:00Z',
    },
    {
      alertId: 'a-fall',
      incidentId: 'inc-fall',
      notificationType: 'FALL_DETECTED',
      severity: 'WARNING',
      status: 'OPEN',
      dataJson: { source: 'CONTINUOUS_VISION_AI', source_event_type: 'SUSPECTED_FALL' },
      createdAt: '2026-12-13T10:01:00Z',
    },
    {
      alertId: 'a-gesture',
      incidentId: 'inc-gesture',
      notificationType: 'GESTURE_SOS',
      severity: 'WARNING',
      status: 'OPEN',
      createdAt: '2026-12-13T10:01:30Z',
    },
    {
      alertId: 'a-battery',
      notificationType: 'BATTERY_LOW',
      severity: 'WARNING',
      status: 'OPEN',
      createdAt: '2026-12-13T10:02:00Z',
    },
    {
      alertId: 'a-false-alarm',
      incidentId: 'inc-closed',
      notificationType: 'FALL_DETECTED',
      severity: 'CRITICAL',
      status: 'OPEN',
      createdAt: '2026-12-13T10:02:10Z',
    },
    {
      alertId: 'a-ack',
      incidentId: 'inc-button',
      notificationType: 'SOS',
      severity: 'CRITICAL',
      status: 'ACKNOWLEDGED',
      createdAt: '2026-12-13T10:02:20Z',
    },
    {
      alertId: 'a-delivery',
      notificationType: 'DELIVERY_CREATED',
      severity: 'INFO',
      status: 'OPEN',
      createdAt: '2026-12-13T10:02:30Z',
    },
    {
      alertId: 'a-handover-in-alerts',
      notificationType: sosDecision.DELIVERY_SOS_ARRIVAL,
      severity: 'INFO',
      status: 'OPEN',
      dataJson: { job_id: 'job-sos-1' },
      createdAt: '2026-12-13T10:02:40Z',
    },
  ];

  const alertCandidates = sosSignal.collectSosAlertSignalCandidates({
    source: 'alerts',
    alerts,
    incidents,
  });
  assert.deepEqual(
    alertCandidates.map((c) => [c.key, c.severity]),
    [
      ['sos:a-btn', 'emergency'],
      ['sos:a-fall', 'emergency'],
      ['sos:a-gesture', 'emergency'],
      ['sos:a-battery', 'notice'],
    ]
  );

  const intrusionCandidates = sosSignal.collectSosAlertSignalCandidates({
    source: 'intrusions',
    alerts: [
      {
        alertId: 'z-open',
        notificationType: 'RESTRICTED_ZONE_INTRUSION',
        severity: 'WARNING',
        status: 'OPEN',
        dataJson: { detected_at: '2026-12-13T10:03:00Z' },
      },
      {
        alertId: 'z-resolved',
        notificationType: 'RESTRICTED_ZONE_INTRUSION',
        severity: 'CRITICAL',
        status: 'RESOLVED',
      },
    ],
  });
  assert.deepEqual(intrusionCandidates, [
    {
      key: 'zone:z-open',
      alertId: 'z-open',
      severity: 'emergency',
      createdAt: '2026-12-13T10:03:00Z',
    },
  ]);

  const handoverCandidates = sosSignal.collectSosAlertSignalCandidates({
    source: 'handover',
    alerts: [
      {
        alertId: 'h-open',
        notificationType: sosDecision.DELIVERY_SOS_ARRIVAL,
        severity: 'INFO',
        status: 'OPEN',
        createdAt: '2026-12-13T10:04:00Z',
      },
      {
        alertId: 'h-other',
        notificationType: 'DELIVERY_CREATED',
        severity: 'INFO',
        status: 'OPEN',
      },
    ],
  });
  assert.deepEqual(handoverCandidates, [
    {
      key: 'handover:h-open',
      alertId: 'h-open',
      severity: 'notice',
      createdAt: '2026-12-13T10:04:00Z',
    },
  ]);
});

test('evaluateSosAlertSignal silences old cold-start backlog, fires fresh/steady arrivals once, and picks emergency priority', () => {
  const sosSignal = loadSosAlertSignal();
  const nowMs = Date.parse('2026-12-13T10:10:00Z');

  // 1. Cold start: old backlog (15 min ago) is seeded silently; fresh alert (90s ago) triggers signal
  const coldStart = sosSignal.evaluateSosAlertSignal({
    candidates: [
      { key: 'sos:old-1', alertId: 'old-1', severity: 'emergency', createdAt: '2026-12-13T09:55:00Z' },
      { key: 'sos:fresh-notice', alertId: 'fresh-notice', severity: 'notice', createdAt: '2026-12-13T10:08:30Z' },
    ],
    seenKeys: new Set(),
    sourceHydrated: false,
    nowMs,
  });
  assert.equal(coldStart.shouldSignal, true);
  assert.equal(coldStart.highestSeverity, 'notice');
  assert.deepEqual(coldStart.newlyArrived.map((c) => c.key), ['sos:fresh-notice']);
  assert.equal(coldStart.nextSourceHydrated, true);
  assert.equal(coldStart.seenKeysChanged, true);
  assert.ok(coldStart.nextSeenKeys.includes('sos:old-1'));
  assert.ok(coldStart.nextSeenKeys.includes('sos:fresh-notice'));

  // 2. Re-evaluating same keys after reload never fires again
  const repeated = sosSignal.evaluateSosAlertSignal({
    candidates: [
      { key: 'sos:old-1', alertId: 'old-1', severity: 'emergency', createdAt: '2026-12-13T09:55:00Z' },
      { key: 'sos:fresh-notice', alertId: 'fresh-notice', severity: 'notice', createdAt: '2026-12-13T10:08:30Z' },
    ],
    seenKeys: new Set(coldStart.nextSeenKeys),
    sourceHydrated: true,
    nowMs: nowMs + 6000,
  });
  assert.equal(repeated.shouldSignal, false);
  assert.equal(repeated.highestSeverity, null);
  assert.equal(repeated.seenKeysChanged, false);

  // 3. Steady-state arrival triggers regardless of clock skew and escalates notice -> emergency
  const steadyNew = sosSignal.evaluateSosAlertSignal({
    candidates: [
      { key: 'sos:fresh-notice', alertId: 'fresh-notice', severity: 'notice', createdAt: '2026-12-13T10:08:30Z' },
      { key: 'handover:h-2', alertId: 'h-2', severity: 'notice', createdAt: '2026-12-13T10:00:00Z' },
      { key: 'zone:z-2', alertId: 'z-2', severity: 'emergency', createdAt: '2026-12-13T09:00:00Z' },
    ],
    seenKeys: new Set(coldStart.nextSeenKeys),
    sourceHydrated: true,
    nowMs: nowMs + 12000,
  });
  assert.equal(steadyNew.shouldSignal, true);
  assert.equal(steadyNew.highestSeverity, 'emergency');
  assert.deepEqual(steadyNew.newlyArrived.map((c) => c.key), ['handover:h-2', 'zone:z-2']);

  // 4. Key capping preserves active keys over inactive keys
  const capped = sosSignal.evaluateSosAlertSignal({
    candidates: [
      { key: 'sos:active-1', alertId: 'active-1', severity: 'notice', createdAt: '2026-12-13T10:11:00Z' },
    ],
    seenKeys: new Set(['sos:inactive-1', 'sos:inactive-2', 'sos:inactive-3']),
    sourceHydrated: true,
    maxSeenKeys: 2,
    nowMs,
  });
  assert.deepEqual(capped.nextSeenKeys, ['sos:inactive-3', 'sos:active-1']);
});

test('triggerSosAlertSignal and stopSosAlertSignal work across Android, iOS, Web, and suppressAudio mode', async () => {
  const sosSignal = loadSosAlertSignal();

  // Android emergency
  const androidCalls = [];
  const androidRes = await sosSignal.triggerSosAlertSignal('emergency', {}, {
    platformOS: 'android',
    cancelVibration: () => androidCalls.push('cancel'),
    vibrate: (p) => androidCalls.push(['vibrate', p]),
    playNativeSound: async () => {
      androidCalls.push('sound');
      return true;
    },
  });
  assert.deepEqual(androidRes, { vibrated: true, sounded: true });
  assert.deepEqual(androidCalls, [
    'cancel',
    ['vibrate', [0, 320, 140, 320, 140, 360]],
    'sound',
  ]);

  // iOS notice
  const iosCalls = [];
  const iosRes = await sosSignal.triggerSosAlertSignal('notice', {}, {
    platformOS: 'ios',
    cancelVibration: () => iosCalls.push('cancel'),
    vibrate: (p) => iosCalls.push(['vibrate', p]),
    playNativeSound: async () => {
      iosCalls.push('sound');
      return true;
    },
  });
  assert.deepEqual(iosRes, { vibrated: true, sounded: true });
  assert.deepEqual(iosCalls, ['cancel', ['vibrate', [0, 600]], 'sound']);

  // Live call active -> suppressAudio vibrates only without clipping conversation audio
  let suppressedSoundCalls = 0;
  const silentCallRes = await sosSignal.triggerSosAlertSignal(
    'emergency',
    { suppressAudio: true },
    {
      platformOS: 'android',
      cancelVibration: () => {},
      vibrate: () => {},
      playNativeSound: async () => {
        suppressedSoundCalls += 1;
        return true;
      },
    }
  );
  assert.deepEqual(silentCallRes, { vibrated: true, sounded: false });
  assert.equal(suppressedSoundCalls, 0);

  // Web with navigator.vibrate & WebAudio
  const webVibrations = [];
  const webSounds = [];
  const webRes = await sosSignal.triggerSosAlertSignal('emergency', {}, {
    platformOS: 'web',
    navigatorVibrate: (p) => {
      webVibrations.push(p);
      return true;
    },
    playWebSound: (sev) => {
      webSounds.push(sev);
      return true;
    },
  });
  assert.deepEqual(webRes, { vibrated: true, sounded: true });
  assert.deepEqual(webVibrations, [[320, 140, 320, 140, 360]]);
  assert.deepEqual(webSounds, ['emergency']);

  // Stop native & web signals cleanly
  const stopNativeCalls = [];
  sosSignal.stopSosAlertSignal({
    platformOS: 'android',
    cancelVibration: () => stopNativeCalls.push('cancel'),
    stopNativeSound: () => stopNativeCalls.push('stopSound'),
  });
  assert.deepEqual(stopNativeCalls, ['cancel', 'stopSound']);

  const stopWebCalls = [];
  sosSignal.stopSosAlertSignal({
    platformOS: 'web',
    navigatorVibrate: (p) => stopWebCalls.push(p),
  });
  assert.deepEqual(stopWebCalls, [0]);
});

test('an outdated OPEN alert cannot ring again for an accepted or confirmed incident', () => {
  const signal = loadSosAlertSignal();
  for (const status of ['ACKNOWLEDGED', 'IN_PROGRESS']) {
    const candidates = signal.collectSosAlertSignalCandidates({
      source: 'alerts',
      alerts: [{ alertId: 'new-alert', incidentId: 'one', status: 'OPEN', notificationType: 'SOS' }],
      incidents: [{ incidentId: 'one', status }],
    });
    assert.equal(candidates.length, 0);
  }
});

test('playWebSosAlertSound schedules oscillator alert bursts via AudioContext', async () => {
  const prevAudioCtx = globalThis.AudioContext;
  const startedFreqs = [];
  let resumed = 0;

  globalThis.AudioContext = class FakeAudioContext {
    constructor() {
      this.state = 'suspended';
      this.currentTime = 1;
      this.destination = {};
    }
    resume() {
      resumed += 1;
      this.state = 'running';
      return Promise.resolve();
    }
    createOscillator() {
      return {
        type: 'sine',
        frequency: {
          setValueAtTime: (freq) => startedFreqs.push(freq),
        },
        connect: () => {},
        start: () => {},
        stop: () => {},
      };
    }
    createGain() {
      return {
        gain: {
          setValueAtTime: () => {},
          exponentialRampToValueAtTime: () => {},
        },
        connect: () => {},
      };
    }
  };

  try {
    const sosSignal = loadSosAlertSignal('web');
    const ok = sosSignal.playWebSosAlertSound('emergency');
    assert.equal(ok, true);
    assert.equal(resumed, 1);
    await Promise.resolve();
    assert.deepEqual(startedFreqs, [880, 1174.66, 880, 1318.51]);
  } finally {
    globalThis.AudioContext = prevAudioCtx;
  }
});

function webSignalHarness(t, initialState = 'running') {
  const previous = globalThis.AudioContext;
  t.after(() => { globalThis.AudioContext = previous; });
  let context;
  const nodes = [];
  const resume = Promise.withResolvers();
  globalThis.AudioContext = class {
    state = initialState;
    currentTime = 0;
    constructor() { context = this; }
    resume() { return resume.promise; }
    createOscillator() {
      const osc = {
        frequency: { setValueAtTime() {} }, connect() {}, start() {},
        stop(when) { this.stopped = when === undefined; },
        disconnect() { this.detached = true; },
      };
      nodes.push(osc);
      return osc;
    }
    createGain() {
      return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} };
    }
  };
  const audio = loadTsModule('src/utils/staffAudio.ts');
  const sos = loadTsModule('src/screens/main/sosAlertSignal.ts', {
    'react-native': { Platform: { OS: 'web' } }, '../../utils/staffAudio': audio,
    './staffSosDuty': staffSosDuty, './sosDecision': sosDecision,
  });
  function setState(state) {
    context.state = state;
    context.onstatechange();
    if (state === 'running') resume.resolve();
  }
  return { audio, sos, nodes, setState };
}

test('web does not schedule a backlog on suspended audio or play it after answering', async t => {
  const { sos, nodes, setState } = webSignalHarness(t, 'suspended');
  for (let i = 0; i < 3; i++) {
    assert.equal((await sos.triggerSosAlertSignal('emergency')).sounded, false);
  }
  sos.stopSosAlertSignal();
  setState('running');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(nodes.length, 0);
  assert.equal((await sos.triggerSosAlertSignal('emergency')).sounded, true);
  assert.equal(nodes.length, 4);
});

test('web deduplicates alert and incoming call, then detaches all scheduled notes on stop', async t => {
  const { sos, nodes } = webSignalHarness(t);
  await sos.triggerSosAlertSignal('emergency');
  await sos.triggerSosAlertSignal('emergency');
  assert.equal(nodes.length, 4);
  sos.stopSosAlertSignal();
  assert.ok(nodes.every(n => n.stopped && n.detached));
  await sos.triggerSosAlertSignal('emergency');
  assert.equal(nodes.length, 8);
});

test('Safari interruption discards scheduled notes and only plays new notifications after resume', t => {
  const { audio, nodes, setState } = webSignalHarness(t);
  assert.equal(audio.playStaffTone('delivery'), true);
  setState('interrupted');
  assert.ok(nodes.every(n => n.detached));
  assert.equal(audio.playStaffTone('scan'), false);
  setState('running');
  assert.equal(nodes.length, 2);
  assert.equal(audio.playStaffTone('notice'), true);
  assert.equal(nodes.length, 4);
});

test('Staff web hides sound test and wake buttons while keeping live alerts and silent wake lock', async t => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const state = { notice: null, alertsUnavailable: false, sessionsUnavailable: false };
  const { StaffWebSignals } = loadTsModule('src/components/common/StaffWebSignals.web.tsx', {
    react: React,
    'react-native': require('react-native-web'),
    'lucide-react-native': { BellRing: () => null, ChevronRight: () => null, WifiOff: () => null },
    '../../constants/theme': { Colors: {} },
    '../../store/useWebAlertStore': { useWebAlertStore: () => state },
    '../../utils/staffAudio': { playStaffTone() {} },
  });
  const render = duty => renderToStaticMarkup(React.createElement(StaffWebSignals, { duty, openInbox() {} }));
  assert.equal(render(false), '');
  assert.equal(render(true), '');
  state.sessionsUnavailable = true;
  assert.equal(render(false), '');
  assert.match(render(true), /Chưa kiểm tra được cuộc gọi SOS/);
  state.sessionsUnavailable = false;
  state.notice = { kind: 'delivery' };
  assert.match(render(false), /Có đơn giao mới.*Xem ngay/);
  state.notice = { kind: 'emergency' };
  assert.match(render(true), /Cảnh báo khẩn cấp.*Xem ngay/);

  // Verify silent wake lock activates automatically when duty=true and releases on cleanup
  const prevNav = globalThis.navigator;
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  let requests = 0;
  let releases = 0;
  t.after(() => {
    Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true });
    Object.defineProperty(globalThis, 'document', { value: prevDoc, configurable: true });
    Object.defineProperty(globalThis, 'window', { value: prevWin, configurable: true });
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      onLine: true,
      wakeLock: {
        request: async type => {
          assert.equal(type, 'screen');
          requests += 1;
          return {
            released: false,
            addEventListener() {},
            release: async () => { releases += 1; },
          };
        },
      },
    },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { hidden: false, addEventListener() {}, removeEventListener() {} },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { addEventListener() {}, removeEventListener() {} },
  });

  const cleanups = [];
  const fakeReact = {
    Fragment: Symbol('Fragment'),
    createElement: () => null,
    useState: init => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: fn => {
      const cleanup = fn();
      if (typeof cleanup === 'function') cleanups.push(cleanup);
    },
  };
  const { StaffWebSignals: HookSignals } = loadTsModule('src/components/common/StaffWebSignals.web.tsx', {
    react: fakeReact,
    'react-native': { StyleSheet: { create: v => v }, Text: 'text', TouchableOpacity: 'button', View: 'view' },
    'lucide-react-native': { BellRing: () => null, ChevronRight: () => null, WifiOff: () => null },
    '../../constants/theme': { Colors: {} },
    '../../store/useWebAlertStore': { useWebAlertStore: () => ({ notice: null, alertsUnavailable: false, sessionsUnavailable: false }) },
    '../../utils/staffAudio': { playStaffTone() {} },
  });
  HookSignals({ duty: false, openInbox() {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 0);

  cleanups.splice(0).forEach(fn => fn());
  HookSignals({ duty: true, openInbox() {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 1);

  cleanups.splice(0).forEach(fn => fn());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(releases, 1);

  // Confirm silent wake lock and pointerdown unlock exist in MediaPlayer.web & staffAudio
  assert.match(readWorkspaceFile('src/components/media/MediaPlayer.web.tsx'), /navigator\.wakeLock\?\.request/);
  assert.match(readWorkspaceFile('src/utils/staffAudio.ts'), /pointerdown/);
});

test('Static guards: AlertScreen, SOSCallModal, storage & deliverySignal isolation', () => {
  const alertSrc = readWorkspaceFile('src/screens/main/AlertScreen.tsx');
  const modalSrc = readWorkspaceFile('src/components/sos/SOSCallModal.tsx');
  const storageSrc = readWorkspaceFile('src/screens/main/deliveryNotificationStorage.ts');
  const deliverySignalSrc = readWorkspaceFile('src/screens/main/deliverySignal.ts');

  // Storage keys exported
  assert.match(storageSrc, /loadSosAlertSignaledKeys/);
  assert.match(storageSrc, /saveSosAlertSignaledKeys/);

  // AlertScreen wires preload, WebAudio unlock, signal evaluation, stop cleanup & activeCall mute
  assert.match(alertSrc, /preloadSosAlertAudio\(\)/);
  assert.match(readWorkspaceFile('App.tsx'), /installStaffAudio\(\)/);
  assert.match(alertSrc, /collectSosAlertSignalCandidates\(/);
  assert.match(alertSrc, /evaluateSosAlertSignal\(/);
  assert.match(alertSrc, /triggerSosAlertSignal\(highestSeverity,\s*\{\s*suppressAudio:\s*Boolean\(activeCall\)\s*\}\)/);
  assert.match(alertSrc, /stopSosAlertSignal\(\)/);

  // Guard normal staff branch in AlertScreen never triggers SOS audio/vibration
  const normalBlockMatch = alertSrc.match(
    /if \(!isSosDuty\) \{\r?\n\s*return \([\s\S]*?\r?\n  \}\r?\n\r?\n  return \(/
  );
  assert.ok(normalBlockMatch, 'Expected dedicated !isSosDuty return branch in AlertScreen.tsx');
  assert.doesNotMatch(normalBlockMatch[0], /sosAlertSignal|triggerSosAlertSignal/);

  // SOSCallModal loops emergency ring/vibration when visible and stops immediately on accept/decline
  assert.match(modalSrc, /triggerSosAlertSignal\('emergency'\)/);
  assert.match(modalSrc, /SOS_CALL_RING_INTERVAL_MS/);
  assert.equal((modalSrc.match(/stopSosAlertSignal\(\)/g) || []).length >= 3, true);

  // Delivery signal module remains completely decoupled from SOS modules
  assert.doesNotMatch(deliverySignalSrc, /sosAlertSignal|AlertScreen|SOSCallModal/);
});
