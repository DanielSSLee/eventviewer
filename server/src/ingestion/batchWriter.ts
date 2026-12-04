import type { EventRepository } from '../db/repository.js';
import type { ModuleEventRecord, ParsedMqttEvent } from '../types.js';

export interface BatchWriterOptions {
  flushMs: number;
  maxBatchSize: number;
  maxQueueSize?: number;
  onInserted?: (events: ModuleEventRecord[]) => void;
  onError?: (err: unknown) => void;
}

/**
 * Buffers accepted events and flushes them in batches to the repository so rapid bursts
 * do not overwhelm MSSQL.
 */
export class BatchWriter {
  private readonly repository: EventRepository;
  private readonly flushMs: number;
  private readonly maxBatchSize: number;
  private readonly maxQueueSize: number;
  private readonly onInserted?: (events: ModuleEventRecord[]) => void;
  private readonly onError?: (err: unknown) => void;

  private queue: ParsedMqttEvent[] = [];
  private flushing = false;
  private timer: NodeJS.Timeout | null = null;
  private ingestedCount = 0;
  private lastEventAt: string | null = null;

  constructor(repository: EventRepository, options: BatchWriterOptions) {
    this.repository = repository;
    this.flushMs = options.flushMs;
    this.maxBatchSize = options.maxBatchSize;
    this.maxQueueSize = options.maxQueueSize ?? 10_000;
    this.onInserted = options.onInserted;
    this.onError = options.onError;
  }

  public start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.flush();
    }, this.flushMs);
    this.timer.unref();
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public enqueue(event: ParsedMqttEvent): void {
    if (this.queue.length >= this.maxQueueSize) {
      // Drop oldest entry to prevent unbounded memory growth during prolonged DB outage
      this.queue.shift();
    }
    this.queue.push(event);

    if (this.queue.length >= this.maxBatchSize) {
      void this.flush();
    }
  }

  public async flush(): Promise<void> {
    if (this.flushing || this.queue.length === 0) return;
    this.flushing = true;

    const batch = this.queue.splice(0, this.maxBatchSize);
    try {
      const inserted = await this.repository.insertBatch(batch);
      if (inserted.length > 0) {
        this.ingestedCount += inserted.length;
        this.lastEventAt = inserted[inserted.length - 1].passedAt;
        this.onInserted?.(inserted);
      }
    } catch (err) {
      // Re-queue failed batch at the front for retry on next flush
      this.queue.unshift(...batch);
      if (this.queue.length > this.maxQueueSize) {
        this.queue.length = this.maxQueueSize;
      }
      this.onError?.(err);
    } finally {
      this.flushing = false;
    }
  }

  public getQueueDepth(): number {
    return this.queue.length;
  }

  public getIngestedCount(): number {
    return this.ingestedCount;
  }

  public getLastEventAt(): string | null {
    return this.lastEventAt;
  }
}
