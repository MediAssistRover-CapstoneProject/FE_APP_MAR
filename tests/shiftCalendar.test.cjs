const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/screens/main/shiftCalendar.ts'), 'utf8');
const script = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
}).outputText;
const calendar = { exports: {} };
new Function('module', 'exports', script)(calendar, calendar.exports);
const { monthWeeks, moveMonth, shiftsForDay, getShiftState, getShiftAction } = calendar.exports;

const shift = (shiftId, startsAt, endsAt, fields = {}) => ({
  shiftId, startsAt, endsAt, status: 'PLANNED', ...fields,
});
const localDateParts = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()];

test('December 2026 uses a Monday-first calendar and each day appears exactly once', () => {
  const weeks = monthWeeks(new Date(2026, 11, 11));
  assert.equal(weeks.every(week => week.length === 7), true);
  assert.deepEqual(weeks[0].map(date => date?.getDate() ?? null), [null, 1, 2, 3, 4, 5, 6]);
  assert.equal(weeks[1][4].getDate(), 11);
  assert.deepEqual(weeks[4].map(date => date?.getDate() ?? null), [28, 29, 30, 31, null, null, null]);
  assert.deepEqual(weeks.flat().filter(Boolean).map(date => date.getDate()), Array.from({ length: 31 }, (_, i) => i + 1));
  assert.equal(monthWeeks(new Date(2026, 2, 1))[5][1].getDate(), 31); // Sunday start requires a sixth row.
});

test('month navigation clamps the day and crosses years in either direction', () => {
  const jan31 = new Date(2024, 0, 31);
  assert.deepEqual(localDateParts(moveMonth(jan31, 1)), [2024, 2, 29]);
  assert.deepEqual(localDateParts(jan31), [2024, 1, 31]);
  assert.deepEqual(localDateParts(moveMonth(new Date(2025, 2, 31), -1)), [2025, 2, 28]);
  assert.deepEqual(localDateParts(moveMonth(new Date(2026, 11, 11), 1)), [2027, 1, 11]);
  assert.deepEqual(localDateParts(moveMonth(new Date(2027, 0, 11), -1)), [2026, 12, 11]);
});

test('agenda uses the local day, including overnight shifts but excluding those ending at midnight', () => {
  const oldZone = process.env.TZ;
  process.env.TZ = 'Asia/Ho_Chi_Minh';
  try {
    const overnight = shift('night', '2026-12-31T16:00:00Z', '2027-01-01T00:00:00Z');
    const atMidnight = shift('new-year', '2026-12-31T17:00:00Z', '2026-12-31T19:00:00Z');
    const tillMidnight = shift('year-end', '2026-12-31T14:00:00Z', '2026-12-31T17:00:00Z');
    const roster = Object.freeze([atMidnight, overnight, tillMidnight]);
    const ids = day => shiftsForDay(roster, day).map(value => value.shiftId);
    assert.deepEqual(ids(new Date(2026, 11, 31, 12)), ['year-end', 'night']);
    assert.deepEqual(ids(new Date(2027, 0, 1, 12)), ['night', 'new-year']);
    assert.deepEqual(ids(new Date(2027, 0, 2)), []);
  } finally {
    if (oldZone === undefined) delete process.env.TZ;
    else process.env.TZ = oldZone;
  }
});

test('check-in opens at the start and expires at the end, while a checked-in shift can still be closed', () => {
  const day = shift('day', '2026-12-11T07:00:00+07:00', '2026-12-11T15:00:00+07:00');
  const start = Date.parse(day.startsAt);
  const end = Date.parse(day.endsAt);
  assert.equal(getShiftState(day, start - 1), 'upcoming');
  assert.equal(getShiftState(day, start), 'ready');
  assert.equal(getShiftState(day, end - 1), 'ready');
  assert.equal(getShiftState(day, end), 'missed');

  const active = { ...day, status: 'ACTIVE', checkedInAt: day.startsAt };
  assert.equal(getShiftState(active, end - 1), 'active');
  assert.equal(getShiftState(active, end), 'overdue');
  assert.equal(getShiftState({ ...active, checkedOutAt: day.endsAt }, end), 'finished');
  assert.equal(getShiftState({ ...day, status: 'COMPLETED' }, start), 'finished');
  assert.equal(getShiftState({ ...active, status: 'CANCELLED' }, start), 'cancelled');
});

test('invalid or empty time intervals cannot add a calendar marker or enable check-in', () => {
  const day = new Date(2026, 11, 11, 9);
  const instant = day.toISOString();
  const invalid = [
    shift('missing-start', '', instant),
    shift('bad-end', instant, 'invalid'),
    shift('zero-length', instant, instant),
    shift('reversed', instant, new Date(day.getTime() - 3600000).toISOString()),
  ];
  assert.deepEqual(shiftsForDay(invalid, day), []);
  for (const row of invalid) assert.equal(getShiftState(row, day.getTime()), 'unavailable');
});

test('check-out becomes enabled only at the shift end, matching the server action window', () => {
  const day = shift('day', '2026-12-11T07:00:00+07:00', '2026-12-11T15:00:00+07:00');
  const active = { ...day, status: 'ACTIVE', checkedInAt: day.startsAt };
  const start = Date.parse(day.startsAt);
  const end = Date.parse(day.endsAt);
  const actionAt = (row, time) => getShiftAction(getShiftState(row, time));

  assert.deepEqual(actionAt(day, start - 1), { type: 'checkIn', enabled: false });
  assert.deepEqual(actionAt(day, start), { type: 'checkIn', enabled: true });
  assert.deepEqual(actionAt(active, end - 1), { type: 'checkOut', enabled: false });
  assert.deepEqual(actionAt(active, end), { type: 'checkOut', enabled: true });
  assert.equal(actionAt(day, end), null);
  assert.equal(actionAt({ ...active, checkedOutAt: day.endsAt }, end), null);
  assert.equal(actionAt({ ...day, status: 'CANCELLED' }, start), null);
  assert.equal(actionAt({ ...day, startsAt: '' }, start), null);
});
