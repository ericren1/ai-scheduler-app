import type { LocalDate } from '../types/calendar.ts';
import type { OccurrenceIdentity } from '../types/recurrence.ts';
import { addCalendarDays } from './calendarDate.ts';

export function validateRecurrenceId(id: string): void {
  if (typeof id !== 'string' || !id.trim() || id !== id.trim() || id.length > 128) throw new RangeError('Expected a nonempty recurrence ID of at most 128 characters without surrounding whitespace.');
}

export function occurrenceIdentity(seriesId: string, originalOccurrenceDate: LocalDate): OccurrenceIdentity {
  validateRecurrenceId(seriesId);
  if (typeof originalOccurrenceDate !== 'string') throw new RangeError('Expected an original occurrence civil date string.');
  addCalendarDays(originalOccurrenceDate, 0);
  // Encode the series component so delimiters cannot produce colliding keys.
  return { id: `occurrence:${encodeURIComponent(seriesId)}:${originalOccurrenceDate}`,
    recurrenceSeriesId: seriesId, originalOccurrenceDate };
}
