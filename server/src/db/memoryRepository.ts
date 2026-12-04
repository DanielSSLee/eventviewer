import type {
  ConnectionState,
  EventQueryParams,
  Machine,
  ModuleEventRecord,
  ParsedMqttEvent,
} from '../types.js';
import type { EventRepository } from './repository.js';

interface InternalEvent {
  eventId: number;
  moduleId: string;
  machineId: number;
  passedAtMs: number;
  passedAtIso: string;
}

/**
 * In-memory EventRepository used when MOCK_MODE=true (and in automated tests).
 * Mirrors the exact MSSQL schema semantics, including exact (ModuleId, MachineId, PassedAt)
 * deduplication and LAG(PassedAt) previousSameMachineAt calculation.
 */
export class MemoryRepository implements EventRepository {
  private machinesByCode = new Map<string, Machine>();
  private machinesById = new Map<number, Machine>();
  private events: InternalEvent[] = [];
  private exactKeys = new Set<string>();
  private nextMachineId = 1;
  private nextEventId = 1;
  private readonly maxStoredEvents = 20_000;

  constructor(initialMachines?: Array<{ machineCode: string; name: string }>) {
    if (initialMachines) {
      for (const m of initialMachines) {
        this.ensureMachine(m.machineCode, m.name);
      }
    }
  }

  public async connect(): Promise<void> {
    // No-op in memory mode
  }

  public async disconnect(): Promise<void> {
    // No-op in memory mode
  }

  public getStatus(): ConnectionState {
    return 'mock';
  }

  public ensureMachine(machineCode: string, name?: string): Machine {
    const existing = this.machinesByCode.get(machineCode);
    if (existing) return existing;

    const machine: Machine = {
      machineId: this.nextMachineId++,
      machineCode,
      name: name?.trim() || machineCode,
    };
    this.machinesByCode.set(machineCode, machine);
    this.machinesById.set(machine.machineId, machine);
    return machine;
  }

  public async getMachines(): Promise<Machine[]> {
    return Array.from(this.machinesById.values()).sort((a, b) =>
      a.machineCode.localeCompare(b.machineCode)
    );
  }

  public async updateMachineName(machineId: number, name: string): Promise<Machine | null> {
    const machine = this.machinesById.get(machineId);
    if (!machine) return null;
    const trimmed = name.trim().slice(0, 100);
    machine.name = trimmed || machine.machineCode;
    return { ...machine };
  }

  public async insertBatch(events: ParsedMqttEvent[]): Promise<ModuleEventRecord[]> {
    const inserted: ModuleEventRecord[] = [];

    for (const ev of events) {
      const machine = this.ensureMachine(ev.machineCode, ev.machineName);
      // Truncate to millisecond precision matching MSSQL DATETIME2(3)
      const passedAtMs = ev.passedAt.getTime();
      const passedAtIso = new Date(passedAtMs).toISOString();
      const exactKey = `${ev.moduleId}::${machine.machineId}::${passedAtIso}`;

      // Guard against exact (ModuleId, MachineId, PassedAt) duplicates
      if (this.exactKeys.has(exactKey)) {
        continue;
      }

      // Find the most recent previous pass for the same (ModuleId, MachineId) before or at passedAtMs
      let prevMs: number | null = null;
      for (let i = this.events.length - 1; i >= 0; i--) {
        const candidate = this.events[i];
        if (
          candidate.moduleId === ev.moduleId &&
          candidate.machineId === machine.machineId &&
          candidate.passedAtMs <= passedAtMs
        ) {
          if (prevMs === null || candidate.passedAtMs > prevMs) {
            prevMs = candidate.passedAtMs;
          }
        }
      }

      const internal: InternalEvent = {
        eventId: this.nextEventId++,
        moduleId: ev.moduleId,
        machineId: machine.machineId,
        passedAtMs,
        passedAtIso,
      };

      this.exactKeys.add(exactKey);
      this.events.push(internal);

      inserted.push({
        eventId: internal.eventId,
        moduleId: internal.moduleId,
        machineId: machine.machineId,
        machineCode: machine.machineCode,
        machineName: machine.name,
        passedAt: internal.passedAtIso,
        previousSameMachineAt: prevMs !== null ? new Date(prevMs).toISOString() : null,
      });
    }

    if (this.events.length > this.maxStoredEvents) {
      const removed = this.events.splice(0, this.events.length - this.maxStoredEvents);
      for (const r of removed) {
        this.exactKeys.delete(`${r.moduleId}::${r.machineId}::${r.passedAtIso}`);
      }
    }

    return inserted;
  }

  public async queryEvents(params: EventQueryParams): Promise<ModuleEventRecord[]> {
    const searchLower = params.search?.trim().toLowerCase() || '';
    const fromMs = params.from?.getTime();
    const toMs = params.to?.getTime();
    const limit = Math.min(Math.max(params.limit ?? 500, 1), 2000);

    // Sort chronologically first to compute exact LAG(PassedAt) per (ModuleId, MachineId)
    const chronological = [...this.events].sort(
      (a, b) => a.passedAtMs - b.passedAtMs || a.eventId - b.eventId
    );

    const lastByPair = new Map<string, string>();
    const enriched: ModuleEventRecord[] = [];

    for (const ev of chronological) {
      const pairKey = `${ev.moduleId}::${ev.machineId}`;
      const prevIso = lastByPair.get(pairKey) ?? null;
      lastByPair.set(pairKey, ev.passedAtIso);

      if (params.machineId !== undefined && ev.machineId !== params.machineId) {
        continue;
      }
      if (searchLower && !ev.moduleId.toLowerCase().includes(searchLower)) {
        continue;
      }
      if (fromMs !== undefined && ev.passedAtMs < fromMs) {
        continue;
      }
      if (toMs !== undefined && ev.passedAtMs > toMs) {
        continue;
      }

      const machine = this.machinesById.get(ev.machineId);
      enriched.push({
        eventId: ev.eventId,
        moduleId: ev.moduleId,
        machineId: ev.machineId,
        machineCode: machine?.machineCode ?? String(ev.machineId),
        machineName: machine?.name ?? String(ev.machineId),
        passedAt: ev.passedAtIso,
        previousSameMachineAt: prevIso,
      });
    }

    // Return newest first
    enriched.reverse();
    return enriched.slice(0, limit);
  }
}
