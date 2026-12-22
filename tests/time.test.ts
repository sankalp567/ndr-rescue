import { expect, test } from 'vitest';
import { dayProblem, istDate, resolveDay, slotProblem, validDays } from '../src/time.ts';

const at = (ist: string) => new Date(`${ist}+05:30`);

test('IST day rolls over at midnight in India, not UTC', () => {
  expect(istDate(at('2026-12-21T23:59:00'))).toBe('2026-12-21');
  expect(istDate(at('2026-12-22T00:01:00'))).toBe('2026-12-22');
  expect(resolveDay({ kind: 'offset', days: 1 }, at('2026-12-22T00:01:00'))).toBe('2026-12-23');
});
test('Sundays, far days and started slots are refused', () => {
  const fri = at('2026-12-25T13:00:00');
  expect(dayProblem('2026-12-27', fri)).toBe('sunday');
  expect(dayProblem('2026-12-28', fri)).toBeNull();
  expect(dayProblem('2026-12-29', fri)).toBe('too_far');
  expect(slotProblem('2026-12-25', 'morning', fri)).toBe('past');
  expect(slotProblem('2026-12-25', 'afternoon', fri)).toBe('past');
  expect(slotProblem('2026-12-25', 'evening', fri)).toBeNull();
  expect(validDays(fri)).toEqual(['2026-12-25', '2026-12-26', '2026-12-28']);
  expect(validDays(at('2026-12-25T21:00:00'))).toEqual(['2026-12-26', '2026-12-28']);
});
test('weekday and calendar dates resolve to the next one', () => {
  const mon = at('2026-12-21T10:00:00');
  expect(resolveDay({ kind: 'weekday', day: 'wed' }, mon)).toBe('2026-12-23');
  expect(resolveDay({ kind: 'monthday', day: 23 }, mon)).toBe('2026-12-23');
  expect(resolveDay({ kind: 'monthday', day: 2, month: 1 }, mon)).toBe('2027-01-02');
});
