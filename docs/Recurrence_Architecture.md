# Recurring tasks and sessions — foundation and persistence increments

## Approved scope and status

This increment is developed on `feature/recurring-tasks-sessions`, created from clean `main` after fetching and confirming synchronization at `5e9a3d7`. It adds contracts, stable identities, explicit-zone time resolution, bounded expansion, and automated tests only.

The sections below record successive reviewed increments: foundations, persistence/backups, weekly rendering, creation/conflicts, and individual occurrence actions. Current behavior supports creation and individual actions; future/all-series editing remains deferred. Core date calculations, canonical calendar entities, schema v2, and deployment are unchanged by the latest increment.

The user's approved adjustment overrides the earlier planning proposal: **task completion must never pause or end recurrence automatically**. Pause and End will be explicit series actions in a later increment. Expansion takes no task-status input. It never infers task completion, session completion, actual tracked time, missed work, or catch-up work.

## Contracts

`src/types/recurrence.ts` derives `SupportedRecurrenceRule` from the reserved `RecurrenceRule` in `types/calendar.ts`, without modifying that existing file. The restricted contract supports:

- Daily cadence with a positive integer interval measured from `startDate`.
- Weekly cadence with a positive integer interval measured from the Monday of the anchor week, and an explicit nonempty list of ISO weekdays (Monday 1 through Sunday 7). Selected weekdays are a weekly pattern, not another frequency.
- Optional inclusive `until` date. The original start date remains the cadence anchor across revision boundaries.
- Timed or untimed activity, explicit source IANA timezone, and fixed/flexible placement.
- Timed local `HH:mm` start/end, end-day offset 0 or 1, and explicit DST policy. Wall-clock duration must be positive and no more than 24 hours; elapsed duration can be 23/25 hours across DST for a full wall-clock day.
- The existing optional excluded-date list is honored during expansion. Future one-occurrence deletion must use durable override/tombstone handling rather than simply removing a generated row.

Monthly patterns, count-based endings, and multi-day spans are rejected at runtime rather than approximated.

`RecurringSeries` contains stable series/task IDs. Multiple series can link to one canonical task. `RecurrenceRevision` contains a series reference, rule revision, activity template, and an effective original-date interval `[effectiveFrom, effectiveUntil)`. `effectiveFrom` must not precede the rule anchor. Templates carry only title, category, and notes; generation explicitly copies these fields and does not spread arbitrary metadata into a session.

`GeneratedOccurrence` remains compatible with `ScheduledSession`, adding required series/original-date identity and rule provenance. Every generated record begins `planned`, `finalized: false`, with unknown actual tracked time. The `OccurrenceOverride` contract reserves either a full generated-session replacement snapshot or a deletion marker. The second increment persists existing snapshots; the third applies them when rendering. Commands for outcomes, scoped edits, history protection during mutations, and pause/end behavior remain deferred.

These are plain serializable DTOs. A later Spring Boot/PostgreSQL implementation can store series/revisions/overrides separately and enforce uniqueness on `(series_id, original_occurrence_date)`. No React state, JavaScript Date objects, or browser storage objects appear in the domain contracts.

## Stable occurrence identity

`occurrenceIdentity(seriesId, originalOccurrenceDate)` returns:

```text
occurrence:<URL-encoded-series-id>:<original-YYYY-MM-DD>
```

The date is the original occurrence date in the series timezone, not its displayed date or moved destination. Encoding the ID component prevents delimiter collisions. Identity is independent of revision ID, UTC offset, clock time, current status, and task title/category.

An individual move must copy the identity fields unchanged while editing the replacement session's actual date/timestamps. Never recompute an occurrence ID from its destination. The contracts and tests demonstrate this invariant; no move command or exception application is added in this increment. A series supports at most one occurrence per original civil date; use multiple series for multiple daily sessions on the same task.

## Timezone resolution and DST

`resolveZonedDateTime(date, time, timeZone, repeated = 'earlier')` uses native `Intl.DateTimeFormat` with an explicit timezone, ISO calendar, Latin digits, and a 00–23 hour cycle. It never depends on the device's local Date getters/setters or `process.env.TZ`.

