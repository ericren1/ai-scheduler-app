import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PersonalCalendarState } from '../src/types/calendarPersistence.ts';
import type { GeneratedOccurrence, RecurrenceRevision, SupportedRecurrenceRule } from '../src/types/recurrence.ts';
import { emptyPersonalCalendar } from '../src/utils/calendarMigration.ts';
import { createTask, createSession } from '../src/utils/manualScheduler.ts';
import { resolveCalendarWeek, canMutateStandaloneSession, isReadOnlyOccurrence } from '../src/utils/resolvedCalendar.ts';
import { activitiesForDate, categoryColor, getTimedActivities, layoutDay, unscheduledTasks } from '../src/utils/calendarView.ts';
import { addCalendarDays, getSessionPosition, plannedDurationMinutes, toLocalDate } from '../src/utils/calendarDate.ts';
import { expandRecurrence } from '../src/utils/recurrence.ts';
import { occurrenceIdentity } from '../src/utils/recurrenceIdentity.ts';
import { dateInTimeZone } from '../src/utils/zonedDateTime.ts';

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
function state(): PersonalCalendarState {
  const value = emptyPersonalCalendar();
  value.tasks = [createTask(value, 'task', 'Study', 'study'), createTask(value, 'manual-task', 'Manual', 'work')];
  return value;
}
function addSeries(value: PersonalCalendarState, id: string, patch: Partial<SupportedRecurrenceRule> = {}): RecurrenceRevision {
  const rule = { id: `${id}-rule`, frequency: 'daily', interval: 1, startDate: '2026-01-01', timeZone: zone, kind: 'untimed', placement: 'flexible', ...patch } as SupportedRecurrenceRule;
  const revision: RecurrenceRevision = { seriesId: id, rule, effectiveFrom: '2026-01-01', template: { title: id, categoryId: 'study' } };
  value.recurrence = { ...value.recurrence, series: [...value.recurrence.series, { id, taskId: 'task' }], revisions: [...value.recurrence.revisions, revision] };
  return revision;
}
const timed = { kind: 'timed', localStartTime: '10:00', localEndTime: '11:00', endDayOffset: 0, dst: { nonexistent: 'omit', repeated: 'earlier' } } as const;
function occurrence(value: PersonalCalendarState, date: string): GeneratedOccurrence {
  return expandRecurrence(value.recurrence.series[0], value.recurrence.revisions[0], { startDate: date, endDateExclusive: addCalendarDays(date, 1) }).occurrences[0];
}

test('daily timed records reach existing selectors with correct days, positions and category colors', () => {
  const source = state(); addSeries(source, 'daily', timed);
  const { records, issues } = resolveCalendarWeek(source, '2026-11-23');
  assert.equal(records.sessions.length, 7); assert.deepEqual(issues, []);
  for (const session of records.sessions) {
    assert.ok(session.kind === 'timed'); assert.equal(session.viewOrigin, 'generated');
    assert.equal(toLocalDate(new Date(session.startAt)), session.originalOccurrenceDate);
    assert.equal(new Date(session.startAt).getHours(), 10);
    assert.equal(plannedDurationMinutes(session.startAt, session.endAt), 60);
    assert.equal(categoryColor(session, records), source.categories.find(category => category.id === 'study')!.color);
  }
  const monday = layoutDay(getTimedActivities(records), '2026-11-23', 6, 23, 60);
  assert.equal(monday.items.length, 1); assert.equal(monday.items[0].top, 240); assert.equal(monday.items[0].height, 60);
});

test('weekly single-day and selected-weekday patterns render through the same expansion path', () => {
  const source = state(); addSeries(source, 'mwf', { ...timed, frequency: 'weekly', weekdays: [1, 3, 5] });
  addSeries(source, 'tuesday', { ...timed, frequency: 'weekly', weekdays: [2] });
  const { sessions } = resolveCalendarWeek(source, '2026-11-23').records;
  assert.deepEqual(sessions.filter(item => item.title === 'mwf').map(item => item.originalOccurrenceDate), ['2026-11-23', '2026-11-25', '2026-11-27']);
  assert.deepEqual(sessions.filter(item => item.title === 'tuesday').map(item => item.originalOccurrenceDate), ['2026-11-24']);
});

test('untimed records keep civil assignments across source/display timezone differences', () => {
  const source = state(); addSeries(source, 'untimed', { frequency: 'weekly', weekdays: [1, 7], timeZone: 'Pacific/Kiritimati' });
  const view = resolveCalendarWeek(source, '2026-11-23');
  assert.equal(activitiesForDate(view.records, '2026-11-23').untimed.length, 1);
  assert.equal(activitiesForDate(view.records, '2026-11-29').untimed.length, 1);
  assert.equal(getTimedActivities(view.records).length, 0);
});

