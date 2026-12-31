// Date helpers shared by every page that groups its data by day.

export const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                     "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function pad(number) {
  return String(number).padStart(2, "0");
}

// "2026-11-04". Local date parts, not toISOString(): that converts to UTC and would show the
// wrong day for anyone east of Greenwich shortly after midnight.
export function dateKey(date) {
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
}

// For day values that come from the database.
export function isValidDay(value) {
  return typeof value === "string" && DATE_KEY_PATTERN.test(value) && !Number.isNaN(Date.parse(value));
}

// "4 Nov"
export function dateLabel(date) {
  return date.getDate() + " " + MONTH_NAMES[date.getMonth()];
}

// "2026-11-04" -> "4 Nov"
export function labelFromKey(key) {
  const [, month, day] = key.split("-");
  return Number(day) + " " + MONTH_NAMES[Number(month) - 1];
}
