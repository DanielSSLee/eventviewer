import type { Response } from 'express';
import type { Machine, ModuleEventRecord, SystemStatus } from './types.js';

/**
 * Manages Server-Sent Events (SSE) clients for real-time event and status streaming.
 */
export class SseBroadcaster {
  private clients = new Set<Response>();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  public startHeartbeat(intervalMs = 20_000): void {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => {
      for (const res of this.clients) {
        res.write(': heartbeat\n\n');
      }
    }, intervalMs);
    this.heartbeatTimer.unref();
  }

  public stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  public addClient(res: Response, initialStatus: SystemStatus): void {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    this.clients.add(res);
    this.sendToClient(res, 'status', initialStatus);

    res.on('close', () => {
      this.clients.delete(res);
    });
  }

  public broadcastEvents(events: ModuleEventRecord[]): void {
    if (events.length === 0 || this.clients.size === 0) return;
    const payload = `event: events\ndata: ${JSON.stringify(events)}\n\n`;
    for (const res of this.clients) {
      res.write(payload);
    }
  }

  public broadcastStatus(status: SystemStatus): void {
    if (this.clients.size === 0) return;
    const payload = `event: status\ndata: ${JSON.stringify(status)}\n\n`;
    for (const res of this.clients) {
      res.write(payload);
    }
  }

  public broadcastMachines(machines: Machine[]): void {
    if (this.clients.size === 0) return;
    const payload = `event: machines\ndata: ${JSON.stringify(machines)}\n\n`;
    for (const res of this.clients) {
      res.write(payload);
    }
  }

  private sendToClient(res: Response, eventName: string, data: unknown): void {
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
  }
}
