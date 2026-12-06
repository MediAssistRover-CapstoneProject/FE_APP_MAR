const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function readWorkspaceFile(relativePath) {
  return fs.readFileSync(path.resolve(__dirname, '..', relativePath), 'utf8');
}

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

function createMediaSessionModule(postImpl) {
  const apiClientMock = {
    getBaseUrl: () => 'https://example.test/api/v1',
    getToken: () => 'staff-jwt',
    get: async () => {
      throw new Error('Unexpected GET in unit test');
    },
    post: postImpl,
  };
  return loadTsModule('src/api/modules/mediaSession.api.ts', {
    '../client': { apiClient: apiClientMock },
    '../../store/useAuthStore': {
      useAuthStore: { getState: () => ({ token: 'staff-jwt', user: { accountId: 'acc-1', role: 'STAFF' } }) },
    },
  });
}

function loadMediaCallModalModule() {
  const noop = () => null;
  const reactStub = {
    __esModule: true,
    default: { createElement: noop },
    createElement: noop,
    useCallback: (fn) => fn,
    useEffect: () => {},
    useRef: (v) => ({ current: v }),
    useState: (v) => [v, () => {}],
  };
  const rnStub = {
    ActivityIndicator: noop,
    Alert: { alert: () => {} },
    Animated: {
      Value: function Value() {},
      View: noop,
      loop: () => ({ start: () => {}, stop: () => {} }),
      sequence: () => ({}),
      timing: () => ({}),
    },
    Dimensions: { get: () => ({ width: 400, height: 800 }) },
    Modal: noop,
    StyleSheet: { create: (s) => s },
    Text: noop,
    TouchableOpacity: noop,
    View: noop,
  };
  const iconsProxy = new Proxy({}, { get: () => noop });
  return loadTsModule('src/components/media/MediaCallModal.tsx', {
    react: reactStub,
    'react-native': rnStub,
    '../common/AppAlert': { Alert: rnStub.Alert },
    'lucide-react-native': iconsProxy,
    'react-native-webview': { default: noop },
    '../../constants/theme': { Colors: { primary: '#0284C7' } },
    '../../api/client': {
      apiClient: { getBaseUrl: () => 'https://example.test/api/v1', getToken: () => '' },
    },
    '../../api/modules/mediaSession.api': { mediaSessionApi: {} },
    '../../api/userMessage': { userMessage: (_value, fallback) => fallback },
  });
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VALID_SESSION_ID = '11111111-1111-4111-8111-111111111111';

test('zone review joins only a manual MONITOR for the reporting robot, including concurrent creation', async () => {
  const { mediaSessionApi: api } = createMediaSessionModule(() => assert.fail('unexpected POST'));
  const wanted = { sessionId: VALID_SESSION_ID, robotId: 'robot-A', mode: 'MONITOR', state: 'ACTIVE' };
  const other = { ...wanted, sessionId: '22222222-2222-4222-8222-222222222222' };
  const unrelated = [{ ...other, robotId: 'robot-B' }, { ...other, mode: 'ASSIST' }, { ...other, incidentId: 'fall' }];
  let lists = 0;
  api.getSessions = async () => ++lists === 1 ? unrelated : [...unrelated, wanted];
  api.createSession = async body => {
    assert.deepEqual(body, { robotId: 'robot-A', mode: 'MONITOR' });
    throw Object.assign(new Error('session busy'), { status: 409 });
  };
  api.waitForObserverToken = async id => {
    assert.equal(id, wanted.sessionId);
    return { url: 'wss://camera.example.test', token: 'session-only', session: wanted };
  };
  const signal = new AbortController().signal;
  assert.equal((await api.openRobotObserver('robot-A', signal)).sessionId, wanted.sessionId);
  api.waitForObserverToken = async () => ({ url: 'wss://camera.example.test', token: 'other', session: { ...wanted, robotId: 'robot-B' } });
  await assert.rejects(api.openRobotObserver('robot-A', signal));
});
const VALID_ROBOT_ID = '22222222-2222-4222-8222-222222222222';

test('mediaSessionApi.getObserverToken sends POST /media-sessions/{id}/observer-token with UUID viewerId', async () => {
  const calls = [];
  const mod = createMediaSessionModule(async (endpoint, body, headers) => {
    calls.push({ endpoint, body, headers });
    return {
      url: 'wss://media.mediassistrover.duckdns.org',
      room: `mar-${VALID_SESSION_ID}`,
      identity: `viewer-acc-1-${body.viewerId}`,
      token: 'lk-observer-jwt',
    };
  });

  const res = await mod.mediaSessionApi.getObserverToken(VALID_SESSION_ID, undefined, 'custom-jwt');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].endpoint, `/media-sessions/${VALID_SESSION_ID}/observer-token`);
  assert.match(calls[0].body.viewerId, UUID_REGEX);
  assert.deepEqual(calls[0].headers, { Authorization: 'Bearer custom-jwt' });
  assert.equal(res.token, 'lk-observer-jwt');
  assert.equal(res.identity, `viewer-acc-1-${calls[0].body.viewerId}`);
});

