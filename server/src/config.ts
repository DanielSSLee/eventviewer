import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Locate .env at workspace root first, then fallback to cwd
const candidateEnvPaths = [
  path.resolve(__dirname, '../../.env'),
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), '../.env'),
];

for (const envPath of candidateEnvPaths) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
    break;
  }
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

function parseNumber(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseString(value: string | undefined, fallback: string): string {
  if (value === undefined) return fallback;
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed || fallback;
}

export interface AppConfig {
  port: number;
  mockMode: boolean;
  mssql: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
    encrypt: boolean;
    trustServerCertificate: boolean;
  };
  mqtt: {
    brokerUrl: string;
    topic: string;
    username: string;
    password: string;
  };
  debounceSeconds: number;
  duplicateWarningMinutes: number;
  batchFlushMs: number;
  batchMaxSize: number;
}

export const config: AppConfig = {
  port: parseNumber(process.env.PORT, 3001),
  mockMode: parseBool(process.env.MOCK_MODE, true),
  mssql: {
    host: process.env.MSSQL_HOST || 'localhost',
    port: parseNumber(process.env.MSSQL_PORT, 1433),
    database: process.env.MSSQL_DATABASE || 'EventViewer_Line2',
    user: process.env.MSSQL_USER || 'sa',
    password: process.env.MSSQL_PASSWORD || '',
    encrypt: parseBool(process.env.MSSQL_ENCRYPT, false),
    trustServerCertificate: parseBool(process.env.MSSQL_TRUST_SERVER_CERTIFICATE, true),
  },
  mqtt: {
    brokerUrl: parseString(process.env.MQTT_BROKER_URL, 'mqtt://100.100.0.17:1883'),
    topic: parseString(process.env.MQTT_TOPIC, 'usm/cstx/prod/line2/#'),
    username: parseString(process.env.MQTT_USERNAME, ''),
    password: parseString(process.env.MQTT_PASSWORD, ''),
  },
  debounceSeconds: Math.max(0, parseNumber(process.env.DEBOUNCE_SECONDS, 5)),
  duplicateWarningMinutes: Math.max(1, parseNumber(process.env.DUPLICATE_WARNING_MINUTES, 10)),
  batchFlushMs: Math.max(50, parseNumber(process.env.BATCH_FLUSH_MS, 250)),
  batchMaxSize: Math.max(1, parseNumber(process.env.BATCH_MAX_SIZE, 50)),
};
