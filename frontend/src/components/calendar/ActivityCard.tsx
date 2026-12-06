import type { CSSProperties } from 'react';
import { useState } from 'react';
import type { TimedActivity } from '../../utils/calendarView.ts';
import { formatTime } from '../../utils/calendarDate.ts';
import { useCalendar } from '../../state/CalendarContext.ts';
import { calendarSessionOrigin, canMutateStandaloneSession, isReadOnlyOccurrence } from '../../utils/resolvedCalendar.ts';

export default function ActivityCard({ activity, color, style, height, instanceKey, onSessionEdited }: {
  activity: TimedActivity; color: string; style: CSSProperties; height: number; instanceKey: string; onSessionEdited?: (date: string) => void;
}) {
  const { records, completeSession, requestSessionEdit, requestSessionDelete } = useCalendar();
  const [error, setError] = useState('');
  const readOnly = isReadOnlyOccurrence(activity);
  const personalSession = 'status' in activity && canMutateStandaloneSession(activity, records.sessions);
  const status = 'status' in activity ? activity.status : activity.commitment;
  const completed = status === 'completed';
  const time = `${formatTime(activity.startAt)} – ${formatTime(activity.endAt)}`;
  const placement = 'placement' in activity ? activity.placement : activity.commitment;
  const description = `${activity.title}. ${time}. ${status}. ${placement}.${readOnly ? ' Read-only.' : ''}${activity.notes ? ` ${activity.notes}` : ''}`;
  return <article className={`activity-card ${completed ? 'is-completed' : ''}`}
    data-session-origin={calendarSessionOrigin(activity)} data-read-only={readOnly || undefined}
    style={{ ...style, '--category-color': color } as CSSProperties}>
    <strong className={height >= 64 ? 'activity-title-wrap' : ''}>{completed && <span className="completion-mark" aria-hidden="true">✓ </span>}{activity.title}</strong>
    {height >= 48 && <span>{time}</span>}
    {height >= 78 && <span>{status} · {placement}{readOnly ? ' · Read-only' : ''}</span>}
    <button className="activity-inspect" aria-label={description} title={description} popoverTarget={instanceKey}>
      <span className="sr-only">View activity details</span>
    </button>
    <div id={instanceKey} popover="auto" className="activity-details" role="dialog" aria-label={activity.title}>
      <h3>{activity.title}</h3><p>{time}</p><p>{status} · {placement}</p>
      {readOnly && <p className="occurrence-read-only">Read-only. Changes to this occurrence are not available yet.</p>}
      {'actualTrackedMinutes' in activity && <p>Actual tracked: {activity.actualTrackedMinutes} minutes</p>}
      <p>{activity.notes}</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      {personalSession && <button onClick={() => { try { completeSession(activity.id, !completed); setError(''); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save completion.'); } }}>{completed ? 'Mark planned' : 'Mark completed'}</button>}
      {personalSession && <button onClick={event => {
        (event.currentTarget.closest('[popover]') as HTMLElement | null)?.hidePopover();
        requestSessionEdit(activity.id, onSessionEdited);
      }}>Edit session</button>}
      {personalSession && <button className="danger-text" onClick={event => {
        (event.currentTarget.closest('[popover]') as HTMLElement | null)?.hidePopover();
        requestSessionDelete(activity.id);
      }}>Delete session</button>}
      <button popoverTarget={instanceKey} popoverTargetAction="hide">Close</button>
    </div>
  </article>;
}
