import type { CSSProperties } from 'react';
import type { TimedActivity } from '../../utils/calendarView.ts';
import { formatTime } from '../../utils/calendarDate.ts';
import { calendarSessionOrigin } from '../../utils/resolvedCalendar.ts';
import ActivityDetails from './ActivityDetails.tsx';

export default function ActivityCard({ activity, color, style, height, instanceKey, onSessionEdited }: {
  activity: TimedActivity; color: string; style: CSSProperties; height: number; instanceKey: string; onSessionEdited?: (date: string) => void;
}) {
  const status = 'status' in activity ? activity.status : activity.commitment;
  const completed = status === 'completed';
  const time = `${formatTime(activity.startAt)} – ${formatTime(activity.endAt)}`;
  const placement = 'placement' in activity ? activity.placement : activity.commitment;
  const description = `${activity.title}. ${time}. ${status}. ${placement}.${activity.notes ? ` ${activity.notes}` : ''}`;
  return <article className={`activity-card ${completed ? 'is-completed' : ''}`}
    data-session-origin={calendarSessionOrigin(activity)}
    style={{ ...style, '--category-color': color } as CSSProperties}>
    <strong className={height >= 64 ? 'activity-title-wrap' : ''}>{completed && <span className="completion-mark" aria-hidden="true">✓ </span>}{activity.title}</strong>
    {height >= 48 && <span>{time}</span>}
    {height >= 78 && <span>{status} · {placement}</span>}
    <button className="activity-inspect" aria-label={description} title={description} popoverTarget={instanceKey}>
      <span className="sr-only">View activity details</span>
    </button>
    <ActivityDetails activity={activity} instanceKey={instanceKey} onSessionEdited={onSessionEdited} />
  </article>;
}
