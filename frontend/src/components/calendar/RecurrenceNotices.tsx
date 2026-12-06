import type { CalendarResolutionIssue, ResolvedCalendarSession } from '../../types/calendarResolved.ts';
import { formatCalendarDate, formatTime, toLocalDate } from '../../utils/calendarDate.ts';
import ActivityDetails from './ActivityDetails.tsx';

export default function RecurrenceNotices({ issues, skipped, onSessionEdited }: {
  issues: readonly CalendarResolutionIssue[]; skipped: readonly ResolvedCalendarSession[];
  onSessionEdited?: (date: string) => void;
}) {
  if (!issues.length && !skipped.length) return null;
  return <section className="recurrence-notices" aria-label="Calendar notices">
    {issues.length > 0 && <details><summary><span role="status">{issues.length} calendar {issues.length === 1 ? 'notice' : 'notices'}</span></summary>
      <ul tabIndex={0}>{issues.map((issue, index) => <li key={`${issue.id}-${issue.code}-${index}`}>{issue.message}</li>)}</ul>
    </details>}
    {skipped.length > 0 && <details><summary>{skipped.length} skipped {skipped.length === 1 ? 'occurrence' : 'occurrences'}</summary>
      <ul tabIndex={0}>{skipped.map(session => <li key={session.id}><strong>{session.title}</strong> — {formatCalendarDate(session.kind === 'untimed' ? session.date : toLocalDate(new Date(session.startAt)), { month: 'short', day: 'numeric' })}
        {session.kind === 'timed' && `, ${formatTime(session.startAt)}–${formatTime(session.endAt)}`} · Skipped
        <button popoverTarget={`skipped-${session.id}`} aria-label={`View skipped occurrence: ${session.title}`}>View</button>
        <ActivityDetails activity={session} instanceKey={`skipped-${session.id}`} onSessionEdited={onSessionEdited} /></li>)}</ul>
    </details>}
  </section>;
}
