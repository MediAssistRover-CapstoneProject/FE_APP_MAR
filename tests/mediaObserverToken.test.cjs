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
  return loadTsModule('src/components/media/nativeMediaHtml.ts');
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
  const nativePlayer = readWorkspaceFile('src/components/media/MediaPlayer.tsx');
  const html = readWorkspaceFile('src/components/media/nativeMediaHtml.ts');
  const webPlayer = readWorkspaceFile('src/components/media/MediaPlayer.web.tsx');
  assert.match(nativePlayer, /originWhitelist=\{\['https:\/\/\*', 'about:blank'\]\}/);
  assert.match(nativePlayer, /mixedContentMode="never"/);
  assert.match(nativePlayer, /secureMediaOrigin\(livekitUrl\)/);
  assert.match(callSrc, /!!livekitUrl && !!livekitToken/);
  assert.match(callSrc, /<MediaPlayer\s/);
  assert.match(webPlayer, /<video\s/);
  assert.doesNotMatch(webPlayer, /react-native-webview|nativeMediaHtml/);
  assert.doesNotMatch(nativePlayer + webPlayer + html, /apiClient|Authorization/);
  assert.match(callSrc, /if \(mode === 'MONITOR' && !incidentId\)/);
  assert.match(html, /attachRobotVideoTrack/);
});

test('openRobotObserver falls back on 409 to an observable incident MONITOR session and accepts RINGING first', async () => {
  const { mediaSessionApi: api } = createMediaSessionModule(() => assert.fail('unexpected POST'));
  const incidentMonitor = {
    sessionId: VALID_SESSION_ID,
    robotId: 'robot-A',
    incidentId: 'inc-fall-1',
    mode: 'MONITOR',
    state: 'RINGING',
    staffAccountId: null,
  };
  const manualMonitor = {
    sessionId: '33333333-3333-4333-8333-333333333333',
    robotId: 'robot-A',
    incidentId: null,
    mode: 'MONITOR',
    state: 'ACTIVE',
    staffAccountId: 'staff-other',
  };

  let acceptedId = null;
  let tokenSessionId = null;
  let lists = 0;
  api.getSessions = async () => (++lists === 1 ? [] : [incidentMonitor]);
  api.createSession = async () => {
    throw Object.assign(new Error('ROBOT_MEDIA_SESSION_ALREADY_OPEN'), { status: 409 });
  };
  api.acceptSession = async (id) => {
    acceptedId = id;
    return { ...incidentMonitor, state: 'CONNECTING', staffAccountId: 'acc-1' };
  };
  api.waitForObserverToken = async (id) => {
    tokenSessionId = id;
    return {
      url: 'wss://camera.example.test',
      token: 'obs-token',
      session: { ...incidentMonitor, state: 'ACTIVE', staffAccountId: 'acc-1' },
    };
  };

  const signal = new AbortController().signal;
  const res = await api.openRobotObserver('robot-A', signal);
  assert.equal(acceptedId, incidentMonitor.sessionId);
  assert.equal(tokenSessionId, incidentMonitor.sessionId);
  assert.equal(res.sessionId, incidentMonitor.sessionId);

  // When both manual MONITOR and incident MONITOR exist on 409, manual MONITOR wins
  lists = 0;
  acceptedId = null;
  api.getSessions = async () => (++lists === 1 ? [] : [incidentMonitor, manualMonitor]);
  api.waitForObserverToken = async (id) => {
    tokenSessionId = id;
    return { url: 'wss://camera.example.test', token: 'obs-token', session: manualMonitor };
  };
  const resManual = await api.openRobotObserver('robot-A', signal);
  assert.equal(acceptedId, null);
  assert.equal(tokenSessionId, manualMonitor.sessionId);
  assert.equal(resManual.sessionId, manualMonitor.sessionId);
});

