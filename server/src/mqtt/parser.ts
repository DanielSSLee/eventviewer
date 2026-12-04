import type { ParsedMqttEvent } from '../types.js';

/**
 * Control / non-event topic suffixes that should be ignored by ingestion.
 * Example: `usm/cstx/prod/line2/CH88/cmd` is a command channel, not a module pass event.
 */
const IGNORED_TOPIC_SUFFIXES = new Set([
  'cmd',
  'command',
  'ack',
  'heartbeat',
  'health',
  'status',
  'config',
  'lwt',
]);

/**
 * Extracts a machine code from topics matching `usm/cstx/prod/line2/<MACHINE_CODE>/...`
 * or falls back to the second-to-last / last meaningful topic segment.
 */
function extractMachineCodeFromTopic(topic: string): string | null {
  const segments = topic
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) return null;

  const lastSegment = segments[segments.length - 1].toLowerCase();
  if (IGNORED_TOPIC_SUFFIXES.has(lastSegment)) {
    return null;
  }

  // Standard Line 2 hierarchy: usm / cstx / prod / line2 / <MACHINE_CODE> / [subtopic]
  if (
    segments.length >= 5 &&
    segments[0].toLowerCase() === 'usm' &&
    segments[3].toLowerCase().startsWith('line')
  ) {
    return segments[4];
  }

  // Fallback for shorter custom topics like `line2/FVI-01/event`
  if (segments.length >= 2) {
    const candidate = segments[segments.length - 1];
    if (['event', 'events', 'pass', 'grade', 'scan', 'result', 'telemetry'].includes(candidate.toLowerCase())) {
      return segments[segments.length - 2];
    }
    return candidate;
  }

  return segments[0];
}

function pickString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return null;
}

function parseTimestamp(raw: unknown): Date {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw;
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    // Handle Unix seconds vs milliseconds
    const ms = raw < 1e12 ? raw * 1000 : raw;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const d = new Date(raw.trim());
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

/**
 * Dedicated MQTT message parser for the Final Visual Inspection / Line 2 broker.
 *
 * Customize this function if your equipment publishes a different payload schema.
 *
 * Supported formats out of the box:
 * 1. JSON payload (recommended):
 *    Topic: `usm/cstx/prod/line2/CH88/grade` (or `.../event`, `.../scan`)
 *    Payload: `{ "moduleId": "USM26040100123", "machineCode": "CH88", "passedAt": "2026-12-04T14:05:12.123Z" }`
 *    (Also recognizes `module_id`, `serial`, `serialNumber`, `serial_number`, `sn`, `barcode`,
 *     and `machine`, `station`, `stationCode`, `equipment`, `timestamp`, `ts`.)
 * 2. Plain-text serial number payload:
 *    Topic: `usm/cstx/prod/line2/CH88/scan`
 *    Payload: `USM26040100123`
 */
export function parseMqttMessage(topic: string, payload: Buffer): ParsedMqttEvent | null {
  const segments = topic
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length > 0 && IGNORED_TOPIC_SUFFIXES.has(segments[segments.length - 1].toLowerCase())) {
    return null;
  }

  const rawText = payload.toString('utf8').trim();
  if (!rawText) return null;

  const topicMachineCode = extractMachineCodeFromTopic(topic);

  // Attempt JSON parsing first
  if (rawText.startsWith('{') && rawText.endsWith('}')) {
    try {
      const data = JSON.parse(rawText) as Record<string, unknown>;
      if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return null;
      }

      const moduleId = pickString(data, [
        'moduleId',
        'module_id',
        'serial',
        'serialNumber',
        'serial_number',
        'sn',
        'barcode',
        'moduleSerial',
        'id',
      ]);

      const machineCode =
        pickString(data, ['machineCode', 'machine_code', 'machine', 'station', 'stationCode', 'equipment']) ??
        topicMachineCode;

      if (!moduleId || !machineCode) {
        return null;
      }

      const machineName =
        pickString(data, ['machineName', 'machine_name', 'stationName', 'station_name']) ?? undefined;

      const passedAt = parseTimestamp(
        data.passedAt ?? data.passed_at ?? data.timestamp ?? data.ts ?? data.time ?? data.createdAt
      );

      return {
        moduleId: moduleId.slice(0, 64),
        machineCode: machineCode.slice(0, 50),
        machineName: machineName?.slice(0, 100),
        passedAt,
      };
    } catch {
      return null;
    }
  }

  // Fallback: plain-text single serial token (no whitespace or control chars)
  if (!/\s/.test(rawText) && topicMachineCode) {
    return {
      moduleId: rawText.slice(0, 64),
      machineCode: topicMachineCode.slice(0, 50),
      passedAt: new Date(),
    };
  }

  return null;
}
