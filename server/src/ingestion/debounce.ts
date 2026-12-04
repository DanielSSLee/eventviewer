/**
 * In-memory debounce cache keyed by (ModuleId, MachineCode).
 * Drops rapid sensor chatter / QoS 1 retries arriving within `debounceSeconds`.
 */
export class DebounceFilter {
  private readonly windowMs: number;
  private readonly lastSeen = new Map<string, number>();
  private droppedCount = 0;
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(debounceSeconds: number) {
    this.windowMs = Math.max(0, debounceSeconds * 1000);
  }

  /**
   * Returns true if the event should be accepted, or false if it should be dropped as chatter.
   */
  public shouldAccept(moduleId: string, machineCode: string, timestampMs: number): boolean {
    if (this.windowMs <= 0) {
      return true;
    }

    const key = `${moduleId}::${machineCode}`;
    const prev = this.lastSeen.get(key);

    if (prev !== undefined && Math.abs(timestampMs - prev) < this.windowMs) {
      this.droppedCount += 1;
      return false;
    }

    this.lastSeen.set(key, timestampMs);
    return true;
  }

  public getDroppedCount(): number {
    return this.droppedCount;
  }

  public getCacheSize(): number {
    return this.lastSeen.size;
  }

  /**
   * Starts periodic eviction of stale keys so memory stays bounded during 24/7 operation.
   */
  public startCleanup(intervalMs = 60_000): void {
    if (this.cleanupTimer) return;
    const ttlMs = Math.max(this.windowMs * 10, 5 * 60_000);
    this.cleanupTimer = setInterval(() => {
      const cutoff = Date.now() - ttlMs;
      for (const [key, ts] of this.lastSeen.entries()) {
        if (ts < cutoff) {
          this.lastSeen.delete(key);
        }
      }
    }, intervalMs);
    this.cleanupTimer.unref();
  }

  public stopCleanup(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }
}
