import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveZonedDateTime, validateTimeZone } from '../src/utils/zonedDateTime.ts';

test('explicit timezone resolution is independent of device timezone and follows DST offsets', () => {
  assert.equal(resolveZonedDateTime('2026-03-01', '10:00', 'America/Toronto').kind, 'unique');
  assert.deepEqual(resolveZonedDateTime('2026-03-01', '10:00', 'America/Toronto'), {
    kind: 'unique', timestamp: '2026-03-01T15:00:00.000Z', candidates: ['2026-03-01T15:00:00.000Z'],
  });
  const summer = resolveZonedDateTime('2026-03-15', '10:00', 'America/Toronto');
  assert.ok(summer.kind !== 'nonexistent'); assert.equal(summer.timestamp, '2026-03-15T14:00:00.000Z');
});

test('spring gaps return structured missing-time results rather than normalized timestamps', () => {
  for (const [date, timeZone] of [['2026-03-08', 'America/Toronto'], ['2026-03-29', 'Europe/Berlin']]) {
    assert.deepEqual(resolveZonedDateTime(date, '02:30', timeZone), { kind: 'nonexistent', date, time: '02:30', timeZone });
  }
});

test('repeated hours expose both instants and honor earlier/later deterministically', () => {
  for (const [date, time, timeZone, first, last] of [
    ['2026-11-01', '01:30', 'America/Toronto', '2026-11-01T05:30:00.000Z', '2026-11-01T06:30:00.000Z'],
    ['2026-10-25', '02:30', 'Europe/Berlin', '2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z'],
  ]) {
    const earlier = resolveZonedDateTime(date, time, timeZone);
    const later = resolveZonedDateTime(date, time, timeZone, 'later');
    assert.ok(earlier.kind === 'ambiguous' && later.kind === 'ambiguous');
    assert.deepEqual(earlier.candidates, [first, last]);
    assert.equal(earlier.timestamp, first); assert.equal(later.timestamp, last);
    assert.equal(earlier.repeated, 'earlier'); assert.equal(later.repeated, 'later');
  }
});

test('fractional-hour transitions are resolved without assuming a one-hour clock change', () => {
  assert.equal(resolveZonedDateTime('2026-10-04', '02:15', 'Australia/Lord_Howe').kind, 'nonexistent');
  const result = resolveZonedDateTime('2026-04-05', '01:45', 'Australia/Lord_Howe');
  assert.ok(result.kind === 'ambiguous');
  assert.deepEqual(result.candidates, ['2026-04-04T14:45:00.000Z', '2026-04-04T15:15:00.000Z']);
});

test('a skipped date is missing, and midnight does not become 24:00 or the next day', () => {
  assert.equal(resolveZonedDateTime('2011-12-30', '12:00', 'Pacific/Apia').kind, 'nonexistent');
  const utc = resolveZonedDateTime('2026-11-27', '00:00', 'UTC');
  assert.ok(utc.kind === 'unique'); assert.equal(utc.timestamp, '2026-11-27T00:00:00.000Z');
});

test('non-hour offsets and local/UTC date boundaries retain exact minutes', () => {
  for (const [zone, expected] of [['Asia/Kathmandu', '2026-11-26T18:22:00.000Z'], ['Pacific/Kiritimati', '2026-11-26T10:07:00.000Z']]) {
    const result = resolveZonedDateTime('2026-11-27', '00:07', zone);
    assert.ok(result.kind === 'unique'); assert.equal(result.timestamp, expected);
  }
});

test('invalid dates, clocks, zones and policies fail explicitly', () => {
  for (const date of ['2026-02-30', '2026-2-03', '1969-12-31']) assert.throws(() => resolveZonedDateTime(date, '10:00', 'UTC'));
  for (const time of ['24:00', '1:30', '12:60', '10:00:00']) assert.throws(() => resolveZonedDateTime('2026-11-27', time, 'UTC'));
  for (const zone of ['Invalid/Zone', '', ' UTC ', '+01:00']) assert.throws(() => validateTimeZone(zone));
  assert.throws(() => resolveZonedDateTime('2026-11-27', '10:00', 'UTC', 'compatible' as 'earlier'));
});