The resolver samples nearby source-zone offsets over a ±48-hour window at six-hour intervals, then tests candidate instants by round-tripping the complete local date/time. Exact round-trip equality prevents JavaScript-style normalization from silently moving missing times. This approach covers the modern timezone transitions tested here, including fractional-hour shifts and skipped dates. Formatter and source-date offset caches are bounded and contain no application data; they do not change results or mutate inputs.

Results are discriminated:

| Result | Meaning |
| --- | --- |
| `unique` | One valid UTC instant. |
| `ambiguous` | Multiple instants; return all candidates and select earlier or later explicitly. Earlier is the default. |
| `nonexistent` | No matching instant; return the requested source date/time/timezone without inventing another time. |

Timed expansion resolves both endpoints independently. If either is nonexistent, it omits the activity and returns an actionable issue identifying the original occurrence, endpoint, date, time, and timezone. It can return two issues when both endpoints are missing. A non-positive resolved interval also produces an issue rather than an invalid session. A later UI integration must present these issues; **there is no new visible banner in the current Planner**.

For example, a Toronto daily 10:00–11:00 activity changes UTC offset at DST while keeping both local clocks. An overnight 23:00–04:00 activity has four elapsed hours across spring-forward, six across fall-back, and five ordinarily. Generated UTC instants work with the existing elapsed-time geometry without changing its shared/per-day hour-label rules. One-off manual input still uses its existing stricter missing/repeated-time controls; preference guidance retains its existing compatible-shift policy.

Resolution supports modern scheduling dates from 1970 onward within the existing four-digit calendar range. Invalid dates, times, named timezones, disambiguation policies, and UTC instants beyond that range fail explicitly. The native runtime's timezone database is the authority; pre-1970 reconstruction and arbitrary historical transition guarantees are outside this increment. No timezone library or Temporal polyfill is installed.

## Bounded expansion

```ts
expandRecurrence(series, revision, {
  startDate,
  endDateExclusive,
}) // { occurrences, issues }
```

The requested range is **source-series civil dates**, not device/display-zone dates or UTC instants. It is start-inclusive/end-exclusive, may be empty, and is limited to 366 days. An omitted bound or oversized/reversed range is not allowed. The limit is explicit and never silently truncates a request.

Expansion intersects the request with the rule anchor, revision interval, and inclusive rule end. It enumerates only requested dates and checks cadence arithmetically; it never walks all dates from a decades-old start or pre-creates future records. It excludes configured dates, resolves timed endpoints, and returns deterministically ordered occurrences and issues. Repeating a request causes no writes or duplicate accumulation.

The inclusive recurrence end constrains **start dates**: an overnight occurrence starting on the final allowed date may end the next morning. A returned overnight occurrence may also end outside the requested source-date range.

The display adapter described below converts a displayed week to the series timezone, includes preceding source dates for overnight intersections, merges non-overlapping revisions, applies overrides, includes moved destinations from outside the original range, and deduplicates stable IDs. Those operations remain separate from this source-date foundation API.

## Verification and next boundaries

New tests in `tests/recurrence.test.ts` and `tests/zonedDateTime.test.ts` run with the existing test discovery in UTC, Toronto, and Berlin. Coverage includes daily/weekly intervals, selected weekdays, inclusive/exclusive bounds, exclusions, leap/month/year boundaries, immutable/deterministic output, original-date identity after a moved snapshot, completed-task independence, endpoint gaps, fall-back policies, overnight geometry, fractional-hour changes in Lord Howe, the skipped Apia date, invalid contracts, and bounded decades-old series requests.

Run focused tests from `frontend`:

```sh
node --experimental-strip-types --test tests/recurrence.test.ts tests/zonedDateTime.test.ts
```

Then run `npm test`, `npm run lint`, and `npm run build`. Build type-checking includes the new tests. Browser UI checks are not required for this unconnected foundation increment; they become necessary when editors/Planner consume it.

After the third increment, these commands still require separate implementation/review:

