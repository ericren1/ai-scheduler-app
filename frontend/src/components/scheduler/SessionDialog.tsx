import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useCalendar } from '../../state/CalendarContext.ts';
import { localTimeChoices, sessionEndAfterMove } from '../../utils/manualScheduler.ts';
import { addCalendarDays, formatTime, plannedDurationMinutes, toLocalDate } from '../../utils/calendarDate.ts';
import type { ScheduledSession } from '../../types/calendar.ts';
import type { SessionInput } from '../../utils/manualScheduler.ts';
import type { RecurrenceCreationInput, RecurrenceCreationPreview } from '../../types/recurrenceCreation.ts';
import { noRepeat, previewRecurringSeries } from '../../utils/recurrenceCreation.ts';
import RecurrenceFields from './RecurrenceFields.tsx';
import RecurrencePreview from './RecurrencePreview.tsx';
import type { OccurrenceIdentity } from '../../types/recurrence.ts';

function choices(date: string, time: string) {
  try { return date && time ? localTimeChoices(date, time) : []; } catch { return []; }
}

function localClock(timestamp: string): string {
  const value = new Date(timestamp);
  return `${String(value.getHours()).padStart(2, '0')}:${String(value.getMinutes()).padStart(2, '0')}`;
}

export default function SessionDialog({ initialDate, session, occurrence, onClose, onSaved }: {
  initialDate: string; session?: ScheduledSession; occurrence?: OccurrenceIdentity; onClose: () => void; onSaved: (date: string) => void;
}) {
  const { records, addSession, addRecurringSeries, editSession, requestSessionDelete, editOccurrence, requestOccurrenceAction } = useCalendar();
  const dialog = useRef<HTMLDialogElement>(null);
  const errorMessage = useRef<HTMLParagraphElement>(null);
  const titleId = useId();
  const [taskId, setTaskId] = useState(session?.taskId ?? records.tasks.find(task => task.status === 'active')?.id ?? '');
  const [date, setDate] = useState(initialDate);
  const [endDate, setEndDate] = useState(session?.kind === 'timed' ? toLocalDate(new Date(session.endAt)) : initialDate);
  const [untimed, setUntimed] = useState(session?.kind === 'untimed');
  const [placement, setPlacement] = useState<'fixed' | 'flexible'>(session?.placement ?? 'flexible');
  const [startTime, setStartTime] = useState(session?.kind === 'timed' ? localClock(session.startAt) : '');
  const [endTime, setEndTime] = useState(session?.kind === 'timed' ? localClock(session.endAt) : '');
  const [startOccurrence, setStartOccurrence] = useState(session?.kind === 'timed' ? new Date(session.startAt).toISOString() : '');
  const [endOccurrence, setEndOccurrence] = useState(session?.kind === 'timed' ? new Date(session.endAt).toISOString() : '');
  const [keepDuration, setKeepDuration] = useState(session?.kind === 'timed');
  const [keepOverlap, setKeepOverlap] = useState(false);
  const [error, setError] = useState('');
  const [occurrenceTitle, setOccurrenceTitle] = useState(session?.title ?? '');
  const [occurrenceCategory, setOccurrenceCategory] = useState(session?.categoryId ?? records.tasks.find(task => task.id === session?.taskId)?.categoryId ?? records.categories[0].id);
  const [notes, setNotes] = useState(session?.notes ?? '');
  const [repeat, setRepeat] = useState(noRepeat);
  const [conversionConfirmed, setConversionConfirmed] = useState(false);
  const [ids] = useState(() => ({ seriesId: crypto.randomUUID(), ruleId: crypto.randomUUID() }));
  const submitting = useRef(false);
  const starts = choices(date, startTime), ends = choices(endDate, endTime);
  const sourceTimeZone = occurrence ? records.recurrence.revisions.find(revision => revision.rule.id === session?.recurrenceRuleId)?.rule.timeZone : undefined;
  const lockedDuration = keepDuration && session?.kind === 'timed';
  const repeats = repeat.pattern !== 'none';
  function resetConsent() { setKeepOverlap(false); setConversionConfirmed(false); }
  function manualInput(): SessionInput {
    if (!untimed && (!starts.length || (!lockedDuration && !ends.length))) throw new Error('These local times do not exist. Check the date/time, including daylight-saving changes.');
    // An unchanged minute-precision field must not round a saved second/millisecond.
    const unchangedStart = session?.kind === 'timed' && date === toLocalDate(new Date(session.startAt)) && startTime === localClock(session.startAt)
      && (starts.length === 1 || startOccurrence === new Date(session.startAt).toISOString());
    const unchangedEnd = session?.kind === 'timed' && endDate === toLocalDate(new Date(session.endAt)) && endTime === localClock(session.endAt)
      && (ends.length === 1 || endOccurrence === new Date(session.endAt).toISOString());
    const startAt = unchangedStart && session?.kind === 'timed' ? session.startAt : starts.length === 1 ? starts[0] : startOccurrence;
    const endAt = lockedDuration && startAt && session ? sessionEndAfterMove(session, startAt) : unchangedEnd && session?.kind === 'timed' ? session.endAt : ends.length === 1 ? ends[0] : endOccurrence;
    if (!untimed && (!startAt || !endAt)) throw new Error('Choose which occurrence of the repeated hour you mean.');
    return { taskId, date, kind: untimed ? 'untimed' : 'timed', placement, startAt, endAt, keepOverlap };
  }
  function creationInput(): RecurrenceCreationInput {
    if (repeat.pattern === 'none') throw new Error('Choose a repeat pattern.');
    const first = session ? manualInput() : undefined;
    const actualEnd = lockedDuration && first?.endAt ? toLocalDate(new Date(first.endAt)) : endDate;
    if (!untimed) {
      addCalendarDays(date, 0); addCalendarDays(actualEnd, 0);
      if (actualEnd !== date && actualEnd !== addCalendarDays(date, 1)) throw new Error('Repeating sessions must end on the same day or following day.');
    }
    return { ...ids, taskId, startDate: date, pattern: repeat.pattern, weekdays: repeat.weekdays, until: repeat.until || undefined,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, placement, kind: untimed ? 'untimed' : 'timed',
      localStartTime: untimed ? undefined : startTime,
      localEndTime: untimed ? undefined : lockedDuration && first?.endAt ? localClock(first.endAt) : endTime,
      endDayOffset: untimed ? undefined : actualEnd === date ? 0 : 1, repeated: repeat.repeated, keepOverlap,
      ...(session ? { convertSessionId: session.id, conversionConfirmed, firstSession: first } : {}) };
  }
  let preview: RecurrenceCreationPreview | null = null, previewError = '';
  if (repeats) { try { preview = previewRecurringSeries(records, creationInput()); } catch (failure) { previewError = failure instanceof Error ? failure.message : 'Complete the schedule.'; } }
  useEffect(() => {
    const element = dialog.current;
    const trigger = document.activeElement;
    if (element && !element.open) element.showModal();
    return () => {
      element?.close();
      requestAnimationFrame(() => {
        if (element?.open) return;
        if (trigger instanceof HTMLElement && trigger.isConnected && trigger.checkVisibility()) trigger.focus();
        else document.getElementById('main-content')?.focus();
      });
    };
  }, []);
  const occurrenceLabel = (timestamp: string) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'shortOffset' }).format(new Date(timestamp));
  useEffect(() => { if (error) errorMessage.current?.focus(); }, [error]);
  return <dialog ref={dialog} className="session-dialog" aria-labelledby={titleId} onCancel={onClose}>
    <form onSubmit={event => {
      event.preventDefault();
      if (submitting.current) return;
      submitting.current = true;
      try {
        if (occurrence) editOccurrence(occurrence, { ...manualInput(), title: occurrenceTitle, categoryId: occurrenceCategory, notes });
        else if (repeats) addRecurringSeries(creationInput());
        else { const input = manualInput(); if (session) editSession(session.id, input); else addSession(input); }
        onSaved(date); onClose();
      } catch (failure) { submitting.current = false; setError(failure instanceof Error ? failure.message : 'Could not save session.'); }
    }}>
      {occurrence && <div className="occurrence-scope">Recurring session <span>This occurrence</span></div>}
      <h2 id={titleId}>{occurrence ? 'Edit this occurrence' : session ? 'Edit session' : 'Schedule a task'}</h2>
      <p className="dialog-timezone">{Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll('_', ' ')} · Local time</p>
      {occurrence && <label>Occurrence title<input required maxLength={160} value={occurrenceTitle} onChange={event => setOccurrenceTitle(event.target.value)} /></label>}
      <label>Task<select required disabled={Boolean(session)} value={taskId} onChange={event => { setTaskId(event.target.value); resetConsent(); }}><option value="" disabled>Choose a task</option>{records.tasks.filter(task => task.status === 'active' || task.id === session?.taskId).map(task => <option key={task.id} value={task.id}>{task.title}</option>)}</select></label>
      {occurrence ? <p className="scope-explanation">Originally {occurrence.originalOccurrenceDate}{sourceTimeZone && ` in ${sourceTimeZone}`}. Only this occurrence changes. Completion and tracked time stay saved; the task and repeating rule are unchanged.</p> : session && <p>{repeats ? 'Conversion creates a repeating schedule and preserves this session’s history.' : 'Only this session changes. Its completion and tracked time stay saved.'}</p>}
      {!session && !records.tasks.some(task => task.status === 'active') && <p><Link to="/tasks" onClick={onClose}>Create or reopen a task first</Link></p>}
      <label>Date<input type="date" required value={date} onChange={event => { setDate(event.target.value); setEndDate(event.target.value); setStartOccurrence(''); setEndOccurrence(''); resetConsent(); }} /></label>
      <label className="checkbox-field"><input type="checkbox" checked={untimed} onChange={event => { setUntimed(event.target.checked); resetConsent(); }} />Assign to this day without a time</label>
      {!untimed && <>
        {session?.kind === 'timed' && <label className="checkbox-field"><input type="checkbox" checked={keepDuration} onChange={event => {
          const selectedStart = starts.length === 1 ? starts[0] : startOccurrence;
          if (!event.target.checked && selectedStart) {
            const end = sessionEndAfterMove(session, selectedStart);
            setEndDate(toLocalDate(new Date(end))); setEndTime(localClock(end)); setEndOccurrence(end);
          }
          setKeepDuration(event.target.checked); resetConsent();
        }} />Keep {plannedDurationMinutes(session.startAt, session.endAt)} minute duration when moving</label>}
        <div className="form-two-columns"><label>Start time<input type="time" required step="60" value={startTime} onChange={event => { setStartTime(event.target.value); setStartOccurrence(''); resetConsent(); }} /></label>
          {!lockedDuration && <label>End time<input type="time" required step="60" value={endTime} onChange={event => { setEndTime(event.target.value); setEndOccurrence(''); resetConsent(); }} /></label>}</div>
        {!lockedDuration && <label>End date<input type="date" required min={date} value={endDate} onChange={event => { setEndDate(event.target.value); setEndOccurrence(''); resetConsent(); }} /></label>}
        {(!repeats || session) && starts.length > 1 && <label>Start hour occurrence<select required value={startOccurrence} onChange={event => { setStartOccurrence(event.target.value); resetConsent(); }}><option value="">Choose occurrence</option>{starts.map(value => <option key={value} value={value}>{occurrenceLabel(value)}</option>)}</select></label>}
        {(!repeats || session) && !lockedDuration && ends.length > 1 && <label>End hour occurrence<select required value={endOccurrence} onChange={event => { setEndOccurrence(event.target.value); resetConsent(); }}><option value="">Choose occurrence</option>{ends.map(value => <option key={value} value={value}>{occurrenceLabel(value)}</option>)}</select></label>}
        {lockedDuration && starts.length === 1 && session && <p>Ends {toLocalDate(new Date(sessionEndAfterMove(session, starts[0])))} at {formatTime(sessionEndAfterMove(session, starts[0]))}.</p>}
        <label className="checkbox-field"><input type="checkbox" checked={keepOverlap} onChange={event => setKeepOverlap(event.target.checked)} />{repeats ? 'Intentionally keep overlaps found in this eight-week preview' : 'Intentionally keep overlapping activities'}</label>
      </>}
      <label>Placement<select value={placement} onChange={event => { setPlacement(event.target.value as 'fixed' | 'flexible'); resetConsent(); }}><option value="flexible">Flexible work</option><option value="fixed">Fixed commitment</option></select></label>
      {occurrence ? <>
        <label>Category<select value={occurrenceCategory} onChange={event => setOccurrenceCategory(event.target.value)}>{records.categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
        <label>Notes<textarea rows={3} value={notes} onChange={event => setNotes(event.target.value)} /></label>
        <p className="preference-note">This occurrence only. Series editing is not available.</p>
      </> : <RecurrenceFields value={repeat} onChange={value => { setRepeat(value); resetConsent(); }} startDate={date} timed={!untimed} />}
      {repeats && <RecurrencePreview preview={preview} error={previewError} />}
      {repeats && session && <label className="checkbox-field"><input type="checkbox" required checked={conversionConfirmed} onChange={event => setConversionConfirmed(event.target.checked)} />Convert this saved session into the first occurrence, preserving its history. The original standalone entry will be replaced.</label>}
      {error && <p ref={errorMessage} tabIndex={-1} className="form-error" role="alert">{error}</p>}
      <div className="form-actions">{session && <button type="button" className="danger-text" onClick={() => { onClose(); if (occurrence) requestOccurrenceAction(occurrence, 'delete'); else requestSessionDelete(session.id); }}>{occurrence ? 'Delete occurrence' : 'Delete session'}</button>}<button type="button" onClick={onClose}>Cancel</button><button className="primary-button" type="submit" disabled={!taskId}>{occurrence ? 'Save this occurrence' : repeats ? 'Create repeating schedule' : session ? 'Save changes' : 'Create session'}</button></div>
    </form>
  </dialog>;
}
