const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/screens/main/webAssistCredentials.ts'), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
});

const session = {
  sessionId: 's1', mode: 'ASSIST', state: 'CONNECTING', staffAccountId: 'staff1',
  robotId: 'r1', incidentId: 'i1',
};
const ticket = {
  session, room: 'mar-s1', identity: 'staff-staff1', token: 'mock', url: 'wss://example.invalid',
};
const stopping = { status: 422, code: 'BUSINESS_RULE_VIOLATION', message: 'MEDIA_ROBOT_STOP_PENDING' };

function setup() {
  let now = 0;
  const mod = {};
  const timeout = (fn, delay) => { now += delay; queueMicrotask(fn); };
  new Function('exports', 'Date', 'setTimeout', 'clearTimeout', outputText)(mod, { now: () => now }, timeout, () => {});
  const controller = new AbortController();
  const request = {
    session, robotId: 'r1', incidentId: 'i1', accountId: 'staff1',
    signal: controller.signal, onWaiting() {},
  };
  return {
    request, controller,
    join: (getJoinToken) => mod.waitForWebAssistCredentials({ ...request, getJoinToken }),
  };
}

test('web ASSIST retries only the same ticket while waiting for the robot to stop', async () => {
  const { request, join } = setup();
  const ids = [];
  let notices = 0;
  request.onWaiting = () => notices++;
  const result = await join(async id => {
    ids.push(id);
    if (ids.length === 1) throw stopping;
    if (ids.length === 2) throw { code: stopping.message };
    return ticket;
  });
  assert.deepEqual(ids, ['s1', 's1', 's1']);
  assert.equal(notices, 1);
  assert.equal(result, ticket);
});

test('web ASSIST limits stop-pending retries and does not retry failed authorization or network errors', async () => {
  const { join } = setup();
  let attempts = 0;
  await assert.rejects(join(async () => { attempts++; throw stopping; }), /chưa xác nhận đã dừng/);
  assert.ok(attempts > 1 && attempts <= 14);
  for (const failure of [{...stopping, status: 403}, {status: 0}, {status: 422, message: 'MEDIA_SESSION_CLOSED'}]) {
    attempts = 0;
    await assert.rejects(join(async () => { attempts++; throw failure; }), e => e === failure);
    assert.equal(attempts, 1);
  }
});

test('web ASSIST cancellation stops polling and rejects a ticket arriving after cancellation', async () => {
  const { join, controller } = setup();
  let attempts = 0;
  const waiting = join(async () => { attempts++; throw stopping; });
  await Promise.resolve();
  controller.abort();
  assert.equal(await waiting, undefined);
  assert.equal(attempts, 1);
  const late = setup();
  const result = late.join(async () => ticket);
  late.controller.abort();
  assert.equal(await result, undefined);
});

test('web ASSIST checks robot, incident, ownership, mode, room and active session before starting media', async () => {
  const { join, request } = setup();
  for (const patch of [
    { sessionId: 's2' }, { robotId: 'r2' }, { incidentId: 'i2' }, { staffAccountId: 'staff2' },
    { mode: 'MONITOR' }, { state: 'ENDED' },
  ]) {
    await assert.rejects(join(async () => ({ ...ticket, session: { ...session, ...patch } })), /không khớp/);
  }
  for (const patch of [{ identity: 'staff-other' }, { room: 'mar-s2' }, { session: undefined }, { token: '' }]) {
    await assert.rejects(join(async () => ({ ...ticket, ...patch })), /không khớp/);
  }
  request.accountId = 'other';
  await assert.rejects(join(() => assert.fail('wrong owner must be blocked before requesting a ticket')), /không khớp/);
});
