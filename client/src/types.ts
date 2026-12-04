export type ConnectionState = 'connected' | 'connecting' | 'disconnected' | 'mock';

export interface Machine {
  machineId: number;
  machineCode: string;
  name: string;
}

export interface ModuleEventRecord {
  eventId: number;
  moduleId: string;
  machineId: number;
  machineCode: string;
  machineName: string;
  passedAt: string; // ISO UTC
  previousSameMachineAt: string | null; // ISO UTC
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

export type TimeRangePreset = '1h' | '8h' | '24h' | 'custom';
export type ActiveTab = 'module' | 'machine' | 'raw';

export interface DuplicateInfo {
  isWarning: boolean;
  deltaSeconds: number;
}