test('source-date bounds include positive/negative offset occurrences in their actual display week', () => {
  const ahead = state(); addSeries(ahead, 'ahead', { ...timed, timeZone: 'Pacific/Kiritimati', frequency: 'weekly', weekdays: [1], localStartTime: '00:30', localEndTime: '01:30' });
  const id = occurrenceIdentity('ahead', '2026-11-23').id;
  assert.ok(resolveCalendarWeek(ahead, '2026-11-16').records.sessions.some(item => item.id === id));
  assert.ok(!resolveCalendarWeek(ahead, '2026-11-23').records.sessions.some(item => item.id === id));
  const behind = state(); addSeries(behind, 'behind', { ...timed, timeZone: 'Pacific/Honolulu', frequency: 'weekly', weekdays: [7], localStartTime: '23:00', localEndTime: '23:59' });
  assert.ok(resolveCalendarWeek(behind, '2026-11-23').records.sessions.some(item => item.id === occurrenceIdentity('behind', '2026-11-22').id));
});

test('overnight sessions cross both week edges without duplicate identities or lost segments', () => {
  const source = state(); addSeries(source, 'night', { ...timed, frequency: 'weekly', weekdays: [7], localStartTime: '23:00', localEndTime: '01:00', endDayOffset: 1 });
  const view = resolveCalendarWeek(source, '2026-11-23');
  assert.deepEqual(view.records.sessions.map(item => item.originalOccurrenceDate), ['2026-11-22', '2026-11-29']);
  const sunday = view.records.sessions[1]; assert.ok(sunday.kind === 'timed');
  assert.equal(getSessionPosition(sunday, '2026-11-29')!.height, 60);
  assert.equal(getSessionPosition(sunday, '2026-11-30')!.height, 60);
  assert.ok(resolveCalendarWeek(source, '2026-11-30').records.sessions.some(item => item.id === sunday.id));
  assert.equal(new Set(view.records.sessions.map(item => item.id)).size, 2);
});

test('untimed moves outside the original week suppress the source and appear at the destination', () => {
  const source = state(); addSeries(source, 'daily', { end: { kind: 'until', date: '2026-11-27' } });
  const original = occurrence(source, '2026-11-25'); assert.ok(original.kind === 'untimed');
  const moved = { ...original, date: '2026-12-04', title: 'Moved assignment' };
  source.recurrence = { ...source.recurrence, overrides: [{ ...occurrenceIdentity('daily', '2026-11-25'), kind: 'replacement', session: moved }] };
  assert.ok(!resolveCalendarWeek(source, '2026-11-23').records.sessions.some(item => item.id === original.id));
  const destination = resolveCalendarWeek(source, '2026-11-30').records;
  assert.equal(destination.sessions.length, 1); assert.equal(destination.sessions[0].id, original.id);
  assert.equal(destination.sessions[0].viewOrigin, 'override');
  assert.equal(activitiesForDate(destination, '2026-12-04').untimed[0].title, 'Moved assignment');
});

test('timed moved/protected snapshots remain visible after their source revision is closed', () => {
  const source = state(); const revision = addSeries(source, 'weekly', { ...timed, frequency: 'weekly', weekdays: [4] });
  const original = occurrence(source, '2026-12-31'); assert.ok(original.kind === 'timed');
  revision.effectiveUntil = '2026-12-01';
  const moved = { ...original, startAt: new Date(2027, 0, 4, 13, 7).toISOString(), endAt: new Date(2027, 0, 4, 14, 37).toISOString(), status: 'completed' as const,
    actualTrackedMinutes: 42, notes: 'Keep history', finalized: true, categoryId: 'work' };
  source.recurrence = { ...source.recurrence, overrides: [{ ...occurrenceIdentity('weekly', '2026-12-31'), kind: 'replacement', session: moved }] };
  const view = resolveCalendarWeek(source, '2027-01-04');
  assert.equal(view.records.sessions.length, 1); const item = view.records.sessions[0];
  assert.equal(item.id, original.id); assert.equal(item.originalOccurrenceDate, '2026-12-31');
  assert.equal(item.status, 'completed'); assert.equal(item.actualTrackedMinutes, 42); assert.equal(item.notes, 'Keep history');
  assert.equal(item.categoryId, 'work'); assert.equal(item.finalized, true);
});

