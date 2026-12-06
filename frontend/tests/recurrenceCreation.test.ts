import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PersonalCalendarState } from '../src/types/calendarPersistence.ts';
import type { RecurrenceCreationInput } from '../src/types/recurrenceCreation.ts';
import type { GeneratedOccurrence } from '../src/types/recurrence.ts';
import { emptyPersonalCalendar, calendarSnapshot, decodeCalendar } from '../src/utils/calendarMigration.ts';
import { createRecurringSeries, createRecurringTask, previewRecurringSeries } from '../src/utils/recurrenceCreation.ts';
import { createSession, createTask, editSession, setTaskCompleted } from '../src/utils/manualScheduler.ts';
import { collectConflictActivities, findSchedulingConflicts } from '../src/utils/schedulingConflicts.ts';
import { resolveCalendarWeek } from '../src/utils/resolvedCalendar.ts';
import { commitCalendarChange } from '../src/utils/calendarCommit.ts';
import { CALENDAR_STORAGE_KEY, LEGACY_CALENDAR_STORAGE_KEY } from '../src/utils/backupStorage.ts';
import { loadCalendar } from '../src/utils/calendarStorage.ts';
import { createCalendarBackup, parseCalendarBackup } from '../src/utils/calendarBackup.ts';
import { initialSchedulingPreferences } from '../src/utils/schedulingPreferences.ts';
import { occurrenceIdentity } from '../src/utils/recurrenceIdentity.ts';
import { plannedDurationMinutes } from '../src/utils/calendarDate.ts';

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
function state(): PersonalCalendarState {
  const records = emptyPersonalCalendar(); records.tasks = [createTask(records, 'task', 'Study', 'study'), createTask(records, 'other', 'Other', 'work')]; return records;
}
function input(patch: Partial<RecurrenceCreationInput> = {}): RecurrenceCreationInput {
  return { seriesId: 'series', ruleId: 'rule', taskId: 'task', pattern: 'daily', startDate: '2026-11-30', timeZone: zone, kind: 'timed',
    localStartTime: '10:00', localEndTime: '11:00', endDayOffset: 0, placement: 'flexible', repeated: 'earlier', ...patch };
}
function interval(date: string, start = 10, end = 11) { return { startAt: new Date(`${date}T${String(start).padStart(2, '0')}:00:00`).toISOString(), endAt: new Date(`${date}T${String(end).padStart(2, '0')}:00:00`).toISOString() }; }
function memory() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem(key: string, value: string) { values.set(key, value); }, removeItem(key: string) { values.delete(key); } };
}

test('daily/weekly/selected-weekday creation stores definitions only and renders immediately', () => {
  for (const [pattern, weekdays, count] of [['daily', undefined, 7], ['weekly', undefined, 1], ['weekdays', [1, 3, 5], 3]] as const) {
    const original = state(), before = JSON.stringify(original);
    const next = createRecurringSeries(original, input({ pattern, weekdays: weekdays ? [...weekdays] : undefined }));
    assert.equal(JSON.stringify(original), before); assert.equal(next.sessions.length, 0);
    assert.equal(next.recurrence.series.length, 1); assert.equal(next.recurrence.revisions.length, 1); assert.equal(next.recurrence.overrides.length, 0);
    assert.equal(resolveCalendarWeek(next, '2026-11-30').records.sessions.length, count);
    assert.equal(next.tasks[0].id, 'task'); assert.equal(next.tasks[0].status, 'active');
  }
});

test('recurring task creation is a single immutable task-plus-untimed-series candidate', () => {
  const original = state(), before = JSON.stringify(original);
  const next = createRecurringTask(original, 'new-task', 'Laundry', 'home', { ...input({ kind: 'untimed', pattern: 'weekdays', weekdays: [7], until: '2026-12-06' }), taskId: 'ignored' } as Omit<RecurrenceCreationInput, 'taskId'>);
  assert.equal(JSON.stringify(original), before); assert.equal(next.tasks.length, 3);
  assert.equal(next.tasks[2].completionType, 'recurring'); assert.equal(next.tasks[2].schedulingMode, 'recurring');
  const view = resolveCalendarWeek(next, '2026-11-30'); assert.equal(view.records.sessions.length, 1); assert.equal(view.records.sessions[0].kind, 'untimed');
  assert.equal(view.records.sessions[0].taskId, 'new-task');
});

