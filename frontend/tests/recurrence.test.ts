import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GeneratedOccurrence, OccurrenceOverride, RecurringSeries, RecurrenceRevision, SupportedRecurrenceRule } from '../src/types/recurrence.ts';
import { expandRecurrence, MAX_RECURRENCE_RANGE_DAYS } from '../src/utils/recurrence.ts';
import { occurrenceIdentity } from '../src/utils/recurrenceIdentity.ts';
import { getSessionPosition, plannedDurationMinutes } from '../src/utils/calendarDate.ts';
import { emptyCalendar } from '../src/data/calendarDefaults.ts';
import { createTask, setTaskCompleted } from '../src/utils/manualScheduler.ts';

const series: RecurringSeries = { id: 'series-1', taskId: 'task-1' };
function revision(patch: Partial<SupportedRecurrenceRule> = {}): RecurrenceRevision {
  return { seriesId: series.id, effectiveFrom: '2026-01-01', template: { title: 'Study', categoryId: 'study' },
    rule: { id: 'rule-1', frequency: 'daily', interval: 1, startDate: '2026-01-01', timeZone: 'America/Toronto', placement: 'flexible', kind: 'untimed', ...patch } as SupportedRecurrenceRule };
}
const week = { startDate: '2026-11-23', endDateExclusive: '2026-11-30' };
function timed(patch: Partial<SupportedRecurrenceRule> = {}): RecurrenceRevision {
  const source = revision();
  source.rule = { ...source.rule, kind: 'timed', localStartTime: '10:00', localEndTime: '11:00', endDayOffset: 0, dst: { nonexistent: 'omit', repeated: 'earlier' }, ...patch } as SupportedRecurrenceRule;
  return source;
}
const originalDates = (items: GeneratedOccurrence[]) => items.map(item => item.originalOccurrenceDate);

test('daily expansion is bounded, deterministic, immutable, and never copies task/session completion', () => {
  const source = revision();
  const before = JSON.stringify({ series, source, week });
  const result = expandRecurrence(series, source, week);
  assert.equal(result.occurrences.length, 7); assert.deepEqual(result.issues, []);
  assert.deepEqual(result, expandRecurrence(series, source, week));
  assert.equal(JSON.stringify({ series, source, week }), before);
  for (const item of result.occurrences) {
    assert.equal(item.kind, 'untimed'); assert.equal(item.taskId, 'task-1');
    assert.equal(item.status, 'planned'); assert.equal(item.finalized, false);
    assert.equal('actualTrackedMinutes' in item, false);
  }
});

test('templates cannot inject outcomes or unrelated data into generated sessions', () => {
  const source = revision();
  Object.assign(source.template, { status: 'completed', finalized: true, actualTrackedMinutes: 42, objectiveProgress: { completed: 5 } });
  const result = expandRecurrence(series, source, week);
  for (const item of result.occurrences) {
    assert.equal(item.status, 'planned'); assert.equal(item.finalized, false);
    assert.equal('actualTrackedMinutes' in item, false); assert.equal('objectiveProgress' in item, false);
  }
});

test('weekly selected weekdays and a single weekly day use Monday-start cadence', () => {
  const multi = expandRecurrence(series, revision({ frequency: 'weekly', weekdays: [1, 3, 5] }), week);
  assert.deepEqual(originalDates(multi.occurrences), ['2026-11-23', '2026-11-25', '2026-11-27']);
  const single = expandRecurrence(series, revision({ frequency: 'weekly', weekdays: [7] }), week);
  assert.deepEqual(originalDates(single.occurrences), ['2026-11-29']);
});

test('daily/weekly intervals retain the original anchor even after a revision boundary', () => {
  const source = revision({ startDate: '2026-11-25', interval: 2 }); source.effectiveFrom = '2026-11-25';
  assert.deepEqual(originalDates(expandRecurrence(series, source, { startDate: '2026-11-23', endDateExclusive: '2026-12-01' }).occurrences), ['2026-11-25', '2026-11-27', '2026-11-29']);
  const weekly = revision({ frequency: 'weekly', weekdays: [1, 3], startDate: '2026-11-25', interval: 2 }); weekly.effectiveFrom = '2026-11-25';
  assert.deepEqual(originalDates(expandRecurrence(series, weekly, { startDate: '2026-11-23', endDateExclusive: '2026-12-14' }).occurrences), ['2026-11-25', '2026-12-07', '2026-12-09']);
  weekly.effectiveFrom = '2026-12-01';
  assert.deepEqual(originalDates(expandRecurrence(series, weekly, { startDate: '2026-12-01', endDateExclusive: '2026-12-14' }).occurrences), ['2026-12-07', '2026-12-09']);
});

