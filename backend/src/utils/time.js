import { config } from '../config.js';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parts(date) {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: config.timezone, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date);
  return Object.fromEntries(p.map((x) => [x.type, x.value]));
}

/** Weekday (0 = Sunday), clock time and calendar date in the business time zone. */
export function businessTime(date = new Date()) {
  const p = parts(date);
  return {
    weekday: DAYS.indexOf(p.weekday),
    time: `${p.hour}:${p.minute}:${p.second}`,
    date: `${p.year}-${p.month}-${p.day}`,
  };
}

/** UTC offset such as "+05:30", in the form MySQL's CONVERT_TZ accepts. */
export function businessOffset(date = new Date()) {
  const p = parts(date);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const min = Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${min < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(min) / 60))}:${pad(Math.abs(min) % 60)}`;
}

/** UTC instant at which a business calendar date (YYYY-MM-DD) starts. */
export function startOfBusinessDay(ymd) {
  const guess = new Date(`${ymd}T00:00:00Z`);
  return new Date(`${ymd}T00:00:00${businessOffset(guess)}`);
}

export const addDays = (date, n) => new Date(date.getTime() + n * 86400000);
