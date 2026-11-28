import type { RecurringSeries, RecurrenceRevision, RecurrenceRange, RecurrenceExpansion, GeneratedOccurrence } from '../types/recurrence.ts';
import { addCalendarDays, startOfWeek } from './calendarDate.ts';
import { occurrenceIdentity, validateRecurrenceId } from './recurrenceIdentity.ts';
import { resolveZonedDateTime, validateRecurrenceClock, validateRecurrenceDate, validateTimeZone } from './zonedDateTime.ts';

export const MAX_RECURRENCE_RANGE_DAYS = 366;
const DAY_MS = 86_400_000;
const ordinal = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;

export function validateRecurrence(series: RecurringSeries, revision: RecurrenceRevision): void {
  validateRecurrenceId(series.id); validateRecurrenceId(series.taskId);
  if (revision.seriesId !== series.id) throw new RangeError('Revision does not belong to this series.');
  const rule = revision.rule;
  validateRecurrenceId(rule.id); validateRecurrenceDate(rule.startDate); validateTimeZone(rule.timeZone);
  if (!Number.isSafeInteger(rule.interval) || rule.interval < 1) throw new RangeError('Recurrence interval must be a positive safe integer.');
  if (rule.frequency !== 'daily' && rule.frequency !== 'weekly') throw new RangeError('Only daily and weekly recurrence is supported.');
  if (rule.frequency === 'daily' && rule.weekdays !== undefined) throw new RangeError('Use weekly recurrence for selected weekdays.');
  if (rule.frequency === 'weekly' && (!Array.isArray(rule.weekdays) || !rule.weekdays.length
    || rule.weekdays.some(day => !Number.isInteger(day) || day < 1 || day > 7) || new Set(rule.weekdays).size !== rule.weekdays.length)) throw new RangeError('Choose unique ISO weekdays from 1 to 7.');
  if (rule.placement !== 'fixed' && rule.placement !== 'flexible') throw new RangeError('Choose fixed or flexible placement.');
  if (rule.end !== undefined) {
    if (rule.end.kind !== 'until') throw new RangeError('Only date-based recurrence endings are supported.');
    validateRecurrenceDate(rule.end.date);
    if (rule.end.date < rule.startDate) throw new RangeError('Recurrence end date precedes its start.');
  }
  if (rule.excludedDates !== undefined) {
    if (!Array.isArray(rule.excludedDates)) throw new RangeError('Expected excluded dates.');
    rule.excludedDates.forEach(validateRecurrenceDate);
  }
  validateRecurrenceDate(revision.effectiveFrom);
  if (revision.effectiveFrom < rule.startDate) throw new RangeError('Revision starts before its recurrence anchor.');
  if (revision.effectiveUntil !== undefined) {
    validateRecurrenceDate(revision.effectiveUntil);
    if (revision.effectiveUntil <= revision.effectiveFrom) throw new RangeError('Revision end must follow its start.');
  }
  if (!revision.template || typeof revision.template.title !== 'string' || !revision.template.title.trim() || revision.template.title.length > 160
    || (revision.template.notes !== undefined && typeof revision.template.notes !== 'string')
    || (revision.template.categoryId !== undefined && (typeof revision.template.categoryId !== 'string' || !revision.template.categoryId.trim()))) throw new RangeError('Invalid recurring activity template.');
  if (rule.kind === 'timed') {
    validateRecurrenceClock(rule.localStartTime); validateRecurrenceClock(rule.localEndTime);
    if (rule.endDayOffset !== 0 && rule.endDayOffset !== 1) throw new RangeError('Recurring sessions support same-day or overnight endpoints only.');
    const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));
    const duration = rule.endDayOffset * 1440 + minutes(rule.localEndTime) - minutes(rule.localStartTime);
    if (duration <= 0 || duration > 1440) throw new RangeError('Recurring wall-clock duration must be greater than zero and at most 24 hours.');
    if (rule.dst?.nonexistent !== 'omit' || !['earlier', 'later'].includes(rule.dst.repeated)) throw new RangeError('Specify omit for nonexistent times and earlier/later for repeated times.');
  } else if (rule.kind !== 'untimed' || rule.localStartTime !== undefined || rule.localEndTime !== undefined || rule.endDayOffset !== undefined || rule.dst !== undefined) {
    throw new RangeError('Untimed recurrence cannot contain timing fields.');
  }
}

