const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(file, mocks = {}, globals = {}) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.React, esModuleInterop: true },
    fileName: file,
  }).outputText;
  const exports = {};
  const req = name => mocks[name] ?? assert.fail('Unexpected dependency ' + name);
  new Function('exports', 'require', ...Object.keys(globals), code)(exports, req, ...Object.values(globals));
  return exports;
}

const { declineWebSos, isWebSosRinging, matchesWebSosResponder } = load('screens/main/webSosDecline.ts', {
  './sosDecision': load('screens/main/sosDecision.ts'),
});
const session = { sessionId: 'call', incidentId: 'sos', robotId: 'robot', mode: 'ASSIST',
  state: 'RINGING', staffAccountId: null };
const alert = { alertId: 'alert', incidentId: 'sos', notificationType: 'SOS', status: 'OPEN' };
const incident = { incidentId: 'sos', robotId: 'robot', incidentType: 'SOS',
  sosResponderAccountId: 'responder', status: 'OPEN' };
const ended = { ...session, state: 'ENDED', endReason: 'STAFF_DECLINED' };
const makeRequest = () => ({
  session, alert, accountId: 'responder', isCurrent: () => true,
  getIncident: async id => { assert.equal(id, 'sos'); return incident; },
  getSession: async id => { assert.equal(id, 'call'); return session; },
  declineSession: async () => assert.fail('Unexpected decline'),
});

test('only the displayed ringing call is declined, with no alert or incident mutation', async () => {
  const posts = [];
  const { mediaSessionApi } = load('api/modules/mediaSession.api.ts', {
    '../client': { apiClient: { post: async (...args) => { posts.push(args); return ended; } } },
    '../../store/useAuthStore': {},
  });
  assert.equal(await declineWebSos({ ...makeRequest(), declineSession: mediaSessionApi.declineSession }), true);
  assert.deepEqual(posts, [['/media-sessions/call/decline']]);
  assert.equal(isWebSosRinging(ended, session), false);
  assert.equal(isWebSosRinging({ ...session, sessionId: 'next' }, session), false);
});

test('decline rejects stale or reassigned calls and camera-only sessions without a POST', async () => {
  for (const change of [
    { mode: 'MONITOR' }, { sessionId: 'other' }, { incidentId: 'other' }, { robotId: 'other' },
    { staffAccountId: 'other' }, { expiresAt: '2000-01-01T00:00:00Z' },
    ...['EXPIRED', 'FAILED', 'ENDED', 'CONNECTING', 'ACTIVE', 'RECONNECTING'].map(state => ({ state })),
  ]) {
    await assert.rejects(declineWebSos({ ...makeRequest(), getSession: async () => ({ ...session, ...change }) }),
      /đã kết thúc/);
  }
  for (const change of [
    { sosResponderAccountId: 'other' }, { sosResponderAccountId: null }, { robotId: 'other' },
    { incidentId: 'other' }, { incidentType: 'AI_SUSPECTED_FALL' }, { status: 'FALSE_ALARM' },
  ]) {
    await assert.rejects(declineWebSos({ ...makeRequest(), getIncident: async () => ({ ...incident, ...change }) }),
      /phân công/);
  }
  for (const change of [{ dataJson: { robot_id: 'other' } }, { status: 'CLOSED' },
    { dataJson: { source: 'VISION_AI' } }, { incidentId: 'other' }]) {
    assert.equal(matchesWebSosResponder(session, { ...alert, ...change }, incident, 'responder'), false);
  }
});

test('account change or cancellation ignores pending reads and late confirmation', async () => {
  let current = true;
  const request = { ...makeRequest(), isCurrent: () => current };
  const pending = declineWebSos(request);
  current = false;
  assert.equal(await pending, false);
  current = true;
  assert.equal(await declineWebSos({ ...request, declineSession: async () => {
    current = false;
    return ended;
  } }), false);
});

test('decline does not repeat a failed POST or trust a mismatched acknowledgement', async () => {
  for (const result of [{ ...ended, endReason: 'STAFF_NOT_ANSWERED' }, { ...ended, sessionId: 'other' }, session]) {
    await assert.rejects(declineWebSos({ ...makeRequest(), declineSession: async () => result }), /chưa xác nhận/);
  }
  let count = 0;
  await assert.rejects(declineWebSos({ ...makeRequest(), declineSession: async () => {
    count++;
    throw { status: 422 };
  } }), err => err.status === 422);
  assert.equal(count, 1);
});

function showModal(props = {}) {
  const events = [];
  const timers = new Set();
  const buttons = [];
  const noop = () => {};
  const { SOSCallModal } = load('components/sos/SOSCallModal.tsx', {
    react: {
      useState: init => [init, noop], useEffect: effect => effect(), useRef: current => ({ current }),
      createElement: (type, props) => {
        if (type === 'button') buttons.push(props.onPress);
        return props;
      },
    },
    'react-native': {
      StyleSheet: { create: v => v }, TouchableOpacity: 'button',
      Animated: { Value: class {}, timing: noop, sequence: noop, loop: () => ({ start: noop }) },
    },
    'lucide-react-native': {}, 'react-native-safe-area-context': {}, '../../constants/theme': { Colors: {} },
    '../common/StaffWebSignals': {}, '../../api/modules/alert.api': { alertApi: {
      acknowledgeAlert: () => new Promise(() => {}),
    } },
    '../../screens/main/sosAlertSignal': {
      SOS_CALL_RING_INTERVAL_MS: 2400,
      triggerSosAlertSignal: () => events.push('ring'),
      stopSosAlertSignal: () => events.push('stop'),
    },
  }, { setInterval: fn => { timers.add(fn); return fn; }, clearInterval: fn => timers.delete(fn) });
  const modal = SOSCallModal({
    visible: true, onDecline: () => events.push('decline'), onAccept: () => events.push('accept'),
    onDismiss: () => events.push('dismiss'), ...props,
  });
  return { events, timers, decline: buttons[0], accept: buttons[1], dismiss: modal.onRequestClose };
}

test('the first action silences the ring immediately and suppresses double taps and Escape races', () => {
  for (const action of ['decline', 'accept', 'dismiss']) {
    const modal = showModal();
    assert.equal(modal.timers.size, 1);
    modal[action]();
    modal.accept();
    modal.decline();
    modal.dismiss();
    assert.equal(modal.timers.size, 0);
    assert.deepEqual(modal.events, ['ring', 'stop', action]);
  }
  const native = showModal({ alertId: 'pending-ack' });
  native.accept();
  native.decline();
  assert.equal(native.timers.size, 0);
  assert.deepEqual(native.events, ['ring', 'stop']);
});
