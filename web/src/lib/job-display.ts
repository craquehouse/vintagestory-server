/** How a scheduled job's ID and schedule are shown in the Scheduled Jobs table. */

import { formatDuration } from './duration-utils';
import { relativeTime } from './relative-time';

const DAY_NAMES: Record<string, string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};

/** "mod_cache_refresh" -> "Mod cache refresh"; a daily restart job names its time. */
export function jobLabel(id: string): string {
  const restart = /^scheduled_restart_(\d{2})(\d{2})$/.exec(id);
  if (restart) return `Scheduled restart ${restart[1]}:${restart[2]}`;
  const words = id.replace(/[_-]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : id;
}

/** "mon-fri" -> "Mon-Fri", "sat,sun" -> "Sat, Sun"; null for anything else. */
function formatDaysOfWeek(value: string): string | null {
  const parts = value.split(',').map((part) => {
    const names = part.split('-').map((name) => DAY_NAMES[name.trim().toLowerCase()]);
    return names.length <= 2 && names.every(Boolean) ? names.join('-') : null;
  });
  return parts.includes(null) ? null : parts.join(', ');
}

/**
 * APScheduler's text of a cron trigger, `cron[month='*', ..., hour='3', minute='0']`, as a
 * sentence; null for a schedule it has no plain words for.
 */
function formatCron(details: string): string | null {
  const body = /^cron\[(.*)\]$/.exec(details);
  if (!body) return null;
  const fields = new Map<string, string>();
  for (const [, name, value] of body[1].matchAll(/(\w+)='([^']*)'/g)) fields.set(name, value);

  const isAny = (name: string) => (fields.get(name) ?? '*') === '*';
  if (!isAny('year') || !isAny('month') || !isAny('week') || (fields.get('second') ?? '0') !== '0')
    return null;

  // An omitted hour or minute means * or 0 depending on the other fields, so both must be there
  const hour = fields.get('hour');
  const minute = fields.get('minute');
  if (hour === undefined || minute === undefined) return null;
  const everyDay = isAny('day') && isAny('day_of_week');

  if (everyDay && hour === '*') {
    if (minute === '*') return 'Every minute';
    const step = /^\*\/(\d+)$/.exec(minute);
    // Only a step that divides the hour is an even interval
    if (step && Number(step[1]) > 0 && 60 % Number(step[1]) === 0) {
      return `Every ${formatDuration(Number(step[1]) * 60)}`;
    }
    return /^\d+$/.test(minute) ? `Hourly at :${minute.padStart(2, '0')}` : null;
  }

  if (!/^\d+$/.test(minute)) return null;
  const hourStep = /^\*\/(\d+)$/.exec(hour);
  if (everyDay && hourStep && Number(hourStep[1]) > 0 && 24 % Number(hourStep[1]) === 0) {
    const every = `Every ${formatDuration(Number(hourStep[1]) * 3600)}`;
    return Number(minute) === 0 ? every : `${every} at :${minute.padStart(2, '0')}`;
  }
  if (!/^\d+$/.test(hour)) return null;

  const time = `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`;
  if (everyDay) return `Daily at ${time}`;
  const day = fields.get('day') ?? '*';
  if (isAny('day_of_week')) return /^\d+$/.test(day) ? `Monthly on day ${day} at ${time}` : null;
  if (day !== '*') return null;
  const days = formatDaysOfWeek(fields.get('day_of_week') ?? '');
  return days && `${days} at ${time}`;
}

/** A job's trigger details in plain words; the API's own text when it has no plain words. */
export function formatSchedule(details: string): string {
  const interval = /^every (\d+) seconds$/.exec(details);
  if (interval) return `every ${formatDuration(Number(interval[1]))}`;
  return formatCron(details) ?? details;
}

/**
 * The time left until the next run, "in 12 minutes". Under a minute it stops counting, and a
 * time already passed (the list is read every 30 seconds) is due.
 */
export function nextRunCountdown(iso: string, now: number = Date.now()): string {
  const left = new Date(iso).getTime() - now;
  if (left <= 0) return 'due now';
  return left < 60_000 ? 'in less than a minute' : relativeTime(iso, now);
}
