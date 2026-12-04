import sql from 'mssql';
import type { AppConfig } from '../config.js';
import type {
  ConnectionState,
  EventQueryParams,
  Machine,
  ModuleEventRecord,
  ParsedMqttEvent,
} from '../types.js';
import type { EventRepository } from './repository.js';

/**
 * MSSQL EventRepository for the standalone Production Line Event Viewer database.
 * Uses pure-JS Tedious driver (`mssql`) — no Windows ODBC driver required.
 */
export class MssqlRepository implements EventRepository {
  private readonly sqlConfig: sql.config;
  private pool: sql.ConnectionPool | null = null;
  private status: ConnectionState = 'disconnected';
  private machineCache = new Map<string, Machine>();
  private reconnectTimer: NodeJS.Timeout | null = null;
  private onStatusChange?: (status: ConnectionState) => void;

  constructor(cfg: AppConfig['mssql'], onStatusChange?: (status: ConnectionState) => void) {
    this.onStatusChange = onStatusChange;
    this.sqlConfig = {
      server: cfg.host,
      port: cfg.port,
      database: cfg.database,
      user: cfg.user,
      password: cfg.password,
      options: {
        encrypt: cfg.encrypt,
        trustServerCertificate: cfg.trustServerCertificate,
        enableArithAbort: true,
      },
      pool: {
        max: 10,
        min: 1,
        idleTimeoutMillis: 30_000,
      },
      connectionTimeout: 10_000,
      requestTimeout: 15_000,
    };
  }

  private setStatus(next: ConnectionState): void {
    if (this.status !== next) {
      this.status = next;
      this.onStatusChange?.(next);
    }
  }

  public getStatus(): ConnectionState {
    return this.status;
  }