test('optional end dates are inclusive and previews check exactly eight source weeks', () => {
  assert.equal(previewRecurringSeries(state(), input()).occurrenceCount, 56);
  const preview = previewRecurringSeries(state(), input({ until: '2026-12-02' }));
  assert.equal(preview.occurrenceCount, 3); assert.equal(preview.fromDate, '2026-11-30'); assert.equal(preview.throughDate, '2027-01-24');
  assert.throws(() => createRecurringSeries(state(), input({ until: '2026-11-29' })));
  assert.throws(() => createRecurringSeries(state(), input({ pattern: 'weekdays', weekdays: [] })));
  assert.throws(() => createRecurringSeries(state(), input({ pattern: 'weekdays', weekdays: [2], until: '2026-11-30' })), /No dates match/);
});

test('standalone conflicts block series creation unless explicitly kept, without moving fixed records', () => {
  const source = state(); source.sessions = [createSession(source, 'fixed', { taskId: 'other', date: '2026-12-01', kind: 'timed', placement: 'fixed', ...interval('2026-12-01') })];
  const before = JSON.stringify(source);
  assert.equal(previewRecurringSeries(source, input()).conflicts.length, 1);
  assert.throws(() => createRecurringSeries(source, input()), /Overlaps Other/);
  assert.equal(JSON.stringify(source), before);
  const next = createRecurringSeries(source, input({ keepOverlap: true })); assert.deepEqual(next.sessions, source.sessions);
});

test('existing generated recurrence blocks both manual creation/edits and a new series', () => {
  const source = createRecurringSeries(state(), input());
  const manual = { taskId: 'other', date: '2026-12-01', kind: 'timed' as const, placement: 'flexible' as const, ...interval('2026-12-01') };
  assert.throws(() => createSession(source, 'manual', manual), /Overlaps Study/);
  assert.equal(createSession(source, 'manual', { ...manual, keepOverlap: true }).id, 'manual');
  const saved = createSession(source, 'manual', { ...manual, ...interval('2026-12-01', 12, 13) });
  assert.throws(() => editSession({ ...source, sessions: [saved] }, 'manual', manual), /Overlaps Study/);
  assert.throws(() => createRecurringSeries(source, input({ seriesId: 'second', ruleId: 'second-rule', taskId: 'other' })), /Overlaps Study/);
});

test('moved overrides conflict only at their destination; deleted and skipped activities do not block', () => {
  const source = createRecurringSeries(state(), input({ kind: 'untimed' }));
  const identity = occurrenceIdentity('series', '2026-12-01');
  const moved: GeneratedOccurrence = { ...identity, taskId: 'task', recurrenceRuleId: 'rule', title: 'Moved focus', kind: 'timed', ...interval('2027-01-05'), placement: 'fixed', status: 'planned', finalized: false };
  source.recurrence = { ...source.recurrence, overrides: [{ ...identity, kind: 'replacement', session: moved }, { ...occurrenceIdentity('series', '2026-12-02'), kind: 'deleted' }] };
  assert.equal(findSchedulingConflicts(source, [{ id: 'new', ...interval('2027-01-05') }]).length, 1);
  assert.equal(findSchedulingConflicts(source, [{ id: 'new', ...interval('2026-12-01') }]).length, 0);
  source.recurrence = { ...source.recurrence, overrides: [{ ...identity, kind: 'replacement', session: { ...moved, status: 'skipped' } }] };
  source.sessions = [{ ...moved, id: 'manual-skip', kind: 'timed', status: 'skipped' }];
  assert.equal(findSchedulingConflicts(source, [{ id: 'new', ...interval('2027-01-05') }]).length, 0);
});

