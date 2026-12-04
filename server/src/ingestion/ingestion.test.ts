import assert from 'node:assert/strict';
import test from 'node:test';
import { MemoryRepository } from '../db/memoryRepository.js';
import { parseMqttMessage } from '../mqtt/parser.js';
import { BatchWriter } from './batchWriter.js';
import { DebounceFilter } from './debounce.js';

test('parseMqttMessage extracts moduleId, machineCode from Line 2 topic and JSON payload', () => {
  const parsed = parseMqttMessage(
    'usm/cstx/prod/line2/CH88/grade',
    Buffer.from(
      JSON.stringify({
        serialNumber: 'USM2612040001',
        passedAt: '2026-12-04T14:05:12.123Z',
      })
    )
  );

  assert.ok(parsed);
  assert.equal(parsed.moduleId, 'USM2612040001');
  assert.equal(parsed.machineCode, 'CH88');
  assert.equal(parsed.passedAt.toISOString(), '2026-12-04T14:05:12.123Z');
});

test('parseMqttMessage ignores command (/cmd) and return (/return) control topics', () => {
  const cmd = parseMqttMessage(
    'usm/cstx/prod/line2/CH88/cmd',
    Buffer.from(JSON.stringify({ moduleId: 'USM2612040001', pulse: 1.5 }))
  );
  assert.equal(cmd, null);

  const ret = parseMqttMessage(
    'usm/cstx/prod/line2/CH90/return',
    Buffer.from('{"ID":["USM0122711260044"],"Bin":[5],"timestamp":["2026-12-04 09:20:16"]}')
  );
  assert.equal(ret, null);
});

test('parseMqttMessage handles live Line 2 array-wrapped uppercase ID payloads', () => {
  const ch90 = parseMqttMessage(
    'usm/cstx/prod/line2/CH90',
    Buffer.from('{ "ID" : [ "USM0122711260044" ], "Arrival" : [ 1 ] }')
  );
  assert.ok(ch90);
  assert.equal(ch90.moduleId, 'USM0122711260044');
  assert.equal(ch90.machineCode, 'CH90');

  const ch94NoId = parseMqttMessage(
    'usm/cstx/prod/line2/CH94',
    Buffer.from('{ "REQ" : [ true ] }')
  );
  assert.equal(ch94NoId, null);
});

test('parseMqttMessage supports plain-text serial payloads', () => {
  const parsed = parseMqttMessage(
    'usm/cstx/prod/line2/EL01/scan',
    Buffer.from('USM2612040099')
  );
  assert.ok(parsed);
  assert.equal(parsed.moduleId, 'USM2612040099');
  assert.equal(parsed.machineCode, 'EL01');
});

test('DebounceFilter drops rapid chatter within DEBOUNCE_SECONDS and allows later scans', () => {
  const filter = new DebounceFilter(5);
  const t0 = Date.parse('2026-12-04T14:00:00.000Z');

  assert.equal(filter.shouldAccept('MOD-1', 'CH88', t0), true);
  assert.equal(filter.shouldAccept('MOD-1', 'CH88', t0 + 1200), false);
  assert.equal(filter.shouldAccept('MOD-1', 'CH88', t0 + 4999), false);
  // Different machine for same module is accepted
  assert.equal(filter.shouldAccept('MOD-1', 'PACK01', t0 + 2000), true);
  // Same machine after 5s debounce window is accepted
  assert.equal(filter.shouldAccept('MOD-1', 'CH88', t0 + 5000), true);
  assert.equal(filter.getDroppedCount(), 2);
});

test('MemoryRepository guards exact duplicates and computes previousSameMachineAt', async () => {
  const repo = new MemoryRepository();
  const t1 = new Date('2026-12-04T14:00:00.000Z');
  const t2 = new Date('2026-12-04T14:02:14.000Z'); // 2m 14s later

  const inserted = await repo.insertBatch([
    { moduleId: 'MOD-A', machineCode: 'CH88', machineName: 'Final Visual Inspection', passedAt: t1 },
    // Exact duplicate (same ModuleId, MachineId, PassedAt) -> must be ignored
    { moduleId: 'MOD-A', machineCode: 'CH88', machineName: 'Final Visual Inspection', passedAt: t1 },
    // Rework 2m 14s later -> must be inserted with previousSameMachineAt = t1
    { moduleId: 'MOD-A', machineCode: 'CH88', machineName: 'Final Visual Inspection', passedAt: t2 },
  ]);

  assert.equal(inserted.length, 2);
  assert.equal(inserted[0].previousSameMachineAt, null);
  assert.equal(inserted[1].previousSameMachineAt, t1.toISOString());

  const queried = await repo.queryEvents({ search: 'MOD-A' });
  assert.equal(queried.length, 2);
  // Newest first
  assert.equal(queried[0].passedAt, t2.toISOString());
  assert.equal(queried[0].previousSameMachineAt, t1.toISOString());
});

test('BatchWriter flushes queued events cleanly and notifies listeners', async () => {
  const repo = new MemoryRepository();
  const received: number[] = [];

  const writer = new BatchWriter(repo, {
    flushMs: 50,
    maxBatchSize: 10,
    onInserted: (rows) => {
      received.push(rows.length);
    },
  });

  writer.enqueue({
    moduleId: 'MOD-B',
    machineCode: 'EL01',
    passedAt: new Date('2026-12-04T14:10:00.000Z'),
  });
  writer.enqueue({
    moduleId: 'MOD-B',
    machineCode: 'JB01',
    passedAt: new Date('2026-12-04T14:11:00.000Z'),
  });

  await writer.flush();

  assert.equal(writer.getQueueDepth(), 0);
  assert.equal(writer.getIngestedCount(), 2);
  assert.deepEqual(received, [2]);
});
