import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CalendarSnapshotV2 } from '../src/types/calendarPersistence.ts';
import { calendarSnapshot, decodeCalendar, emptyPersonalCalendar } from '../src/utils/calendarMigration.ts';
import { loadCalendar, saveCalendar } from '../src/utils/calendarStorage.ts';
import { CALENDAR_STORAGE_KEY, LEGACY_CALENDAR_STORAGE_KEY, RESTORE_JOURNAL_KEY, SCHEDULE_STORAGE_KEY, recoverBackupRestore } from '../src/utils/backupStorage.ts';
import { createCalendarBackup, parseCalendarBackup, restoreCalendarBackup } from '../src/utils/calendarBackup.ts';
import { initialSchedulingPreferences } from '../src/utils/schedulingPreferences.ts';
import { occurrenceIdentity } from '../src/utils/recurrenceIdentity.ts';
import { createTask, deleteSession, editTask, setTaskCompleted } from '../src/utils/manualScheduler.ts';

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
function legacy() {
  return { version: 1, tasks: [{ id: 'task', title: 'Study', categoryId: 'study', tags: ['school'], priorityRank: 1,
    status: 'completed', completionType: 'one-time', schedulingMode: 'on-demand', allowedWeekdays: [1, 3, 5], notes: 'Keep task notes' }],
  sessions: [
    { id: 'historic', taskId: 'task', title: 'Original title', categoryId: 'work', placement: 'fixed', status: 'completed', finalized: true,
      kind: 'timed', startAt: '2026-11-20T14:07:00Z', endAt: '2026-11-20T15:37:00Z', notes: 'Keep notes', actualTrackedMinutes: 42 },
    { id: 'untimed', taskId: 'task', title: 'Day assignment', categoryId: 'study', placement: 'flexible', status: 'skipped', finalized: false,
      kind: 'untimed', date: '2026-11-21', actualTrackedMinutes: 0 },
  ] };
}
function snapshot(): CalendarSnapshotV2 {
  const state = decodeCalendar(JSON.stringify(legacy()));
  state.recurrence = { series: [{ id: 'series', taskId: 'task' }], revisions: [
    { seriesId: 'series', effectiveFrom: '2026-11-23', effectiveUntil: '2026-11-27', template: { title: 'Original recurring title', categoryId: 'study', notes: 'Rule notes' },
      rule: { id: 'rule-old', kind: 'untimed', frequency: 'weekly', weekdays: [1, 3, 5], interval: 1, startDate: '2026-11-23', timeZone: 'America/Toronto', placement: 'flexible' } },
    { seriesId: 'series', effectiveFrom: '2026-11-27', template: { title: 'New title', categoryId: 'projects' },
      rule: { id: 'rule-new', kind: 'timed', frequency: 'weekly', weekdays: [2, 4], interval: 1, startDate: '2026-11-23', timeZone: 'America/Toronto', placement: 'fixed',
        localStartTime: '23:00', localEndTime: '04:00', endDayOffset: 1, dst: { nonexistent: 'omit', repeated: 'later' }, end: { kind: 'until', date: '2027-02-01' } } },
  ], overrides: [
    { ...occurrenceIdentity('series', '2026-11-30'), kind: 'replacement', session: {
      ...occurrenceIdentity('series', '2026-11-30'), taskId: 'task', recurrenceRuleId: 'rule-old', kind: 'untimed', date: '2026-12-04',
      title: 'Moved historical snapshot', categoryId: 'work', placement: 'fixed', status: 'completed', actualTrackedMinutes: 42, finalized: true, notes: 'Preserve exception',
      objectiveProgress: { completed: 2, target: 5, unit: 'problems' }, compatibleSessionIds: ['historic'],
    } },
    { ...occurrenceIdentity('series', '2026-11-27'), kind: 'deleted' },
  ] };
  return calendarSnapshot(state);
}
function memory() {
  const values = new Map<string, string>();
  const writes: string[] = [];
  return { values, writes, getItem: (key: string) => values.get(key) ?? null,
    setItem(key: string, value: string) { writes.push(key); values.set(key, value); }, removeItem(key: string) { writes.push(key); values.delete(key); } };
}
function backup(version: 1 | 2 = 2) {
  return { app: 'personal-hub', version, exportedAt: '2026-11-27T12:00:00.000Z', timeZone: 'America/Toronto',
    calendar: version === 1 ? legacy() : snapshot(), schedule: { version: 1, preferences: initialSchedulingPreferences } };
}