test('inclusive rule end, exclusions, and exclusive revision/range ends stay distinct', () => {
  const source = revision({ end: { kind: 'until', date: '2026-11-27' }, excludedDates: ['2026-11-25'] });
  source.effectiveFrom = '2026-11-24'; source.effectiveUntil = '2026-11-28';
  assert.deepEqual(originalDates(expandRecurrence(series, source, week).occurrences), ['2026-11-24', '2026-11-26', '2026-11-27']);
  source.effectiveUntil = '2026-11-27';
  assert.deepEqual(originalDates(expandRecurrence(series, source, week).occurrences), ['2026-11-24', '2026-11-26']);
});

test('month/year/leap boundaries and adjacent week requests produce no duplicates', () => {
  for (const [startDate, endDateExclusive, expected] of [
    ['2026-12-30', '2027-01-03', ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']],
    ['2028-02-28', '2028-03-02', ['2028-02-28', '2028-02-29', '2028-03-01']],
  ] as const) assert.deepEqual(originalDates(expandRecurrence(series, revision(), { startDate, endDateExclusive }).occurrences), expected);
  const a = expandRecurrence(series, revision(), week).occurrences;
  const b = expandRecurrence(series, revision(), { startDate: week.endDateExclusive, endDateExclusive: '2026-12-07' }).occurrences;
  assert.equal(new Set([...a, ...b].map(item => item.id)).size, 14);
});

test('identity is collision-safe and independent of revision, timing, destination date, and status', () => {
  const identity = occurrenceIdentity('series:a', '2026-11-25');
  assert.notEqual(identity.id, occurrenceIdentity('series', '2026-11-25').id);
  const first = expandRecurrence({ ...series, id: 'series:a' }, { ...revision(), seriesId: 'series:a' }, week).occurrences[2];
  const moved: GeneratedOccurrence = { ...first, kind: 'untimed', date: '2026-12-03', status: 'completed', actualTrackedMinutes: 42 };
  const override: OccurrenceOverride = { ...identity, kind: 'replacement', session: moved };
  assert.equal(override.id, first.id); assert.equal(moved.originalOccurrenceDate, '2026-11-25');
  const changed = timed({ id: 'new-rule', localStartTime: '13:00', localEndTime: '14:00' });
  assert.equal(expandRecurrence(series, changed, week).occurrences[2].id, occurrenceIdentity(series.id, '2026-11-25').id);
  for (const id of ['', ' series', 'x'.repeat(129)]) assert.throws(() => occurrenceIdentity(id, '2026-11-25'));
  assert.throws(() => occurrenceIdentity('series', '2026-02-30'));
});

test('timed recurrence preserves local wall-clock endpoints across DST without fixed UTC-day arithmetic', () => {
  const result = expandRecurrence(series, timed(), { startDate: '2026-03-07', endDateExclusive: '2026-03-10' });
  const instants = result.occurrences.map(item => { assert.ok(item.kind === 'timed'); return item.startAt; });
  assert.deepEqual(instants, ['2026-03-07T15:00:00.000Z', '2026-03-08T14:00:00.000Z', '2026-03-09T14:00:00.000Z']);
  for (const item of result.occurrences) { assert.ok(item.kind === 'timed'); assert.equal(plannedDurationMinutes(item.startAt, item.endAt), 60); }
});

test('missing start/end times omit the activity with actionable, stable-identity diagnostics', () => {
  for (const [localStartTime, localEndTime, endpoint] of [['02:30', '03:30', 'start'], ['01:30', '02:30', 'end']]) {
    const result = expandRecurrence(series, timed({ localStartTime, localEndTime }), { startDate: '2026-03-08', endDateExclusive: '2026-03-09' });
    assert.equal(result.occurrences.length, 0); assert.equal(result.issues.length, 1);
    assert.equal(result.issues[0].endpoint, endpoint); assert.equal(result.issues[0].code, 'nonexistent-local-time');
    assert.equal(result.issues[0].id, occurrenceIdentity(series.id, '2026-03-08').id);
    assert.match(result.issues[0].message, /Reschedule/);
  }
});

test('untimed recurrence keeps civil dates even when the source and device zones differ', () => {
  const result = expandRecurrence(series, revision({ timeZone: 'Pacific/Kiritimati' }), week);
  for (const item of result.occurrences) { assert.ok(item.kind === 'untimed'); assert.equal(item.date, item.originalOccurrenceDate); }
});

test('a skipped source-zone date reports both missing endpoints instead of shifting the occurrence', () => {
  const source = timed({ timeZone: 'Pacific/Apia', startDate: '2011-01-01' }); source.effectiveFrom = '2011-01-01';
  const result = expandRecurrence(series, source, { startDate: '2011-12-30', endDateExclusive: '2011-12-31' });
  assert.equal(result.occurrences.length, 0); assert.equal(result.issues.length, 2);
  assert.ok(result.issues.every(issue => issue.originalOccurrenceDate === '2011-12-30'));
});

test('fold policies preserve occurrence identity while resolving different instants', () => {
  const range = { startDate: '2026-11-01', endDateExclusive: '2026-11-02' };
  const early = expandRecurrence(series, timed({ localStartTime: '01:15', localEndTime: '01:45' }), range).occurrences[0];
  const late = expandRecurrence(series, timed({ localStartTime: '01:15', localEndTime: '01:45', dst: { nonexistent: 'omit', repeated: 'later' } }), range).occurrences[0];
  assert.ok(early.kind === 'timed' && late.kind === 'timed');
  assert.equal(early.id, late.id); assert.equal(Date.parse(late.startAt) - Date.parse(early.startAt), 3_600_000);
});

test('overnight endpoints retain wall clocks and produce DST-aware elapsed positioning', () => {
  const result = expandRecurrence(series, timed({ localStartTime: '23:00', localEndTime: '04:00', endDayOffset: 1 }), { startDate: '2026-03-07', endDateExclusive: '2026-03-08' });
  const item = result.occurrences[0]; assert.ok(item.kind === 'timed');
  assert.equal(item.startAt, '2026-03-08T04:00:00.000Z'); assert.equal(item.endAt, '2026-03-08T08:00:00.000Z');
  assert.equal(plannedDurationMinutes(item.startAt, item.endAt), 240);
  // Existing elapsed-time utility still accepts the generated session unchanged.
  const position = getSessionPosition(item, '2026-03-08'); assert.ok(position && position.height > 0);
});

test('completed task status cannot pause/end a series or change generated outcomes', () => {
  const records = emptyCalendar(); records.tasks = [createTask(records, series.taskId, 'Study', 'study')];
  const completed = setTaskCompleted(records, series.taskId, true);
  assert.equal(completed.tasks[0].status, 'completed');
  const result = expandRecurrence({ id: series.id, taskId: completed.tasks[0].id }, revision(), week);
  assert.equal(result.occurrences.length, 7); assert.ok(result.occurrences.every(item => item.status === 'planned'));
});

test('a decades-old open-ended series expands only the requested range; oversized/reversed ranges fail', () => {
  const source = revision({ startDate: '1970-01-01' }); source.effectiveFrom = '1970-01-01';
  assert.equal(expandRecurrence(series, source, week).occurrences.length, 7);
  assert.equal(expandRecurrence(series, source, { startDate: '2028-01-01', endDateExclusive: '2029-01-01' }).occurrences.length, MAX_RECURRENCE_RANGE_DAYS);
  assert.throws(() => expandRecurrence(series, source, { startDate: '2026-01-01', endDateExclusive: '2028-01-01' }));
  assert.throws(() => expandRecurrence(series, source, { startDate: '2026-12-01', endDateExclusive: '2026-11-01' }));
  assert.deepEqual(expandRecurrence(series, source, { startDate: week.startDate, endDateExclusive: week.startDate }), { occurrences: [], issues: [] });
});

test('unsupported patterns, malformed revisions, and multi-day spans are rejected before expansion', () => {
  for (const patch of [
    { frequency: 'monthly' }, { interval: 0 }, { interval: 1.5 }, { end: { kind: 'count', count: 3 } },
    { frequency: 'weekly', weekdays: [] }, { frequency: 'weekly', weekdays: [1, 1] }, { frequency: 'weekly', weekdays: [0] },
    { frequency: 'daily', weekdays: [1] }, { end: { kind: 'until', date: '2025-12-31' } },
  ]) assert.throws(() => expandRecurrence(series, revision(patch as Partial<SupportedRecurrenceRule>), week));
  for (const patch of [{ endDayOffset: 2 }, { localStartTime: '11:00', localEndTime: '10:00' }, { localStartTime: '10:00', localEndTime: '11:00', endDayOffset: 1 }, { dst: { nonexistent: 'shift', repeated: 'earlier' } }]) {
    assert.throws(() => expandRecurrence(series, timed(patch as Partial<SupportedRecurrenceRule>), week));
  }
  assert.throws(() => expandRecurrence(series, { ...revision(), seriesId: 'wrong' }, week));
  assert.throws(() => expandRecurrence(series, { ...revision(), effectiveUntil: '2025-12-31' }, week));
});
