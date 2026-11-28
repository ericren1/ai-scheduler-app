import type { Category, Task } from '../types/calendar.ts';
import type { GeneratedOccurrence, OccurrenceOverride, RecurrenceCollections, RecurrenceRevision, RecurringSeries, SupportedRecurrenceRule } from '../types/recurrence.ts';
import { category, object, readSession, text } from './calendarValidation.ts';
import { validateRecurrence } from './recurrence.ts';
import { occurrenceIdentity, validateRecurrenceId } from './recurrenceIdentity.ts';
import { validateRecurrenceDate } from './zonedDateTime.ts';

export function emptyRecurrenceCollections(): RecurrenceCollections { return { series: [], revisions: [], overrides: [] }; }

function cleanRevision(series: RecurringSeries, raw: unknown, categories: readonly Category[]): RecurrenceRevision {
  const value = object(raw, 'recurrence revision');
  object(value.rule, 'recurrence rule'); object(value.template, 'recurrence template');
  const candidate = value as unknown as RecurrenceRevision;
  validateRecurrence(series, candidate);
  const rule = candidate.rule;
  const cleanRule: SupportedRecurrenceRule = { id: rule.id, interval: rule.interval, startDate: rule.startDate,
    timeZone: rule.timeZone, placement: rule.placement,
    ...(rule.frequency === 'daily' ? { frequency: 'daily' as const } : { frequency: 'weekly' as const, weekdays: [...rule.weekdays] }),
    ...(rule.end === undefined ? {} : { end: { kind: 'until' as const, date: rule.end.date } }),
    ...(rule.excludedDates === undefined ? {} : { excludedDates: [...rule.excludedDates] }),
    ...(rule.kind === 'untimed' ? { kind: 'untimed' as const } : { kind: 'timed' as const, localStartTime: rule.localStartTime,
      localEndTime: rule.localEndTime, endDayOffset: rule.endDayOffset, dst: { nonexistent: 'omit' as const, repeated: rule.dst.repeated } }),
  };
  const categoryId = category(candidate.template.categoryId, categories);
  return { seriesId: series.id, rule: cleanRule, effectiveFrom: candidate.effectiveFrom,
    ...(candidate.effectiveUntil === undefined ? {} : { effectiveUntil: candidate.effectiveUntil }),
    template: { title: candidate.template.title, ...(categoryId === undefined ? {} : { categoryId }),
      ...(candidate.template.notes === undefined ? {} : { notes: candidate.template.notes }) } };
}

/** Validate references and rebuild DTOs; never expand, reinterpret, or apply exceptions. */
export function decodeRecurrence(raw: unknown, tasks: readonly Task[], categories: readonly Category[], standaloneIds: ReadonlySet<string>): RecurrenceCollections {
  const value = object(raw, 'recurrence collections');
  if (!Array.isArray(value.series) || !Array.isArray(value.revisions) || !Array.isArray(value.overrides)) throw new Error('Recurrence collections must contain series, revisions, and overrides arrays.');
  const seriesIds = new Set<string>();
  const series = value.series.map((rawSeries): RecurringSeries => {
    const item = object(rawSeries, 'recurring series');
    const id = text(item.id, 'series ID'), taskId = text(item.taskId, 'series task ID');
    validateRecurrenceId(id); validateRecurrenceId(taskId);
    if (seriesIds.has(id) || !tasks.some(task => task.id === taskId)) throw new Error('Duplicate series or missing task reference.');
    seriesIds.add(id); return { id, taskId };
  });
  const revisionIds = new Set<string>();
  const revisions = value.revisions.map(rawRevision => {
    const item = object(rawRevision, 'recurrence revision');
    const owner = series.find(series => series.id === item.seriesId);
    if (!owner) throw new Error('Revision references an unknown series.');
    const revision = cleanRevision(owner, item, categories);
    if (revisionIds.has(revision.rule.id)) throw new Error('Duplicate recurrence rule revision ID.');
    revisionIds.add(revision.rule.id); return revision;
  });
  for (const owner of series) {
    const ordered = revisions.filter(revision => revision.seriesId === owner.id).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    if (!ordered.length) throw new Error('Recurring series has no rule revision.');
    for (let index = 1; index < ordered.length; index++) {
      if (!ordered[index - 1].effectiveUntil || ordered[index - 1].effectiveUntil! > ordered[index].effectiveFrom) throw new Error('Recurrence revision ranges overlap.');
    }
  }
  for (const task of tasks) {
    if (task.recurrenceRuleId && !revisions.some(revision => revision.rule.id === task.recurrenceRuleId
      && series.find(series => series.id === revision.seriesId)?.taskId === task.id)) throw new Error('Task references an unknown or unrelated recurrence rule.');
  }
  const overrideIds = new Set<string>();
  const overrides = value.overrides.map((rawOverride): OccurrenceOverride => {
    const item = object(rawOverride, 'occurrence override');
    const owner = series.find(series => series.id === item.recurrenceSeriesId);
    if (!owner) throw new Error('Override references an unknown series.');
    const originalDate = text(item.originalOccurrenceDate, 'original occurrence date'); validateRecurrenceDate(originalDate);
    const identity = occurrenceIdentity(owner.id, originalDate);
    if (item.id !== identity.id || overrideIds.has(identity.id) || standaloneIds.has(identity.id)) throw new Error('Invalid, duplicate, or colliding occurrence identity.');
    overrideIds.add(identity.id);
    if (item.kind === 'deleted') return { ...identity, kind: 'deleted' };
    if (item.kind !== 'replacement') throw new Error('Invalid occurrence override kind.');
    const saved = object(item.session, 'occurrence snapshot');
    const ruleId = text(saved.recurrenceRuleId, 'occurrence rule revision');
    if (saved.id !== identity.id || saved.recurrenceSeriesId !== owner.id || saved.originalOccurrenceDate !== originalDate || saved.taskId !== owner.taskId
      || !revisions.some(revision => revision.rule.id === ruleId && revision.seriesId === owner.id)) throw new Error('Occurrence snapshot identity or provenance does not match its series.');
    const session: GeneratedOccurrence = { ...readSession(saved, tasks, categories), ...identity, taskId: owner.taskId, recurrenceRuleId: ruleId };
    // Do not require current rule membership: moved/protected historical exceptions
    // remain valid when subsequent revisions remove their original weekday/date.
    return { ...identity, kind: 'replacement', session };
  });
  return { series, revisions, overrides };
}