- Recurrence creation and editor integration.
- Pause/End/Resume commands and their effective-date/history semantics, always independent of task completion.
- Scoped edits, protected historical outcomes during mutations, and new completion/skip/deletion commands.
- Conflict validation against derived occurrences and accessible recurrence controls.

Do not pass generated records into existing standalone session arrays or action handlers: occurrence snapshots must be stored as explicit overrides, and current editor actions still assume a standalone session. Rendering now guards those actions explicitly. No automatic commits, pushes, merges, deployment, or recurrence editor integration are authorized.

## Second increment: persistence and backup migration

This approved increment adds storage/backup compatibility without creating or rendering recurrence. The original foundation files remain uncommitted on the same approved feature branch. No user browser storage is accessed by development/test tooling; browser checks use an isolated profile.

### Complete state and schema

`types/calendarPersistence.ts` defines `PersonalCalendarState`, extending the unchanged rendering contract with required `RecurrenceCollections`. Its v2 snapshot contains tasks, standalone sessions, and `{ series, revisions, overrides }`. Disposable expansion output is never saved as standalone sessions. Existing calendar entity types and preferences are unchanged.

`CalendarProvider` retains these collections through every ordinary task/session edit and after a backup restore. This is necessary because existing helpers return the narrower rendering contract. No recurrence mutations, scope editors, automatic pause, or automatic end behavior are added. The only presentation adjustment is backup preview counts/explanatory text so replacing stored series/exceptions is visible before confirmation.

### Migration and validation boundaries

- `calendarMigration.ts` decodes v1 or v2 into complete state and constructs validated v2 snapshots. Loading v1 is read-only; migration writes occur only with a later successful save/confirmed restore.
- `calendarValidation.ts` shares task/session parsing, explicit UTC/civil-date checks, optional metadata validation, category validation, and field whitelisting between standalone records and saved occurrence snapshots. Existing valid values are not trimmed, rounded, or reinterpreted. Known task notes/preferences/goals and session outcomes/notes/tracking/finalization/progress/compatibility metadata are retained.
- `recurrenceStorage.ts` validates unique series/rule/override IDs, existing task/series/rule references, non-overlapping effective revision windows, categories, exact original-date identity, and replacement snapshot provenance. Every series must have a rule revision. Replacement task association must match its series. No task-status filter controls series preservation.
- Saved exceptions are not required to match the current revision's effective range or weekdays: historical/protected exceptions can remain after the source rule's window was closed. Rule provenance must still reference a retained revision of the same series. Exception application is deferred.
- Unsupported legacy recurrence references without definitions are protected with an error instead of being silently stripped or guessed. Malformed data never triggers an automatic reset/overwrite. Unknown extra properties are removed when rebuilding supported DTOs.

The existing v1 localStorage value remains at `personal-hub.calendar.v1`. The current key is `personal-hub.calendar.v2`. Valid v2 always takes precedence, including an intentionally empty calendar. Present but unreadable/unsupported v2 values never fall back to stale v1 data. On first valid save, only v2 is written. Retained v1 is a historical recovery copy, not a continuously maintained backup, and old deployed clients still read v1 until this branch is released.

### Backup and recovery

New JSON exports have top-level/calendar version 2, including complete recurrence collections. Both v1 and v2 imports are accepted, require matching top-level/calendar versions, and normalize to validated v2 before a confirmed write. Schedule/preferences remain version 1; appearance, dev samples, and view state remain excluded. Restore previews show series/exception counts; with the third increment, they explain that occurrences display read-only.

The existing restore journal key is retained, with payload version 2 targeting the new calendar key and schedule. Version 1 journals still restore the original calendar key and schedule. New journal/rollback operations never modify the retained v1 calendar. A failed first restore removes its partial v2 value so valid original v1 remains loadable. Failed rollback retains recovery information for retry, as before. No cross-tab locking or cloud transaction guarantees are introduced.

### Verification and remaining limits