test('v1 loads read-only in memory, preserving records and original bytes until an explicit save', () => {
  const storage = memory(), raw = JSON.stringify(legacy(), null, 2);
  storage.values.set(LEGACY_CALENDAR_STORAGE_KEY, raw);
  const result = loadCalendar(storage);
  assert.equal(result.writable, true); assert.equal(result.warning, '');
  assert.deepEqual(result.records.tasks, legacy().tasks); assert.deepEqual(result.records.sessions, legacy().sessions);
  assert.deepEqual(result.records.recurrence, { series: [], revisions: [], overrides: [] });
  assert.equal(storage.values.get(LEGACY_CALENDAR_STORAGE_KEY), raw);
  assert.equal(storage.values.has(CALENDAR_STORAGE_KEY), false); assert.deepEqual(storage.writes, []);
  assert.equal(saveCalendar(storage, result.records), true);
  assert.equal(storage.values.get(LEGACY_CALENDAR_STORAGE_KEY), raw);
  assert.equal(JSON.parse(storage.values.get(CALENDAR_STORAGE_KEY)!).version, 2);
});

test('v2 takes precedence, including an intentionally empty current calendar; invalid v2 never falls back', () => {
  for (const raw of ['', '{invalid', JSON.stringify({ version: 99 }), JSON.stringify(legacy())]) {
    const storage = memory(); storage.values.set(LEGACY_CALENDAR_STORAGE_KEY, JSON.stringify(legacy())); storage.values.set(CALENDAR_STORAGE_KEY, raw);
    const before = new Map(storage.values), result = loadCalendar(storage);
    assert.equal(result.writable, false); assert.ok(result.warning); assert.equal(result.records.tasks.length, 0);
    assert.deepEqual(storage.values, before); assert.deepEqual(storage.writes, []);
  }
  const storage = memory(); storage.values.set(LEGACY_CALENDAR_STORAGE_KEY, JSON.stringify(legacy()));
  storage.values.set(CALENDAR_STORAGE_KEY, JSON.stringify(calendarSnapshot(emptyPersonalCalendar())));
  assert.equal(loadCalendar(storage).records.tasks.length, 0);
});

test('missing, malformed, blocked legacy storage and failed first migration remain protected', () => {
  assert.equal(loadCalendar(memory()).writable, true);
  assert.equal(loadCalendar({ getItem() { throw Error('blocked'); } }).writable, false);
  const storage = memory(); storage.values.set(LEGACY_CALENDAR_STORAGE_KEY, '{broken');
  assert.equal(loadCalendar(storage).writable, false); assert.deepEqual(storage.writes, []);
  storage.values.set(LEGACY_CALENDAR_STORAGE_KEY, JSON.stringify(legacy()));
  const before = new Map(storage.values);
  assert.equal(saveCalendar({ setItem() { throw Error('quota'); } }, loadCalendar(storage).records), false);
  assert.deepEqual(storage.values, before);
});

