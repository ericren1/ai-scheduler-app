import type { LocalDate, RecurrenceRule, ScheduledSession, Timestamp, Weekday } from './calendar.ts';

export type RepeatedTimePolicy = 'earlier' | 'later';

/** Restrict the reserved calendar contract without changing existing entities. */
type RuleBase = Omit<RecurrenceRule, 'frequency' | 'weekdays' | 'end' | 'localStartTime'> & {
  end?: { kind: 'until'; date: LocalDate };
};
type Pattern = { frequency: 'daily'; weekdays?: never }
  | { frequency: 'weekly'; weekdays: Weekday[] };
type Timing = { kind: 'untimed'; localStartTime?: never; localEndTime?: never; endDayOffset?: never; dst?: never }
  | { kind: 'timed'; localStartTime: string; localEndTime: string; endDayOffset: 0 | 1;
    dst: { nonexistent: 'omit'; repeated: RepeatedTimePolicy } };

export type SupportedRecurrenceRule = RuleBase & Pattern & Timing;

/** Canonical task association. Task status never implicitly controls a series. */
export interface RecurringSeries {
  id: string;
  taskId: string;
}

/** A versioned rule/template, applicable to original dates in [from, until). */
export interface RecurrenceRevision {
  seriesId: string;
  rule: SupportedRecurrenceRule;
  effectiveFrom: LocalDate;
  effectiveUntil?: LocalDate;
  template: Pick<ScheduledSession, 'title' | 'categoryId' | 'notes'>;
}

export interface OccurrenceIdentity {
  id: string;
  recurrenceSeriesId: string;
  /** Source-zone date before any move. Never derive identity from current times. */
  originalOccurrenceDate: LocalDate;
}

export type GeneratedOccurrence = ScheduledSession & OccurrenceIdentity & { recurrenceRuleId: string; taskId: string };

/** Persist explicit snapshots/tombstones; applying them to a view is a later increment. */
export type OccurrenceOverride = OccurrenceIdentity & (
  { kind: 'replacement'; session: GeneratedOccurrence }
  | { kind: 'deleted' }
);

/** Persist definitions and explicit exceptions, never disposable expanded sessions. */
export interface RecurrenceCollections {
  series: readonly RecurringSeries[];
  revisions: readonly RecurrenceRevision[];
  overrides: readonly OccurrenceOverride[];
}

/** Source-series civil dates, start inclusive and end exclusive; not display dates. */
export interface RecurrenceRange {
  startDate: LocalDate;
  endDateExclusive: LocalDate;
}

export interface RecurrenceIssue extends OccurrenceIdentity {
  code: 'nonexistent-local-time' | 'invalid-resolved-interval';
  timeZone: string;
  endpoint?: 'start' | 'end';
  localDate: LocalDate;
  localTime?: string;
  message: string;
}

export interface RecurrenceExpansion {
  occurrences: GeneratedOccurrence[];
  /** Must be surfaced by future consumers, never silently discard gap warnings. */
  issues: RecurrenceIssue[];
}

export type ZonedDateTimeResolution =
  | { kind: 'unique'; timestamp: Timestamp; candidates: readonly Timestamp[] }
  | { kind: 'ambiguous'; timestamp: Timestamp; candidates: readonly Timestamp[]; repeated: RepeatedTimePolicy }
  | { kind: 'nonexistent'; date: LocalDate; time: string; timeZone: string };
