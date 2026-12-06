import type { ThemeStorage } from './theme.ts';
import type { PersonalCalendarState } from '../types/calendarPersistence.ts';
import { calendarSnapshot, decodeCalendar, emptyPersonalCalendar } from './calendarMigration.ts';
import { CALENDAR_STORAGE_KEY, LEGACY_CALENDAR_STORAGE_KEY } from './backupStorage.ts';
export { CALENDAR_STORAGE_KEY, LEGACY_CALENDAR_STORAGE_KEY } from './backupStorage.ts';
export { decodeCalendar } from './calendarMigration.ts';

export function loadCalendar(storage: Pick<ThemeStorage, 'getItem'>): { records: PersonalCalendarState; writable: boolean; warning: string } {
  try {
    const current = storage.getItem(CALENDAR_STORAGE_KEY);
    if (current !== null) {
      // A present but invalid v2 value is protected, never replaced by stale v1.
      if (JSON.parse(current)?.version !== 2) throw new Error('Invalid v2 calendar store.');
      return { records: decodeCalendar(current), writable: true, warning: '' };
    }
    const legacy = storage.getItem(LEGACY_CALENDAR_STORAGE_KEY);
    if (legacy !== null && JSON.parse(legacy)?.version !== 1) throw new Error('Invalid legacy calendar store.');
    return { records: legacy === null ? emptyPersonalCalendar() : decodeCalendar(legacy), writable: true, warning: '' };
  } catch {
    return { records: emptyPersonalCalendar(), writable: false, warning: 'Saved calendar could not be loaded. Calendar changes are blocked to protect existing data. Restore a valid backup to recover.' };
  }
}

/** Full state is required so ordinary edits cannot accidentally drop recurrence. */
export function saveCalendar(storage: Pick<ThemeStorage, 'setItem'>, records: PersonalCalendarState): boolean {
  try {
    if (!records.recurrence) throw new Error('Recurrence collections are required.');
    const snapshot = calendarSnapshot(records);
    storage.setItem(CALENDAR_STORAGE_KEY, JSON.stringify(snapshot));
    return true;
  } catch { return false; }
}
