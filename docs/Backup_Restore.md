# Personal Hub backup and restore

## Use

In **Settings → Backup**, choose **Download JSON backup**. Keep the downloaded file somewhere you control. The app requests a download; verify the file exists in your browser's downloads. No backup is uploaded or scheduled automatically.

To restore, choose a Personal Hub JSON backup (maximum 5 MB). The app validates the complete file, then shows its creation time, timezone, and current/replacement task and session counts. Nothing changes until you check the replacement confirmation and choose **Replace with backup**. Cancel leaves saved data unchanged. Restoring replaces the personal calendar and schedule preferences; it does not merge them or preserve records added after the backup. Download your current data first and close other Personal Hub tabs.

The file contains the currently loaded personal tasks, their standalone timed and untimed sessions, completion status, optional notes and actual tracked minutes, recurrence series/revisions/occurrence exceptions, and sleep/work preferences including weekday and date overrides. Backup preview shows standalone session, series, and exception counts. If loading or saving previously failed, export includes the currently loaded in-memory state; it cannot reconstruct unreadable saved data. Settings warns about this case.

Both active and completed tasks are supported. A session's saved title and category remain independent of later task edits; backup/restore retains those snapshots. Legacy sessions without their own category fall back to the linked task's category. Deleting a session removes it from later backups; only an earlier backup can restore it, by replacing the whole personal calendar and preferences. Previously downloaded backup files are not changed or deleted by app actions.

Development fixtures, appearance, navigation/view state, the category definitions supplied by the app, and disposable expanded occurrences are excluded. User-created events, editable categories, archived tasks, and other unsupported features are not part of this version. Recurrence creation and individual occurrence actions are available; series editing remains deferred. Completion, moves, edits, and skips save replacement snapshots, while deletion saves a persistent marker. These definitions and exceptions round-trip in the unchanged v2 format. The resolved view is never used for export. Export is independent of whichever development sample was most recently viewed.

## Version 2 format and version 1 compatibility

The top-level object contains:

| Field | Representation |
| --- | --- |
| `app` | Exactly `personal-hub` |
| `version` | `2` for new exports; `1` imports are still accepted |
| `exportedAt` | ISO timestamp with explicit UTC `Z` |
| `timeZone` | Exporting browser's IANA timezone, such as `America/Toronto` |
| `calendar` | `{ version: 2, tasks: [...], sessions: [...], recurrence: { series: [...], revisions: [...], overrides: [...] } }` |
| `schedule` | `{ version: 1, preferences: {...} }`, matching the schedule preference contract |

The top-level backup version must match its calendar version. Version 1 contains standalone tasks/sessions only; import migrates it in memory to the canonical version 2 format with empty recurrence collections. New exports and successful restores always write v2. Version 2 requires all three recurrence arrays, even when empty; an absent or malformed recurrence section is rejected rather than silently replaced with empty arrays. Schedule storage remains version 1. Older deployed clients do not understand v2 backups; this branch must be released before using them in that client.

The current calendar store is `personal-hub.calendar.v2`. When absent, valid `personal-hub.calendar.v1` data is read and migrated in memory without a write. The first successful ordinary save or confirmed restore writes v2 and leaves the old v1 value unchanged. A present invalid v2 value blocks automatic writes; it never falls back to stale v1 data. An intentionally empty valid v2 calendar also takes precedence, preventing deleted records from reappearing. The retained v1 value is a one-time legacy recovery copy, not an up-to-date backup or synchronization mechanism.

Timed session start/end values remain UTC instants, displayed in the restoring browser's local timezone. Untimed `YYYY-MM-DD` assignments remain civil dates. Preference `HH:mm` values remain local clock times; they are not converted to the backup timezone. A different source timezone produces a preview notice. The source timezone is metadata, not an instruction to change the app's display timezone. Local dates and DST positioning continue to use the existing utilities.

`calendarBackup.ts` handles parsing, export construction, and restore orchestration. `calendarMigration.ts`, `calendarValidation.ts`, and `recurrenceStorage.ts` validate and reconstruct supported fields: dangling task/series/rule links, duplicate IDs, overlapping revision windows, invalid original occurrence identities, invalid intervals/dates, unsupported versions, and invalid preferences are rejected. Replacement snapshots preserve their original identity even after a move, including completion/tracking/finalization/notes; deleted occurrences retain tombstones. These snapshots remain valid after later rules remove the original weekday. Unknown fields are dropped. The file-size check happens before file reading and again when parsing text. Invalid imports never write storage.

