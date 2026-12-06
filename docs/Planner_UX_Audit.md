# Planner UX audit and occurrence-action refinement

This review uses the `ui-ux-pro-max` skill and existing product specifications. The calendar remains the primary workspace. Deep Indigo and Light remain supported; routes, proportional calendar geometry, and local-time/DST calculations are unchanged. This increment introduces individual occurrence actions, not series editing.

## Inspected scope

- Planner, activity details, creation/editing, Skip/Delete confirmations, untimed rows, skipped history, and workspace navigation.
- Tasks/Settings scheduling, theme selection, and backup/restore regression flows.
- Chrome at 1440 × 1000 and 1024 × 650; occurrence editing at 375 × 812; both themes.
- Populated isolated fixtures with linked repeating training, untimed chores, a fixed meeting, completed history, and moved/deleted overrides. Fixture times are test inputs, not assertions about the user's schedule.

## Findings and corrections

| Priority | Finding | Evidence before this increment | Correction |
| --- | --- | --- | --- |
| P1 | Actions lacked hierarchy | `ActivityCard.tsx` placed Complete, Edit, Delete, and Close as adjacent buttons with equal emphasis. | Shared `ActivityDetails.tsx` separates primary completion/edit from Skip/Delete. Destructive actions require scoped confirmation. |
| P1 | Untimed recurrence had no inspection path | `CalendarDateRows.tsx` rendered a title and Read-only label without a details control. | Keyboard-operable title opens the same details/actions as timed cards. Inline edit/delete chrome is removed from compact rows. |
| P1 | Time context was incomplete | Quick details showed clocks without the full date, obscuring overnight/moved context. | Show weekday/date/year, clock range, and overnight end date. Editing distinguishes local display timezone from original source date/timezone. |
| P1 | Recurring scope needed protection | `SessionDialog.tsx` could only edit standalone rows; sending generated IDs to that handler would target the wrong collection. | Explicit occurrence references, “This occurrence” scope, disabled task relinking, and no series controls. Separate canonical occurrence commands. |
| P2 | Form copy competed with inputs | Repeated task-completion explanations and a long control stack; errors had no focus destination. | Concise timezone context, a scoped history note, focused errors, and a sticky action row. Retain native labeled controls/dialogs. |
| P2 | Redundant chrome consumed calendar space | Appearance footer duplicated Settings/Hours; sidebar footer repeated the workspace identity. | Remove the Planner footer; retain Settings appearance and Hours timezone. Simplify sidebar footer to local-storage/backup context. |
| P2 | Visual hierarchy was uneven | Flat day headings, small card metadata, and equal-weight controls weakened schedule scanning. | Stronger dates, stacked day headings, quieter borders, 12px metadata, restrained category fills, and a clearer active navigation state. Keep geometry/lanes unchanged. |

The largest improvement is a consistent inspection/action surface across timed cards, untimed assignments, and skipped history, without expanding every calendar row into an action toolbar.

## Verification and limits

Isolated browser checks cover Escape/focus return, focused errors, scoped dialogs, conflict rejection, quota-failure retry without partial state, history retention, refresh, both themes, and narrow overflow. Shared text tokens and category text were measured at least 4.5:1 against tested surfaces for synthetic and realistic datasets in both themes. This is targeted contrast verification, not a full accessibility certification.

No screen-reader study or cross-browser/device usability study was conducted. Short/overlapping cards still need details for full text. Narrow screens retain horizontal weekly scrolling; a mobile daily view is deferred. Large histories are not virtualized. Tasks and Settings retain their existing layouts beyond shared control/theme refinements. The sidebar indicator describes local storage, not cloud connectivity or backup success.
