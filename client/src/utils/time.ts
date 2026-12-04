import type { DuplicateInfo, ModuleEventRecord } from '../types';

const CENTRAL_TIMEZONE = 'America/Chicago';

const timeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: CENTRAL_TIMEZONE,
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const fullDateTimeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: CENTRAL_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
  timeZoneName: 'short',
});

/**
 * Formats an ISO UTC string into compact Texas Central Time (MM/DD HH:mm:ss).
 */
export function formatCentralTimestamp(isoUtc: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return isoUtc;
  return timeFormatter.format(date).replace(',', '');
}

/**
 * Formats a full tooltip showing both Central Time (CST/CDT) and raw UTC.
 */
export function formatTimestampTooltip(isoUtc: string): string {
  const date = new Date(isoUtc);
  if (Number.isNaN(date.getTime())) return isoUtc;
  return `${fullDateTimeFormatter.format(date)} | UTC: ${isoUtc}`;
}

/**
 * Formats a duration in seconds as a compact human-readable string (e.g., "2m 14s", "45s", "1h 04m").
 */
export function formatDurationSeconds(totalSeconds: number): string {
  const secs = Math.max(0, Math.round(totalSeconds));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const remSecs = secs % 60;
  if (mins < 60) {
    return remSecs > 0 ? `${mins}m ${remSecs}s` : `${mins}m`;
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hours}h ${String(remMins).padStart(2, '0')}m`;
}

/**
 * Evaluates whether an event triggers the Short-Span Duplicate Warning for the given window (minutes).
 */
export function evaluateDuplicateWarning(
  event: ModuleEventRecord,
  windowMinutes: number
): DuplicateInfo | null {
  if (!event.previousSameMachineAt) return null;
  const currentMs = Date.parse(event.passedAt);
  const prevMs = Date.parse(event.previousSameMachineAt);
  if (Number.isNaN(currentMs) || Number.isNaN(prevMs)) return null;

  const deltaSeconds = (currentMs - prevMs) / 1000;
  if (deltaSeconds < 0) return null;

  return {
    isWarning: deltaSeconds <= windowMinutes * 60,
    deltaSeconds,
  };
}

/**
 * Converts a Date to a local `datetime-local` input value (YYYY-MM-DDTHH:mm) in Central Time.
 */
export function toCentralDateTimeInput(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CENTRAL_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const hour = map.hour === '24' ? '00' : map.hour;
  return `${map.year}-${map.month}-${map.day}T${hour}:${map.minute}`;
}
