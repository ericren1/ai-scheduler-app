import type { GeneratedOccurrence, OccurrenceIdentity, OccurrenceOverride } from '../types/recurrence.ts';
import type { PersonalCalendarState } from '../types/calendarPersistence.ts';
import type { SessionInput } from './manualScheduler.ts';
import { addCalendarDays } from './calendarDate.ts';
import { occurrenceIdentity } from './recurrenceIdentity.ts';
import { expandRecurrence } from './recurrence.ts';
import { editSession } from './manualScheduler.ts';
import { calendarSnapshot, decodeCalendar } from './calendarMigration.ts';
import { findSchedulingConflicts, requireOverlapConsent } from './schedulingConflicts.ts';

export interface OccurrenceEditInput extends SessionInput {
  title: string;
  categoryId: string;
  notes: string;
}

/** Resolve canonical state, never trust a view snapshot or parse its ID. */
export function resolveOccurrence(state: PersonalCalendarState, reference: OccurrenceIdentity): GeneratedOccurrence {
  const identity = occurrenceIdentity(reference.recurrenceSeriesId, reference.originalOccurrenceDate);
  if (identity.id !== reference.id || state.sessions.some(session => session.id === identity.id)) throw new Error('Invalid or colliding occurrence identity.');
  const series = state.recurrence.series.find(series => series.id === identity.recurrenceSeriesId);
  if (!series) throw new Error('This recurring schedule no longer exists.');
  const override = state.recurrence.overrides.find(item => item.id === identity.id);
  if (override?.kind === 'deleted') throw new Error('This occurrence has been deleted.');
  if (override?.kind === 'replacement') return override.session;
  const matches = state.recurrence.revisions.filter(revision => revision.seriesId === series.id).flatMap(revision =>
    expandRecurrence(series, revision, { startDate: identity.originalOccurrenceDate, endDateExclusive: addCalendarDays(identity.originalOccurrenceDate, 1) }).occurrences);
  if (matches.length !== 1) throw new Error('This occurrence is unavailable. Refresh the calendar and try again.');
  return matches[0];
}

export function occurrenceReference(value: { id: string }): OccurrenceIdentity | null {
  if (!('recurrenceSeriesId' in value) || typeof value.recurrenceSeriesId !== 'string'
    || !('originalOccurrenceDate' in value) || typeof value.originalOccurrenceDate !== 'string') return null;
  try {
    const identity = occurrenceIdentity(value.recurrenceSeriesId, value.originalOccurrenceDate);
    return identity.id === value.id ? identity : null;
  } catch { return null; }
}

/** Fixture/standalone records must never receive canonical occurrence actions. */
export function canMutateOccurrence<T extends { id: string }>(value: T, state: PersonalCalendarState): boolean {
  const reference = occurrenceReference(value);
  if (!reference || ('viewOrigin' in value && value.viewOrigin === 'standalone')) return false;
  try {
    const saved = resolveOccurrence(state, reference);
    return 'recurrenceRuleId' in value && value.recurrenceRuleId === saved.recurrenceRuleId
      && 'taskId' in value && value.taskId === saved.taskId;
  } catch { return false; }
}

function withOverride(state: PersonalCalendarState, override: OccurrenceOverride): PersonalCalendarState {
  return { ...state, recurrence: { ...state.recurrence, overrides: [...state.recurrence.overrides.filter(item => item.id !== override.id), override] } };
}
function validated(state: PersonalCalendarState): PersonalCalendarState { return decodeCalendar(JSON.stringify(calendarSnapshot(state))); }
function withoutOccurrence(state: PersonalCalendarState, reference: OccurrenceIdentity): PersonalCalendarState {
  return withOverride(state, { ...occurrenceIdentity(reference.recurrenceSeriesId, reference.originalOccurrenceDate), kind: 'deleted' });
}
function replace(state: PersonalCalendarState, current: GeneratedOccurrence, session: GeneratedOccurrence): PersonalCalendarState {
  return validated(withOverride(state, { ...occurrenceIdentity(current.recurrenceSeriesId, current.originalOccurrenceDate), kind: 'replacement', session }));
}

/** Explicit completion changes status only: never invent actual tracked minutes. */
export function setOccurrenceCompleted(state: PersonalCalendarState, reference: OccurrenceIdentity, completed: boolean, keepOverlap = false): PersonalCalendarState {
  const current = resolveOccurrence(state, reference);
  if (current.status === 'skipped' && current.kind === 'timed') {
    requireOverlapConsent(findSchedulingConflicts(withoutOccurrence(state, reference), [current]), keepOverlap);
  }
  return replace(state, current, { ...current, status: completed ? 'completed' : 'planned' });
}

export function editOccurrence(state: PersonalCalendarState, reference: OccurrenceIdentity, input: OccurrenceEditInput): PersonalCalendarState {
  const current = resolveOccurrence(state, reference);
  if (!input.title.trim() || input.title.trim().length > 160) throw new Error('Enter an occurrence title of at most 160 characters.');
  if (!state.categories.some(category => category.id === input.categoryId)) throw new Error('Choose a category.');
  if (typeof input.notes !== 'string') throw new Error('Enter valid notes.');
  // Reuse standalone exact-minute/DST/interval validation. A temporary tombstone
  // excludes only this identity at BOTH its old and proposed destination.
  const isolated = withoutOccurrence(state, reference);
  const edited = editSession({ ...isolated, sessions: [...isolated.sessions, current] }, current.id,
    { ...input, keepOverlap: current.status === 'skipped' || input.keepOverlap });
  const saved = edited.sessions.find(session => session.id === current.id)!;
  return replace(state, current, { ...saved, ...occurrenceIdentity(current.recurrenceSeriesId, current.originalOccurrenceDate),
    recurrenceRuleId: current.recurrenceRuleId, taskId: current.taskId, title: input.title.trim(), categoryId: input.categoryId, notes: input.notes });
}

export function skipOccurrence(state: PersonalCalendarState, reference: OccurrenceIdentity): PersonalCalendarState {
  const current = resolveOccurrence(state, reference);
  return replace(state, current, { ...current, status: 'skipped' });
}

export function deleteOccurrence(state: PersonalCalendarState, reference: OccurrenceIdentity): PersonalCalendarState {
  resolveOccurrence(state, reference);
  return validated(withoutOccurrence(state, reference));
}
