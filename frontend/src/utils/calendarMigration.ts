import type { CalendarSnapshotV2, PersonalCalendarState } from '../types/calendarPersistence.ts';
import type { CalendarRecords } from './calendarView.ts';
import type { RecurrenceCollections } from '../types/recurrence.ts';
import { emptyCalendar } from '../data/calendarDefaults.ts';
import { object, readSession, readTask } from './calendarValidation.ts';
import { decodeRecurrence, emptyRecurrenceCollections } from './recurrenceStorage.ts';

export function emptyPersonalCalendar(): PersonalCalendarState {
  return { ...emptyCalendar(), recurrence: emptyRecurrenceCollections() };
}

/** Read-only conversion. The original v1 bytes are never rewritten or deleted. */
export function decodeCalendar(raw: string): PersonalCalendarState {
  const value = object(JSON.parse(raw), 'calendar data');
  if ((value.version !== 1 && value.version !== 2) || !Array.isArray(value.tasks) || !Array.isArray(value.sessions)) throw new Error('Unsupported calendar data.');
  if (value.version === 1 && value.recurrence !== undefined) throw new Error('Recurrence data requires calendar schema version 2.');
  const defaults = emptyPersonalCalendar();
  const tasks = value.tasks.map(task => readTask(task, defaults.categories, value.version as 1 | 2));
  if (new Set(tasks.map(task => task.id)).size !== tasks.length) throw new Error('Duplicate saved task ID.');
  for (const task of tasks) {
    if (task.prerequisiteTaskIds?.some(id => !tasks.some(task => task.id === id))) throw new Error('Task references an unknown prerequisite.');
    if (value.version === 1 && task.recurrenceRuleId) throw new Error('Legacy recurrence references cannot be migrated without definitions.');
  }
  const sessions = value.sessions.map(rawSession => {
    const saved = object(rawSession, 'standalone session');
    if (saved.recurrenceSeriesId !== undefined || saved.recurrenceRuleId !== undefined || saved.originalOccurrenceDate !== undefined) throw new Error('Recurring occurrence snapshots must be stored as overrides with definitions.');
    return readSession(saved, tasks, defaults.categories);
  });
  const sessionIds = new Set(sessions.map(session => session.id));
  if (sessionIds.size !== sessions.length) throw new Error('Duplicate saved session ID.');
  const recurrence = value.version === 1 ? emptyRecurrenceCollections() : decodeRecurrence(value.recurrence, tasks, defaults.categories, sessionIds);
  return { ...defaults, tasks, sessions, recurrence };
}

/** Canonical v2 DTO. Legacy callers may construct an empty-recurrence export. */
export function calendarSnapshot(records: CalendarRecords & { recurrence?: RecurrenceCollections }): CalendarSnapshotV2 {
  const validated = decodeCalendar(JSON.stringify({ version: 2, tasks: records.tasks, sessions: records.sessions,
    recurrence: records.recurrence === undefined ? emptyRecurrenceCollections() : records.recurrence }));
  return { version: 2, tasks: validated.tasks, sessions: validated.sessions, recurrence: validated.recurrence };
}
