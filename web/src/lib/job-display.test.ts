import { describe, it, expect } from 'vitest';
import { formatSchedule, jobLabel, nextRunCountdown } from './job-display';

/** APScheduler's text of a trigger made from a five-field crontab. */
function cron(minute: string, hour: string, day = '*', month = '*', dow = '*'): string {
  return `cron[month='${month}', day='${day}', day_of_week='${dow}', hour='${hour}', minute='${minute}']`;
}

describe('formatSchedule', () => {
  it.each([
    ['every 30 seconds', 'every 30s'],
    ['every 5400 seconds', 'every 1h 30m'],
    ['every 86400 seconds', 'every 1d'],
    ['every 90000 seconds', 'every 1d 1h'],
    ['every 604800 seconds', 'every 7d'],
  ])('interval %s: %s', (details, text) => {
    expect(formatSchedule(details)).toBe(text);
  });

  it.each([
    [cron('0', '3'), 'Daily at 03:00'],
    [cron('45', '23'), 'Daily at 23:45'],
    [cron('0', '*'), 'Hourly at :00'],
    [cron('*', '*'), 'Every minute'],
    [cron('*/15', '*'), 'Every 15m'],
    [cron('0', '*/6'), 'Every 6h'],
    ["cron[hour='*/6', minute='0']", 'Every 6h'],
    [cron('30', '*/6'), 'Every 6h at :30'],
    [cron('0', '3', '*', '*', 'mon-fri'), 'Mon-Fri at 03:00'],
    [cron('0', '3', '*', '*', 'sat,sun'), 'Sat, Sun at 03:00'],
    [cron('0', '3', '1'), 'Monthly on day 1 at 03:00'],
  ])('cron %s: %s', (details, text) => {
    expect(formatSchedule(details)).toBe(text);
  });

  it.each([
    '0 0 * * *',
    cron('*/7', '*'),
    cron('0', '*/5'),
    cron('0,30', '3'),
    cron('0', '3', '1', '*', 'mon'),
    cron('0', '3', '*', '6'),
    cron('0', '3', 'last'),
    cron('0', '3', '*', '*', '0'),
    "cron[hour='3']",
    "cron[hour='3', minute='0', second='30']",
    'date[2026-12-12 03:00:00 UTC]',
  ])('leaves %s as it is', (details) => {
    expect(formatSchedule(details)).toBe(details);
  });
});

describe('jobLabel', () => {
  it.each([
    ['mod_cache_refresh', 'Mod cache refresh'],
    ['scheduled_restart_0400', 'Scheduled restart 04:00'],
    ['cleanup', 'Cleanup'],
    ['_', '_'],
  ])('%s: %s', (id, label) => {
    expect(jobLabel(id)).toBe(label);
  });
});

describe('nextRunCountdown', () => {
  const now = Date.parse('2026-12-12T12:00:00Z');

  it('counts down to the run', () => {
    expect(nextRunCountdown('2026-12-12T14:00:00Z', now)).toMatch(/2/);
    expect(nextRunCountdown('2026-12-12T12:00:20Z', now)).toBe('in less than a minute');
    expect(nextRunCountdown('2026-12-12T11:59:50Z', now)).toBe('due now');
  });
});