test('eight-week limit excludes later conflicts but manual interval checks still find them', () => {
  const source = state(); source.sessions = [createSession(source, 'later', { taskId: 'other', date: '2027-01-25', kind: 'timed', placement: 'fixed', ...interval('2027-01-25') })];
  assert.equal(previewRecurringSeries(source, input()).conflicts.length, 0);
  const next = createRecurringSeries(source, input());
  assert.throws(() => createSession(next, 'new', { taskId: 'other', date: '2027-01-26', kind: 'timed', placement: 'fixed', ...interval('2027-01-26') }), /Overlaps Study/);
});

test('half-open boundaries and untimed activities do not generate false conflicts', () => {
  const source = createRecurringSeries(state(), input());
  assert.equal(findSchedulingConflicts(source, [{ id: 'after', ...interval('2026-12-01', 11, 12) }]).length, 0);
  assert.equal(findSchedulingConflicts(source, [{ id: 'before', ...interval('2026-12-01', 9, 10) }]).length, 0);
  assert.equal(createSession(source, 'day', { taskId: 'other', date: '2026-12-01', kind: 'untimed', placement: 'flexible' }).kind, 'untimed');
});

test('overnight conflicts and source-zone DST instants remain correct', () => {
  const source = createRecurringSeries(state(), input({ pattern: 'weekly', startDate: '2026-03-07', timeZone: 'America/Toronto', localStartTime: '23:00', localEndTime: '04:00', endDayOffset: 1 }));
  const activities = collectConflictActivities(source, '2026-03-08T07:00:00Z', '2026-03-08T07:30:00Z');
  const session = activities.find(item => item.id === occurrenceIdentity('series', '2026-03-07').id)!;
  assert.ok(session); assert.equal(plannedDurationMinutes(session.startAt, session.endAt), 240);
  assert.equal(findSchedulingConflicts(source, [{ id: 'overlap', startAt: '2026-03-08T07:00:00Z', endAt: '2026-03-08T07:30:00Z' }]).length, 1);
  const gap = previewRecurringSeries(state(), input({ startDate: '2026-03-08', until: '2026-03-09', timeZone: 'America/Toronto', localStartTime: '02:30', localEndTime: '03:30' }));
  assert.equal(gap.issues.length, 1); assert.equal(gap.occurrenceCount, 1);
  const fold = createRecurringSeries(state(), input({ startDate: '2026-11-01', until: '2026-11-01', timeZone: 'America/Toronto', localStartTime: '01:15', localEndTime: '01:45', repeated: 'later' }));
  assert.equal(findSchedulingConflicts(fold, [{ id: 'fold', startAt: '2026-11-01T06:20:00Z', endAt: '2026-11-01T06:30:00Z' }]).length, 1);
  assert.equal(findSchedulingConflicts(fold, [{ id: 'early', startAt: '2026-11-01T05:20:00Z', endAt: '2026-11-01T05:30:00Z' }]).length, 0);
});

test('explicit conversion removes one standalone row and retains first-occurrence history exactly once', () => {
  const source = state(); const manualInput = { taskId: 'task', date: '2026-11-30', kind: 'timed' as const, placement: 'fixed' as const, ...interval('2026-11-30') };
  const original = { ...createSession(source, 'original', manualInput), status: 'completed' as const, actualTrackedMinutes: 42, notes: 'Keep this', finalized: true };
  const sibling = { ...createSession(source, 'sibling', { ...manualInput, date: '2026-11-29', ...interval('2026-11-29') }), compatibleSessionIds: ['original'] };
  source.sessions = [original, sibling];
  const conversion = input({ placement: 'fixed', convertSessionId: 'original', conversionConfirmed: true, firstSession: manualInput });
  assert.throws(() => createRecurringSeries(source, { ...conversion, conversionConfirmed: false }), /Confirm conversion/);
  const next = createRecurringSeries(source, conversion);
  assert.equal(source.sessions.length, 2); assert.equal(next.sessions.length, 1);
  assert.equal(next.recurrence.overrides.length, 1); const saved = next.recurrence.overrides[0]; assert.ok(saved.kind === 'replacement');
  assert.equal(saved.session.actualTrackedMinutes, 42); assert.equal(saved.session.status, 'completed'); assert.equal(saved.session.notes, 'Keep this'); assert.equal(saved.session.finalized, true);
  assert.deepEqual(next.sessions[0].compatibleSessionIds, [saved.id]);
  const occurrences = resolveCalendarWeek(next, '2026-11-30').records.sessions;
  assert.equal(occurrences.filter(item => item.id === saved.id).length, 1); assert.equal(occurrences.length, 7);
});

