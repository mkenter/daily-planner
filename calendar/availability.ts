import { mergeBusy, type CalendarStatus } from './calendar';
import type { Commitment } from '../planning/draft';

export function calendarAvailability(status: CalendarStatus, intervals: Commitment[], now: string, hasFile: boolean, loading: boolean, manual: Commitment[] = []) {
  const remaining = intervals.filter(interval => interval.end > now);
  const next = mergeBusy([...remaining, ...manual]).find(interval => interval.end > now);
  if (loading) return { summary: 'Updating availability…', remaining };
  if (status === 'stale') return { summary: 'Calendar unavailable. Showing saved busy times if available.', remaining };
  if (status === 'disconnected' && !hasFile) return { summary: 'No calendar connected.', remaining };
  if (!next) return { summary: 'No more busy time on the calendar today.', remaining };
  if (next.start === '00:00' && next.end === '24:00') return { summary: 'Busy all day', remaining };
  return { summary: next.start <= now ? `Busy until ${next.end === '24:00' ? 'midnight' : next.end}` : `Free until ${next.start}`, remaining };
}
