import type { Task, ScheduledSession } from './calendar.ts';
import type { RecurrenceCollections } from './recurrence.ts';
import type { CalendarRecords } from '../utils/calendarView.ts';

/** Existing rendering contracts stay separate from the complete persisted state. */
export interface PersonalCalendarState extends CalendarRecords {
  recurrence: RecurrenceCollections;
}

export interface CalendarSnapshotV2 {
  version: 2;
  tasks: readonly Task[];
  /** Standalone sessions only; occurrence snapshots belong in recurrence.overrides. */
  sessions: readonly ScheduledSession[];
  recurrence: RecurrenceCollections;
}
