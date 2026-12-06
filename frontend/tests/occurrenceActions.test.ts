import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyPersonalCalendar, calendarSnapshot, decodeCalendar } from '../src/utils/calendarMigration.ts';
import { createRecurringSeries } from '../src/utils/recurrenceCreation.ts';
import { createSession, createTask, localTimeChoices, setTaskCompleted } from '../src/utils/manualScheduler.ts';
import { occurrenceIdentity } from '../src/utils/recurrenceIdentity.ts';
import { canMutateOccurrence, deleteOccurrence, editOccurrence, occurrenceReference, resolveOccurrence, setOccurrenceCompleted, skipOccurrence } from '../src/utils/occurrenceActions.ts';
import type { OccurrenceEditInput } from '../src/utils/occurrenceActions.ts';
import { resolveCalendarWeek } from '../src/utils/resolvedCalendar.ts';
import { plannedDurationMinutes, startOfWeek, toLocalDate } from '../src/utils/calendarDate.ts';
import { commitCalendarChange } from '../src/utils/calendarCommit.ts';
import { CALENDAR_STORAGE_KEY, LEGACY_CALENDAR_STORAGE_KEY } from '../src/utils/backupStorage.ts';
import { createCalendarBackup, parseCalendarBackup } from '../src/utils/calendarBackup.ts';
import { initialSchedulingPreferences } from '../src/utils/schedulingPreferences.ts';
import type { PersonalCalendarState } from '../src/types/calendarPersistence.ts';
import type { GeneratedOccurrence } from '../src/types/recurrence.ts';

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const reference = occurrenceIdentity('series', '2026-11-30');
function state(kind: 'timed' | 'untimed' = 'timed') {
  const records = emptyPersonalCalendar(); records.tasks = [createTask(records, 'task', 'Study', 'study')];
  return createRecurringSeries(records, { seriesId: 'series', ruleId: 'rule', taskId: 'task', pattern: 'daily', startDate: '2026-11-30', timeZone: zone,
    kind, placement: 'flexible', repeated: 'earlier', localStartTime: '10:00', localEndTime: '11:00', endDayOffset: 0 });
}
function editInput(session: GeneratedOccurrence, patch: Partial<OccurrenceEditInput> = {}): OccurrenceEditInput {
  return { taskId: session.taskId, date: session.kind === 'untimed' ? session.date : toLocalDate(new Date(session.startAt)),
    kind: session.kind, placement: session.placement, title: session.title, categoryId: session.categoryId ?? 'study', notes: session.notes ?? '',
    ...(session.kind === 'timed' ? { startAt: session.startAt, endAt: session.endAt } : {}), ...patch };
}
function timedPatch(date: string, start = '12:00', end = '13:00') {
  return { date, startAt: new Date(`${date}T${start}:00`).toISOString(), endAt: new Date(`${date}T${end}:00`).toISOString() };
}

test('complete/reopen one occurrence preserves siblings, rule, task and unknown actual time', () => {
  const original = state(), bytes = JSON.stringify(original);
  const completed = setOccurrenceCompleted(original, reference, true);
  assert.equal(JSON.stringify(original), bytes); assert.equal(completed.sessions.length, 0); assert.equal(completed.recurrence.overrides.length, 1);
  assert.equal(resolveOccurrence(completed, reference).status, 'completed'); assert.equal(resolveOccurrence(completed, reference).actualTrackedMinutes, undefined);
  assert.equal(resolveOccurrence(completed, occurrenceIdentity('series', '2026-12-01')).status, 'planned');
  assert.equal(completed.tasks[0].status, 'active'); assert.deepEqual(completed.recurrence.revisions, original.recurrence.revisions);
  const reopened = setOccurrenceCompleted(completed, reference, false);
  assert.equal(resolveOccurrence(reopened, reference).status, 'planned'); assert.equal(reopened.recurrence.overrides.length, 1);
});