  public async connect(): Promise<void> {
    this.setStatus('connecting');
    try {
      const pool = new sql.ConnectionPool(this.sqlConfig);
      pool.on('error', (err) => {
        console.error('[MSSQL] Pool error:', err.message);
        this.setStatus('disconnected');
        this.scheduleReconnect();
      });
      await pool.connect();
      this.pool = pool;
      this.setStatus('connected');
      await this.refreshMachineCache();
      console.log(`[MSSQL] Connected to ${this.sqlConfig.server}:${this.sqlConfig.port}/${this.sqlConfig.database}`);
    } catch (err) {
      this.setStatus('disconnected');
      console.error('[MSSQL] Connection failed:', err instanceof Error ? err.message : err);
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.status !== 'connected') {
        void this.connect();
      }
    }, 5_000);
    this.reconnectTimer.unref();
  }

  public async disconnect(): Promise<void> {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pool) {
      await this.pool.close();
      this.pool = null;
    }
    this.setStatus('disconnected');
  }

  private requirePool(): sql.ConnectionPool {
    if (!this.pool || !this.pool.connected) {
      throw new Error('MSSQL connection pool is not connected');
    }
    return this.pool;
  }

  private async refreshMachineCache(): Promise<void> {
    const pool = this.requirePool();
    const result = await pool.request().query<{
      MachineId: number;
      MachineCode: string;
      Name: string;
    }>('SELECT MachineId, MachineCode, Name FROM dbo.Machines ORDER BY MachineCode ASC');

    this.machineCache.clear();
    for (const row of result.recordset) {
      this.machineCache.set(row.MachineCode, {
        machineId: row.MachineId,
        machineCode: row.MachineCode,
        name: row.Name,
      });
    }
  }

  private async ensureMachine(machineCode: string, machineName?: string): Promise<Machine> {
    const cached = this.machineCache.get(machineCode);
    if (cached) return cached;

    const pool = this.requirePool();
    const displayName = (machineName?.trim() || machineCode).slice(0, 100);
    const req = pool.request();
    req.input('MachineCode', sql.VarChar(50), machineCode);
    req.input('Name', sql.VarChar(100), displayName);

    const res = await req.query<{ MachineId: number; MachineCode: string; Name: string }>(`
      MERGE dbo.Machines AS target
      USING (SELECT @MachineCode AS MachineCode, @Name AS Name) AS src
      ON target.MachineCode = src.MachineCode
      WHEN NOT MATCHED THEN
        INSERT (MachineCode, Name) VALUES (src.MachineCode, src.Name)
      OUTPUT INSERTED.MachineId, INSERTED.MachineCode, INSERTED.Name;
    `);

    if (res.recordset.length > 0) {
      const row = res.recordset[0];
      const machine: Machine = {
        machineId: row.MachineId,
        machineCode: row.MachineCode,
        name: row.Name,
      };
      this.machineCache.set(machineCode, machine);
      return machine;
    }

    // Fallback select if already existed
    const sel = await pool
      .request()
      .input('MachineCode', sql.VarChar(50), machineCode)
      .query<{ MachineId: number; MachineCode: string; Name: string }>(
        'SELECT MachineId, MachineCode, Name FROM dbo.Machines WHERE MachineCode = @MachineCode'
      );

    const row = sel.recordset[0];
    const machine: Machine = {
      machineId: row.MachineId,
      machineCode: row.MachineCode,
      name: row.Name,
    };
    this.machineCache.set(machineCode, machine);
    return machine;
  }

  public async getMachines(): Promise<Machine[]> {
    if (!this.pool || !this.pool.connected) {
      return Array.from(this.machineCache.values());
    }
    await this.refreshMachineCache();
    return Array.from(this.machineCache.values());
  }

  public async updateMachineName(machineId: number, name: string): Promise<Machine | null> {
    const pool = this.requirePool();
    const trimmed = name.trim().slice(0, 100);
    const req = pool.request();
    req.input('MachineId', sql.Int, machineId);
    req.input('Name', sql.VarChar(100), trimmed);

    const res = await req.query<{ MachineId: number; MachineCode: string; Name: string }>(`
      UPDATE dbo.Machines
      SET Name = CASE WHEN LEN(@Name) > 0 THEN @Name ELSE MachineCode END
      OUTPUT INSERTED.MachineId, INSERTED.MachineCode, INSERTED.Name
      WHERE MachineId = @MachineId;
    `);

    if (res.recordset.length === 0) return null;
    const row = res.recordset[0];
    const updated: Machine = {
      machineId: row.MachineId,
      machineCode: row.MachineCode,
      name: row.Name,
    };
    this.machineCache.set(updated.machineCode, updated);
    return updated;
  }

  public async insertBatch(events: ParsedMqttEvent[]): Promise<ModuleEventRecord[]> {
    if (events.length === 0) return [];
    const pool = this.requirePool();

    // Ensure all referenced machines exist and are cached
    const resolved = await Promise.all(
      events.map(async (ev) => ({
        ev,
        machine: await this.ensureMachine(ev.machineCode, ev.machineName),
      }))
    );

    // Parameterized multi-row insert with NOT EXISTS guard (in addition to UX_ModuleEvents_Exact)
    const tx = new sql.Transaction(pool);
    await tx.begin();
    const inserted: ModuleEventRecord[] = [];

    try {
      for (const { ev, machine } of resolved) {
        const req = new sql.Request(tx);
        req.input('ModuleId', sql.VarChar(64), ev.moduleId);
        req.input('MachineId', sql.Int, machine.machineId);
        req.input('PassedAt', sql.DateTime2(3), ev.passedAt);

        // Fetch previous pass timestamp on same machine before inserting
        const result = await req.query<{
          EventId: number;
          ModuleId: string;
          MachineId: number;
          PassedAt: Date;
          PreviousSameMachineAt: Date | null;
        }>(`
          DECLARE @Prev DATETIME2(3);
          SELECT TOP (1) @Prev = PassedAt
          FROM dbo.ModuleEvents WITH (NOLOCK)
          WHERE ModuleId = @ModuleId
            AND MachineId = @MachineId
            AND PassedAt < @PassedAt
          ORDER BY PassedAt DESC;

          INSERT INTO dbo.ModuleEvents (ModuleId, MachineId, PassedAt)
          OUTPUT INSERTED.EventId, INSERTED.ModuleId, INSERTED.MachineId, INSERTED.PassedAt, @Prev AS PreviousSameMachineAt
          SELECT @ModuleId, @MachineId, @PassedAt
          WHERE NOT EXISTS (
            SELECT 1
            FROM dbo.ModuleEvents
            WHERE ModuleId = @ModuleId
              AND MachineId = @MachineId
              AND PassedAt = @PassedAt
          );
        `);

        for (const row of result.recordset) {
          inserted.push({
            eventId: Number(row.EventId),
            moduleId: row.ModuleId,
            machineId: row.MachineId,
            machineCode: machine.machineCode,
            machineName: machine.name,
            passedAt: new Date(row.PassedAt).toISOString(),
            previousSameMachineAt: row.PreviousSameMachineAt
              ? new Date(row.PreviousSameMachineAt).toISOString()
              : null,
          });
        }
      }

      await tx.commit();
      return inserted;
    } catch (err) {
      await tx.rollback();
      throw err;
    }
  }

  public async queryEvents(params: EventQueryParams): Promise<ModuleEventRecord[]> {
    const pool = this.requirePool();
    const req = pool.request();
    const limit = Math.min(Math.max(params.limit ?? 500, 1), 2000);

    req.input('Limit', sql.Int, limit);

    const outerWhere: string[] = [];
    if (params.search && params.search.trim().length > 0) {
      req.input('Search', sql.VarChar(66), `%${params.search.trim()}%`);
      outerWhere.push('e.ModuleId LIKE @Search');
    }
    if (params.machineId !== undefined) {
      req.input('MachineId', sql.Int, params.machineId);
      outerWhere.push('e.MachineId = @MachineId');
    }
    if (params.from) {
      req.input('FromDate', sql.DateTime2(3), params.from);
      outerWhere.push('e.PassedAt >= @FromDate');
    }
    if (params.to) {
      req.input('ToDate', sql.DateTime2(3), params.to);
      outerWhere.push('e.PassedAt <= @ToDate');
    }

    const whereClause = outerWhere.length > 0 ? `WHERE ${outerWhere.join(' AND ')}` : '';

    // Compute previous pass on the same machine via OUTER APPLY utilizing IX_ModuleEvents_ModuleId_PassedAt
    const query = `
      SELECT TOP (@Limit)
        e.EventId,
        e.ModuleId,
        e.MachineId,
        m.MachineCode,
        m.Name AS MachineName,
        e.PassedAt,
        prev.PassedAt AS PreviousSameMachineAt
      FROM dbo.ModuleEvents e
      INNER JOIN dbo.Machines m ON m.MachineId = e.MachineId
      OUTER APPLY (
        SELECT TOP (1) p.PassedAt
        FROM dbo.ModuleEvents p
        WHERE p.ModuleId = e.ModuleId
          AND p.MachineId = e.MachineId
          AND p.PassedAt < e.PassedAt
        ORDER BY p.PassedAt DESC
      ) prev
      ${whereClause}
      ORDER BY e.PassedAt DESC, e.EventId DESC;
    `;

    const res = await req.query<{
      EventId: number;
      ModuleId: string;
      MachineId: number;
      MachineCode: string;
      MachineName: string;
      PassedAt: Date;
      PreviousSameMachineAt: Date | null;
    }>(query);

    return res.recordset.map((row) => ({
      eventId: Number(row.EventId),
      moduleId: row.ModuleId,
      machineId: row.MachineId,
      machineCode: row.MachineCode,
      machineName: row.MachineName,
      passedAt: new Date(row.PassedAt).toISOString(),
      previousSameMachineAt: row.PreviousSameMachineAt
        ? new Date(row.PreviousSameMachineAt).toISOString()
        : null,
    }));
  }
}
