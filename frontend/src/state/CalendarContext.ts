import { createContext, useContext } from 'react';
import type { PersonalCalendarState } from '../types/calendarPersistence.ts';
import type { SessionInput } from '../utils/manualScheduler.ts';
import type { RecurrenceCreationInput } from '../types/recurrenceCreation.ts';

export const CalendarContext = createContext<{
  records: PersonalCalendarState; warning: string;
  addTask: (title: string, categoryId: string, recurrence?: Omit<RecurrenceCreationInput, 'taskId'> & { taskId: string }) => void;
  addRecurringSeries: (input: RecurrenceCreationInput) => void;
  addSession: (input: SessionInput) => void;
  completeSession: (id: string, completed: boolean) => void;
  editSession: (id: string, input: SessionInput) => void;
  requestSessionEdit: (id: string, onSaved?: (date: string) => void) => void;
  acceptRestoredCalendar: (records: PersonalCalendarState) => void;
  editTask: (id: string, title: string, categoryId: string) => void;
  completeTask: (id: string, completed: boolean) => void;
  requestSessionDelete: (id: string) => void;
} | null>(null);

export function useCalendar() {
  const value = useContext(CalendarContext);
  if (!value) throw new Error('CalendarProvider is required');
  return value;
}
