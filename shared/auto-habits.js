import { GOAL_DEFAULTS, GOAL_MAX } from "./goals.js";
import { dateKey } from "./dates.js";

// Built-in habits. Their numbers are not typed in: each one is the current day streak on the
// Macros Tracker page, meaning finished days in a row whose logged value passes a test against a number
// the person sets for themselves.
// Everyone starts at the fallback and can change their own (kept in the account's settings).
export const AUTO_HABITS = [
  {
    field: "protein",
    setting: "proteinTarget",
    fallback: GOAL_DEFAULTS.proteinTarget,
    max: GOAL_MAX.proteinTarget,
    title: (value) => "Protein " + value + " g",
    note: () => "",
    passes: (logged, value) => logged >= value,
    // more food can still reach the target today
    lostToday: () => false,
    changeLabel: "Change the protein target",
    dialogTitle: "Protein target",
    dialogNote: "Each day at or above this many grams extends your streak. A day below it, or with nothing logged, resets it to 0. Today only counts once it is over.",
    dialogLabel: "Grams per day",
  },
  {
    field: "calories",
    setting: "calorieLimit",
    fallback: GOAL_DEFAULTS.calorieLimit,
    max: GOAL_MAX.calorieLimit,
    title: () => "Calorie deficit",
    note: (value) => value + " kcal or less",
    // a logged 0 is treated as "nothing logged", so an empty day is never counted as a deficit
    passes: (logged, value) => logged > 0 && logged <= value,
    // above the limit there is no way back: the streak will be 0 tomorrow
    lostToday: (logged, value) => logged > value,
    changeLabel: "Change the calorie limit",
    dialogTitle: "Calorie limit",
    dialogNote: "Each day at or under this many calories extends your deficit streak. A day above it, or with nothing logged, resets it to 0. Today only counts once it is over.",
    dialogLabel: "Calories per day",
  },
];

// A day streak: starting from yesterday and going back one day at a time, how many days in a row
// pass the test. The first day that fails, or has nothing logged, ends it, and what came before
// no longer counts, so a miss sends the number back to 0. Today is never looked at: the day is
// not over, so it can neither extend the streak nor break it.
const MAX_STREAK_LOOKBACK = 3660;  // ten years of days: a safety stop, the data ends long before

// byDay: { "2026-12-31": { calories, protein } }, null for an amount that was not logged
export function streakDays(auto, byDay, limit) {
  const day = new Date();
  let streak = 0;
  for (let step = 0; step < MAX_STREAK_LOOKBACK; step += 1) {
    day.setDate(day.getDate() - 1);  // calendar arithmetic, so month ends and clock changes are safe
    const entry = byDay[dateKey(day)];
    const logged = entry ? entry[auto.field] : null;
    if (logged === null || !auto.passes(logged, limit)) {
      return streak;
    }
    streak += 1;
  }
  return streak;
}

// What a built-in habit's day looks like so far: "incremented", "reset", or null if no food was logged.
// One meal is enough to count as tracked, whether or not the day ends up reaching the goal.
export function autoTrackedToday(auto, byDay, goal) {
  const today = dateKey(new Date());
  if (lastFoodDay(byDay) !== today) {
    return null;
  }
  return auto.lostToday(byDay[today][auto.field], goal) ? "reset" : "incremented";
}

// The last day any food was logged, or null.
function lastFoodDay(byDay) {
  const days = Object.keys(byDay).filter((day) => byDay[day].calories > 0 || byDay[day].protein > 0).sort();
  return days.length === 0 ? null : days[days.length - 1];
}
