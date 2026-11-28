# Recurring tasks and sessions — foundation and persistence increments

## Approved scope and status

This increment is developed on `feature/recurring-tasks-sessions`, created from clean `main` after fetching and confirming synchronization at `5e9a3d7`. It adds contracts, stable identities, explicit-zone time resolution, bounded expansion, and automated tests only.

The first increment left application components/providers, storage, backup format, and existing calendar entities untouched. Its pure expansion/identity/timezone foundations still do not access localStorage. The separately approved second increment integrates recurrence validation and preservation into storage/backups/provider state, as described below. Existing task/session editors, Planner rendering, routes, and deployment remain unchanged. Recurrence is not yet an available calendar feature.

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

`GeneratedOccurrence` remains compatible with `ScheduledSession`, adding required series/original-date identity and rule provenance. Every generated record begins `planned`, `finalized: false`, with unknown actual tracked time. The `OccurrenceOverride` contract reserves either a full generated-session replacement snapshot or a deletion marker. Applying overrides, recording outcomes, merging revisions, history protection, and pause/end behavior are not implemented here; persisting validated existing snapshots is part of the second increment.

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

A later display adapter must convert a displayed week to the series timezone, include preceding source dates for overnight intersections, merge non-overlapping revisions, apply overrides, include moved destinations from outside the original range, and deduplicate stable IDs. Those operations are intentionally not hidden inside this source-date foundation API.

## Verification and next boundaries

New tests in `tests/recurrence.test.ts` and `tests/zonedDateTime.test.ts` run with the existing test discovery in UTC, Toronto, and Berlin. Coverage includes daily/weekly intervals, selected weekdays, inclusive/exclusive bounds, exclusions, leap/month/year boundaries, immutable/deterministic output, original-date identity after a moved snapshot, completed-task independence, endpoint gaps, fall-back policies, overnight geometry, fractional-hour changes in Lord Howe, the skipped Apia date, invalid contracts, and bounded decades-old series requests.

Run focused tests from `frontend`:

```sh
node --experimental-strip-types --test tests/recurrence.test.ts tests/zonedDateTime.test.ts
```

Then run `npm test`, `npm run lint`, and `npm run build`. Build type-checking includes the new tests. Browser UI checks are not required for this unconnected foundation increment; they become necessary when editors/Planner consume it.

Still deferred and requiring separate implementation/review:

- Planner/editor integration of the versioned storage and backup migration implemented below.
- Pause/End/Resume commands and their effective-date/history semantics, always independent of task completion.
- Scoped edits, protected historical outcomes, completion snapshots, skip actions, deletion tombstones, and actual override application.
- Multi-revision orchestration, duplicate prevention across revisions, and moved-occurrence lookup.
- Display-zone range selection, conflict validation, accessible recurrence controls, and visible issue presentation.

Do not pass generated records into existing standalone session arrays or action handlers: occurrence snapshots must be stored as explicit overrides, and current editor actions still assume a standalone session. No automatic commits, pushes, merges, deployment, or Planner/editor integration are authorized.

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

New JSON exports have top-level/calendar version 2, including complete recurrence collections. Both v1 and v2 imports are accepted, require matching top-level/calendar versions, and normalize to validated v2 before a confirmed write. Schedule/preferences remain version 1; appearance, dev samples, and view state remain excluded. Restore previews show series/exception counts and warn that Planner recurrence display is not yet available.

The existing restore journal key is retained, with payload version 2 targeting the new calendar key and schedule. Version 1 journals still restore the original calendar key and schedule. New journal/rollback operations never modify the retained v1 calendar. A failed first restore removes its partial v2 value so valid original v1 remains loadable. Failed rollback retains recovery information for retry, as before. No cross-tab locking or cloud transaction guarantees are introduced.

### Verification and remaining limits

Persistence tests cover legacy migration without writes, retained original bytes, v2 precedence/corruption protection, moved/completed/finalized and deleted occurrence snapshots, recurring task flags, reference/identity validation, overlapping revisions, old/new backup versions and journals, failed writes/rollback, and preservation during ordinary edits. They run with all existing tests in UTC, Toronto, and Berlin. Browser checks cover the provider/backup flow, not recurrence calendar display.

Run `npm test`, `npm run lint`, `npm run build`, and `npm run build:pages` from `frontend`. No migration is deployed automatically.

Remaining work requires another reviewed increment: generated-view integration, moved override resolution, occurrence actions/scopes, historical protection during actual series mutations, explicit Pause/End/Resume semantics, conflict handling, and recurrence editors. Existing standalone save failures retain the established memory-only warning behavior; future multi-record recurrence commands must persist a validated full snapshot before publishing a successful change. Backup file size remains limited to 5 MB; retaining old storage values/journals consumes additional browser quota.
