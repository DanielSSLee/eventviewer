import type { ParsedMqttEvent } from '../types.js';

/**
 * Control / response topic suffixes that should be ignored by ingestion.
 * Examples:
 *  - `usm/cstx/prod/line2/CH88/cmd`
 *  - `usm/cstx/prod/line2/CH90/return`
 */
const IGNORED_TOPIC_SUFFIXES = new Set([
  'cmd',
  'command',
  'return',
  'ack',
  'heartbeat',
  'health',
  'status',
  'config',
  'lwt',
]);

const PLACEHOLDER_IDS = new Set(['', '0', 'null', 'none', 'n/a', 'na', 'undefined']);

/**
 * Extracts a machine code from topics matching `usm/cstx/prod/line2/<MACHINE_CODE>`
 * or `usm/cstx/prod/line2/<MACHINE_CODE>/<subtopic>`.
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

  // Standard Line 2 hierarchy: usm / cstx / prod / line2 / <MACHINE_CODE> [/ subtopic]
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

/**
 * Unwraps 1-element PLC tag arrays (e.g. `["USM0122711260044"]` -> `"USM0122711260044"`).
 */
function unwrapScalar(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.length > 0 ? value[0] : undefined;
  }
  return value;
}

/**
 * Case-insensitive string field lookup that supports both scalar and 1-element array values.
 */
function pickString(obj: Record<string, unknown>, candidateKeysLower: string[]): string | null {
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(obj)) {
    lowerMap.set(k.toLowerCase(), v);
  }

  for (const key of candidateKeysLower) {
    if (!lowerMap.has(key)) continue;
    const val = unwrapScalar(lowerMap.get(key));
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
  const unwrapped = unwrapScalar(raw);
  if (unwrapped instanceof Date && !Number.isNaN(unwrapped.getTime())) {
    return unwrapped;
  }
  if (typeof unwrapped === 'number' && Number.isFinite(unwrapped)) {
    const ms = unwrapped < 1e12 ? unwrapped * 1000 : unwrapped;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (typeof unwrapped === 'string' && unwrapped.trim().length > 0) {
    const d = new Date(unwrapped.trim());
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

/**
 * Dedicated MQTT message parser for the Line 2 / Final Visual Inspection broker.
 *
 * Handles live Line 2 PLC payloads such as:
 *   Topic:   `usm/cstx/prod/line2/CH90`
 *   Payload: `{ "ID" : [ "USM0122711260044" ], "Arrival" : [ 1 ] }`
 *
 *   Topic:   `usm/cstx/prod/line2/CH91`
 *   Payload: `{ "ID" : [ "USM0122711260044" ] }`
 *
 * Also supports standard scalar JSON payloads and plain-text serial payloads.
 * Ignores control/response subtopics (`/cmd`, `/return`, `/ack`, etc.) and messages without an ID.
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
        'id',
        'moduleid',
        'module_id',
        'serial',
        'serialnumber',
        'serial_number',
        'sn',
        'barcode',
        'moduleserial',
      ]);

      if (!moduleId || PLACEHOLDER_IDS.has(moduleId.toLowerCase())) {
        return null;
      }

      const machineCode =
        pickString(data, [
          'machinecode',
          'machine_code',
          'machine',
          'station',
          'stationcode',
          'equipment',
        ]) ?? topicMachineCode;

      if (!machineCode) {
        return null;
      }

      const machineName =
        pickString(data, ['machinename', 'machine_name', 'stationname', 'station_name']) ?? undefined;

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

  // Fallback: plain-text single serial token (no whitespace)
  if (!/\s/.test(rawText) && !PLACEHOLDER_IDS.has(rawText.toLowerCase()) && topicMachineCode) {
    return {
      moduleId: rawText.slice(0, 64),
      machineCode: topicMachineCode.slice(0, 50),
      passedAt: new Date(),
    };
  }

  return null;
}