test('moving and editing only one occurrence retains stable source identity and stored history', () => {
  let original = state(); const source = resolveOccurrence(original, reference);
  original = { ...original, recurrence: { ...original.recurrence, overrides: [{ ...reference, kind: 'replacement', session: { ...source, status: 'completed', notes: 'Keep me', actualTrackedMinutes: 42, finalized: true, objectiveProgress: { completed: 2, target: 5, unit: 'problems' } } }] } };
  const next = editOccurrence(original, reference, editInput(resolveOccurrence(original, reference), { ...timedPatch('2027-01-04'), title: 'Deep study', categoryId: 'projects' }));
  const moved = resolveOccurrence(next, reference); assert.equal(moved.id, reference.id); assert.equal(moved.originalOccurrenceDate, '2026-11-30');
  assert.equal(moved.status, 'completed'); assert.equal(moved.actualTrackedMinutes, 42); assert.equal(moved.notes, 'Keep me'); assert.equal(moved.finalized, true);
  assert.deepEqual(moved.objectiveProgress, { completed: 2, target: 5, unit: 'problems' });
  assert.equal(resolveCalendarWeek(next, '2026-11-30').records.sessions.some(item => item.id === reference.id), false);
  assert.equal(resolveCalendarWeek(next, '2027-01-04').records.sessions.filter(item => item.id === reference.id).length, 1);
  assert.deepEqual(next.recurrence.revisions, original.recurrence.revisions); assert.equal(next.recurrence.overrides.length, 1);
  const restored = parseCalendarBackup(JSON.stringify(createCalendarBackup(next, initialSchedulingPreferences, zone))).records;
  assert.deepEqual(resolveOccurrence(restored, reference), moved);
});

test('skip, complete and reopen preserve explicit zero time, notes and finalized history', () => {
  const original = state(), source = resolveOccurrence(original, reference);
  const saved: PersonalCalendarState = { ...original, recurrence: { ...original.recurrence, overrides: [{ ...reference, kind: 'replacement', session: { ...source, actualTrackedMinutes: 0, notes: 'Intentionally recorded zero', finalized: true, status: 'completed' } }] } };
  const skipped = skipOccurrence(saved, reference);
  const completed = setOccurrenceCompleted(skipped, reference, true);
  const reopened = setOccurrenceCompleted(completed, reference, false);
  for (const records of [skipped, completed, reopened]) {
    const session = resolveOccurrence(records, reference);
    assert.equal(session.actualTrackedMinutes, 0); assert.equal(session.finalized, true); assert.equal(session.notes, 'Intentionally recorded zero');
    assert.equal(records.recurrence.overrides.length, 1);
  }
});

test('untimed edits, timed conversion and independent completed-task behavior', () => {
  const original = setTaskCompleted(state('untimed'), 'task', true) as PersonalCalendarState;
  const moved = editOccurrence(original, reference, editInput(resolveOccurrence(original, reference), { date: '2026-12-20', notes: 'Sunday only' }));
  assert.equal(resolveOccurrence(moved, reference).kind, 'untimed');
  const timed = editOccurrence(moved, reference, editInput(resolveOccurrence(moved, reference), { kind: 'timed', ...timedPatch('2026-12-20') }));
  assert.equal(resolveOccurrence(timed, reference).kind, 'timed'); assert.equal(timed.tasks[0].status, 'completed');
  const untimed = editOccurrence(timed, reference, editInput(resolveOccurrence(timed, reference), { kind: 'untimed', date: '2027-01-01' }));
  assert.equal(resolveOccurrence(untimed, reference).kind, 'untimed'); assert.equal(resolveOccurrence(untimed, reference).notes, 'Sunday only');
});

test('skip retains an inspectable history snapshot and frees the ordinary time slot', () => {
  const original = state(), next = skipOccurrence(original, reference);
  const view = resolveCalendarWeek(next, '2026-11-30');
  assert.equal(view.skippedOccurrences.length, 1); assert.equal(view.skippedOccurrences[0].id, reference.id);
  assert.equal(view.records.sessions.some(item => item.id === reference.id), false);
  assert.equal(resolveOccurrence(next, reference).status, 'skipped');
  assert.equal(createSession(next, 'manual', { taskId: 'task', kind: 'timed', placement: 'fixed', ...timedPatch('2026-11-30', '10:00', '11:00') }).id, 'manual');
  assert.equal(resolveCalendarWeek(setOccurrenceCompleted(next, reference, false), '2026-11-30').skippedOccurrences.length, 0);
});

