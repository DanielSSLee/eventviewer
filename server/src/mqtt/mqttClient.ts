import mqtt, { type MqttClient } from 'mqtt';
import type { AppConfig } from '../config.js';
import type { ConnectionState } from '../types.js';

export interface MqttIngestCallbacks {
  onMessage: (topic: string, payload: Buffer) => void;
  onStatusChange: (status: ConnectionState) => void;
}

/**
 * Connects to the Final Visual Inspection / Line 2 MQTT broker with automatic reconnect
 * and forwards raw topic/payload frames into the ingestion pipeline.
 */
export class MqttIngestionClient {
  private readonly cfg: AppConfig['mqtt'];
  private readonly callbacks: MqttIngestCallbacks;
  private client: MqttClient | null = null;
  private status: ConnectionState = 'disconnected';

  constructor(cfg: AppConfig['mqtt'], callbacks: MqttIngestCallbacks) {
    this.cfg = cfg;
    this.callbacks = callbacks;
  }

  private setStatus(next: ConnectionState): void {
    if (this.status !== next) {
      this.status = next;
      this.callbacks.onStatusChange(next);
    }
  }

  public getStatus(): ConnectionState {
    return this.status;
  }

  public start(): void {
    this.setStatus('connecting');
    const client = mqtt.connect(this.cfg.brokerUrl, {
      username: this.cfg.username || undefined,
      password: this.cfg.password || undefined,
      reconnectPeriod: 3_000,
      connectTimeout: 10_000,
      clean: true,
      clientId: `line2-event-viewer-${Math.random().toString(16).slice(2, 8)}`,
    });

    this.client = client;

    client.on('connect', () => {
      console.log(`[MQTT] Connected to ${this.cfg.brokerUrl}`);
      this.setStatus('connected');
      client.subscribe(this.cfg.topic, { qos: 1 }, (err) => {
        if (err) {
          console.error(`[MQTT] Failed to subscribe to ${this.cfg.topic}:`, err.message);
        } else {
          console.log(`[MQTT] Subscribed to ${this.cfg.topic}`);
        }
      });
    });

    client.on('reconnect', () => {
      this.setStatus('connecting');
    });

    client.on('offline', () => {
      this.setStatus('disconnected');
    });

    client.on('close', () => {
      this.setStatus('disconnected');
    });

    client.on('error', (err) => {
      console.error('[MQTT] Client error:', err.message);
      this.setStatus('disconnected');
    });

    client.on('message', (topic, payload) => {
      this.callbacks.onMessage(topic, payload);
    });
  }

  public async stop(): Promise<void> {
    if (!this.client) return;
    await new Promise<void>((resolve) => {
      this.client?.end(false, {}, () => resolve());
    });
    this.client = null;
    this.setStatus('disconnected');
  }
}
