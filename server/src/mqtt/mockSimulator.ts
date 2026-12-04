import type { EventRepository } from '../db/repository.js';
import type { ParsedMqttEvent } from '../types.js';

export const MOCK_MACHINES = [
  { machineCode: 'EL01', name: 'EL Imaging' },
  { machineCode: 'JB01', name: 'J-Box Attach' },
  { machineCode: 'FLSH01', name: 'Flasher / IV Test' },
  { machineCode: 'CH88', name: 'Final Visual Inspection' },
  { machineCode: 'PACK01', name: 'Auto Packing' },
] as const;

interface ActiveModule {
  moduleId: string;
  nextStationIdx: number;
  lastStationCode?: string;
  lastPassedAtMs?: number;
}

/**
 * Simulates Line 2 MQTT traffic when MOCK_MODE=true.
 * Feeds raw MQTT topic/payload buffers through the exact same parser -> debounce -> batch writer
 * pipeline as the live broker so all ingestion logic can be verified locally.
 */
export class MockSimulator {
  private readonly onRawMessage: (topic: string, payload: Buffer) => void;
  private timer: NodeJS.Timeout | null = null;
  private serialCounter = 1040;
  private activeModules: ActiveModule[] = [];
  private recentCompleted: Array<{ moduleId: string; machineCode: string; passedAtMs: number }> = [];

  constructor(onRawMessage: (topic: string, payload: Buffer) => void) {
    this.onRawMessage = onRawMessage;
  }

  private nextSerial(): string {
    this.serialCounter += 1;
    return `USM261204${String(this.serialCounter).padStart(4, '0')}`;
  }

  /**
   * Seeds realistic historical data spanning the last ~45 minutes, including
   * a few short-span duplicate scans (e.g., rework at CH88 / FLSH01).
   */
  public async seedHistorical(repository: EventRepository): Promise<void> {
    const now = Date.now();
    const events: ParsedMqttEvent[] = [];

    // Generate 10 completed or in-progress modules over the past 45 minutes
    for (let i = 0; i < 10; i++) {
      const moduleId = this.nextSerial();
      const startOffsetMin = 42 - i * 3.8;
      let cursorMs = now - startOffsetMin * 60_000;
      const stationsToPass = i < 7 ? MOCK_MACHINES.length : Math.min(MOCK_MACHINES.length, 2 + (i % 3));

      for (let s = 0; s < stationsToPass; s++) {
        const machine = MOCK_MACHINES[s];
        events.push({
          moduleId,
          machineCode: machine.machineCode,
          machineName: machine.name,
          passedAt: new Date(Math.min(cursorMs, now - 8_000)),
        });

        // Inject a realistic short-span rework duplicate on specific modules
        if ((i === 3 && machine.machineCode === 'CH88') || (i === 6 && machine.machineCode === 'FLSH01')) {
          const reworkDeltaMs = i === 3 ? 134_000 : 265_000; // 2m 14s and 4m 25s
          cursorMs += reworkDeltaMs;
          events.push({
            moduleId,
            machineCode: machine.machineCode,
            machineName: machine.name,
            passedAt: new Date(Math.min(cursorMs, now - 6_000)),
          });
        }

        if (i === 8 && machine.machineCode === 'CH88') {
          cursorMs += 92_000; // 1m 32s ago
          events.push({
            moduleId,
            machineCode: machine.machineCode,
            machineName: machine.name,
            passedAt: new Date(Math.min(cursorMs, now - 5_000)),
          });
        }

        cursorMs += (55 + ((i * 19 + s * 23) % 75)) * 1000;
      }

      if (stationsToPass < MOCK_MACHINES.length) {
        this.activeModules.push({
          moduleId,
          nextStationIdx: stationsToPass,
          lastStationCode: MOCK_MACHINES[stationsToPass - 1].machineCode,
          lastPassedAtMs: cursorMs,
        });
      } else {
        this.recentCompleted.push({
          moduleId,
          machineCode: 'CH88',
          passedAtMs: now - (3 + (i % 5)) * 60_000,
        });
      }
    }

    events.sort((a, b) => a.passedAt.getTime() - b.passedAt.getTime());
    await repository.insertBatch(events);
  }

  public start(): void {
    if (this.timer) return;

    this.timer = setInterval(() => {
      this.emitTick();
    }, 2_600);
    this.timer.unref();
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private emitTick(): void {
    const roll = Math.random();

    // 12% chance: simulate a rework / double-scan at CH88 or FLSH01 (> debounce, < warning window)
    if (roll < 0.12 && this.recentCompleted.length > 0) {
      const idx = Math.floor(Math.random() * this.recentCompleted.length);
      const picked = this.recentCompleted[idx];
      const machine = MOCK_MACHINES.find((m) => m.machineCode === picked.machineCode) ?? MOCK_MACHINES[3];
      this.publish(picked.moduleId, machine.machineCode, machine.name, new Date());
      return;
    }

    // Ensure at least 3 active modules are moving down the line
    if (this.activeModules.length < 3 || roll > 0.72) {
      this.activeModules.push({
        moduleId: this.nextSerial(),
        nextStationIdx: 0,
      });
    }

    const modIdx = Math.floor(Math.random() * this.activeModules.length);
    const mod = this.activeModules[modIdx];
    const machine = MOCK_MACHINES[mod.nextStationIdx];
    const now = new Date();

    this.publish(mod.moduleId, machine.machineCode, machine.name, now);

    // 25% chance: simulate rapid sensor chatter 800ms later (should be dropped by DebounceFilter)
    if (Math.random() < 0.25) {
      const chatterModule = mod.moduleId;
      const chatterCode = machine.machineCode;
      const chatterName = machine.name;
      setTimeout(() => {
        this.publish(chatterModule, chatterCode, chatterName, new Date());
      }, 800).unref();
    }

    // Also occasionally emit a /cmd message to prove parser ignores control topics
    if (Math.random() < 0.15) {
      this.onRawMessage(
        'usm/cstx/prod/line2/CH88/cmd',
        Buffer.from(JSON.stringify({ action: 'pulse', durationSec: 1.5 }))
      );
    }

    mod.lastStationCode = machine.machineCode;
    mod.lastPassedAtMs = now.getTime();
    mod.nextStationIdx += 1;

    if (mod.nextStationIdx >= MOCK_MACHINES.length) {
      this.activeModules.splice(modIdx, 1);
      this.recentCompleted.push({
        moduleId: mod.moduleId,
        machineCode: 'CH88',
        passedAtMs: now.getTime(),
      });
      if (this.recentCompleted.length > 12) {
        this.recentCompleted.shift();
      }
    }
  }

  private publish(moduleId: string, machineCode: string, machineName: string, passedAt: Date): void {
    const topic = `usm/cstx/prod/line2/${machineCode}/grade`;
    const payload = Buffer.from(
      JSON.stringify({
        moduleId,
        machineCode,
        machineName,
        passedAt: passedAt.toISOString(),
      }),
      'utf8'
    );
    this.onRawMessage(topic, payload);
  }
}