test('skipped/deleted exceptions leave ordinary slots empty while completion and missed history remain', () => {
  const source = state(); addSeries(source, 'daily');
  const skipped = { ...occurrence(source, '2026-11-24'), status: 'skipped' as const };
  const completed = { ...occurrence(source, '2026-11-26'), status: 'completed' as const, actualTrackedMinutes: 0 };
  const missed = { ...occurrence(source, '2026-11-27'), status: 'missed' as const };
  source.recurrence = { ...source.recurrence, overrides: [
    { ...occurrenceIdentity('daily', '2026-11-24'), kind: 'replacement', session: skipped },
    { ...occurrenceIdentity('daily', '2026-11-25'), kind: 'deleted' },
    { ...occurrenceIdentity('daily', '2026-11-26'), kind: 'replacement', session: completed },
    { ...occurrenceIdentity('daily', '2026-11-27'), kind: 'replacement', session: missed },
  ] };
  const view = resolveCalendarWeek(source, '2026-11-23');
  assert.equal(view.records.sessions.length, 5); assert.equal(view.skippedOccurrences.length, 1);
  assert.equal(view.skippedOccurrences[0].status, 'skipped');
  assert.equal(activitiesForDate(view.records, '2026-11-24').untimed.length, 0);
  assert.equal(activitiesForDate(view.records, '2026-11-25').untimed.length, 0);
  assert.equal(view.records.sessions.find(item => item.id === completed.id)!.actualTrackedMinutes, 0);
  assert.equal(view.records.sessions.find(item => item.id === missed.id)!.status, 'missed');
  assert.equal(new Set(view.records.sessions.map(item => item.id)).size, 5);
});

test('standalone sessions, skipped manual history, events and overlap lane positioning stay functional', () => {
  const source = state(); addSeries(source, 'daily', timed);
  source.sessions = [createSession(source, 'manual', { taskId: 'manual-task', date: '2026-11-23', kind: 'timed', placement: 'fixed',
    startAt: new Date(2026, 10, 23, 10, 30).toISOString(), endAt: new Date(2026, 10, 23, 11, 30).toISOString(), keepOverlap: true }),
  { ...createSession(source, 'skipped-manual', { taskId: 'manual-task', date: '2026-11-24', kind: 'untimed', placement: 'flexible' }), status: 'skipped' }];
  source.events = [{ id: 'all-day', title: 'Day off', kind: 'all-day', startDate: '2026-11-23', endDateExclusive: '2026-11-24', commitment: 'fixed' }];
  const view = resolveCalendarWeek(source, '2026-11-23');
  const manual = view.records.sessions.find(item => item.id === 'manual')!;
  assert.equal(manual.viewOrigin, 'standalone'); assert.equal(canMutateStandaloneSession(manual, source.sessions), true);
  assert.equal(view.records.sessions.find(item => item.id === 'skipped-manual')!.status, 'skipped');
  assert.equal(view.skippedOccurrences.length, 0);
  assert.equal(activitiesForDate(view.records, '2026-11-23').allDay.length, 1);
  const monday = layoutDay(getTimedActivities(view.records), '2026-11-23', 6, 23, 60);
  assert.equal(monday.items.length, 2); assert.ok(monday.items.every(item => item.laneCount === 2));
  assert.equal(monday.items.find(item => item.activity.id === 'manual')!.top, 270);
});

test('origin guards deny all generated/override mutations even when given colliding physical IDs', () => {
  const source = state(); addSeries(source, 'daily');
  const generated = resolveCalendarWeek(source, '2026-11-23').records.sessions[0];
  const fakeStored = [{ ...generated }];
  assert.equal(isReadOnlyOccurrence(generated), true);
  assert.equal(canMutateStandaloneSession(generated, fakeStored), false);
  assert.equal(canMutateStandaloneSession({ ...generated, viewOrigin: 'override' }, fakeStored), false);
  assert.equal(canMutateStandaloneSession({ ...generated, viewOrigin: 'standalone' }, fakeStored), false); // Identity metadata is also protected.
});

test('colliding identities retain stored sessions, show a diagnostic and never create duplicate rows', () => {
  const source = state(); addSeries(source, 'daily');
  const id = occurrenceIdentity('daily', '2026-11-23').id;
  source.sessions = [{ id, taskId: 'manual-task', kind: 'untimed', date: '2026-11-23', title: 'Stored record', status: 'planned', finalized: false, placement: 'flexible' }];
  const view = resolveCalendarWeek(source, '2026-11-23');
  assert.equal(view.records.sessions.find(item => item.id === id)!.title, 'Stored record');
  assert.equal(view.records.sessions.find(item => item.id === id)!.viewOrigin, 'standalone');
  assert.ok(view.issues.some(issue => issue.code === 'identity-collision'));
  assert.equal(new Set(view.records.sessions.map(item => item.id)).size, view.records.sessions.length);
});

test('non-overlapping revision windows resolve together without duplicate identities', () => {
  const source = state(); const first = addSeries(source, 'daily'); first.effectiveUntil = '2026-11-26';
  source.recurrence = { ...source.recurrence, revisions: [first, { ...first, effectiveFrom: '2026-11-26', effectiveUntil: undefined,
    rule: { ...first.rule, id: 'revision-2' }, template: { title: 'Changed title', categoryId: 'work' } }] };
  const view = resolveCalendarWeek(source, '2026-11-23');
  assert.equal(view.records.sessions.length, 7); assert.equal(view.records.sessions.filter(item => item.title === 'Changed title').length, 4);
  assert.equal(new Set(view.records.sessions.map(item => item.id)).size, 7);
});

