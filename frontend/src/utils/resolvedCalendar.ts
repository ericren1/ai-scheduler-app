import type { LocalDate, ScheduledSession } from '../types/calendar.ts';
import type { PersonalCalendarState } from '../types/calendarPersistence.ts';
import type { CalendarSessionOrigin, ResolvedCalendarSession, ResolvedCalendarWeek } from '../types/calendarResolved.ts';
import { addCalendarDays, localMidnight, startOfWeek } from './calendarDate.ts';
import { expandRecurrence } from './recurrence.ts';
import { dateInTimeZone } from './zonedDateTime.ts';

export function calendarSessionOrigin(value: { id: string }): CalendarSessionOrigin | undefined {
  if ('viewOrigin' in value && (value.viewOrigin === 'standalone' || value.viewOrigin === 'generated' || value.viewOrigin === 'override')) return value.viewOrigin;
  return undefined;
}

export function isReadOnlyOccurrence(value: { id: string }): boolean {
  return ('viewOrigin' in value && value.viewOrigin !== 'standalone') || 'recurrenceSeriesId' in value;
}

/** Fail closed for derived records, even if an imported standalone ID collides. */
export function canMutateStandaloneSession<T extends { id: string }>(value: T, stored: readonly ScheduledSession[]): boolean {
  return !isReadOnlyOccurrence(value) && !('recurrenceRuleId' in value) && stored.some(session => session.id === value.id);
}

/** Pure, bounded view selection. No storage imports, writes, or task-status gating. */
export function resolveCalendarWeek(state: PersonalCalendarState, week: LocalDate): ResolvedCalendarWeek {
  const firstDate = startOfWeek(week), lastDateExclusive = addCalendarDays(firstDate, 7);
  const start = localMidnight(firstDate), end = localMidnight(lastDateExclusive);
  const intersects = (session: ScheduledSession) => session.kind === 'untimed'
    ? session.date >= firstDate && session.date < lastDateExclusive
    : Date.parse(session.startAt) < end && Date.parse(session.endAt) > start;
  const sessions = new Map<string, ResolvedCalendarSession>();
  const skipped = new Map<string, ResolvedCalendarSession>();
  const issues: ResolvedCalendarWeek['issues'][number][] = [];
  const overrides = new Map(state.recurrence.overrides.map(override => [override.id, override]));
  // Reserve every standalone ID, including records outside this displayed week.
  const standaloneIds = new Set(state.sessions.map(session => session.id));
  for (const session of state.sessions) {
    if (intersects(session)) sessions.set(session.id, { ...session, viewOrigin: 'standalone' });
  }
  function addOccurrence(session: ScheduledSession, origin: 'generated' | 'override') {
    if (!intersects(session)) return;
    if (standaloneIds.has(session.id) || sessions.has(session.id) || skipped.has(session.id)) {
      issues.push({ code: 'identity-collision', id: session.id,
        message: `An occurrence of ${session.title} has a duplicate identity and was not displayed. Stored sessions were preserved.` });
      return;
    }
    const item = { ...session, viewOrigin: origin };
    if (session.status === 'skipped') skipped.set(item.id, item);
    else sessions.set(item.id, item);
  }
  for (const revision of state.recurrence.revisions) {
    const series = state.recurrence.series.find(series => series.id === revision.seriesId);
    if (!series) {
      issues.push({ code: 'resolution-error', id: revision.rule.id, message: 'A recurring schedule has no matching series and could not be displayed.' });
      continue;
    }
    try {
      const timed = revision.rule.kind === 'timed';
      const firstSourceDate = timed ? dateInTimeZone(start, revision.rule.timeZone) : firstDate;
      const lastSourceDate = timed ? dateInTimeZone(end - 1, revision.rule.timeZone) : addCalendarDays(lastDateExclusive, -1);
      // Same-day/overnight source starts only: include the preceding civil date.
      const paddedStart = timed ? addCalendarDays(firstSourceDate, -1) : firstDate;
      const startDate = paddedStart < '1970-01-01' ? '1970-01-01' : paddedStart;
      const endDateExclusive = timed ? addCalendarDays(lastSourceDate, 1) : lastDateExclusive;
      if (startDate >= endDateExclusive) continue;
      const expansion = expandRecurrence(series, revision, { startDate, endDateExclusive });
      for (const occurrence of expansion.occurrences) {
        // Apply replacement/deletion precedence BEFORE range filtering. A moved
        // occurrence must not leave a ghost at its original date.
        if (!overrides.has(occurrence.id)) addOccurrence(occurrence, 'generated');
      }
      for (const issue of expansion.issues) {
        if (!overrides.has(issue.id) && issue.localDate >= firstSourceDate && issue.localDate <= lastSourceDate) issues.push(issue);
      }
    } catch (failure) {
      issues.push({ code: 'resolution-error', id: revision.rule.id,
        message: `${revision.template.title} could not be displayed: ${failure instanceof Error ? failure.message : 'invalid recurrence data'}` });
    }
  }
  // Query destinations independently of source expansion. This includes moved
  // snapshots from another week and history outside a revision's current range.
  for (const override of overrides.values()) {
    if (override.kind === 'replacement') addOccurrence(override.session, 'override');
  }
  return { records: { tasks: state.tasks, categories: state.categories, events: state.events, sessions: [...sessions.values()] },
    issues, skippedOccurrences: [...skipped.values()] };
}