Persistence tests cover legacy migration without writes, retained original bytes, v2 precedence/corruption protection, moved/completed/finalized and deleted occurrence snapshots, recurring task flags, reference/identity validation, overlapping revisions, old/new backup versions and journals, failed writes/rollback, and preservation during ordinary edits. They run with all existing tests in UTC, Toronto, and Berlin. Browser checks cover the provider/backup flow, not recurrence calendar display.

Run `npm test`, `npm run lint`, `npm run build`, and `npm run build:pages` from `frontend`. No migration is deployed automatically.

Remaining mutation work requires another reviewed increment: occurrence actions/scopes, historical protection during actual series mutations, explicit Pause/End/Resume semantics, conflict handling, and recurrence editors. The fourth increment below replaces the earlier memory-only calendar save behavior with persist-before-publish commands for both standalone and recurring mutations. Backup file size remains limited to 5 MB; retaining old storage values/journals consumes additional browser quota.

## Third increment: read-only weekly resolution and Planner integration

### Data path

`CalendarProvider` continues to own only canonical stored state. `PlannerPage` calls the pure `resolveCalendarWeek(personalRecords, week)` selector from `utils/resolvedCalendar.ts` for the current render. The result feeds both `WeekCalendar` and the unscheduled-task selector. Development fixtures bypass recurrence resolution and remain isolated previews. The Tasks page still lists stored standalone sessions; expanding its history is outside this increment.

The resolver determines the device-local week interval with existing `localMidnight`/civil-date helpers. For each timed rule revision, `dateInTimeZone` converts the display interval's first and last included instants to source-zone civil dates. One preceding source date covers overnight starts. The resolver calls the existing `expandRecurrence` with those bounded dates; it does not implement another cadence algorithm. Final timed inclusion uses half-open instant intersection, so cross-week segments retain their full original timestamps and are clipped by the existing grid geometry. Untimed activities remain on their literal civil date, without shifting them to another day when the source/display zones differ.

Existing expansion rules, inclusive until dates, revision effective windows, exclusions, DST endpoint resolution, category lookup, elapsed-time axes, shared/per-day hour labels, and overlap lanes are reused. A visible week usually requires roughly 8–10 source dates per timed revision. Historical navigation before the supported recurrence epoch produces no generated records and does not change storage.

### Merge and precedence

The resolver first selects intersecting standalone sessions, then expands applicable revisions, suppresses any base ID present in the full override map, and finally includes replacement snapshots by their actual destination. This independent destination lookup finds occurrences moved from outside the original week and retained snapshots outside a now-closed source revision. Deleted markers suppress their base forever without a visible scheduled card. Original IDs, UTC endpoints, original dates, saved titles/categories, notes, outcomes, finalization, and actual tracked time remain unchanged.

Skipped recurring snapshots are returned separately as `skippedOccurrences`. A compact native disclosure shows their read-only history; they do not occupy ordinary timed/untimed slots. Completed, partial, in-progress, and missed snapshots remain ordinary read-only history with their saved statuses. Existing standalone skipped records retain their previous behavior. An active task with only skipped/deleted recurrence this week has no ordinary resolved assignment and may appear in the unscheduled panel.

Maps deduplicate occurrence IDs. Canonical standalone IDs are reserved even outside the current week; an imported collision never authorizes a generated mutation or overwrites a stored record. The duplicate generated record is suppressed and an explicit calendar notice reports the problem. Valid v2 snapshots already prevent conflicting revision ranges and standalone/override collisions; this is an additional view boundary safeguard, not an automatic data repair.

### Read-only provenance and accessibility

`types/calendarResolved.ts` adds view-only `viewOrigin: standalone | generated | override` to resolved sessions. The stored model is unchanged. `ActivityCard` and `CalendarDateRows` use explicit origin/identity guards plus canonical stored membership before offering standalone controls. Recurrence snapshots and generated occurrences cannot receive Edit/Delete/Complete controls even when an ID resembles a physical session ID. Native timed-card details explain Read-only; untimed cards have a visible Read-only label. No recurrence frequency badges or summaries are added to cards/popovers.