test('AlertScreen and BackendRobotMonitorModal enforce strict incident matching and 409 recovery', () => {
  const alertSrc = readWorkspaceFile('src/screens/main/AlertScreen.tsx');
  assert.match(alertSrc, /pickMatchingMonitorSession/);
  assert.match(alertSrc, /s\.incidentId === incidentId \|\| \(allowManualFallback && !s\.incidentId\)/);
  assert.match(alertSrc, /verifiedKind !== 'AUTO_FALL'/);
  assert.match(alertSrc, /if \(isConflict\)\s*\{\s*latestSessions = await mediaSessionApi\.getSessions\(\)/);

  const monitorSrc = readWorkspaceFile('src/components/map/BackendRobotMonitorModal.tsx');
  assert.match(monitorSrc, /isObservableMonitorSession/);
  assert.match(monitorSrc, /latestSessions\.find\(\(s\) => isSharedManualMonitorSession\(s, robot\.robotId\)\)\s*\|\|\s*latestSessions\.find\(\(s\) => isObservableMonitorSession\(s, robot\.robotId\)\)/);
});

test('zone camera never recreates a forbidden session or takes a token after a mismatched accept', async () => {
  const { mediaSessionApi: api } = createMediaSessionModule(() => assert.fail('unexpected POST'));
  const session = { sessionId: VALID_SESSION_ID, mode: 'MONITOR', robotId: 'robot-A', state: 'ACTIVE' };
  const signal = new AbortController().signal;
  api.getSessions = async () => [session];
  api.waitForObserverToken = async () => { throw { status: 403, message: 'MEDIA_SESSION_CLOSED' }; };
  await assert.rejects(api.openRobotObserver('robot-A', signal), e => e.status === 403);
  session.state = 'RINGING';
  api.acceptSession = async () => ({ ...session, robotId: 'robot-B' });
  api.waitForObserverToken = async () => assert.fail('token after a mismatched accept');
  await assert.rejects(api.openRobotObserver('robot-A', signal), /đã thay đổi/);
});

test('openRobotObserver passes 20s timeout and recreates fresh MONITOR session when reused shared session is closed', async () => {
  const { mediaSessionApi: api } = createMediaSessionModule(() => assert.fail('unexpected POST'));
  const staleShared = {
    sessionId: VALID_SESSION_ID,
    robotId: 'robot-A',
    incidentId: null,
    mode: 'MONITOR',
    state: 'ACTIVE',
  };
  const freshSession = {
    sessionId: '44444444-4444-4444-8444-444444444444',
    robotId: 'robot-A',
    incidentId: null,
    mode: 'MONITOR',
    state: 'CONNECTING',
    staffAccountId: 'acc-1',
  };

  const timeouts = [];
  const tokenCalls = [];
  let createCalls = 0;

  api.getSessions = async () => [staleShared];
  api.createSession = async (body) => {
    createCalls += 1;
    assert.deepEqual(body, { robotId: 'robot-A', mode: 'MONITOR' });
    return freshSession;
  };
  api.waitForObserverToken = async (id, opts) => {
    tokenCalls.push(id);
    timeouts.push(opts && opts.timeoutMs);
    if (id === staleShared.sessionId) {
      throw Object.assign(new Error('MEDIA_SESSION_CLOSED'), { status: 400, code: 'BUSINESS_RULE_VIOLATION' });
    }
    return {
      url: 'wss://camera.example.test',
      token: 'fresh-obs-token',
      session: { ...freshSession, state: 'ACTIVE' },
    };
  };

  const signal = new AbortController().signal;
  const res = await api.openRobotObserver('robot-A', signal);
  assert.equal(createCalls, 1);
  assert.deepEqual(tokenCalls, [staleShared.sessionId, freshSession.sessionId]);
  assert.deepEqual(timeouts, [20_000, 20_000]);
  assert.equal(res.sessionId, freshSession.sessionId);
  assert.equal(res.token, 'fresh-obs-token');

  // Verify 404 also triggers recreation
  createCalls = 0;
  tokenCalls.length = 0;
  api.waitForObserverToken = async (id) => {
    tokenCalls.push(id);
    if (id === staleShared.sessionId) {
      throw Object.assign(new Error('Not found'), { status: 404 });
    }
    return {
      url: 'wss://camera.example.test',
      token: 'fresh-obs-token-404',
      session: { ...freshSession, state: 'ACTIVE' },
    };
  };
  const res404 = await api.openRobotObserver('robot-A', signal);
  assert.equal(createCalls, 1);
  assert.deepEqual(tokenCalls, [staleShared.sessionId, freshSession.sessionId]);
  assert.equal(res404.token, 'fresh-obs-token-404');
});
