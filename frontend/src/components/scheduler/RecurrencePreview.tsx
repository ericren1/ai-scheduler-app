import type { RecurrenceCreationPreview } from '../../types/recurrenceCreation.ts';
import { formatCalendarDate, formatTime } from '../../utils/calendarDate.ts';

export default function RecurrencePreview({ preview, error }: { preview: RecurrenceCreationPreview | null; error: string }) {
  return <section className="recurrence-preview" aria-label="Eight-week recurrence preview">
    <h3>Eight-week preview</h3>
    {preview ? <>
      <p>{preview.occurrenceCount} occurrences · {formatCalendarDate(preview.fromDate, { month: 'short', day: 'numeric', year: 'numeric' })}–{formatCalendarDate(preview.throughDate, { month: 'short', day: 'numeric', year: 'numeric' })} · {preview.timeZone}</p>
      <p role="status">{preview.conflicts.length ? `${preview.conflicts.length} overlapping activity pairs found.` : 'No timed overlaps found in this preview.'}</p>
      {preview.conflicts.length > 0 && <ul tabIndex={0}>{preview.conflicts.slice(0, 8).map((conflict, index) => <li key={`${conflict.candidateId}-${conflict.activityId}-${index}`}>{conflict.title} · {new Date(conflict.startAt).toLocaleDateString()} · {formatTime(conflict.startAt)}–{formatTime(conflict.endAt)}</li>)}{preview.conflicts.length > 8 && <li>And {preview.conflicts.length - 8} more overlap pairs.</li>}</ul>}
      {preview.issues.length > 0 && <details><summary>{preview.issues.length} local-time notices</summary><ul tabIndex={0}>{preview.issues.map((issue, index) => <li key={`${issue.id}-${index}`}>{issue.message}</li>)}</ul></details>}
    </> : <p>{error || 'Complete the schedule to see its preview.'}</p>}
    <p>Only the eight weeks beginning on the first date are checked. Later occurrences may still conflict.</p>
  </section>;
}