`RecurrenceNotices` exposes source-zone DST issues and skipped history using keyboard-operable native details, focusable scrollable lists, semantic theme tokens, and bounded list height. An overridden/deleted gap produces no obsolete warning at its old location. Padding-only issues outside the source dates intersecting the display week are filtered. Source-zone date context remains explicit in gap messages when it differs from the display zone.

### Persistence invariants and limitations

The resolver has no storage imports or reads/writes and never appends generated rows to provider state. Only the current resolved week is derived; views are not accumulated in React state. Existing explicit-zone formatter/offset caches are bounded. Week navigation, expanded notices, and read-only inspection do not grow saved JSON or write localStorage. Backups continue to use canonical provider state, never this derived view. New derived data must not be passed to storage or backup constructors in future code.

The current UI displays the device timezone; it does not add an arbitrary display-timezone selector. Resolution reads that timezone's local boundaries on the next render, but no new OS-timezone/midnight listener is introduced. All saved overrides are scanned by destination; indexing and profiling very large histories are future work. Native timezone data remains the authority for historical/future offsets.

Manual session controls remain unchanged and operate only on standalone records. The fourth increment below adds recurrence-aware conflict checks and creation. Derived overlaps remain laid out visually without moving activities. Recurrence editing scopes, completion/skip/delete handlers, and explicit Pause/End/Resume controls remain unavailable. Task completion never suppresses series.

### Verification

`tests/resolvedCalendar.test.ts` covers daily/weekly/selected weekdays, timed and untimed activities, opposite timezone offsets, both overnight week edges, cross-week/year moves, closed revision snapshots, skipped/deleted/completed/missed exceptions, origin guards, duplicate prevention, overlap lanes, ordinary-session regressions, revision boundaries, gap notices, repeated hours, stable refresh/navigation identities, task completion independence, and zero storage access from the selector. Existing tests still run in UTC, Toronto, and Berlin.

Isolated Chrome checks seed a valid v2 fixture and verify rendered cards/rows, moved/skipped/deleted exceptions, absent mutation controls, manual completion retaining definitions, exact zero writes and unchanged storage bytes during week navigation, reload stability, 25-hour DST geometry, visible missing-time notices, both themes, and narrow viewport sizing. Existing calendar/theme/storage browser checks also pass. No user's real browser profile or hosted data is touched. Run tests, lint, standard build, and Pages build before review; do not commit, push, merge, or deploy automatically.

## Fourth increment: creation and bounded conflict validation

### Commands and UI

`types/recurrenceCreation.ts` describes form selections, creation commands, and disposable previews. `utils/recurrenceCreation.ts` builds one series and one initial revision using the existing recurrence contracts and validator. It reuses `expandRecurrence`; no second cadence algorithm or schema migration is introduced. Tasks can create an untimed repeating assignment with their new task in one command. The existing Planner session dialog can link a timed or untimed repeating schedule to an existing active task. Every week uses the selected first date's weekday; selected weekdays use ISO Monday through Sunday. Until dates are inclusive and optional.

Rules capture the creating browser's IANA timezone. Timed rules store wall-clock start/end and a same-day or following-day offset, preserving the existing maximum 24-hour wall duration. Missing local endpoints omit an occurrence with visible preview/calendar notices. The form explicitly selects earlier/later for repeated hours. Actual elapsed duration can change across DST. Untimed dates retain civil-date semantics. Preferences remain advisory, and fixed/flexible activities are never moved automatically.

New definitions appear immediately through the existing weekly resolver. They do not add rows to standalone sessions. Task completion does not end, pause, or hide a series. Task cards show how many schedules are linked; generated occurrences and saved overrides remain read-only, with no occurrence mutation handlers.

Selecting a repeat pattern while editing a standalone session requires explicit conversion confirmation. The command removes only that standalone entry and saves its first occurrence as a replacement override, preserving completion, finalization, notes, tracking, and saved title/category. Known compatibility ID references are remapped to the stable occurrence ID. The new identity is based on the new series ID and original first date, never its later destination. Conversion cannot leave both a standalone row and its generated counterpart. A completed task may retain/convert its existing session without reopening the task. Existing manual sessions never convert automatically.

