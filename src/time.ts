export const SLOTS = ['morning', 'afternoon', 'evening'] as const;
export type Slot = (typeof SLOTS)[number];

/** Start hours are our assumption: the TMS doesn't define its windows. */
export const SLOT_HOURS: Record<Slot, [number, number]> = { morning: [9, 12], afternoon: [12, 16], evening: [16, 20] };
export const MAX_DAYS_AHEAD = 3;

const IST_MS = 5.5 * 3600_000;
const DAY_MS = 86_400_000;
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** What the customer said about the day. Code, never the LLM, turns this into a date. */
export type DayRef =
  | { kind: 'offset'; days: number }
  | { kind: 'weekday'; day: Weekday }
  | { kind: 'monthday'; day: number; month?: number };

export const istDate = (now: Date, addDays = 0) =>
  new Date(now.getTime() + IST_MS + addDays * DAY_MS).toISOString().slice(0, 10);
export const istHour = (now: Date) => new Date(now.getTime() + IST_MS).getUTCHours();
export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();
export const daysFromToday = (date: string, now: Date) =>
  Math.round((Date.parse(date) - Date.parse(istDate(now))) / DAY_MS);

export function resolveDay(ref: DayRef, now: Date): string {
  if (ref.kind === 'offset') return istDate(now, ref.days);
  const upcoming = Array.from({ length: 62 }, (_, i) => istDate(now, i));
  if (ref.kind === 'weekday') return upcoming.find((d) => weekdayOf(d) === WEEKDAYS.indexOf(ref.day))!;
  const hit = upcoming.find((d) => Number(d.slice(8)) === ref.day && (!ref.month || Number(d.slice(5, 7)) === ref.month));
  return hit ?? istDate(now, 61); // too far ahead, so it is rejected with an explanation
}

export type SlotProblem = 'past' | 'sunday' | 'too_far';
export function dayProblem(date: string, now: Date): SlotProblem | null {
  const ahead = daysFromToday(date, now);
  if (ahead < 0) return 'past';
  if (ahead > MAX_DAYS_AHEAD) return 'too_far';
  if (weekdayOf(date) === 0) return 'sunday';
  if (ahead === 0 && istHour(now) >= SLOT_HOURS.evening[0]) return 'past';
  return null;
}
/** The TMS accepts slots that have already started, so this check has to be ours. */
export function slotProblem(date: string, slot: Slot, now: Date): SlotProblem | null {
  const day = dayProblem(date, now);
  if (day) return day;
  return daysFromToday(date, now) === 0 && istHour(now) >= SLOT_HOURS[slot][0] ? 'past' : null;
}
export const validDays = (now: Date) =>
  Array.from({ length: MAX_DAYS_AHEAD + 1 }, (_, i) => istDate(now, i)).filter((d) => !dayProblem(d, now));
