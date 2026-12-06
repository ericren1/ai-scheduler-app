import type { PersonalCalendarState } from '../types/calendarPersistence.ts';
import type { BackupStorage } from './backupStorage.ts';
import { recoverBackupRestore } from './backupStorage.ts';
import { calendarSnapshot, decodeCalendar } from './calendarMigration.ts';
import { saveCalendar } from './calendarStorage.ts';

/** Return next state only after one atomic calendar-key write succeeds. */
export function commitCalendarChange(storage: BackupStorage, next: PersonalCalendarState, writable: boolean): PersonalCalendarState {
  if (!writable) throw new Error('Saved calendar is protected. Export or restore a valid backup in Settings before making changes.');
  const validated = decodeCalendar(JSON.stringify(calendarSnapshot(next)));
  recoverBackupRestore(storage);
  if (!saveCalendar(storage, validated)) throw new Error('Calendar could not be saved. No changes were applied. Check browser storage and try again.');
  return validated;
}
