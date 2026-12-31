import { dateKey, isValidDay } from "../../shared/dates.js";

// The total of a habit: how many times it was done, counted from a start date. Unlike the streak
// it survives a reset. A habit document keeps two things for it:
//   days:    { "2026-12-31": 1, ... }     the days it was tracked: 1 for +, 0 for a reset
//   earlier: { count, lastDay }           the times from before days were recorded
// Only the streak number was saved back then, so "earlier" assumes one time per day, ending on
// lastDay. That is a guess, but the only one the data allows.

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function isCount(value) {
  return Number.isInteger(value) && value >= 0;
}

// Reads the two fields from a stored habit. earlier is null if it was not saved yet.
export function readTotals(data) {
  const days = {};
  if (data.days !== null && typeof data.days === "object") {
    for (const [day, times] of Object.entries(data.days)) {
      if (isValidDay(day) && isCount(times)) {
        days[day] = times;
      }
    }
  }
  const stored = data.earlier;
  const valid = stored !== null && typeof stored === "object" && isCount(stored.count) && isValidDay(stored.lastDay);
  return { days: days, earlier: valid ? { count: stored.count, lastDay: stored.lastDay } : null };
}

// What "earlier" should be for a habit that does not have it yet: its current streak.
export function earlierFromStreak(streak) {
  return { count: streak, lastDay: dateKey(new Date()) };
}

// from: a date key, or null to count everything
export function habitTotal(habit, from) {
  const earlier = habit.earlier || earlierFromStreak(habit.count);
  let total = earlier.count;
  if (from !== null) {
    // Date.parse reads a plain date as UTC, where every day has exactly 24 hours
    const daysInRange = (Date.parse(earlier.lastDay) - Date.parse(from)) / MS_PER_DAY + 1;
    total = Math.min(earlier.count, Math.max(0, daysInRange));
  }
  for (const [day, times] of Object.entries(habit.days)) {
    // date keys sort like dates, so comparing them as text is enough
    if (from === null || day >= from) {
      total += times;
    }
  }
  return total;
}

// What was done with a habit today: "incremented", "reset", or null if it was not tracked yet.
export function trackedToday(habit) {
  const times = habit.days[dateKey(new Date())];
  if (times === undefined) {
    return null;
  }
  return times > 0 ? "incremented" : "reset";
}

// The last day the habit was tracked (+ or reset), or null. "earlier" is not used: its lastDay is
// the day the old number was converted, not a day the habit was done.
export function lastTrackedDay(habit) {
  const days = Object.keys(habit.days).sort();
  return days.length === 0 ? null : days[days.length - 1];
}

// For a built-in habit: the logged days that pass its test. Today is left out, like in the streak,
// because the day is not over.
export function loggedDaysTotal(byDay, from, passes) {
  const today = dateKey(new Date());
  return Object.entries(byDay)
    .filter(([day, entry]) => day < today && (from === null || day >= from) && passes(entry)).length;
}
