import { useState } from 'react';
import type { CSSProperties } from 'react';
import type { CalendarEvent, ScheduledSession } from '../../types/calendar.ts';
import { useCalendar } from '../../state/CalendarContext.ts';
import { canMutateStandaloneSession } from '../../utils/resolvedCalendar.ts';
import { canMutateOccurrence, occurrenceReference } from '../../utils/occurrenceActions.ts';
import { categoryColor } from '../../utils/calendarView.ts';
import { formatCalendarDate, formatTime, toLocalDate } from '../../utils/calendarDate.ts';
import Icon from '../ui/Icon.tsx';

/** One inspection/action surface for timed cards, untimed rows, and skip history. */
export default function ActivityDetails({ activity, instanceKey, onSessionEdited }: {
  activity: ScheduledSession | CalendarEvent; instanceKey: string; onSessionEdited?: (date: string) => void;
}) {
  const { records, completeSession, requestSessionEdit, requestSessionDelete, completeOccurrence, requestOccurrenceEdit, requestOccurrenceAction } = useCalendar();
  const [error, setError] = useState('');
  const [keepOverlap, setKeepOverlap] = useState(false);
  const reference = canMutateOccurrence(activity, records) ? occurrenceReference(activity) : null;
  const standalone = 'status' in activity && canMutateStandaloneSession(activity, records.sessions);
  const actionable = Boolean(reference || standalone);
  const completed = 'status' in activity && activity.status === 'completed';
  const skipped = 'status' in activity && activity.status === 'skipped';
  const date = activity.kind === 'timed' ? toLocalDate(new Date(activity.startAt)) : activity.kind === 'untimed' ? activity.date : activity.startDate;
  const categoryId = activity.categoryId ?? ('taskId' in activity ? records.tasks.find(task => task.id === activity.taskId)?.categoryId : undefined);
  const category = records.categories.find(category => category.id === categoryId);
  function closeForDialog() {
    document.getElementById(instanceKey)?.hidePopover();
    [...document.querySelectorAll<HTMLElement>('[popovertarget]')].find(element => element.getAttribute('popovertarget') === instanceKey)?.focus();
  }
  function run(action: () => void) {
    try { action(); setError(''); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not save this change.'); }
  }
  return <div id={instanceKey} popover="auto" className="activity-details" role="dialog" aria-label={activity.title}
    style={{ '--category-color': categoryColor(activity, records) } as CSSProperties}>
    <div className="activity-detail-topline"><span className="detail-category"><i aria-hidden="true" />{category?.name ?? 'Activity'}</span><button className="detail-close" aria-label="Close activity details" popoverTarget={instanceKey} popoverTargetAction="hide"><Icon name="close" /><span className="sr-only">Close</span></button></div>
    <h3>{activity.title}</h3>
    <p className="activity-detail-date">{formatCalendarDate(date, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })}</p>
    <p className="activity-detail-time">{activity.kind === 'timed' ? `${formatTime(activity.startAt)} – ${formatTime(activity.endAt)}${toLocalDate(new Date(activity.endAt)) !== date ? ` · ends ${formatCalendarDate(toLocalDate(new Date(activity.endAt)), { month: 'short', day: 'numeric' })}` : ''}` : activity.kind === 'untimed' ? 'Untimed assignment' : 'All-day event'}</p>
    <div className="activity-facts"><span className={completed ? 'status-completed' : ''}>{'status' in activity ? activity.status : activity.commitment}</span><span>{'placement' in activity ? activity.placement : activity.commitment}</span></div>
    {reference && <div className="occurrence-scope">Recurring session <span>This occurrence</span></div>}
    {!actionable && <p className="occurrence-read-only">Read-only preview</p>}
    {activity.notes && <p className="activity-notes">{activity.notes}</p>}
    {'actualTrackedMinutes' in activity && activity.actualTrackedMinutes !== undefined && <p>Actual tracked: {activity.actualTrackedMinutes} minutes</p>}
    {error && <p className="form-error" role="alert">{error}</p>}
    {skipped && reference && activity.kind === 'timed' && <label className="checkbox-field restore-overlap"><input type="checkbox" checked={keepOverlap} onChange={event => setKeepOverlap(event.target.checked)} />Intentionally keep overlaps when restoring</label>}
    {actionable && <div className="activity-primary-actions">
      <button className="primary-button" onClick={() => run(() => reference ? completeOccurrence(reference, skipped ? false : !completed, keepOverlap) : completeSession(activity.id, !completed))}><Icon name={completed || skipped ? 'reopen' : 'check'} />{skipped ? 'Restore occurrence' : completed ? 'Mark planned' : 'Mark completed'}</button>
      <button onClick={() => run(() => { closeForDialog(); if (reference) requestOccurrenceEdit(reference, onSessionEdited); else requestSessionEdit(activity.id, onSessionEdited); })}><Icon name="edit" />{reference ? 'Edit occurrence' : 'Edit session'}</button>
    </div>}
    {actionable && <div className="activity-secondary-actions">
      {reference && !skipped && <button onClick={() => run(() => { closeForDialog(); requestOccurrenceAction(reference, 'skip'); })}><Icon name="skip" />Skip occurrence</button>}
      <button className="danger-text" onClick={() => run(() => { closeForDialog(); if (reference) requestOccurrenceAction(reference, 'delete'); else requestSessionDelete(activity.id); })}><Icon name="trash" />{reference ? 'Delete occurrence' : 'Delete session'}</button>
    </div>}
  </div>;
}