test('delete persists a tombstone, rejects stale mutation and never regenerates after refresh/backup', () => {
  const deleted = deleteOccurrence(setOccurrenceCompleted(state(), reference, true), reference);
  assert.deepEqual(deleted.recurrence.overrides, [{ ...reference, kind: 'deleted' }]); assert.equal(deleted.sessions.length, 0);
  const refreshed = decodeCalendar(JSON.stringify(calendarSnapshot(deleted)));
  const restored = parseCalendarBackup(JSON.stringify(createCalendarBackup(refreshed, initialSchedulingPreferences, zone))).records;
  for (const records of [refreshed, restored]) {
    assert.equal(resolveCalendarWeek(records, '2026-11-30').records.sessions.some(item => item.id === reference.id), false);
    assert.throws(() => setOccurrenceCompleted(records, reference, true), /deleted/);
    assert.throws(() => deleteOccurrence(records, reference), /deleted/);
  }
});

test('moving validates standalone/generated/moved overrides while excluding itself', () => {
  let original = state();
  const first = resolveOccurrence(original, reference);
  assert.doesNotThrow(() => editOccurrence(original, reference, editInput(first)));
  assert.throws(() => editOccurrence(original, reference, editInput(first, timedPatch('2026-12-01', '10:00', '11:00'))), /Overlaps/);
  const other = occurrenceIdentity('series', '2026-12-01');
  original = editOccurrence(original, other, editInput(resolveOccurrence(original, other), timedPatch('2026-12-09', '14:00', '15:00')));
  assert.throws(() => editOccurrence(original, reference, editInput(first, timedPatch('2026-12-09', '14:30', '15:30'))), /Overlaps/);
  original.sessions = [createSession(original, 'standalone', { taskId: 'task', kind: 'timed', placement: 'fixed', ...timedPatch('2026-12-09', '16:00', '17:00') })];
  assert.throws(() => editOccurrence(original, reference, editInput(first, timedPatch('2026-12-09', '16:30', '17:30'))), /Overlaps/);
  const kept = editOccurrence(original, reference, editInput(first, { ...timedPatch('2026-12-09', '16:30', '17:30'), keepOverlap: true }));
  assert.equal(resolveOccurrence(kept, reference).id, reference.id); assert.deepEqual(kept.sessions, original.sessions);
});

test('restoring skipped history rechecks conflicts; skipped edits stay skipped', () => {
  let skipped = skipOccurrence(state(), reference);
  skipped.sessions = [createSession(skipped, 'manual', { taskId: 'task', kind: 'timed', placement: 'fixed', ...timedPatch('2026-11-30', '10:00', '11:00') })];
  assert.throws(() => setOccurrenceCompleted(skipped, reference, false), /Overlaps/);
  const edited = editOccurrence(skipped, reference, editInput(resolveOccurrence(skipped, reference), { notes: 'Still skipped' }));
  assert.equal(resolveOccurrence(edited, reference).status, 'skipped');
  assert.equal(resolveOccurrence(setOccurrenceCompleted(edited, reference, false, true), reference).status, 'planned');
});

test('original-date resolution supports retained snapshots outside closed revision windows', () => {
  const historical = occurrenceIdentity('series', '2026-12-02');
  const saved = setOccurrenceCompleted(state(), historical, true);
  const closed = { ...saved, recurrence: { ...saved.recurrence, revisions: saved.recurrence.revisions.map(revision => ({ ...revision, effectiveUntil: '2026-12-01' })) } };
  // A historical override need not still match the current active rule window.
  const next = editOccurrence(closed, historical, editInput(resolveOccurrence(closed, historical), timedPatch('2027-01-04')));
  assert.equal(resolveOccurrence(next, historical).status, 'completed'); assert.deepEqual(next.recurrence.revisions, closed.recurrence.revisions);
});

