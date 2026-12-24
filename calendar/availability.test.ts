import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarAvailability } from './availability';

const busy = (start: string, end: string) => ({ start, end, title: 'Busy' });

test('calendar summary ignores elapsed blocks and accounts for manual overlap', () => {
  const intervals = [busy('08:00', '09:00'), busy('12:00', '13:00')];
  assert.deepEqual(calendarAvailability('fresh', intervals, '10:00', false, false), {
    summary: 'Free until 12:00', remaining: [intervals[1]],
  });
  assert.equal(calendarAvailability('fresh', intervals, '12:30', false, false, [busy('12:45', '14:00')]).summary, 'Busy until 14:00');
});

test('unavailable feeds never imply free time, while all-day busy and file snapshots are recognized', () => {
  const allDay = [busy('00:00', '24:00')];
  assert.equal(calendarAvailability('fresh', allDay, '10:00', false, false).summary, 'Busy all day');
  assert.deepEqual(calendarAvailability('stale', allDay, '10:00', false, false).remaining, allDay);
  assert.match(calendarAvailability('stale', allDay, '10:00', false, false).summary, /unavailable/);
  assert.equal(calendarAvailability('disconnected', [], '10:00', false, false).summary, 'No calendar connected.');
  assert.equal(calendarAvailability('disconnected', allDay, '10:00', true, false).summary, 'Busy all day');
});
