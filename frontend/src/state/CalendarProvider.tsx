import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { CalendarContext } from './CalendarContext.ts';
import { emptyPersonalCalendar } from '../utils/calendarMigration.ts';
import type { PersonalCalendarState } from '../types/calendarPersistence.ts';
import { loadCalendar } from '../utils/calendarStorage.ts';
import { createSession, createTask, editSession as updateSession, setSessionCompleted, editTask as updateTask, setTaskCompleted, deleteSession } from '../utils/manualScheduler.ts';
import type { SessionInput } from '../utils/manualScheduler.ts';
import type { CalendarRecords } from '../utils/calendarView.ts';
import SessionDialog from '../components/scheduler/SessionDialog.tsx';
import { toLocalDate } from '../utils/calendarDate.ts';
import { recoverBackupRestore } from '../utils/backupStorage.ts';
import DeleteSessionDialog from '../components/scheduler/DeleteSessionDialog.tsx';
import { commitCalendarChange } from '../utils/calendarCommit.ts';
import { createRecurringSeries, createRecurringTask } from '../utils/recurrenceCreation.ts';
import type { RecurrenceCreationInput } from '../types/recurrenceCreation.ts';
import type { OccurrenceIdentity } from '../types/recurrence.ts';
import { resolveOccurrence, setOccurrenceCompleted, editOccurrence as updateOccurrence, skipOccurrence, deleteOccurrence } from '../utils/occurrenceActions.ts';
import type { OccurrenceEditInput } from '../utils/occurrenceActions.ts';

export default function CalendarProvider({ children }: { children: ReactNode }) {
  const [initial] = useState(() => {
    try { recoverBackupRestore(window.localStorage); return loadCalendar(window.localStorage); }
    catch { return { records: emptyPersonalCalendar(), writable: false, warning: 'Calendar storage could not be read or recovered. Calendar changes are blocked to protect saved data. Restore a valid backup to recover.' }; }
  });
  const [records, setRecords] = useState(initial.records);
  const current = useRef(initial.records);
  const [warning, setWarning] = useState(initial.warning);
  const [writable, setWritable] = useState(initial.writable);
  const [editor, setEditor] = useState<{ id: string; occurrence?: OccurrenceIdentity; onSaved?: (date: string) => void } | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [occurrenceAction, setOccurrenceAction] = useState<{ reference: OccurrenceIdentity; action: 'skip' | 'delete' } | null>(null);
  function update(next: CalendarRecords, recurrence = current.current.recurrence) {
    try {
      const saved = commitCalendarChange(window.localStorage, { ...next, recurrence }, writable);
      current.current = saved; setRecords(saved); setWarning('');
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : 'Calendar could not be saved. No changes were applied.';
      setWarning(message); throw new Error(message);
    }
  }
  function addTask(title: string, categoryId: string, recurrence?: Omit<RecurrenceCreationInput, 'taskId'> & { taskId: string }) {
    const value = current.current;
    if (recurrence) { const next = createRecurringTask(value, recurrence.taskId, title, categoryId, recurrence); update(next, next.recurrence); }
    else update({ ...value, tasks: [...value.tasks, createTask(value, crypto.randomUUID(), title, categoryId)] });
  }
  function addRecurringSeries(input: RecurrenceCreationInput) { const next = createRecurringSeries(current.current, input); update(next, next.recurrence); }
  function addSession(input: SessionInput) { const value = current.current; update({ ...value, sessions: [...value.sessions, createSession(value, crypto.randomUUID(), input)] }); }
  function completeSession(id: string, completed: boolean) { update(setSessionCompleted(current.current, id, completed)); }
  function completeOccurrence(reference: OccurrenceIdentity, completed: boolean, keepOverlap = false) {
    const next = setOccurrenceCompleted(current.current, reference, completed, keepOverlap); update(next, next.recurrence);
  }
  function editOccurrence(reference: OccurrenceIdentity, input: OccurrenceEditInput) {
    const next = updateOccurrence(current.current, reference, input); update(next, next.recurrence);
  }
  function requestOccurrenceEdit(reference: OccurrenceIdentity, onSaved?: (date: string) => void) {
    resolveOccurrence(current.current, reference); setOccurrenceAction(null); setEditor({ id: reference.id, occurrence: reference, onSaved });
  }
  function requestOccurrenceAction(reference: OccurrenceIdentity, action: 'skip' | 'delete') {
    resolveOccurrence(current.current, reference); setEditor(null); setOccurrenceAction({ reference, action });
  }
  function editSession(id: string, input: SessionInput) { update(updateSession(current.current, id, input)); }
  function editTask(id: string, title: string, categoryId: string) { update(updateTask(current.current, id, title, categoryId)); }
  function completeTask(id: string, completed: boolean) { update(setTaskCompleted(current.current, id, completed)); }
  function requestSessionEdit(id: string, onSaved?: (date: string) => void) {
    if (records.sessions.some(session => session.id === id)) setEditor({ id, onSaved });
  }
  function requestSessionDelete(id: string) {
    if (records.sessions.some(session => session.id === id)) { setEditor(null); setDeletingId(id); }
  }
  // Called only after a validated backup has been persisted successfully.
  function acceptRestoredCalendar(next: PersonalCalendarState) { setEditor(null); setDeletingId(null); setOccurrenceAction(null); current.current = next; setRecords(next); setWritable(true); setWarning(''); }
  const editingSession = editor?.occurrence ? resolveOccurrence(records, editor.occurrence) : editor ? records.sessions.find(session => session.id === editor.id) : undefined;
  const deletingSession = records.sessions.find(session => session.id === deletingId);
  return <CalendarContext.Provider value={{ records, warning, addTask, addRecurringSeries, addSession, completeSession, editSession, requestSessionEdit, acceptRestoredCalendar, editTask, completeTask, requestSessionDelete, completeOccurrence, editOccurrence, requestOccurrenceEdit, requestOccurrenceAction }}>
    {children}
    {editingSession && <SessionDialog key={editingSession.id} session={editingSession} occurrence={editor?.occurrence}
      initialDate={editingSession.kind === 'untimed' ? editingSession.date : toLocalDate(new Date(editingSession.startAt))}
      onClose={() => setEditor(null)} onSaved={date => { editor?.onSaved?.(date); setEditor(null); }} />}
    {deletingSession && <DeleteSessionDialog key={deletingSession.id} session={deletingSession} onCancel={() => setDeletingId(null)} onDelete={() => { update(deleteSession(current.current, deletingSession.id)); setDeletingId(null); }} />}
    {occurrenceAction && <DeleteSessionDialog key={`${occurrenceAction.reference.id}-${occurrenceAction.action}`} session={resolveOccurrence(records, occurrenceAction.reference)}
      occurrence={occurrenceAction.reference} action={occurrenceAction.action} onCancel={() => setOccurrenceAction(null)} onDelete={() => {
        const next = occurrenceAction.action === 'skip' ? skipOccurrence(current.current, occurrenceAction.reference) : deleteOccurrence(current.current, occurrenceAction.reference);
        update(next, next.recurrence); setOccurrenceAction(null);
      }} />}
  </CalendarContext.Provider>;
}
