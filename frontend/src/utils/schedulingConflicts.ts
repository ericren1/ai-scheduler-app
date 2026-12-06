import type { RecurrenceCollections } from '../types/recurrence.ts';
import type { CalendarRecords, TimedActivity } from './calendarView.ts';
import { getTimedActivities } from './calendarView.ts';
import { addCalendarDays, localMidnight, plannedDurationMinutes, startOfWeek, toLocalDate } from './calendarDate.ts';
import { resolveCalendarWeek } from './resolvedCalendar.ts';
import { emptyRecurrenceCollections } from './recurrenceStorage.ts';

export interface SchedulingConflict {
  candidateId: string; activityId: string; title: string; startAt: string; endAt: string;
}
type SchedulingRecords = CalendarRecords & { recurrence?: RecurrenceCollections };
type Interval = { id: string; startAt: string; endAt: string };
const active = (activity: TimedActivity) => !('status' in activity) || activity.status !== 'skipped';

/** Query logical activities, not lane positions. The resolver is the single
 * expansion/override path; deleted/skipped recurrence is already excluded there. */
export function collectConflictActivities(records: SchedulingRecords, startAt: string, endAt: string): TimedActivity[] {
  plannedDurationMinutes(startAt, endAt);
  const start = Date.parse(startAt), end = Date.parse(endAt);
  const recurrence = records.recurrence ?? emptyRecurrenceCollections();
  if (!recurrence.series.length && !recurrence.overrides.length) return getTimedActivities(records).filter(active);
  const found = new Map<string, TimedActivity>();
  for (let week = startOfWeek(toLocalDate(new Date(start))); localMidnight(week) < end; week = addCalendarDays(week, 7)) {
    const resolved = resolveCalendarWeek({ ...records, recurrence }, week);
    if (resolved.issues.some(issue => issue.code === 'identity-collision' || issue.code === 'resolution-error')) throw new Error('Some recurring activities could not be checked. Resolve the calendar notices before scheduling here.');
    for (const activity of getTimedActivities(resolved.records).filter(active)) {
      if (Date.parse(activity.startAt) < end && Date.parse(activity.endAt) > start) found.set(`${'status' in activity ? 'session' : 'event'}:${activity.id}`, activity);
    }
  }
  return [...found.values()];
}

export function findSchedulingConflicts(records: SchedulingRecords, candidates: readonly Interval[]): SchedulingConflict[] {
  if (!candidates.length) return [];
  for (const candidate of candidates) plannedDurationMinutes(candidate.startAt, candidate.endAt);
  const start = new Date(Math.min(...candidates.map(item => Date.parse(item.startAt)))).toISOString();
  const end = new Date(Math.max(...candidates.map(item => Date.parse(item.endAt)))).toISOString();
  const activities = collectConflictActivities(records, start, end);
  return candidates.flatMap(candidate => activities.filter(activity => Date.parse(activity.startAt) < Date.parse(candidate.endAt)
    && Date.parse(activity.endAt) > Date.parse(candidate.startAt)).map(activity => ({ candidateId: candidate.id, activityId: activity.id,
      title: activity.title, startAt: activity.startAt, endAt: activity.endAt })));
}

export function requireOverlapConsent(conflicts: readonly SchedulingConflict[], keepOverlap = false): void {
  if (conflicts.length && !keepOverlap) throw new Error(`Overlaps ${[...new Set(conflicts.map(item => item.title))].slice(0, 5).join(', ')}. Change the times or explicitly keep the overlap.`);
}