test('mediaSessionApi.waitForObserverToken retries MEDIA_CAMERA_CONNECTING with identical viewerId and handles abort + fast-fail errors', async () => {
  const viewerIds = [];
  const connectingCallbacks = [];
  let attempt = 0;

  const mod = createMediaSessionModule(async (_endpoint, body) => {
    attempt += 1;
    viewerIds.push(body.viewerId);
    if (attempt < 3) {
      throw { status: 400, code: 'MEDIA_CAMERA_CONNECTING', message: 'MEDIA_CAMERA_CONNECTING' };
    }
    return {
      url: 'wss://media.mediassistrover.duckdns.org',
      room: `mar-${VALID_SESSION_ID}`,
      identity: `viewer-acc-1-${body.viewerId}`,
      token: 'lk-observer-ready',
    };
  });

  const creds = await mod.mediaSessionApi.waitForObserverToken(VALID_SESSION_ID, {
    retryDelayMs: 10,
    timeoutMs: 2000,
    onConnecting: (n) => connectingCallbacks.push(n),
  });

  assert.equal(attempt, 3);
  assert.deepEqual(connectingCallbacks, [1, 2]);
  assert.equal(new Set(viewerIds).size, 1);
  assert.match(viewerIds[0], UUID_REGEX);
  assert.equal(creds.token, 'lk-observer-ready');

  // AbortSignal exits retry loop immediately with AbortError
  const ctrl = new AbortController();
  const abortMod = createMediaSessionModule(async () => {
    ctrl.abort();
    throw { status: 400, message: 'MEDIA_CAMERA_CONNECTING' };
  });
  await assert.rejects(
    () =>
      abortMod.mediaSessionApi.waitForObserverToken(VALID_SESSION_ID, {
        signal: ctrl.signal,
        retryDelayMs: 50,
        timeoutMs: 2000,
      }),
    (err) => err && err.name === 'AbortError' && err.code === 'ABORTED'
  );

  // Non-retryable BE errors fail fast on attempt 1 without waiting
  for (const errCase of [
    { status: 400, message: 'MEDIA_OBSERVERS_REQUIRE_MONITOR' },
    { status: 400, message: 'MEDIA_WAITING_FOR_STAFF' },
    { status: 403, message: 'FORBIDDEN' },
  ]) {
    let tries = 0;
    const fastFailMod = createMediaSessionModule(async () => {
      tries += 1;
      throw errCase;
    });
    await assert.rejects(
      () =>
        fastFailMod.mediaSessionApi.waitForObserverToken(VALID_SESSION_ID, {
          retryDelayMs: 20,
          timeoutMs: 2000,
        }),
      (err) => err === errCase
    );
    assert.equal(tries, 1);
  }
});

test('isSharedManualMonitorSession shares open manual MONITOR across staff and excludes ASSIST or incident sessions', () => {
  const mod = createMediaSessionModule(async () => ({}));
  const futureIso = new Date(Date.now() + 60_000).toISOString();
  const pastIso = new Date(Date.now() - 60_000).toISOString();

  // Manual MONITOR opened by another staff account must be shared
  assert.equal(
    mod.isSharedManualMonitorSession(
      {
        sessionId: VALID_SESSION_ID,
        robotId: VALID_ROBOT_ID,
        incidentId: null,
        staffAccountId: 'other-staff-999',
        mode: 'MONITOR',
        state: 'ACTIVE',
        expiresAt: futureIso,
      },
      VALID_ROBOT_ID
    ),
    true
  );

  // Exclude ASSIST, incident-bound MONITOR, ended/expired, and wrong robotId
  assert.equal(
    mod.isSharedManualMonitorSession(
      {
        sessionId: VALID_SESSION_ID,
        robotId: VALID_ROBOT_ID,
        incidentId: null,
        mode: 'ASSIST',
        state: 'ACTIVE',
        expiresAt: futureIso,
      },
      VALID_ROBOT_ID
    ),
    false
  );
  assert.equal(
    mod.isSharedManualMonitorSession(
      {
        sessionId: VALID_SESSION_ID,
        robotId: VALID_ROBOT_ID,
        incidentId: '33333333-3333-4333-8333-333333333333',
        mode: 'MONITOR',
        state: 'ACTIVE',
        expiresAt: futureIso,
      },
      VALID_ROBOT_ID
    ),
    false
  );
  assert.equal(
    mod.isSharedManualMonitorSession(
      {
        sessionId: VALID_SESSION_ID,
        robotId: VALID_ROBOT_ID,
        incidentId: null,
        mode: 'MONITOR',
        state: 'ACTIVE',
        expiresAt: pastIso,
      },
      VALID_ROBOT_ID
    ),
    false
  );
  assert.equal(
    mod.isSharedManualMonitorSession(
      {
        sessionId: VALID_SESSION_ID,
        robotId: 'other-robot-id',
        incidentId: null,
        mode: 'MONITOR',
        state: 'ACTIVE',
        expiresAt: futureIso,
      },
      VALID_ROBOT_ID
    ),
    false
  );
});