test('spring gaps are visible diagnostics; overridden or deleted gaps produce no stale warning', () => {
  const source = state(); addSeries(source, 'gap', { ...timed, timeZone: 'America/Toronto', frequency: 'weekly', weekdays: [7], localStartTime: '02:30', localEndTime: '03:30' });
  const initial = resolveCalendarWeek(source, '2026-03-02');
  assert.equal(initial.issues.length, 1); assert.equal(initial.issues[0].code, 'nonexistent-local-time');
  const identity = occurrenceIdentity('gap', '2026-03-08');
  source.recurrence = { ...source.recurrence, overrides: [{ ...identity, kind: 'deleted' }] };
  assert.equal(resolveCalendarWeek(source, '2026-03-02').issues.length, 0);
  source.recurrence = { ...source.recurrence, overrides: [{ ...identity, kind: 'replacement', session: { ...identity, recurrenceRuleId: 'gap-rule', taskId: 'task',
    title: 'Gap moved safely', kind: 'timed', startAt: '2026-03-09T14:00:00Z', endAt: '2026-03-09T15:00:00Z', status: 'planned', finalized: false, placement: 'flexible' } }] };
  assert.equal(resolveCalendarWeek(source, '2026-03-02').issues.length, 0);
  assert.ok(resolveCalendarWeek(source, '2026-03-09').records.sessions.some(item => item.id === identity.id));
});

test('repeated hours keep explicit instants and existing elapsed-time DST geometry', () => {
  const source = state(); addSeries(source, 'fold', { ...timed, timeZone: 'America/Toronto', frequency: 'weekly', weekdays: [7], localStartTime: '01:15', localEndTime: '01:45', dst: { nonexistent: 'omit', repeated: 'later' } });
  const view = resolveCalendarWeek(source, '2026-10-26');
  const item = view.records.sessions.find(item => item.originalOccurrenceDate === '2026-11-01');
  assert.ok(item?.kind === 'timed'); assert.equal(item.startAt, '2026-11-01T06:15:00.000Z');
  const position = getSessionPosition(item, toLocalDate(new Date(item.startAt)));
  assert.equal(position!.height, 30);
  if (process.env.TZ === 'America/Toronto') { assert.equal(position!.top, 135); assert.equal(position!.dayHeight, 1500); }
});

test('week navigation is deterministic, immutable and performs no persistence reads or writes', () => {
  const source = state(); addSeries(source, 'daily'); const before = JSON.stringify(source);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let accesses = 0;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { accesses++; throw Error('Storage must not be accessed by selectors'); } });
  try {
    const first = resolveCalendarWeek(source, '2026-11-23');
    for (let index = 0; index < 30; index++) resolveCalendarWeek(source, addCalendarDays('2026-11-23', index * 7));
    assert.deepEqual(resolveCalendarWeek(source, '2026-11-23'), first);
    assert.deepEqual(resolveCalendarWeek(JSON.parse(before), '2026-11-23'), first);
    assert.equal(JSON.stringify(source), before); assert.equal(accesses, 0);
  } finally { if (original) Object.defineProperty(globalThis, 'localStorage', original); else Reflect.deleteProperty(globalThis, 'localStorage'); }
});

test('completed canonical tasks do not suppress recurrence, and task panel uses resolved assignments', () => {
  const source = state(); addSeries(source, 'daily');
  const view = resolveCalendarWeek(source, '2026-11-23');
  assert.deepEqual(unscheduledTasks(view.records, '2026-11-23').map(task => task.id), ['manual-task']);
  source.tasks = source.tasks.map(task => ({ ...task, status: 'completed' }));
  assert.equal(resolveCalendarWeek(source, '2026-11-23').records.sessions.length, 7);
});

test('old unsupported recurrence dates resolve empty rather than resetting or changing state', () => {
  const source = state(); addSeries(source, 'daily', timed); const before = JSON.stringify(source);
  assert.equal(resolveCalendarWeek(source, '1960-01-04').records.sessions.length, 0);
  assert.equal(JSON.stringify(source), before);
});

test('explicit-zone instant-to-date conversion handles boundaries without depending on device timezone', () => {
  const instant = Date.parse('2026-11-23T00:30:00Z');
  assert.equal(dateInTimeZone(instant, 'America/Toronto'), '2026-11-22');
  assert.equal(dateInTimeZone(instant, 'Pacific/Kiritimati'), '2026-11-23');
  assert.throws(() => dateInTimeZone(NaN, 'UTC')); assert.throws(() => dateInTimeZone(instant, 'Invalid/Zone'));
});
