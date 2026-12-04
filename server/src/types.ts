export type ConnectionState = 'connected' | 'connecting' | 'disconnected' | 'mock';

export interface Machine {
  machineId: number;
  machineCode: string;
  name: string;
}

export interface ParsedMqttEvent {
  moduleId: string;
  machineCode: string;
  machineName?: string;
  passedAt: Date;
}

export interface ModuleEventRecord {
  eventId: number;
  moduleId: string;
  machineId: number;
  machineCode: string;
  machineName: string;
  passedAt: string; // ISO-8601 UTC string
  /** Previous UTC timestamp when the same ModuleId passed through the same MachineId, if any */
  previousSameMachineAt: string | null;
}

export interface EventQueryParams {
  search?: string;
  machineId?: number;
  from?: Date;
  to?: Date;
  limit?: number;
}

export interface SystemStatus {
  mockMode: boolean;
  mqttStatus: ConnectionState;
  dbStatus: ConnectionState;
  mqttBrokerLabel: string;
  dbLabel: string;
  debounceSeconds: number;
  duplicateWarningMinutes: number;
  ingestedCount: number;
  debouncedCount: number;
  queueDepth: number;
  lastEventAt: string | null;
}