test('classifyCameraMonitorOpenError translates MEDIA_CAMERA_CONNECTING, MEDIA_WAITING_FOR_STAFF, and MEDIA_OBSERVERS_REQUIRE_MONITOR', () => {
  const sosDecision = loadTsModule('src/screens/main/sosDecision.ts');

  const connectingMsg = sosDecision.classifyCameraMonitorOpenError({
    status: 400,
    message: 'MEDIA_CAMERA_CONNECTING',
  });
  assert.match(connectingMsg, /kết nối camera/i);

  const waitingMsg = sosDecision.classifyCameraMonitorOpenError({
    status: 400,
    message: 'MEDIA_WAITING_FOR_STAFF',
  });
  assert.match(waitingMsg, /tiếp nhận/i);

  const assistOnlyMsg = sosDecision.classifyCameraMonitorOpenError({
    status: 400,
    message: 'MEDIA_OBSERVERS_REQUIRE_MONITOR',
  });
  assert.match(assistOnlyMsg, /ASSIST/i);
});

test('MediaCallModal uses pre-scoped LiveKit credentials without sending a Staff token and re-attaches tracks on reconnect', async () => {
  const { buildMediaCallHtml } = loadMediaCallModalModule();

  async function runFallbackSim({ mode }) {
    const html = buildMediaCallHtml({
      livekitUrl: 'wss://lk.example.test',
      livekitToken: 'short-lived-scoped-livekit-token',
      robotId: 'robot-1',
      mode,
    });
    const matches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    const scriptCode = matches[matches.length - 1][1];

    const fetchCalls = [];
    let tokenCalls = 0;
    let attachCalls = 0;
    const listeners = {};

    const preSubscribedTrack = {
      kind: 'video',
      attach: () => {
        attachCalls += 1;
        videoEl.srcObject = { active: true };
      },
      detach: () => {
        videoEl.srcObject = null;
      },
    };
    const videoPub = {
      kind: 'video',
      isSubscribed: true,
      track: preSubscribedTrack,
      setSubscribed(v) {
        this.isSubscribed = v;
      },
    };
    const targetParticipant = {
      identity: 'robot-robot-1',
      trackPublications: new Map([['v1', videoPub]]),
    };

    const videoEl = {
      muted: true,
      srcObject: null,
      listeners: {},
      addEventListener(type, fn) {
        this.listeners[type] = fn;
      },
      play: async () => {},
    };

    class FakeRoom {
      constructor() {
        this.remoteParticipants = new Map([['target', targetParticipant]]);
        this.localParticipant = { setMicrophoneEnabled: async () => {} };
      }
      on(ev, fn) {
        if (!listeners[ev]) listeners[ev] = [];
        listeners[ev].push(fn);
      }
      async connect() {
        for (const fn of listeners.connected || []) fn();
      }
      async startAudio() {}
      disconnect() {}
    }

    const sandbox = {
      console,
      setTimeout,
      clearTimeout,
      setInterval: () => 1,
      clearInterval: () => {},
      fetch: async (url, opts) => {
        const body = opts?.body ? JSON.parse(opts.body) : undefined;
        fetchCalls.push({ url, method: opts?.method || 'GET', body });
        if (url.endsWith('/auth/me')) {
          return { ok: true, json: async () => ({ fullName: 'Staff A', role: 'STAFF' }) };
        }
        if (url.endsWith('/media-sessions')) {
          return {
            ok: true,
            json: async () => ({
              sessionId: VALID_SESSION_ID,
              robotId: 'robot-1',
              mode,
              state: 'ACTIVE',
              staffAccountId: 'acc-1',
            }),
          };
        }
        if (url.endsWith('/observer-token')) {
          tokenCalls += 1;
          if (tokenCalls === 1) {
            return { ok: false, status: 400, json: async () => ({ message: 'MEDIA_CAMERA_CONNECTING' }) };
          }
          return { ok: true, json: async () => ({ url: 'wss://lk.example.test', token: 'obs-jwt' }) };
        }
        if (url.endsWith('/join-token')) {
          return { ok: true, json: async () => ({ url: 'wss://lk.example.test', token: 'assist-jwt' }) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
      },
      document: {
        getElementById(id) {
          if (id === 'remote-video') return videoEl;
          if (id === 'remote-audio') return html.includes('<audio id="remote-audio"') ? { muted: false } : null;
          if (id === 'status-overlay') return { classList: { add() {}, remove() {} } };
          if (id === 'status-text') return { textContent: '' };
          if (id === 'live-badge') return { classList: { add() {}, remove() {} } };
          return null;
        },
        createElement: () => ({}),
        body: { appendChild: () => {} },
        head: { appendChild: () => {} },
        addEventListener: () => {},
      },
      window: {
        ReactNativeWebView: { postMessage: () => {} },
        addEventListener: () => {},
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
    await new Promise((r) => setTimeout(r, 500));

    // Simulate reconnect -> pre-subscribed track must re-attach immediately on Reconnected
    for (const fn of listeners.reconnecting || []) fn();
    for (const fn of listeners.reconnected || []) fn();

    return { fetchCalls, attachCalls };
  }

  const monitorRes = await runFallbackSim({ mode: 'MONITOR' });
  assert.equal(monitorRes.fetchCalls.length, 0);
  // 1 initial attach + 1 re-attach on Reconnected
  assert.equal(monitorRes.attachCalls, 2);

  const assistRes = await runFallbackSim({ mode: 'ASSIST' });
  assert.equal(assistRes.fetchCalls.length, 0);
});

test('MediaCallModal safely embeds scoped credentials and treats dynamic strings as JavaScript data', () => {
  const { buildMediaCallHtml } = loadMediaCallModalModule();
  const html = buildMediaCallHtml({
    livekitUrl: 'wss://lk.example.test',
    livekitToken: 'short-lived-scoped-livekit-token',
    robotId: '</script><script>alert(1)</script>',
    mode: 'MONITOR',
  });
  assert.match(html, /DIRECT_TOKEN = "short-lived-scoped-livekit-token"/);
  assert.doesNotMatch(html, /staff-session-jwt|Authorization|fetch\s*\(|\/observer-token|\/join-token/i);
  assert.doesNotMatch(html, /<\/script><script>alert\(1\)<\/script>/i);
  assert.match(html, /\\u003c\/script/);
});

test('Contract checks across BackendRobotMonitorModal, AlertScreen, and MediaCallModal for shared MONITOR multi-viewer safety', () => {
  const monitorSrc = readWorkspaceFile('src/components/map/BackendRobotMonitorModal.tsx');
  assert.match(monitorSrc, /waitForObserverToken/);
  assert.match(monitorSrc, /isSharedManualMonitorSession/);
  assert.doesNotMatch(monitorSrc, /getJoinToken\s*\(/);
  assert.doesNotMatch(monitorSrc, /endSession\s*\(/);

  const alertSrc = readWorkspaceFile('src/screens/main/AlertScreen.tsx');
  assert.match(alertSrc, /openViewOnlyCameraForAlert[\s\S]*waitForObserverToken/);
  assert.match(alertSrc, /handleAcceptSosCall[\s\S]*getJoinToken/);

  const callSrc = readWorkspaceFile('src/components/media/MediaCallModal.tsx');
  assert.doesNotMatch(callSrc, /\/observer-token/);
  assert.doesNotMatch(callSrc, /\/join-token/);
  assert.doesNotMatch(callSrc, /apiClient|Authorization/);
  assert.match(callSrc, /originWhitelist=\{\['https:\/\/\*', 'http:\/\/\*', 'about:blank'\]\}/);
  assert.match(callSrc, /Boolean\(livekitUrl && livekitToken\)/);
  assert.match(callSrc, /if \(mode === 'MONITOR' && !incidentId\)/);
  assert.match(callSrc, /attachRobotVideoTrack/);
});
