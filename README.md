# Line 2 Production Event Viewer

Standalone production line Event Viewer web application with an integrated MQTT-to-MSSQL ingestion service, in-memory chatter debounce, exact duplicate write protection, and real-time short-span duplicate warnings.

## Quick Start (Local Mock Mode)

By default, `.env` is configured with `MOCK_MODE=true` so you can test the full ingestion pipeline and UI locally without connecting to MSSQL or the live MQTT broker:

```powershell
npm install
npm run dev
```

- **UI**: http://localhost:5173
- **API / SSE**: http://localhost:3001

## Docker Deployment (Recommended)

1. Run [001_init_schema.sql](server/sql/001_init_schema.sql) once on your MSSQL database (`CMMS_LINE2`).
2. Verify your `.env` values (set `MOCK_MODE=false` when ready to connect to the live MSSQL server and MQTT broker).
3. Build and start the container:

```powershell
docker compose up -d --build
```

View logs:
```powershell
docker compose logs -f
```

Open `http://localhost:3001` (or your server IP on port `3001`).

## Production Deployment (Node.js without Docker)

1. Run the idempotent SQL migration [001_init_schema.sql](server/sql/001_init_schema.sql) against your standalone MSSQL database (`EventViewer_Line2` or your chosen `MSSQL_DATABASE`).
2. Copy `.env.example` to `.env`, set `MOCK_MODE=false`, and configure your MSSQL and Final Visual Inspection MQTT credentials.
3. Build and start the single-process production server (serves both the API/ingestion service and the built React UI on `PORT`):

```powershell
npm run build
npm start
```

Open `http://localhost:3001` (or your server IP/hostname on port `3001`).

## Customizing the MQTT Parser

All MQTT topic and payload parsing is isolated in [server/src/mqtt/parser.ts](server/src/mqtt/parser.ts) inside `parseMqttMessage(topic, payload)`.

- Automatically ignores control suffixes such as `.../cmd`, `.../ack`, `.../status`.
- Extracts station codes (e.g., `CH88`) from `usm/cstx/prod/line2/<MACHINE_CODE>/...` or JSON fields (`machineCode`, `machine`, `station`).
- Extracts module serial numbers from JSON (`moduleId`, `serial`, `serialNumber`, `sn`, `barcode`) or plain-text payloads.
- Stores `PassedAt` in UTC (`DATETIME2(3)`) and displays all timestamps in **US Central Time (`America/Chicago`)**.
