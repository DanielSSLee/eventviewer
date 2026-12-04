import type { ConnectionState, EventQueryParams, Machine, ModuleEventRecord, ParsedMqttEvent } from '../types.js';

export interface EventRepository {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  getStatus(): ConnectionState;
  getMachines(): Promise<Machine[]>;
  updateMachineName(machineId: number, name: string): Promise<Machine | null>;
  insertBatch(events: ParsedMqttEvent[]): Promise<ModuleEventRecord[]>;
  queryEvents(params: EventQueryParams): Promise<ModuleEventRecord[]>;
}
