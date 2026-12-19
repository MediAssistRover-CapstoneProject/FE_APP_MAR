const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

function load(file, imports = {}) {
  const body = fs.readFileSync(path.resolve(__dirname, '../src', file + '.ts'), 'utf8');
  const js = ts.transpileModule(body, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', js)(id => {
    if (!(id in imports)) throw Error('Unhandled import ' + id);
    return imports[id];
  }, mod, mod.exports);
  return mod.exports;
}

const endpoint = load('api/endpoints');
const { describeJobClose, needsCloseStatus } = load('screens/main/deliveryCancellation');
const jobId = 'job-1';
const reason = 'Giao nhầm phòng';
const active = { jobId, jobStatus: 'RUNNING', closed: false, motionStatus: 'UNKNOWN',
  cargoStatus: 'LOADED', mqttPending: true, nextAction: 'REVIEW_OPERATION' };
const waiting = { ...active, jobStatus: 'CANCELLED', stopStatus: 'PENDING',
  motionStatus: 'STOPPING', cargoStatus: 'WAITING_STAFF', nextAction: 'WAIT_STOP' };
const recovery = { ...waiting, stopStatus: 'RECOVERY_REQUIRED', motionStatus: 'STOPPED',
  nextAction: 'CONFIRM_CARGO_RECOVERY', mqttPending: false };
const done = { ...recovery, stopStatus: 'CONFIRMED', cargoStatus: 'RECOVERED', closed: true, nextAction: 'NONE' };
const allChecks = { cargoRemoved: true, compartmentClosed: true, compartmentLocked: true };

function server(initial) {
  const calls = [];
  const mock = {
    state: initial, session: 1, server: 'test', calls,
    getBaseUrl: () => mock.server,
    getSessionGeneration: () => mock.session,
    async get(url) { calls.push({ url, verb: 'GET' }); return mock.state; },
    async post(url, data, headers) {
      calls.push({ url, verb: 'POST', data, key: headers['Idempotency-Key'] });
      if (mock.error) throw mock.error;
      mock.state = data.cargoRecoveryConfirmed ? done : waiting;
      return mock.state;
    },
  };
  const { dispatchApi, canConfirmJobRecovery } = load('api/modules/dispatch.api', {
    '../client': { apiClient: mock }, '../endpoints': endpoint,
  });
  const confirm = (checks = allChecks, current = () => true) =>
    dispatchApi.confirmCargoRecovery(jobId, ' Đã kiểm tra ', checks, current);
  const cancel = () => dispatchApi.cancelJob(jobId, ' ' + reason + ' ');
  return { mock, calls, dispatchApi, cancel, confirm, canConfirmJobRecovery };
}

test('close separates cancellation, physical stop, cargo confirmation and terminal receipt', async () => {
  const { mock, calls, confirm, cancel } = server(active);
  const first = await cancel();
  assert.equal(first.closed, false);
  assert.match(describeJobClose(first).title, /chờ robot dừng/);
  assert.ok(needsCloseStatus({ status: 'FAILED', stopStatus: 'RECOVERY_REQUIRED' }));
  assert.deepEqual(calls[1].data, { reason });
  await cancel(); // stale button while waiting for physical stop
  assert.equal(calls.filter(c => c.verb === 'POST').length, 1);
  await assert.rejects(confirm());
  mock.state = recovery;
  const final = await confirm();
  assert.equal(final.closed, true);
  assert.match(describeJobClose(final).title, /Đã thu hồi/);
  await confirm(); // re-read only after close
  const writes = calls.filter(c => c.verb === 'POST');
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1].data, { reason: 'Đã kiểm tra', cargoRecoveryConfirmed: true });
  for (const w of writes) assert.match(w.key, /^[A-Za-z0-9._:-]{8,128}$/);
  assert.notEqual(writes[0].key, writes[1].key);
  for (const c of calls) assert.equal(c.url, '/jobs/job-1/close');
  assert.equal(calls[0].verb, 'GET');
});

test('recovery requires three explicit checks, a current account and the same stopped job', async () => {
  const { mock, calls, confirm, dispatchApi, canConfirmJobRecovery } = server(recovery);
  for (const key of Object.keys(allChecks)) await assert.rejects(confirm({ ...allChecks, [key]: false }));
  for (const invalid of ['', '  ', 'a'.repeat(1001)]) await assert.rejects(dispatchApi.cancelJob(jobId, invalid));
  await assert.rejects(confirm(allChecks, () => false));
  assert.deepEqual(calls, []);
  for (const status of ['FAILED', 'RECOVERY_REQUIRED', 'CANCELLED']) {
    assert.equal(canConfirmJobRecovery({ ...recovery, jobStatus: status }), true);
  }
  for (const change of [
    { motionStatus: 'UNKNOWN' }, { jobStatus: 'RUNNING' }, { stopStatus: 'PENDING' },
    { mqttPending: true }, { nextAction: 'WAIT_PI' }, { nextAction: 'REVIEW_OPERATION' },
    { nextAction: 'WAIT_STOP' }, { nextAction: 'NONE' }, { jobId: 'other' }, { cargoStatus: 'LOADED' },
    { closed: undefined }, { mqttPending: undefined }, { mode: 'MQTT_ONLY', nextAction: undefined },
  ]) {
    mock.state = { ...recovery, ...change };
    await assert.rejects(confirm());
  }
  mock.state = recovery;
  mock.get = async () => { mock.session++; return recovery; };
  await assert.rejects(confirm(), /thay đổi/);
  assert.equal(calls.some(c => c.verb === 'POST'), false);
});

test('a lost response reuses its key only for an identical request and never posts twice on double tap', async () => {
  const { mock, cancel, dispatchApi, calls } = server(active);
  mock.error = Error('lost reply');
  await assert.rejects(cancel(), /lost reply/);
  await assert.rejects(cancel(), /lost reply/);
  const p = dispatchApi.cancelJob(jobId, 'Lý do khác');
  await assert.rejects(Promise.all([p, cancel()]));
  await Promise.allSettled([p]);
  const writes = calls.filter(c => c.verb === 'POST');
  assert.equal(writes.length, 3);
  assert.equal(writes[0].key, writes[1].key);
  assert.notEqual(writes[0].key, writes[2].key);
  mock.state = done;
  assert.equal((await cancel()).closed, true);
  assert.equal(calls.filter(c => c.verb === 'POST').length, 3);
});

test('access denied, failed probes, mismatched receipts and unsupported payloads cannot report success', async () => {
  const { mock, cancel, confirm, calls, dispatchApi } = server(active);
  mock.get = async () => { throw { status: 403 }; };
  await assert.rejects(cancel(), { status: 403 });
  await assert.rejects(confirm(), { status: 403 });
  assert.equal(calls.length, 0);
  mock.get = async () => active;
  mock.post = async () => ({ ...done, jobId: 'different' });
  await assert.rejects(cancel());
  mock.get = async () => ({ ...done, mqttPending: true });
  await assert.rejects(dispatchApi.getJobCloseStatus(jobId));
  for (const [nextAction, label] of [['WAIT_PI', /chờ robot phản hồi/], ['REVIEW_OPERATION', /kiểm tra robot/]]) {
    assert.match(describeJobClose({ ...recovery, nextAction }).title, label);
  }
});
