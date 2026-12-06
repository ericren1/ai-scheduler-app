import type { PersonalCalendarState } from '../types/calendarPersistence.ts';
import type { GeneratedOccurrence, RecurrenceRevision, SupportedRecurrenceRule } from '../types/recurrence.ts';
import type { RecurrenceCreationInput, RecurrenceCreationPreview, RepeatSelection } from '../types/recurrenceCreation.ts';
import { addCalendarDays } from './calendarDate.ts';
import { createTask, editSession } from './manualScheduler.ts';
import { expandRecurrence, validateRecurrence } from './recurrence.ts';
import { occurrenceIdentity } from './recurrenceIdentity.ts';
import { findSchedulingConflicts, requireOverlapConsent } from './schedulingConflicts.ts';
import { calendarSnapshot, decodeCalendar } from './calendarMigration.ts';

export const RECURRENCE_PREVIEW_DAYS = 56;
export const noRepeat: RepeatSelection = { pattern: 'none', weekdays: [], until: '', repeated: 'earlier' };
export function weekdayForDate(date: string): 1 | 2 | 3 | 4 | 5 | 6 | 7 {
  addCalendarDays(date, 0);
  return (((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7;
}

function prepare(state: PersonalCalendarState, input: RecurrenceCreationInput): { next: PersonalCalendarState; preview: RecurrenceCreationPreview } {
  const task = state.tasks.find(task => task.id === input.taskId);
  if (!task || (task.status !== 'active' && !input.convertSessionId)) throw new Error('Choose an active task for a new recurring schedule.');
  if (!['daily', 'weekly', 'weekdays'].includes(input.pattern)) throw new Error('Choose a repeat pattern.');
  if (input.kind !== 'timed' && input.kind !== 'untimed') throw new Error('Choose a timed or untimed schedule.');
  if (state.recurrence.series.some(series => series.id === input.seriesId) || state.recurrence.revisions.some(revision => revision.rule.id === input.ruleId)) throw new Error('This repeating schedule has already been created.');
  const series = { id: input.seriesId, taskId: task.id };
  const rule = { id: input.ruleId, interval: 1, startDate: input.startDate, timeZone: input.timeZone, placement: input.placement,
    ...(input.pattern === 'daily' ? { frequency: 'daily' as const } : { frequency: 'weekly' as const, weekdays: input.pattern === 'weekly' ? [weekdayForDate(input.startDate)] : [...(input.weekdays ?? [])] }),
    ...(input.until ? { end: { kind: 'until' as const, date: input.until } } : {}),
    ...(input.kind === 'untimed' ? { kind: 'untimed' as const } : { kind: 'timed' as const, localStartTime: input.localStartTime,
      localEndTime: input.localEndTime, endDayOffset: input.endDayOffset, dst: { nonexistent: 'omit' as const, repeated: input.repeated } }),
  } as SupportedRecurrenceRule;
  const revision: RecurrenceRevision = { seriesId: series.id, rule, effectiveFrom: input.startDate, template: { title: task.title, categoryId: task.categoryId } };
  validateRecurrence(series, revision);
  let existing = state;
  let first: GeneratedOccurrence | undefined;
  if (input.convertSessionId) {
    if (!input.firstSession) throw new Error('Choose the first occurrence when converting this session.');
    if (input.firstSession.date !== input.startDate || input.firstSession.taskId !== input.taskId || input.firstSession.kind !== input.kind) throw new Error('The first occurrence must match the selected session and date.');
    if (rule.frequency === 'weekly' && !rule.weekdays.includes(weekdayForDate(input.startDate))) throw new Error("Include the selected session's weekday when converting it to a repeating schedule.");
    const edited = editSession(state, input.convertSessionId, { ...input.firstSession, keepOverlap: true });
    const saved = edited.sessions.find(session => session.id === input.convertSessionId)!;
    first = { ...saved, ...occurrenceIdentity(series.id, input.startDate), taskId: task.id, recurrenceRuleId: rule.id };
    existing = { ...state, sessions: state.sessions.filter(session => session.id !== input.convertSessionId) };
  } else if (input.firstSession || input.conversionConfirmed) throw new Error('Conversion details require an existing session.');
  const expansion = expandRecurrence(series, revision, { startDate: input.startDate, endDateExclusive: addCalendarDays(input.startDate, RECURRENCE_PREVIEW_DAYS) });
  const occurrences = expansion.occurrences.filter(item => item.id !== first?.id);
  if (first) occurrences.push(first);
  if (!occurrences.length && !expansion.issues.length) throw new Error('No dates match this repeat pattern before the end date.');
  const conflicts = findSchedulingConflicts(existing, occurrences.filter(item => item.kind === 'timed' && item.status !== 'skipped') as Extract<GeneratedOccurrence, { kind: 'timed' }>[]);
  const identity = first && occurrenceIdentity(series.id, input.startDate);
  const next: PersonalCalendarState = { ...existing, recurrence: { series: [...state.recurrence.series, series], revisions: [...state.recurrence.revisions, revision],
    overrides: [...state.recurrence.overrides, ...(first && identity ? [{ ...identity, kind: 'replacement' as const, session: first }] : [])] } };
  if (first && input.convertSessionId) {
    // Preserve explicit compatibility links when the standalone ID is retired.
    const oldId = input.convertSessionId, newId = first.id;
    const remap = <T extends { compatibleSessionIds?: string[] }>(item: T): T => item.compatibleSessionIds?.includes(oldId)
      ? { ...item, compatibleSessionIds: item.compatibleSessionIds.map(id => id === oldId ? newId : id) } : item;
    next.sessions = next.sessions.map(remap);
    next.recurrence = { ...next.recurrence, overrides: next.recurrence.overrides.map(item => item.kind === 'replacement' ? { ...item, session: remap(item.session) } : item) };
  }
  // Validate complete references/identity before either preview or persistence.
  const canonical = decodeCalendar(JSON.stringify(calendarSnapshot(next)));
  return { next: canonical, preview: { fromDate: input.startDate, throughDate: addCalendarDays(input.startDate, RECURRENCE_PREVIEW_DAYS - 1),
    timeZone: input.timeZone, occurrenceCount: occurrences.length, conflicts, issues: expansion.issues.filter(issue => issue.id !== first?.id) } };
}

export function previewRecurringSeries(state: PersonalCalendarState, input: RecurrenceCreationInput): RecurrenceCreationPreview { return prepare(state, input).preview; }
export function createRecurringSeries(state: PersonalCalendarState, input: RecurrenceCreationInput): PersonalCalendarState {
  if (input.convertSessionId && !input.conversionConfirmed) throw new Error('Confirm conversion of this session before creating a series.');
  const prepared = prepare(state, input);
  requireOverlapConsent(prepared.preview.conflicts, input.keepOverlap);
  return prepared.next;
}
export function createRecurringTask(state: PersonalCalendarState, taskId: string, title: string, categoryId: string, input: Omit<RecurrenceCreationInput, 'taskId'>): PersonalCalendarState {
  const task = { ...createTask(state, taskId, title, categoryId), completionType: 'recurring' as const, schedulingMode: 'recurring' as const };
  return createRecurringSeries({ ...state, tasks: [...state.tasks, task] }, { ...input, taskId });
}