### Conflict query and bounded preview

`utils/schedulingConflicts.ts` obtains existing logical activities from `resolveCalendarWeek`, deduplicating across the weeks intersecting the candidate interval. This reuses the resolver's single expansion and override-precedence path, including destinations moved from outside the requested source week. Deleted and skipped occurrences do not occupy time. Completed records still occupy their historical interval. Resolution errors and identity collisions block validation rather than silently ignoring potentially occupied time.

Half-open timestamp intersection is independent of visual overlap lanes. Both ordinary manual creation/editing and new recurrence use this query; editing excludes the old standalone interval. Explicit overlap consent keeps conflicts without classifying them as compatible or changing other records.

The recurrence preview checks exactly **56 source civil dates beginning on the selected first date**, subject to an earlier inclusive until date. Overnight tails of those occurrences are checked completely, even after the final source date. It does not check unlimited future dates. The UI always states that later occurrences may conflict and lists overlap pairs and local-time notices. Previews perform no writes. Submission rebuilds and validates the candidate against the provider's latest state rather than trusting a previously rendered preview.

### Atomic publication and persistence

`utils/calendarCommit.ts` validates a complete v2 snapshot, recovers any pending restore journal, then performs the single calendar-key write before returning state for React publication. Task-plus-series creation, explicit conversion, and existing standalone commands share this boundary. Failed validation or a failed atomic localStorage write leaves provider records unchanged and shows an error; forms stay available for retry/cancel. Protected malformed calendars block mutations until a valid explicit restore. Preferences retain their separate existing save behavior.

Stable command IDs plus duplicate-ID validation prevent repeated creation requests. Only series/revisions and intentional override snapshots are persisted. Existing records, legacy v1 bytes, backup versions, and restore journals retain their existing representations. New definitions and conversion history participate in v2 backup/restore without special handling. Cross-tab stale writes remain possible: this localStorage boundary is not a database transaction or a cross-tab lock.

### Verification and remaining limits

`tests/recurrenceCreation.test.ts` covers patterns, inclusive endings, the eight-week bound, timed/untimed generation, standalone/generated/moved conflicts, deletion/skip exclusion, interval boundaries, overnight/DST behavior, explicit conversion/history, duplicate requests, failed-save atomicity, refresh, backup round-trips, retained legacy bytes, and task-completion independence. All tests run in UTC, Toronto, and Berlin. Isolated Chrome checks exercise real forms, conflict errors with no writes, conversion without duplication, quota failures, reload/navigation, and narrow modal sizing, alongside existing manual editing/rendering/storage regressions.

Series editing scopes, occurrence completion/skip/deletion, and explicit Pause/End/Resume remain deferred. A newly created series cannot yet be changed through the UI; this is stated before creation. No monthly/count-based recurrence, multi-day spans, timezone picker, background conflict checking, cross-tab coordination, backend, or AI is added. Large collections may make synchronous previews expensive; current work is bounded by eight source weeks and scans saved overrides by destination. Future optimization should preserve the resolver as the single source of expansion/override semantics.

## Fifth increment: individual occurrence actions

### Resolve before mutation

`utils/occurrenceActions.ts` accepts an explicit `OccurrenceIdentity`, verifies its ID against the existing series/original-date identity function, and rejects collisions with stored standalone rows. `resolveOccurrence` first checks saved overrides: deleted markers reject stale commands, replacement snapshots are authoritative even outside a closed revision window. Otherwise it asks the existing `expandRecurrence` for exactly one original source date and requires exactly one match. It never trusts a rendered session snapshot or derives identity from destination clocks. DST gaps with no placed occurrence are not fabricated by this path.

Commands are pure and return validated complete state. They upsert exactly one replacement override or deletion marker. They do not create standalone rows, new series, or rule revisions. Repeating a completion/edit replaces the existing override, not a second occurrence. Deleted identities cannot be accidentally recreated by stale actions. `canMutateOccurrence` and the renamed `isDerivedOccurrence` distinguish canonical occurrence controls from standalone mutation guards; synthetic preview records remain inspectable without mutation controls.

