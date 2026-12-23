import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downloadFeed, mergeBusy, parseBusy, refreshSources, validateUrl, MAX_BYTES } from './calendar';
const calendar = (body: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}END:VCALENDAR\r\n`;
const event = (body: string) => `BEGIN:VEVENT\r\n${body}END:VEVENT\r\n`;
const busy = (start: string, end: string) => ({ title: 'Busy', start, end });

test('recurrence, exceptions, overlap, free and all-day events produce anonymous busy time', () => {
  const input = calendar(
    event('UID:r\r\nDTSTART:20261221T090000\r\nDTEND:20261221T100000\r\nRRULE:FREQ=DAILY;COUNT=5\r\nEXDATE:20261222T090000\r\nSUMMARY:private\r\n') +
    event('UID:r\r\nRECURRENCE-ID:20261223T090000\r\nDTSTART:20261223T110000\r\nDTEND:20261223T120000\r\n') +
    event('UID:o\r\nDTSTART:20261223T113000\r\nDTEND:20261223T130000\r\n') +
    event('UID:f\r\nDTSTART:20261223T140000\r\nDTEND:20261223T150000\r\nTRANSP:TRANSPARENT\r\n')
  );
  assert.deepEqual(parseBusy(input, '2026-12-23'), [busy('11:00', '13:00')]);
  assert.deepEqual(parseBusy(calendar(event('UID:a\r\nDTSTART;VALUE=DATE:20261223\r\nDTEND;VALUE=DATE:20261224\r\n')), '2026-12-23'), [busy('00:00', '24:00')]);
  assert.deepEqual(mergeBusy([busy('10:00','11:00'), busy('10:00','11:00')]), [busy('10:00','11:00')]);
});
test('UTC events and invalid calendar data', () => {
  const old = process.env.TZ; process.env.TZ = 'Europe/London';
  try { assert.deepEqual(parseBusy(calendar(event('UID:u\r\nDTSTART:20260723T100000Z\r\nDTEND:20260723T110000Z\r\n')), '2026-07-23'), [busy('11:00','12:00')]); }
  finally { process.env.TZ = old; }
  assert.throws(() => parseBusy('not a calendar', '2026-12-23'));
  assert.throws(() => parseBusy(calendar(event('UID:u\r\nDTSTART;TZID=Unknown/Zone:20261223T100000\r\nDTEND;TZID=Unknown/Zone:20261223T110000\r\n')), '2026-12-23'));
});
test('fetch restricts links, redirects and response size', async () => {
  assert.throws(() => validateUrl('http://example.test/feed'));
  assert.throws(() => validateUrl('https://user:pass@example.test/'));
  let requestInit: RequestInit | undefined;
  await assert.rejects(downloadFeed('https://example.test/feed', async (_url, init) => { requestInit = init; return new Response('x', {headers: {'content-length': String(MAX_BYTES + 1)}}); }));
  assert.equal(requestInit?.redirect, 'error');
  await assert.rejects(downloadFeed('https://example.test/feed', async () => new Response(new Uint8Array(MAX_BYTES + 1))));
});
test('failed refresh retains last known anonymous data and distinguishes empty and disconnected', async () => {
  const feed = calendar(event('UID:a\r\nDTSTART:20261223T100000\r\nDTEND:20261223T110000\r\nSUMMARY:secret\r\n'));
  const source = { id: '1', url: 'https://example.test/private' };
  const first = await refreshSources([source], '2026-12-23', async () => new Response(feed));
  assert.equal(first.view.status, 'fresh'); assert.deepEqual(first.view.intervals, [busy('10:00','11:00')]);
  const stale = await refreshSources(first.sources, '2026-12-23', async () => { throw new Error('secret URL'); });
  assert.equal(stale.view.status, 'stale'); assert.deepEqual(stale.view.intervals, first.view.intervals);
  assert.equal((await refreshSources(first.sources, '2026-12-24', async () => { throw new Error(); })).view.intervals.length, 0);
  assert.equal((await refreshSources([source], '2026-12-23', async () => new Response(calendar('')))).view.status, 'empty');
  assert.equal((await refreshSources([], '2026-12-23', async () => { throw new Error(); })).view.status, 'disconnected');
});
test('embedded timezone rules convert recurring wall times across daylight saving', () => {
  const old = process.env.TZ; process.env.TZ = 'UTC';
  try {
    const zone = 'BEGIN:VTIMEZONE\r\nTZID:Test/Zone\r\nBEGIN:STANDARD\r\nDTSTART:19701025T020000\r\nRRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0000\r\nEND:STANDARD\r\nBEGIN:DAYLIGHT\r\nDTSTART:19700329T010000\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\r\nTZOFFSETFROM:+0000\r\nTZOFFSETTO:+0100\r\nEND:DAYLIGHT\r\nEND:VTIMEZONE\r\n';
    const recurring = event('UID:tz\r\nDTSTART;TZID=Test/Zone:20260328T100000\r\nDTEND;TZID=Test/Zone:20260328T110000\r\nRRULE:FREQ=DAILY;COUNT=3\r\n');
    assert.deepEqual(parseBusy(calendar(zone + recurring), '2026-03-28'), [busy('10:00', '11:00')]);
    assert.deepEqual(parseBusy(calendar(zone + recurring), '2026-03-29'), [busy('09:00', '10:00')]);
  } finally { process.env.TZ = old; }
});
test('VFREEBUSY periods exclude free time and include duration periods', () => {
  const old = process.env.TZ; process.env.TZ = 'UTC';
  try {
    const input = calendar('BEGIN:VFREEBUSY\r\nUID:availability\r\nDTSTAMP:20261223T000000Z\r\nFREEBUSY:20261223T090000Z/PT1H\r\nFREEBUSY;FBTYPE=FREE:20261223T110000Z/20261223T120000Z\r\nEND:VFREEBUSY\r\n');
    assert.deepEqual(parseBusy(input, '2026-12-23'), [busy('09:00', '10:00')]);
  } finally { process.env.TZ = old; }
});

test('exceptions are restricted to their own UID', () => {
  const input = calendar(event('UID:a\r\nDTSTART:20261223T090000\r\nDTEND:20261223T100000\r\nRRULE:FREQ=DAILY;COUNT=2\r\n') + event('UID:b\r\nDTSTART:20261223T090000\r\nDTEND:20261223T100000\r\nRRULE:FREQ=DAILY;COUNT=2\r\n') + event('UID:b\r\nRECURRENCE-ID:20261223T090000\r\nDTSTART:20261223T110000\r\nDTEND:20261223T120000\r\n'));
  assert.deepEqual(parseBusy(input, '2026-12-23'), [busy('09:00','10:00'), busy('11:00','12:00')]);
});

test('prior-day zero-duration event does not invalidate today’s busy event', () => {
  const input = calendar(event('UID:point\r\nDTSTART:20261222T090000\r\n') + event('UID:busy\r\nDTSTART:20261223T100000\r\nDTEND:20261223T110000\r\n'));
  assert.deepEqual(parseBusy(input, '2026-12-23'), [busy('10:00', '11:00')]);
});
