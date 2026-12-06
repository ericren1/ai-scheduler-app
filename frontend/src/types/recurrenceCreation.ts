import type { LocalDate, Weekday } from './calendar.ts';
import type { RepeatedTimePolicy, RecurrenceIssue } from './recurrence.ts';
import type { SessionInput } from '../utils/manualScheduler.ts';
import type { SchedulingConflict } from '../utils/schedulingConflicts.ts';

export type RepeatPattern = 'none' | 'daily' | 'weekly' | 'weekdays';
export interface RepeatSelection {
  pattern: RepeatPattern; weekdays: Weekday[]; until: string; repeated: RepeatedTimePolicy;
}
export interface RecurrenceCreationInput {
  seriesId: string; ruleId: string; taskId: string;
  pattern: Exclude<RepeatPattern, 'none'>; weekdays?: Weekday[];
  startDate: LocalDate; until?: LocalDate; timeZone: string;
  kind: 'timed' | 'untimed'; placement: 'fixed' | 'flexible';
  localStartTime?: string; localEndTime?: string; endDayOffset?: 0 | 1; repeated: RepeatedTimePolicy;
  keepOverlap?: boolean;
  convertSessionId?: string; conversionConfirmed?: boolean; firstSession?: SessionInput;
}
export interface RecurrenceCreationPreview {
  fromDate: LocalDate; throughDate: LocalDate; timeZone: string;
  occurrenceCount: number; conflicts: readonly SchedulingConflict[]; issues: readonly RecurrenceIssue[];
}
