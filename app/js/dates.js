// Date helpers that work on local calendar dates as 'YYYY-MM-DD' strings.
// Using strings avoids time-zone drift when data moves between devices.

export function toISO(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function fromISO(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d, 12); // noon avoids DST edge cases
}

export function todayISO(now = new Date()) {
  return toISO(now);
}

export function addDays(iso, n) {
  const d = fromISO(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

export function daysBetween(a, b) {
  return Math.round((fromISO(b) - fromISO(a)) / 86400000);
}

// 0 = Sunday ... 6 = Saturday
export function weekday(iso) {
  return fromISO(iso).getDay();
}

export function mondayOf(iso) {
  const wd = weekday(iso);
  return addDays(iso, wd === 0 ? -6 : 1 - wd);
}

// First day of the week containing `iso`, for a week that starts on `firstDay` (0 = Sunday, 1 = Monday...).
export function weekStart(iso, firstDay = 1) {
  return addDays(iso, -((weekday(iso) - firstDay + 7) % 7));
}

export function weekDates(iso, firstDay = 1) {
  const start = weekStart(iso, firstDay);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function dayShort(iso) { return DAY_SHORT[weekday(iso)]; }
export function dayLong(iso) { return DAY_LONG[weekday(iso)]; }
export function prettyDate(iso) {
  const d = fromISO(iso);
  return `${DAY_SHORT[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
}
export function shortDate(iso) {
  const d = fromISO(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}
