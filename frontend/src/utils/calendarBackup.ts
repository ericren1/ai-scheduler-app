import type { CalendarRecords } from './calendarView.ts';
import type { CalendarSnapshotV2, PersonalCalendarState } from '../types/calendarPersistence.ts';
import type { RecurrenceCollections } from '../types/recurrence.ts';
import type { SchedulingPreferences } from '../types/preferences.ts';
import { decodeCalendar } from './calendarStorage.ts';
import { calendarSnapshot } from './calendarMigration.ts';
import { decodeSchedule } from './dailySchedule.ts';
import { persistBackupRestore } from './backupStorage.ts';
import type { BackupStorage } from './backupStorage.ts';

export const MAX_BACKUP_BYTES = 5 * 1024 * 1024;
export interface CalendarBackup {
  app: 'personal-hub'; version: 2; exportedAt: string; timeZone: string;
  calendar: CalendarSnapshotV2;
  schedule: { version: 1; preferences: SchedulingPreferences };
}
export interface BackupPreview {
  backup: CalendarBackup; records: PersonalCalendarState; preferences: SchedulingPreferences;
}

/** UTC instants remain instants; civil dates and local preference clocks remain unchanged. */
export function parseCalendarBackup(raw: string): BackupPreview {
  if (new TextEncoder().encode(raw).byteLength > MAX_BACKUP_BYTES) throw new Error('Choose a backup smaller than 5 MB.');
  let value;
  try { value = JSON.parse(raw); } catch { throw new Error('This file is not valid JSON. Choose a Personal Hub backup.'); }
  if (value?.app !== 'personal-hub' || ![1, 2].includes(value.version) || value.calendar?.version !== value.version) throw new Error('Unsupported backup. Choose a version 1 or 2 Personal Hub backup with a matching calendar version.');
  if (typeof value.exportedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value.exportedAt)
    || !value.exportedAt.endsWith('Z') || !Number.isFinite(Date.parse(value.exportedAt))) throw new Error('The backup creation timestamp is invalid.');
  if (typeof value.timeZone !== 'string' || !value.timeZone) throw new Error('The backup timezone is missing.');
  try { new Intl.DateTimeFormat('en', { timeZone: value.timeZone }); }
  catch { throw new Error('The backup timezone is invalid.'); }
  const records = decodeCalendar(JSON.stringify(value.calendar));
  const preferences = decodeSchedule(JSON.stringify(value.schedule));
  // Rebuild from validated fields. Unknown properties never enter application state.
  const backup: CalendarBackup = { app: 'personal-hub', version: 2, exportedAt: value.exportedAt, timeZone: value.timeZone,
    calendar: calendarSnapshot(records), schedule: { version: 1, preferences } };
  return { backup, records, preferences };
}

export function createCalendarBackup(records: CalendarRecords & { recurrence?: RecurrenceCollections }, preferences: SchedulingPreferences, timeZone: string, now = new Date()): CalendarBackup {
  return parseCalendarBackup(JSON.stringify({ app: 'personal-hub', version: 2, exportedAt: now.toISOString(), timeZone,
    calendar: calendarSnapshot(records), schedule: { version: 1, preferences } })).backup;
}

/** Revalidate immediately before writing, including callers outside the file-picker UI. */
export function restoreCalendarBackup(storage: BackupStorage, backup: unknown): BackupPreview {
  const serialized = JSON.stringify(backup);
  if (typeof serialized !== 'string') throw new Error('Choose a valid Personal Hub backup.');
  const preview = parseCalendarBackup(serialized);
  persistBackupRestore(storage, JSON.stringify(preview.backup.calendar), JSON.stringify(preview.backup.schedule));
  return preview;
}
