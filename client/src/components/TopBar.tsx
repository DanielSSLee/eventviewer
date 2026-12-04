import type { ActiveTab, ConnectionState, SystemStatus } from '../types';

interface TopBarProps {
  status: SystemStatus | null;
  sseConnected: boolean;
  isPaused: boolean;
  bufferedCount: number;
  onTogglePause: () => void;
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  onOpenSettings: () => void;
  counts: {
    modules: number;
    machines: number;
    events: number;
  };
}

function formatStateLabel(state: ConnectionState | undefined): string {
  switch (state) {
    case 'connected':
      return 'Connected';
    case 'connecting':
      return 'Connecting';
    case 'mock':
      return 'Mock';
    default:
      return 'Disconnected';
  }
}

export function TopBar({
  status,
  sseConnected,
  isPaused,
  bufferedCount,
  onTogglePause,
  activeTab,
  onTabChange,
  onOpenSettings,
  counts,
}: TopBarProps) {
  const mqttState = status?.mqttStatus ?? 'disconnected';
  const dbState = status?.dbStatus ?? 'disconnected';

  return (
    <header className="top-bar">
      <div className="top-bar-brand-row">
        <div className="brand-group">
          <h1 className="app-title">Line 2 Event Viewer</h1>
          {status?.mockMode && (
            <span
              className="mock-badge"
              title="Running with simulated Line 2 MQTT events and in-memory database"
            >
              MOCK
            </span>
          )}
        </div>

        <div className="top-bar-right">
          <div className="status-group">
            <div
              className="status-pill"
              title={`${status?.mqttBrokerLabel ?? 'Final Visual Inspection'} — ${formatStateLabel(mqttState)}`}
            >
              <span className={`status-dot ${mqttState}`} />
              <span>MQTT</span>
            </div>

            <div
              className="status-pill"
              title={`${status?.dbLabel ?? 'CMMS_LINE2'} — ${formatStateLabel(dbState)} | Stream: ${sseConnected ? 'Connected' : 'Reconnecting'} | Debounced: ${status?.debouncedCount ?? 0}`}
            >
              <span className={`status-dot ${dbState}`} />
              <span>DB</span>
            </div>
          </div>

          <span
            className="tz-tag hide-xs"
            title="All displayed timestamps use US Central Time (America/Chicago). Stored in UTC."
          >
            CT
          </span>

          <button
            type="button"
            className="btn"
            onClick={onOpenSettings}
            title="Rename CH## station channels"
          >
            Stations
          </button>

          <button
            type="button"
            className={`btn ${isPaused ? 'btn-paused' : ''}`}
            onClick={onTogglePause}
          >
            {isPaused
              ? bufferedCount > 0
                ? `Resume (+${bufferedCount})`
                : 'Resume'
              : 'Pause'}
          </button>
        </div>
      </div>

      <nav className="nav-tabs" role="tablist" aria-label="Event viewer views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'module'}
          className={`nav-tab ${activeTab === 'module' ? 'active' : ''}`}
          onClick={() => onTabChange('module')}
        >
          <span>By Module</span>
          <span className="tab-count mono">{counts.modules}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'machine'}
          className={`nav-tab ${activeTab === 'machine' ? 'active' : ''}`}
          onClick={() => onTabChange('machine')}
        >
          <span>By Machine</span>
          <span className="tab-count mono">{counts.machines}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'raw'}
          className={`nav-tab ${activeTab === 'raw' ? 'active' : ''}`}
          onClick={() => onTabChange('raw')}
        >
          <span>Raw Log</span>
          <span className="tab-count mono">{counts.events}</span>
        </button>
      </nav>
    </header>
  );
}
