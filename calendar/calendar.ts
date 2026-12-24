import ICAL from 'ical.js';
import type { Commitment } from '../planning/draft';

export const MAX_BYTES = 1024 * 1024;
const MAX_OCCURRENCES = 20000;
export type CalendarSnapshot = { day: string; intervals: Commitment[]; updated: number };
export type CalendarSource = { id: string; url: string; snapshot?: CalendarSnapshot; failed?: boolean };
export type CalendarStatus = 'disconnected' | 'fresh' | 'stale' | 'empty';
export type CalendarView = { status: CalendarStatus; intervals: Commitment[]; updated?: number };
export interface SecretStorage { getItemAsync(key: string): Promise<string | null>; setItemAsync(key: string, value: string): Promise<void>; }
export type FeedFetch = (url: string, init: RequestInit) => Promise<Response>;
const KEY = 'calendar-sources-v1';

export function validateUrl(value: string): string {
  const url = new URL(value.trim());
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.hash) throw new Error('Enter a valid HTTPS calendar link.');
  return url.href;
}
export async function readSources(store: SecretStorage): Promise<CalendarSource[]> {
  const raw = await store.getItemAsync(KEY);
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error('Could not read calendar settings.');
  return parsed as CalendarSource[];
}
export async function saveSources(store: SecretStorage, sources: CalendarSource[]): Promise<void> {
  await store.setItemAsync(KEY, JSON.stringify(sources));
}

function dayBounds(day: string): [Date, Date] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('Invalid day');
  const [y, m, d] = day.split('-').map(Number);
  const start = new Date(y, m - 1, d);
  if (start.getFullYear() !== y || start.getMonth() !== m - 1 || start.getDate() !== d) throw new Error('Invalid day');
  return [start, new Date(y, m - 1, d + 1)];
}
function time(date: Date, endOfDay: Date): string {
  return date.getTime() === endOfDay.getTime() ? '24:00' : `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}
export function mergeBusy(intervals: Commitment[]): Commitment[] {
  const sorted = intervals.map(({start, end}) => ({ title: 'Busy', start, end })).sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  const out: Commitment[] = [];
  for (const item of sorted) {
    const last = out[out.length - 1];
    if (last && item.start <= last.end) { if (item.end > last.end) last.end = item.end; }
    else out.push(item);
  }
  return out;
}
export function parseBusy(data: string, day: string): Commitment[] {
  const [start, end] = dayBounds(day);
  if (!/^BEGIN:VCALENDAR\s*$/im.test(data) || !/^END:VCALENDAR\s*$/im.test(data)) throw new Error('Invalid calendar');
  const root = new ICAL.Component(ICAL.parse(data));
  if (root.name !== 'vcalendar') throw new Error('Invalid calendar');
  const components = root.getAllSubcomponents('vevent');
  for (const component of components) for (const property of component.getAllProperties()) {
    const tzid = property.getParameter('tzid');
    if (tzid && (typeof tzid !== 'string' || (!root.getTimeZoneByID(tzid) && !ICAL.TimezoneService.has(tzid)))) throw new Error('Missing timezone definition');
  }
  const events = components.map(component => new ICAL.Event(component, { exceptions: [] }));
  const masters = events.filter(event => !event.isRecurrenceException());
  const exceptions = events.filter(event => event.isRecurrenceException());
  const intervals: Commitment[] = [];
  const addInterval = (from: ICAL.Time, to: ICAL.Time) => {
      const a = from.toJSDate(); const b = to.toJSDate();
      if (!Number.isFinite(a.getTime()) || !Number.isFinite(b.getTime()) || b < a) throw new Error('Invalid event time');
      if (b.getTime() === a.getTime()) return;
      if (a < end && b > start) {
        const left = new Date(Math.max(a.getTime(), start.getTime()));
        const right = new Date(Math.min(b.getTime(), end.getTime()));
        // Include partially occupied minutes conservatively.
        left.setSeconds(0, 0); if (right.getSeconds() || right.getMilliseconds()) { right.setMinutes(right.getMinutes() + 1, 0, 0); }
        intervals.push({ title: 'Busy', start: time(left, end), end: time(right, end) });
      }
  };
  for (const component of root.getAllSubcomponents('vfreebusy')) for (const property of component.getAllProperties('freebusy')) {
    if (property.getParameter('fbtype') === 'FREE') continue;
    for (const value of property.getValues()) { const period = value as ICAL.Period; addInterval(period.start, period.getEnd()); }
  }
  let count = 0;
  for (const event of masters) {
    for (const exception of exceptions) if (exception.uid === event.uid) event.relateException(exception);
    if (!event.startDate || !event.endDate) throw new Error('Invalid event');
    const add = (instance: ICAL.Event, from: ICAL.Time, to: ICAL.Time) => {
      if (instance.component.getFirstPropertyValue('status') !== 'CANCELLED' && instance.component.getFirstPropertyValue('transp') !== 'TRANSPARENT') addInterval(from, to);
    };
    if (!event.isRecurring()) { add(event, event.startDate, event.endDate); continue; }
    // Include exceptions moved into today even when their original occurrence is later.
    for (const exception of exceptions) if (exception.uid === event.uid && exception.startDate && exception.endDate) add(exception, exception.startDate, exception.endDate);
    const iterator = event.iterator();
    let occurrence: ICAL.Time | null;
    while ((occurrence = iterator.next())) {
      if (++count > MAX_OCCURRENCES) throw new Error('Calendar recurrence limit exceeded');
      // Exceptions can move an occurrence; inspect all occurrences through the end of the day.
      if (occurrence.toJSDate().getTime() > end.getTime() + 86400000 * 2) break;
      const details = event.getOccurrenceDetails(occurrence);
      add(details.item, details.startDate, details.endDate);
    }
  }
  return mergeBusy(intervals);
}
export async function downloadFeed(url: string, fetcher: FeedFetch): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetcher(validateUrl(url), { signal: controller.signal, redirect: 'error', headers: { Accept: 'text/calendar' } });
    if (!response.ok || response.redirected || !response.body) throw new Error('Feed unavailable');
    const length = Number(response.headers.get('content-length'));
    if (length > MAX_BYTES) throw new Error('Feed too large');
    const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.byteLength; if (size > MAX_BYTES) { await reader.cancel(); throw new Error('Feed too large'); }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } finally { clearTimeout(timer); }
}
export async function refreshSources(sources: CalendarSource[], day: string, fetcher: FeedFetch): Promise<{ sources: CalendarSource[]; view: CalendarView }> {
  let failed = false;
  const updated = await Promise.all(sources.map(async source => {
    try { const feed = await downloadFeed(source.url, fetcher); return { ...source, snapshot: { day, intervals: parseBusy(feed, day), updated: Date.now() }, failed: false }; }
    catch { failed = true; return { ...source, failed: true }; }
  }));
  const snapshots = updated.map(source => source.snapshot).filter((snapshot): snapshot is CalendarSnapshot => !!snapshot && snapshot.day === day);
  const intervals = mergeBusy(snapshots.flatMap(snapshot => snapshot.intervals));
  return { sources: updated, view: { status: !sources.length ? 'disconnected' : failed ? 'stale' : intervals.length ? 'fresh' : 'empty', intervals, updated: snapshots.length ? Math.max(...snapshots.map(s => s.updated)) : undefined } };
}

export async function refreshSavedSources(store: SecretStorage, day: string, fetcher: FeedFetch) {
  const result = await refreshSources(await readSources(store), day, fetcher);
  await saveSources(store, result.sources);
  return result;
}
