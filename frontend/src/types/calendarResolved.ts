import type { ScheduledSession } from './calendar.ts';
import type { RecurrenceIssue } from './recurrence.ts';
import type { CalendarRecords } from '../utils/calendarView.ts';

/** View-only provenance. Never persisted with canonical personal records. */
export type CalendarSessionOrigin = 'standalone' | 'generated' | 'override';
export type ResolvedCalendarSession = ScheduledSession & { viewOrigin: CalendarSessionOrigin };
export interface ResolvedCalendarRecords extends CalendarRecords {
  sessions: readonly ResolvedCalendarSession[];
}
export type CalendarResolutionIssue = RecurrenceIssue | {
  code: 'identity-collision' | 'resolution-error'; id: string; message: string;
};
export interface ResolvedCalendarWeek {
  records: ResolvedCalendarRecords;
  issues: readonly CalendarResolutionIssue[];
  /** Skipped history is separate from ordinary scheduled activities. */
  skippedOccurrences: readonly ResolvedCalendarSession[];
}