### Individual semantics

- Complete/reopen updates only status (`completed` / `planned`). Notes, finalized state, objective progress, and actual tracked minutes, including explicit zero, are preserved. No actual time is inferred.
- Edit permits title, category, notes, placement, date/time, and timed/untimed assignment. Task association, rule provenance, original date, identity, status, tracking, and finalization are retained. It reuses existing standalone exact-instant validation through a temporary in-memory validation copy, never a persisted generated session. The editor preserves unchanged seconds/milliseconds despite minute-precision input.
- A temporary deletion marker masks only the edited identity during conflict validation. Therefore its former slot cannot conflict with itself, while standalone sessions, other generated occurrences, and moved overrides are still checked through the single weekly resolver. Kept overlaps require explicit consent. Fixed/flexible placement is retained without moving other records.
- Skip saves a `skipped` snapshot and frees the normal slot; the existing weekly skipped-history selector exposes it. Notes/tracking/finalization remain saved. Editing skipped history keeps it skipped. Restore changes its status to planned and rechecks timed conflicts; completion from skipped history also rechecks occupancy. The UI offers explicit overlap consent when restoring.
- Delete replaces any previous snapshot with the existing `deleted` marker. It cannot regenerate after refresh or rule expansion. This intentional deletion removes that occurrence's saved completion/notes/tracking snapshot: the confirmation makes this clear and shows tracked time when present. Earlier backups are the recovery path; no tombstone-undo or separate audit log is introduced.

Task completion remains independent and never stops recurrence. Existing occurrences may still be edited after their task completes. No future/all-series, Pause/End/Resume, or automatic rescheduling actions are introduced.

### UI integration and persistence

`ActivityDetails.tsx` supplies one inspection/action surface for timed cards, untimed titles, and skipped history. Category/date/time/status establish hierarchy; primary completion/edit actions are separated from Skip/Delete. Occurrence editing and confirmations explicitly show **This occurrence**. `SessionDialog` is reused with a separate occurrence reference/handler and no recurrence controls; task relinking stays disabled. `DeleteSessionDialog` is reused for distinct Skip and Delete confirmations, initially focusing Cancel. Escape/focus restoration, visible focus states, focused form errors, scrollable narrow dialogs, and Deep Indigo/Light tokens remain supported. The complementary design audit is in `Planner_UX_Audit.md`.

The calendar provider exposes explicit occurrence methods and owns confirmations outside cards that can disappear. Each command resolves the latest provider state and uses the existing persist-before-publish boundary. A failed validation/write leaves both visible and saved personal calendar records unchanged; the dialog/error stays available for retry. A successful move navigates to its destination week through the existing callback. No storage key, schema migration, backup version, category definitions, or date arithmetic changes are required. v1 data and all existing personal records remain preserved.

### Verification and limits

`tests/occurrenceActions.test.ts` adds coverage for completion/reopening, zero/unknown actual time, moves/edits, timed/untimed conversion, independent completed tasks, skip/history/restore, tombstones, original identity, retained snapshots outside revision windows, self-exclusion, standalone/generated/moved conflicts, DST/overnight instants, failed-write retry, refresh and backup round-trips, and guard failures. Existing tests still run in UTC, Toronto, and Berlin. Isolated Chrome checks exercise the real action surfaces and forms, scopes, conflict/error focus, Escape/focus, quota-failure retry, refresh, both themes, and narrow viewports. Existing manual creation/editing, recurrence creation, rendering/DST, migration/backup, and contrast checks also run.

No general undo, change log, series scopes, recurrence-gap repair editor, mobile daily view, or cross-tab coordination is added. Existing native timezone-database limits and localStorage quota/backup-size limits remain. Actions resolve only one source date, but visible cards and saved overrides are not indexed/virtualized; profiling large histories is future work. Future backend commands should retain the same `(series ID, original date)` uniqueness and atomic snapshot/tombstone semantics.