## Safe replacement and recovery

`backupStorage.ts` owns the legacy/current calendar and schedule keys and the temporary `personal-hub.restore-journal.v1` key. The journal key is retained for compatibility; its payload may be version 1 or 2. Version 1 recovers the old calendar key plus schedule; version 2 recovers the v2 calendar key plus schedule. Recovery never infers arbitrary storage keys from file contents. New restores create version 2 journals and leave the legacy calendar value untouched. A replacement proceeds synchronously:

1. Recover any pending earlier restore before starting another.
2. Read both previous current calendar/schedule raw values, preserving absent or unreadable values exactly.
3. Save a recovery journal containing those values. If this fails, do not replace either store.
4. Write the validated calendar and schedule snapshots.
5. Remove the journal to finish. Only then publish both restored values to React state and clear storage warnings.

Any failure after step 3 attempts to restore both previous values and remove the journal. If rollback also fails, retain the journal and show an actionable error. Provider initialization and later storage writes attempt journal recovery before reading/writing personal data. Failed recovery protects storage. Calendar mutations are blocked until recovery succeeds; schedule preferences retain their existing memory-only warning behavior. In-memory records are not replaced by a failed import. A successful explicit restore can replace a protected malformed store, after validation and confirmation.

`localStorage` has no true transaction spanning keys. This journal protects against partial writes and interrupted reloads within one browser workflow; it does not provide cross-tab locking, synchronization, or a database transaction. Multiple active tabs can overwrite stale state, so close them before restoring. Quota limits can prevent creating the temporary journal, especially when storage is nearly full. Keep downloaded backups separately; clearing all site storage also clears the recovery journal.

The providers expose methods for accepting an already-persisted restored snapshot. These are used after the restore utility succeeds, rather than triggering two independent ordinary save operations. The calendar provider owns complete personal state, including recurrence collections, and carries those collections through ordinary standalone edits. Task completion never pauses, ends, or removes a series. Settings remounts the schedule forms after restoration so local form drafts cannot keep the previous preferences visible or accidentally save stale work hours.

## Verification

Run `npm test`, `npm run lint`, and `npm run build` in `frontend`. Backup tests run alongside existing tests in UTC, Toronto, and Berlin. They cover identity/history round-trips, timezone interpretation, invalid input, excluded fields, independent storage keys, partial-write rollback, journal preparation failure, interrupted recovery, and malformed journal protection.

`recurrencePersistence.test.ts` additionally covers read-only v1 migration, v2 precedence, empty/corrupt v2 protection, retained legacy bytes, recurrence and moved/deleted exception round-trips, valid references, old/new journals, failed first writes/restores, and independent task completion. Browser verification used an isolated profile to check first-save migration, actual v2 download, legacy import recovery, recurrence preservation during existing edits, preview counts, and narrow-screen sizing.

Manual checks:

1. Create a task with two sessions (one untimed), complete one, and configure a weekday/date schedule exception.
2. Download a backup and inspect its counts and version. Select a development sample, return to Settings, and verify another export still contains only personal records.
3. Choose the backup. Verify the preview, disabled replacement button before confirmation, and unchanged records after Cancel.
4. Make a small calendar/settings change, then confirm replacement from the backup. Verify both records and preferences return to the exported state, including linked task IDs and completion. Refresh and verify again.
5. Try malformed JSON, unsupported versions, or a file over 5 MB. Expect an error and no writes.
6. In an isolated test browser, simulate quota/write failure and interrupted recovery. Verify rollback and no false success. Never corrupt the user's real browser storage for testing.
7. Check the backup section in dark/light themes, keyboard focus/confirmation, and a narrow viewport. No horizontal form scrolling should be needed.

Browser verification for this increment used an isolated Chrome profile and checked the actual downloaded JSON, invalid-input protection, preview/cancel, explicit confirmation, simulated second-write failure, restored form values, refresh persistence, interrupted journal recovery, and narrow-screen layout. This is manual backup/restore only; cloud backups, automatic retention, cross-device sync, and authentication remain future work.