test('explicit-zone DST/overnight edits preserve instants, elapsed duration, and source identity', () => {
  const empty = emptyPersonalCalendar(); empty.tasks = [createTask(empty, 'task', 'Night', 'home')];
  const original = createRecurringSeries(empty, { seriesId: 'series', ruleId: 'rule', taskId: 'task', pattern: 'daily', startDate: '2026-03-07', until: '2026-03-07', timeZone: 'America/Toronto', kind: 'timed', placement: 'fixed', repeated: 'later', localStartTime: '23:00', localEndTime: '04:00', endDayOffset: 1 });
  const ref = occurrenceIdentity('series', '2026-03-07'), session = resolveOccurrence(original, ref);
  assert.ok(session.kind === 'timed'); assert.equal(plannedDurationMinutes(session.startAt, session.endAt), 240);
  const startAt = '2026-11-01T06:15:00.000Z', endAt = '2026-11-01T07:15:00.000Z';
  const moved = editOccurrence(original, ref, editInput(session, { date: toLocalDate(new Date(startAt)), startAt, endAt }));
  const actual = resolveOccurrence(moved, ref); assert.ok(actual.kind === 'timed'); assert.equal(actual.startAt, startAt); assert.equal(actual.endAt, endAt); assert.equal(actual.id, ref.id);
  assert.equal(resolveCalendarWeek(moved, startOfWeek(toLocalDate(new Date(startAt)))).records.sessions.filter(item => item.id === ref.id).length, 1);
  if (zone === 'America/Toronto') { assert.equal(localTimeChoices('2026-03-08', '02:30').length, 0); assert.equal(localTimeChoices('2026-11-01', '01:15').length, 2); }
});

test('action guards reject forged/colliding/absent occurrences and keep standalone handlers separate', () => {
  const original = state(), current = resolveOccurrence(original, reference);
  assert.equal(canMutateOccurrence({ ...current, viewOrigin: 'generated' }, original), true);
  assert.equal(canMutateOccurrence({ ...current, viewOrigin: 'standalone' }, original), false);
  assert.equal(canMutateOccurrence({ ...current, recurrenceRuleId: 'wrong' }, original), false);
  assert.equal(occurrenceReference({ id: 'manual' }), null);
  assert.throws(() => resolveOccurrence(original, { ...reference, id: 'forged' }));
  assert.throws(() => resolveOccurrence(original, occurrenceIdentity('series', '2026-11-29')), /unavailable/);
  original.sessions = [{ ...current }]; assert.throws(() => resolveOccurrence(original, reference), /colliding/);
});

test('validation and failed writes preserve state/history; retry saves exactly one override', () => {
  const original = state(), bytes = JSON.stringify(original), values = new Map([[CALENDAR_STORAGE_KEY, JSON.stringify(calendarSnapshot(original))], [LEGACY_CALENDAR_STORAGE_KEY, 'keep']]);
  const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); }, removeItem: (key: string) => { values.delete(key); } };
  const before = new Map(values), next = skipOccurrence(original, reference);
  let visible = original;
  assert.throws(() => { visible = commitCalendarChange({ ...storage, setItem() { throw Error('quota'); } }, next, true); }, /No changes/);
  assert.strictEqual(visible, original); assert.deepEqual(values, before); assert.equal(JSON.stringify(original), bytes);
  assert.throws(() => editOccurrence(original, reference, editInput(resolveOccurrence(original, reference), { title: '' })));
  assert.throws(() => editOccurrence(original, reference, editInput(resolveOccurrence(original, reference), { taskId: 'different' })));
  assert.equal(JSON.stringify(original), bytes);
  visible = commitCalendarChange(storage, next, true); assert.equal(visible.recurrence.overrides.length, 1); assert.equal(values.get(LEGACY_CALENDAR_STORAGE_KEY), 'keep');
  const restored = parseCalendarBackup(JSON.stringify(createCalendarBackup(visible, initialSchedulingPreferences, zone))).records;
  assert.deepEqual(restored, visible); assert.equal(resolveOccurrence(restored, reference).status, 'skipped');
});