test('conversion errors and duplicate request IDs never mutate existing data', () => {
  const source = state(), before = JSON.stringify(source);
  assert.throws(() => createRecurringSeries(source, { ...input(), kind: 'invalid' } as unknown as RecurrenceCreationInput), /timed or untimed/);
  assert.throws(() => createRecurringSeries(source, input({ convertSessionId: 'missing', conversionConfirmed: true })));
  assert.equal(JSON.stringify(source), before);
  const next = createRecurringSeries(source, input({ kind: 'untimed' })), snapshot = JSON.stringify(next);
  assert.throws(() => createRecurringSeries(next, input({ kind: 'untimed' })), /already been created/);
  assert.equal(JSON.stringify(next), snapshot);
});

test('the last preview source date includes its complete overnight tail', () => {
  const source = state();
  source.sessions = [createSession(source, 'tail', { taskId: 'other', date: '2027-01-25', kind: 'timed', placement: 'fixed', ...interval('2027-01-25', 1, 2) })];
  const preview = previewRecurringSeries(source, input({ localStartTime: '23:00', localEndTime: '03:00', endDayOffset: 1 }));
  assert.equal(preview.throughDate, '2027-01-24');
  assert.equal(preview.conflicts.length, 1);
  assert.equal(preview.conflicts[0].candidateId, occurrenceIdentity('series', '2027-01-24').id);
});

test('one atomic save persists definitions, refreshes and backup round-trips without generated rows', () => {
  const source = state(), next = createRecurringSeries(source, input()), storage = memory();
  storage.values.set(LEGACY_CALENDAR_STORAGE_KEY, 'legacy sentinel');
  const committed = commitCalendarChange(storage, next, true);
  assert.deepEqual(loadCalendar(storage).records, committed); assert.equal(committed.sessions.length, 0);
  assert.equal(storage.values.get(LEGACY_CALENDAR_STORAGE_KEY), 'legacy sentinel');
  const backup = createCalendarBackup(committed, initialSchedulingPreferences, zone);
  assert.deepEqual(parseCalendarBackup(JSON.stringify(backup)).records, committed);
  assert.deepEqual(decodeCalendar(JSON.stringify(calendarSnapshot(committed))), committed);
  assert.equal(resolveCalendarWeek(setTaskCompleted(committed, 'task', true) as PersonalCalendarState, '2026-11-30').records.sessions.length, 7);
});

test('failed storage or validation cannot publish partial tasks/series or overwrite saved state', () => {
  const original = state(), storage = memory(); storage.values.set(CALENDAR_STORAGE_KEY, JSON.stringify(calendarSnapshot(original)));
  const before = new Map(storage.values), originalJson = JSON.stringify(original);
  const next = createRecurringTask(original, 'new', 'Laundry', 'home', input({ kind: 'untimed' }));
  let visible = original;
  assert.throws(() => { visible = commitCalendarChange({ ...storage, setItem() { throw Error('quota'); } }, next, true); }, /No changes/);
  assert.strictEqual(visible, original); assert.equal(JSON.stringify(original), originalJson); assert.deepEqual(storage.values, before);
  assert.throws(() => commitCalendarChange(storage, next, false), /protected/); assert.deepEqual(storage.values, before);
  assert.throws(() => commitCalendarChange(storage, { ...next, recurrence: { ...next.recurrence, revisions: [] } }, true)); assert.deepEqual(storage.values, before);
});
