import type { Category, ScheduledSession, Task, Timestamp } from '../types/calendar.ts';
import { addCalendarDays, plannedDurationMinutes } from './calendarDate.ts';

export function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid ${label}.`);
  return value as Record<string, unknown>;
}
export function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Invalid ${label}.`);
  return value;
}
function strings(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) throw new Error(`Invalid ${label}.`);
  return [...value];
}
export function category(value: unknown, categories: readonly Category[], required = false): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== 'string' || !categories.some(item => item.id === value)) throw new Error('Invalid saved category.');
  return value;
}
function utcTimestamp(value: unknown): Timestamp {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/.test(value)
    || !Number.isFinite(Date.parse(value))) throw new Error('Invalid saved timestamp.');
  addCalendarDays(value.slice(0, 10), 0);
  return value;
}
function finite(value: unknown, label: string, minimum = -Infinity): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum) throw new Error(`Invalid ${label}.`);
  return value;
}

export function readTask(raw: unknown, categories: readonly Category[], version: 1 | 2): Task {
  const value = object(raw, 'saved task');
  if (typeof value.status !== 'string' || !['active', 'completed'].includes(value.status)
    || typeof value.completionType !== 'string' || !(version === 1 ? ['one-time'] : ['one-time', 'recurring']).includes(value.completionType)
    || typeof value.schedulingMode !== 'string' || !(version === 1 ? ['on-demand'] : ['on-demand', 'recurring', 'flexible']).includes(value.schedulingMode)) throw new Error('Unsupported saved task state.');
  if (!Array.isArray(value.allowedWeekdays) || !value.allowedWeekdays.every(day => Number.isInteger(day) && day >= 1 && day <= 7)) throw new Error('Invalid allowed weekdays.');
  const task: Task = { id: text(value.id, 'task ID'), title: text(value.title, 'task title'), categoryId: category(value.categoryId, categories, true),
    tags: strings(value.tags, 'task tags'), priorityRank: finite(value.priorityRank, 'task rank'), status: value.status as Task['status'],
    completionType: value.completionType as Task['completionType'], schedulingMode: value.schedulingMode as Task['schedulingMode'], allowedWeekdays: [...value.allowedWeekdays] };
  if (value.notes !== undefined) { if (typeof value.notes !== 'string') throw new Error('Invalid task notes.'); task.notes = value.notes; }
  if (value.deadline !== undefined) task.deadline = utcTimestamp(value.deadline);
  if (value.dailyGoalMinutes !== undefined) task.dailyGoalMinutes = finite(value.dailyGoalMinutes, 'daily goal', 0);
  if (value.weeklyTargetMinutes !== undefined) task.weeklyTargetMinutes = finite(value.weeklyTargetMinutes, 'weekly target', 0);
  if (value.prerequisiteTaskIds !== undefined) task.prerequisiteTaskIds = strings(value.prerequisiteTaskIds, 'prerequisite IDs');
  if (value.recurrenceRuleId !== undefined) task.recurrenceRuleId = text(value.recurrenceRuleId, 'task recurrence rule');
  if (value.preferredTimeWindows !== undefined) {
    if (!Array.isArray(value.preferredTimeWindows)) throw new Error('Invalid preferred windows.');
    task.preferredTimeWindows = value.preferredTimeWindows.map(rawWindow => {
      const window = object(rawWindow, 'preferred window');
      const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
      if (typeof window.start !== 'string' || typeof window.end !== 'string' || !clock.test(window.start) || !clock.test(window.end)) throw new Error('Invalid preferred window.');
      return { start: window.start, end: window.end };
    });
  }
  return task;
}

/** Shared validation for standalone sessions and full saved occurrence snapshots. */
export function readSession(raw: unknown, tasks: readonly Task[], categories: readonly Category[]): ScheduledSession {
  const value = object(raw, 'saved session');
  const task = tasks.find(task => task.id === value.taskId);
  if (!task || typeof value.placement !== 'string' || !['fixed', 'flexible'].includes(value.placement)
    || typeof value.status !== 'string' || !['planned', 'in-progress', 'completed', 'partial', 'missed', 'skipped'].includes(value.status)
    || typeof value.finalized !== 'boolean') throw new Error('Invalid saved session or task reference.');
  const base = { id: text(value.id, 'session ID'), taskId: task.id, title: text(value.title, 'session title'),
    categoryId: category(value.categoryId, categories) ?? task.categoryId, placement: value.placement as ScheduledSession['placement'],
    status: value.status as ScheduledSession['status'], finalized: value.finalized };
  let session: ScheduledSession;
  if (value.kind === 'untimed') {
    const date = text(value.date, 'session date'); addCalendarDays(date, 0);
    session = { ...base, kind: 'untimed', date };
  } else if (value.kind === 'timed') {
    const startAt = utcTimestamp(value.startAt), endAt = utcTimestamp(value.endAt);
    plannedDurationMinutes(startAt, endAt);
    session = { ...base, kind: 'timed', startAt, endAt };
  } else throw new Error('Invalid session kind.');
  if (value.notes !== undefined) { if (typeof value.notes !== 'string') throw new Error('Invalid session notes.'); session.notes = value.notes; }
  if (value.actualTrackedMinutes !== undefined) session.actualTrackedMinutes = finite(value.actualTrackedMinutes, 'tracked minutes', 0);
  if (value.compatibleSessionIds !== undefined) session.compatibleSessionIds = strings(value.compatibleSessionIds, 'compatible sessions');
  if (value.objectiveProgress !== undefined) {
    const progress = object(value.objectiveProgress, 'objective progress');
    session.objectiveProgress = { completed: finite(progress.completed, 'objective progress', 0), unit: text(progress.unit, 'objective unit'),
      ...(progress.target === undefined ? {} : { target: finite(progress.target, 'objective target', 0) }) };
  }
  return session;
}
