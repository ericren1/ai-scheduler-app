import type { LocalDate } from '../types/calendar.ts';
import type { RepeatedTimePolicy, ZonedDateTimeResolution } from '../types/recurrence.ts';
import { addCalendarDays } from './calendarDate.ts';

const formatterCache = new Map<string, Intl.DateTimeFormat>();
const offsetCache = new Map<string, readonly number[]>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  if (typeof timeZone !== 'string' || !timeZone || timeZone !== timeZone.trim() || /^[+-]/.test(timeZone)) throw new RangeError('Expected a named IANA timezone.');
  let value = formatterCache.get(timeZone);
  if (!value) {
    value = new Intl.DateTimeFormat('en-CA', { timeZone, calendar: 'iso8601', numberingSystem: 'latn',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    if (formatterCache.size >= 32) formatterCache.delete(formatterCache.keys().next().value!);
    formatterCache.set(timeZone, value);
  }
  return value;
}

export function validateTimeZone(timeZone: string): void { formatter(timeZone); }

/** Modern scheduling dates; historical pre-1970 timezone reconstruction is excluded. */
export function validateRecurrenceDate(date: LocalDate): void {
  if (typeof date !== 'string') throw new RangeError('Expected a recurrence civil date string.');
  addCalendarDays(date, 0);
  if (date < '1970-01-01') throw new RangeError('Recurrence dates must be on or after 1970-01-01.');
}

export function validateRecurrenceClock(time: string): void {
  if (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new RangeError('Expected HH:mm local time.');
}

function wallClock(value: number, format: Intl.DateTimeFormat): string {
  const parts = Object.fromEntries(format.formatToParts(value).map(part => [part.type, part.value]));
  return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

/** Convert an instant to a civil date in an explicit zone, never the device zone. */
export function dateInTimeZone(instant: number, timeZone: string): LocalDate {
  if (!Number.isFinite(instant) || !Number.isFinite(new Date(instant).getTime())) throw new RangeError('Expected a valid instant.');
  const date = wallClock(instant, formatter(timeZone)).slice(0, 10);
  addCalendarDays(date, 0);
  return date;
}

/** Nearby offsets are shared by all minute-level resolutions for this source date. */
function offsets(date: LocalDate, timeZone: string, format: Intl.DateTimeFormat): readonly number[] {
  const key = `${timeZone}:${date}`;
  const cached = offsetCache.get(key);
  if (cached) return cached;
  const anchor = Date.parse(`${date}T12:00:00Z`);
  const values = new Set<number>();
  // Include both sides of ordinary/fractional-hour transitions and date-line jumps.
  for (let hours = -48; hours <= 48; hours += 6) {
    const instant = anchor + hours * 3_600_000;
    const offset = Date.parse(`${wallClock(instant, format)}Z`) - instant;
    if (Number.isFinite(offset)) values.add(offset);
  }
  const result = [...values];
  if (offsetCache.size >= 128) offsetCache.delete(offsetCache.keys().next().value!);
  offsetCache.set(key, result);
  return result;
}

/** Never uses the device timezone or JS's implicit normalization of missing times. */
export function resolveZonedDateTime(date: LocalDate, time: string, timeZone: string, repeated: RepeatedTimePolicy = 'earlier'): ZonedDateTimeResolution {
  validateRecurrenceDate(date); validateRecurrenceClock(time);
  if (repeated !== 'earlier' && repeated !== 'later') throw new RangeError('Choose earlier or later for repeated local times.');
  const format = formatter(timeZone);
  const wall = `${date}T${time}:00`;
  const anchor = Date.parse(`${wall}Z`);
  const candidates = [...new Set(offsets(date, timeZone, format).map(offset => anchor - offset)
    .filter(instant => wallClock(instant, format) === wall))].sort((a, b) => a - b).map(instant => new Date(instant).toISOString());
  if (!candidates.length) return { kind: 'nonexistent', date, time, timeZone };
  if (candidates.some(timestamp => !/^\d{4}-/.test(timestamp))) throw new RangeError('Resolved instant is outside the calendar timestamp year range.');
  if (candidates.length === 1) return { kind: 'unique', timestamp: candidates[0], candidates };
  return { kind: 'ambiguous', timestamp: repeated === 'earlier' ? candidates[0] : candidates[candidates.length - 1], candidates, repeated };
}