test('recurrence revisions, original identities, moved history and deletion markers round-trip losslessly', () => {
  const source = snapshot(), before = JSON.stringify(source);
  const state = decodeCalendar(before);
  assert.deepEqual(calendarSnapshot(state), source);
  assert.equal(JSON.stringify(source), before);
  assert.equal(state.tasks[0].status, 'completed'); // Completion never removes series.
  assert.equal(state.recurrence.series.length, 1);
  const replacement = state.recurrence.overrides[0]; assert.ok(replacement.kind === 'replacement' && replacement.session.kind === 'untimed');
  assert.equal(replacement.originalOccurrenceDate, '2026-11-30'); assert.equal(replacement.session.date, '2026-12-04');
  assert.equal(replacement.session.status, 'completed'); assert.equal(replacement.session.actualTrackedMinutes, 42);
  assert.equal(replacement.session.categoryId, 'work'); assert.equal(replacement.session.finalized, true);
  assert.equal(state.recurrence.overrides[1].kind, 'deleted');
  assert.equal(state.sessions.length, 2); // Derived occurrences are never appended here.
});

test('ordinary task/session mutations retain recurrence when saving complete state', () => {
  const state = decodeCalendar(JSON.stringify(snapshot())), recurrence = copy(state.recurrence);
  const changed = deleteSession(setTaskCompleted(editTask(state, 'task', 'Renamed', 'projects'), 'task', false), 'untimed');
  const next = { ...changed, tasks: [...changed.tasks, createTask(changed, 'task-2', 'Other task', 'home')], recurrence: state.recurrence };
  const storage = memory(); assert.equal(saveCalendar(storage, next), true);
  assert.deepEqual(loadCalendar(storage).records.recurrence, recurrence);
});

test('recurring task flags and existing optional task/session metadata are retained', () => {
  const source = snapshot();
  source.tasks = source.tasks.map(task => ({ ...task, completionType: 'recurring', schedulingMode: 'recurring', recurrenceRuleId: 'rule-new',
    deadline: '2027-01-01T12:00:00Z', dailyGoalMinutes: 30, weeklyTargetMinutes: 90, preferredTimeWindows: [{ start: '09:00', end: '11:00' }] }));
  assert.deepEqual(calendarSnapshot(decodeCalendar(JSON.stringify(source))), source);
});

test('invalid recurrence references, identities, categories, unsupported rules, and overlaps are rejected', () => {
  const mutations: Array<(value: ReturnType<typeof snapshot>) => void> = [
    value => { value.recurrence = { ...value.recurrence, series: [{ id: 'series', taskId: 'missing' }] }; },
    value => { value.recurrence = { ...value.recurrence, series: [...value.recurrence.series, value.recurrence.series[0]] }; },
    value => { value.recurrence = { ...value.recurrence, revisions: [] }; },
    value => { value.recurrence = { ...value.recurrence, revisions: [...value.recurrence.revisions, value.recurrence.revisions[0]] }; },
    value => { value.recurrence = { ...value.recurrence, revisions: value.recurrence.revisions.map((revision, index) => index === 0 ? { ...revision, effectiveUntil: undefined } : revision) }; },
    value => { value.recurrence = { ...value.recurrence, revisions: value.recurrence.revisions.map(revision => ({ ...revision, seriesId: 'missing' })) }; },
    value => { value.recurrence = { ...value.recurrence, overrides: [...value.recurrence.overrides, value.recurrence.overrides[0]] }; },
    value => { value.recurrence = { ...value.recurrence, overrides: [{ ...value.recurrence.overrides[0], id: 'wrong-id' }] }; },
    value => { value.recurrence = { ...value.recurrence, overrides: [{ ...value.recurrence.overrides[0], recurrenceSeriesId: 'missing' }] }; },
  ];
  for (const mutate of mutations) { const value = snapshot(); mutate(value); assert.throws(() => decodeCalendar(JSON.stringify(value))); }
  const raw = JSON.parse(JSON.stringify(snapshot()));
  for (const [key, replacement] of [['recurrenceRuleId', 'missing'], ['taskId', 'missing'], ['originalOccurrenceDate', '2026-12-04'], ['id', 'moved-id'], ['categoryId', 'unknown']]) {
    const value = copy(raw); value.recurrence.overrides[0].session[key] = replacement; assert.throws(() => decodeCalendar(JSON.stringify(value)));
  }
  for (const change of [{ frequency: 'monthly' }, { end: { kind: 'count', count: 4 } }, { timeZone: 'Not/AZone' }, { interval: 0 }]) {
    const value = copy(raw); Object.assign(value.recurrence.revisions[0].rule, change); assert.throws(() => decodeCalendar(JSON.stringify(value)));
  }
});

