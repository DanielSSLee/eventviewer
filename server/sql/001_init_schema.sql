-- ============================================================================
-- Production Line Event Viewer — MSSQL Schema Migration (Standalone)
-- Target Database: EventViewer_Line2 (or your configured MSSQL_DATABASE)
-- Idempotent: Safe to run multiple times.
-- ============================================================================

IF OBJECT_ID(N'dbo.Machines', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Machines (
        MachineId   INT IDENTITY(1,1) NOT NULL,
        MachineCode VARCHAR(50)       NOT NULL,
        Name        VARCHAR(100)      NOT NULL,
        CONSTRAINT PK_Machines PRIMARY KEY CLUSTERED (MachineId),
        CONSTRAINT UQ_Machines_MachineCode UNIQUE (MachineCode)
    );
END;
GO

IF OBJECT_ID(N'dbo.ModuleEvents', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ModuleEvents (
        EventId   BIGINT IDENTITY(1,1) NOT NULL,
        ModuleId  VARCHAR(64)          NOT NULL,
        MachineId INT                  NOT NULL,
        PassedAt  DATETIME2(3)         NOT NULL, -- Stored in UTC
        CONSTRAINT PK_ModuleEvents PRIMARY KEY CLUSTERED (EventId),
        CONSTRAINT FK_ModuleEvents_Machines FOREIGN KEY (MachineId)
            REFERENCES dbo.Machines (MachineId)
    );
END;
GO

-- Exact duplicate guard at the database layer.
-- IGNORE_DUP_KEY = ON safely drops exact (ModuleId, MachineId, PassedAt)
-- duplicate rows during batch inserts without failing valid rows in the batch.
IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'UX_ModuleEvents_Exact'
      AND object_id = OBJECT_ID(N'dbo.ModuleEvents')
)
BEGIN
    CREATE UNIQUE NONCLUSTERED INDEX UX_ModuleEvents_Exact
        ON dbo.ModuleEvents (ModuleId, MachineId, PassedAt)
        WITH (IGNORE_DUP_KEY = ON);
END;
GO

-- Covering index for Module ID timeline queries and LAG() duplicate checks
IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'IX_ModuleEvents_ModuleId_PassedAt'
      AND object_id = OBJECT_ID(N'dbo.ModuleEvents')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_ModuleEvents_ModuleId_PassedAt
        ON dbo.ModuleEvents (ModuleId, PassedAt)
        INCLUDE (MachineId);
END;
GO

-- Covering index for Machine pass count and recent module queries
IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = N'IX_ModuleEvents_MachineId_PassedAt'
      AND object_id = OBJECT_ID(N'dbo.ModuleEvents')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_ModuleEvents_MachineId_PassedAt
        ON dbo.ModuleEvents (MachineId, PassedAt)
        INCLUDE (ModuleId);
END;
GO