/** Pure, source-date expansion of one revision. No storage, task-status checks, or mutations. */
export function expandRecurrence(series: RecurringSeries, revision: RecurrenceRevision, range: RecurrenceRange): RecurrenceExpansion {
  validateRecurrence(series, revision);
  validateRecurrenceDate(range.startDate); validateRecurrenceDate(range.endDateExclusive);
  const days = ordinal(range.endDateExclusive) - ordinal(range.startDate);
  if (days < 0 || days > MAX_RECURRENCE_RANGE_DAYS) throw new RangeError(`Request an ordered range of at most ${MAX_RECURRENCE_RANGE_DAYS} days.`);
  const result: RecurrenceExpansion = { occurrences: [], issues: [] };
  const rule = revision.rule;
  const exclusions = new Set(rule.excludedDates ?? []);
  const start = [range.startDate, rule.startDate, revision.effectiveFrom].sort().at(-1)!;
  const end = [range.endDateExclusive, revision.effectiveUntil ?? range.endDateExclusive].sort()[0];
  const firstWeek = ordinal(startOfWeek(rule.startDate));
  // Work is bounded by the requested dates, never by the age/length of a series.
  for (let date = start; date < end; date = addCalendarDays(date, 1)) {
    if (rule.end && date > rule.end.date) break;
    if (exclusions.has(date)) continue;
    const weekday = ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
    const matches = rule.frequency === 'daily' ? (ordinal(date) - ordinal(rule.startDate)) % rule.interval === 0
      : ((ordinal(startOfWeek(date)) - firstWeek) / 7) % rule.interval === 0 && rule.weekdays.includes(weekday as 1 | 2 | 3 | 4 | 5 | 6 | 7);
    if (!matches) continue;
    const identity = occurrenceIdentity(series.id, date);
    const base = { title: revision.template.title,
      ...(revision.template.categoryId === undefined ? {} : { categoryId: revision.template.categoryId }),
      ...(revision.template.notes === undefined ? {} : { notes: revision.template.notes }),
      ...identity, taskId: series.taskId, recurrenceRuleId: rule.id,
      placement: rule.placement, status: 'planned' as const, finalized: false };
    if (rule.kind === 'untimed') {
      result.occurrences.push({ ...base, kind: 'untimed', date });
      continue;
    }
    const endDate = addCalendarDays(date, rule.endDayOffset);
    const startTime = resolveZonedDateTime(date, rule.localStartTime, rule.timeZone, rule.dst.repeated);
    const endTime = resolveZonedDateTime(endDate, rule.localEndTime, rule.timeZone, rule.dst.repeated);
    if (startTime.kind === 'nonexistent' || endTime.kind === 'nonexistent') {
      for (const [endpoint, resolution] of [['start', startTime], ['end', endTime]] as const) {
        if (resolution.kind === 'nonexistent') result.issues.push({ ...identity, code: 'nonexistent-local-time', endpoint,
          timeZone: rule.timeZone, localDate: resolution.date, localTime: resolution.time,
          message: `${revision.template.title}: ${resolution.date} ${resolution.time} does not exist in ${rule.timeZone}; this occurrence was not placed. Reschedule this occurrence explicitly.` });
      }
      continue;
    }
    if (Date.parse(endTime.timestamp) <= Date.parse(startTime.timestamp)) {
      result.issues.push({ ...identity, code: 'invalid-resolved-interval', timeZone: rule.timeZone, localDate: date,
        message: `${revision.template.title}: the timezone transition produced a non-positive interval; this occurrence was not placed.` });
      continue;
    }
    const occurrence: GeneratedOccurrence = { ...base, kind: 'timed', startAt: startTime.timestamp, endAt: endTime.timestamp };
    result.occurrences.push(occurrence);
  }
  return result;
}