test('standalone and occurrence ID collisions and unknown task rule references cannot be imported', () => {
  const raw = JSON.parse(JSON.stringify(snapshot()));
  raw.sessions[0].id = raw.recurrence.overrides[0].id; assert.throws(() => decodeCalendar(JSON.stringify(raw)));
  const other = JSON.parse(JSON.stringify(snapshot())); other.tasks[0].recurrenceRuleId = 'unknown'; assert.throws(() => decodeCalendar(JSON.stringify(other)));
  const generated = JSON.parse(JSON.stringify(snapshot())); generated.sessions.push(generated.recurrence.overrides[0].session); assert.throws(() => decodeCalendar(JSON.stringify(generated)));
});

test('unknown properties are whitelisted away without erasing supported recurrence history', () => {
  const raw = JSON.parse(JSON.stringify(snapshot()));
  raw.recurrence.series[0].untrusted = 'value'; raw.recurrence.revisions[0].rule.untrusted = 'value';
  raw.recurrence.revisions[0].template.actualTrackedMinutes = 999; raw.recurrence.overrides[0].session.untrusted = 'value';
  assert.deepEqual(calendarSnapshot(decodeCalendar(JSON.stringify(raw))), snapshot());
});

test('export is v2, accepts v1/v2 imports, preserves timezone/recurrence data and excludes generated rows', () => {
  const state = decodeCalendar(JSON.stringify(snapshot()));
  const exported = createCalendarBackup(state, initialSchedulingPreferences, 'America/Toronto');
  assert.equal(exported.version, 2); assert.equal(exported.calendar.version, 2);
  assert.deepEqual(parseCalendarBackup(JSON.stringify(exported)).records, state);
  const legacyImport = parseCalendarBackup(JSON.stringify(backup(1)));
  assert.equal(legacyImport.backup.version, 2); assert.equal(legacyImport.records.tasks[0].status, 'completed');
  assert.deepEqual(legacyImport.records.sessions, legacy().sessions);
  assert.equal(legacyImport.records.recurrence.series.length, 0);
  assert.throws(() => parseCalendarBackup(JSON.stringify({ ...exported, version: 1 })));
});

test('legacy backup restore writes only v2 and schedule, retaining original v1 and theme', () => {
  const storage = memory(), raw = JSON.stringify(legacy());
  storage.values.set(LEGACY_CALENDAR_STORAGE_KEY, raw); storage.values.set('personal-hub.theme', 'light');
  const restored = restoreCalendarBackup(storage, backup(1));
  assert.equal(storage.values.get(LEGACY_CALENDAR_STORAGE_KEY), raw);
  assert.equal(storage.values.get('personal-hub.theme'), 'light');
  assert.deepEqual(loadCalendar(storage).records, restored.records);
  assert.equal(storage.values.has(RESTORE_JOURNAL_KEY), false);
});

test('failed restore rolls back all original v2 recurrence bytes and keeps legacy data', () => {
  const storage = memory(); storage.values.set(CALENDAR_STORAGE_KEY, JSON.stringify(snapshot(), null, 2));
  storage.values.set(LEGACY_CALENDAR_STORAGE_KEY, 'retained legacy raw bytes'); storage.values.set(SCHEDULE_STORAGE_KEY, 'previous schedule');
  const before = new Map(storage.values); let writes = 0;
  assert.throws(() => restoreCalendarBackup({ ...storage, setItem(key, raw) { if (++writes === 3) throw Error('quota'); storage.setItem(key, raw); } }, backup(1)), /previous saved data was restored/);
  assert.deepEqual(storage.values, before);
});

