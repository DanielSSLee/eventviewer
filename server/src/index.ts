import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { config } from './config.js';
import { MemoryRepository } from './db/memoryRepository.js';
import { MssqlRepository } from './db/mssqlRepository.js';
import type { EventRepository } from './db/repository.js';
import { BatchWriter } from './ingestion/batchWriter.js';
import { DebounceFilter } from './ingestion/debounce.js';
import { MOCK_MACHINES, MockSimulator } from './mqtt/mockSimulator.js';
import { MqttIngestionClient } from './mqtt/mqttClient.js';
import { parseMqttMessage } from './mqtt/parser.js';
import { SseBroadcaster } from './sse.js';
import type { ConnectionState, SystemStatus } from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function bootstrap(): Promise<void> {
  const app = express();
  app.use(cors());
  app.use(express.json());

  const sse = new SseBroadcaster();
  sse.startHeartbeat();

  const debounce = new DebounceFilter(config.debounceSeconds);
  debounce.startCleanup();

  let mqttStatus: ConnectionState = config.mockMode ? 'mock' : 'disconnected';
  let dbStatus: ConnectionState = config.mockMode ? 'mock' : 'disconnected';

  const repository: EventRepository = config.mockMode
    ? new MemoryRepository(MOCK_MACHINES.map((m) => ({ ...m })))
    : new MssqlRepository(config.mssql, (next) => {
        dbStatus = next;
        sse.broadcastStatus(getStatus());
      });

  const batchWriter = new BatchWriter(repository, {
    flushMs: config.batchFlushMs,
    maxBatchSize: config.batchMaxSize,
    onInserted: (inserted) => {
      sse.broadcastEvents(inserted);
      sse.broadcastStatus(getStatus());
    },
    onError: (err) => {
      console.error('[BatchWriter] Flush failed, will retry:', err instanceof Error ? err.message : err);
      sse.broadcastStatus(getStatus());
    },
  });

  function getStatus(): SystemStatus {
    return {
      mockMode: config.mockMode,
      mqttStatus: config.mockMode ? 'mock' : mqttStatus,
      dbStatus: config.mockMode ? 'mock' : repository.getStatus(),
      mqttBrokerLabel: config.mockMode
        ? 'Final Visual Inspection (Simulated)'
        : `Final Visual Inspection (${config.mqtt.brokerUrl})`,
      dbLabel: config.mockMode
        ? 'EventViewer DB (In-Memory Mock)'
        : `${config.mssql.database} (${config.mssql.host})`,
      debounceSeconds: config.debounceSeconds,
      duplicateWarningMinutes: config.duplicateWarningMinutes,
      ingestedCount: batchWriter.getIngestedCount(),
      debouncedCount: debounce.getDroppedCount(),
      queueDepth: batchWriter.getQueueDepth(),
      lastEventAt: batchWriter.getLastEventAt(),
    };
  }

  function handleRawMqttMessage(topic: string, payload: Buffer): void {
    const parsed = parseMqttMessage(topic, payload);
    if (!parsed) {
      if (!config.mockMode && !topic.toLowerCase().endsWith('/cmd')) {
        console.log(
          `[MQTT] Ignored/unparsed message on "${topic}": ${payload.toString('utf8').slice(0, 200)}`
        );
      }
      return;
    }

    const accepted = debounce.shouldAccept(
      parsed.moduleId,
      parsed.machineCode,
      parsed.passedAt.getTime()
    );

    if (!accepted) {
      sse.broadcastStatus(getStatus());
      return;
    }

    batchWriter.enqueue(parsed);
  }

  await repository.connect();
  batchWriter.start();

  let mqttClient: MqttIngestionClient | null = null;
  let mockSimulator: MockSimulator | null = null;

  if (config.mockMode) {
    mockSimulator = new MockSimulator(handleRawMqttMessage);
    await mockSimulator.seedHistorical(repository);
    mockSimulator.start();
    console.log('[Server] Running in MOCK_MODE=true with simulated Line 2 traffic');
  } else {
    mqttClient = new MqttIngestionClient(config.mqtt, {
      onMessage: handleRawMqttMessage,
      onStatusChange: (next) => {
        mqttStatus = next;
        sse.broadcastStatus(getStatus());
      },
    });
    mqttClient.start();
  }

  // ---- REST API Routes ----

  app.get('/api/status', (_req, res) => {
    res.json(getStatus());
  });

  app.get('/api/machines', async (_req, res) => {
    try {
      const machines = await repository.getMachines();
      res.json(machines);
    } catch (err) {
      res.status(503).json({
        error: 'Failed to load machines',
        details: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.put('/api/machines/:machineId', async (req, res) => {
    const machineId = Number(req.params.machineId);
    if (!Number.isInteger(machineId) || machineId <= 0) {
      res.status(400).json({ error: 'Invalid machineId' });
      return;
    }

    const name = typeof req.body?.name === 'string' ? req.body.name : '';
    try {
      const updated = await repository.updateMachineName(machineId, name);
      if (!updated) {
        res.status(404).json({ error: 'Machine not found' });
        return;
      }
      const allMachines = await repository.getMachines();
      sse.broadcastMachines(allMachines);
      res.json(updated);
    } catch (err) {
      res.status(503).json({
        error: 'Failed to update machine name',
        details: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get('/api/events', async (req, res) => {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const machineIdRaw = typeof req.query.machineId === 'string' ? req.query.machineId : undefined;
      const machineId =
        machineIdRaw && machineIdRaw !== 'all' && Number.isFinite(Number(machineIdRaw))
          ? Number(machineIdRaw)
          : undefined;

      const from =
        typeof req.query.from === 'string' && req.query.from.trim()
          ? new Date(req.query.from)
          : undefined;
      const to =
        typeof req.query.to === 'string' && req.query.to.trim()
          ? new Date(req.query.to)
          : undefined;
      const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 500;
      const limit = Number.isFinite(limitRaw) ? limitRaw : 500;

      const events = await repository.queryEvents({
        search,
        machineId,
        from: from && !Number.isNaN(from.getTime()) ? from : undefined,
        to: to && !Number.isNaN(to.getTime()) ? to : undefined,
        limit,
      });

      res.json(events);
    } catch (err) {
      res.status(503).json({
        error: 'Failed to query events',
        details: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get('/api/events/stream', (req, res) => {
    sse.addClient(res, getStatus());
    req.on('close', () => {
      // Handled inside SseBroadcaster
    });
  });

  // Serve built frontend in production when client/dist exists
  const clientDistDir = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  const server = app.listen(config.port, () => {
    console.log(`[Server] Line 2 Event Viewer API listening on http://localhost:${config.port}`);
  });

  const shutdown = async () => {
    console.log('\n[Server] Shutting down...');
    mockSimulator?.stop();
    await mqttClient?.stop();
    batchWriter.stop();
    await batchWriter.flush();
    debounce.stopCleanup();
    sse.stopHeartbeat();
    await repository.disconnect();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void bootstrap();