test('interrupted v1 and v2 journals recover the correct store without touching the other version', () => {
  for (const version of [1, 2]) {
    const storage = memory(); storage.values.set(LEGACY_CALENDAR_STORAGE_KEY, 'legacy sentinel'); storage.values.set(CALENDAR_STORAGE_KEY, 'v2 sentinel');
    const key = version === 1 ? LEGACY_CALENDAR_STORAGE_KEY : CALENDAR_STORAGE_KEY;
    const untouched = version === 1 ? CALENDAR_STORAGE_KEY : LEGACY_CALENDAR_STORAGE_KEY;
    storage.values.set(RESTORE_JOURNAL_KEY, JSON.stringify({ version, calendar: 'original raw', schedule: null }));
    storage.values.set(key, 'partial write'); storage.values.set(SCHEDULE_STORAGE_KEY, 'partial schedule');
    const other = storage.values.get(untouched);
    recoverBackupRestore(storage);
    assert.equal(storage.values.get(key), 'original raw'); assert.equal(storage.values.get(untouched), other);
    assert.equal(storage.values.has(SCHEDULE_STORAGE_KEY), false); assert.equal(storage.values.has(RESTORE_JOURNAL_KEY), false);
  }
});

test('invalid v2 imports and invalid saved state never write over any existing value', () => {
  const storage = memory(); storage.values.set(CALENDAR_STORAGE_KEY, JSON.stringify(snapshot()));
  const before = new Map(storage.values); const invalid = backup(); invalid.calendar.tasks = [];
  assert.throws(() => restoreCalendarBackup(storage, invalid));
  assert.deepEqual(storage.values, before); assert.deepEqual(storage.writes, []);
  const state = decodeCalendar(JSON.stringify(snapshot()));
  const invalidState = { ...state, recurrence: { ...state.recurrence, revisions: [] } };
  assert.equal(saveCalendar(storage, invalidState), false); assert.deepEqual(storage.values, before);
});

test('JSON enum coercions and unresolvable legacy recurrence references are protected', () => {
  for (const field of ['status', 'completionType', 'schedulingMode']) {
    const raw = JSON.parse(JSON.stringify(legacy())); raw.tasks[0][field] = [raw.tasks[0][field]];
    assert.throws(() => decodeCalendar(JSON.stringify(raw)));
  }
  for (const field of ['status', 'placement']) {
    const raw = JSON.parse(JSON.stringify(legacy())); raw.sessions[0][field] = [raw.sessions[0][field]];
    assert.throws(() => decodeCalendar(JSON.stringify(raw)));
  }
  const raw = JSON.parse(JSON.stringify(legacy())); raw.sessions[0].recurrenceRuleId = 'no-definitions';
  assert.throws(() => decodeCalendar(JSON.stringify(raw)), /overrides/);
});

test('cross-series rule provenance is rejected even when both series and rules exist', () => {
  const raw = JSON.parse(JSON.stringify(snapshot()));
  raw.recurrence.series.push({ id: 'other-series', taskId: 'task' });
  const revision = copy(raw.recurrence.revisions[0]); revision.seriesId = 'other-series'; revision.rule.id = 'other-rule';
  raw.recurrence.revisions.push(revision);
  raw.recurrence.overrides[0].session.recurrenceRuleId = 'other-rule';
  assert.throws(() => decodeCalendar(JSON.stringify(raw)), /provenance/);
});

test('failed first restore removes partial v2 so the untouched v1 store remains loadable', () => {
  const storage = memory(), raw = JSON.stringify(legacy()); storage.values.set(LEGACY_CALENDAR_STORAGE_KEY, raw);
  let writes = 0;
  assert.throws(() => restoreCalendarBackup({ ...storage, setItem(key, value) { if (++writes === 3) throw Error('quota'); storage.setItem(key, value); } }, backup()), /previous saved data was restored/);
  assert.equal(storage.values.has(CALENDAR_STORAGE_KEY), false); assert.equal(storage.values.get(LEGACY_CALENDAR_STORAGE_KEY), raw);
  assert.deepEqual(loadCalendar(storage).records.sessions, legacy().sessions);
});
